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
