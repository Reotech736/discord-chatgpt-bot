require('dotenv').config();

const crypto = require('node:crypto');
const {
  Client,
  GatewayIntentBits,
  MessageFlags,
  Partials,
} = require('discord.js');
const OpenAI = require('openai');
const {
  CONTEXT_MODES,
  MODEL_CHOICES,
  SettingsStore,
} = require('./src/settings');
const {
  buildDiscordInput,
  getRawUserMessage,
  RECENT_CONTEXT_LIMIT,
  RECENT_CONTEXT_MAX_AGE_MINUTES,
  THREAD_CONTEXT_LIMIT,
  THREAD_MAX_CONTEXT_CHARACTERS,
} = require('./src/discord-context');
const { createAssistantResponse } = require('./src/openai-responses');
const { fetchUrlContent } = require('./src/url-fetch');
const { AccessControl } = require('./src/access-control');
const { createCodexClient, createCodexResponse } = require('./src/codex-responses');
const { getCodexModelChoices, resolveCodexModel } = require('./src/codex-models');
const { parseForumIds, getForumThreadPolicy } = require('./src/forum-policy');

const backend = process.env.AI_BACKEND || 'codex';
if (!['codex', 'openai'].includes(backend)) throw new Error('AI_BACKEND は codex または openai を指定してください');
const accessControl = new AccessControl();
const modelChoices = backend === 'codex' ? getCodexModelChoices() : MODEL_CHOICES;
const forumIds = parseForumIds(process.env.AUTO_REPLY_FORUM_IDS);
const requiredEnvironmentVariables = backend === 'openai'
  ? ['DISCORD_TOKEN', 'OPENAI_API_KEY'] : ['DISCORD_TOKEN', 'CODEX_HOME'];
const missingEnvironmentVariables = requiredEnvironmentVariables.filter(
  (name) => !process.env[name],
);

if (missingEnvironmentVariables.length > 0) {
  throw new Error(
    `必須の環境変数が設定されていません: ${missingEnvironmentVariables.join(', ')}`,
  );
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.DirectMessages,
    GatewayIntentBits.MessageContent,
  ],
  partials: [Partials.Channel],
});

const openai = backend === 'openai' ? new OpenAI({ apiKey: process.env.OPENAI_API_KEY }) : null;
let codexClient;
let codexBusy = false;
const settingsStore = new SettingsStore();

const tokenStats = {
  totalTokens: 0,
  inputTokens: 0,
  outputTokens: 0,
};

function resetTokenStats() {
  tokenStats.totalTokens = 0;
  tokenStats.inputTokens = 0;
  tokenStats.outputTokens = 0;
}

function recordUsage(usage) {
  if (!usage) return;

  tokenStats.totalTokens += usage.total_tokens || 0;
  tokenStats.inputTokens += usage.input_tokens || 0;
  tokenStats.outputTokens += usage.output_tokens || 0;

  console.log(
    `使用トークン: total=${usage.total_tokens || 0} ` +
      `input=${usage.input_tokens || 0} output=${usage.output_tokens || 0}`,
  );
}

function getSettingsKey(source) {
  return source.guildId || `DM_${source.user?.id || source.author.id}`;
}

function createSafetyIdentifier(userId) {
  return crypto.createHash('sha256').update(`discord:${userId}`).digest('hex');
}

function splitMessage(text, maxLength = 1900) {
  const chunks = [];
  let remaining = text;

  while (remaining.length > maxLength) {
    let splitAt = remaining.lastIndexOf('\n', maxLength);
    if (splitAt < Math.floor(maxLength * 0.6)) splitAt = maxLength;
    chunks.push(remaining.slice(0, splitAt));
    remaining = remaining.slice(splitAt).replace(/^\n/, '');
  }

  if (remaining) chunks.push(remaining);
  return chunks;
}

function startTyping(channel) {
  channel.sendTyping().catch((error) => {
    console.error('入力中表示の送信に失敗しました:', error);
  });

  const timer = setInterval(() => {
    channel.sendTyping().catch(() => {});
  }, 8_000);

  return () => clearInterval(timer);
}

