# 定期自動公開・Slack連携 詳細設計書

更新日：2026-12-23 / レビュー用設計案 / [要件](../01-要件定義/automate-deploy.md) / [基本設計](../02-基本設計/automate-deploy.md)

Cloudflare本番の自動公開・Slack連携は未実施。個人用のローカルBotでは受信・本文の入力チェック・スレッド返信を実装済み。本書の「提案値」は承認前の初期案とする。公開対象の選定、権限・無料運用の成立条件・公開範囲の確定後に本番機能の実装へ進む。既存Pagesワークフローの公開ファイル抽出は、資料混入を防ぐため先に修正しているが、公開実行は行っていない。

## 1. 実装範囲と構造

初期設定したスケジュールで継続公開する。毎回のSlack予約は不要。設定変更への返信と、各回の公開結果の親投稿を分ける。

| 配置案 | 責務 |
| --- | --- |
| `workers/radio/src/index.ts` | 公開HTTP・Slack受信・管理APIの経路分岐。管理情報を静的配信へ流さない |
| `src/slack/` | 署名検証、本文解析、投稿・画像送信、返信先の決定 |
| `src/site-state.ts` | サイト単位のSQLite Durable Object。定期設定・公開回・操作・ジョブの正本 |
| `src/releases/` | 公開対象の検証、固定版の登録、R2のファイル取得 |
| `src/schedule/` | 日本時間の週単位計算、対象版の事前固定、適用開始回の計算 |
| `src/verification/` | 初回はHTTP応答・版IDの確認。安定稼働後にBrowser Run・Playwrightの画面テスト・撮影を追加 |
| `src/notifications/` | 投稿待ちキュー、再試行、結果不明の記録 |
| `scripts/prepare-release.*` | 公開ファイル抽出、参照変換、manifest作成、認証付きアップロード |
| `.github/workflows/schedule-operation.yaml` | 設定操作IDだけを受け取り、認証付きAPIで確定する |
| `tests/` | 日時計算・競合・権限・版選択・投稿先・障害時の検証 |

上記は追加予定の構成。既存HTML/CSS/JSの見た目を変更せず、現行の `.github/workflows/deploy.yaml` は公開用ファイルだけを抽出する形で移行完了まで保持する。公開用Worker本体の更新と、サイトのコンテンツ準備は別処理にする。

## 2. 環境・認証・秘密情報

| 項目 | 設計 |
| --- | --- |
| 本番 | 会社のSlackワークスペース用アプリと、会社が承認したCloudflare管理環境。チャンネル `C0C604M15JT`。Cloudflareの所有者・管理担当・引継ぎ方法は未確定 |
| 検証 | 別Slackアプリ・別Worker・別DO namespace・別R2。チャンネル `C0CU3HBLJE6` |
| 許可条件 | 環境ごとにteam ID・app ID・Bot user ID・channel ID・操作を許可するuser IDを固定 |
| WorkerのBindings | 初回は `SITE_STATE`（SQLite DO）・`RELEASES`（非公開R2）。安定稼働後の画面テスト追加時に `CAPTURES`（非公開R2）・`BROWSER` を導入 |
| Worker Secrets | Slack Signing Secret・Bot Token、GitHub Appの認証情報、準備用APIの環境別資格情報 |
| Workers Builds | main準備専用のアップロード資格情報。PR用プロジェクトへ本番用Secretsを渡さない |
| Actions→Worker | GitHub OIDCを第一案とし、既存ライブラリでissuer・audience・期限・repository・ref・workflow・eventを検証する。運用環境を確定して信頼条件を固定 |

