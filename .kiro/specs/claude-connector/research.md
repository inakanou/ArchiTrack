# Research & Gap Analysis: claude-connector（第 1 段）

_2026-11-27、`/kiro-validate-gap claude-connector`。対象は requirements.md（要件1〜11、未承認）。作業ツリーの基準は develop 040069fd に roadmap と spec の 2 コミットを足したもの（ブランチ feat/claude-connector-spec）_

## 1. 要約

- **MCP の土台は無い。** MCP の SDK は依存に入っていない。`/mcp` の経路、保護されたリソースの情報（PRM）の配信、nginx の振り分けも無い。
- **トークンまわりは既にある**（user-authentication #942）。トークンの検証・範囲の確認・利用者ごとの回数制限は、`protect(scope)` が一式で持つ。
- **業務の処理の多くは、要求に依存せずに呼べる。** ただし取得系の多くは閲覧範囲の判定を持たず、route の `requireProjectScope` に頼っている。そして `requireProjectScope` は `req.user` を前提にしている。このため、要求に依存しない判定部品（権限→閲覧範囲→親の一致）を新しく作るのが中心の作業になる。
- **新しく作る部品は 3 つ**：1 回限りのアップロード先、注釈の内容の文字への変換、原画像の縮小。
- **要件の見直しの候補**：工期の欄が無い、現場住所の絞り込みが無い、試験の環境の HTTPS、孤児ファイル、9.9 の値（下の §6）。

## 2. 既存の資産（横断）

### 窓口と認証
- `mountExternalAppOAuth`（`backend/src/oauth/provider.ts:466-505`）は、設定が無ければ null を返して何も載せない（要件1.6 に使える）。
- `protect(scope)` は、認証→回数制限（`rl:external-app:user:<id>`）→範囲の順に通す（`backend/src/middleware/external-app-auth.middleware.ts:198-271`）。
  - 主体は WeakMap に置き、`getExternalAppPrincipal` で読む。主体の形は {userId, clientId, connectionId, scopes}。
  - 401 の挑戦には `resource_metadata` が載る（同:170-178）。
- `protectedResourceMetadataUrl()` は `/.well-known/oauth-protected-resource/mcp` を指す（同:93-97）。ただし、そこを配信する経路は無い。
- 載せ方の前例は `mountExternalAppResourceRoutes`（`/oauth/resource/whoami`、`backend/src/routes/external-app.routes.ts:363-398`）。

### 本文の解析と CSRF・CORS
- app.ts の順序は、helmet(101) → OAuth provider(121) → cors(123) → compression(136) → 外部アプリの経路(147-151) → `express.json({limit:'5mb'})`(157)。
  - `/mcp` とアップロードの受け口（raw 10MB）は、本文の解析を専用に置く必要がある。
- CSRF は経路ごとに掛けている（全体には掛かっていない）。Bearer の窓口は対象外の方針（`backend/src/middleware/csrf.middleware.ts:17-18`）。
- CORS の origin は FRONTEND_URL だけ。Claude はサーバー間で呼ぶため影響は小さいが、要確認。

### nginx（`frontend/nginx.conf`）
- 中継しているのは `/csrf-token`・`/.well-known/oauth-authorization-server`・`/oauth/`（本文の上限 64k）・`/api/`（上限 120m）。
- `/mcp` は SPA の振り先に落ちる。
- 足すもの：`/mcp`、`/.well-known/oauth-protected-resource/mcp`、アップロードの受け口。

### 権限
- `getSharedRBACService().hasPermission(userId, perm)` は要求に依存しない（`backend/src/services/rbac.service.ts:251,449`）。キャッシュは 15 分で、世代による無効化がある。
- 拒否の記録 `recordPermissionCheckFailure` は export されていない（`backend/src/middleware/authorize.middleware.ts:136`）。

### 閲覧範囲
- 要求に依存しないもの
  - `ProjectScopeService.evaluateProjectAccess` / `buildProjectScopeWhere`（`backend/src/services/project-scope.service.ts:48,78`）
  - `findProjectIdOfSurvey` / `findProjectIdOfImage`（`site-survey-project-scope.middleware.ts:38,47`）
  - `recordProjectScopeDenied`（`backend/src/services/project-scope-denial.service.ts:35-71`）
