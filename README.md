# Discord ChatGPT Bot

本人専用のDiscord Botです。許可リストに登録した本人のアカウントからのメンションまたはDMに応答します。
既定ではCodex SDKとChatGPTログインを利用します。`AI_BACKEND=openai` を明示すると従来のResponses APIを使えます。

## 主な機能

- Codex SDKによる回答生成（Responses APIも選択可能）
- JSONの許可リストによるメッセージ・設定コマンドのアクセス制限
- Discordの返信チェーンや直近の会話を文脈として参照
- URL本文の取得と要約
- Bot起動後のトークン使用量集計
- Discordの長文上限に合わせた回答分割

Codexモードは本人のChatGPTプランの利用枠を使用し、普段のCodex利用と上限を共有します。APIへの自動フォールバックはありません。
OpenAIモードは従量課金で、OpenAI PlatformのAPIクレジットを使用します。

## 必要なもの

- DockerおよびDocker Compose、またはNode.js 24以上
- Discord Botトークン
- 本人のCodex利用可能なChatGPTアカウント（OpenAIモードではAPIキー）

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
AI_BACKEND=codex
CODEX_HOME=/home/node/.codex
```

`.env` はGitおよびDockerイメージの対象外です。APIキーやBotトークンをコミットしないでください。

### 2. 実行時設定

許可リストを作成します。既にあるファイルは上書きせず編集してください。

```bash
mkdir -p config
cp allowed-users.example.json config/allowed-users.json
```

`config/allowed-users.json` の `allowedUserIds` に、本人が使うDiscordアカウントのIDを文字列で指定します。

```json
{
  "allowedUserIds": [
    "123456789012345678",
    "234567890123456789"
  ]
}
```

複数の本人アカウントを追加できます。変更は次のメッセージ／コマンドから反映され、再起動は不要です。
空・不正な設定では起動せず、起動後にファイルが読めなくなった場合もアクセスを拒否します。
`config` ディレクトリごと読み取り専用でマウントするため、エディターが保存時にファイルを置換しても反映されます。

初回のみ、設定ファイルを作成します。

```bash
cp settings.example.json settings.json
chmod 600 settings.json
```

`settings.json` にはDiscordのサーバー／DMごとの設定が保存されます。このファイルはGitおよびDockerイメージの対象外です。

以前の `history: true/false` 設定は、起動時に `contextMode: recent/off` へ自動変換されます。選択肢から外れた旧モデルは既定の `gpt-5.6-terra` へ変更されます。

## 起動

### Docker Compose

まずイメージをビルドし、専用の認証ボリュームに本人のChatGPTアカウントでログインします。

```bash
docker compose build
docker compose run --rm bot ./node_modules/.bin/codex login --device-auth
```

表示されるURLとコードを使ってブラウザーでログインします。必要な場合はChatGPTのセキュリティ設定でデバイスコード認証を有効にしてください。
認証情報は `codex_home` ボリュームに保存され、ホストのCodex設定・認証ファイルは共有しません。
デバイスコードや認証ファイルの中身をGitやチャットへ貼らないでください。

ログイン状態を確認してから起動します。

```bash
docker compose run --rm bot ./node_modules/.bin/codex login status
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

コンテナは読み取り専用ファイルシステム、Linux capabilityなし、追加権限取得不可で起動します。
書き込み領域は `settings.json`、専用認証ボリューム、一時領域です。
SDKにはAPIキーやDiscordトークンを渡さず、シェル・ローカル設定・プラグイン・Web検索を無効にしています。
質問ごとに空の一時ディレクトリで新規スレッドを作成し、`--ephemeral` でローカルの会話履歴を永続保存しません。
回答処理は同時に1件まで、Codex呼び出しは最大120秒です。

### Node.jsで直接起動

依存関係をインストールして起動します。

```bash
npm ci
export CODEX_HOME="$PWD/.codex-bot"
./node_modules/.bin/codex login --device-auth
npm start
```

## 反応条件

- サーバー: Botをメンションしたメッセージ
- DM: 許可した本人からのメッセージ
- 対象フォーラムのスレッド: 自動応答オンなら、本人の投稿にメンションなしで応答
- メッセージへの返信でBotだけをメンションした場合: 返信先の説明を依頼

Bot自身・他のBot・許可されていないユーザーの新規メッセージには反応しません。設定コマンドも本人だけが利用できます。

## フォーラム内の自動応答

`.env` の `AUTO_REPLY_FORUM_IDS` に対象フォーラムのIDをカンマ区切りで指定します。空欄なら自動応答するフォーラムはありません。
対象はそのフォーラム内のスレッドだけです。新規・既存スレッドとも、未設定では自動応答オンです。

スレッド内で自動応答を止める場合は、次のコマンドを実行します。

```text
/ai_chat_auto_reply enabled:false
```

オフでも明示的にメンションすれば応答します。再びメンション不要にする場合は次を実行します。

```text
/ai_chat_auto_reply enabled:true
```

