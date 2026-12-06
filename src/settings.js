const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_MODEL = 'gpt-5.6-terra';
const DEFAULT_CONTEXT_MODE = 'recent';
const CONTEXT_MODES = new Set(['off', 'replies', 'recent']);
const MODEL_CHOICES = [
  { name: 'gpt-5.6-terra（標準）', value: 'gpt-5.6-terra' },
  { name: 'gpt-5.6-luna（軽量・高頻度）', value: 'gpt-5.6-luna' },
  { name: 'gpt-5.6-sol（最高品質）', value: 'gpt-5.6-sol' },
];
const ALLOWED_MODELS = new Set(MODEL_CHOICES.map((choice) => choice.value));

function normalizeSettings(value) {
  const source = value && typeof value === 'object' ? value : {};
  const legacyContextMode =
    typeof source.history === 'boolean'
      ? source.history
        ? 'recent'
        : 'off'
      : undefined;

  return {
    model: ALLOWED_MODELS.has(source.model) ? source.model : DEFAULT_MODEL,
    ...(typeof source.autoReply === 'boolean' ? { autoReply: source.autoReply } : {}),
    ...(typeof source.codexModel === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(source.codexModel)
      ? { codexModel: source.codexModel } : {}),
    contextMode: CONTEXT_MODES.has(source.contextMode)
      ? source.contextMode
      : legacyContextMode || DEFAULT_CONTEXT_MODE,
  };
}

class SettingsStore {
  constructor(file = path.join(__dirname, '..', 'settings.json')) {
    this.file = file;
    this.settings = this.load();
  }

  load() {
    try {
      if (!fs.existsSync(this.file)) return {};
      return JSON.parse(fs.readFileSync(this.file, 'utf8') || '{}');
    } catch (error) {
      throw new Error(`設定ファイルを読み込めませんでした: ${this.file}`, {
        cause: error,
      });
    }
  }

  save() {
    // settings.jsonはComposeで単一ファイルとしてbind mountするため、
    // 一時ファイルのrenameではなくマウント先へ直接書き込む。
    fs.writeFileSync(this.file, `${JSON.stringify(this.settings, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });
    fs.chmodSync(this.file, 0o600);
  }

  get(key) {
    const normalized = normalizeSettings(this.settings[key]);
    const previous = this.settings[key];

    if (JSON.stringify(previous) !== JSON.stringify(normalized)) {
      this.settings[key] = normalized;
      this.save();
    }

    return { ...normalized };
  }

  update(key, changes) {
    this.settings[key] = normalizeSettings({
      ...this.settings[key],
      ...changes,
    });
    this.save();
    return { ...this.settings[key] };
  }

  getThreadAutoReply(threadId) {
    const value = this.settings[`THREAD_${threadId}`]?.autoReply;
    return typeof value === 'boolean' ? value : undefined;
  }

  setThreadAutoReply(threadId, enabled) {
    if (typeof enabled !== 'boolean') throw new Error('自動応答には真偽値を指定してください');
    this.update(`THREAD_${threadId}`, { autoReply: enabled });
  }
}

module.exports = {
  ALLOWED_MODELS,
  CONTEXT_MODES,
  DEFAULT_CONTEXT_MODE,
  DEFAULT_MODEL,
  MODEL_CHOICES,
  SettingsStore,
  normalizeSettings,
};
