# Design Document

## Overview

**Purpose**: claude-connector は、Claude Desktop・claude.ai に登録したリモート MCP コネクタから、利用者が自分の権限と閲覧範囲の中で ArchiTrack を操作できるようにする。user-authentication の外部アプリの認可（要件46〜51、#942）が発行したトークンで呼べる窓口 `/mcp` と、第 1 段の 11 の操作、1 回限りのアップロード先を持つ。

**Users**:
- システムユーザー・積算担当者・見積担当者：Claude に案件・現場調査・写真・似た単価・受領見積書を読ませ、業者の見積を受領見積書として登録させる
- システム管理者：Claude 経由の出力と書き込みを、監査ログで利用者と外部アプリの両方から追う

**Impact**:
- backend に connector の層（`backend/src/connector/`）を足し、`/mcp`・保護されたリソースの情報・アップロードの受け口を載せる
- DB に 1 回限りのアップロード先の表を足す
- 出力の記録の種別と監査ログの種別を足し、監査ログの画面で外部アプリの名称を出す
- 受領見積書のサービスに、外部アプリの記録と、同じ指紋の件数の読み取りを足す
- frontend の nginx に 3 つの経路を足す

### Goals
- 操作のたびに、接続の範囲・利用者の今の権限・今の閲覧範囲で判定し、画面と同じ結果を返す
- Claude 経由の業務データの読み取りを、すべて出力として記録する
- 業者の見積の原本を、会話の文脈に載せずに 1 回限りのアップロード先へ上げ、受領見積書に添える
- 結果を 15 万文字以内に収め、失敗の理由を Claude が直せる文で返す

### Non-Goals
- 認可サーバー・同意の画面・トークンの発行と失効・利用者ごとの回数制限の仕組み（user-authentication）
- 受領見積書の更新・削除・読取の確認の戻し
- 提出版の取り込みと見積への反映（第 2 段）
- サーバーでの注釈付き画像の描画、写真の ZIP
- ローカルの接続方式（stdio）、個人用アクセストークン、Claude の file transfers（ディレクトリ掲載のコネクタだけが対象）

## Boundary Commitments

### This Spec Owns
- 窓口 `/mcp`（Streamable HTTP、要求ごとのサーバー）と、保護されたリソースの情報 `/.well-known/oauth-protected-resource/mcp` の本文
- 第 1 段の 11 の操作の名前・入力・結果の形・必要な範囲
- 操作ごとの許可の判定（権限→閲覧範囲→親の一致）と、その拒否の記録の呼び出し
- 操作ごとの出力の記録の呼び出しと、connector の出力の種別（`connector_*`）
- 結果の大きさの上限・ページ送りの手掛かり・操作のエラーの形
- 1 回限りのアップロード先（表 `connector_upload_slots`、受け口 `PUT /connector-uploads/:slotId`、後始末の定期処理）と、監査の種別 `CONNECTOR_UPLOAD_ISSUED`
- 注釈の内容の文字への変換、写真の縮小
- nginx の `/mcp`・`/.well-known/oauth-protected-resource/mcp`・`/connector-uploads/` の振り分けと、それぞれの本文の上限

### Out of Boundary
- トークンの検証・範囲の確認・回数制限（`createExternalAppAuth().protect()`。user-authentication）
- 受領見積書の欄の検査・二重登録の判定・指紋の計算・確認の経路の保存（estimate-request の `ReceivedQuotationService`）
- 確定しなかった登録でファイルを残さないこと（estimate-request タスク127、Requirement 14.8）
- 似た単価の候補・按分・範囲外の伏せ方（unit-price-ledger の `SimilarPriceService`）
- 写真の署名付き URL の発行と期限（site-survey の `SignedUrlService`）
- 閲覧範囲・出力の記録・異常の検知の仕組み（user-authentication の `ProjectScopeService`・`ExportAuditService`・`observeSecurityAnomaly`）

### Allowed Dependencies
- user-authentication：`MountedExternalAppOAuth`（`externalAppAuth`・`clientRegistry`・`resourceUrl`）、`getExternalAppPrincipal`、`getSharedRBACService().hasPermission`、`getSharedProjectScopeService()`、`recordProjectScopeDenied`、`recordPermissionCheckFailure`（export を足す）、`observeSecurityAnomaly`、`ExportAuditService`、`AuditLogService`
- project-management：`ProjectService.getProjects`・`getProject`・`getRelatedCounts`
- site-survey：`SiteSurveyService.findByProjectId`・`findById`、`ImageListService.findBySurveyId`、`AnnotationService.findByImageId`、`SignedUrlService.getSignedUrlWithValidation`、`findProjectIdOfSurvey`・`findProjectIdOfImage`、`ImageProcessorService`
- unit-price-ledger：`SimilarPriceService.search`、`SimilarPriceQuery` の型（入力のスキーマは connector が JSON 向けに持つ）
- estimate-request：`ReceivedQuotationService.create`・`findByProjectId`・`findById`・`countSharedOriginals`（足す）、`findProjectIdOfEstimateRequest`、`findProjectIdOfReceivedQuotation`（足す）、`computeOriginalFingerprint`・`ALLOWED_MIME_TYPES`・`MAX_FILE_SIZE`（export を足す）、明細行と台帳の欄の上限の値（`LINE_ITEM_FIELD_LIMITS` など）
- 共通：`getStorageProvider()`、`ScheduledJobDefinition`、Prisma、logger
- **依存の向き**：types → schemas → guard・budget・annotation → tools → server → routes → app.ts。connector の層は業務のサービスを呼ぶが、業務のサービスは connector を import しない。tools は Express の `Request` を受けず、`ConnectorCallContext` だけを受ける

### Revalidation Triggers
- user-authentication：`ExternalAppPrincipal` の形、範囲の値（`read`・`write`）、`protect()` の 401・429 の応答、`OAUTH_RESOURCE_URL` の決まり
- 業務のサービスの戻り値の形（`ProjectInfo`・`SiteSurveyDetail`・`SimilarPriceCandidate`・`ReceivedQuotationInfo`）の欄の追加・削除
- 受領見積書の作成の入力（`CreateReceivedQuotationInput`・`QuotationOrigin`）の変更
- 操作の名前・入力・結果の形の変更（ArchiBench の architrack-exchange のスキルが写しを持つ）
- アップロードの受け口の URL・方法・応答の形の変更（ArchiBench の PC 側の手順が使う）
- MCP SDK の大きな版の変更、Claude のコネクタの上限（15 万文字・240 秒）の変更

## Architecture

### Existing Architecture Analysis
- `mountExternalAppOAuth`（`backend/src/oauth/provider.ts`）は、`OAUTH_ALLOWED_CLIENTS` が無ければ null を返し、何も載せない。connector も、この戻り値があるときだけ載せる（1.6）
- `protect(scope)` は認証→回数制限（利用者ごと、1 分 120 回）→範囲の順に通し、主体を WeakMap に置く。401 には `resource_metadata` を、429 には `Retry-After` と `retryAfterSeconds` を付ける
- 業務の取得系のサービスは閲覧範囲を判定せず、route の `requireProjectScope`（`req.user` が前提）に頼る。外部アプリの経路は `req.user` を設定しないため、connector は要求に依存しない判定を自分で持つ
- 本文の解析：`express.json({limit:'5mb'})` は `backend/src/app.ts` で全体に掛かる。外部アプリの経路は、それより前に経路ごとの解析で載っている
- nginx は `/mcp` を SPA の振り先に落とす。共通の中継の設定（`frontend/nginx-proxy-params.conf`）は `Host` を書き換えないので、backend には内部のホスト名が届く

### Architecture Pattern & Boundary Map

```mermaid
graph TB
    Claude --> Nginx
    LocalPC --> Nginx
    Nginx --> McpRoute
    Nginx --> PrmRoute
    Nginx --> UploadRoute
    McpRoute --> HostCheck
    HostCheck --> Protect
    Protect --> McpHandler
    McpHandler --> ServerFactory
    ServerFactory --> Tools
    Tools --> Guard
    Tools --> Budget
    Tools --> Exporter
    Tools --> BusinessServices
    Tools --> UploadSlots
    UploadRoute --> UploadSlots
    UploadSlots --> Storage
    CleanupJob --> UploadSlots
    Guard --> ScopeService
    Guard --> Rbac
    Exporter --> ExportAudit
```

**Architecture Integration**:
- 採る形：ゲートウェイ＋操作の表（research.md 案 C）
  - connector の層が、許可の判定と出力の記録を、すべての操作で 1 か所の手順（`runTool`）として強制する
  - 業務の規則は既存のサービスに任せる
- 業務の境界：業務のサービスへの改修は、受領見積書の 2 点と export の追加だけにする
  - 例外：`ProjectService.buildOrderBy` に `id` の二番目の並び（昇順）を足す。続きを取る時の順を決めるためで、主の並びは変えないので画面の並びは変わらない（2026-11-28 の利用者の判断）
  - 例外：`SiteSurveyService.findByProjectId` にも `id` の二番目の並び（昇順）を足す。続きを取る時の順を決めるためで、主の並びは変えないので画面の並びは変わらない（2026-11-28 の利用者の判断）
- 守る既存の形：
  - 経路の factory と deps の型（`createExternalAppResourceRoutes(auth, registry)` と同じ形）
  - 共有インスタンスの取得口
  - `ScheduledJobDefinition`
  - `ExportAuditService.record` の `externalClientId`
- 新しい部品の理由は Components の各節に書く

### Technology Stack

| Layer | Choice / Version | Role in Feature | Notes |
|-------|------------------|-----------------|-------|
| Backend / MCP | `@modelcontextprotocol/server` 2.4.x（Apache-2.0、版は固定） | ツールの登録、`createMcpHandler`（要求ごとにサーバーを作る）、`scopeChallenge` | 2.3.0 未満は応答の漏れの脆弱性（GHSA-jm63-cq47-j5jp）。zod ^4.2 を通常の依存に持つ |
| Backend / MCP | `@modelcontextprotocol/node` 2.1.x（Apache-2.0、固定） | `toNodeHandler` で Express の要求を渡す | 依存に hono と @hono/node-server が入る |
| Backend / MCP | `@modelcontextprotocol/express` 2.0.x（Apache-2.0、固定） | `hostHeaderValidation`・`originValidation` | 依存は cors だけ |
| Backend / Services | Express 5.3・zod 4.6・sharp（既存） | 経路・入力の検査・画像の縮小 | 変更なし |
| Data / Storage | PostgreSQL（Prisma 7）・R2／Local（既存の `StorageProvider`） | アップロード先の表、仮置きのファイル | 表を 1 つ足す |
| Infrastructure | nginx（frontend の既存のイメージ）・Bull の `scheduled-jobs` | 3 つの振り分け、後始末の定期処理 | 新しい環境変数は無い |