設定はスレッドごとに保存し、Bot再起動後も維持します。他のスレッドには影響しません。
対象外の場所でこのコマンドを実行しても設定は変更されません。

対象フォーラムでは、自動応答のオン・オフにかかわらず、現在のスレッド内の直近100件を時間制限なしで参照します。
別スレッドや他チャンネルの履歴は取得せず、スレッドをまたぐ返信チェーンもたどりません。
履歴の本文が多い場合は、新しい側を優先して最大約60,000文字まで渡します。
この参照範囲が `recent` / `replies` / `off` より優先されます。モデル設定は従来どおりサーバーごとです。

## 文脈モード

以下の3モードは対象フォーラム以外のチャンネル／DMに適用されます。

文脈はBotが呼ばれたときにDiscordから取得します。Codexモードは毎回新規スレッドを使い、ローカル履歴は `--ephemeral` で保存しません。
これはOpenAI側のデータ保持を無効にする設定ではありません。ChatGPTログイン時のデータ設定が適用されます。
OpenAIモードではResponses APIに `store: false` を指定しています。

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

Codexモードでも再起動なしで変更できます。サーバーごと／DMアカウントごとに保存し、次の質問から適用します。
進行中の回答には影響せず、Bot再起動後も設定を維持します。
選択肢は `gpt-6-luna` と `gpt-6.2-sol` に絞り、起動時にBot専用のモデルカタログで公開されているものだけを表示します。
カタログがない場合は「既定」のみです。
「既定」を選ぶと `.env` の `CODEX_MODEL`、未指定ならCodex既定のモデルを使います。
`.env.example` では普段使い用に `CODEX_MODEL=gpt-6-luna` を指定しています。
明示的なコマンド選択が `CODEX_MODEL` より優先されます。利用権限の変更等でモデルを使えない場合は、別のモデルか「既定」を選んでください。

以下はOpenAIモードの選択肢です。

- `gpt-5.6-terra`: 既定。品質とコストのバランス
- `gpt-5.6-luna`: 軽量、高頻度向け
- `gpt-5.6-sol`: 最高品質

モデルの利用可否はOpenAI APIアカウントの契約・権限・リージョンに依存します。

### `/ai_chat_context_mode`

`recent`、`replies`、`off` から文脈モードを選択します。

### `/ai_chat_context_status`

現在のモデル、自動応答の状態、文脈モード、参照範囲を表示します。

### `/ai_chat_auto_reply`

対象フォーラム内のスレッドで、`enabled:true` / `enabled:false` により自動応答を切り替えます。

### `/ai_chat_token_usage`

Bot起動後の入力・出力・総トークン数を表示します。複数回のtool callも集計対象です。

### `/ai_chat_token_reset`

起動後のトークン統計をリセットします。

## URL取得機能

Codexモードでは現在の質問に明記されたURLを最大3件取得し、本文を参考データとして渡します。
取得できなかったURLの本文を取得済みとして扱わず、Codex自体にネットワーク取得のためのシェルを使わせません。
OpenAIモードではモデルが `fetch_url` を呼び出します。いずれも取得処理には次の制限があります。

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

- `.env`: Discordの認証情報とバックエンド設定（OpenAIモードではAPIキー）。Git管理外
- `config/allowed-users.json`: 本人アカウントの許可リスト。Git管理外
- `codex_home` ボリューム: Bot専用のCodex認証情報。イメージ・Gitへ含めない
- `settings.json`: サーバー／DMごとのモデルと文脈設定。Git管理外
- `settings.json` の `THREAD_<スレッドID>`: スレッドごとの自動応答フラグ
- Discordメッセージ: Discordから呼び出し時に取得。Bot独自の永続保存なし
- OpenAI Responses API: `store: false`
- トークン統計: メモリ上のみ。Bot再起動でリセット

## トラブルシューティング

### Botが反応しない

- `config/allowed-users.json` に利用中のDiscordアカウントのIDが文字列で登録されているか確認する
- `MESSAGE CONTENT INTENT` が有効か確認する
- Botに `View Channels`、`Send Messages`、`Read Message History` があるか確認する
- `.env` の `DISCORD_TOKEN` を確認する
- `docker compose logs -f bot` でログを確認する

### OpenAI APIエラーになる

- `.env` の `OPENAI_API_KEY` を確認する
- OpenAI Platformのクレジットと利用上限を確認する
- 選択したモデルがAPIアカウントで利用可能か確認する

### Codexで応答できない

- `docker compose run --rm bot ./node_modules/.bin/codex login status` でChatGPTログインを確認する
- ChatGPT/Codexの利用上限とリセット時刻を確認する
- `CODEX_MODEL` を指定している場合は、本人のアカウントで利用できるモデルか確認する
- 認証が切れている場合は専用ボリュームで `login --device-auth` をやり直す
- エラー時も有料APIへの自動切り替えは行わない

### `settings.json` のマウントで失敗する

Composeは誤ってディレクトリを作らないよう、設定ファイルの自動作成を無効にしています。次を実行してください。

```bash
cp settings.example.json settings.json
chmod 600 settings.json
```