- `requireProjectScope`（`project-scope.middleware.ts:89-93`）は `req.user` を前提にしている。外部アプリの経路は `req.user` を設定しない。

### 出力記録
- `ExportAuditService.record(actorId, {kind, projectId, targetIds, itemCount, externalClientId}, ctx)`（`backend/src/services/export-audit.service.ts:122-183`）が一括で持つもの：
  - 範囲の判定
  - 監査 `DATA_EXPORTED`
  - データ出力の観測（外部アプリ経由も同じ桶で数える）
- `EXPORT_KINDS`（同:33-53）に MCP の読み取りの種別が無い。`PROJECTLESS_EXPORT_KINDS` にも足す必要がある（似た単価・案件の一覧）。

### 監査ログ
- AuditLog の表に外部アプリの列は無く、metadata(Json) だけ。表は不変（トリガー）。
- 画面（`frontend/src/pages/AuditLogs.tsx`、`AuditLogViewer.tsx:317`）は、externalClientId もアプリ名も出していない。

### ストレージ
- `StorageProvider`（`backend/src/storage/storage-provider.interface.ts:49-125`）に presigned PUT は無い。
- R2 の署名付き URL は GET だけ。Local は署名も期限も無い公開 URL を返す。

### 1 回限りの資格の前例
- Redis の `2fa:challenge:<sha256>`（TTL 300 秒）
- `GETDEL` での消費（`oauth-consent.service.ts:309`）
- `SET ... EX NX`

### 定期処理
- Bull の `scheduled-jobs`。前例は external-app-maintenance（毎時 20 分）。
- NODE_ENV=test では登録しない。統合試験は関数を直接呼ぶ。

### 画像
- 素のサムネイルは 200×200 の中央切り抜き（`image-processor.service.ts:189-194`）。
- 注釈付きの縮小画像はブラウザで合成して保存する。寸法はキャンバスの表示寸法のままで不定、JPEG 0.9。
- サーバーで描く `AnnotatedThumbnailService` は封鎖されている。

## 3. Requirement-to-Asset Map

凡例：**Missing**＝無い、**Unknown**＝調べる、**Constraint**＝既存の制約

| 要件 | 流用できる資産 | 差 |
|---|---|---|
| 1 窓口 | `mountExternalAppOAuth`、`protect`、`protectedResourceMetadataUrl`、`clientRegistry`、WeakMap の主体（1.7） | **Missing**：MCP SDK、`/mcp`、PRM の本文、nginx の 2 か所、操作の一覧と範囲の対応表。**Constraint**：PRM のパスに `/mcp` の接尾辞が付く（E2E が値を固定、`e2e/specs/auth/oauth-connections.spec.ts:148`） |
| 2 許可の判定 | `evaluateProjectAccess`、`hasPermission`、`findProjectIdOf*` | **Missing**：要求に依存しない判定部品。範囲の不足を操作のエラーで返す仕組み（`protect` は HTTP の 403）。**Constraint**：権限は `project:read`・`site_survey:read`・`estimate_request:read`/`:update`・`estimate:update` |
| 3 出力と監査 | `ExportAuditService.record`、`recordProjectScopeDenied`、`observeSecurityAnomaly` | **Missing**：MCP の出力の種別、URL とアップロード先の発行の記録、書き込みの監査に外部アプリを残す手段（`ReceivedQuotationService.create` は metadata を受けない）、監査画面のアプリ名、`recordPermissionCheckFailure` の export |
| 4 大きさとエラー | zod の検査の文、各サービスのエラーの型 | **Missing**：15 万文字の制限、ページ送りの共通部品。**Constraint**：429 は MCP の層より前（`protect`）で HTTP として返る |
| 5 案件 | `ProjectService.getProjects(…, scopeWhere)`、`getProject`、`getRelatedCounts`（調査と受領見積の件数を含む） | **Missing**：現場住所の絞り込み（ProjectFilter に無い）。**Constraint**：Project に「工期」の列が無い（5.2 の見直しが要る） |
| 6 調査・写真・注釈 | `SiteSurveyService.findByProjectId`/`findById`、`ImageListService.findBySurveyId`、`AnnotationService.findByImageId` | **Missing**：Fabric の JSON から注釈の種類・文字・寸法を取り出す部品、原画像の縮小（fit:inside）。**Constraint**：素のサムネイルは 200px の切り抜きで代わりにならない。注釈付きの縮小画像の寸法は不定 |
| 7 原寸の URL | `SignedUrlService.getSignedUrlWithValidation(imageId, userId, 'original', 900)`（範囲の判定を含む） | **Missing**：発行の記録。**Constraint**：Local は期限の無い URL なので、7.3 は R2 でしか確かめられない。`validateSurveyAccess` は調査の deletedAt を見ない |
| 8 似た単価 | `SimilarPriceService.search(query, userId)`、`similarPriceQuerySchema` | **Missing**：出力の種別だけ。差は最も小さい |
| 9 アップロード先 | Redis の TTL/GETDEL/NX、`computeOriginalFingerprint`、`ALLOWED_MIME_TYPES`・`MAX_FILE_SIZE`（private、export が要る）、Bull | **Missing**：資格の発行と消費、受け口（上げるだけ・raw 10MB・HTTPS）、仮置き、掃除のジョブ、持ち主の判定。**Constraint**：presigned PUT が無い。R2 の presigned URL は期限まで何度でも使え、POST policy にも対応しない（§4）。MIME は申告の値で判定している。試験の環境は http |
| 10 受領見積の登録 | `ReceivedQuotationService.create(context, input, actorId)`：Buffer で受ける、`origin:{kind:'archibench', readingConfirmedAt}` は実装済みで呼び出し元が無い、`DuplicateOriginalError` は既存の ID を持つ、`lineItemSchema` は trim しない | **Missing**：アップロード先から Buffer を取り出して消費すること、監査の外部アプリ。**Constraint**：ストレージへの送信がトランザクションの中にあり、確定が失敗すると孤児のファイルが残る（10.12 は DB 側だけ満たす）。返す明細の ID は `temp-N` |
| 11 受領見積の読み取り | `findByProjectId(projectId, {include:'all'})`、`findById` | **Missing**：既存の受領見積ごとに「同じ指紋の件数」を数える読み取りの関数（今は create/update の中だけ）。**Constraint**：`findById` は範囲も親の一致も判定しない |