## File Structure Plan

### Directory Structure
```
backend/src/connector/
├── connector.types.ts              # ConnectorCallContext・ConnectorRequestInfo・ToolDefinition・defineTool・ToolOutcome・ConnectorError の型
├── connector-config.ts             # OAUTH_RESOURCE_URL から公開の origin・許可するホストを作り、本番の https を検査（9.3, 9.11）
├── mount-connector.ts              # app.ts から呼ぶ。/mcp・PRM・受け口を載せる（1.1, 1.6）
├── protected-resource-metadata.ts  # PRM の本文（1.2）
├── mcp-server-factory.ts           # 要求ごとに McpServer を作り、操作の表を登録する（1.5, 1.7）
├── run-tool.ts                     # すべての操作の共通の手順：判定→実行→出力の記録→大きさ→エラーの変換（2.*, 3.*, 4.*）
├── connector-guard.ts              # 権限→閲覧範囲→親の一致の判定と拒否の記録（2.1-2.7, 3.4）
├── result-budget.ts                # 15 万文字の検査、ページ送りの手掛かり（4.1, 4.2）
├── tool-errors.ts                  # 操作のエラーの文と、例外の安全な変換（4.3, 4.5, 3.6）
├── annotation-summary.ts           # 注釈の JSON → 種類・文字・寸法（6.4）
├── photo-renderer.ts               # 注釈付きの縮小画像・原画像の縮小・上限に収まらないときの外し（6.3, 6.5-6.7）
├── tools/                          # 操作の群ごとに、操作のファイルと入力のスキーマのファイル（*.schemas.ts）を対にする（並行の実装で同じファイルを触らない）
│   ├── project-tools.ts            # list_projects, get_project（5.*）
│   ├── site-survey-tools.ts        # list_site_surveys, get_site_survey, get_survey_photos, get_survey_photo_original_urls（6.*, 7.*）
│   ├── similar-price-tools.ts      # search_similar_prices（8.*）
│   ├── received-quotation-tools.ts # list_received_quotations, get_received_quotation, register_received_quotation（10.*, 11.*）
│   └── upload-tools.ts             # create_upload_slot（9.1, 9.2, 9.8）
│   └── *.schemas.ts                # 上の各ファイルと対の入力のスキーマ（connector 専用の JSON 向け）
├── upload/
│   ├── upload-slot.service.ts      # 発行・受け取り・使用の取得と戻し・持ち主の判定（9.*, 10.2, 10.3）
│   ├── upload.routes.ts            # PUT /connector-uploads/:slotId（本文を読む前の照合、送信元 IP ごとの回数制限。9.4-9.7）
│   └── upload-cleanup.job.ts       # 発行から 1 時間を過ぎたものの後始末（9.9）
backend/prisma/migrations/<timestamp>_connector_upload_slots/migration.sql
```

### Modified Files
- `backend/package.json` — MCP の 3 つのパッケージを固定の版で足す
- `backend/prisma/schema.prisma` — `ConnectorUploadSlot` と状態の enum を足す
- `backend/src/app.ts` — `mountExternalAppOAuth` の戻り値があるとき、全体の `express.json` より前に `mountConnector` を呼ぶ
- `backend/src/jobs/scheduled-job-runner.ts` — `createScheduledJobDefinitions` に `connector-upload-cleanup` を足す
- `backend/src/services/export-audit.service.ts` — `EXPORT_KINDS` に `connector_*` の 9 種を足し、案件の無い種別（`connector_project_list`・`connector_similar_prices`）を `PROJECTLESS_EXPORT_KINDS` に足す
- `backend/src/schemas/export-audit.schema.ts` — 出力の記録の API の本文で受ける種別の enum から `connector_*` を外す（connector の種別はサーバーの内部だけが記録する）
- `backend/src/types/audit-log.types.ts` — `CONNECTOR_UPLOAD_ISSUED` を足す
- `backend/src/middleware/authorize.middleware.ts` — `recordPermissionCheckFailure` を export し、metadata に足す `externalClientId` を任意の引数で受ける
- `backend/src/services/project-scope-denial.service.ts` — `recordProjectScopeDenied` の context に任意の `externalClientId` を足し、監査の metadata に残す（3.4, 3.7）
- `backend/src/middleware/estimate-request-project-scope.middleware.ts` — `findProjectIdOfReceivedQuotation(prisma, id)` を足す。受領見積書の `projectId`、無ければ見積依頼の案件を返し、受領見積書か見積依頼の `deletedAt` が入っていれば null を返す
- `backend/src/services/received-quotation.service.ts`
  - `QuotationOrigin` の `archibench` に `externalClientId` を足し、作成の監査ログの metadata に残す（3.2）
  - `countSharedOriginals(quotation)` を足す（11.2）
  - `computeOriginalFingerprint`・`ALLOWED_MIME_TYPES`・`MAX_FILE_SIZE` を export する
- `backend/src/routes/audit-log.routes.ts` — 単体のルーターを `createAuditLogRoutes(deps: { resolveExternalAppName?: (clientId: string) => string | null })` に替え、今の default export は resolver なしの呼び出しで残す。一覧の応答で、metadata の `externalClientId`・`clientId` から外部アプリの表示名を `externalAppName` として添える（3.7）
- `backend/src/app.ts`（監査ログ）— 外部アプリの設定が有効なら `createAuditLogRoutes({ resolveExternalAppName })` で載せる。無効なら resolver なしで載せる
- `frontend/src/utils/audit-log-actions.ts` — 詳細の「外部アプリ」の欄を 1 つにし、`externalAppName` があれば「名称（clientId）」、無ければ `clientId` または `externalClientId` を出す。`CONNECTOR_UPLOAD_ISSUED` と `connector_*` の表示名を足す
- `frontend/nginx.conf` — 3 つの location を足す。どれも既存と同じ `$request_uri` の文字の検査と、JSON の 413（`@api_payload_too_large` と同じ形）を置く
  - `= /mcp`：`client_max_body_size 4m`、`proxy_set_header Host $host`
  - `= /.well-known/oauth-protected-resource/mcp`：本文なし
  - `~ "^/connector-uploads/[0-9a-f-]{36}$"`（波括弧を含むので引用符で囲む）：`client_max_body_size 11m`、`proxy_request_buffering off`
- `backend/.env.example`・`docs/` — 新しい環境変数は無い。`OAUTH_RESOURCE_URL` が `/mcp` の窓口とアップロード先の origin を決めることを書く

## System Flows

### 操作の呼び出し

```mermaid
sequenceDiagram
    participant C as Claude
    participant N as nginx
    participant P as protect
    participant H as McpHandler
    participant R as runTool
    participant G as Guard
    participant S as BusinessService
    participant E as ExportAudit
    C->>N: POST mcp Bearer token
    N->>P: Host set to public host
    P-->>C: 401 or 429 when rejected
    P->>H: principal and req auth
    H->>H: new McpServer per request
    H-->>C: 403 insufficient scope for write tool on read connection
    H->>R: tools call
    R->>G: authorize permission and project
    G-->>R: allowed or forbidden or not found
    R->>S: call service
    S-->>R: data
    R->>R: fit to budget
    R->>E: record export of returned items
    R-->>C: result or isError
```

- 書き込みの範囲の不足は、SDK の `scopeChallenge: requireScopes('write')` で操作の前に HTTP 403 `insufficient_scope` を返す。Claude はこれで再同意を促す（2.2）
  - 2026-11-29 の staging の実測（tasks の 9.9）では、Claude は同意の画面を自動で開かず、コネクタの設定からつなぎ直すよう利用者に案内した。つなぎ直しで `read write` の同意を経た後は通る
- 出力の記録は、大きさに合わせた後の、実際に返すデータの件数と ID で行う。記録が失敗したときは結果を返さない（記録の無い出力をしない。site-survey 39.7 と同じ順）

### 原本の受け渡しと登録

```mermaid
sequenceDiagram
    participant C as Claude
    participant L as LocalPC
    participant T as Tools
    participant U as UploadSlotService
    participant Q as ReceivedQuotationService
    C->>T: create upload slot
    T->>U: issue
    U-->>C: upload url and slot id
    C->>L: pass url and token
    L->>U: PUT file with bearer token
    U-->>L: sha256 and size
    C->>T: register received quotation with slot id
    T->>U: claim slot
    U-->>T: file buffer
    T->>Q: create with file and origin
    Q-->>T: quotation and shared count
    T->>U: mark consumed and delete staging
    T-->>C: id and fileSha256
```

**アップロード先の状態**：`ISSUED` → `UPLOADED` → `CLAIMED` → `CONSUMED`
- 受け取りは `ISSUED` かつ期限の前だけ、条件つきの更新で 1 回に限る
- 登録は `UPLOADED` を `CLAIMED` に変えてから行う。失敗したら `UPLOADED` に戻し、Claude が入力を直して同じ識別子で登録をやり直せる
- 成功したら `CONSUMED` にし、仮置きのファイルを消す
- 発行から 1 時間を過ぎた行と仮置きのファイルは、後始末の定期処理が消す。`CLAIMED` の行は、`claimedAt` から 5 分の間は消さない（登録の途中で消さない）

## Requirements Traceability

