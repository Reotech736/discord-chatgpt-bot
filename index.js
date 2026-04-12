require('dotenv').config();
const fs = require('fs');
const path = require('path');
const fetch = require('node-fetch');
const { Client, GatewayIntentBits } = require('discord.js');
const OpenAI = require('openai');

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

const DEFAULT_MODEL = 'gpt-4o-mini';
const MODEL_CHOICES = [
  { name: 'gpt-5.4（最新・高品質）', value: 'gpt-5.4' },
  { name: 'gpt-5.4-mini（最新・軽量）', value: 'gpt-5.4-mini' },
  { name: 'gpt-5.4-nano（最新・最安）', value: 'gpt-5.4-nano' },
  { name: 'gpt-5（高品質）', value: 'gpt-5' },
  { name: 'gpt-5-mini（軽量）', value: 'gpt-5-mini' },
  { name: 'gpt-5-nano（最安）', value: 'gpt-5-nano' },
  { name: 'gpt-4.1（高品質・旧世代）', value: 'gpt-4.1' },
  { name: 'gpt-4.1-mini（軽量・旧世代）', value: 'gpt-4.1-mini' },
  { name: 'gpt-4.1-nano（最安・旧世代）', value: 'gpt-4.1-nano' },
  { name: 'gpt-4o（高品質・安定）', value: 'gpt-4o' },
  { name: 'gpt-4o-mini（速い・軽い）', value: 'gpt-4o-mini' },
  { name: 'o3（推論最重視）', value: 'o3' },
  { name: 'o4-mini（推論・低コスト）', value: 'o4-mini' },
  { name: 'o3-mini（推論強い）', value: 'o3-mini' },
];
const ALLOWED_MODELS = new Set(MODEL_CHOICES.map((m) => m.value));

// ───────────────────────────────────────────
// 設定ファイル（model, history）
// ───────────────────────────────────────────
const SETTINGS_FILE = path.join(__dirname, 'settings.json');
let settings = {};

function loadSettings() {
  try {
    if (fs.existsSync(SETTINGS_FILE)) {
      settings = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8') || '{}');
    }
  } catch {
    settings = {};
  }
}

function saveSettings() {
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2), 'utf8');
}

function ensureSettingsForKey(key) {
  let changed = false;

  if (!settings[key] || typeof settings[key] !== 'object') {
    settings[key] = {};
    changed = true;
  }
  if (!ALLOWED_MODELS.has(settings[key].model)) {
    settings[key].model = DEFAULT_MODEL;
    changed = true;
  }
  if (typeof settings[key].history !== 'boolean') {
    settings[key].history = true;
    changed = true;
  }

  if (changed) saveSettings();
}

loadSettings();

// ───────────────────────────────────────────
// 会話履歴（Guild/DM単位）
// ───────────────────────────────────────────
const conversationHistory = {};

// ───────────────────────────────────────────
// トークン消費統計（Bot 全体）
// ───────────────────────────────────────────
let tokenStats = {
  total_tokens: 0,
  prompt_tokens: 0,
  completion_tokens: 0
};

// トークン統計リセット
function resetTokenStats() {
  tokenStats = {
    total_tokens: 0,
    prompt_tokens: 0,
    completion_tokens: 0
  };
}

// ───────────────────────────────────────────
// 長文分割
// ───────────────────────────────────────────
function splitMessage(text) {
  const chunks = [];
  while (text.length > 1900) {
    chunks.push(text.slice(0, 1900));
    text = text.slice(1900);
  }
  chunks.push(text);
  return chunks;
}

// ───────────────────────────────────────────
// URL → 本文取得関数（function-calling）
// ───────────────────────────────────────────
async function fetch_url_content(url) {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0" }
    });
    const html = await res.text();

    const text = html
      .replace(/<script[\s\S]*?<\/script>/g, '')
      .replace(/<style[\s\S]*?<\/style>/g, '')
      .replace(/<[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 5000);

    return text || "テキスト抽出に失敗しました。";
  } catch (e) {
    return `URL取得失敗: ${e.message}`;
  }
}

