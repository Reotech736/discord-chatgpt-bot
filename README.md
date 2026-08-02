# Discord ChatGPT Bot

OpenAI Responses APIを利用するDiscord Botです。サーバー内でのメンションまたはDMに応答します。

## 主な機能

- GPT-5.6系モデルの切り替え
- Discordの返信チェーンや直近の会話を文脈として参照
- URL本文の取得と要約（function calling）
- Bot起動後のトークン使用量集計
- Discordの長文上限に合わせた回答分割

OpenAI APIは従量課金です。ChatGPTの月額プランとは別に、OpenAI PlatformのAPIクレジットを使用します。

## 必要なもの

- DockerおよびDocker Compose、またはNode.js 24以上
- Discord Botトークン
- OpenAI APIキー

Discord Developer Portalでは、Botの `MESSAGE CONTENT INTENT` を有効にしてください。Botの招待には次の権限が必要です。

- `View Channels`
- `Send Messages`
- `Read Message History`
- `applications.commands` スコープ

## セットアップ

### 1. 環境変数

`.env.example` をコピーして `.env` を作成します。

```bash
cp .env.example .env
```

`.env` に実際の認証情報を設定します。

```env
DISCORD_TOKEN=your_discord_bot_token
OPENAI_API_KEY=your_openai_api_key
```

`.env` はGitおよびDockerイメージの対象外です。APIキーやBotトークンをコミットしないでください。

### 2. 実行時設定

初回のみ、設定ファイルを作成します。

```bash
cp settings.example.json settings.json
chmod 600 settings.json
```

`settings.json` にはDiscordのサーバー／DMごとの設定が保存されます。このファイルはGitおよびDockerイメージの対象外です。

以前の `history: true/false` 設定は、起動時に `contextMode: recent/off` へ自動変換されます。選択肢から外れた旧モデルは既定の `gpt-5.6-terra` へ変更されます。

## 起動

### Docker Compose

ビルドして起動します。

```bash
docker compose up -d --build
```

起動状態とログを確認します。

```bash
docker compose ps
docker compose logs -f bot
```

停止します。

```bash
docker compose down
```

コンテナは読み取り専用ファイルシステム、Linux capabilityなし、追加権限取得不可で起動します。書き込み可能なのはホストからバインドする `settings.json` と一時領域だけです。

### Node.jsで直接起動

依存関係をインストールして起動します。

```bash
npm ci
npm start
```

## 反応条件

- サーバー: Botをメンションしたメッセージ
- DM: すべてのユーザーメッセージ
- メッセージへの返信でBotだけをメンションした場合: 返信先の説明を依頼

Bot自身や他のBotの新規メッセージには反応しません。

## 文脈モード

文脈はOpenAI側へ保存せず、Botが呼ばれたときにDiscordから取得します。OpenAI Responses APIには `store: false` を指定しています。

### `recent`（既定）

同じチャンネルまたはスレッドの直近20件、最大30分前までのメッセージを参照します。人間同士の会話と過去のBot回答も含まれます。

### `replies`

Discordの返信チェーンを最大10件までたどります。

### `off`

現在の質問だけを送ります。メッセージへの返信の場合は、直接の返信先も参照します。

会話ログには発言者名、発言時刻、本文、添付ファイルURLが含まれます。Botを呼ばない通常の会話を常時保存・送信することはありません。

## スラッシュコマンド

### `/ai_chat_model`

モデルを選択します。

- `gpt-5.6-terra`: 既定。品質とコストのバランス
- `gpt-5.6-luna`: 軽量、高頻度向け
- `gpt-5.6-sol`: 最高品質

モデルの利用可否はOpenAI APIアカウントの契約・権限・リージョンに依存します。

### `/ai_chat_context_mode`

`recent`、`replies`、`off` から文脈モードを選択します。

### `/ai_chat_context_status`

現在のモデル、文脈モード、参照範囲を表示します。

### `/ai_chat_token_usage`

Bot起動後の入力・出力・総トークン数を表示します。複数回のtool callも集計対象です。

### `/ai_chat_token_reset`

起動後のトークン統計をリセットします。

## URL取得機能

回答にURLの内容が必要な場合、モデルは `fetch_url` を呼び出せます。取得処理には次の制限があります。

- `http` / `https` のみ
- localhost、プライベートIP、リンクローカル、予約済みIPを拒否
- 検証済みの公開IPへ接続先を固定し、DNS rebindingを防止
- リダイレクト先も再検証
- 10秒のタイムアウト
- レスポンス最大1 MB
- テキスト、HTML、JSONのみ
- モデルへ渡す本文は最大12,000文字

取得したWebページの本文は信頼できない外部データとして扱います。

## 開発・検証

テストを実行します。

```bash
npm test
```

JavaScriptの構文を確認します。

```bash
npm run check
```

依存関係の脆弱性を確認します。

```bash
npm audit --omit=dev
```

コンテナを検証します。

```bash
docker compose config
docker compose build
```

## データの保存場所

- `.env`: Discord/OpenAIの認証情報。Git管理外
- `settings.json`: サーバー／DMごとのモデルと文脈設定。Git管理外
- Discordメッセージ: Discordから呼び出し時に取得。Bot独自の永続保存なし
- OpenAI Responses API: `store: false`
- トークン統計: メモリ上のみ。Bot再起動でリセット

## トラブルシューティング

### Botが反応しない

- `MESSAGE CONTENT INTENT` が有効か確認する
- Botに `View Channels`、`Send Messages`、`Read Message History` があるか確認する
- `.env` の `DISCORD_TOKEN` を確認する
- `docker compose logs -f bot` でログを確認する

### OpenAI APIエラーになる

- `.env` の `OPENAI_API_KEY` を確認する
- OpenAI Platformのクレジットと利用上限を確認する
- 選択したモデルがAPIアカウントで利用可能か確認する

### `settings.json` のマウントで失敗する

Composeは誤ってディレクトリを作らないよう、設定ファイルの自動作成を無効にしています。次を実行してください。

```bash
cp settings.example.json settings.json
chmod 600 settings.json
```