| Requirement | Summary | Components | Interfaces | Flows |
|-------------|---------|------------|------------|-------|
| 1.1, 1.6 | 窓口の公開と、設定が無効なときに載せない | mountConnector, ConnectorConfig | POST /mcp | 操作の呼び出し |
| 1.2 | 保護されたリソースの情報 | ProtectedResourceMetadata | GET /.well-known/oauth-protected-resource/mcp | - |
| 1.3, 1.4 | 401 | mountConnector（`protect` を使う） | POST /mcp | 操作の呼び出し |
| 1.5 | 操作の一覧と必要な範囲 | McpServerFactory, ToolDefinition | tools/list | - |
| 1.7 | 要求の間で状態を持ち越さない | McpServerFactory | `createMcpHandler` | 操作の呼び出し |
| 2.1, 2.6, 2.7 | 範囲・権限・閲覧範囲の毎回の判定 | runTool, ConnectorGuard | `authorize` | 操作の呼び出し |
| 2.2 | 書き込みの範囲の不足 | McpServerFactory（`scopeChallenge`） | 403 insufficient_scope | 操作の呼び出し |
| 2.3 | 権限が無い | ConnectorGuard, ToolErrors | `FORBIDDEN` | 操作の呼び出し |
| 2.4, 2.5 | 範囲外と親の食い違いを存在しないと同じに | ConnectorGuard | `NOT_FOUND` | 操作の呼び出し |
| 3.1, 3.5 | 読み取りの出力の記録と急増の検知 | runTool, ExportAuditService | `connector_*` | 操作の呼び出し |
| 3.2 | 書き込みの監査に外部アプリ | ReceivedQuotationTools, ReceivedQuotationService | `origin.externalClientId` | 原本の受け渡しと登録 |
| 3.3 | URL とアップロード先の発行の記録 | SiteSurveyTools, UploadSlotService | `connector_original_image_urls`, `CONNECTOR_UPLOAD_ISSUED` | - |
| 3.4 | 拒否の記録 | ConnectorGuard | `recordProjectScopeDenied`, `recordPermissionCheckFailure` | 操作の呼び出し |
| 3.6 | 値を記録に出さない | ToolErrors, UploadRoutes, nginx | - | - |
| 3.7 | 監査ログの画面の外部アプリ | audit-log.routes, audit-log-actions | `externalAppName` | - |
| 4.1, 4.2 | 大きさの上限とページ送り | ResultBudget | `nextCursor` | - |
| 4.3, 4.5 | 入力のエラーと失敗の文 | ToolErrors, runTool | `isError` | - |
| 4.4 | 回数の超過 | mountConnector（`protect` を使う） | 429 Retry-After | 操作の呼び出し |
| 5.1, 5.2, 5.3 | 案件の一覧と詳細 | ProjectTools | list_projects, get_project | - |
| 6.1, 6.2 | 現場調査の一覧と詳細 | SiteSurveyTools | list_site_surveys, get_site_survey | - |
| 6.3, 6.4, 6.5, 6.6, 6.7 | 写真・注釈・部分的な成功 | SiteSurveyTools, PhotoRenderer, AnnotationSummary | get_survey_photos | - |
| 7.1, 7.2, 7.3, 7.4, 7.5 | 原寸の期限付き URL | SiteSurveyTools（`SignedUrlService` を使う） | get_survey_photo_original_urls | - |
| 8.1, 8.2, 8.3, 8.4 | 似た単価 | SimilarPriceTools（`SimilarPriceService` を使う） | search_similar_prices | - |
| 9.1, 9.2, 9.8 | アップロード先の発行 | UploadTools, UploadSlotService | create_upload_slot | 原本の受け渡しと登録 |
| 9.3, 9.11 | 本番の https | ConnectorConfig | `resolveConnectorConfig` | - |
| 9.4, 9.5, 9.6, 9.7 | 受け取り | UploadRoutes, UploadSlotService | PUT /connector-uploads/:slotId | 原本の受け渡しと登録 |
| 9.9 | 後始末 | UploadCleanupJob | `connector-upload-cleanup` | - |
| 9.10 | 持ち主の判定 | UploadSlotService | `claim` | - |
| 10.1, 10.4, 10.5, 10.6, 10.7, 10.8, 10.9, 10.10, 10.11 | 受領見積書の登録 | ReceivedQuotationTools（`ReceivedQuotationService.create` を使う） | register_received_quotation | 原本の受け渡しと登録 |
| 10.2, 10.3, 10.12 | 原本の添付と失敗のとき | ReceivedQuotationTools, UploadSlotService | `claim`, `release`, `consume` | 原本の受け渡しと登録 |
| 10.13 | 更新・削除を持たない | McpServerFactory | tools/list | - |
| 11.1, 11.2, 11.3, 11.4 | 受領見積書の読み取り | ReceivedQuotationTools, ReceivedQuotationService | list_received_quotations, get_received_quotation | - |

## Components and Interfaces

### Summary Table

| Component | Domain/Layer | Intent | Req Coverage | Key Dependencies | Contracts |
|-----------|--------------|--------|--------------|------------------|-----------|
| ConnectorConfig | Connector/Config | 公開の origin・許可するホスト・本番の https | 1.6, 9.3, 9.11 | client-registry (P0) | Service |
| mountConnector | Connector/Route | 3 つの経路を載せる | 1.1, 1.3, 1.4, 1.6, 4.4 | protect (P0), MCP SDK (P0) | API |
| ProtectedResourceMetadata | Connector/Route | PRM の本文 | 1.2 | ConnectorConfig (P0) | API |
| McpServerFactory | Connector/Server | 要求ごとのサーバーと操作の表 | 1.5, 1.7, 2.2, 10.13 | MCP SDK (P0) | Service |
| runTool | Connector/Core | 操作の共通の手順 | 2.1, 3.1, 3.5, 4.1-4.5 | Guard, Budget, ExportAudit (P0) | Service |
| ConnectorGuard | Connector/Core | 権限・閲覧範囲・親の一致 | 2.1-2.7, 3.4 | RBAC, ProjectScopeService (P0) | Service |
| ResultBudget | Connector/Core | 上限とページ送り | 4.1, 4.2 | - | Service |
| ToolErrors | Connector/Core | エラーの文と安全な変換 | 2.3, 3.6, 4.3, 4.5 | logger (P1) | Service |
| AnnotationSummary | Connector/Domain | 注釈の文字への変換 | 6.4 | - | Service |
| PhotoRenderer | Connector/Domain | 画像の選択と縮小 | 6.3, 6.5-6.7 | StorageProvider, sharp (P0) | Service |
| ProjectTools / SiteSurveyTools / SimilarPriceTools / ReceivedQuotationTools / UploadTools | Connector/Tools | 11 の操作 | 5-11 | 業務のサービス (P0) | Service |
| UploadSlotService | Connector/Upload | アップロード先の状態 | 3.3, 9.1, 9.2, 9.4-9.8, 9.10, 10.2, 10.3, 10.12 | Prisma, StorageProvider (P0) | Service, State |
| UploadRoutes | Connector/Upload | 受け口 | 9.4-9.7, 3.6 | UploadSlotService (P0) | API |
| UploadCleanupJob | Connector/Upload | 後始末 | 9.9 | UploadSlotService (P0) | Batch |
| ReceivedQuotationService（改修） | estimate-request/Service | 外部アプリの監査、同じ指紋の件数 | 3.2, 11.2, 11.4 | - | Service |
| audit-log.routes・audit-log-actions（改修） | user-authentication/Route・Frontend | 外部アプリの名称 | 3.7 | clientRegistry (P1) | API |

### Connector / Core

#### 共通の型

```typescript
import type { ExternalAppPrincipal, ExternalAppScope } from '../oauth/oauth.types.js';
import type { ExportKind } from '../services/export-audit.service.js';
import type { RequestContext } from '../types/auth.types.js'; // { ipAddress, userAgent }
import type { ProjectScopeDenialContext } from '../services/project-scope-denial.service.js';
import type { ZodType } from 'zod';

/** mountConnector が Express の要求から 1 回だけ作る。tools は Request を受けない */
export interface ConnectorRequestInfo {
  readonly requestId: string | null;
  readonly method: string;
  readonly path: '/mcp'; // クエリは持たない
  readonly ipAddress: string | null;
  readonly userAgent: string | null;
}

/** 操作に渡す呼び出しの文脈 */
export interface ConnectorCallContext {
  readonly principal: ExternalAppPrincipal;
  readonly request: ConnectorRequestInfo;
  readonly now: Date;
}

/** 既存の記録の部品へ渡す形への変換（connector.types.ts に置く純関数） */
export function toAuditRequestContext(info: ConnectorRequestInfo): RequestContext;
export function toScopeDenialContext(info: ConnectorRequestInfo): ProjectScopeDenialContext;

export type ConnectorErrorCode =
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'VALIDATION_FAILED'
  | 'DUPLICATE_ORIGINAL'
  | 'UPLOAD_SLOT_UNAVAILABLE'
  | 'RESULT_TOO_LARGE'
  | 'INTERNAL';

export interface ConnectorError {
  readonly code: ConnectorErrorCode;
  readonly message: string; // Claude が読む日本語の文。内部の詳細・トークン・URL を含めない
  readonly retryable: boolean; // 同じ入力で再試行して結果が変わりうるか（INTERNAL だけ true）
  readonly fields?: ReadonlyArray<{ readonly path: string; readonly reason: string }>;
  readonly existingId?: string; // DUPLICATE_ORIGINAL のときだけ
}

export interface ExportRecord {
  readonly kind: ExportKind;
  readonly projectId: string | null;
  readonly targetIds: readonly string[]; // ExportAuditService.record へは複写（[...targetIds]）して渡す
  readonly itemCount: number;
}

export type ToolOutcome<T> =
  | { readonly ok: true; readonly data: T; readonly export: ExportRecord | null; readonly images?: readonly ToolImage[] }
  | { readonly ok: false; readonly error: ConnectorError };

export interface ToolImage {
  readonly mimeType: 'image/jpeg' | 'image/png';
  readonly base64: string;
}

export interface ToolDefinition<I, O> {
  readonly name: string; // 64 文字以内の snake_case
  readonly title: string;
  readonly description: string; // 末尾に「（範囲：読み取り）」または「（範囲：書き込み）」
  readonly scope: ExternalAppScope;
  readonly inputSchema: ZodType<I>;
  readonly annotations: { readonly readOnlyHint: boolean; readonly destructiveHint: false; readonly idempotentHint: boolean; readonly openWorldHint: false };
  execute(input: I, ctx: ConnectorCallContext): Promise<ToolOutcome<O>>;
}

/** 型引数を保ったまま定義し、表には消去した形で収める（any を使わない） */
export interface RegisteredTool {
  readonly name: string;
  readonly scope: ExternalAppScope;
  readonly inputSchema: ZodType<unknown>;
  readonly meta: Pick<ToolDefinition<unknown, unknown>, 'title' | 'description' | 'annotations'>;
  run(rawInput: unknown, ctx: ConnectorCallContext, deps: RunToolDeps): Promise<CallToolResult>; // inputSchema.parse の後に runTool<I,O> を呼ぶ
}
export function defineTool<I, O>(def: ToolDefinition<I, O>): RegisteredTool;
export const TOOL_DEFINITIONS: readonly RegisteredTool[]; // 11 件
```

#### runTool

| Field | Detail |
|-------|--------|
| Intent | すべての操作を同じ手順で通す |
| Requirements | 2.1, 3.1, 3.5, 4.1, 4.2, 4.3, 4.5 |

