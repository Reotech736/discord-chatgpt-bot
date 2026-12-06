const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SettingsStore } = require('../src/settings');
const { parseForumIds, getForumThreadPolicy } = require('../src/forum-policy');

test('指定フォーラムのスレッドだけを対象にし、未設定では自動応答する', () => {
  const ids = parseForumIds('222222222222222222');
  const store = { getThreadAutoReply: () => undefined };
  assert.equal(getForumThreadPolicy(null, store, ids), null);
  assert.equal(getForumThreadPolicy({ isThread: () => false, parentId: '222222222222222222' }, store, ids), null);
  assert.equal(getForumThreadPolicy({ isThread: () => true, parentId: 'other' }, store, ids), null);
  assert.deepEqual(getForumThreadPolicy({ isThread: () => true, id: 'thread', parentId: '222222222222222222' }, store, ids), { autoReply: true });
  assert.throws(() => parseForumIds('*'));
});

test('スレッドごとに自動応答を保存し、再起動後も維持する', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'discord-forum-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'settings.json');
  const store = new SettingsStore(file);
  store.setThreadAutoReply('thread-a', false);
  const restored = new SettingsStore(file);
  assert.equal(restored.getThreadAutoReply('thread-a'), false);
  assert.equal(restored.getThreadAutoReply('thread-b'), undefined);
  restored.setThreadAutoReply('thread-a', true);
  assert.equal(new SettingsStore(file).getThreadAutoReply('thread-a'), true);
  assert.throws(() => restored.setThreadAutoReply('thread-a', 'false'));
});
