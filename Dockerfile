# ベースは LTS の Node.js
FROM node:24-slim

# Codex CLI の HTTPS 認証で使用するシステム CA 証明書
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && apt-get clean

# コンテナ内の作業ディレクトリ
WORKDIR /app

# 依存関係だけ先にコピー
COPY package.json package-lock.json ./

# 依存関係をインストール
RUN npm ci --omit=dev

# アプリ本体をコピー
COPY --chown=node:node . .
RUN chmod +x /app/scripts/codex-exec.sh && mkdir -p /home/node/.codex && chown node:node /home/node/.codex && chmod 700 /home/node/.codex

# セキュリティ的に root を避けるため node ユーザーを使う (node イメージには標準で node ユーザーがいる)
USER node

# 起動コマンド（package.json の "start" と同じ）
CMD ["npm", "start"]
