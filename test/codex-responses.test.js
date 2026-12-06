const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { codexOptions, createCodexResponse } = require('../src/codex-responses');

test('SDK 子プロセスに API キーや Discord トークンを引き継がない', () => {
  const options = codexOptions({ PATH: '/bin', HOME: '/home/node', CODEX_HOME: '/auth',
    OPENAI_API_KEY: 'secret', CODEX_API_KEY: 'secret', DISCORD_TOKEN: 'secret' });
  assert.deepEqual(options.env, { PATH: '/bin', HOME: '/home/node', CODEX_HOME: '/auth' });
  assert.equal(options.config.forced_login_method, 'chatgpt');
  assert.equal(options.config.features.shell_tool, false);
  assert.equal(options.config.features.plugins, false);
});

test('一時スレッドで応答し、URL 取得の失敗を許容し、利用量を集計する', async () => {
  let directory;
  let received;
  const usages = [];
  const urls = [];
  const client = {
    startThread(options) {
      directory = options.workingDirectory;
      assert.equal(fs.existsSync(directory), true);
      assert.equal(options.sandboxMode, 'read-only');
      assert.equal(options.webSearchMode, 'disabled');
      assert.equal(options.approvalPolicy, 'never');
      assert.equal(options.model, undefined);
      return { async run(prompt, { signal }) {
        assert.equal(signal.aborted, false);
        received = prompt;
        return { finalResponse: ' 回答 ', usage: { input_tokens: 10, output_tokens: 5 } };
      } };
    },
  };
  const result = await createCodexResponse({
    client,
    input: [
      { role: 'user', content: '過去の会話 https://ignored.example' },
      { role: 'user', content: 'https://example.com https://example.com https://localhost' },
    ],
    executeFetchUrl: async (url) => {
      urls.push(url);
      if (url.includes('localhost')) throw new Error('private IP');
      return '公開本文';
    },
    onUsage: (usage) => usages.push(usage),
  });
  assert.equal(result, '回答');
  assert.deepEqual(urls, ['https://example.com', 'https://localhost']);
  assert.match(received, /公開本文/);
  assert.match(received, /取得できませんでした/);
  assert.ok(received.endsWith('https://example.com https://example.com https://localhost'));
  assert.equal(usages[0].total_tokens, 15);
  assert.equal(fs.existsSync(directory), false);
});

test('失敗・空応答時は API に切り替えず、一時ディレクトリを削除する', async () => {
  for (const fail of [true, false]) {
    let directory;
    await assert.rejects(createCodexResponse({
      input: [{ role: 'user', content: '質問' }],
      executeFetchUrl: async () => '',
      client: { startThread(options) {
        directory = options.workingDirectory;
        return { async run() {
          if (fail) throw new Error('usage limit');
          return { finalResponse: '' };
        } };
      } },
    }));
    assert.equal(fs.existsSync(directory), false);
  }
});

test('キャンセル済みのリクエストでは Codex を呼び出さない', async () => {
  await assert.rejects(createCodexResponse({
    input: [{ role: 'user', content: 'https://example.com' }], signal: AbortSignal.abort(),
    executeFetchUrl: async () => { assert.fail('キャンセル後はURLを取得してはいけません'); },
    client: { startThread() { assert.fail('呼び出してはいけません'); } },
  }), { name: 'AbortError' });
});