**Responsibilities & Constraints**
- 手順：
  1. `execute` を呼ぶ。操作は、件数を固定した 1 ページ（または画像の予算）の分だけを作る
  2. `ResultBudget.measure` で上限（150,000 文字）を確かめる。超えれば `RESULT_TOO_LARGE` にし、出力の記録をしない
  3. 成功で `export` があれば、実際に返すデータの件数と ID で `ExportAuditService.record(principal.userId, {...export, externalClientId: principal.clientId}, toAuditRequestContext(ctx.request))` を呼ぶ
  4. 記録が `PROJECT_OUT_OF_SCOPE` なら `NOT_FOUND` に、`RECORD_FAILED` なら `INTERNAL` に替え、データを返さない
  5. MCP の結果（`content` の text の塊に JSON、画像は image の塊）に組み立てる。`structuredContent` と `outputSchema` は使わない（同じ JSON を 2 か所に入れて文字の量を倍にしない）
- 失敗は `isError: true` の結果にし、`ToolErrors.format` の文だけを返す
- `execute` が投げた例外は `ToolErrors.fromUnknown` で `INTERNAL` にする。原因は requestId とともに logger と Sentry に残し、結果に出さない（4.5, 3.6）
- 読み取りの操作は、0 件の結果でも必ず `export` を返す（`null` は書き込みの操作だけ）。この不変条件は単体の試験で全ての読み取りの操作に当てる（3.1）
- 出力の記録は呼び出し 1 回につき 1 件で、`itemCount` に件数を入れる。まとめて返す操作は、要求の数と記録の件数をともに減らす（3.5 の急増の検知の数え方と、Railway の要求の上限への配慮）

```typescript
export function runTool<I, O>(def: ToolDefinition<I, O>, input: I, ctx: ConnectorCallContext, deps: RunToolDeps): Promise<CallToolResult>;
interface RunToolDeps {
  readonly exportAudit: Pick<ExportAuditService, 'record'>;
  readonly budget: ResultBudget;
  readonly logger: Pick<Logger, 'error'>;
}
```

#### ConnectorGuard

| Field | Detail |
|-------|--------|
| Intent | 要求に依存しない、権限→閲覧範囲→親の一致の判定 |
| Requirements | 2.1, 2.3, 2.4, 2.5, 2.6, 2.7, 3.4 |

**Responsibilities & Constraints**
- 権限は毎回 `hasPermission(userId, permission)` で確かめる。RBAC のキャッシュは世代で無効化されるため、権限の変更は次の操作から効く（2.6）
- 権限が無ければ、`recordPermissionCheckFailure`（metadata に `externalClientId`）と `observeSecurityAnomaly({signal:'permission_denied'})` を呼び、`FORBIDDEN` を返す
- 閲覧範囲は `evaluateProjectAccess(userId, projectId)` で確かめる。`out_of_scope` なら `recordProjectScopeDenied(toScopeDenialContext(...) + externalClientId)` を呼び、`not_found` と同じ `NOT_FOUND` を返す（2.4, 3.4）
- 親の一致：指定の子の実際の案件を解決し、指定の親と食い違えば `NOT_FOUND` を返す。実際の案件が範囲外のときだけ記録する（2.5。user-authentication 39.8 と同じ規則）
  - 現場調査は `findProjectIdOfSurvey`、写真は `findProjectIdOfImage` と写真の現場調査の照合で解決する
  - 見積依頼は `findProjectIdOfEstimateRequest`、受領見積書は `findProjectIdOfReceivedQuotation` で解決する
  - 現場調査の `deletedAt` も確かめ、論理削除されていれば `NOT_FOUND` にする（`findProjectIdOfImage` と `validateSignedUrlAccess` が見ないため。6.*, 7.4）
- 操作と権限の対応（2.7）：

| 操作 | 権限 |
|------|------|
| list_projects, get_project | `project:read` |
| list_site_surveys, get_site_survey, get_survey_photos, get_survey_photo_original_urls | `site_survey:read` |
| list_received_quotations, get_received_quotation | `estimate_request:read` |
| create_upload_slot, register_received_quotation | `estimate_request:update` |
| search_similar_prices | `estimate:update` |

- 結果の一部の表示を絞る権限（2026-11-28 の利用者の判断。2.7）：get_project の受領見積書の件数は、画面の案件の詳細（detail-summary の `sections.receivedQuotations`。project-management 43.1・43.4）と同じく `estimate_request:read` があるときだけ返す。判定は `hasPermission(ctx, 'estimate_request:read')` で行う。拒否ではないため、権限が無くても `recordPermissionCheckFailure` と観測を呼ばない（画面も `RBACService.hasPermission` を直に呼び、記録しない）

```typescript
export type ParentRef =
  | { readonly kind: 'project'; readonly projectId: string }
  | { readonly kind: 'siteSurvey'; readonly projectId: string; readonly siteSurveyId: string }
  | { readonly kind: 'surveyImage'; readonly siteSurveyId: string; readonly imageId: string }
  | { readonly kind: 'estimateRequest'; readonly projectId: string; readonly estimateRequestId: string }
  | { readonly kind: 'receivedQuotation'; readonly projectId: string; readonly receivedQuotationId: string };

export type GuardDecision =
  | { readonly allowed: true; readonly projectId: string | null }
  | { readonly allowed: false; readonly error: ConnectorError };

export interface ConnectorGuard {
  requirePermission(ctx: ConnectorCallContext, permission: string): Promise<GuardDecision>;
  authorize(ctx: ConnectorCallContext, permission: string, target: ParentRef): Promise<GuardDecision>;
  /** 表示を絞るための権限の有無。記録も観測もしない（2026-11-28 の利用者の判断） */
  hasPermission(ctx: ConnectorCallContext, permission: string): Promise<boolean>;
  projectScopeWhere(ctx: ConnectorCallContext): Promise<Prisma.ProjectWhereInput | null>;
}
```

#### ResultBudget

| Field | Detail |
|-------|--------|
| Intent | 結果の大きさの上限とページ送り |
| Requirements | 4.1, 4.2 |

- 上限：結果の文字（JSON の文字列と画像の base64 の合計）を 150,000 文字とする。Claude の約 15 万文字の上限に、画像も数える保守的な数え方を当てる
- 数え方：`content` の text の文字数と、画像の base64 の文字数の合計を数える。JSON は `content` の 1 か所だけに入れる
- 上限：150,000 文字。安全の余白を 5,000 文字とり、操作は 145,000 文字に収まるよう詰める
- 続きの手掛かり：`nextCursor` は base64url の `{"v":1,"tool":<操作の名前>,"key":<対象の ID と絞り込みの条件の SHA-256 の先頭 16 字>,"offset":n}`
  - 入力の `cursor` で受ける。形が違う、操作の名前か `key` が今の要求と合わない、一覧の操作で offset が 50 の倍数でない、のどれかなら `VALIDATION_FAILED` にする
  - 並び順は操作ごとに固定し、同点は ID で決める。データが変わらない間は、ページの間で重なりも抜けも作らない。途中でデータが足されたり消されたりしたときの重なりと抜けは許す（offset で送るため。結果に `asOf` の時刻を入れる）
  - 並びのキー
    - list_projects：画面の一覧の既定（更新日時の新しい順、ID）
    - list_site_surveys：調査日の新しい順、ID
    - get_site_survey と get_survey_photo_original_urls：写真の並び順（`displayOrder`）、ID
    - list_received_quotations：見積日の新しい順、ID
    - get_received_quotation の明細行：明細行の並び順、ID
- 欄の大きさが限られる一覧（list_projects・list_site_surveys・list_received_quotations）
  - 1 回 50 件。一覧の 1 行の欄の上限から、50 件でも約 75,000 文字に収まる（長い自由記述の欄は一覧に入れない）
  - サービスが page と limit を持つもの（`getProjects`・`SiteSurveyService.findByProjectId`）は、offset を 50 の倍数に限って page に換算する。全件を返すもの（`ReceivedQuotationService.findByProjectId`）は、固定の並び順のうえでメモリ上で切り出す
- 欄の大きさが限られない結果（get_site_survey の写真ごとのコメントと注釈、get_survey_photos、get_received_quotation の明細行、search_similar_prices の候補）
  - 1 件ずつ測って予算まで詰める。入らなかった続きは、`nextCursor`（get_site_survey・get_received_quotation）または `remainingImageIds`（get_survey_photos）で返す
  - search_similar_prices は候補が最大 20 件（`SIMILAR_PRICE_LIMIT`）で、続きを持たない。詰めて入らなかった候補は返さず、`omittedCount` で数を示す
  - 1 件の大きさの上限：1 件（写真・明細行・候補）の文字の欄のうち、2,000 字を超えるものは 2,000 字で切り、`truncatedFields` に欄の名前を示す。名称・規格・単位・備考のように DB に長さの上限が無い欄にも当てる。これで 1 件は約 30,000 字（逃がし文字で膨らんでも）以下に収まり、1 件だけで予算を超えることは起きない
- 出力の記録は詰めた後に、実際に返す件数と ID で行うので、記録と結果は常に一致する
- `RESULT_TOO_LARGE`（`retryable: false`）は、上の決まりが崩れたときだけの安全網とする

```typescript
export interface ResultBudget {
  readonly maxChars: 150_000;
  readonly targetChars: 145_000;
  readonly listPageSize: 50;
  measure(text: string, images: readonly ToolImage[]): number;
  /** 項目を順に測り、予算に入る先頭の部分を返す。続きの offset も返す */
  pack<T>(items: readonly T[], startOffset: number, measureItem: (item: T) => number, fixedChars: number): { readonly taken: readonly T[]; readonly nextOffset: number | null };
  encodeCursor(offset: number): string;
  decodeCursor(cursor: string | undefined): Result<number, ConnectorError>; // 既定は 0
}
```

#### ToolErrors

| Field | Detail |
|-------|--------|
| Intent | エラーの文の作り方と、例外の安全な変換 |
| Requirements | 2.3, 3.6, 4.3, 4.5 |

- 入力の検査は、SDK が登録の `inputSchema` で行う。検査に通らないと SDK が `isError` にし、欄の場所と理由を返す（4.3）
  - スキーマは connector 専用の JSON 向けのもの（操作の群ごとの `tools/*.schemas.ts`）で、日本語の文を持つ
  - 上限の値は既存の業務の定数（`LINE_ITEM_FIELD_LIMITS` など）を使い、`z.preprocess` は使わない（操作の一覧の JSON Schema への変換を崩さないため）
- 業務のサービスの検査のエラー（`ValidationError`・`ReadingConfirmedAtInvalidError` など）は、`fields` を持つ `VALIDATION_FAILED` に替える
- 文の決まり：
  - `NOT_FOUND` は「指定したデータは見つかりません」
  - `FORBIDDEN` は「この操作の権限がありません。管理者に権限を確かめてください」
  - `INTERNAL` は「サーバーの側で失敗しました。何も保存していません。1 分ほど待ってから一度だけやり直してください」
