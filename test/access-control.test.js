const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AccessControl } = require('../src/access-control');

test('文字列の許可 ID だけを通し、編集・削除・破損を即座に反映する', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'discord-access-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'allowed-users.json');
  const first = '111111111111111111';
  const second = '123456789012345678';
  const save = (ids) => fs.writeFileSync(file, JSON.stringify({ allowedUserIds: ids }));
  save([first]);
  const access = new AccessControl(file);
  assert.equal(access.allows(first), true);
  assert.equal(access.allows(second), false);
  assert.equal(access.allows(Number(first)), false);
  save([second]);
  assert.equal(access.allows(first), false);
  assert.equal(access.allows(second), true);
  fs.writeFileSync(file, '{');
  assert.equal(access.allows(second), false);
  fs.unlinkSync(file);
  assert.equal(access.allows(second), false);
});

test('ID の数値指定や空の許可リストでは起動しない', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'discord-access-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'allowed-users.json');
  for (const ids of [[], [111111111111111111], ['*']]) {
    fs.writeFileSync(file, JSON.stringify({ allowedUserIds: ids }));
    assert.throws(() => new AccessControl(file));
  }
});