const commands = [
  {
    name: 'ai_chat_auto_reply',
    description: 'このフォーラムスレッドでの自動応答を切り替えます',
    options: [{ name: 'enabled', type: 5, description: 'オン: メンション不要／オフ: メンション時のみ', required: true }],
  },
  {
    name: 'ai_chat_model',
    description: 'AIモデルを選択します',
    options: [
      {
        name: 'name',
        type: 3,
        description: 'モデル名',
        required: true,
        choices: modelChoices,
      },
    ],
  },
  {
    name: 'ai_chat_context_mode',
    description: 'Discordの会話文脈をどこまで参照するか設定します',
    options: [
      {
        name: 'mode',
        type: 3,
        description: '文脈モード',
        required: true,
        choices: [
          { name: 'recent（直近の会話）', value: 'recent' },
          { name: 'replies（返信チェーン）', value: 'replies' },
          { name: 'off（返信先のみ）', value: 'off' },
        ],
      },
    ],
  },
  {
    name: 'ai_chat_context_status',
    description: '現在のモデルと文脈設定を表示します',
  },
  {
    name: 'ai_chat_token_usage',
    description: 'Bot起動後のトークン使用量を表示します',
  },
  {
    name: 'ai_chat_token_reset',
    description: 'トークン使用量の統計をリセットします',
  },
];

client.once('clientReady', () => {
  console.log(`ログイン成功: ${client.user.tag}`);
  client.application.commands
    .set(commands)
    .then(() => console.log('全コマンド登録完了'))
    .catch((error) => console.error('コマンド登録に失敗しました:', error));
});

