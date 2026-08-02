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
} = require('./src/discord-context');
const { createAssistantResponse } = require('./src/openai-responses');
const { fetchUrlContent } = require('./src/url-fetch');

const requiredEnvironmentVariables = ['DISCORD_TOKEN', 'OPENAI_API_KEY'];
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

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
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
    name: 'ai_chat_model',
    description: 'AIモデルを選択します',
    options: [
      {
        name: 'name',
        type: 3,
        description: 'モデル名',
        required: true,
        choices: MODEL_CHOICES,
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

  const key = getSettingsKey(interaction);
  const currentSettings = settingsStore.get(key);

  if (interaction.commandName === 'ai_chat_model') {
    const model = interaction.options.getString('name', true);
    if (!MODEL_CHOICES.some((choice) => choice.value === model)) {
      await interaction.reply({
        content: 'そのモデルは選択できません',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    settingsStore.update(key, { model });
    await interaction.reply({
      content: `モデルを **${model}** に設定しました`,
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
      content: `文脈モードを **${contextMode}** に設定しました`,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (interaction.commandName === 'ai_chat_context_status') {
    const contextDescription =
      currentSettings.contextMode === 'recent'
        ? `同じチャンネル／スレッドの直近${RECENT_CONTEXT_LIMIT}件（最大${RECENT_CONTEXT_MAX_AGE_MINUTES}分）`
        : currentSettings.contextMode === 'replies'
          ? 'Discordの返信チェーン'
          : '現在の質問と直接の返信先のみ';

    await interaction.reply({
      content:
        `**現在の設定**\n` +
        `モデル: ${currentSettings.model}\n` +
        `文脈モード: ${currentSettings.contextMode}\n` +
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
  if (!message.channel.isDMBased() && !message.mentions.users.has(client.user.id)) {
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
  const stopTyping = startTyping(message.channel);

  try {
    const input = await buildDiscordInput(message, {
      botUserId: client.user.id,
      contextMode: currentSettings.contextMode,
    });

    const reply = await createAssistantResponse({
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
    console.error('メッセージ処理に失敗しました:', error);
    await message
      .reply({
        content: '応答の生成中にエラーが発生しました。時間をおいて再度お試しください。',
        allowedMentions: { parse: [], repliedUser: false },
      })
      .catch(() => {});
  } finally {
    stopTyping();
  }
});

client.on('error', (error) => {
  console.error('Discordクライアントエラー:', error);
});

client.login(process.env.DISCORD_TOKEN);
