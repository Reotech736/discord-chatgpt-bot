const fs = require('node:fs');
const path = require('node:path');

function getCodexModelChoices(home = process.env.CODEX_HOME) {
  const choices = [{ name: '既定（環境設定またはCodex既定）', value: 'default' }];
  if (!home) return choices;
  try {
    const catalog = JSON.parse(fs.readFileSync(path.join(home, 'models_cache.json'), 'utf8'));
    // 通常用途の Luna と従来の既定モデルだけを提示する。
    // カタログにないモデルや非公開モデルは候補に加えない。
    for (const slug of ['gpt-6-luna', 'gpt-6.2-sol']) {
      const model = (catalog.models || []).find((entry) => entry.slug === slug && entry.visibility === 'list');
      if (model) choices.push({ name: String(model.display_name || slug).slice(0, 100), value: slug });
    }
  } catch {
    console.warn('Codexのモデル一覧を取得できないため、既定モデルのみ選択できます');
  }
  return choices;
}

function resolveCodexModel(settings, environment = process.env) {
  return settings.codexModel && settings.codexModel !== 'default'
    ? settings.codexModel : environment.CODEX_MODEL || undefined;
}

module.exports = { getCodexModelChoices, resolveCodexModel };
