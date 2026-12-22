# Bolt for JavaScript Blank Template

## company_radioのローカル開発

個人用アプリ `radio-bot-dev`（App ID: `A0CUH1TQPB7`、Team ID: `T0BKUM14WSY`）にリンクした開発用ひな形です。2026-12-22にSlack CLI v4.17.0で作成・起動確認しました。

2026-12-23にメンション本文の解析・入力チェックと、同じスレッドへの確認内容／修正方法の返信を実装しました。現在は入力チェックのみで、設定の参照・変更・停止・再開、GitHub Actions連携は未実装です。

入力例（メンションはSlackの候補から選択）：

```text
@radio-bot-dev
操作: 変更
間隔: 2週
曜日: 金曜
時刻: 12:00
適用開始日: 2027-01-08
```

スケジュールIDは入力不要です。間隔は1〜52週、時刻は日本時間のHH:mm、日付は実在するYYYY-MM-DDで指定します。適用開始日と、変更する間隔・曜日・時刻の1項目以上が必要です。確認・停止・再開はメンションの下に「操作: 確認」のように操作だけを入力します。日付は実際に依頼する時点の未来日を指定してください。

時刻は `12:00（日本時間）` や `12:00 (日本時間)` のように補足を付けても受け付けます。内部ではHH:mmへ統一します。別のタイムゾーンや不正な時刻は受け付けません。

今回検証するのは入力形式と、入力された値だけで判定できる整合性です。省略した項目と現行設定の照合、公開回の割当締切は本番基盤への接続時に再検証します。再送イベントの永続的な重複防止も後続作業です。

同じイベントへの重複返信は、同一起動プロセス内の10分間・最大1,000件まで抑止します。送信失敗時も記録を保持します。保持枠が埋まった場合は新規返信を止め、期限切れを待ちます。再起動や複数プロセスには対応していないため、Botを重ねて起動しないでください。

返信先など受信情報が不完全な場合は返信を中止します。送信は10秒でタイムアウトとし、自動再試行・429時の自動待機は行いません。送信に失敗した場合は起動端末のエラーコードを確認し、原因を解消してから新しいメンション投稿で再確認します。

PowerShellでの起動方法：

```powershell
cd C:\Users\05_server\company_radio\tools\slack-bot
& "$env:USERPROFILE\AppData\Local\slack-cli\bin\slackcli.exe" run --app A0CUH1TQPB7 --team T0BKUM14WSY --manifest-source remote
```

終了は起動した端末で `Ctrl + C`。既に起動中の場合は重ねて起動しないでください。

- ローカル検証はSocket Modeを使用します。Cloudflare本番では、設計書に従ってHTTP受信へ切り替えます。
- PCの停止・スリープ、起動中の処理を終了するとBotは返信できません。本番はCloudflareで動作させ、担当者のPCには依存させません。
- `manifest.json` はアプリ設定から取得したものです。会社用はこの設定を複製し、名称・認証情報・接続先・操作許可を会社用に設定して再確認します。
- `.env` とローカル認証情報はGitへ登録しません。Slack CLIの認証情報はプロジェクト外のユーザーディレクトリで管理されます。
- 確認コマンドは `npm test` と `npm run lint`。自動テストはSlackへ接続・投稿せずに実行します。詳細な作業状況は [実装メモ](../../docs/04-実装/automate-deploy.md)を参照してください。