async function handleInteraction(interaction) {
  if (!interaction.isChatInputCommand()) return;
  if (!accessControl.allows(interaction.user.id)) {
    await interaction.reply({ content: 'このBotは本人専用です。', flags: MessageFlags.Ephemeral });
    return;
  }

  const key = getSettingsKey(interaction);
  const currentSettings = settingsStore.get(key);
  const forumPolicy = getForumThreadPolicy(interaction.channel, settingsStore, forumIds);

  if (interaction.commandName === 'ai_chat_auto_reply') {
    if (!forumPolicy) {
      await interaction.reply({ content: '対象フォーラム内のスレッドで実行してください。', flags: MessageFlags.Ephemeral });
      return;
    }
    const enabled = interaction.options.getBoolean('enabled', true);
    settingsStore.setThreadAutoReply(interaction.channel.id, enabled);
    await interaction.reply({
      content: enabled
        ? 'このスレッドの自動応答をオンにしました。本人の投稿にメンションなしで応答します。'
        : 'このスレッドの自動応答をオフにしました。メンションされたときだけ応答します。',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (interaction.commandName === 'ai_chat_model') {
    const model = interaction.options.getString('name', true);
    if (!modelChoices.some((choice) => choice.value === model)) {
      await interaction.reply({
        content: 'そのモデルは選択できません',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    settingsStore.update(key, backend === 'codex' ? { codexModel: model } : { model });
    const modelName = modelChoices.find((choice) => choice.value === model).name;
    await interaction.reply({
      content: `モデルを **${modelName}** に設定しました。次の質問から適用されます。`,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (interaction.commandName === 'ai_chat_context_mode') {
    const contextMode = interaction.options.getString('mode', true);
    if (!CONTEXT_MODES.has(contextMode)) {
      await interaction.reply({
        content: 'その文脈モードは選択できません',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    settingsStore.update(key, { contextMode });
    await interaction.reply({
      content: `文脈モードを **${contextMode}** に設定しました` +
        (forumPolicy ? '。このフォーラムではスレッド内の直近100件の参照が優先されます。' : ''),
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (interaction.commandName === 'ai_chat_context_status') {
    const contextDescription = forumPolicy
      ? `このスレッドの直近${THREAD_CONTEXT_LIMIT}件・時間制限なし（最大約${THREAD_MAX_CONTEXT_CHARACTERS.toLocaleString()}文字）`
      : currentSettings.contextMode === 'recent'
        ? `同じチャンネル／スレッドの直近${RECENT_CONTEXT_LIMIT}件（最大${RECENT_CONTEXT_MAX_AGE_MINUTES}分）`
        : currentSettings.contextMode === 'replies'
          ? 'Discordの返信チェーン'
          : '現在の質問と直接の返信先のみ';

    await interaction.reply({
      content:
        `**現在の設定**\n` +
        `接続先: ${backend}\n` +
        `モデル: ${backend === 'codex' ? resolveCodexModel(currentSettings) || 'Codex既定' : currentSettings.model}\n` +
        `自動応答: ${forumPolicy?.autoReply ? 'オン（このスレッド）' : 'オフ（メンション／DMで応答）'}\n` +
        `文脈モード: ${forumPolicy ? 'スレッド履歴' : currentSettings.contextMode}\n` +
        `参照範囲: ${contextDescription}`,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (interaction.commandName === 'ai_chat_token_usage') {
    await interaction.reply({
      content:
        `**トークン使用量（Bot起動後）**\n` +
        `総トークン: ${tokenStats.totalTokens}\n` +
        `入力: ${tokenStats.inputTokens}\n` +
        `出力: ${tokenStats.outputTokens}`,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (interaction.commandName === 'ai_chat_token_reset') {
    resetTokenStats();
    await interaction.reply({
      content: 'トークン統計をリセットしました',
      flags: MessageFlags.Ephemeral,
    });
  }
}

client.on('interactionCreate', (interaction) => {
  handleInteraction(interaction).catch(async (error) => {
    console.error('スラッシュコマンド処理に失敗しました:', error);
    const response = {
      content: 'コマンドの処理中にエラーが発生しました。',
      flags: MessageFlags.Ephemeral,
    };
    if (interaction.replied || interaction.deferred) {
      await interaction.followUp(response).catch(() => {});
    } else {
      await interaction.reply(response).catch(() => {});
    }
  });
});

client.on('messageCreate', async (message) => {
  if (message.author.bot) return;
  if (!accessControl.allows(message.author.id)) return;
  const forumPolicy = getForumThreadPolicy(message.channel, settingsStore, forumIds);
  if (!message.channel.isDMBased() && !message.mentions.users.has(client.user.id) && !forumPolicy?.autoReply) {
    return;
  }

  const rawUserMessage = getRawUserMessage(message.content, client.user.id);
  if (!rawUserMessage && !message.reference?.messageId) {
    await message.reply({
      content: '質問を書いてメンションするか、対象メッセージに返信してください。',
      allowedMentions: { parse: [], repliedUser: false },
    });
    return;
  }

  const key = getSettingsKey(message);
  const currentSettings = settingsStore.get(key);
  if (backend === 'codex' && codexBusy) {
    await message.reply({ content: '前の質問に回答中です。回答後にもう一度送ってください。', allowedMentions: { parse: [] } });
    return;
  }
  if (backend === 'codex') codexBusy = true;
  const stopTyping = startTyping(message.channel);

  try {
    const input = await buildDiscordInput(message, {
      botUserId: client.user.id,
      contextMode: forumPolicy ? 'thread' : currentSettings.contextMode,
    });

    const reply = backend === 'codex' ? await createCodexResponse({
      client: await (codexClient ||= createCodexClient().catch((error) => { codexClient = null; throw error; })),
      model: resolveCodexModel(currentSettings),
      input,
      executeFetchUrl: fetchUrlContent,
      onUsage: recordUsage,
    }) : await createAssistantResponse({
      client: openai,
      model: currentSettings.model,
      input,
      safetyIdentifier: createSafetyIdentifier(message.author.id),
      executeFetchUrl: fetchUrlContent,
      onUsage: recordUsage,
    });

    for (const chunk of splitMessage(reply)) {
      await message.reply({
        content: chunk,
        allowedMentions: { parse: [], repliedUser: false },
      });
    }
  } catch (error) {
    // SDK の生エラーには応答本文やヘッダーが含まれ得るため出力しない。
    console.error('メッセージ処理に失敗しました:', error.name, error.code || '');
    await message
      .reply({
        content: backend === 'codex'
          ? 'Codexの応答を取得できませんでした。ログイン状態・利用上限を確認してください。APIへの切り替えは行っていません。'
          : '応答の生成中にエラーが発生しました。時間をおいて再度お試しください。',
        allowedMentions: { parse: [], repliedUser: false },
      })
      .catch(() => {});
  } finally {
    if (backend === 'codex') codexBusy = false;
    stopTyping();
  }
});

client.on('error', (error) => {
  console.error('Discordクライアントエラー:', error);
});

client.login(process.env.DISCORD_TOKEN);