- 再試行の案内：`retryable: false` のエラー（入力の誤り・権限・範囲外・二重登録・大きさ）には「同じ入力でやり直しても結果は変わりません」と書き、Claude の無駄な再試行を減らす。回数の超過は HTTP の 429 と `Retry-After` で返る（`protect`）
- トークン・URL・格納先・SQL の文を結果に入れない。予期しない例外は、既存の errorHandler と同じく `{ err }` を既存の伏せる処理（`serializeLogError`・logger の hooks）に通して logger に残し、Sentry にも `captureException` で送る。ログの項目には requestId・操作の名前・利用者の ID・エラーの種類も置く。要件 3.6 のトークン・署名付き URL・アップロード先の URL の値は、伏せる処理で残さない（2026-11-28 の利用者の判断。既存のやり方に合わせ、原因を追えるようにする）

### Connector / Server

#### mountConnector と ConnectorConfig

| Field | Detail |
|-------|--------|
| Intent | 窓口・PRM・受け口を、外部アプリの設定が有効なときだけ載せる |
| Requirements | 1.1, 1.3, 1.4, 1.6, 4.4, 9.3, 9.11 |

**Responsibilities & Constraints**
- app.ts の `externalAppOAuth` が null でなければ、全体の `express.json` より前で `mountConnector(app, externalAppOAuth, deps)` を呼ぶ
- `/mcp` の前段の順序：
  1. `hostHeaderValidation([公開のホスト名])`
  2. `originValidation([公開のホスト名, 'claude.ai', 'claude.com'])`：Origin の無い要求は通る
  3. 経路だけの `express.json({limit:'4mb', strict:true})`
  4. `externalAppAuth.protect('read')`：401・429 と主体
  5. `req.auth`（`AuthInfo`：`token`、`clientId`、`scopes`、`resourceMetadataUrl`、`extra.userId`、`extra.connectionId`）を置く
  6. `toNodeHandler(handler)(req, res, req.body)`
- 「読み取り」は必須の範囲（user-authentication 47.5）なので、`protect('read')` はすべての接続で通る。書き込みは操作ごとに `scopeChallenge` で判定する
- 画面用のトークンは `protect` の検証で 401 になる（1.4。user-authentication 51.3）
- `ConnectorConfig`：`resourceUrl`（`OAUTH_RESOURCE_URL`）から公開の origin とホスト名を作る
  - `NODE_ENV` が `development`・`test` 以外（本番と staging の `production` も、未設定も含む）で origin が `https:` でなければ、`ConnectorConfigError` を投げて起動を止める（9.11）
  - 資源の URL の経路が窓口の `/mcp`（`MCP_PATH`）と完全に一致しなければ（末尾の `/` つきも含む）、環境によらず `ConnectorConfigError` を投げて起動を止める。窓口と保護されたリソースの情報は固定の経路に載り、401 の `resource_metadata` は資源の URL の経路から作るため、食い違うと Claude が窓口を見つけられない（9.11 に関連する設計の補い。要件 9.11 の本文が求めるのは https の検査だけ）。問い合わせとフラグメントは、外部アプリの設定の正規形の検査が先に拒む
  - アップロード先の URL はこの origin から作る（9.3）
- `protect` の回数制限は、initialize・notifications・tools/list を含むすべての POST を利用者の枠（1 分 120 回）で数える。Claude が会話の初めに送る 2〜3 回はこの枠に入る。まとめて返す操作で、1 回の作業の要求の数を抑える

```typescript
export interface ConnectorConfig {
  readonly resourceUrl: URL;
  readonly publicOrigin: string;
  readonly allowedHosts: readonly string[];
  readonly authorizationServer: string;
}
export function resolveConnectorConfig(resourceUrl: string, issuer: string, nodeEnv: string): ConnectorConfig; // throws ConnectorConfigError
export function mountConnector(app: Express, mounted: MountedExternalAppOAuth, deps: ConnectorDeps): void;
```

##### API Contract

| Method | Endpoint | Request | Response | Errors |
|--------|----------|---------|----------|--------|
| POST | /mcp | JSON-RPC（initialize, tools/list, tools/call） | 2025 年代の要求は SSE（`text/event-stream` の `message` 1 件で閉じる）、2026-07-28 の要求は JSON（`responseMode: 'json'`） | 400 invalid_request, 401, 403 insufficient_scope, 413, 429, 503 temporarily_unavailable |
| GET, DELETE | /mcp | - | - | 405（SDK の stateless の既定） |
| GET | /.well-known/oauth-protected-resource/mcp | - | PRM の本文 | - |
| PUT | /connector-uploads/:slotId | ファイルの本文、`Authorization: Bearer <アップロードのトークン>`、`Content-Type`、`Content-Length` | `{slotId, sha256, size}` | 401, 404, 409, 411, 413, 415, 429 |

#### ProtectedResourceMetadata

- 本文の内容：
  - `resource`：`OAUTH_RESOURCE_URL` と完全に一致させる
  - `authorization_servers`：`[OAUTH_ISSUER]`
  - `scopes_supported`：`['read','write']`。`offline_access` は入れない
  - `bearer_methods_supported`：`['header']`
  - `resource_name`：`'ArchiTrack'`
- 認証を求めない（1.2）。`Cache-Control: max-age=300`

#### McpServerFactory

| Field | Detail |
|-------|--------|
| Intent | 要求ごとに新しい McpServer を作り、操作の表を登録する |
| Requirements | 1.5, 1.7, 2.2, 10.13 |

- `createMcpHandler(factory, { legacy: 'stateless', responseMode: 'json', maxRequestBodySize: 4 MiB })`
  - factory は要求ごとに呼ばれ、主体を閉じ込めた新しいサーバーを返す（1.7。GHSA-jm63-cq47-j5jp の対策）
  - Claude は今 2025 年代のプロトコルで話すため、`legacy: 'stateless'` で受ける
  - `responseMode: 'json'` は 2026-07-28 の要求だけに効く。2025 年代の stateless の要求には、SDK が SSE（`text/event-stream` の `message` 1 件で閉じる）で答え、JSON にするオプションは無い（SDK 2.4.0 で確認）。MCP の仕様は JSON と SSE のどちらも許し、Claude も SSE を読むので、SDK の既定のまま使う（2026-11-28 の利用者の判断）。試験の手助けは SSE を読む
- 操作の表は `TOOL_DEFINITIONS: readonly RegisteredTool[]`（11 件、`defineTool` で作る）。各操作を `registerTool(name, {title, description, inputSchema, annotations, scopeChallenge}, cb)` で登録する
  - `scopeChallenge` は `scope === 'write'` のときだけ付ける（2.2）。SDK のコールバックの形で、範囲の不足を判定したときに `recordPermissionCheckFailure`（required `scope:write`、`externalClientId`）を呼んでから `insufficient_scope` の挑戦を返す（3.4。範囲の拒否もセキュリティの記録に残す）
  - 読み取りだけの接続にも、書き込みの操作を一覧で示す。呼ぶと 403 の step-up になる
- 一覧に出す範囲（1.5）：
  - description の末尾の「（範囲：読み取り）」「（範囲：書き込み）」
  - `annotations.readOnlyHint`：読み取りの操作で true
- 受領見積書の更新・削除・読取の確認の戻しの操作は登録しない（10.13）。一覧の操作の名前の集まりを固定した単体の試験で守る

### Connector / Tools

操作は `ToolDefinition` を実装する。判定は `ConnectorGuard`、出力の種別は `ExportRecord` で返す。

| 操作 | 範囲 | 入力 | 結果 | 出力の種別 | Req |
|------|------|------|------|------------|-----|
| list_projects | read | `search?`, `status?[]`, `cursor?` | 案件の一覧（名称・顧客・状態・現場住所・営業担当・工事担当。概要は除く）、1 ページ 50 件、`nextCursor?` | `connector_project_list`（案件なし） | 5.1, 5.3 |
| get_project | read | `projectId` | 詳細画面の基本の情報（名称・顧客・営業担当・工事担当・現場住所・状態・概要）、現場調査と受領見積書の件数（受領見積書の件数は `estimate_request:read` があるときだけ。無ければ欄を省く。2026-11-28 の利用者の判断） | `connector_project_detail` | 2.7, 5.2, 5.3 |
| list_site_surveys | read | `projectId`, `cursor?` | 現場調査ごとの名称・調査日・写真の枚数（`imageCount`）、1 回 50 件、`nextCursor?` | `connector_site_survey_list` | 6.1 |
| get_site_survey | read | `projectId`, `siteSurveyId`, `cursor?` | 調査の情報、写真ごとの識別子・並び順・コメント・注釈の要約（画像なし。1 回 50 枚までを予算まで詰め、続きは `nextCursor`） | `connector_site_survey_detail` | 6.2, 6.4 |
| get_survey_photos | read | `siteSurveyId`, `imageIds`（1〜10） | 写真ごとの縮小画像（image の塊）、`annotated`、注釈の要約、コメント、`imageOmitted?` と理由。予算に入らなかった ID は `remainingImageIds` | `connector_survey_images` | 6.3-6.7 |
| get_survey_photo_original_urls | read | `siteSurveyId`, `imageIds?`（1〜50。省略で調査の全写真を並び順に）, `cursor?`（`imageIds` を省いたときだけ） | 写真ごとの `url`、`expiresInSeconds: 900`、1 回 50 枚、`nextCursor?` | `connector_original_image_urls` | 7.1-7.5, 3.3 |
| search_similar_prices | read | 似た単価の検索の欄（JSON 向けのスキーマ） | 候補（`SimilarPriceCandidate` のまま。`allocation.unrounded` を含む） | `connector_similar_prices`（案件なし） | 8.1-8.4 |
| list_received_quotations | read | `projectId`, `cursor?` | 識別子・業者名・見積日・見積の区別・合計・`fileSha256`・読取の確認と経路、1 ページ 50 件 | `connector_received_quotation_list` | 11.1, 11.3 |
| get_received_quotation | read | `projectId`, `receivedQuotationId`, `cursor?` | 一覧の欄、`sharedOriginalCount`、明細行（予算まで詰め、続きは `nextCursor`。2 回目からは明細行だけ） | `connector_received_quotation_detail` | 11.2-11.4 |
| create_upload_slot | write | `projectId`, `purpose: 'received_quotation_original'`, `fileName`, `contentType` | `slotId`, `uploadUrl`, `expiresAt`, `maxBytes: 10485760`, `method: 'PUT'` | なし（監査 `CONNECTOR_UPLOAD_ISSUED`） | 9.1, 9.2, 9.8, 3.3 |
| register_received_quotation | write | 下記 | `receivedQuotationId`, `fileSha256`, `readingStatus`, `readingConfirmationRoute`, `sharedOriginalCount` | なし（監査 `RECEIVED_QUOTATION_CREATED`） | 10.* |