This is a blank [Bolt for JavaScript](https://docs.slack.dev/tools/bolt-js/) template app used to start building new Slack apps.

## Setup

Before getting started, make sure you have a development workspace where you have permissions to install apps. If you don't have one setup, go ahead and [create one](https://slack.com/create).

### Developer Program

Join the [Slack Developer Program](https://api.slack.com/developer-program) for exclusive access to sandbox environments for building and testing your apps, tooling, and resources created to help you build and grow.

### Claude Code, Codex, Cursor, and Other Coding Agents

Install the [Slack MCP and Skills Plugin](https://docs.slack.dev/ai/slack-skills-plugin/) so your coding agent can create, run, and deploy Slack apps, look up Web API methods and scopes, and build Block Kit without guessing.

`.github/workflows/agent-skills.yml` checks daily for a new [release](https://github.com/slackapi/slack-skills-plugin/releases) of the agent skills in `skills-lock.json` and opens a pull request when they change. To let it open pull requests in your own repository, turn on **Allow GitHub Actions to create and approve pull requests** in **Settings > Actions > General**.

#### Claude Code

Run this in a Claude Code session:

```
/plugin marketplace add slackapi/slack-skills-plugin
/plugin install slack@slack
```

**Enable auto-updates**: `/plugin` > Marketplaces > `slack` > Enable auto-update.

#### Codex

Run this in your terminal:

```sh
codex plugin marketplace add slackapi/slack-skills-plugin
codex plugin add slack@slack
```

#### Cursor

Run this in a Cursor Agent chat:

```
/add-plugin slack
```

#### Other agents

Install the skills with `npx skills`, using your [agent's identifier](https://github.com/vercel-labs/skills#supported-agents):

```sh
npx skills add slackapi/slack-skills-plugin -y -a <agent>

# For example, OpenCode
npx skills add slackapi/slack-skills-plugin -y -a opencode
```

## Installation

<details><summary><strong>Using Slack CLI</strong></summary>

Install the latest version of the Slack CLI for your operating system:

- [Slack CLI for macOS & Linux](https://docs.slack.dev/tools/slack-cli/guides/installing-the-slack-cli-for-mac-and-linux/)
- [Slack CLI for Windows](https://docs.slack.dev/tools/slack-cli/guides/installing-the-slack-cli-for-windows/)

You'll also need to log in if this is your first time using the Slack CLI.

```sh
slack login
```

#### Initializing the project

```sh
slack create my-bolt-js-app --template slack-samples/bolt-js-blank-template
cd my-bolt-js-app
```

After cloning, you're all set to start developing!

</details>

<details><summary><strong>Using Terminal</strong></summary>

#### Create Your Slack App

1. Open [https://api.slack.com/apps/new](https://api.slack.com/apps/new) and choose "From an app manifest"
2. Choose the workspace you want to install the application to
3. Copy the contents of [manifest.json](./manifest.json) into the text box that says `*Paste your manifest code here*` (within the JSON tab) and click _Next_
4. Review the configuration and click _Create_
5. Click _Install to Workspace_ and _Allow_ on the screen that follows. You'll then be redirected to the App Configuration dashboard.

#### Environment Variables

Before you can run the app, you'll need to store some environment variables.

1. Rename `.env.sample` to `.env`
2. Open your apps configuration page from [this list](https://api.slack.com/apps), click _OAuth & Permissions_ in the left hand menu, then copy the _Bot User OAuth Token_ into your `.env` file under `SLACK_BOT_TOKEN`
3. Click _Basic Information_ from the left hand menu and follow the steps in the _App-Level Tokens_ section to create an app-level token with the `connections:write` scope. Copy that token into your `.env` as `SLACK_APP_TOKEN`.

#### Initializing the project

```sh
git clone https://github.com/slack-samples/bolt-js-blank-template.git my-bolt-js-app
cd my-bolt-js-app
```

#### Install dependencies

```sh
npm install
```

</details>

## Development

### Starting the app

#### Slack CLI

```sh
slack run
```

#### Terminal

```sh
npm start
```

### Linting

```zsh
# Run lint for code formatting and linting
npm run lint
```

### Testing

```zsh
# Run test for unit tests
npm test
```

## Resources

To learn more about developing Slack apps, visit the following pages:

- [API docs](https://docs.slack.dev)
- [Bolt for JavaScript docs](https://docs.slack.dev/tools/bolt-js/)
