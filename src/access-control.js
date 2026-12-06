const fs = require('node:fs');
const path = require('node:path');

class AccessControl {
  constructor(file = path.join(__dirname, '..', 'config', 'allowed-users.json')) {
    this.file = file;
    this.read();
  }

  read() {
    const value = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    if (!Array.isArray(value.allowedUserIds) || value.allowedUserIds.length === 0 ||
        !value.allowedUserIds.every((id) => typeof id === 'string' && /^\d{17,20}$/.test(id))) {
      throw new Error('allowed-users.json の allowedUserIds にユーザー ID を文字列で指定してください');
    }
    return new Set(value.allowedUserIds);
  }

  allows(userId) {
    // 毎回読み込み、再起動なしで反映する。読込エラー時は許可しない。
    try {
      return this.read().has(userId);
    } catch {
      console.error('許可ユーザー設定を読めないため、アクセスを拒否しました');
      return false;
    }
  }
}

module.exports = { AccessControl };