## 4. 外部の調査（2026-11-27）

### MCP の TypeScript SDK
- v2 系が最新の安定版。
  - `@modelcontextprotocol/server` 2.4.0（Apache-2.0）
  - Express 用は `@modelcontextprotocol/express` 2.0.2（express ^4.18 \|\| ^5、依存は cors だけ）
  - Node 用の変換部は `@modelcontextprotocol/node`
- 旧来の `@modelcontextprotocol/sdk` 1.32.2（MIT）は v1 系。
- 脆弱性：
  - GHSA-jm63-cq47-j5jp（server 2.0.0〜2.2.0、別のクライアントへの応答の漏れ、2.3.0 で修正）
  - GHSA-345p-7cg4-v4c7（sdk 1.10〜1.25.3、1.26.0 で修正）
  - GHSA-w48q-cv73-mx4w（DNS rebinding の既定、sdk 1.24.0 で修正）
- 要求ごとに新しいサーバーを作る `createMcpHandler(factory)` が、漏れへの推奨の対策。共有のインスタンスは 2.3.0 以降で拒まれる。
- Host・Origin の検査は `hostHeaderValidation`・`originValidation` で行う。
- `/mcp` に本文の解析を付けない。`createMcpExpressApp()` は 100KiB の上限を足すので使わない。
- 出典：https://ts.sdk.modelcontextprotocol.io/v2/ 、https://osv.dev/vulnerability/GHSA-jm63-cq47-j5jp 、https://claude.com/docs/connectors/building/files.md

### MCP 仕様（最新 2026-07-28）の認可
- RFC 9728 の PRM は必須で、`authorization_servers` を 1 件以上入れる。
- 401 の `WWW-Authenticate` に `resource_metadata` を載せるか、パスを挿入した well-known（`/.well-known/oauth-protected-resource/mcp`）に置く。
- 範囲の不足は 403 `insufficient_scope`。
- RFC 8707 の audience の検証は必須（#942 で実装済み）。トークンの素通しは禁止。
- `offline_access` を PRM の `scopes_supported` に入れない。
- 出典：https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization

