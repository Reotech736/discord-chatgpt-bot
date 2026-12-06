const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const files = ['index.js'];
for (const directory of ['src', 'scripts']) {
  files.push(...fs.readdirSync(path.join(root, directory))
    .filter((name) => name.endsWith('.js'))
    .map((name) => path.join(directory, name)));
}
for (const file of files) {
  execFileSync(process.execPath, ['--check', path.join(root, file)], { stdio: 'inherit' });
}
console.log(`JavaScript ${files.length}ファイルの構文確認に成功しました`);