// ───────────────────────────────────────────
// Bot Ready
// ───────────────────────────────────────────
client.once('clientReady', async () => {
  console.log(`ログイン成功: ${client.user.tag}`);

  // set() は未使用コマンドを削除して古い候補を消す
  await client.application.commands.set([
    // /ai_chat_model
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
    // /ai_chat_history_reset
    {
      name: 'ai_chat_history_reset',
      description: '会話履歴をリセットします',
    },
    // /ai_chat_history_mode
    {
      name: 'ai_chat_history_mode',
      description: '会話履歴の使用を on/off します',
      options: [
        {
          name: 'mode',
          type: 3,
          description: 'on または off',
          required: true,
          choices: [
            { name: 'on', value: 'on' },
            { name: 'off', value: 'off' },
          ],
        },
      ],
    },
    // /ai_chat_history_status
    {
      name: 'ai_chat_history_status',
      description: '覚えている履歴を表示します',
    },
    // /ai_chat_token_usage
    {
      name: 'ai_chat_token_usage',
      description: 'Bot起動後のトークン使用量を表示します',
    },
    // /ai_chat_token_reset
    {
      name: 'ai_chat_token_reset',
      description: 'トークン使用量の統計をリセットします',
    },
  ]);

  console.log('全コマンド登録完了');
});

// ───────────────────────────────────────────
// Slash Command
// ───────────────────────────────────────────
client.on('interactionCreate', async (interaction) => {
  if (!interaction.isChatInputCommand()) return;

  const key = interaction.guildId ? interaction.guildId : `DM_${interaction.user.id}`;
  ensureSettingsForKey(key);

  // /ai_chat_model
  if (interaction.commandName === 'ai_chat_model') {
    const name = interaction.options.getString('name');
    if (!ALLOWED_MODELS.has(name)) {
      return interaction.reply({ content: 'そのモデルは選択できません', flags: 64 });
    }
    settings[key].model = name;
    saveSettings();
    return interaction.reply({ content: `モデルを **${name}** に設定しました`, flags: 64 });
  }

  // /ai_chat_history_reset
  if (interaction.commandName === 'ai_chat_history_reset') {
    conversationHistory[key] = [];
    return interaction.reply({ content: '会話履歴をリセットしました', flags: 64 });
  }

  // /ai_chat_history_mode
  if (interaction.commandName === 'ai_chat_history_mode') {
    const mode = interaction.options.getString('mode');
    settings[key].history = mode === 'on';
    saveSettings();
    return interaction.reply({ content: `履歴参照を **${mode}** に設定しました`, flags: 64 });
  }

  // /ai_chat_history_status
  if (interaction.commandName === 'ai_chat_history_status') {
    const hist = conversationHistory[key] || [];
    if (hist.length === 0) {
      return interaction.reply({ content: '履歴は空です', flags: 64 });
    }
    const out = hist.map((h, i) => `${i+1}. [${h.role}] ${h.content.slice(0,100)}...`).join('\n').slice(0,1900);
    return interaction.reply({ content: `**履歴一覧**\n${out}`, flags: 64 });
  }

  // /ai_chat_token_usage
  if (interaction.commandName === 'ai_chat_token_usage') {
    const msg =
      `**トークン使用量（起動後）**\n` +
      `総トークン: ${tokenStats.total_tokens}\n` +
      `プロンプト: ${tokenStats.prompt_tokens}\n` +
      `生成: ${tokenStats.completion_tokens}`;
    return interaction.reply({ content: msg, flags: 64 });
  }

  // /ai_chat_token_reset
  if (interaction.commandName === 'ai_chat_token_reset') {
    resetTokenStats();
    return interaction.reply({ content: 'トークン統計をリセットしました', flags: 64 });
  }
});