### Claude のカスタムコネクタ
- 通信：Streamable HTTP を推奨（SSE は非推奨へ移行中）。
- 上限：ツールの結果は約 15 万文字で、1 回の呼び出しは 240 秒で打ち切られる（claude.ai・Desktop）。
- 画像：結果に入れられる。大きさの上限はコネクタの文書に記載が無い。
- PRM：`resource` を利用者が入力した URL と完全一致させる。`authorization_servers` は先頭だけが使われる。
- 送信元：`160.79.104.0/21`。
- 承認の確認：readOnly・destructive の hint で変わるが、利用者と組織の設定にもよる。
- 出典：https://claude.com/docs/connectors/building.md 、https://claude.com/docs/connectors/building/authentication.md 、https://platform.claude.com/docs/en/api/ip-addresses

### R2 の presigned URL
- 期限まで何度でも使える。POST policy（大きさの範囲）には対応しない。
- 条件つきの PUT（`If-None-Match: *`）には対応するが、署名に含めたときに強制されるかは未確認。
- Claude の file transfers（beta）はディレクトリ掲載のコネクタだけで、URL で追加したカスタムコネクタは対象外。
- 出典：https://developers.cloudflare.com/r2/api/s3/presigned-urls/

## 5. 実装の選択肢

### 案 A：既存の部品を広げる
- `/oauth/resource/` の経路に MCP の処理を足す。業務の route の判定部品（`requireProjectScope` など）を外部アプリの主体にも対応させる。
- ✅ 新しいファイルが少ない
- ❌ 画面用の route の判定に外部アプリの分岐が混ざる。`requireProjectScope` の利用者は多く、影響が広い
- ❌ MCP の 1 本の窓口に、Express の route 単位の判定は合わない

### 案 B：新しい connector の層を作る
- `backend/src/connector/`（仮）に次のものを置く。
  - MCP の窓口（要求ごとのサーバー）
  - 操作の一覧
  - 要求に依存しない判定部品（権限→範囲→親の一致→出力記録）
  - アップロード先
- 業務のサービスはそのまま呼ぶ。
- ✅ 責務が分かれ、画面の経路に影響しない
- ✅ 操作ごとの判定と出力記録を 1 か所で強制できる（漏れを試験で見つけやすい）
- ❌ 判定の規則が route 側と二重になる（同じ ProjectScopeService を使い、食い違いは試験で抑える）

### 案 C：混合（推奨の候補）
- 案 B を土台にし、業務のサービスに小さな拡張だけを入れる。
  - `ReceivedQuotationService.create` の監査に外部アプリを渡す入力
  - 同じ指紋の件数を数える読み取りの関数
  - `ExportKind` の追加
  - `ALLOWED_MIME_TYPES`・`MAX_FILE_SIZE`・`recordPermissionCheckFailure` の export
  - 監査画面でのアプリ名の表示
- アップロード先は自前の受け口にする。R2 の presigned PUT では 1 回限りと大きさの上限と SHA-256 の応答（9.4〜9.6）を満たせない。
  - 受け口では、資格を Redis で 1 回だけ消費し、流し込みの途中で 10MB を強制してから仮置きする。
- ✅ 判定の一元化と、既存の業務の規則の再利用を両立する
- ❌ 業務のサービスの改修が複数の spec（estimate-request・user-authentication の監査画面）にまたがる

## 6. 要件への影響（承認の前に見直す候補）

1. **5.2 の「工期」**：Project に工期の列が無い。工期は契約書・工程表が持つ。外すか、出所（例：契約書の工期）を明記する。
2. **5.1 の「現場住所で絞り込み」**：今の案件の検索は、名称・取引先・担当者だけ。足すか、既存の検索の欄に合わせる。
3. **9.3 の「HTTPS でだけ」**：試験の環境は http。本番の条件として、試験では確かめ方を決める（例：発行する URL の scheme を設定から作り、本番の設定を単体の試験で確かめる）。
4. **9.9 の「1 時間」**：要件の段階で利用者の判断を待っている値。
5. **10.12 の「原本も登録しない」**：今の受領見積の登録は、確定に失敗するとストレージに孤児のファイルを残す。connector の側で補償する（失敗時に消す、または掃除のジョブ）か、estimate-request の既存の不具合として扱うかを決める。
6. **6.3 の縮小画像**：注釈付きの縮小画像は寸法が不定。15 万文字に収まらないときの扱い（さらに縮める）を設計で決める。

