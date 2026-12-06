const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { getCodexModelChoices, resolveCodexModel } = require('../src/codex-models');

test('カタログ内で公開されているLunaとSolだけを提示する', (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'discord-models-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const catalog = path.join(home, 'models_cache.json');
  const models = [
    { slug: 'gpt-6.2-sol', display_name: 'Sol', visibility: 'list' },
    { slug: 'gpt-6-luna', display_name: 'Luna', visibility: 'list' },
    { slug: 'gpt-6.2-astra', visibility: 'list' },
    { slug: 'gpt-5.6-luna', visibility: 'list' },
  ];
  fs.writeFileSync(catalog, JSON.stringify({ models }));
  assert.deepEqual(getCodexModelChoices(home).map((choice) => choice.value),
    ['default', 'gpt-6-luna', 'gpt-6.2-sol']);
  models[1].visibility = 'hide';
  fs.writeFileSync(catalog, JSON.stringify({ models }));
  assert.deepEqual(getCodexModelChoices(home).map((choice) => choice.value), ['default', 'gpt-6.2-sol']);
  fs.writeFileSync(catalog, '{');
  assert.deepEqual(getCodexModelChoices(home).map((choice) => choice.value), ['default']);
});

test('選択モデルを環境変数より優先し、既定を選ぶと環境設定に戻す', () => {
  assert.equal(resolveCodexModel({ codexModel: 'gpt-6.2-sol' }, { CODEX_MODEL: 'gpt-6-luna' }), 'gpt-6.2-sol');
  assert.equal(resolveCodexModel({ codexModel: 'default' }, { CODEX_MODEL: 'gpt-6-luna' }), 'gpt-6-luna');
  assert.equal(resolveCodexModel({}, {}), undefined);
});
