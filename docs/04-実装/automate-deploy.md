# デプロイ自動化 実装メモ

更新日：2026-12-23 / [詳細設計](../03-詳細設計/automate-deploy.md) / [作業メモ](../automate-deploy_作業メモ.md) / [テスト](../05-テスト/automate-deploy.md)

## Slack Botの開発準備

- Slack公式プラグインとSlack CLI v4.17.0を導入し、個人用ワークスペース `T0BKUM14WSY` に認証済み。
- [開発用ひな形](../../tools/slack-bot/README.md)を `tools/slack-bot` に作成。使用テンプレートは `slack-samples/bolt-js-blank-template`。
- 既存アプリ `A0CUH1TQPB7` にリンクし、ローカル起動を確認済み。
- Bot Scopesは `app_mentions:read`・`chat:write`・`files:write`、Botイベントは `app_mention`。User Scopesは使用しない。
- ローカル開発はSocket Modeを使用する。本番のCloudflareではHTTP受信へ切り替える。開発環境のSocket Mode設定をそのまま本番採用とはしない。
- Cloudflare管理環境は確認待ち。会社用Slackアプリへの設定複製・本番接続は未実施。

## 次の作業

- [x] メンション本文の解析と入力チェック、確認内容／修正方法の返信。
- [x] 操作担当者・チャンネルの許可判定と同じスレッドへの返信。
- [x] 不完全な受信・再送・同時受信・返信失敗の検査と、起動中の重複返信抑止。SDKの無条件再送・429待機を停止。
- [ ] Windowsの実行制限で未完了となったLintを、実行可能な環境で再確認する。
- [ ] 入力チェック後のSlack実機確認。
- [ ] 再送イベントの永続的な重複防止、Actionsの受付・実行結果の返信。
- [ ] スケジュール変更用GitHub Actionsとの連携。
- [ ] Cloudflare利用開始後のHTTP受信・状態管理・定期公開・公開後確認。

ひな形の起動成功は、スケジュール変更や公開処理の完成を示すものではない。

受信処理は `tools/slack-bot/src/mentions.js`、純粋な本文解析・返信文の作成は `src/parse-command.js`、許可IDは `src/config.js` に分離した。スケジュールIDは入力不要とし、設定参照・変更等が未実行であることを返信する。自動テストではSlackへの実際の投稿を行わない。

ローカルの重複抑止は10分間・最大1,000イベント。再起動や別プロセスをまたぐ保証はなく、本番用の永続的な重複防止は未実装。返信先を確認できないイベントでは親投稿を新規作成せずに中止する。詳細な異常系と確認結果はテスト記録を参照する。