**反映（2026-11-27、利用者の指示「進めて」）**：1〜4・6 は requirements.md に入れた（要件5.1・5.2・6.7・9.3・9.9・9.11）。5 は Adjacent expectations に書き、estimate-request の既存の不具合として connector の実装の前に直す（直し方の形は利用者の判断を待っている）。

## 7. 規模とリスク

- **規模：L（1〜2 週間）**。新しい層（窓口・判定・11 の操作）、アップロードの受け口と掃除のジョブ、業務のサービスの小さな改修 5 か所、nginx と Railway の配備、MCP のクライアントを使った統合試験と E2E。
- **リスク：Medium〜High**
  - SDK v2 は新しく、2.3.0 未満に漏れの脆弱性がある（版の固定と、要求ごとのサーバーで抑える）
  - Claude の実機での確認（PRM の発見、画像の表示）は公開された環境でしかできない（70.2 の検証の前例がある）
  - 権限と閲覧範囲の判定が route と二重になる

## 8. 設計へ持ち越す調べもの（Research Needed）

1. MCP SDK の具体の版。zod 4・Express 5・ESM（node>=22）との相性と、要求ごとのサーバーの組み立て方。
2. 範囲の不足（2.2）と回数の超過（4.4）を、HTTP の 403・429 で返すか、MCP の操作のエラーで返すか。Claude がどちらを読めるか。
3. 画像の縮小の寸法と JPEG の品質（15 万文字・base64 の大きさの目安）。claude.ai の画像の表示の実機確認。
4. アップロードの受け口の形。HTTP の方法、本文の型、中身の検査（申告の MIME だけか、先頭の数バイトも見るか）、nginx の本文の上限と 413。
5. 受領見積の登録での孤児ファイルの補償。
6. nginx を経由する `/mcp` のタイムアウトとバッファリング（Streamable HTTP の応答の流し方）。Railway のエッジの 2 段を含む。
7. Host・Origin の検査の許可の一覧を、Railway の環境ごとに作る方法。
8. 注釈（Fabric の JSON）の種類ごとに、取り出す文字・寸法の対応表。

---

# 設計の段階の調べもの（2026-11-27、`/kiro-spec-design claude-connector`）

## Summary
- **Feature**: `claude-connector`
- **Discovery Scope**: New Feature（Complex Integration）。full の discovery を行った
- **Key Findings**:
  - SDK v2 の `createMcpHandler(factory)` は要求ごとにサーバーを作る。`legacy: 'stateless'` で、2025 年代のプロトコルの Claude を受けられる
  - 範囲の不足は、SDK の `scopeChallenge` による HTTP 403 `insufficient_scope` で返すと、Claude が再同意を促して同じ呼び出しをやり直す。`isError` では認証をやり直さない
  - nginx の共通の中継の設定は Host を書き換えないため、Host の検査には `/mcp` の location での `proxy_set_header Host $host` が要る

## Research Log

### MCP SDK v2 の組み込み
- **Sources Consulted**: https://ts.sdk.modelcontextprotocol.io/v2/ 、npm の tarball（server 2.4.0・node 2.1.2・express 2.0.2）、https://claude.com/docs/connectors/building/lazy-authentication.md 、https://claude.com/docs/connectors/building/testing.md
- **Findings**:
  - `toNodeHandler(handler)(req, res, req.body)`。第 3 引数に関数を渡すと捨てられるため、`app.post('/mcp', node)` とは直接つながない
  - `AuthInfo` は `{token, clientId, scopes, expiresAt?, resource?, resourceMetadataUrl?, extra?}`。操作の中では `ctx.http?.authInfo` で読む
  - `registerTool` は zod v4 のスキーマをそのまま受ける。`isError` の文は、投げた例外の文がそのまま LLM に届く
  - `responseMode: 'json'` にすると、途中の通知は捨てられ、SSE を使わない
  - Host・Origin の検査はホスト名だけで比べる。`X-Forwarded-Host` は見ない。Origin の無い要求は通る
  - `@modelcontextprotocol/node` は hono と @hono/node-server に依存する
- **Implications**: 経路だけの `express.json`、`req.auth` の組み立て、例外の文を安全な文に替える部品（ToolErrors）、nginx の Host の設定が要る

