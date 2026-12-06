const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  DEFAULT_CONTEXT_MODE,
  DEFAULT_MODEL,
  SettingsStore,
  normalizeSettings,
} = require('../src/settings');

test('空の設定には既定値を適用する', () => {
  assert.deepEqual(normalizeSettings(undefined), {
    model: DEFAULT_MODEL,
    contextMode: DEFAULT_CONTEXT_MODE,
  });
});

test('旧history設定をcontextModeへ移行する', () => {
  assert.deepEqual(normalizeSettings({ model: 'gpt-5.6-sol', history: false }), {
    model: 'gpt-5.6-sol',
    contextMode: 'off',
  });
  assert.equal(normalizeSettings({ history: true }).contextMode, 'recent');
});

test('未対応モデルと文脈モードを既定値へ戻す', () => {
  assert.deepEqual(normalizeSettings({ model: 'unknown', contextMode: 'all' }), {
    model: DEFAULT_MODEL,
    contextMode: DEFAULT_CONTEXT_MODE,
  });
});

test('設定をJSONファイルへ保存して再読込できる', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'discord-bot-settings-'));
  const file = path.join(directory, 'settings.json');
  fs.writeFileSync(file, '{}\n');
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));

  const store = new SettingsStore(file);
  store.update('guild-1', { model: 'gpt-5.6-luna', contextMode: 'replies' });

  assert.deepEqual(new SettingsStore(file).get('guild-1'), {
    model: 'gpt-5.6-luna',
    contextMode: 'replies',
  });
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test('CodexモデルをAPI設定と分けて永続化し、他のサーバーへ影響しない', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'discord-codex-settings-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'settings.json');
  const store = new SettingsStore(file);
  store.update('guild-1', { codexModel: 'gpt-6-luna' });
  store.update('guild-1', { contextMode: 'replies' });
  const restored = new SettingsStore(file);
  assert.equal(restored.get('guild-1').codexModel, 'gpt-6-luna');
  assert.equal(restored.get('guild-1').model, DEFAULT_MODEL);
  assert.equal(restored.get('guild-1').contextMode, 'replies');
  assert.equal(restored.get('guild-2').codexModel, undefined);
  assert.equal(restored.get('DM_personal').codexModel, undefined);
  assert.equal(restored.update('guild-1', { codexModel: 'default' }).codexModel, 'default');
});