GitHub Appは対象リポジトリだけにインストールする。Worker→Actionsは短命のinstallation tokenで固定したworkflow・mainを起動する。Appの秘密鍵・認証情報はWorker Secretsへ保存し、Slackやチャットには貼らない。Actionsは `permissions: {}` を基本とし、該当jobだけ `id-token: write`、checkoutが必要なjobだけ `contents: read` を付ける。[OIDC仕様](https://docs.github.com/en/actions/reference/security/oidc)

本番と検証は可能なら別のGitHub App、少なくとも許可するworkflow・OIDCのaudience・環境・Secretsを分離する。画面の環境名だけで振り分けない。

## 3. データ設計

サイトと環境ごとに1つのDOを使用。SQL更新はトランザクション内で行い、ネットワーク通信は外で実施する。IDは文字列、日時はUTCの整数ミリ秒、Slackの `ts` は文字列で保持する。以下は主要列で、特記がない列は必須。

| テーブル | 主要列・型 | 制約・索引 |
| --- | --- | --- |
| `schedule_versions` | `id TEXT PK`, `schedule_id TEXT`, `generation INTEGER`, `interval_weeks INTEGER`, `weekday INTEGER`, `hour INTEGER`, `minute INTEGER`, `anchor_date TEXT`, `effective_at INTEGER`, `enabled INTEGER`, `created_by TEXT`, `operation_id TEXT` | `UNIQUE(schedule_id,generation)`。適用開始順の索引。タイムゾーンはAsia/Tokyo固定 |
| `releases` | `id TEXT PK`, `commit_sha TEXT`, `manifest_key TEXT`, `state TEXT`, `approval_ref TEXT NULL`, `ready_at INTEGER NULL`, `assigned_run_id TEXT NULL` | `commit_sha UNIQUE`。状態はuploading/ready/rejected。ready後は不変 |
| `publication_runs` | `id TEXT PK`, `schedule_version_id TEXT`, `planned_at INTEGER`, `cutoff_at INTEGER`, `release_id TEXT NULL`, `binding_state TEXT`, `skip_reason TEXT NULL`, `bound_at INTEGER NULL` | `UNIQUE(schedule_version_id,planned_at)`。予定日時索引、releaseの二重割当防止 |
| `operations` | `id TEXT PK`, `event_id TEXT`, `team_id TEXT`, `channel_id TEXT`, `request_ts TEXT`, `reply_root_ts TEXT`, `actor TEXT`, `kind TEXT`, `payload_json TEXT`, `expected_generation INTEGER`, `state TEXT`, `workflow_run_id TEXT NULL`, `result_json TEXT NULL` | `event_id UNIQUE`。received/dispatching/dispatched/applied/rejected/expired。更新日時も保持 |
| `jobs` | `id TEXT PK`, `kind TEXT`, `due_at INTEGER`, `run_id TEXT NULL`, `generation INTEGER`, `state TEXT`, `attempt INTEGER DEFAULT 0`, `lease_until INTEGER NULL` | `(state,due_at)`索引。予定準備・締切確定・確認・通知を管理 |
| `verifications` | `id TEXT PK`, `run_id TEXT`, `attempt INTEGER`, `expected_release TEXT NULL`, `actual_release TEXT NULL`, `checked_at INTEGER`, `checks_json TEXT`, `capture_keys_json TEXT`, `error_code TEXT NULL` | `UNIQUE(run_id,attempt)`。確認失敗と通知失敗を分離 |
| `notifications` | `id TEXT PK`, `dedupe_key TEXT`, `run_id TEXT NULL`, `operation_id TEXT NULL`, `channel_id TEXT`, `thread_ts TEXT NULL`, `slack_ts TEXT NULL`, `file_ids_json TEXT`, `state TEXT`, `attempt INTEGER` | `dedupe_key UNIQUE`。pending/sending/sent/uncertain/failed |
| `audit_logs` | `id TEXT PK`, `operation_id TEXT NULL`, `run_id TEXT NULL`, `actor TEXT`, `action TEXT`, `result TEXT`, `created_at INTEGER`, `summary_json TEXT` | 操作／公開回と日時で検索。Tokenと本文全量は保存しない |
| `site_config` | `id TEXT PK`, `baseline_release_id TEXT`, `public_origin TEXT`, `settings_json TEXT` | 初期公開版と運用設定。閲覧者向けAPIには返さない |
| `usage_budgets` | `service TEXT`, `metric TEXT`, `period_start INTEGER`, `limit_value INTEGER`, `reserved_value INTEGER`, `used_value INTEGER` | サービス・計測単位・期間で一意。無料枠内の割当と実行前の利用予約を管理 |

`publication_runs.binding_state` はpending→boundまたはskipped。変更で未開始の回が置き換わった場合はcancelled。公開の有効性は「日時以降・bound・取消されていない」から判定し、Alarmが実行済みかどうかには依存させない。

緊急の承認省略・自己承認は `audit_logs` の `actor`・`created_at`・`summary_json.reason` に実行者・日時・理由を保存し、対象版と紐付ける。理由や必須チェックの成功記録がない例外は適用しない。

## 4. Slack APIと入力

### アプリ設定

- [Slack APIのアプリ管理](https://api.slack.com/apps)で本番・検証を別アプリとして管理し、会社側のアプリ共同管理者と引継ぎ担当を決める。
- OAuth & Permissions：Bot Token Scopesは `app_mentions:read`・`chat:write`・`files:write`。必要範囲を承認して各ワークスペースへインストールし、対象チャンネルへBotを招待する。
- 本番のEvent Subscriptions：HTTPSの `POST /slack/events` をRequest URLに設定し、Bot Event `app_mention` を購読する。本番ではSocket Mode・Incoming Webhook・Slash Command・Interactivityは使用しない。PC上のローカル検証ではSocket Modeを使用する。
- `channels:history`・`groups:history`・`users:read`・`chat:write.public` は基本構成では要求しない。team/user/channel IDは管理者から確認し、会話履歴の自動探索を行わない。
- スコープ変更時は再承認・再インストールの要否を確認し、Token更新・失効・アプリ削除時の連絡先を記録する。

メンションの受信条件は[app_mention](https://docs.slack.dev/reference/events/app_mention/)、アプリ導入の決定権は[Slackの承認設定](https://slack.com/help/articles/222386767-Manage-app-approval-for-your-workspace)を参照。実際の会社ポリシーは未確認。

### 受信と定型本文

1. raw bodyを使ってSlack署名と要求時刻を検証し、team・app・channel・userを照合する。Bot自身・他Bot・編集イベントは依頼にしない。URL検証要求も署名検証後に応答する。
2. `event_id` と操作をDOへ永続化してから、3秒以内のHTTP受付応答を返す。これはSlackへの通信上の応答であり、変更完了返信とは別。保存失敗時は成功応答しない。
3. DOのジョブを作成して受付・解析・dispatchを継続する。`waitUntil` だけに処理の存続を依存させない。同じeventの再送は同じ操作へ収束させる。[Events API](https://docs.slack.dev/apis/events-api/)
4. `reply_root_ts = event.thread_ts ?? event.ts` を保存する。Slack時刻をfloatへ変換しない。

本文は基本設計の例に従い、先頭のBotメンションを除いて1行1項目で解析する。改行と行前後の空白、コロンの半角／全角は正規化し、値は推測しない。

| 項目 | 検証 |
| --- | --- |
| 操作 | 変更・確認・停止・再開のみ。未知・重複項目は拒否 |
| 対象スケジュール | 入力不要。サイト・環境に対応する設定を内部で特定する |
| 間隔 | 正の整数＋「週」。提案する上限は52週 |
| 曜日・時刻 | 月曜〜日曜、00:00〜23:59。時刻末尾の `（日本時間）`・`(日本時間)` は任意で、除去してHH:mmへ統一する。別のタイムゾーンは拒否し、日本時間で日付と組み合わせる |
| 適用開始日 | 実在する `YYYY-MM-DD`。変更後の曜日と一致する初回を計算し、その割当締切より前であることを受付時・変更保存時に検証 |
| 変更 | 適用開始日・間隔／曜日／時刻の変更1つ以上が必要。省略項目は維持 |
| 確認／停止／再開 | 操作だけを入力する。本番の確認では現行設定・次回・対象版を返す |

ローカル実装では、本文4,000文字以内、間隔1〜52週を検証する。空値・未知の項目・重複項目・実在しない日付・過去日時・入力された曜日と日付の不一致は拒否する。間隔の上限52週は提案値を検証用に採用したもの。省略項目を含む現行設定との照合、変更後初回の割当締切は本番API接続後に検証する。入力チェック成功を設定保存・実行完了とは表示しない。

不備・受付・完了・失敗はすべて `chat.postMessage(channel, thread_ts=reply_root_ts)`。`reply_broadcast=false` とし、チャンネルへ重複表示しない。完了返信には設定の世代、変更前後、適用開始回、次回日時を含める。[スレッド返信仕様](https://docs.slack.dev/reference/methods/chat.postMessage/)

## 5. スケジュール・対象版・配信

### 定期日時の計算

Asia/Tokyoの基準日・曜日・時刻から初回を作り、以降はローカル暦で `7 × interval_weeks` 日ずつ進めてUTC保存する。隔週の基準を現在の週番号から推測しない。停止は保存時点以降の未開始回を無効化する。再開は現在時刻が割当締切より前となる最初の将来回から始め、その日時を完了返信に明記する。過去回や準備時間を確保できない回は再開対象にしない。

変更は旧世代の設定を削除せず、新しい適用開始日時付きの世代を作る。適用開始より前の既存予定は維持し、それ以降の未開始回を新世代へ置換する。既に公開時刻を過ぎた回は再割当・取消しない。競合時は世代一致を条件に更新し、不一致は409とする。

変更後の初回について `cutoff_at = planned_at - 準備時間` を計算し、`now < cutoff_at` の場合だけ変更を受け付ける。受付時とActionsからの保存時に再検査し、締切ちょうど・超過は変更全体を拒否する。旧設定・既存予定・版の割当は変更せず、理由と同じ曜日・間隔で受付可能な次の日時を依頼スレッドへ返信する。自動で適用開始日をずらさない。

準備・対象版確定の締切は公開予定時刻の30分前とする。12:00公開への変更締切は11:30で、11:50の変更依頼は拒否する。11:29に受け付けても保存が11:30以降なら拒否する。公開遅延は予定時刻から30分程度を許容するが、準備締切は延長しない。大規模障害時は公開停止・見送りを可とする。

未開始回の取消と、その回だけに割り当てていた未公開版の解放を同じトランザクションで行う。新しい回へ割り当て直す際は承認の有効性を再検証し、既に公開開始した版は解放・再公開しない。

### 公開対象を固定する方法

公開対象は指定担当者2名のうち1名の承認で成立する。緊急時は担当者による承認省略・自己承認を認めるが、必須の自動チェックと例外の履歴記録は省略しない。この規則は公開対象の承認に適用し、GitHubのPRレビューとは区別する。承認・例外記録の方式と複数候補の選定は未確定。

- 対象のPRに「次回公開対象」を示す運用ラベル等を付け、人が承認・mainへマージした記録と対象コミットを紐付ける。PRの本文を実行コードには使わない。
- 準備完了時に、管理APIがGitHubのマージ・必須チェック・対象指定と、通常承認または記録済み緊急例外を照合する。ビルドが自己申告した `approved=true` だけで公開候補にしない。以下の「承認済み」は通常承認または有効な緊急例外を満たすことを指す。
- 公開単位はそのコミットのサイト全体。特定PRのコード承認だけで、同じsnapshotに含まれる別変更まで公開承認済みとは扱わない。将来分が混在する場合の分離・全量承認を運用として確定し、確認できない候補は除外する。
- 各回の締切時に承認済み・準備完了・未公開の候補を1つ固定する。0件または候補の競合時はskippedにする。複数変更を統合したコミットを公開する規則は、担当者の合意後に確定する。
- 事前に固定できないまま公開日時を過ぎた回は見送り。遅れて完了した版を遡って公開しない。後続回への割当には公開対象指定の有効性を再確認する。

### ファイル準備と取得

1. Workers Buildsで検査・公開ファイルの抽出・manifest作成を行う。`index.html`・`backnumber.html`・`profile/`・`assets/`・`robots.txt`を許可対象とし、docs・output・Git情報・Secretsは除く。
2. HTMLのCSS/JS/画像参照と、CSSの相対 `url()`・importを `/_releases/<release-id>/...` へ変換する。通常のページ間リンクは維持する。解決不能なローカル参照・動的参照は準備失敗とし、黙って旧版ファイルへフォールバックしない。
3. `release_id` は完全なcommit SHAで固定。R2へ版別に保存し、manifestの一覧・サイズ・整合性を確認した後だけreadyにする。HTMLには版IDメタ情報を埋める。ready後の上書きは禁止。
4. 各リクエストでDOからサーバー日時に有効な最新版を選ぶ。まだ有効な回がなければbaselineを返す。エラー時は503などを明示し、配信不能を見送りと混同しない。
5. HTMLと状態はno-store。版付きassetは公開開始済みの版にだけ許可し、同一版を返す。公開前の直リンク・R2直接取得・パストラバーサルを拒否する。

Workers Buildsの標準設定は自動デプロイを伴うため、準備用プロジェクトのbuild/deploy commandを本処理に合わせる。main更新で公開用Workerを `wrangler deploy` する既定設定は使わない。PR用は本番Bindings・アップロード権限を持たない独立プロジェクトとし、PRのビルド成功／失敗がPR上に表示されることを導入前に実証する。[Builds設定](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/)・[GitHub連携](https://developers.cloudflare.com/workers/ci-cd/builds/git-integration/github-integration/)

## 6. 管理APIとActions

| 経路 | 呼出元・入力 | 結果 |
| --- | --- | --- |
| `POST /slack/events` | Slack署名付きイベント | 永続化後にHTTP受付応答 |
| `PUT /internal/releases/{id}/files/{path}` | main準備専用資格情報・ファイル | 許可されたパスへアップロード。冪等 |
| `POST /internal/releases/{id}/complete` | main準備専用資格情報・manifest・承認参照 | GitHub記録とファイル検証後にready |
| `POST /internal/operations/{id}/apply` | 許可したActionsのOIDC・operation ID | 既存の解析済み依頼を世代検査して確定、または保存済み結果を返す |
| `GET /internal/operations/{id}` | 同上／管理担当の認証 | 操作状態・結果・通知状態 |
| `GET /internal/runs/{id}` | 管理担当の認証 | 公開・確認・通知を分けた詳細記録 |
| 通常のGET/HEAD | 閲覧者 | 当該日時の公開ファイルのみ |

管理用経路は通常配信より先に認証する。内部リンクは会社の閲覧権限に合わせて保護し、Slackのリンクを知っているだけでは管理APIを読めないようにする。閲覧者認証方式は本番URL・閲覧範囲確定後に決める。

Actionsへの入力は `operation_id` のみ。Worker側で解析・保存した値を使用し、投稿本文や任意URL・任意コマンドをworkflowへ渡さない。workflowとrefは環境ごとに固定する。APIの受付結果と設定保存結果を区別する。[workflow_dispatchと必要権限](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event)

dispatch直前／直後の通信断で二重起動しても、同じoperation IDの適用は1回だけとする。未完了操作は期限を持ち、期限後はexpired。Actionsからの応答がなくてもDOジョブで状態を追跡し、無期限に「処理中」としない。

## 7. 自動確認・通知・再試行

初回はHTTP応答・版IDの簡易確認と画像なしの結果通知を実装し、画面は担当者が確認する。以下のPlaywrightによる画面テスト・撮影・画像送信は、初回リリースの安定稼働後に追加する。

DOのAlarmは1つなので、jobsの最も近い未処理日時へ設定する。期限到来ジョブをlease付きで取得し、実行後に次のAlarmを登録する。少なくとも1回の実行を前提に、公開回ID・設定世代・通知キーで重複を抑える。遅延したAlarmは配信時刻の切り替えには使わない。[Alarms仕様](https://developers.cloudflare.com/durable-objects/api/alarms/)

| 処理 | 内容 |
| --- | --- |
| 予定準備 | 先の公開回を作成し、締切・確認ジョブを登録。停止中の新規公開は作らない |
| 公開後確認 | 初回はHTTP応答・取得版IDを確認。安定稼働後は `@cloudflare/playwright` とBROWSER Bindingで主要要素・画像読み込みも確認 |
| 撮影（安定稼働後） | PC／スマホ幅で撮影。各撮影でも版IDを照合し、別回の版なら成功扱いにしない。途中で次回時刻を越えた場合は「確認遅延」を記録 |
| 親投稿 | `chat.postMessage` で `thread_ts` を指定せず、その回の結果投稿を作る。tsを保存し、変更依頼への返信先と混ぜない |
| 画像（安定稼働後） | `files.getUploadURLExternal` → バイト送信 → `files.completeUploadExternal(channel_id, thread_ts=結果の親ts)`。file IDを記録し、再送で同じ画像を無制限に増やさない |
| 追加結果 | 保存した親tsへ返信。本文には公開回ID・予定／取得版・確認日時・成否・エラー・公開URL・保護された詳細ログを含める |

画像には公開後の内容だけを含め、R2の公開URLは作らない。HTTP 200だけでなくSlackの `ok` とエラーを検査する。429はRetry-Afterを尊重、401/権限不足・Bot未参加・削除済みチャンネルは無駄に連続再試行せず管理担当へ記録する。

送信前にnotificationsへ記録し、送信成功時にSlack tsを保存する。通信断で結果が不明ならuncertainとして自動再投稿を止める。履歴取得権限を追加せず、担当者がチャンネルで公開回IDを確認し、既存tsの登録または明示再送を行う。通常時の重複防止と、通信断時の厳密なexactly-once保証を混同しない。

[PlaywrightのCloudflare用設定](https://developers.cloudflare.com/browser-run/playwright/)・[画像送信](https://docs.slack.dev/reference/methods/files.getUploadURLExternal/)・[スレッドへのファイル共有](https://docs.slack.dev/reference/methods/files.completeUploadExternal/)

## 8. エラー・提案する運用値

| 状況 | 処理 |
| --- | --- |
| 不正形式／権限なし | 400/403相当を記録。署名不正は返信せず拒否。正当なイベントの入力不備は依頼スレッドへ案内 |
| 設定が存在しない／世代競合 | 404/409。最新設定の確認を案内し、上書きしない |
| 変更後初回の割当締切に到達／操作期限切れ | 422相当。変更全体を拒否して旧設定・予定を維持し、受付可能な次の日時での再依頼を同じスレッドへ案内 |
| 対象版なし／準備失敗／事前割当不能 | その回を見送り、旧版維持。新規公開の成功にはしない |
| DO／R2取得失敗 | 503等の障害と記録。正常な見送りとは分ける |
| チェック／撮影／通知失敗 | 個別に記録・再試行し、公開版を自動停止・巻き戻ししない |
| 利用枠不足／計測不能 | 該当処理の新規実行・再試行を停止し、未実施と理由を記録。通知枠があれば通知する。配信不能は成功扱いにせず障害として扱う |

確定条件：準備・対象版確定締切は公開予定時刻の30分前、公開遅延は30分程度を許容し、大規模障害時は停止・見送り可。

提案値：公開回を先8回作成、確認開始1分後、1確認60秒、通信再試行は最大3回、操作期限10分、結果保持30日。安定稼働後の撮影はPC幅1440×900／スマホ幅390×844、画像保持30日。**これらは合意前の値。** Workers Logsの無料枠の保持期間と整合させ、期限前の未公開版・復旧用現行版を自動削除しない。保存余地がなければ新規準備・撮影を止める。

### 無料運用の制御

- Slackは無料プランを使用し、今回のための有料契約・追加課金は行わない。Workers・DO・Builds・R2・Browser Run・Logs・GitHub Actionsの契約と利用枠を導入前に確認し、サービスごとの上限・計測期間・安全余裕を運用設定へ記録する。料金通知だけを超過防止策にしない。
- 実行前に最大消費量を `usage_budgets` へ原子的に予約し、並行処理・検証・本番・再試行を合算する。ブラウザーは実行時間と同時数、Builds・Actionsは実行時間と回数、R2は保存量と操作数を管理する。終了確認まで予約を解放せず、消費量不明時は最大値として扱う。起動前に制御できないBuilds等はサービス側の上限・課金停止設定も必要とし、実証できなければ採用を保留する。
- 共有アカウントでは他用途の消費量も含めて割当を確保する。計測遅延・他用途の利用・公開アクセスを含めて無料枠超過を防げない場合は、本番導入を保留する。無料のまま配信を継続できると断定しない。
- R2は無料枠の対象となるStandardを使用し、保存量の上限と保持期限を設定する。リクエスト停止後も保存量は残るため、不要版・画像の整理を行い、削除等の管理操作用の枠も確保する。現行版・必要な復旧版は保護し、保持できなければ構成を見直す。
- 確認・撮影・通知の枠不足はそれぞれ未実施として記録し、公開判定とは分ける。配信・設定変更にも別の利用枠を確保するが、基盤の無料枠を使い切った場合の継続配信は保証しない。

無料枠の数値は導入時の公式仕様と契約で確定する：[R2](https://developers.cloudflare.com/r2/pricing/)・[Browser Run](https://developers.cloudflare.com/browser-run/pricing/)。無料枠超過時に追加請求が生じないことは、現時点では未検証。

## 9. 必要な権限と事前確認

- **Slack管理者**：会社のカスタムアプリ導入可否、承認者、スコープ承認、Bot招待、アプリの共同管理者、会社所有への引継ぎ。
- **Slack API**：上記3 scopes、Bot TokenとSigning Secret、Request URL、app_mention購読、team/app/Bot/user/channel ID、private channelやファイル共有制限、スコープ変更時の再承認。
- **GitHub管理者**：Workers Builds用GitHub連携と専用GitHub Appの対象repoへのインストール、Actionsの利用許可、workflow編集・Secrets／Variables設定、Ruleset・必須チェックを変更できる担当者。
- **GitHub API**：専用Appは `Actions: write`（起動・状態照会）、`Contents: read`・`Pull requests: read`（公開承認の照合案）。Checksの追加権限は、BuildsのPR結果表示の不足を補う実装が必要な場合に改めて承認する。リポジトリへのwriteや全repoアクセスを当然には要求しない。
- **Cloudflare管理者**：会社が承認する管理環境の所有者・管理担当・引継ぎ方法、Workers／DO／R2／Browser Runの作成・Binding・Secrets設定・Logs閲覧、Builds接続、無料枠・超過防止策。会社管理か個人管理かは未確定であり、会社アカウントの新設を前提にしない。
- **Cloudflare API**：デプロイ用は対象アカウントのWorkers Scripts編集、必要なR2作成権限等に限定する。独自ドメインを採用する場合だけ該当ZoneのDNS・Workers Routesの権限も確認する。実行時はBindingsを使い、管理用API TokenをSlackやActionsの設定操作jobへ渡さない。[権限一覧](https://developers.cloudflare.com/fundamentals/api/reference/permissions/)
- **ログ閲覧者**：Slackメンバー全員が詳細ログまで閲覧する必要があるか。Cloudflare管理権限と、結果の閲覧権限は分ける。
- **運用責任者**：曜日・時刻・間隔・基準日、公開対象の承認／締切／競合時の扱い、許容する時刻差、停止・復旧担当、URL・閲覧範囲、画像保存期間、無料枠内の利用上限と枠不足時の対応。

本書は必要条件の整理であり、実際の付与状態を確認したものではない。管理者権限を作業者全員へ付けるのではなく、設定を管理者が代行する方法も選べる。API Token・Secretそのものをヒアリング回答やIssueへ記載しない。

## 10. 検証と導入条件

| 対象要件 | 検証すること |
| --- | --- |
| F1・F3・F6 | 人の操作なしで2回以上継続。30分前の締切直前後、30分程度の遅延、大規模障害時の停止・見送り、対象なし、複数候補、準備失敗、未来ファイルの直リンク、同時アクセスでの版の一貫性 |
| F2・F4・F5・F7 | 親投稿／スレッド内からの依頼、入力不備、変更・停止・再開、旧世代。締切直前・ちょうど・超過、Actions待機中の締切到達で変更全体を拒否し、旧設定・予定を維持。再開日時・受付と完了・返信先を確認 |
| F8 | 別team・channel・user・Bot・偽装リクエスト、OIDC条件不一致、同じevent／operationの再送、本番と検証の混線を拒否。指定2名のうち1名の通常承認、緊急例外の必須チェックと実行者・日時・理由の履歴を確認 |
| F11 | 追加push後の担当者による差分再確認と必須の自動検証。最新コミットの失敗・未完了を合格にせず、PRへ本番Secretsを渡さない |
| F12 | 初回はHTTP応答・予定版と取得版の不一致、429、Token失効、送信結果不明、親投稿の重複、変更依頼スレッドへの誤送信を検出。主要要素・画像読み込み・スマホ撮影の自動テストは安定稼働後に追加 |
| F9 | 公開成果物への資料混入防止、会社Slack承認、権限引継ぎ、無料運用・時刻差の実測、本番移行と復旧の手順確認。設計者以外の担当者による操作・メンテナンスの実演確認 |
| 無料運用 | 枠の直前・到達・不足、同時予約、再試行、消費量不明、共有枠、保存量と整理用枠を検証。超過前に対象処理が止まり、未実施・配信不能が成功表示されないことを確認 |

移行は旧版のbaseline登録→検証用環境の合格→本番の設定レビュー→承認済み手順で切り替え→確認→旧Pages公開手順の停止・README整合の順とする。本番変更・push・公開は別途指示を受けて行う。

実装開始前の要決定事項は、担当者2名のID・公開承認／緊急例外の記録方式・複数候補の選定規則、初期スケジュール、公開URL・閲覧制御、管理環境の所有者、権限と契約、提案値の合意、Workers BuildsのPR結果表示と準備処理の実証。本番導入前に各サービスの無料枠と超過防止策を実証する。本書の作成だけをもって設計承認済みとは扱わない。