### 未確認のまま実装で確かめる点
- Claude が `/mcp` の 429 をどう扱うか（再試行するか、Retry-After を守るか）
- 画像の base64 を 15 万文字の上限に数えるか。設計では数える側に倒した
- Origin の許可の一覧（公開のホスト、claude.ai、claude.com）で Claude の要求を弾かないか
- `@modelcontextprotocol/server` が持つ zod と、手元の zod 4.6 が一本にまとまるか（`npm ls zod`）

## Architecture Pattern Evaluation

| Option | Description | Strengths | Risks / Limitations | Notes |
|--------|-------------|-----------|---------------------|-------|
| ゲートウェイ＋操作の表（採用） | connector の層の `runTool` が、判定・出力の記録・大きさ・エラーを全操作に強制する | 漏れを試験で見つけやすい。画面の経路に影響しない | 判定の規則が route 側と二重になる | 同じ ProjectScopeService を使い、試験で食い違いを抑える |
| route の判定部品を外部アプリにも対応させる | `requireProjectScope` を広げる | 新しい判定が要らない | MCP の 1 本の窓口に route 単位の判定が合わない。画面の経路への影響が広い | 採らない |

## Design Decisions

### Decision: 1 回限りのアップロード先を DB の表で持つ
- **Context**: 9.2・9.5・9.9・9.10。R2 の presigned URL は期限まで何度でも使え、大きさの上限も付けられない
- **Alternatives Considered**:
  1. Redis の TTL と GETDEL
  2. DB の表と条件つきの更新
- **Selected Approach**: 2。トークンの SHA-256 を一意の鍵にし、状態の遷移を条件つきの更新で 1 回に限る
- **Rationale**: 上げたファイルは期限（5 分）の後も、登録まで最長 1 時間待つ。持ち主・案件・用途・状態の判定と後始末を、1 か所で扱える
- **Trade-offs**: 表とマイグレーションが 1 つ増える
- **Follow-up**: 受け取りの同時実行（同じトークンの 2 つの PUT）を統合の試験で確かめる

### Decision: 登録に失敗したらアップロード先を戻す
- **Context**: 10.3・10.12。入力の誤りで登録に失敗するたびに、原本を上げ直させない
- **Selected Approach**: `claim` で `CLAIMED` にし、失敗なら `UPLOADED` に戻す。成功なら `CONSUMED`
- **Trade-offs**: 1 時間の中なら同じ原本でやり直せる。一度使った識別子（`CONSUMED`）は使えない

### Decision: 範囲の不足は step-up の 403、回数の超過は既存の 429
- **Context**: 2.2・4.4
- **Selected Approach**:
  - 書き込みの操作に `scopeChallenge: requireScopes('write')` を付ける
  - 回数の超過は `protect()` の 429 と `Retry-After` のままにする
- **Rationale**: Claude は 403 `insufficient_scope` でだけ再同意を促す。429 は user-authentication の要件51 の形を変えない
- **Follow-up**: Claude の 429 の扱いを実機で確かめる

### Decision: 画像の大きさは base64 で 120,000 文字以下にする
- **Context**: 4.1・6.7
- **Selected Approach**: 長辺 1024px・品質 80 から、768px・品質 70、512px・品質 60 の順に縮める。それでも超えれば外す
- **Rationale**: 画像を上限に数えるかが未確認のため、数える側に倒す

## Synthesis
- **一般化**
  - 11 の操作は「判定→業務のサービス→出力の記録→大きさ」の同じ形をとる。これを `ToolDefinition` と `runTool` に一般化した
  - 第 2 段の操作も同じ表に足せる（実装は第 1 段の 11 件だけ）
- **作るか採るか**
  - MCP の窓口は公式 SDK v2 を採った
  - Host の検査は `@modelcontextprotocol/express` を採った
  - 署名付き URL は既存の SignedUrlService を使う
  - 1 回限りのアップロード先は作った。R2 では満たせないため
- **簡素化**
  - Redis を使わず、DB の表だけで済ませた
  - 新しい環境変数を作らず、`OAUTH_RESOURCE_URL` から公開の origin を作る
  - 操作ごとの専用のサービスを作らず、tools のファイルが業務のサービスを直接呼ぶ