**Implementation Notes**
- 要求の数を減らす決まり（Railway は短い時間の多量の要求を拒むことがある）
  - 写真の画像は 1 回に最大 10 枚、原寸の URL は 1 回に最大 50 枚をまとめて返す
  - 一覧は 1 ページ 50 件
  - 現場調査の詳細にコメントと注釈の要約を含め、注釈を読むためだけの呼び出しを要らなくする
  - 原寸の取り出しは R2（Cloudflare）の署名付き URL へ直接行き、Railway を通らない
- list_projects：`getProjects({search, status}, {page, limit:50}, 既定の並び, guard.projectScopeWhere(ctx))`。検索の欄は画面の一覧と同じ（5.1）
- get_project：`guard.authorize('project:read', {kind:'project'})` の後に `getProject` と `getRelatedCounts`。論理削除された案件は `getProject` が見つからないとして扱う（5.3）
  - 受領見積書の件数（`counts.receivedQuotations`）は、画面の案件の詳細と同じく `guard.hasPermission(ctx, 'estimate_request:read')` が真のときだけ入れ、偽なら欄を省く（2.7。2026-11-28 の利用者の判断）。拒否ではなく表示を絞るだけなので、PERMISSION_CHECK_FAILED を記録しない。確かめが失敗したときは、画面と同じく出さない側に倒す
  - 操作の説明文にこの扱いを書く（範囲の印は「読み取り」のまま）
- get_site_survey・get_survey_photos・get_survey_photo_original_urls
  - 親の解決と、現場調査の `deletedAt` の確認は ConnectorGuard が行う
  - `imageIds` のどれかが指定の現場調査に属さなければ、全体を `NOT_FOUND` にする（2.5）
- get_survey_photo_original_urls：判定の後に、写真ごとに `getSignedUrlWithValidation(imageId, userId, 'original', 900)` を呼ぶ（7.2, 7.4）
  - R2 の署名付き URL は、利用者のトークンなしで取り出せる（7.5）
  - 期限の後の拒否は R2 が行う（7.3）
  - 出力の記録の種別 `connector_original_image_urls` は期限を 900 秒に固定した発行だけに使い、記録の種別で期限が決まる（3.3。`ExportRecordInput` に期限の欄を足さない）
  - 監査ログの画面は、この種別の記録に期限 900 秒を表示する（2026-11-28 の利用者の判断。記録の形は変えない）
  - アップロード先の発行の記録（`CONNECTOR_UPLOAD_ISSUED`）は metadata.expiresAt を期限として表示する（2026-11-28 の利用者の判断。画面の日時の表示と同じ `toLocaleString('ja-JP')` の形。ほかの種別には出さない）
- search_similar_prices：`guard.requirePermission('estimate:update')` の後に `SimilarPriceService.search(query, userId)` を呼ぶ。範囲外の伏せ方は同じサービスが行う（8.3）。入力の上限は既存のスキーマと同じ値を使う（8.4）
- list_received_quotations：`findByProjectId(projectId, { include: 'all' })`。見積依頼の無い受領見積書も含める（11.1, 11.3）
- get_received_quotation：`findProjectIdOfReceivedQuotation` で親を判定し（論理削除された見積依頼の配下は null で `NOT_FOUND`。11.3）、`findById` と `countSharedOriginals` を呼ぶ
- register_received_quotation の入力
  - connector の JSON 向けのスキーマで受ける：`projectId`、`estimateRequestId?`、受領見積書の欄（名前・業者名・見積日・NET 金額・台帳の欄）、`lineItems`（配列）、`uploadSlotId?`、`readingConfirmation?: { confirmedAt: string }`
  - 台帳の欄の `readingStatus` は入力に持たない（`readingConfirmation` の有無で決める。二重の指定を作らない）
  - context は、`estimateRequestId` があれば `{kind:'estimateRequest'}`（見積依頼の案件が `projectId` と一致することを判定する）、無ければ `{kind:'project'}`
  - `readingConfirmation` があれば `readingStatus:'CONFIRMED'` と `origin:{kind:'archibench', readingConfirmedAt, externalClientId}` を渡す（10.4, 10.6）。無ければ `readingStatus:'UNCONFIRMED'`（10.5）
- register_received_quotation の処理
  - `uploadSlotId` があれば `UploadSlotService.claim(ctx, slotId, projectId)` でファイルを取り出す（10.2, 10.3）
  - `ReceivedQuotationService.create` が失敗したら `release` し、成功したら `consume` する（10.12）
  - `DuplicateOriginalError` は `DUPLICATE_ORIGINAL` と `existingId` に替える（10.7）
  - 10.9〜10.11 は、同じ上限の値と、サービスの既存の規則が満たす（trim しない、1000 字、金額の保持、端数調整）
  - 前提：10.12 は estimate-request タスク127（Requirement 14.8）の完了が要る。tasks では、この操作の実装より前に置く

### Connector / Domain

#### AnnotationSummary

| Field | Detail |
|-------|--------|
| Intent | 保存された注釈の JSON（Fabric）を、種類・文字・寸法の一覧に替える |
| Requirements | 6.4 |

```typescript
export type AnnotationItem =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'dimension'; readonly value: string; readonly unit: string }
  | { readonly kind: 'shape'; readonly shape: 'arrow' | 'rectangle' | 'circle' | 'polygon' | 'polyline' | 'freehand' }
  | { readonly kind: 'other'; readonly type: string };
export function summarizeAnnotations(data: AnnotationData | null): readonly AnnotationItem[];
```
- 取り出す欄：
  - `textAnnotation` → `text`
  - `dimensionLine` → `customData.dimensionValue` と `dimensionUnit`
  - `arrow`・`rectangleShape`・`circleShape`・`polygonShape`・`polylineShape`・`freehand` → 図形の種類
  - 知らない type → `other`
- 上限：注釈のすべての文字の欄（`text`、`dimension.value`、`dimension.unit`、`other.type`）は 1 欄 500 字まで、1 枚の写真の注釈は 50 件・合計 5,000 字までとする。超えた分は切り、`truncated: true` と元の件数を示す
  - 寸法の値と単位は短いので、上限で切られにくい
  - この上限で、写真 1 枚の文字（コメント 2,000 字＋注釈 5,000 字＋欄の名前）は約 8,000 字に収まる

#### PhotoRenderer

| Field | Detail |
|-------|--------|
| Intent | 返す画像の選択と縮小 |
| Requirements | 6.3, 6.5, 6.6, 6.7 |

- 画像の選択：`annotatedThumbnailPath` があれば注釈付きの縮小画像（`annotated: true`）を使う。無ければ原画像（`annotated: false`）を使う（6.3, 6.5）
- 縮小：sharp で長辺 768px・JPEG 品質 75 にする。1 枚の base64 が 60,000 文字を超えれば、長辺 512px・品質 65、384px・品質 55 の順に縮める
  - 384px でも 60,000 文字を超えれば画像を外し、`imageOmitted: 'too_large'` を返す（6.7）
- まとめて返すときの予算：写真を指定の順に 1 枚ずつ、文字（コメント・注釈の要約）と画像の base64 を測って詰める。合計が 145,000 文字に入らなくなったら止め、残りの写真は画像を作らずに `remainingImageIds` で返す（出力の記録にも数えない）
  - 1 回で 2〜4 枚が入る見込み。1 枚ずつの呼び出しより要求の数が減る
- 画像を外した写真（`too_large`・`unavailable`）も、コメントと注釈を返すので、返した件数と出力の記録に含める（3.1）
- 保存先から取り出せない、または画像として読めないときは、`imageOmitted: 'unavailable'` にして、コメントと注釈の内容は返す（6.6）

```typescript
export type RenderedPhoto =
  | { readonly image: ToolImage; readonly annotated: boolean; readonly width: number; readonly height: number }
  | { readonly image: null; readonly annotated: boolean; readonly omitted: 'too_large' | 'unavailable' };
export interface PhotoRenderer {
  render(image: SurveyImageRecord): Promise<RenderedPhoto>;
  renderBatch(images: readonly SurveyImageRecord[], budgetChars: number): Promise<{ readonly rendered: ReadonlyArray<{ readonly imageId: string; readonly photo: RenderedPhoto }>; readonly remainingImageIds: readonly string[] }>;
}
```

### Connector / Upload

#### UploadSlotService

| Field | Detail |
|-------|--------|
| Intent | 1 回限りのアップロード先の発行・受け取り・使用 |
| Requirements | 9.1, 9.2, 9.4, 9.5, 9.6, 9.7, 9.8, 9.10, 10.2, 10.3, 10.12, 3.3 |

**Responsibilities & Constraints**
- 発行
  - 判定は `create_upload_slot` 側で `guard.authorize('estimate_request:update', {kind:'project'})` が行う（9.8）
  - `contentType` が `ALLOWED_MIME_TYPES` に無ければ、発行せずに `VALIDATION_FAILED` を返す（9.6 を発行の時点でも守る）
  - 発行のたびに 32 バイトの乱数のトークン（base64url）を作り、表には SHA-256 だけを保存する
  - URL は `${publicOrigin}/connector-uploads/${slotId}` とする。トークンは URL に入れず、`Authorization: Bearer` で送る値として応答で 1 回だけ返す。経路とクエリにトークンが無いので、nginx・Railway のエッジ・Sentry・エラーの応答（`instance`）のどれにもトークンが残らない（3.6）
  - 期限は発行から 5 分（9.2）
  - 監査 `CONNECTOR_UPLOAD_ISSUED` に、利用者・外部アプリ・案件・用途・期限・slotId を残す。トークンと URL は残さない（3.3）
