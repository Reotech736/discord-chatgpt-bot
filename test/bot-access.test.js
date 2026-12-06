const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const os = require('node:os');
const path = require('node:path');

test('未許可ユーザーはメッセージも設定コマンドも処理できない', async () => {
  const client = new EventEmitter();
  client.login = () => {};
  const replies = [];
  const modules = {
    dotenv: { config() {} },
    'discord.js': { Client: function () { return client; }, GatewayIntentBits: {},
      MessageFlags: { Ephemeral: 64 }, Partials: {} },
    openai: function () { assert.fail('API クライアントを作成してはいけません'); },
    './src/settings': { SettingsStore: class { get() { assert.fail('設定へのアクセスは禁止'); } } },
    './src/discord-context': {}, './src/openai-responses': {}, './src/url-fetch': {},
    './src/codex-responses': {},
    './src/codex-models': require('../src/codex-models'),
    './src/forum-policy': require('../src/forum-policy'),
    './src/access-control': { AccessControl: class { allows() { return false; } } },
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../index'), 'utf8'), {
    require: (name) => name === 'node:crypto' ? require(name) : modules[name],
    process: { env: { DISCORD_TOKEN: 'test', CODEX_HOME: '/auth' } }, console,
  });
  await client.listeners('messageCreate')[0]({ author: { id: 'other', bot: false } });
  client.emit('interactionCreate', { isChatInputCommand: () => true,
    user: { id: 'other' }, reply: async (reply) => replies.push(reply) });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(replies.length, 1);
  assert.equal(replies[0].flags, 64);
});

test('モデル切替とスレッド別自動応答が次の質問へ反映される', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'discord-model-command-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const settingsModule = require('../src/settings');
  const settings = new settingsModule.SettingsStore(path.join(directory, 'settings.json'));
  const client = new EventEmitter();
  client.login = () => {};
  client.user = { id: 'bot', tag: 'test' };
  let registered;
  client.application = { commands: { set: async (commands) => { registered = commands; } } };
  const requests = [];
  const contexts = [];
  const choices = [
    { name: '既定', value: 'default' },
    { name: 'Luna', value: 'gpt-6-luna' },
    { name: 'Sol', value: 'gpt-6.2-sol' },
  ];
  const modules = {
    dotenv: { config() {} },
    'discord.js': { Client: function () { return client; }, GatewayIntentBits: {},
      MessageFlags: { Ephemeral: 64 }, Partials: {} },
    openai: function () { assert.fail('APIを呼び出してはいけません'); },
    './src/settings': { ...settingsModule, SettingsStore: function () { return settings; } },
    './src/discord-context': { ...require('../src/discord-context'), getRawUserMessage: (text) => text,
      buildDiscordInput: async (message, options) => { contexts.push(options); return [{ role: 'user', content: '質問' }]; } },
    './src/openai-responses': {}, './src/url-fetch': {},
    './src/codex-responses': { createCodexClient: async () => ({}),
      createCodexResponse: async (request) => { requests.push(request); return '回答'; } },
    './src/codex-models': { getCodexModelChoices: () => choices,
      resolveCodexModel: (value) => require('../src/codex-models').resolveCodexModel(value, { CODEX_MODEL: 'gpt-6-luna' }) },
    './src/forum-policy': require('../src/forum-policy'),
    './src/access-control': { AccessControl: class { allows(id) { return id === 'owner'; } } },
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../index'), 'utf8'), {
    require: (name) => name === 'node:crypto' ? require(name) : modules[name],
    process: { env: { DISCORD_TOKEN: 'test', CODEX_HOME: '/auth', CODEX_MODEL: 'gpt-6-luna', AUTO_REPLY_FORUM_IDS: '222222222222222222' } },
    console, setInterval, clearInterval,
  });
  client.emit('clientReady');
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(registered.some((command) => command.name === 'ai_chat_model'));
  assert.equal(registered.find((command) => command.name === 'ai_chat_model').options[0].choices, choices);
  const replies = [];
  async function command(name, model, channel) {
    client.emit('interactionCreate', {
      isChatInputCommand: () => true, user: { id: 'owner' }, guildId: 'guild-1',
      commandName: name, channel, options: { getString: () => model, getBoolean: () => model },
      reply: async (reply) => replies.push(reply),
    });
    await new Promise((resolve) => setImmediate(resolve));
  }
  async function question(guildId = 'guild-1', channel = {}, { mention = true, authorId = 'owner', bot = false } = {}) {
    await client.listeners('messageCreate')[0]({
      guildId, author: { id: authorId, bot }, content: '質問',
      channel: { isDMBased: () => false, sendTyping: async () => {}, ...channel },
      mentions: { users: new Set(mention ? ['bot'] : []) }, reply: async () => {},
    });
  }
  await command('ai_chat_model', 'gpt-6.2-sol');
  assert.equal(replies.at(-1).flags, 64);
  await question();
  assert.equal(requests.at(-1).model, 'gpt-6.2-sol');
  await command('ai_chat_context_status');
  assert.match(replies.at(-1).content, /gpt-6.2-sol/);
  await question('guild-2');
  assert.equal(requests.at(-1).model, 'gpt-6-luna');
  await command('ai_chat_model', 'unsupported');
  assert.match(replies.at(-1).content, /選択できません/);
  assert.equal(settings.get('guild-1').codexModel, 'gpt-6.2-sol');
  await command('ai_chat_model', 'default');
  await question();
  assert.equal(requests.at(-1).model, 'gpt-6-luna');
  const threadA = { id: 'thread-a', isThread: () => true, parentId: '222222222222222222' };
  const threadB = { ...threadA, id: 'thread-b' };
  let count = requests.length;
  await question('guild-1', threadA, { mention: false });
  assert.equal(requests.length, ++count);
  assert.equal(contexts.at(-1).contextMode, 'thread');
  await command('ai_chat_context_status', undefined, threadA);
  assert.match(replies.at(-1).content, /直近100件・時間制限なし/);
  assert.match(replies.at(-1).content, /自動応答: オン/);
  await command('ai_chat_auto_reply', false, threadA);
  await question('guild-1', threadA, { mention: false });
  assert.equal(requests.length, count);
  await question('guild-1', threadA);
  assert.equal(requests.length, ++count);
  assert.equal(contexts.at(-1).contextMode, 'thread');
  await question('guild-1', threadB, { mention: false });
  assert.equal(requests.length, ++count);
  await question('guild-1', { ...threadA, parentId: 'another-forum' }, { mention: false });
  await question('guild-1', {}, { mention: false });
  await question('guild-1', threadB, { mention: false, authorId: 'other' });
  await question('guild-1', threadB, { mention: false, bot: true });
  assert.equal(requests.length, count);
  await command('ai_chat_auto_reply', true, threadA);
  await question('guild-1', threadA, { mention: false });
  assert.equal(requests.length, ++count);
  await command('ai_chat_auto_reply', false);
  assert.match(replies.at(-1).content, /対象フォーラム内のスレッド/);
});