## Risks & Mitigations
- SDK v2 の新しさ：版を固定し、要求ごとのサーバーと操作の名前の固定の試験で守る
- Claude の実機の挙動（429、画像、Origin）：公開の環境で、利用者の操作で確かめる（user-authentication タスク70.2 の前例）
- 判定の二重化：ConnectorGuard の試験で、画面の経路と同じ範囲内・範囲外の利用者を使う
- estimate-request タスク127 が先に要る：tasks で、受領見積書の登録の操作の前に置く

---

# 設計のレビューを受けた見直し（2026-11-27、`/kiro-validate-design` の NO-GO を受けて）

## Railway のエッジの上限（利用者の指摘「短時間で多量のリクエストを受けると一定期間拒否する」）
- **Sources Consulted**: https://docs.railway.com/networking/public-networking/specs-and-limits 、https://docs.railway.com/networking/waf 。コミュニティの報告（station.railway.com の 429 の事例）は、取得できず未確認
- **Findings**（公式）:
  - 1 ドメインあたり毎秒約 11,000 要求、1 接続あたり 10,000 要求（"This information is subject to change at any time."）
  - HTTP の要求は、データが流れ続ければ最長 15 分。無通信 5 分で切れる。本文は 5 分以内に上げ終える
  - Under Attack Mode の間は "Non-browser traffic is blocked"。API だけのドメインでは全ての要求が止まる。常時の防御ではなく、攻撃の最中の手段
  - 公式の資料に、短い時間の自動の拒否の値は無い
- **Implications**:
  - 要求の数を減らす設計にする：写真を 10 枚まで、原寸の URL を 50 枚までまとめて返す。一覧は 50 件。詳細に注釈の要約を含める
  - 原寸の取り出しは R2 へ直接行かせる（Railway を通らない）
  - 再試行の案内を、エラーの文に入れる
  - Under Attack Mode の間は connector が使えないことを、運用の手引きに書く

## レビューの指摘への対応
| 指摘 | 対応 |
|------|------|
| トークンを経路に置くと、Sentry の route・エラーの instance・nginx の error_log に残る | `PUT /connector-uploads/:slotId` に `Authorization: Bearer` で送る形に替えた。クエリにも置かない |
| nginx の本文の既定 1MB、認証の前の本文の読み込み | location ごとの上限（4m・11m）、JSON の 413、本文を読む前の照合（IP の回数制限・トークン・Content-Length・種類・状態の変更） |
| 出力の記録が大きさの調整の前 | 順序を「実行→大きさ→記録」に替えた。件数は固定のページ（50）で作り直さない |
| 型・スキーマ・拒否の記録・監査画面・受領見積書の読み取り・原寸の URL の論理削除・API の表・発行の時点の種類・後始末と CLAIMED・タスク127 | design.md の該当の節に反映した |

## 利用者の判断（2026-11-27）
- 急増の検知の閾値は、既定（1 時間に 50 件）で始める。staging の実機の確認で普段の作業の記録の件数を数え、足りなければ本番だけ `SECURITY_ALERT_DATA_EXPORT_THRESHOLD` を上げる
  - 採らなかった案：Claude 経由を別に数える（要件3.5 の改訂が要り、検知の穴になる）

## 再レビュー（2 回目・3 回目）の対応
- 2 回目の NO-GO
  - 指摘：コメントと注釈の文字が上限の計算に入っていなかった
  - 対応：欄の大きさが限られない結果を、1 件ずつ測って予算（145,000 文字）まで詰める形にした。注釈には上限を置いた（1 欄 500 字・50 件・合計 5,000 字）。JSON は `content` の 1 か所だけに入れる
- 3 回目の NO-GO
  - 指摘：受領見積書の明細行に、件数の上限も続きも無かった
  - 対応：明細行も予算まで詰め、`cursor` で続ける。1 件の文字の欄は 2,000 字で切る（DB に上限の無い名称・規格・単位・備考を含む）
  - あわせて直した点：続きの手掛かりに操作の名前と対象の鍵を入れた。50 の倍数でない offset を拒む。並びのキーを操作ごとに書いた
- 案件の概要は 5,000 字が上限（`backend/src/schemas/project.schema.ts:199`）なので、詳細の 1 件に収まる