- 受け取り（9.4〜9.6）
  - **本文を読む前に**次を確かめる（認証の前に大きな本文をメモリへ読まない）
    1. 送信元 IP ごとの回数制限（1 分に 10 回）。超えれば 429。既存の部品で組む：`RedisRateLimitStore`、`ipKeyGenerator(getClientIp(req))`（`rateLimit.middleware.ts`）、`TRUST_PROXY_HOPS`（Railway のエッジと nginx の段数）。段数を誤るとすべての PC が同じ IP として枠を分け合うので、統合の試験で送信元の IP を確かめる。開発と試験の環境の無効化の設定（`DISABLE_RATE_LIMIT`）には既存の回数制限と同じく従い、本番では無効にできない
    2. `Authorization: Bearer` のトークンが無ければ 401
    3. `slotId` と `tokenHash` が一致する行が無ければ 404
    4. `Content-Length` が無ければ 411、10MB を超えれば 413
    5. `Content-Type` が発行時の `contentType` と違えば 415（受領見積書の画面と同じ種類の規則）
    6. `status='ISSUED' AND expiresAt > now` の条件つきの更新で `RECEIVING` に変える。0 件なら 409
  - そのあと本文を 10MB を上限に読む。読み切った大きさが `Content-Length` と違う、または上限を超えれば `FAILED` にして 413 か 400 を返し、保存しない
  - 受け取れたら `computeOriginalFingerprint` で SHA-256 を求め、仮置き `connector-uploads/<slotId>` に保存して `UPLOADED` にする
  - 受け取りの途中で失敗したら `ISSUED` に戻さず `FAILED` にする（1 回限り）
- 読み出し：受け口に GET を置かない。仮置きのファイルは署名付き URL を発行しない（9.7）
- 使用（10.2・10.3・9.10）
  - `claim`：`id = slotId AND userId = principal.userId AND projectId = 指定 AND purpose = 用途 AND status='UPLOADED'` の条件つきの更新で `CLAIMED` に変える。0 件なら `UPLOAD_SLOT_UNAVAILABLE` を返す。別の利用者の識別子は存在しないと同じ文にする
  - `claim` は `claimedAt` を記録する
  - `release` は `CLAIMED` を `UPLOADED` に戻す
  - `consume` は `CONSUMED` にして仮置きを消す。消すのに失敗しても記録して続け、後始末の定期処理が消す。後始末が先に行を消していて更新が 0 件でも、正常として扱う（ファイルは claim の時点で読み終えている）

```typescript
export type UploadPurpose = 'received_quotation_original';
export interface IssuedUploadSlot { readonly slotId: string; readonly uploadUrl: string; readonly expiresAt: Date; readonly maxBytes: number }
export type ReceiveResult =
  | { readonly ok: true; readonly slotId: string; readonly sha256: string; readonly size: number }
  | { readonly ok: false; readonly status: 400 | 413 };
export interface UploadSlotService {
  issue(ctx: ConnectorCallContext, input: { projectId: string; purpose: UploadPurpose; fileName: string; contentType: string }): Promise<IssuedUploadSlot>;
  /** 本文を読む前の照合と RECEIVING への変更。通れば本文を読む関数に進む */
  beginReceive(input: { slotId: string; token: string | null; contentType: string | null; contentLength: number | null }): Promise<{ readonly ok: true; readonly slotId: string } | { readonly ok: false; readonly status: 401 | 404 | 409 | 411 | 413 | 415 }>;
  completeReceive(slotId: string, body: Buffer, declaredLength: number): Promise<ReceiveResult>;
  claim(ctx: ConnectorCallContext, input: { slotId: string; projectId: string; purpose: UploadPurpose }): Promise<Result<FileInfo, ConnectorError>>;
  release(slotId: string): Promise<void>;
  consume(slotId: string): Promise<void>;
  purgeExpired(now: Date): Promise<{ removedRows: number; removedFiles: number }>;
}
```

##### State Management
- 状態：`ISSUED` → `RECEIVING` → `UPLOADED` ⇄ `CLAIMED` → `CONSUMED`。`RECEIVING` → `FAILED` と `CLAIMED` → `FAILED` もある。後始末では、どの状態の行も `FAILED` を経てから消す

```mermaid
stateDiagram-v2
    [*] --> ISSUED
    ISSUED --> RECEIVING: beginReceive
    RECEIVING --> UPLOADED: completeReceive
    RECEIVING --> FAILED: 受け取りの失敗
    UPLOADED --> CLAIMED: claim
    CLAIMED --> UPLOADED: release（登録の失敗・取り出しの一時の失敗）
    CLAIMED --> FAILED: claim で仮置きのファイルが無い
    CLAIMED --> CONSUMED: consume
    ISSUED --> FAILED: 後始末
    UPLOADED --> FAILED: 後始末
    CONSUMED --> FAILED: 後始末
    FAILED --> [*]: 後始末（仮置きを消してから行を消す）
```

- `CLAIMED` → `FAILED`：`claim` で仮置きのファイルが無ければ、もう使えない（1 回限り）ので `FAILED` にし、`UPLOAD_SLOT_UNAVAILABLE` を返す。取り出しの一時の失敗（例外）は `release` で `UPLOADED` に戻す
- 後始末（`purgeExpired`）：対象の行（発行から 1 時間を過ぎ、`CLAIMED` の 5 分の間でないもの）は、状態によらず条件つきの更新でいったん `FAILED` にしてから、仮置きのファイルを消し、行を消す。`FAILED` にすることで、その後の使用と受け取りの完了を通さない。ファイルを消せなければ `FAILED` の行を残し、次の回に消す。図の「後始末」の矢印は、`RECEIVING`・`CLAIMED`（5 分を過ぎたもの）・`FAILED` の行にも同じく当たる
- 同時の受け取りと使用は、条件つきの更新（行の状態の比較）で 1 つだけが勝つ
- `RECEIVING` のまま止まった行（接続が切れたなど）は、もう受け取らない。後始末が 1 時間の後に消す。利用者は新しいアップロード先を発行し直す

#### UploadRoutes

- `PUT /connector-uploads/:slotId`
  - 順序：回数制限（送信元 IP）→ `beginReceive`（本文を読む前の照合）→ 経路だけの `express.raw({ type: () => true, limit: '10mb' })` → `completeReceive`
  - 応答は `{slotId, sha256, size}` で、`sha256` は 16 進の小文字 64 文字（9.4）
  - 利用者のトークンは求めない。アップロードのトークン（`Authorization: Bearer`）が資格にあたる
  - エラーの応答は JSON で、トークンも `Authorization` の値も含めない
- 記録（3.6）：トークンは経路にもクエリにも無い。Sentry とログが `Authorization` のヘッダーを残さないことを、統合の試験で確かめる
- nginx：`client_max_body_size 11m`（10MB の上限を backend が判定できるよう少し大きく）、`proxy_request_buffering off`、超えたときは JSON の 413
- `Cache-Control: no-store`

#### UploadCleanupJob

- `connector-upload-cleanup`、cron `'40 * * * *'`（Asia/Tokyo）
  - `purgeExpired(now)` で、`issuedAt < now - 1h` の行と仮置きのファイルを消す。ただし `CLAIMED` で `claimedAt` から 5 分の間の行は、登録の途中なので次の回に回す
  - 毎時に動くので、発行から遅くとも 2 時間以内に消える（9.9）
- 冪等：消す対象は時刻だけで決まる。途中で止まっても、次の回に残りを消す

### 改修する既存の部品

#### ReceivedQuotationService（estimate-request）

- `QuotationOrigin` の `archibench` を `{ kind: 'archibench'; readingConfirmedAt: Date | null; externalClientId: string }` にし、作成の監査ログの `metadata` に `{ source: 'claude_connector', externalClientId }` を残す（3.2。受領見積書の監査の `source` の決まりに揃える）
  - 呼び出し元は connector だけ
  - 読取の確認を送らない登録（10.5）も、この origin を通して外部アプリを残す。`readingStatus` が `UNCONFIRMED` なら経路は付かない（既存の規則）
- `countSharedOriginals(quotation: { id: string; projectId: string; fileSha256: string | null }): Promise<number>` を足す。同じ案件の論理削除されていない受領見積書のうち、指紋が同じで自分ではないものの数を返す。案件の条件は `checkDuplicateOriginal` と同じ OR（受領見積書の案件、または見積依頼の案件）にする（11.2, 11.4）
- `computeOriginalFingerprint`・`ALLOWED_MIME_TYPES`・`MAX_FILE_SIZE` を export する（UploadSlotService が同じ規則を使う）

#### 監査ログの外部アプリの名称（user-authentication の画面）

- `audit-log.routes.ts` を `createAuditLogRoutes({ resolveExternalAppName })` の factory にする。app.ts は、外部アプリの設定が有効なら `clientRegistry.loadAllowedClients()` で引く resolver を渡し、無効なら渡さない
- 一覧の応答の整形：metadata の `externalClientId`（出力の記録・受領見積書の登録）または `clientId`（接続の出来事）から、`metadata.externalAppName` を添える。一覧に無い（許可を外した）アプリと resolver の無いときは添えない
- 画面の詳細の「外部アプリ」の欄は 1 つにする：`externalAppName` があれば「名称（clientId）」、無ければ ID だけを出す（3.7）。同じ見出しを 2 つ並べない

## Data Models

### Logical Data Model
- `ConnectorUploadSlot` は利用者・案件に属する短命の資格で、発行から 1 時間で消える。受領見積書とは結ばない（使った後の原本は、受領見積書のファイルとして estimate-request が持つ）

### Physical Data Model

```prisma
enum ConnectorUploadSlotStatus {
  ISSUED
  RECEIVING
  UPLOADED
  CLAIMED
  CONSUMED
  FAILED
}

model ConnectorUploadSlot {
  id          String                    @id @default(uuid())
  tokenHash   String                    @unique @map("token_hash")   // SHA-256 の 16 進
  userId      String                    @map("user_id")
  clientId    String                    @map("client_id")
  projectId   String                    @map("project_id")
  purpose     String                                                  // 'received_quotation_original'
  fileName    String                    @map("file_name")            // 255 字まで
  contentType String                    @map("content_type")
  status      ConnectorUploadSlotStatus @default(ISSUED)
  sizeBytes   Int?                      @map("size_bytes")
  sha256      String?
  storageKey  String?                   @map("storage_key")
  issuedAt    DateTime                  @default(now()) @map("issued_at")
  expiresAt   DateTime                  @map("expires_at")
  uploadedAt  DateTime?                 @map("uploaded_at")
  claimedAt   DateTime?                 @map("claimed_at")
  consumedAt  DateTime?                 @map("consumed_at")

  @@index([issuedAt])
  @@index([userId, status])
  @@map("connector_upload_slots")
}
```
- 外部キーは置かない。利用者や案件の削除で行が残っても、1 時間で後始末が消す。論理削除された案件は `claim` の閲覧範囲の判定で拒む

### Data Contracts & Integration
- 出力の種別（`EXPORT_KINDS` に足す 9 種）
  - `connector_project_list`、`connector_project_detail`
  - `connector_site_survey_list`、`connector_site_survey_detail`、`connector_survey_images`、`connector_original_image_urls`
  - `connector_similar_prices`
  - `connector_received_quotation_list`、`connector_received_quotation_detail`