// ───────────────────────────────────────────
// メッセージ応答（function-calling）
// ───────────────────────────────────────────
client.on('messageCreate', async (message) => {
  if (message.author.bot) return;
  if (!message.mentions.has(client.user) && !message.channel.isDMBased()) return;

  const rawUserMessage = message.content.replace(/<@!?\d+>/g, '').trim();
  const key = message.guild ? message.guild.id : `DM_${message.author.id}`;

  ensureSettingsForKey(key);

  const model = settings[key].model;
  const useHistory = settings[key].history;

  if (!conversationHistory[key]) conversationHistory[key] = [];

  // 返信元（引用メッセージ）の取得
  let repliedContent = null;
  if (message.reference?.messageId) {
    try {
      const replied = await message.fetchReference();
      if (replied && replied.content) {
        repliedContent = replied.content;
      }
    } catch (err) {
      console.error('引用メッセージ取得に失敗しました:', err);
    }
  }

  // OpenAI に渡す user コンテンツを組み立て
  let userContentForOpenAI;
  if (repliedContent) {
    // 返信元メッセージがある場合：引用＋質問をセットで渡す
    userContentForOpenAI =
      '以下の Discord メッセージの内容や意図が分かりにくいので、' +
      '分かりやすく説明・要約・補足をしてください。\n' +
      '必要に応じて、私の質問にも答えてください。\n\n' +
      '--- 引用メッセージ ---\n' +
      repliedContent + '\n' +
      '----------------------\n\n' +
      (rawUserMessage
        ? `私からの質問: ${rawUserMessage}`
        : '私からの追加の質問は特にありませんが、この内容を噛み砕いて説明してください。');
  } else {
    // 通常のメッセージ
    userContentForOpenAI = rawUserMessage;
  }

  // 会話履歴に追加（保存するのも組み立て済みの方）
  conversationHistory[key].push({ role: 'user', content: userContentForOpenAI });

  try {
    await message.channel.sendTyping();

    const tools = [
      {
        type: "function",
        function: {
          name: "fetch_url",
          description: "URL の本文を取得する",
          parameters: {
            type: "object",
            properties: { url: { type: "string" } },
            required: ["url"]
          }
        }
      }
    ];

    const historyToSend = useHistory ? conversationHistory[key].slice(-10) : [];

    // ──────────────────────────────────────
    // ① function-call を含む最初の呼び出し
    // ──────────────────────────────────────
    const first = await openai.chat.completions.create({
      model,
      messages: [
        { role: "system", content: "あなたは役立つアシスタントです。" },
        ...historyToSend,
        { role: "user", content: userContentForOpenAI }
      ],
      tools,
      max_completion_tokens: 1500
    });

    // トークン記録
    const u1 = first.usage;
    tokenStats.total_tokens += u1.total_tokens;
    tokenStats.prompt_tokens += u1.prompt_tokens;
    tokenStats.completion_tokens += u1.completion_tokens;

    console.log(`使用トークン(1st): ${u1.total_tokens}`);

    const msg = first.choices[0].message;

    // ──────────────────────────────────────
    // ② function-call 要求がある場合
    // ──────────────────────────────────────
    if (msg.tool_calls && msg.tool_calls.length > 0) {
      const tool = msg.tool_calls[0];

      if (tool.function.name === "fetch_url") {
        const args = JSON.parse(tool.function.arguments);

        const result = await fetch_url_content(args.url);

        // ──────────────────────────────────────
        // ③ 関数結果を渡して最終回答生成
        // ──────────────────────────────────────
        const second = await openai.chat.completions.create({
          model,
          messages: [
            { role: "system", content: "あなたは役立つアシスタントです。" },
            ...historyToSend,
            { role: "user", content: userContentForOpenAI },
            msg,
            {
              role: "tool",
              tool_call_id: tool.id,
              content: result
            }
          ],
          max_completion_tokens: 1500
        });

        const u2 = second.usage;
        tokenStats.total_tokens += u2.total_tokens;
        tokenStats.prompt_tokens += u2.prompt_tokens;
        tokenStats.completion_tokens += u2.completion_tokens;

        console.log(`使用トークン(2nd): ${u2.total_tokens}`);

        const final = second.choices[0].message.content;

        conversationHistory[key].push({ role: "assistant", content: final });

        for (const chunk of splitMessage(final)) {
          await message.reply(chunk);
        }
        return;
      }
    }

    // ──────────────────────────────────────
    // ③ 通常回答
    // ──────────────────────────────────────
    const reply = msg.content;
    conversationHistory[key].push({ role: "assistant", content: reply });

    for (const chunk of splitMessage(reply)) {
      await message.reply(chunk);
    }

  } catch (e) {
    console.error(e);
    message.reply("エラーが発生しました");
  }
});

client.login(process.env.DISCORD_TOKEN);