- 案件の無い種別は `connector_project_list` と `connector_similar_prices` の 2 つ
- 操作の結果は `content` の text の塊に JSON で返す（`structuredContent` は使わない。ResultBudget の数え方と一致させる）。日時は ISO 8601（UTC）、金額は既存の API と同じ文字か数で返す

## Error Handling

### Error Categories and Responses
- **HTTP の層（MCP の前）**
  - 401：トークンが無い・無効・失効（1.3, 1.4）
  - 429：回数の超過。`Retry-After` を付ける（4.4）
  - 403 `insufficient_scope`：書き込みの範囲の不足（2.2）
  - 403：Host・Origin の不一致
  - 413：本文の上限
- **操作の層**（`isError: true`）
  - `NOT_FOUND`（2.4, 2.5）
  - `FORBIDDEN`（2.3）
  - `VALIDATION_FAILED`（4.3, 8.4, 10.6）
  - `DUPLICATE_ORIGINAL`（10.7）
  - `UPLOAD_SLOT_UNAVAILABLE`（10.3, 9.10）
  - `RESULT_TOO_LARGE`（4.1）
  - `INTERNAL`（4.5）
- **受け口**（JSON。トークンを含めない）
  - 401：アップロードのトークンが無い
  - 404：識別子とトークンが一致しない
  - 409：使用済み・期限切れ・受け取り中
  - 411・413：大きさが無い・上限を超える
  - 415：種類
  - 429：送信元 IP ごとの回数の超過

### Monitoring
- 失敗した操作は、logger に requestId・操作の名前・エラーの種類・利用者の ID を残す
- 5xx と 429 と範囲外は、既存の `observeSecurityAnomaly` に流れる（user-authentication 43）
- 出力の急増の検知（3.5）：Claude 経由の出力も、既存の `data_export` の信号で利用者ごとに数える（閾値の既定は 1 時間に 50 件）
  - まとめて返す操作で、記録は呼び出し 1 回で 1 件になる。写真 30 枚の作業でも数件の記録で済む見込み
  - staging での実機の確認で、普段の作業 1 回分の記録の件数を数える。閾値が足りなければ、本番だけ `SECURITY_ALERT_DATA_EXPORT_THRESHOLD` を上げる（2026-11-27 の利用者の判断）。Claude 経由を別に数える案は、要件3.5 を改め、検知の穴にもなるため採らない
  - 2026-11-29 の実測は普段の作業 1 回分で 8 件。利用者の判断で既定の 50 件のままとし、本番で知らせが多すぎれば本番だけ上げる

## Testing Strategy

- **単体の試験**
  - ConnectorGuard：権限なし→`FORBIDDEN` と記録、範囲外→`NOT_FOUND` と記録、親の食い違い→`NOT_FOUND`（範囲内なら記録なし）、権限の変更の後の再判定
  - runTool：読み取りの操作が全て `export` を返す、記録の失敗でデータを返さない、例外の文が結果に出ない、記録の件数と返した件数の一致
  - ResultBudget：コメント 2,000 字と注釈の上限いっぱいの写真 50 枚の調査で、詳細が予算まで詰めて `nextCursor` を返し、続きで全件を重なりなく取れること。明細行 300 行（各欄を上限まで埋めた）の受領見積書も同じく取れること。別の操作・別の対象の `cursor` と、50 の倍数でない offset を拒むこと
  - AnnotationSummary：8 種の type と知らない type、寸法の値と単位、1 欄 500 字・50 件・合計 5,000 字の切り詰め
  - PhotoRenderer：注釈付きの優先、縮小の段、上限に収まらないときの外し、取り出せないときの部分的な成功
  - ConnectorConfig：本番で http なら起動を止める、試験の環境では http を許す
  - McpServerFactory：操作の名前の集まりが 11 件で固定されていること（更新・削除が無い）
- **統合の試験**（実 DB・Redis・ローカルのストレージ、外部アプリのトークンは既存の同意の流れで得る）
  - `/mcp` の initialize・tools/list・tools/call の 401・403 step-up・429
  - 11 の操作の範囲内と範囲外
  - 出力の記録と監査の `externalClientId`
  - アップロード先：発行→受け取り→登録、2 度目の受け取りの 409、期限の後の 409、10MB 超の 413、種類の 415、別の利用者の識別子、登録の失敗の後のやり直し
  - 後始末の関数を時刻を進めて直接呼ぶ（9.9）
- **E2E**（Playwright。`oauth-consent-flow.ts` で接続し、JSON-RPC を `/mcp` へ送る。brief の「要件は E2E で確かめて完了とする」に従い、利用者から見える振る舞いの受入基準は E2E で確かめる。2026-11-27 の利用者の判断）
  - 接続と窓口：保護されたリソースの情報、401（トークンなし・画面用のトークン）、操作の一覧と範囲、権限なし、権限を外した後の次の操作、書き込みの step-up、更新・削除の操作が無いこと（1.1-1.5, 2.2, 2.3, 2.6, 2.7, 10.13）
  - 案件：一覧の検索と状態、詳細、論理削除、範囲外、出力の記録と範囲外の記録が監査ログの画面に外部アプリの名称つきで並ぶこと（2.1, 2.4, 3.1, 3.4, 3.7, 5.1-5.3）
  - 現場調査と写真：一覧、詳細の続き、写真のまとめ取り（注釈あり・なし）、親の食い違い、原寸の URL のまとめ取りと取り出し、結果の大きさ（2.5, 4.1, 4.2, 6.1-6.5, 7.1, 7.2, 7.4, 7.5）
  - 似た単価：画面の API と同じ候補、入力の誤り（4.3, 8.1-8.4）
  - 受領見積書の読み取り：一覧と詳細、論理削除、同じ指紋の件数（11.1-11.4）
  - アップロード先：発行、PUT、2 度目の拒否、種類と大きさ、別の利用者、発行の監査、nginx を通した早い拒否（3.3, 9.1, 9.2, 9.4-9.8, 9.10）
  - 登録：確認済みと未確認、日時の誤り、二重登録、原本の添付、行のキーと金額と端数調整、受領見積書の画面の経路「ArchiBench」と、画面が受け取る応答と開く原本で確かめる指紋（画面は指紋を文字で出さない。2026-11-28 の利用者の判断）、作成の監査の外部アプリ（3.2, 10.1-10.11）
- **要求の数の試験**（統合）：写真 10 枚の調査で、詳細（1 回）→写真（10 枚を `remainingImageIds` で続け、5 回以内）→原寸の URL（1 回）の作業が、初めの接続の要求を除いて 7 回以内の呼び出しで済むこと
- **受け口の早い拒否**（統合と E2E）：`proxy_request_buffering off` の経路で、backend が本文を読まずに返す 401・404・411・413・415 が、nginx の 502 ではなくその応答のまま PC に届くこと
- **E2E の対象外に登録する受入基準**（E2E で起こせないものだけ。理由は統合・単体の試験で裏付ける）
  - 1.6：試験の環境は外部アプリの設定が有効。設定なしの起動は統合の試験で確かめる
  - 1.7：要求ごとのサーバーは外から観測できない。単体と統合の試験で確かめる
  - 3.5・3.6：急増の検知の数とログの中身は画面に出ない。統合の試験で確かめる
  - 4.4：E2E は回数制限を外して動く。統合の試験で確かめる
  - 4.5・6.6・10.12：失敗の注入が要る。統合の試験で確かめる
  - 6.7：384px でも 60,000 文字を超える画像は作れない。単体の試験で確かめる
  - 7.3：ローカルのストレージは期限を持たない。R2 の署名の期限は単体の試験で確かめる
  - 9.3・9.11：本番の設定。単体の試験で確かめる
  - 9.9：時刻の経過。統合の試験で確かめる

## Security Considerations
- **トークンの素通し**：MCP の仕様は、他の資源向けのトークンの受け取りと転送を禁じる。窓口は `OAUTH_RESOURCE_URL` を audience とするトークンだけを受け（既存の検証）、業務のサービスへトークンを渡さない
- **DNS rebinding**：Host の検査を必ず通す。nginx の `/mcp` の location では `proxy_set_header Host $host` を置く（共通の中継の設定は Host を書き換えないため、この location だけで足す）
- **別のクライアントへの応答の漏れ**：SDK を 2.4 以上に固定し、要求ごとに新しいサーバーを作る。共有のインスタンスは作らない
- **アップロード先**
  - トークンは 256 ビットの乱数で、表には SHA-256 だけを保存する
  - 1 回だけ、5 分、上げるだけで読めない
  - トークンは `Authorization: Bearer` で送らせ、経路とクエリに置かない（記録に残らない）
  - 本文を読む前に、送信元 IP ごとの回数制限とトークンの照合を行う（認証の無い大きな本文でメモリを使わせない）
- **Railway のエッジ**
  - 公式の上限は、1 ドメインあたり毎秒約 11,000 要求、1 接続あたり 10,000 要求。本文は 5 分以内に上げ終える必要がある
  - 利用者ごとの 1 分 120 回（`protect`）は、これより十分に低い
  - Under Attack Mode を入れている間は、ブラウザ以外の要求（Claude の `/mcp`、PC 側の PUT）がすべて拒まれる。運用の手引きに「Under Attack Mode の間は connector が使えない」と書く
  - 公式の資料に無い短い時間の拒否が起きうる（コミュニティの報告）。そのため、要求の数を減らす設計（まとめて返す・R2 へ直接取りに行く・再試行の案内）で備える
- **Anthropic の送信元の IP による制限は置かない**：送信元の範囲は変わりうる。Claude Code など別の送信元もある。認証と回数制限で守る
- **書き込みの承認**：書き込みの操作に `readOnlyHint: false` を付け、Claude 側で確認を求めさせる。確認が求められるかは利用者と組織の設定にもよるため、範囲（書き込みは任意・既定で未選択）で最小にする

## Migration Strategy
- 表 `connector_upload_slots` を足すマイグレーションだけ。既存のデータは移さない
- 配備
  - nginx の 3 つの location と backend を同じ配備で出す
  - 新しい環境変数は無い（`OAUTH_*` を使う）。急増の閾値は、既存の `SECURITY_ALERT_DATA_EXPORT_THRESHOLD` で実測の後に決める
  - 本番で外部アプリの設定が無効なら、窓口は載らない
- 公開の環境での実機の確認（Claude のコネクタの追加、PRM の発見、画像の表示、step-up、429 の扱い）は、user-authentication タスク70.2 と同じく、検証用の一時的な環境か staging で、利用者の操作で行う
