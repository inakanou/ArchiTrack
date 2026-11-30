# 技術設計書

## Overview

本ドキュメントは、ArchiTrackシステムにおけるプロジェクト管理機能の技術設計を定義します。プロジェクトとは、工事案件が発生した際に最初に作成されるエンティティであり、当該工事における現場調査や見積などの業務は、プロジェクト配下にぶら下がる形で管理されます。

**Purpose**: ユーザーが工事案件のプロジェクトを作成・管理し、ステータスを追跡できるようにすることで、業務の可視化と効率化を実現します。

**Users**: 一般ユーザー（プロジェクトの作成・編集・閲覧）、システム管理者（アクセス制御・監査）

**Impact**: 既存の認証・認可基盤、監査ログ基盤、UIコンポーネント（AppHeader、Dashboard、ProtectedLayout）を拡張し、新しいプロジェクト管理ドメインを導入します。

### Goals

- プロジェクトのCRUD操作を実現し、工事案件の一元管理を可能にする
- 12段階のステータスワークフロー（順方向遷移・差し戻し遷移・終端遷移）により、プロジェクトの進捗を正確に追跡する
- 既存のRBAC基盤を活用した権限ベースのアクセス制御を実装する
- 取引先管理機能との連携により、取引先IDによる外部キー参照でデータ整合性を確保する
- レスポンシブデザインによりデスクトップ・タブレット・モバイルに対応する
- WCAG 2.1 Level AA準拠のアクセシビリティを確保する
- **プロジェクト名の一意性を確保し、重複を防止する**（1.15, 1.16, 8.7, 8.8）
- **顧客選択時に取引先の住所を現場住所に自動入力し、入力効率を向上させる**（1.6, 1.7）
- **デフォルト表示時に終端ステータス（完了・中止・失注）のプロジェクトを除外し、アクティブなプロジェクトに集中できるようにする**（2.7, 2.8, 5.5, 5.7, 5.8）
- **デフォルト表示件数を100件にし、ページ遷移なしで多くのプロジェクトを一覧表示する**（3.1）
- **ステータス別件数を閲覧範囲（user-authentication 要件39）内の全プロジェクトから集計し、プロジェクト全体の分布を正確に把握できるようにする**（23.1-23.6）

### Non-Goals

- ~~現場調査機能の実装（プロジェクト詳細画面からのリンクのみ、機能フラグで制御）~~ → 現場調査セクション表示はproject-management Requirement 24で管理
- ~~見積書機能の実装（プロジェクト詳細画面からのリンクのみ、機能フラグで制御）~~ → 見積書セクション表示はproject-management Requirement 28で管理
- ~~契約書機能の実装（プロジェクト詳細画面からのリンクのみ）~~ → 契約書セクション表示はproject-management Requirement 36で管理
- ~~工程表機能の実装（プロジェクト詳細画面からのリンクのみ）~~ → 工程表セクション表示はproject-management Requirement 38で管理
- ~~実行予算管理機能の実装（プロジェクト詳細画面からのリンクのみ）~~ → 実行予算セクション表示はproject-management Requirement 40で管理
- 取引先管理機能の実装（別仕様`trading-partner-management`として定義）
- プロジェクトの一括インポート・エクスポート機能
- プロジェクトのアーカイブ・復元機能

**注記**: 取引先連携機能（Requirement 22）は本仕様のスコープに含まれ、取引先管理機能（`trading-partner-management`仕様）実装後に`customerName`フィールドから`tradingPartnerId`外部キーへ移行しました（2025-12-12マイグレーション完了）。プロジェクトは取引先テーブルへの外部キー参照により取引先情報を取得します。 **この移行は再実測でも真である**——`backend/prisma/schema.prisma` の `Project` は `tradingPartnerId` を持ち、`customerName` を持たない（タスク 115.234。コミット `6b84be3`。2026-09-02 にリポジトリルートで実測。`site-survey` の design.md「実測値の書き方（タスク 115.212）」の (a) に従う併記である）。 **再現コマンドは `awk '/^model Project /,/^}/' backend/prisma/schema.prisma | grep -c '^  tradingPartnerId '` であり、出力は `1`、`awk '/^model Project /,/^}/' backend/prisma/schema.prisma | grep -E '^ +customerName ' | wc -l` の出力は `0` である**（コミット `5c276b30`。2026-09-04 にリポジトリルートで再実測。タスク 115.274 が規約 (a) の求める逐語のコマンドを添えた）。

---

**実装状態（2026-02-13更新）**:
- フェーズ: **要件更新対応** - 既存実装は完了済み、要件変更に対応するための差分設計
- 主要変更（2026-02-13要件更新）:
  - **デフォルト表示時に終端ステータス（完了・中止・失注）のプロジェクトを一覧から除外**（2.7, 2.8, 5.5, 5.7, 5.8）: ステータスフィルタで明示的に選択された場合のみ表示
  - **デフォルト表示件数を20件から100件に変更**（3.1）: バックエンド・フロントエンド両方のデフォルト値を更新
  - **ステータス別件数表示を全プロジェクト対象に変更**（23.1-23.6）: 画面表示中のプロジェクトではなく、閲覧範囲（user-authentication 要件39）内の全プロジェクト（論理削除を除く）をカウント対象とする新規APIエンドポイントを追加
- 主要変更（2026-02-08要件更新）:
  - **顧客選択時の現場住所自動入力**（1.6, 1.7）: 顧客選択時に現場住所フィールドが空欄であれば取引先の住所を自動入力、既に値がある場合は上書きしない
- 主要変更（2025-12-15 gap analysis結果）:
  - ~~フィールドラベル変更:「取引先」→「顧客名」（TradingPartnerSelect、ProjectDetailPage）~~（実装済み）
  - ~~プロジェクト検索でのひらがな・カタカナ両対応（project.service.ts）~~（実装済み）
  - ~~**TradingPartnerSelectのクライアントサイドフィルタリングでひらがな・カタカナ両対応**（未実装・要対応）~~（実装済み）。**再実測では実装済みである**——`grep -c "from '../../utils/kana-converter'" frontend/src/components/projects/TradingPartnerSelect.tsx` の出力が `1` であり、同ファイルの `matchesSearchQuery` が `toKatakana` / `toHiragana` を呼ぶ（取り込み先の `frontend/src/utils/kana-converter.ts` も実在する）。起票時の状態記録「（未実装・要対応）」は取り消し線の内側に残し、同じ箇条の上の 2 件と同じ「取り消し線＋（実装済み）」の形に揃えた（同じ節の中で同じ意味を二通りに書かないため）。タスク 70.1。コミット `86b89517`。2026-09-30 にリポジトリルートで実測。`site-survey` の design.md「実測値の書き方（タスク 115.212）」の (a) に従う併記である
  - フロントエンドに`kana-converter.ts`を新規作成（バックエンドから移植）
- 主要変更（2025-12-13要件更新）:
  - 一覧画面からID列を削除、営業担当者・工事担当者列を追加（2.2）
  - 検索対象に営業担当者・工事担当者を追加（4.1a, 4.1b）
  - フリガナ検索でひらがな・カタカナ両対応（16.3, 22.5）
  - プロジェクト名の一意性チェックを追加（1.15, 1.16, 8.7, 8.8）
- 既存実装（2025-12-12）:
  - `customerName`（文字列フィールド）→ `tradingPartnerId`（外部キー）への移行完了
  - `TradingPartnerSelect`コンポーネントによる取引先選択UI実装
  - E2Eテスト、統合テスト、単体テスト全て合格
- マイグレーション: `20251212021700_replace_customer_name_with_trading_partner_id`

---

## Architecture

### Existing Architecture Analysis

ArchiTrackは、フロントエンド（React 19 + TypeScript）とバックエンド（Express 5 + Prisma 7）を分離したモノレポ構成を採用しています。

**既存パターン**:
- **認証・認可**: JWT認証（EdDSA署名）、RBACサービス（`rbac.service.ts`）、権限ミドルウェア（`authorize.middleware.ts`）
- **監査ログ**: `audit-log.service.ts`によるセンシティブ操作の記録
- **UIレイアウト**: `ProtectedLayout`による認証済み画面の共通レイアウト、`AppHeader`によるナビゲーション
- **ルーティング**: React Router v7による宣言的ルーティング
- **データアクセス**: Prisma ORMによる型安全なデータアクセス、Driver Adapter Pattern

**既存実装状況**（差分設計の基盤）:
- `backend/src/routes/projects.routes.ts`: プロジェクトCRUD APIルート（実装済み）
- `backend/src/services/project.service.ts`: プロジェクトサービス（実装済み）
- `backend/src/services/project-status.service.ts`: ステータス遷移サービス（実装済み）
- `backend/src/schemas/project.schema.ts`: Zodバリデーションスキーマ（実装済み）
- `frontend/src/pages/ProjectListPage.tsx`: プロジェクト一覧ページ（実装済み）
- `frontend/src/pages/ProjectDetailPage.tsx`: プロジェクト詳細ページ（実装済み）
- `frontend/src/components/projects/ProjectListTable.tsx`: 一覧テーブル（実装済み）

**拡張ポイント**:
- Prismaスキーマに`Project`および`ProjectStatusHistory`モデルを追加
- `AppHeader`に「プロジェクト」ナビゲーションリンクを追加
- `Dashboard`にプロジェクト管理カードを追加
- 新しいAPI routes（`projects.routes.ts`）を追加
- 新しいPermissionレコード（`project:create/read/update/delete`）を追加

### Architecture Pattern & Boundary Map

```mermaid
graph TB
    subgraph Frontend[Frontend Layer]
        AppHeader[AppHeader]
        Dashboard[Dashboard]
        ProjectList[ProjectListPage]
        ProjectDetail[ProjectDetailPage]
        ProjectForm[ProjectForm]
        StatusTransitionUI[StatusTransitionUI]
    end

    subgraph Backend[Backend Layer]
        ProjectRoutes[projects.routes]
        UserRoutes[users.routes]
        ProjectService[ProjectService]
        ProjectStatusService[ProjectStatusService]
        RBACService[RBACService]
        AuditLogService[AuditLogService]
    end

    subgraph Data[Data Layer]
        Prisma[Prisma Client]
        PostgreSQL[(PostgreSQL)]
        Redis[(Redis Cache)]
    end

    AppHeader --> ProjectList
    Dashboard --> ProjectList
    ProjectList --> ProjectDetail
    ProjectDetail --> ProjectForm
    ProjectDetail --> StatusTransitionUI

    ProjectList --> ProjectRoutes
    ProjectDetail --> ProjectRoutes
    ProjectForm --> ProjectRoutes
    ProjectForm --> UserRoutes
    StatusTransitionUI --> ProjectRoutes

    ProjectRoutes --> ProjectService
    ProjectRoutes --> RBACService
    ProjectService --> ProjectStatusService
    ProjectService --> AuditLogService

    ProjectService --> Prisma
    RBACService --> Redis
    Prisma --> PostgreSQL
```

**Architecture Integration**:
- **Selected pattern**: Service Layer Pattern（既存のサービス層パターンを踏襲）
- **Domain boundaries**: プロジェクト管理ドメインは独立したサービス層を持ち、認証・認可ドメインとは明確に分離
- **Existing patterns preserved**: RBACによる権限チェック、監査ログ記録、Cache-Aside Pattern
- **New components rationale**: プロジェクト固有のビジネスロジック（ステータス遷移、バリデーション）を担当
- **Steering compliance**: TypeScript strict mode、Prisma型安全なデータアクセス、Conventional Commits

### Technology Stack

| Layer | Choice / Version | Role in Feature | Notes |
|-------|------------------|-----------------|-------|
| Frontend | React 19.2.0, TypeScript 5.9.3 | プロジェクト一覧・詳細画面、フォームコンポーネント | 既存スタック |
| Routing | React Router v7.9.6 | `/projects`ルーティング | 既存スタック |
| Backend | Express 5.2.0, TypeScript 5.9.3 | RESTful API提供 | 既存スタック |
| ORM | Prisma 7.0.0 | Project/ProjectStatusHistoryモデル管理 | 既存スタック |
| Database | PostgreSQL 15 | プロジェクトデータ永続化 | 既存スタック |
| Cache | Redis 7, ioredis 5.3.2 | 権限キャッシュ | 既存スタック |
| Validation | Zod 4.1.12 | リクエストバリデーション | 既存スタック |

## System Flows

### プロジェクト作成フロー（一意性チェック・住所自動入力対応）

```mermaid
sequenceDiagram
    participant U as User
    participant FE as Frontend
    participant API as Backend API
    participant PS as ProjectService
    participant AL as AuditLogService
    participant DB as PostgreSQL

    U->>FE: 新規作成ボタンクリック
    FE->>FE: フォーム表示

    U->>FE: 顧客を選択
    alt 現場住所が空欄
        FE->>FE: 取引先の住所を現場住所に自動入力
    else 現場住所に値あり
        FE->>FE: 既存値を保持
    end

    U->>FE: フォーム入力・送信
    FE->>FE: クライアントバリデーション
    FE->>API: POST /api/projects
    API->>API: JWT認証・権限チェック
    API->>PS: createProject(data)
    PS->>PS: サーバーバリデーション
    PS->>DB: SELECT (name重複チェック)
    alt プロジェクト名重複
        PS-->>API: DuplicateProjectNameError
        API-->>FE: 409 Conflict
        FE->>FE: エラー表示
    else プロジェクト名ユニーク
        PS->>DB: INSERT Project
        PS->>DB: INSERT ProjectStatusHistory
        PS->>AL: 監査ログ記録
        PS-->>API: Project
        API-->>FE: 201 Created
        FE->>FE: 詳細画面に遷移
    end
```

### ステータス遷移フロー

```mermaid
stateDiagram-v2
    [*] --> 準備中: 新規作成

    %% Forward transitions (順方向遷移)
    準備中 --> 調査中: forward
    調査中 --> 見積中: forward
    見積中 --> 決裁待ち: forward
    決裁待ち --> 契約中: forward
    契約中 --> 工事中: forward
    工事中 --> 引渡中: forward
    引渡中 --> 請求中: forward
    請求中 --> 入金待ち: forward
    入金待ち --> 完了: forward

    %% Backward transitions (差し戻し遷移)
    調査中 --> 準備中: backward
    見積中 --> 調査中: backward
    決裁待ち --> 見積中: backward
    契約中 --> 決裁待ち: backward
    工事中 --> 契約中: backward
    引渡中 --> 工事中: backward
    請求中 --> 引渡中: backward
    入金待ち --> 請求中: backward

    %% Terminate transitions (終端遷移)
    準備中 --> 中止: terminate
    調査中 --> 中止: terminate
    見積中 --> 中止: terminate
    決裁待ち --> 失注: terminate
    契約中 --> 失注: terminate

    完了 --> [*]
    中止 --> [*]
    失注 --> [*]
```

**Key Decisions**:
- 遷移種別は3種類: forward（順方向遷移）、backward（差し戻し遷移）、terminate（終端遷移）。要件10 の 11 の定義であり、上図が名前を付けた遷移 22 本もこの3種類に尽きる
- initial は遷移種別ではなく、プロジェクト作成時の初期履歴に付ける印である。上図の入口は「新規作成」であって遷移の名を持たない。実装の TransitionType の列挙値は、この3種類に印 initial を加えた4値である
- プロジェクト作成時はtransitionType='initial'、fromStatus=nullの履歴を記録
- 差し戻し遷移（backward）は1つ前のステータスへのみ許可、理由入力を必須とする
- 「完了」「中止」「失注」は終端ステータス（いずれの遷移も禁止）
- すべてのステータス変更は履歴として記録（遷移種別と差し戻し理由を含む）

### ステータス遷移UIフロー

```mermaid
sequenceDiagram
    participant U as User
    participant UI as StatusTransitionUI
    participant API as Backend API
    participant PSS as ProjectStatusService
    participant DB as PostgreSQL

    U->>UI: ステータス変更ボタンクリック
    UI->>UI: 遷移可能ステータス表示

    U->>UI: 新ステータス選択

    alt backward transition
        UI->>UI: 差し戻し理由入力ダイアログ表示
        U->>UI: 理由入力・確認
    end

    UI->>API: PATCH /api/projects/:id/status
    API->>PSS: transitionStatus(id, status, reason)
    PSS->>PSS: 遷移ルール検証
    PSS->>DB: UPDATE Project.status
    PSS->>DB: INSERT ProjectStatusHistory
    PSS-->>API: ProjectInfo
    API-->>UI: 200 OK
    UI->>UI: ステータス更新・履歴反映
```

### プロジェクト詳細一括取得フロー（29.1-29.6）

```mermaid
sequenceDiagram
    participant FE as ProjectDetailPage
    participant API as Backend API
    participant PS as ProjectService
    participant PSS as ProjectStatusService
    participant SS as SiteSurveyService
    participant QT as QuantityTableService
    participant IS as ItemizedStatementService
    participant ER as EstimateRequestService
    participant ES as EstimateService
    participant DB as PostgreSQL

    FE->>API: GET /api/projects/:id/detail-summary
    API->>API: JWT認証・権限チェック

    par プロジェクト基本情報とステータス履歴
        API->>PS: getProject(id)
        PS->>DB: SELECT project
        DB-->>PS: Project
    and
        API->>PSS: getStatusHistory(id)
        PSS->>DB: SELECT status_history
        DB-->>PSS: StatusHistory[]
    end

    Note over API: Promise.allSettled で5セクション並列取得

    par セクションサマリー並列取得
        API->>SS: findLatestByProjectId(id)
        SS->>DB: SELECT site_surveys
        DB-->>SS: SurveySummary
    and
        API->>QT: findLatestByProjectId(id)
        QT->>DB: SELECT quantity_tables
        DB-->>QT: QuantityTableSummary
    and
        API->>IS: findLatestByProjectId(id)
        IS->>DB: SELECT itemized_statements
        DB-->>IS: ItemizedStatementSummary
    and
        API->>ER: findLatestByProjectId(id)
        ER->>DB: SELECT estimate_requests
        DB-->>ER: EstimateRequestSummary
    and
        API->>ES: findLatestByProjectId(id)
        ES->>DB: SELECT estimates
        DB-->>ES: EstimateSummary
    end

    Note over API: 個別セクションエラー時はデフォルト値にフォールバック

    API-->>FE: 200 OK (ProjectDetailSummary)
    FE->>FE: 全セクション一括レンダリング
```

**Key Decisions**:
- プロジェクト基本情報+ステータス履歴は必須データ（取得失敗時は404/403エラー）
- 5つのセクションサマリーは`Promise.allSettled()`で並列取得（個別エラーはフォールバック）
- 既存の個別APIエンドポイントは削除せず互換性を維持
- 7リクエスト（2並列+5逐次）を1リクエストに統合し、レイテンシを大幅削減

## Requirements Traceability

| Requirement | Summary | Components | Interfaces | Flows |
|-------------|---------|------------|------------|-------|
| 1.1-1.5, 1.8-1.19 | プロジェクト作成 | ProjectForm, ProjectService | POST /api/projects | プロジェクト作成フロー |
| 1.6, 1.7 | **顧客選択時の現場住所自動入力**（差分9） | TradingPartnerSelect, ProjectForm | - | 顧客選択時住所自動入力フロー |
| 1.15, 1.16 | **プロジェクト名一意性チェック（作成時）** | ProjectService | POST /api/projects | プロジェクト作成フロー |
| 2.1-2.6 | プロジェクト一覧表示（**ID列削除、営業担当者・工事担当者列追加**） | ProjectListPage, ProjectListTable, ProjectService | GET /api/projects | - |
| 2.7, 2.8 | **デフォルト表示時に終端ステータスを除外、ステータスフィルタで明示選択時のみ表示**（差分10, 差分12） | ProjectListPage, ProjectService | GET /api/projects?excludeTerminalStatuses | - |
| 3.1-3.5 | ページネーション（**デフォルト表示件数100件**）（差分11） | ProjectListPage, ProjectService | GET /api/projects?page,limit | - |
| 4.1a, 4.1b | 検索（**プロジェクト名・顧客名・営業担当者・工事担当者**） | ProjectListPage, ProjectService | GET /api/projects?search | - |
| 5.1-5.4, 5.6 | フィルタリング | ProjectListPage, ProjectService | GET /api/projects?status,from,to | - |
| 5.5, 5.7, 5.8 | **フィルタクリア時にデフォルト状態（終端ステータス除外）に復帰、終端ステータスの明示選択**（差分12） | ProjectListPage, ProjectSearchFilter | GET /api/projects?excludeTerminalStatuses | - |
| 6.1-6.5 | ソート（**営業担当者・工事担当者追加**） | ProjectListPage, ProjectService | GET /api/projects?sort,order | - |
| 7.1-7.6 | 詳細表示 | ProjectDetailPage, ProjectService | GET /api/projects/:id | - |
| 8.1-8.6 | 編集 | ProjectForm, ProjectService | PUT /api/projects/:id | - |
| 8.7, 8.8 | **プロジェクト名一意性チェック（更新時）** | ProjectService | PUT /api/projects/:id | - |
| 9.1-9.7 | 削除 | ProjectDetailPage, ProjectService | DELETE /api/projects/:id | - |
| 10.1-10.16 | ステータス管理 | StatusTransitionUI, ProjectStatusService | PATCH /api/projects/:id/status | ステータス遷移フロー |
| 11.1-11.6 | 関連データ参照 | ProjectDetailPage, ProjectService, FeatureFlags | GET /api/projects/:id | - |
| 12.1-12.6 | アクセス制御 | authorize middleware, RBACService | - | - |
| 13.1-13.11 | バリデーション | ProjectSchema, ProjectService | - | - |
| 14.1-14.7 | API | ProjectRoutes | RESTful API全般 | - |
| 15.1-15.5 | レスポンシブ | 全UIコンポーネント | - | - |
| 16.1-16.13 | 取引先オートコンプリート（**ひらがな・カタカナ両対応（差分8）、ラベル「顧客名」**） | TradingPartnerSelect, kana-converter | GET /api/trading-partners | - |
| 17.1-17.12 | 担当者選択 | UserSelect | GET /api/users/assignable | - |
| 18.1-18.6 | エラー回復（**18.1-18.3: 画面内のエラー表示と再試行**（タスク 72.1）） | ErrorBoundary, ToastNotification, **useNetworkError（getNetworkOrServerErrorMessage）, ProjectListPage, ProjectDetailPage, ProjectEditPage** | - | - |
| 19.1-19.5 | パフォーマンス | 全コンポーネント | - | - |
| 20.1-20.6 | アクセシビリティ | 全UIコンポーネント | - | - |
| 21.1-21.13 | ナビゲーション | AppHeader, Dashboard | - | - |
| 21.14-21.18 | パンくずナビゲーション | Breadcrumb, ProjectListPage, ProjectDetailPage, ProjectCreatePage, ProjectEditPage | - | - |
| 22.1-22.11 | 取引先連携（**ひらがな・カタカナ両対応、ラベル「顧客名」**） | ProjectForm, TradingPartnerSelect, ProjectDetailPage, ProjectService | GET /api/trading-partners, GET /api/projects | - |
| 23.1-23.6 | **ステータス別件数表示（全プロジェクト対象、新規APIエンドポイント）**（差分13） | ProjectListPage, ProjectService | GET /api/projects/status-counts | - |
| 24.1-24.2 | **現場調査セクション表示**（site-surveyから集約） | ProjectDetailPage, SiteSurveySectionCard | GET /api/projects/:id/detail-summary | - |
| 25.1-25.7 | **数量表セクション表示**（quantity-table-generationから集約） | ProjectDetailPage, QuantityTableSectionCard | GET /api/projects/:id/detail-summary | - |
| 26.1-26.11 | **内訳書セクション表示**（itemized-statement-generationから集約） | ProjectDetailPage, ItemizedStatementSectionCard | GET /api/projects/:id/detail-summary | - |
| 27.1-27.8 | **見積依頼セクション表示**（estimate-requestから集約） | ProjectDetailPage, EstimateRequestSectionCard | GET /api/projects/:id/detail-summary | - |
| 28.1-28.13 | **見積書セクション表示**（estimate-creationから集約） | ProjectDetailPage, EstimateSectionCard | GET /api/projects/:id/detail-summary | - |
| 29.1-29.6 | **プロジェクト詳細API効率化（7リクエスト→1リクエスト）**（差分設計2026-02-13） | ProjectRoutes, ProjectDetailPage, SiteSurveyService, QuantityTableService, ItemizedStatementService, EstimateRequestService, EstimateService | GET /api/projects/:id/detail-summary | プロジェクト詳細一括取得フロー |
| 36.1-36.13 | **契約書セクション表示**（contract-managementから集約） | ProjectDetailPage, ContractSectionCard | GET /api/projects/:id/detail-summary | - |
| 37.1-37.5 | **detail-summary APIの契約書セクション統合** | ProjectRoutes, ContractService | GET /api/projects/:id/detail-summary | - |
| 38.1-38.13 | **工程表セクション表示**（construction-scheduleから集約） | ProjectDetailPage, ScheduleSectionCard | GET /api/projects/:id/detail-summary | - |
| 39.1-39.5 | **detail-summary APIの工程表セクション統合** | ProjectRoutes, ScheduleService | GET /api/projects/:id/detail-summary | - |
| 40.1-40.10 | **実行予算セクション表示**（execution-budget-managementから集約） | ProjectDetailPage, ExecutionBudgetSectionCard | GET /api/projects/:id/detail-summary | - |
| 41.1-41.5 | **detail-summary APIの実行予算セクション統合** | ProjectRoutes, ExecutionBudgetService | GET /api/projects/:id/detail-summary | - |

**要件 18.1-18.6 の行への追記（タスク 72.1）**: 起票時の行は「エラー回復 | ErrorBoundary, ToastNotification」だけを挙げていた。この 2 部品の記述は現況でも誤りではないため取り消し線を引かずに残し、現況を同じ表の他の行（3.1-3.5 など）と同じ太字の追記の形で並べた（規約 (a)。`site-survey` の design.md「実測値の書き方（タスク 115.212）」に従う併記である）。**18.1-18.3 の実際の経路は、タスク 71.2（コミット `276a6289`）以後、プロジェクトの 3 画面の画面内のエラー表示と再試行ボタンである**——`grep -c 'getNetworkOrServerErrorMessage(err)' frontend/src/pages/ProjectListPage.tsx frontend/src/pages/ProjectDetailPage.tsx frontend/src/pages/ProjectEditPage.tsx` の出力は 3 ファイルとも `1` であり、文言は `frontend/src/hooks/useNetworkError.ts` の `getNetworkOrServerErrorMessage` が返す（ネットワークエラーは 18.1、5xx は 18.3 の文言。それ以外のエラーは `null` を返し、各画面が自前の文言を表示する）。再試行ボタンは失敗した取得を再実行する（18.2）——一覧は `handleRetry` が `fetchProjects` を呼び直し（`grep -c 'onClick={handleRetry}' frontend/src/pages/ProjectListPage.tsx` の出力が `1`）、詳細と編集は `fetchProject` を直に呼び直す（`grep -c 'onClick={fetchProject}' frontend/src/pages/ProjectDetailPage.tsx frontend/src/pages/ProjectEditPage.tsx` の出力は 2 ファイルとも `1`）。3 画面はいずれも `useNetworkError` フックそのものは使わず、判定の関数だけを使う（`grep -c 'useNetworkError()' frontend/src/pages/ProjectListPage.tsx frontend/src/pages/ProjectDetailPage.tsx frontend/src/pages/ProjectEditPage.tsx` の出力は 3 ファイルとも `0`）。5xx での再試行ボタンの扱いは本書の `## Error Handling` の `**System Errors (5xx)**` を参照。コミット `027410af`。2026-09-30 にリポジトリルートで実測

**要件 20.1-20.6 の行への追記（要件 20.4、タスク 72.3、2026-10-06。利用者の判断「結線」）**: 全画面共通の規則として `frontend/src/index.css` の `@layer base` に `:focus-visible { outline: 2px solid #2563eb; outline-offset: 2px; }` を置く（白に対して 5.17:1、`#f5f5f5` に対して 4.74:1）。base 層に置くのは、部品の側の指定（utilities 層の `focus:outline-none` と、層の外の作者 CSS）がこの規則に勝つようにするためである。`focus:ring-*` の輪は box-shadow なので、この outline とは干渉しない。部品の側はインラインで `outline: 'none'` を書かない（インライン指定は stylesheet の規則に勝ち、表示を消すため）。`frontend/src/utils/keyboard-navigation.ts` の `FOCUS_VISIBLE_STYLES` は本番の画面から参照されず、要件 20.4 の被覆源ではない。受入の検証は `e2e/specs/projects/project-accessibility.spec.ts` の「フォーカス状態の視覚的表示」が担う

**タスク 73.6（2026-10-07、利用者の判断「共通の輪に一本化」）**: ProjectForm・TradingPartnerSelect・UserSelect の入力欄はフォーカス時の 3px の淡い影（box-shadow）を描かず、フォーカス中の表示を共通の outline と枠線の色の変化で示す。影と outline が重なってフォーカス表示が二重になる状態を解消した（エラー時の淡い赤の影も同じく描かない）。受入の検証は `e2e/specs/projects/project-accessibility.spec.ts` の「プロジェクト作成フォームでフォーカス状態が視覚的に明確に表示される」が、6 つの入力欄で outline が明確であることと box-shadow が none であることを主張する形で担う

## Components and Interfaces

### Component Summary

| Component | Domain/Layer | Intent | Req Coverage | Key Dependencies (P0/P1) | Contracts |
|-----------|--------------|--------|--------------|--------------------------|-----------|
| ProjectListPage | UI/Page | プロジェクト一覧表示・検索・フィルタ・ソート・パンくず + **デフォルト終端ステータス除外 + ステータス別件数表示（全プロジェクト対象）** | 2, 3, 4, 5, 6, 21.14, 23 | ProjectService (P0), useAuth (P0), Breadcrumb (P1) | State |
| ProjectListTable | UI/Component | **一覧テーブル（ID列削除、営業担当者・工事担当者列追加）** | 2.2 | ProjectListPage (P0) | - |
| ProjectDetailPage | UI/Page | プロジェクト詳細表示・編集・削除・パンくず + **8セクション統合表示（一括取得API）** | 7, 8, 9, 10, 11, 21.15, 21.17, 22, 24-29, 36, 37, 38, 39, 40, 41 | ProjectService (P0), ProjectStatusService (P1), Breadcrumb (P1), SiteSurveySectionCard (P1), QuantityTableSectionCard (P1), ItemizedStatementSectionCard (P1), EstimateRequestSectionCard (P1), EstimateSectionCard (P1), ContractSectionCard (P1), ScheduleSectionCard (P1), ExecutionBudgetSectionCard (P1) | State |
| ProjectCreatePage | UI/Page | プロジェクト新規作成画面・パンくず | 1, 21.16 | ProjectForm (P0), Breadcrumb (P1) | State |
| ProjectForm | UI/Component | プロジェクト作成・編集フォーム + **顧客選択時の現場住所自動入力** | 1, 8, 13, 16, 17, 22 | TradingPartnerSelect (P1), UserSelect (P1) | Service |
| TradingPartnerSelect | UI/Component | 取引先選択（**ひらがな・カタカナ両対応、ラベル「顧客名」、onSelectコールバック追加**） | 1.6, 1.7, 16, 22 | TradingPartnerAPI (P1), kana-converter (P1) | API |
| kana-converter | Frontend/Utility | ひらがな・カタカナ変換ユーティリティ（**差分8で追加**） | 16.3 | - | - |
| UserSelect | UI/Component | 担当者ドロップダウン選択 | 17 | UserAPI (P1) | API |
| StatusTransitionUI | UI/Component | ステータス遷移・差し戻しUI | 10 | ProjectStatusService (P1) | State, Service |
| Breadcrumb | UI/Component | パンくずナビゲーション（既存再利用） | 21.14-21.18 | react-router-dom (P0) | - |
| ProjectService | Backend/Service | プロジェクトCRUD + **一意性チェック + かな検索両対応 + デフォルト終端ステータス除外 + ステータス別件数集計** | 1-9, 11, 13, 14, 16.3, 22.5, 23 | Prisma (P0), AuditLogService (P1), kana-converter (P1) | Service, API |
| ProjectStatusService | Backend/Service | ステータス遷移ロジック | 10 | Prisma (P0), AuditLogService (P1) | Service |
| ProjectRoutes | Backend/Route | RESTful APIエンドポイント + **detail-summary一括取得エンドポイント** | 14, 29, 37, 39, 41 | ProjectService (P0), authorize (P0), SiteSurveyService (P1), QuantityTableService (P1), ItemizedStatementService (P1), EstimateRequestService (P1), EstimateService (P1), ContractService (P1), ScheduleService (P1), ExecutionBudgetService (P1) | API |
| SiteSurveySectionCard | UI/Component | 現場調査セクションカード（直近2件・総数・一覧リンク） | 24 | ProjectDetailPage (P0) | - |
| QuantityTableSectionCard | UI/Component | 数量表セクションカード（直近カード・総数・新規作成・一覧リンク） | 25 | ProjectDetailPage (P0) | - |
| ItemizedStatementSectionCard | UI/Component | 内訳書セクションカード（降順一覧・数量表依存メッセージ・新規作成・一覧リンク） | 26 | ProjectDetailPage (P0), QuantityTableSectionCard (P1) | - |
| EstimateRequestSectionCard | UI/Component | 見積依頼セクションカード（一覧・新規作成・すべて見るリンク・空状態表示） | 27 | ProjectDetailPage (P0) | - |
| EstimateSectionCard | UI/Component | 見積書セクションカード（直近カード・総数・新規作成・一覧リンク・スケルトンローダー） | 28 | ProjectDetailPage (P0) | - |
| ContractSectionCard | UI/Component | 契約書セクションカード（直近カード・総数・新規作成・一覧リンク・スケルトンローダー） | 36 | ProjectDetailPage (P0) | - |
| ScheduleSectionCard | UI/Component | 工程表セクションカード（直近カード・総数・新規作成・一覧リンク・スケルトンローダー） | 38 | ProjectDetailPage (P0) | - |
| ExecutionBudgetSectionCard | UI/Component | 実行予算セクションカード（単一サマリーカード・新規作成・スケルトンローダー、1:1関係） | 40 | ProjectDetailPage (P0) | - |

---

## 要件変更対応の差分設計

以下のセクションでは、2025-12-13の要件更新に対応するための差分設計を記述します。

### 差分1: 一覧表示の列構成変更（2.2）

**変更内容**:
- ID列を削除
- 営業担当者列を追加
- 工事担当者列を追加

**影響ファイル**:
- `frontend/src/components/projects/ProjectListTable.tsx`

**現在の列構成**:
```typescript
const COLUMNS = [
  { key: 'id', label: 'ID', sortable: true },
  { key: 'name', label: 'プロジェクト名', sortable: true },
  { key: 'customerName', label: '顧客名', sortable: true },
  { key: 'status', label: 'ステータス', sortable: true },
  { key: 'updatedAt', label: '更新日', sortable: true },
];
```

**変更後の列構成**:
```typescript
const COLUMNS = [
  { key: 'name', label: 'プロジェクト名', sortable: true },
  { key: 'customerName', label: '顧客名', sortable: true },
  { key: 'salesPersonName', label: '営業担当者', sortable: true },
  { key: 'constructionPersonName', label: '工事担当者', sortable: true },
  { key: 'status', label: 'ステータス', sortable: true },
  { key: 'updatedAt', label: '更新日', sortable: true },
];
```

**SortFieldの変更**:
```typescript
// 変更前
export type SortField = 'id' | 'name' | 'customerName' | 'status' | 'createdAt' | 'updatedAt';

// 変更後
export type SortField = 'name' | 'customerName' | 'salesPersonName' | 'constructionPersonName' | 'status' | 'updatedAt';
```

---

### 差分2: 検索対象の拡張（4.1a, 4.1b）

**変更内容**:
- 検索対象に営業担当者の表示名を追加
- 検索対象に工事担当者の表示名を追加

**影響ファイル**:
- `backend/src/services/project.service.ts`
- `backend/src/schemas/project.schema.ts`

**現在の検索ロジック**:
```typescript
// プロジェクト名・顧客名（取引先名）の部分一致
where: {
  OR: [
    { name: { contains: search, mode: 'insensitive' } },
    { tradingPartner: { name: { contains: search, mode: 'insensitive' } } },
  ]
}
```

**変更後の検索ロジック**:
```typescript
// プロジェクト名・顧客名・営業担当者・工事担当者の部分一致
where: {
  OR: [
    { name: { contains: search, mode: 'insensitive' } },
    { tradingPartner: { name: { contains: search, mode: 'insensitive' } } },
    { salesPerson: { displayName: { contains: search, mode: 'insensitive' } } },
    { constructionPerson: { displayName: { contains: search, mode: 'insensitive' } } },
  ]
}
```

---

### 差分3: フリガナ検索のひらがな・カタカナ両対応（16.3, 22.5）

**変更内容**:
- 取引先検索時、ひらがな入力をカタカナに変換して検索
- カタカナ入力をひらがなに変換して検索

**影響ファイル**:
- `backend/src/services/trading-partner.service.ts`（既存実装済み）
- `frontend/src/components/projects/TradingPartnerSelect.tsx`

**バックエンドのひらがな・カタカナ変換ロジック**（既存実装を確認）:
```typescript
/**
 * ひらがなをカタカナに変換
 */
function hiraganaToKatakana(str: string): string {
  return str.replace(/[\u3041-\u3096]/g, (match) =>
    String.fromCharCode(match.charCodeAt(0) + 0x60)
  );
}

/**
 * カタカナをひらがなに変換
 */
function katakanaToHiragana(str: string): string {
  return str.replace(/[\u30A1-\u30F6]/g, (match) =>
    String.fromCharCode(match.charCodeAt(0) - 0x60)
  );
}

// 検索時の処理
const searchKatakana = hiraganaToKatakana(search);
const searchHiragana = katakanaToHiragana(search);

where: {
  OR: [
    { name: { contains: search, mode: 'insensitive' } },
    { nameKana: { contains: searchKatakana, mode: 'insensitive' } },
    { nameKana: { contains: searchHiragana, mode: 'insensitive' } },
  ]
}
```

---

### 差分4: プロジェクト名一意性チェック（1.15, 1.16, 8.7, 8.8）

**変更内容**:
- プロジェクト作成時にプロジェクト名の重複チェックを実行
- プロジェクト更新時にプロジェクト名の重複チェックを実行（自身を除外）

**影響ファイル**:
- `backend/src/services/project.service.ts`
- `backend/src/errors/projectError.ts`
- `backend/src/routes/projects.routes.ts`

**新規エラークラス**:
```typescript
// backend/src/errors/projectError.ts に追加

/**
 * プロジェクト名重複エラー
 * Requirements: 1.15, 8.7
 */
export class DuplicateProjectNameError extends ApiError {
  public readonly projectName: string;
  public readonly problemType = PROBLEM_TYPES.PROJECT_NAME_DUPLICATE;
  public readonly code = ERROR_CODES.PROJECT_NAME_DUPLICATE;

  constructor(projectName: string) {
    super(`このプロジェクト名は既に使用されています: ${projectName}`, 409);
    this.projectName = projectName;
  }
}
```

**PROBLEM_TYPES/ERROR_CODESへの追加**:
```typescript
// backend/src/types/problem-details.ts に追加
export const PROBLEM_TYPES = {
  // ... 既存のエントリ
  PROJECT_NAME_DUPLICATE: 'https://architrack.example.com/problems/project-name-duplicate',
};

export const ERROR_CODES = {
  // ... 既存のエントリ
  PROJECT_NAME_DUPLICATE: 'PROJECT_NAME_DUPLICATE',
};
```

**ProjectServiceへの追加**:
```typescript
// backend/src/services/project.service.ts

/**
 * プロジェクト名の重複チェック
 * @param name プロジェクト名
 * @param excludeId 除外するプロジェクトID（更新時に自身を除外）
 * @throws DuplicateProjectNameError 重複する場合
 */
private async checkProjectNameUniqueness(
  tx: PrismaTransactionClient,
  name: string,
  excludeId?: string
): Promise<void> {
  const existingProject = await tx.project.findFirst({
    where: {
      name: name,
      deletedAt: null,
      ...(excludeId ? { NOT: { id: excludeId } } : {}),
    },
  });

  if (existingProject) {
    throw new DuplicateProjectNameError(name);
  }
}

// createProject メソッド内で呼び出し
async createProject(input: CreateProjectInput, actorId: string): Promise<ProjectInfo> {
  return await this.prisma.$transaction(async (tx) => {
    // 1. プロジェクト名の重複チェック
    await this.checkProjectNameUniqueness(tx, input.name);

    // 2. 担当者IDのバリデーション
    await this.validateAssignableUser(tx, input.salesPersonId, 'salesPersonId');
    // ... 既存の処理
  });
}

// updateProject メソッド内で呼び出し
async updateProject(
  id: string,
  input: UpdateProjectInput,
  actorId: string,
  expectedUpdatedAt: Date
): Promise<ProjectInfo> {
  return await this.prisma.$transaction(async (tx) => {
    // 1. プロジェクト存在確認
    const project = await tx.project.findUnique({ where: { id } });
    if (!project || project.deletedAt) {
      throw new ProjectNotFoundError(id);
    }

    // 2. プロジェクト名の重複チェック（名前が変更される場合のみ）
    if (input.name && input.name !== project.name) {
      await this.checkProjectNameUniqueness(tx, input.name, id);
    }

    // ... 既存の処理
  });
}
```

**ルートハンドラでのエラーレスポンス**:
```typescript
// backend/src/routes/projects.routes.ts

import { DuplicateProjectNameError } from '../errors/projectError.js';

// POST /api/projects ハンドラ内
if (error instanceof DuplicateProjectNameError) {
  res.status(409).json({
    type: error.problemType,
    title: 'Duplicate Project Name',
    status: 409,
    detail: error.message,
    code: error.code,
    projectName: error.projectName,
  });
  return;
}

// PUT /api/projects/:id ハンドラ内（同様）
```

---

### 差分5: ソートフィールドの拡張（6.5）

**変更内容**:
- ソート可能フィールドに営業担当者・工事担当者を追加

**影響ファイル**:
- `backend/src/schemas/project.schema.ts`
- `backend/src/services/project.service.ts`

**現在のソートフィールド**:
```typescript
export const SORTABLE_FIELDS = [
  'id',
  'name',
  'tradingPartnerId',
  'status',
  'createdAt',
  'updatedAt',
] as const;
```

**変更後のソートフィールド**:
```typescript
export const SORTABLE_FIELDS = [
  'name',
  'customerName',       // 顧客名（tradingPartner.name）
  'salesPersonName',    // 営業担当者（salesPerson.displayName）
  'constructionPersonName', // 工事担当者（constructionPerson.displayName）
  'status',
  'updatedAt',
] as const;
```

**ソートロジックの変更**:
```typescript
// backend/src/services/project.service.ts

private buildOrderBy(sort: SortInput): Prisma.ProjectOrderByWithRelationInput {
  const { field, order } = sort;

  switch (field) {
    case 'customerName':
      return { tradingPartner: { name: order } };
    case 'salesPersonName':
      return { salesPerson: { displayName: order } };
    case 'constructionPersonName':
      return { constructionPerson: { displayName: order } };
    default:
      return { [field]: order };
  }
}
```

**同点の決め方（2026-11-28 の利用者の判断、claude-connector タスク 4.1）**: 実装では上の並びを主の並び（`buildPrimaryOrderBy`）とし、`buildOrderBy` はその後に必ず `{ id: 'asc' }` を足した配列を返す。主の並びの値が同じプロジェクトの順は ID の昇順で一意に決まり、画面の一覧とコネクタの一覧のページ送りで、同じ並びの中の順が要求ごとに変わらない。

---

### 差分6: フィールドラベル変更「取引先」→「顧客名」（2025-12-15 gap analysis結果）

**ステータス**: ✅ **実装済み**

**変更内容**:
- UIラベルを「取引先」から「顧客名」に統一
- 以下のファイルで既に変更済み

**実装済みファイル**:
1. `frontend/src/components/projects/TradingPartnerSelect.tsx` の `<label>顧客名</label>`
2. `frontend/src/pages/ProjectDetailPage.tsx` の `<div style={styles.fieldLabel}>顧客名</div>`
3. `frontend/src/components/projects/TradingPartnerSelect.tsx`: `aria-label="顧客名"`

**注記**: `aria-label="取引先候補"`など候補リストに関するラベルはそのまま維持（内部的な取引先マスタを指すため）

---

### 差分7: プロジェクト検索でのひらがな・カタカナ両対応（2025-12-15 gap analysis結果）

**ステータス**: ✅ **実装済み**

**変更内容**:
- プロジェクト検索時、取引先名（フリガナ）検索でひらがな・カタカナを区別しない
- 既存の`kana-converter.ts`を使用
- 取引先管理機能（`trading-partner.service.ts`）と同じパターンを適用

**実装済みファイル**:
- `backend/src/services/project.service.ts` の検索条件組み立て箇所

**実装済みの検索ロジック**:
```typescript
import { toKatakana, toHiragana } from '../utils/kana-converter.js';

// 検索キーワード（プロジェクト名・取引先名・営業担当者・工事担当者の部分一致）
// Requirements: 16.3, 22.5 - ひらがな・カタカナ両対応検索
if (filter.search) {
  const searchKatakana = toKatakana(filter.search);
  const searchHiragana = toHiragana(filter.search);

  where.OR = [
    { name: { contains: filter.search, mode: 'insensitive' as const } },
    { tradingPartner: { name: { contains: searchKatakana, mode: 'insensitive' as const } } },
    { tradingPartner: { name: { contains: searchHiragana, mode: 'insensitive' as const } } },
    { tradingPartner: { nameKana: { contains: searchKatakana, mode: 'insensitive' as const } } },
    { salesPerson: { displayName: { contains: filter.search, mode: 'insensitive' as const } } },
    { constructionPerson: { displayName: { contains: filter.search, mode: 'insensitive' as const } } },
  ];
}
```

---

### 差分8: TradingPartnerSelectのクライアントサイドフィルタリングでひらがな・カタカナ両対応（2025-12-15 gap analysis結果）

**ステータス**: ~~❌ **未実装・要対応**~~ ✅ **実装済み**。**再実測では実装済みである**——`grep -c "from '../../utils/kana-converter'" frontend/src/components/projects/TradingPartnerSelect.tsx` の出力が `1` であり、同ファイルの `matchesSearchQuery` が `toKatakana` / `toHiragana` を呼ぶ（`frontend/src/utils/kana-converter.ts` も実在する）。本 tasks.md の側では Task 32.1〜35.1 が担った。起票時の状態記録は取り消し線の内側に残し、現況は差分6・差分7 と同じ `✅ **実装済み**` の形で並べる。タスク 70.1。コミット `86b89517`。2026-09-30 にリポジトリルートで実測。`site-survey` の design.md「実測値の書き方（タスク 115.212）」の (a) に従う併記である

**変更内容**:
- `TradingPartnerSelect`コンポーネントのクライアントサイドフィルタリング（`matchesSearchQuery`関数）にかな変換を追加
- フロントエンドに`kana-converter.ts`を新規作成（バックエンドから移植）

**影響ファイル**:
1. `frontend/src/utils/kana-converter.ts`（新規作成）
2. `frontend/src/components/projects/TradingPartnerSelect.tsx` の `matchesSearchQuery` 関数を修正

**新規ファイル: `frontend/src/utils/kana-converter.ts`**:
```typescript
/**
 * かな変換ユーティリティ（フロントエンド版）
 *
 * ひらがな⇔カタカナの相互変換を提供し、フリガナ検索でひらがな・カタカナ両方の入力を許容する。
 *
 * @module kana-converter
 * @requirement 16.3 フリガナ検索でひらがな・カタカナ両対応
 */

// Unicode code point constants
const HIRAGANA_START = 0x3041;
const HIRAGANA_END = 0x3096;
const KATAKANA_START = 0x30a1;
const KATAKANA_END = 0x30f6;
const KANA_OFFSET = 0x60;

/**
 * ひらがなをカタカナに変換する
 */
export function toKatakana(str: string): string {
  let result = '';
  for (let i = 0; i < str.length; i++) {
    const codePoint = str.charCodeAt(i);
    if (codePoint >= HIRAGANA_START && codePoint <= HIRAGANA_END) {
      result += String.fromCharCode(codePoint + KANA_OFFSET);
    } else {
      result += str[i];
    }
  }
  return result;
}

/**
 * カタカナをひらがなに変換する
 */
export function toHiragana(str: string): string {
  let result = '';
  for (let i = 0; i < str.length; i++) {
    const codePoint = str.charCodeAt(i);
    if (codePoint >= KATAKANA_START && codePoint <= KATAKANA_END) {
      result += String.fromCharCode(codePoint - KANA_OFFSET);
    } else {
      result += str[i];
    }
  }
  return result;
}
```

**TradingPartnerSelect.tsx の変更**:

現在の`matchesSearchQuery`関数（`frontend/src/components/projects/TradingPartnerSelect.tsx`）:
```typescript
function matchesSearchQuery(partner: TradingPartnerInfo, query: string): boolean {
  const lowerQuery = query.toLowerCase();
  return (
    partner.name.toLowerCase().includes(lowerQuery) ||
    partner.nameKana.toLowerCase().includes(lowerQuery) ||
    (partner.branchName?.toLowerCase().includes(lowerQuery) ?? false) ||
    (partner.branchNameKana?.toLowerCase().includes(lowerQuery) ?? false) ||
    (partner.representativeName?.toLowerCase().includes(lowerQuery) ?? false) ||
    (partner.representativeNameKana?.toLowerCase().includes(lowerQuery) ?? false)
  );
}
```

**変更後**:
```typescript
import { toKatakana, toHiragana } from '../../utils/kana-converter';

/**
 * 検索クエリに一致するかどうか判定
 * 名前、フリガナ、部課名、代表者名で部分一致
 * Requirements: 16.3 - ひらがな・カタカナ両対応検索
 */
function matchesSearchQuery(partner: TradingPartnerInfo, query: string): boolean {
  const lowerQuery = query.toLowerCase();
  // ひらがな・カタカナ両対応: 入力をカタカナとひらがなの両方に変換して検索
  const queryKatakana = toKatakana(query).toLowerCase();
  const queryHiragana = toHiragana(query).toLowerCase();

  // 名前（元のクエリ、カタカナ変換後、ひらがな変換後で検索）
  const nameMatches =
    partner.name.toLowerCase().includes(lowerQuery) ||
    partner.name.toLowerCase().includes(queryKatakana) ||
    partner.name.toLowerCase().includes(queryHiragana);

  // フリガナ（カタカナで登録されているため、カタカナ変換後で検索）
  const nameKanaMatches = partner.nameKana.toLowerCase().includes(queryKatakana);

  // 部課名
  const branchMatches =
    partner.branchName?.toLowerCase().includes(lowerQuery) ?? false;
  const branchKanaMatches =
    partner.branchNameKana?.toLowerCase().includes(queryKatakana) ?? false;

  // 代表者名
  const repMatches =
    partner.representativeName?.toLowerCase().includes(lowerQuery) ?? false;
  const repKanaMatches =
    partner.representativeNameKana?.toLowerCase().includes(queryKatakana) ?? false;

  return (
    nameMatches ||
    nameKanaMatches ||
    branchMatches ||
    branchKanaMatches ||
    repMatches ||
    repKanaMatches
  );
}
```

**現況（Task 74.1、2026-10-08。trading-partner-management の Task 28.1 からの申し送り）**: 上の二つのコード例（「現在の」と「変更後」）は設計時点の記述として残す。trading-partner-management の Task 28.1（2026-10-07、コミット `f1ee2154`）が、`frontend/src/components/projects/TradingPartnerSelect.tsx` の `matchesSearchQuery` から、`branchNameKana` / `representativeNameKana` を照合する 2 分岐（`branchKanaMatches` / `repKanaMatches`）を外した。二つの項目は `backend/prisma/schema.prisma` が持たず（マイグレーション `20251212105900_remove_kana_fields_from_trading_partner`）、API が値を返さないため、2 分岐は常に偽であり、外しても表示・検索の振る舞いは変わらない。部課名・代表者名は、フリガナではなく `branchName` / `representativeName` の文字列そのもので照合する。現在の戻り値は `return nameMatches || nameKanaMatches || branchMatches || repMatches;` である。

**現況の実測**: `grep -cE 'branchNameKana|representativeNameKana' frontend/src/components/projects/TradingPartnerSelect.tsx` の出力は `0` である（2026-10-08、HEAD `627ce0da`、リポジトリルートで実測）。

**設計根拠**:
- バックエンドの取引先検索API（`trading-partner.service.ts`）は既にひらがな・カタカナ両対応
- ただし、`TradingPartnerSelect`コンポーネントはクライアントサイドでフィルタリングを実行
- バックエンドから取得した候補一覧をクライアントサイドでフィルタリングする際にも、同じかな変換ロジックが必要
- バックエンドの`kana-converter.ts`と同一ロジックをフロントエンドに移植

---

### 差分9: 顧客選択時の現場住所自動入力（1.6, 1.7）

**ステータス**: ~~:x: **未実装・要対応**~~ ✅ **実装済み**。**再実測では実装済みである**——`grep -c 'setSiteAddress(partner.address)' frontend/src/components/projects/ProjectForm.tsx` の出力が `1` であり、`grep -c 'onSelect?.(partner)' frontend/src/components/projects/TradingPartnerSelect.tsx` の出力も `1` である。本 tasks.md の側では Task 36.1〜38.1 が担った。起票時の状態記録は取り消し線の内側に残し、現況は差分6・差分7 と同じ `✅ **実装済み**` の形で並べる。タスク 70.1。コミット `86b89517`。2026-09-30 にリポジトリルートで実測。`site-survey` の design.md「実測値の書き方（タスク 115.212）」の (a) に従う併記である

**変更内容**:
- プロジェクト作成フォームで顧客を選択した際、現場住所フィールドが空欄であれば、選択された取引先の住所（`address`）を現場住所に自動入力する
- 現場住所フィールドに既に値が入力されている場合は、上書きしない（既存値を保持する）

**影響ファイル**:
1. `frontend/src/components/projects/TradingPartnerSelect.tsx`（`onSelect`コールバック追加）
2. `frontend/src/components/projects/ProjectForm.tsx`（住所自動入力ロジック追加）

**TradingPartnerSelect.tsx の変更**:

現在の`TradingPartnerSelectProps`インターフェース:
```typescript
export interface TradingPartnerSelectProps {
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  disabled?: boolean;
  error?: string;
  filterTypes?: TradingPartnerType[];
}
```

**変更後**:
```typescript
export interface TradingPartnerSelectProps {
  value: string;
  onChange: (value: string) => void;
  /**
   * 取引先選択時のコールバック（取引先オブジェクト全体を返す）
   * 顧客選択時の住所自動入力等、取引先の詳細情報を参照する場合に使用
   * Requirements: 1.6, 1.7
   */
  onSelect?: (partner: TradingPartnerInfo | null) => void;
  onBlur?: () => void;
  disabled?: boolean;
  error?: string;
  filterTypes?: TradingPartnerType[];
}
```

**selectPartner関数の変更**:

現在:
```typescript
const selectPartner = useCallback(
  (partner: TradingPartnerInfo | null) => {
    onChange(partner?.id ?? '');
    setSearchQuery('');
    setIsOpen(false);
    setHighlightedIndex(-1);
  },
  [onChange]
);
```

**変更後**:
```typescript
const selectPartner = useCallback(
  (partner: TradingPartnerInfo | null) => {
    onChange(partner?.id ?? '');
    onSelect?.(partner);
    setSearchQuery('');
    setIsOpen(false);
    setHighlightedIndex(-1);
  },
  [onChange, onSelect]
);
```

**ProjectForm.tsx の変更**:

**顧客選択時の住所自動入力ハンドラを追加**:
```typescript
/**
 * 顧客選択時の住所自動入力ハンドラ
 *
 * Requirements:
 * - 1.6: 顧客を選択し、現場住所が空欄 → 取引先の住所を自動入力
 * - 1.7: 現場住所に既に値がある場合 → 上書きしない
 */
const handleTradingPartnerSelect = useCallback(
  (partner: TradingPartnerInfo | null) => {
    if (partner && !siteAddress.trim()) {
      setSiteAddress(partner.address);
    }
  },
  [siteAddress]
);
```

**TradingPartnerSelectコンポーネントへのonSelectプロパティ追加**:

現在:
```typescript
<TradingPartnerSelect
  value={tradingPartnerId}
  onChange={setTradingPartnerId}
  onBlur={handleTradingPartnerIdBlur}
  disabled={isSubmitting}
  error={errors.tradingPartnerId}
/>
```

**変更後**:
```typescript
<TradingPartnerSelect
  value={tradingPartnerId}
  onChange={setTradingPartnerId}
  onSelect={handleTradingPartnerSelect}
  onBlur={handleTradingPartnerIdBlur}
  disabled={isSubmitting}
  error={errors.tradingPartnerId}
/>
```

**設計根拠**:
- `onChange`コールバックはID文字列のみを返す既存の契約を維持し、後方互換性を確保する
- 新しい`onSelect`コールバックはオプショナルとし、取引先オブジェクト全体（`TradingPartnerInfo | null`）を返すことで、住所以外の情報も将来的に利用可能にする
- 住所自動入力の判定ロジック（`siteAddress.trim()`が空文字列かどうか）は`ProjectForm`側に配置し、`TradingPartnerSelect`は選択イベントの通知に専念する（単一責任原則）
- 編集画面（`ProjectEditPage`）では通常、現場住所に既に値が入っているため、既存値が保護される動作が自然に適用される
- `TradingPartnerInfo.address`は必須フィールド（`string`型）であり、取引先マスタに住所が必ず登録されているため、null チェックは不要

**フロー図**:

```mermaid
sequenceDiagram
    participant U as User
    participant TP as TradingPartnerSelect
    participant PF as ProjectForm

    U->>TP: 顧客を選択
    TP->>PF: onChange(partnerId)
    TP->>PF: onSelect(partner)
    PF->>PF: siteAddress が空欄か判定

    alt siteAddress が空欄
        PF->>PF: setSiteAddress(partner.address)
        Note right of PF: 取引先の住所を自動入力
    else siteAddress に値あり
        Note right of PF: 既存値を保持（上書きしない）
    end
```

---

### 差分10: デフォルト表示時に終端ステータス（完了・中止・失注）を除外（2.7, 2.8）

**ステータス**: ~~:x: **未実装・要対応**~~ ✅ **実装済み**。**再実測では実装済みである**——`grep -c excludeTerminalStatuses backend/src/services/project.service.ts backend/src/schemas/project.schema.ts frontend/src/api/projects.ts` の出力は挙げた順に `3`・`1`・`2` で、3 ファイルとも 1 以上である。本 tasks.md の側では Task 39.1〜45.1 が担った。起票時の状態記録は取り消し線の内側に残し、現況は差分6・差分7 と同じ `✅ **実装済み**` の形で並べる。タスク 70.1。コミット `86b89517`。2026-09-30 にリポジトリルートで実測。`site-survey` の design.md「実測値の書き方（タスク 115.212）」の (a) に従う併記である

**変更内容**:
- プロジェクト一覧APIで、ステータスフィルタが未指定の場合、終端ステータス（COMPLETED, CANCELLED, LOST）のプロジェクトをデフォルトで除外する
- ステータスフィルタで終端ステータスが明示的に指定された場合は、当該ステータスのプロジェクトを表示する

**影響ファイル**:
1. `backend/src/services/project.service.ts`（一覧取得クエリの変更）
2. `backend/src/schemas/project.schema.ts`（`excludeTerminalStatuses`パラメータ追加）
3. `frontend/src/pages/ProjectListPage.tsx`（デフォルトフィルタ設定）
4. `frontend/src/api/projects.ts`（APIパラメータ追加）

**設計方針**:

終端ステータスの除外制御はフロントエンドでのフィルタ指定を通じて実現する。バックエンドAPIには新しいクエリパラメータ`excludeTerminalStatuses`を追加し、`true`の場合に終端ステータスを除外するWHERE条件を生成する。これにより、フロントエンドでステータスフィルタが明示的に指定された場合は`excludeTerminalStatuses`を送信せず、フィルタ未指定時のみ`excludeTerminalStatuses=true`を送信する。

**バックエンドの変更**:

`backend/src/schemas/project.schema.ts`に`excludeTerminalStatuses`パラメータを追加:
```typescript
export const projectFilterSchema = z.object({
  search: z.string().min(2, PROJECT_VALIDATION_MESSAGES.SEARCH_TOO_SHORT).optional(),
  status: statusFilterSchema.optional(),
  tradingPartnerId: z
    .string()
    .regex(UUID_REGEX, PROJECT_VALIDATION_MESSAGES.TRADING_PARTNER_ID_INVALID_UUID)
    .optional(),
  // 新規追加: 終端ステータス（完了・中止・失注）を除外するフラグ
  // Requirements: 2.7, 2.8
  excludeTerminalStatuses: z
    .enum(['true', 'false'])
    .transform((val) => val === 'true')
    .optional(),
});
```

`backend/src/services/project.service.ts`の`getProjects`メソッドにフィルタ条件を追加:
```typescript
// 終端ステータスの定義
const TERMINAL_STATUSES: ProjectStatus[] = ['COMPLETED', 'CANCELLED', 'LOST'];

// ステータスフィルター
if (filter.status && filter.status.length > 0) {
  where.status = { in: filter.status };
} else if (filter.excludeTerminalStatuses) {
  // ステータスフィルタが未指定かつexcludeTerminalStatuses=trueの場合、終端ステータスを除外
  // Requirements: 2.7
  where.status = { notIn: TERMINAL_STATUSES };
}
```

**フロントエンドの変更**:

`frontend/src/pages/ProjectListPage.tsx`のデフォルト状態と`fetchProjects`を更新:
```typescript
// ProjectFilter型にexcludeTerminalStatuses追加（createdFrom/createdToは削除済み）
interface ProjectFilter {
  search?: string;
  status?: ProjectStatus[];
  excludeTerminalStatuses?: boolean;
}

// fetchProjects内でステータスフィルタ未指定時にexcludeTerminalStatuses=trueを付与
const fetchProjects = useCallback(async (state: PageState) => {
  // ...
  const options: GetProjectsOptions = {
    page: state.page,
    limit: state.limit,
    sort: state.sortField,
    order: state.sortOrder,
    filter: {
      ...state.filter,
      // ステータスフィルタが未指定の場合、終端ステータスを除外
      // Requirements: 2.7, 2.8
      excludeTerminalStatuses:
        !state.filter.status || state.filter.status.length === 0
          ? true
          : undefined,
    },
  };
  // ...
}, []);
```

`frontend/src/api/projects.ts`にクエリパラメータを追加:
```typescript
if (filter?.excludeTerminalStatuses) {
  params.append('excludeTerminalStatuses', 'true');
}
```

**設計根拠**:
- バックエンド側に`excludeTerminalStatuses`パラメータを設けることで、フロントエンドがステータスフィルタの有無に応じてパラメータを制御できる
- ステータスフィルタで`COMPLETED`等が明示的に指定された場合は`excludeTerminalStatuses`を送信しないため、選択されたステータスのプロジェクトが正しく表示される
- 既存のステータスフィルタロジック（`status`パラメータ）との干渉を避け、`status`が指定されている場合は`excludeTerminalStatuses`を無視する設計

---

### 差分11: デフォルト表示件数を100件に変更（3.1）

**ステータス**: ~~:x: **未実装・要対応**~~ ✅ **実装済み**。**再実測では実装済みである**——`grep -c 'const DEFAULT_LIMIT = 100;' frontend/src/pages/ProjectListPage.tsx` の出力が `1` であり、`grep -c '.default(100)' backend/src/schemas/project.schema.ts` の出力も `1` である。本 tasks.md の側では Task 39.1〜45.1 が担った。起票時の状態記録は取り消し線の内側に残し、現況は差分6・差分7 と同じ `✅ **実装済み**` の形で並べる。タスク 70.1。コミット `86b89517`。2026-09-30 にリポジトリルートで実測。`site-survey` の design.md「実測値の書き方（タスク 115.212）」の (a) に従う併記である

**変更内容**:
- バックエンドのページネーションデフォルト値を20件から100件に変更
- フロントエンドの`DEFAULT_LIMIT`を20件から100件に変更

**影響ファイル**:
1. `backend/src/schemas/project.schema.ts`（デフォルト値変更）
2. `frontend/src/pages/ProjectListPage.tsx`（`DEFAULT_LIMIT`変更）

**バックエンドの変更**:

`backend/src/schemas/project.schema.ts`:
```typescript
// 変更前
export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1, PROJECT_VALIDATION_MESSAGES.PAGE_MIN).default(1),
  limit: z.coerce
    .number()
    .int()
    .min(1, PROJECT_VALIDATION_MESSAGES.LIMIT_MIN)
    .max(100, PROJECT_VALIDATION_MESSAGES.LIMIT_MAX)
    .default(20),
});

// 変更後
export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1, PROJECT_VALIDATION_MESSAGES.PAGE_MIN).default(1),
  limit: z.coerce
    .number()
    .int()
    .min(1, PROJECT_VALIDATION_MESSAGES.LIMIT_MIN)
    .max(100, PROJECT_VALIDATION_MESSAGES.LIMIT_MAX)
    .default(100),  // Requirements: 3.1 - デフォルト表示件数を100件に変更
});
```

**フロントエンドの変更**:

`frontend/src/pages/ProjectListPage.tsx`:
```typescript
// 変更前
const DEFAULT_LIMIT = 20;

// 変更後
const DEFAULT_LIMIT = 100;  // Requirements: 3.1 - デフォルト表示件数を100件に変更
```

**設計根拠**:
- バックエンドの`max(100)`は維持し、上限は変更しない（既存の制約を保持）
- フロントエンドとバックエンドの両方でデフォルト値を同期させ、クエリパラメータ省略時も一貫した動作を保証する

---

### 差分12: フィルタクリア時のデフォルト状態復帰と終端ステータスフィルタの動作（5.5, 5.7, 5.8）

**ステータス**: ~~:x: **未実装・要対応**~~ ✅ **実装済み**。**再実測では実装済みである**——`grep -c 'handleClearFilters' frontend/src/components/projects/ProjectSearchFilter.tsx` の出力が `2` であり、同ファイルは `status: []` へのリセットを持つ（`grep -c 'status: \[\]' frontend/src/components/projects/ProjectSearchFilter.tsx` の出力が `1`）。本 tasks.md の側では Task 39.1〜45.1 が担った。起票時の状態記録は取り消し線の内側に残し、現況は差分6・差分7 と同じ `✅ **実装済み**` の形で並べる。タスク 70.1。コミット `86b89517`。2026-09-30 にリポジトリルートで実測。`site-survey` の design.md「実測値の書き方（タスク 115.212）」の (a) に従う併記である

**変更内容**:
- フィルタクリア時にデフォルト表示状態（終端ステータス除外）に復帰する
- ステータスフィルタに全ステータス（終端ステータス含む）を選択肢として提供する
- ステータスフィルタで終端ステータスを選択した場合は当該プロジェクトを表示する

**影響ファイル**:
1. `frontend/src/components/projects/ProjectSearchFilter.tsx`（フィルタクリアの動作確認）
2. `frontend/src/pages/ProjectListPage.tsx`（ステータスフィルタの動作）

**フロントエンドの変更**:

`ProjectSearchFilter.tsx`の`handleClearFilters`は現在、`status: []`（空配列）にクリアしている。この動作は差分10の設計と整合しており、ステータスフィルタが空の場合に`excludeTerminalStatuses=true`が自動付与されるため、変更不要。

**ステータスフィルタの選択肢**:

`ProjectSearchFilter.tsx`のステータスフィルタ選択肢には全12ステータスが既に含まれていることを確認する（5.8）。終端ステータス（完了・中止・失注）が選択肢から除外されている場合は追加が必要。

**動作フロー**:

```mermaid
flowchart TD
    A[プロジェクト一覧画面表示] --> B{ステータスフィルタ指定あり?}
    B -- いいえ --> C[excludeTerminalStatuses=true を送信]
    C --> D[終端ステータスのプロジェクトを除外して表示]
    B -- はい --> E{選択されたステータスに終端ステータスが含まれる?}
    E -- はい --> F[選択されたステータスのプロジェクトを表示]
    E -- いいえ --> G[選択されたステータスのプロジェクトのみ表示]
    H[フィルタクリアボタンクリック] --> I[status を空配列にリセット]
    I --> C
```

**設計根拠**:
- フィルタクリア時は`status: []`に戻すだけで、差分10の`excludeTerminalStatuses`制御が自動的にデフォルト除外動作を実現する
- ステータスフィルタで終端ステータスが選択された場合は`excludeTerminalStatuses`を送信しないため、選択されたステータスのプロジェクトが正しく表示される
- 既存の`ProjectSearchFilter`のフィルタクリアロジックとの整合性を維持

---

### 差分13: ステータス別件数表示を全プロジェクト対象に変更（23.1-23.6）

**ステータス**: ~~:x: **未実装・要対応**~~ ✅ **実装済み**。**再実測では実装済みである**——`grep -c 'async getStatusCounts' backend/src/services/project.service.ts` の出力が `1` であり、`backend/src/routes/projects.routes.ts` が `'/status-counts'` を登録し（`grep -c "'/status-counts'" backend/src/routes/projects.routes.ts` の出力が `1`）、`frontend/src/api/projects.ts` が `/api/projects/status-counts` を呼ぶ（`grep -c 'status-counts' frontend/src/api/projects.ts` の出力が `1`）。本 tasks.md の側では Task 39.1〜45.1 が担った。起票時の状態記録は取り消し線の内側に残し、現況は差分6・差分7 と同じ `✅ **実装済み**` の形で並べる。タスク 70.1。コミット `86b89517`。2026-09-30 にリポジトリルートで実測。`site-survey` の design.md「実測値の書き方（タスク 115.212）」の (a) に従う併記である

**変更内容**:
- 現在、`StatsSummary`コンポーネントは画面に表示されている`projects`配列からステータス別件数を集計している
- 要件23に基づき、検索条件・フィルタ条件に関わらず、閲覧範囲（user-authentication 要件39）内の全プロジェクト（論理削除を除く）のステータス別件数を集計する
- 2026-10-26 の要件23.2・23.3 の改訂（利用者の判断）: カウント対象を閲覧範囲内へ改めた。閲覧範囲の適用は user-authentication のタスク 52.3 が `getStatusCounts` の絞り込み条件の引数として実装済みであり、本節の下のコードの抜粋（23.2・23.3 の註を含む）は起票時の形のまま残す
- 新しいAPIエンドポイント`GET /api/projects/status-counts`を追加し、全ステータスの件数と合計件数を返却する

**影響ファイル**:
1. `backend/src/services/project.service.ts`（`getStatusCounts`メソッド追加）
2. `backend/src/routes/projects.routes.ts`（新規エンドポイント追加）
3. `frontend/src/api/projects.ts`（API関数追加）
4. `frontend/src/pages/ProjectListPage.tsx`（`StatsSummary`コンポーネント変更）

**新規APIエンドポイント**:

| Method | Endpoint | Request | Response | Errors |
|--------|----------|---------|----------|--------|
| GET | /api/projects/status-counts | - | StatusCountsResponse | 401, 403 |

**レスポンス型定義**:
```typescript
/**
 * ステータス別件数レスポンス
 * Requirements: 23.1-23.6
 */
interface StatusCountsResponse {
  /** ステータス別件数（全12ステータス） */
  counts: Record<ProjectStatus, number>;
  /** 全ステータス合計件数 */
  total: number;
}
```

**バックエンドの変更**:

`backend/src/services/project.service.ts`に`getStatusCounts`メソッドを追加:
```typescript
/**
 * ステータス別プロジェクト件数を取得
 *
 * 全プロジェクト（論理削除を除く）のステータス別件数を集計する。
 * 検索条件・フィルタ条件は適用しない。
 *
 * Requirements:
 * - 23.2: カウント対象はDBに登録されている全プロジェクト（論理削除を除く）
 * - 23.3: 検索条件やフィルタ条件を適用せず、常に全プロジェクトの件数を表示
 * - 23.4: 全12ステータスごとの件数を表示
 * - 23.5: 0件のステータスも「0」と表示
 * - 23.6: 全ステータスの合計件数も併せて表示
 *
 * @returns ステータス別件数と合計件数
 */
async getStatusCounts(): Promise<StatusCountsResponse> {
  // Prisma groupByでステータス別にカウント
  const groupedCounts = await this.prisma.project.groupBy({
    by: ['status'],
    _count: {
      _all: true,
    },
    where: {
      deletedAt: null,
    },
  });

  // 全12ステータスの初期値を0で設定
  const counts: Record<ProjectStatus, number> = {
    PREPARING: 0,
    SURVEYING: 0,
    ESTIMATING: 0,
    APPROVING: 0,
    CONTRACTING: 0,
    CONSTRUCTING: 0,
    DELIVERING: 0,
    BILLING: 0,
    AWAITING: 0,
    COMPLETED: 0,
    CANCELLED: 0,
    LOST: 0,
  };

  // groupBy結果をマッピング
  let total = 0;
  for (const group of groupedCounts) {
    counts[group.status as ProjectStatus] = group._count._all;
    total += group._count._all;
  }

  return { counts, total };
}
```

`backend/src/routes/projects.routes.ts`にエンドポイントを追加:
```typescript
/**
 * GET /api/projects/status-counts
 * ステータス別プロジェクト件数を取得
 *
 * Requirements: 23.1-23.6
 *
 * 注意: このルートは/api/projects/:idより前に定義する必要がある
 * （Express のルートマッチング順序により、:idパラメータとの競合を回避）
 */
router.get(
  '/status-counts',
  authenticate,
  requirePermission('project:read'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await projectService.getStatusCounts();
      res.json(result);
    } catch (error) {
      next(error);
    }
  }
);
```

**フロントエンドの変更**:

`frontend/src/api/projects.ts`にAPI関数を追加:
```typescript
/**
 * ステータス別プロジェクト件数を取得
 *
 * Requirements: 23.1-23.6
 * 全プロジェクト（論理削除を除く）のステータス別件数と合計件数を取得する。
 *
 * @returns ステータス別件数と合計件数
 */
export async function getProjectStatusCounts(): Promise<StatusCountsResponse> {
  const response = await fetchWithAuth('/api/projects/status-counts');
  if (!response.ok) {
    throw new ApiError(response.status, 'ステータス別件数の取得に失敗しました');
  }
  return response.json();
}
```

`frontend/src/pages/ProjectListPage.tsx`の`StatsSummary`コンポーネントを変更:
```typescript
/**
 * 統計サマリーセクション（全プロジェクト対象）
 *
 * Requirements: 23.1-23.6
 * - 画面表示中のプロジェクトではなく、DB全体のステータス別件数を表示
 * - 検索・フィルタ条件に関わらず常に全件数を表示
 * - 全12ステータスの件数と合計件数を表示
 */
function StatsSummary({
  statusCounts,
  total,
  onStatusClick,
}: {
  statusCounts: Record<ProjectStatus, number> | null;
  total: number;
  onStatusClick: (status: ProjectStatus) => void;
}) {
  if (!statusCounts) {
    return null;
  }

  // 全ステータスを表示（件数順にソート）
  const allStatuses = (Object.entries(statusCounts) as [ProjectStatus, number][])
    .sort((a, b) => b[1] - a[1]);

  return (
    <div className="mb-6">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-sm font-medium text-gray-500 uppercase tracking-wider">
          ステータス別件数（全プロジェクト）
        </h2>
        <span className="text-sm text-gray-500">
          全 <span className="font-semibold text-gray-900">{total}</span> 件
        </span>
      </div>
      <div className="grid grid-cols-4 sm:grid-cols-6 lg:grid-cols-12 gap-2">
        {allStatuses.map(([status, count]) => (
          <StatusSummaryCard key={status} status={status} count={count} onClick={onStatusClick} />
        ))}
      </div>
    </div>
  );
}
```

**ProjectListPageメインコンポーネントの変更**:
```typescript
// ステータス別件数の状態を追加
const [statusCounts, setStatusCounts] = useState<Record<ProjectStatus, number> | null>(null);
const [statusCountsTotal, setStatusCountsTotal] = useState(0);

// ステータス別件数の取得（初回ロード時のみ + プロジェクト操作後にリフレッシュ）
const fetchStatusCounts = useCallback(async () => {
  try {
    const result = await getProjectStatusCounts();
    setStatusCounts(result.counts);
    setStatusCountsTotal(result.total);
  } catch {
    // ステータス件数取得失敗はサイレントに無視（一覧表示に影響しない）
  }
}, []);

// 初回マウント時にステータス別件数を取得
useEffect(() => {
  fetchStatusCounts();
}, [fetchStatusCounts]);

// StatsSummaryコンポーネントにstatusCountsを渡す
<StatsSummary
  statusCounts={statusCounts}
  total={statusCountsTotal}
  onStatusClick={handleStatusClick}
/>
```

**設計根拠**:
- ステータス別件数は検索・フィルタ条件に依存しないため、独立したAPIエンドポイントで取得する（23.3）
- `Prisma.groupBy`を使用することで、1回のクエリで全ステータスの件数を効率的に取得する
- 初回ロード時のみ取得し、プロジェクト一覧のフィルタ変更時には再取得しない（検索・フィルタに無関係のため）
- 0件のステータスも表示する（23.5）ため、全12ステータスの初期値を0で設定し、`groupBy`結果で上書きする
- 合計件数は`groupBy`結果の合算で計算する（23.6）
- APIルートは`/api/projects/:id`より前に定義し、Expressのルートマッチング順序による競合を回避する
- ステータス件数取得失敗時はサイレントに無視し、一覧表示機能への影響を防止する（グレースフルデグラデーション）

**フロー図**:

```mermaid
sequenceDiagram
    participant U as User
    participant FE as ProjectListPage
    participant API as Backend API
    participant PS as ProjectService
    participant DB as PostgreSQL

    Note over FE: 画面初期表示時

    par 一覧取得
        FE->>API: GET /api/projects?excludeTerminalStatuses=true&limit=100
        API->>PS: getProjects(filter, pagination, sort)
        PS->>DB: SELECT projects WHERE deletedAt IS NULL AND status NOT IN (COMPLETED, CANCELLED, LOST)
        DB-->>PS: Projects
        PS-->>API: PaginatedProjects
        API-->>FE: 200 OK (一覧データ)
    and ステータス件数取得
        FE->>API: GET /api/projects/status-counts
        API->>PS: getStatusCounts()
        PS->>DB: SELECT status, COUNT(*) FROM projects WHERE deletedAt IS NULL GROUP BY status
        DB-->>PS: StatusCounts
        PS-->>API: StatusCountsResponse
        API-->>FE: 200 OK (ステータス別件数)
    end

    FE->>FE: 一覧表示 + ステータス別件数表示（全12ステータス + 合計）

    Note over U: ステータスフィルタで「完了」を選択

    U->>FE: ステータスフィルタ変更（COMPLETED）
    FE->>API: GET /api/projects?status=COMPLETED&limit=100
    Note right of FE: excludeTerminalStatusesは送信しない
    API->>PS: getProjects(filter={status: [COMPLETED]}, ...)
    PS->>DB: SELECT projects WHERE deletedAt IS NULL AND status IN (COMPLETED)
    DB-->>PS: Projects
    PS-->>API: PaginatedProjects
    API-->>FE: 200 OK
    FE->>FE: 完了ステータスのプロジェクトを表示、ステータス件数は変更なし
```

---

## Backend / Services

### ProjectService

| Field | Detail |
|-------|--------|
| Intent | プロジェクトのCRUD操作とビジネスロジック + **プロジェクト名一意性チェック + かな検索両対応 + デフォルト終端ステータス除外 + ステータス別件数集計** |
| Requirements | 1.1-1.16, 2.1-2.8, 3.1-3.5, 4.1a-4.5, 5.1-5.8, 6.1-6.5, 7.1-7.6, 8.1-8.8, 9.1-9.7, 11.1-11.6, 13.1-13.11, 16.3, 22.5, 23.1-23.6 |
| Owner / Reviewers | Backend Team |

**Responsibilities & Constraints**
- プロジェクトの作成・取得・更新・削除のビジネスロジック
- **プロジェクト名の一意性チェック（作成時・更新時）**（1.15, 1.16, 8.7, 8.8）
- **検索時のひらがな・カタカナ両対応**（16.3, 22.5）- 取引先名/フリガナ検索でかな変換を適用
- **デフォルト表示時に終端ステータス（完了・中止・失注）を除外**（2.7, 2.8）
- **ステータス別件数集計（全プロジェクト対象、Prisma groupBy）**（23.1-23.6）
- 論理削除の実装（`deletedAt`フィールドによる管理）
- ページネーション、検索（**営業担当者・工事担当者含む、かな両対応**）、フィルタリング、ソートのサポート
- 楽観的排他制御（`updatedAt`フィールドによる競合検出）
- 関連データ（現場調査、見積書）の件数取得（機能フラグで制御）

**Dependencies**
- Inbound: ProjectRoutes — API呼び出し (P0)
- Outbound: Prisma — データアクセス (P0)
- Outbound: AuditLogService — 監査ログ記録 (P1)
- Outbound: ProjectStatusService — ステータス遷移 (P1)
- Outbound: kana-converter — ひらがな・カタカナ変換 (P1)

**Contracts**: Service [x] / API [ ] / Event [ ] / Batch [ ] / State [ ]

##### Service Interface

**エラーハンドリング**: 既存コードベースのパターンに準拠し、例外ベースのエラーハンドリングを採用します。エラーはカスタム例外クラスをスローし、ルートレイヤーでキャッチして適切なHTTPレスポンスに変換します。

```typescript
// カスタム例外クラス
class ProjectNotFoundError extends Error {
  constructor(projectId: string) {
    super(`Project not found: ${projectId}`);
    this.name = 'ProjectNotFoundError';
  }
}

class ProjectValidationError extends Error {
  constructor(public details: Record<string, string>) {
    super('Validation failed');
    this.name = 'ProjectValidationError';
  }
}

class ProjectConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProjectConflictError';
  }
}

// 新規追加（1.15, 8.7）
class DuplicateProjectNameError extends Error {
  constructor(public projectName: string) {
    super(`このプロジェクト名は既に使用されています: ${projectName}`);
    this.name = 'DuplicateProjectNameError';
  }
}

interface IProjectService {
  /**
   * プロジェクト作成
   * @throws ProjectValidationError バリデーションエラー
   * @throws DuplicateProjectNameError プロジェクト名重複（1.15）
   */
  createProject(
    input: CreateProjectInput,
    actorId: string
  ): Promise<ProjectInfo>;

  /**
   * プロジェクト一覧取得
   * 検索対象: プロジェクト名、顧客名、営業担当者、工事担当者（4.1a, 4.1b）
   */
  getProjects(
    filter: ProjectFilter,
    pagination: PaginationInput,
    sort: SortInput
  ): Promise<PaginatedProjects>;

  /**
   * プロジェクト詳細取得
   * @throws ProjectNotFoundError プロジェクトが存在しない
   */
  getProject(id: string): Promise<ProjectDetail>;

  /**
   * プロジェクト更新
   * @throws ProjectNotFoundError プロジェクトが存在しない
   * @throws ProjectValidationError バリデーションエラー
   * @throws ProjectConflictError 楽観的排他制御エラー
   * @throws DuplicateProjectNameError プロジェクト名重複（8.7）
   */
  updateProject(
    id: string,
    input: UpdateProjectInput,
    actorId: string,
    expectedUpdatedAt: Date
  ): Promise<ProjectInfo>;

  /**
   * プロジェクト削除（論理削除）
   * @throws ProjectNotFoundError プロジェクトが存在しない
   */
  deleteProject(
    id: string,
    actorId: string
  ): Promise<void>;

  /**
   * 関連データ件数取得
   * @throws ProjectNotFoundError プロジェクトが存在しない
   */
  getRelatedCounts(id: string): Promise<RelatedCounts>;

  /**
   * ステータス別プロジェクト件数取得
   * 全プロジェクト（論理削除を除く）のステータス別件数を集計する。
   * 検索条件やフィルタ条件は適用しない。
   * Requirements: 23.1-23.6
   */
  getStatusCounts(): Promise<StatusCountsResponse>;
}

interface CreateProjectInput {
  name: string;
  tradingPartnerId?: string | null;  // 取引先ID（外部キー）
  salesPersonId: string;
  constructionPersonId?: string;
  siteAddress?: string;
  description?: string;
}

interface UpdateProjectInput {
  name?: string;
  tradingPartnerId?: string | null;  // 取引先ID（外部キー）
  salesPersonId?: string;
  constructionPersonId?: string;
  siteAddress?: string;
  description?: string;
}

interface ProjectFilter {
  search?: string;           // プロジェクト名・取引先名・営業担当者・工事担当者の部分一致（4.1a, 4.1b）
  status?: ProjectStatus[];  // ステータスフィルタ
  tradingPartnerId?: string; // 取引先ID（外部キー）
  excludeTerminalStatuses?: boolean; // 終端ステータス（完了・中止・失注）を除外（2.7, 2.8）
}

interface PaginationInput {
  page: number;    // 1-indexed
  limit: number;   // デフォルト100（3.1）
}

/**
 * ステータス別件数レスポンス
 * Requirements: 23.1-23.6
 */
interface StatusCountsResponse {
  counts: Record<ProjectStatus, number>;
  total: number;
}

interface SortInput {
  field: 'name' | 'customerName' | 'salesPersonName' | 'constructionPersonName' | 'status' | 'updatedAt';
  order: 'asc' | 'desc';
}
```

- Preconditions: 有効なユーザーIDが提供されること
- Postconditions: 成功時はプロジェクトデータを返却、失敗時は例外をスロー
- Invariants: 論理削除されたプロジェクトは一覧に表示されない。プロジェクト名は一意（deletedAt=nullの範囲内）。ステータスフィルタ未指定時は終端ステータスをデフォルト除外。ステータス別件数は常に全プロジェクト対象

**Implementation Notes**
- Integration: 既存のPrisma Clientパターンを踏襲、N+1問題回避のためincludeを使用
- Validation: Zodスキーマによるバリデーション、`validate.middleware.ts`と連携
- **プロジェクト名一意性**: deletedAt=nullのプロジェクトに対して重複チェックを実行
- **終端ステータス除外**: `excludeTerminalStatuses`フラグが`true`の場合、`status NOT IN (COMPLETED, CANCELLED, LOST)`条件を追加（2.7, 2.8）
- **ステータス別件数**: `Prisma.groupBy`で全12ステータスの件数を1クエリで取得（23.1-23.6）
- Risks: 楽観的排他制御の競合エラー発生時のUX検討が必要

---

### ProjectStatusService

| Field | Detail |
|-------|--------|
| Intent | プロジェクトステータスの遷移ロジックと履歴管理を担当 |
| Requirements | 10.1-10.16 |
| Owner / Reviewers | Backend Team |

**Responsibilities & Constraints**
- ステータス遷移の妥当性検証（順方向・差し戻し・終端遷移の許可判定）
- 差し戻し遷移時の理由入力必須チェック
- ステータス変更履歴の記録（遷移種別と差し戻し理由を含む）
- ステータス遷移ルールの一元管理

**Dependencies**
- Inbound: ProjectService, ProjectRoutes — ステータス変更呼び出し (P0)
- Outbound: Prisma — データアクセス (P0)
- Outbound: AuditLogService — 監査ログ記録 (P1)

**Contracts**: Service [x] / API [ ] / Event [ ] / Batch [ ] / State [ ]

##### Service Interface

```typescript
/**
 * プロジェクトステータス
 */
type ProjectStatus =
  | 'PREPARING'    // 準備中
  | 'SURVEYING'    // 調査中
  | 'ESTIMATING'   // 見積中
  | 'APPROVING'    // 決裁待ち
  | 'CONTRACTING'  // 契約中
  | 'CONSTRUCTING' // 工事中
  | 'DELIVERING'   // 引渡中
  | 'BILLING'      // 請求中
  | 'AWAITING'     // 入金待ち
  | 'COMPLETED'    // 完了
  | 'CANCELLED'    // 中止
  | 'LOST';        // 失注

/**
 * ステータス遷移種別
 */
type TransitionType =
  | 'initial'    // 初期遷移（プロジェクト作成時、fromStatusなし）
  | 'forward'    // 順方向遷移（ワークフロー進行）
  | 'backward'   // 差し戻し遷移（1つ前のステータスへ戻る）
  | 'terminate'; // 終端遷移（完了・中止・失注）

// ステータス遷移用カスタム例外クラス
class InvalidStatusTransitionError extends Error {
  constructor(
    public fromStatus: ProjectStatus,
    public toStatus: ProjectStatus,
    public allowed: AllowedTransition[]
  ) {
    super(`Invalid transition from ${fromStatus} to ${toStatus}`);
    this.name = 'InvalidStatusTransitionError';
  }
}

class ReasonRequiredError extends Error {
  constructor() {
    super('Reason is required for backward transition');
    this.name = 'ReasonRequiredError';
  }
}

interface IProjectStatusService {
  /**
   * ステータス遷移
   * @param projectId プロジェクトID
   * @param newStatus 新ステータス
   * @param actorId 実行者ID
   * @param reason 差し戻し理由（backward遷移時は必須）
   * @throws ProjectNotFoundError プロジェクトが存在しない
   * @throws InvalidStatusTransitionError 無効なステータス遷移
   * @throws ReasonRequiredError 差し戻し理由が未入力
   */
  transitionStatus(
    projectId: string,
    newStatus: ProjectStatus,
    actorId: string,
    reason?: string
  ): Promise<ProjectInfo>;

  /**
   * 許可された遷移先を取得
   * @returns 遷移可能なステータスと遷移種別のマップ
   */
  getAllowedTransitions(currentStatus: ProjectStatus): AllowedTransition[];

  /**
   * ステータス変更履歴取得
   * @throws ProjectNotFoundError プロジェクトが存在しない
   */
  getStatusHistory(projectId: string): Promise<ProjectStatusHistory[]>;

  /**
   * 遷移種別を判定
   */
  getTransitionType(fromStatus: ProjectStatus, toStatus: ProjectStatus): TransitionType | null;
}

interface AllowedTransition {
  status: ProjectStatus;
  type: TransitionType;
  requiresReason: boolean;
}

interface ProjectStatusHistory {
  id: string;
  projectId: string;
  fromStatus: ProjectStatus | null;  // 初期遷移時はnull
  toStatus: ProjectStatus;
  transitionType: TransitionType;    // 初期遷移時は'initial'
  reason: string | null;
  changedBy: string;
  changedAt: Date;
}
```

- Preconditions: プロジェクトが存在し、現在のステータスからの遷移が許可されていること。差し戻し遷移時は理由が必須
- Postconditions: ステータスが更新され、履歴が記録される（遷移種別と差し戻し理由を含む）。失敗時は例外をスロー
- Invariants: 終端ステータス（完了、中止、失注）からの遷移は禁止

**Implementation Notes**
- Integration: ステータス遷移マップをconstで定義し、型安全性を確保
- Validation: 遷移前に許可チェックを実施、差し戻し時は理由の存在チェック
- Risks: 遷移ルールの変更時は既存データとの整合性確認が必要

---

### ProjectRoutes

| Field | Detail |
|-------|--------|
| Intent | プロジェクト関連のRESTful APIエンドポイントを提供 + **detail-summary一括取得エンドポイント** |
| Requirements | 14.1-14.7, 29.1-29.6 |
| Owner / Reviewers | Backend Team |

**Responsibilities & Constraints**
- HTTPリクエストの受信とレスポンスの返却
- 認証・認可ミドルウェアの適用
- バリデーションミドルウェアの適用
- Swagger/OpenAPIドキュメントの生成

**Dependencies**
- Inbound: Express Router — HTTPリクエスト (P0)
- Outbound: ProjectService — ビジネスロジック (P0)
- Outbound: authenticate/authorize middleware — 認証・認可 (P0)
- Outbound: validate middleware — バリデーション (P0)

**Contracts**: Service [ ] / API [x] / Event [ ] / Batch [ ] / State [ ]

##### API Contract

| Method | Endpoint | Request | Response | Errors |
|--------|----------|---------|----------|--------|
| GET | /api/projects | ProjectListQuery | PaginatedProjects | 400, 401, 403 |
| GET | /api/projects/status-counts | - | StatusCountsResponse | 401, 403 |
| GET | /api/projects/:id | - | ProjectDetail | 400, 401, 403, 404 |
| **GET** | **/api/projects/:id/detail-summary** | **-** | **ProjectDetailSummary** | **400, 401, 403, 404** |
| POST | /api/projects | CreateProjectRequest | ProjectInfo | 400, 401, 403, **409** |
| PUT | /api/projects/:id | UpdateProjectRequest | ProjectInfo | 400, 401, 403, 404, **409** |
| DELETE | /api/projects/:id | - | - | 400, 401, 403, 404 |
| PATCH | /api/projects/:id/status | StatusChangeRequest | ProjectInfo | 400, 401, 403, 404, 422 |
| GET | /api/projects/:id/status-history | - | StatusHistory[] | 400, 401, 403, 404 |
| GET | /api/users/assignable | - | AssignableUser[] | 400, 401, 403 |

**Request/Response Schemas**:

```typescript
// GET /api/projects クエリパラメータ
interface ProjectListQuery {
  page?: number;        // デフォルト: 1
  limit?: number;       // デフォルト: 100, 最大: 100（3.1）
  search?: string;      // 最小2文字（プロジェクト名・顧客名・営業担当者・工事担当者）
  status?: string;      // カンマ区切り複数指定可
  excludeTerminalStatuses?: string; // "true" で終端ステータス除外（2.7, 2.8）
  sort?: string;        // name|customerName|salesPersonName|constructionPersonName|status|updatedAt
  order?: string;       // asc|desc
}

// GET /api/projects/status-counts レスポンス
interface StatusCountsResponse {
  counts: Record<ProjectStatus, number>; // 全12ステータスの件数
  total: number;                         // 合計件数
}

// GET /api/projects/:id/detail-summary レスポンス（29.1-29.6）
interface ProjectDetailSummary {
  project: ProjectDetail;                    // プロジェクト基本情報
  statusHistory: StatusHistoryResponse[];    // ステータス変更履歴
  sections: {
    siteSurveys: ProjectSurveySummary;       // { totalCount, latestSurveys[] } (24.1-24.2)
    quantityTables: ProjectQuantityTableSummary; // { totalCount, latestTables[] } (25.1-25.7)
    itemizedStatements: ProjectItemizedStatementSummary; // { totalCount, latestStatements[] } (26.1-26.11)
    estimateRequests: ProjectEstimateRequestSummary; // { totalCount, latestRequests[] } (27.1-27.8)
    estimates: EstimateSummary;               // { totalCount, latestEstimates[] } (28.1-28.13)
  };
}

// POST /api/projects リクエストボディ
interface CreateProjectRequest {
  name: string;                    // 1-255文字（一意）
  tradingPartnerId?: string | null; // UUID（任意、取引先外部キー）
  salesPersonId: string;           // UUID
  constructionPersonId?: string;   // UUID（任意）
  siteAddress?: string;            // 最大500文字
  description?: string;            // 最大5000文字
}

// PUT /api/projects/:id リクエストボディ
interface UpdateProjectRequest {
  name?: string;                   // 一意（自身を除く）
  tradingPartnerId?: string | null; // UUID（任意、取引先外部キー）
  salesPersonId?: string;
  constructionPersonId?: string;
  siteAddress?: string;
  description?: string;
  expectedUpdatedAt: string;       // 楽観的排他制御用
}

// PATCH /api/projects/:id/status リクエストボディ
interface StatusChangeRequest {
  status: ProjectStatus;
  reason?: string;                 // backward遷移時は必須
}

// レスポンス: プロジェクト情報
interface ProjectInfo {
  id: string;
  name: string;
  tradingPartnerId: string | null;      // 取引先ID（外部キー）
  tradingPartner: TradingPartnerSummary | null;  // 取引先情報
  salesPerson: UserSummary;
  constructionPerson?: UserSummary;
  siteAddress?: string;
  description?: string;
  status: ProjectStatus;
  statusLabel: string;
  createdAt: string;
  updatedAt: string;
}

// 取引先サマリー情報
interface TradingPartnerSummary {
  id: string;
  name: string;
  nameKana: string;
}

// レスポンス: ページネーション付き一覧
interface PaginatedProjects {
  data: ProjectInfo[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

// レスポンス: ステータス変更履歴
interface StatusHistoryResponse {
  id: string;
  fromStatus: ProjectStatus;
  fromStatusLabel: string;
  toStatus: ProjectStatus;
  toStatusLabel: string;
  transitionType: TransitionType;
  transitionTypeLabel: string;
  reason: string | null;
  changedBy: UserSummary;
  changedAt: string;
}

// レスポンス: 担当者候補
interface AssignableUser {
  id: string;
  displayName: string;
}

// エラーレスポンス: プロジェクト名重複（409）
interface DuplicateProjectNameErrorResponse {
  type: string;       // "https://architrack.example.com/problems/project-name-duplicate"
  title: string;      // "Duplicate Project Name"
  status: 409;
  detail: string;     // "このプロジェクト名は既に使用されています: {projectName}"
  code: string;       // "PROJECT_NAME_DUPLICATE"
  projectName: string;
}
```

**Implementation Notes**
- Integration: 既存の`roles.routes.ts`パターンを踏襲、Swagger JSDocコメント付き
- Validation: Zodスキーマを使用、`validate.middleware.ts`と連携
- **409エラー**: プロジェクト名重複時はDuplicateProjectNameErrorResponse形式で返却
- **status-countsルート配置**: `/api/projects/status-counts`は`/api/projects/:id`より前に定義（Expressルートマッチング順序）
- **detail-summaryエンドポイント（29.1-29.6）**: `GET /api/projects/:id/detail-summary`で全セクションデータを一括取得。`Promise.allSettled()`で5サービスを並列呼び出し、個別エラー時はデフォルト値にフォールバック。既存サービスメソッド（`findLatestByProjectId`）を再利用 **この「5サービス」は本節を書いた時点の記録であり書き換えない（タスク 115.234。`site-survey` の design.md「実測値の書き方（タスク 115.212）」の (a) に従う）。再実測は 9 である**——`backend/src/routes/projects.routes.ts` の `getProjectSections` が `Promise.allSettled` へ渡す呼び出しは 9 本ある（コミット `6b84be3`。2026-09-02 にリポジトリルートで実測）。`findLatestByProjectId` を再利用しているという記述は現況でも真である。 **再現コマンドは `awk '/^async function getProjectSections\(/,/^  \]\);/' backend/src/routes/projects.routes.ts | grep -cE '^ +[a-zA-Z]+Service\.'` であり、出力は `9` である**（コミット `5c276b30`。2026-09-04 にリポジトリルートで再実測。タスク 115.274 が規約 (a) の求める逐語のコマンドを添えた）。
- **Swaggerドキュメント更新**: limitデフォルト値を100に変更、excludeTerminalStatusesパラメータを追加、status-countsエンドポイントのドキュメントを追加、detail-summaryエンドポイントのドキュメントを追加
- Risks: レート制限の設定が必要（既存の`express-rate-limit`を使用）

---

## Frontend / Pages

### ProjectListPage

| Field | Detail |
|-------|--------|
| Intent | プロジェクト一覧の表示、検索、フィルタリング、ソート機能を提供 + **デフォルト終端ステータス除外 + ステータス別件数表示（全プロジェクト対象）** |
| Requirements | 2.1-2.8, 3.1-3.5, 4.1a-4.5, 5.1-5.8, 6.1-6.5, 15.1-15.5, 23.1-23.6 |
| Owner / Reviewers | Frontend Team |

**Responsibilities & Constraints**
- プロジェクト一覧のテーブル/カード表示（レスポンシブ対応）
- **ID列なし、営業担当者・工事担当者列あり**（2.2）
- ページネーション、検索、フィルタリング、ソートのUI提供
- URLパラメータによる状態管理
- ローディング・エラー・空状態の表示
- **デフォルト表示時に終端ステータス（完了・中止・失注）を除外**（2.7, 2.8）
- **デフォルト表示件数100件**（3.1）
- **ステータス別件数を全プロジェクト対象で表示**（23.1-23.6）

**Dependencies**
- Inbound: Router — ページ遷移 (P0)
- Outbound: ProjectService API — データ取得 (P0)
- Outbound: ProjectService API — ステータス別件数取得（`/api/projects/status-counts`）(P0)
- Outbound: ToastNotification — エラー通知 (P1)

**Contracts**: Service [ ] / API [ ] / Event [ ] / Batch [ ] / State [x]

##### State Management

```typescript
interface ProjectListState {
  projects: ProjectInfo[];
  pagination: PaginationInfo;
  isLoading: boolean;
  error: string | null;
  filters: {
    search: string;
    status: ProjectStatus[];
  };
  sort: {
    field: SortField;  // 'name' | 'customerName' | 'salesPersonName' | 'constructionPersonName' | 'status' | 'updatedAt'
    order: 'asc' | 'desc';
  };
  // 以下、差分13で追加
  statusCounts: Record<ProjectStatus, number> | null;  // 全プロジェクト対象のステータス別件数（23.1-23.6）
  statusCountsTotal: number;                            // 全ステータス合計件数（23.6）
}
```

- State model: React useState + useSearchParams（URLパラメータ同期）
- Persistence: URLパラメータによる状態永続化
- Concurrency: デバウンスによる連続リクエスト抑制
- **ステータス別件数**: 初回マウント時に独立APIで取得、フィルタ変更時は再取得しない（23.3）

**Implementation Notes**
- Integration: 768px未満でカード表示に切り替え（`useMediaQuery`フック使用）
- Validation: 検索キーワード2文字以上のバリデーション
- Risks: 大量データ時のパフォーマンス（仮想スクロールの検討が必要な場合あり）
- Breadcrumb: 既存の`Breadcrumb`コンポーネント（`frontend/src/components/common/Breadcrumb.tsx`）を再利用し、「ダッシュボード > プロジェクト一覧」のパンくずを表示（21.14）
- **デフォルト終端ステータス除外（差分10）**: ステータスフィルタが空の場合、`excludeTerminalStatuses=true`を自動付与してAPI呼び出し
- **デフォルト表示件数100件（差分11）**: `DEFAULT_LIMIT`を100に変更
- **ステータス別件数（差分13）**: 初回マウント時に`getProjectStatusCounts()`を呼び出し、`StatsSummary`に全プロジェクト対象の件数を渡す。フィルタ変更時は再取得しない

---

### ProjectDetailPage

| Field | Detail |
|-------|--------|
| Intent | プロジェクト詳細情報の表示、編集、削除、ステータス変更機能を提供 + **5セクション統合表示（一括取得API経由）** |
| Requirements | 7.1-7.6, 8.1-8.8, 9.1-9.7, 10.1-10.16, 11.1-11.6, 24.1-24.2, 25.1-25.7, 26.1-26.11, 27.1-27.8, 28.1-28.13, 29.1-29.6 |
| Owner / Reviewers | Frontend Team |

**Responsibilities & Constraints**
- プロジェクト詳細情報の表示（読み取り専用）
- 編集ページへの遷移（編集ボタン押下で`/projects/:id/edit`へ遷移）
- 削除確認ダイアログ
- ステータス遷移UI（順方向・差し戻しの視覚的区別）
- **プロジェクト詳細一括取得APIで全セクションデータを1リクエストで取得**（29.1-29.6）
- **5つのセクションカードコンポーネントの統合表示**:
  - 現場調査セクション（SiteSurveySectionCard）: 直近2件・総数・一覧リンク（24.1-24.2）
  - 数量表セクション（QuantityTableSectionCard）: 直近カード・総数・新規作成・一覧リンク（25.1-25.7）
  - 内訳書セクション（ItemizedStatementSectionCard）: 降順一覧・数量表依存メッセージ・新規作成（26.1-26.11）
  - 見積依頼セクション（EstimateRequestSectionCard）: 一覧・新規作成・空状態表示（27.1-27.8）
  - 見積書セクション（EstimateSectionCard）: 直近カード・総数・スケルトンローダー（28.1-28.13）

**Dependencies**
- Inbound: Router — ページ遷移 (P0)
- Outbound: ProjectService API (`/api/projects/:id/detail-summary`) — **一括データ取得** (P0)
- Outbound: ProjectService API (`DELETE /api/projects/:id`) — 削除 (P0)
- Outbound: ProjectStatusService API — ステータス遷移 (P1)
- Outbound: SiteSurveySectionCard — 現場調査セクション表示 (P1)
- Outbound: QuantityTableSectionCard — 数量表セクション表示 (P1)
- Outbound: ItemizedStatementSectionCard — 内訳書セクション表示 (P1)
- Outbound: EstimateRequestSectionCard — 見積依頼セクション表示 (P1)
- Outbound: EstimateSectionCard — 見積書セクション表示 (P1)
- Outbound: ToastNotification — 通知 (P1)

**Contracts**: Service [ ] / API [ ] / Event [ ] / Batch [ ] / State [x]

##### State Management

```typescript
interface ProjectDetailState {
  project: ProjectDetail | null;
  statusHistory: ProjectStatusHistory[];
  isLoading: boolean;
  isDeleting: boolean;
  error: string | null;
  // 以下、差分設計（2026-02-13）で追加: セクションサマリー状態
  surveySummary: ProjectSurveySummary | null;            // 24.1-24.2
  quantityTableSummary: ProjectQuantityTableSummary | null; // 25.1-25.7
  itemizedStatementSummary: ProjectItemizedStatementSummary | null; // 26.1-26.11
  estimateRequestSummary: ProjectEstimateRequestSummary | null; // 27.1-27.8
  estimateSummary: EstimateSummary | null;                // 28.1-28.13
}
```

**Implementation Notes**
- Integration: 削除時の関連データ確認（警告ダイアログ表示）
- **API効率化（29.1-29.6）**: `getProjectDetailSummary(id)` 1リクエストで全データ取得。従来の7リクエスト（2並列+5逐次）を置換
- **セクション配置順序**: 現場調査 → 数量表 → 内訳書 → 見積依頼 → 見積書（業務フロー順）
- **個別セクションエラー時**: デフォルト値（totalCount: 0, latest*: []）でフォールバック、他セクションは正常表示（29.4）
- Risks: 楽観的排他制御失敗時のUX（ユーザーへの明確な説明が必要）
- Breadcrumb: 「ダッシュボード > プロジェクト一覧 > [プロジェクト名]」のパンくずを表示（21.15）
- 設計方針: 取引先管理機能と同様に、詳細ページは読み取り専用とし、編集は独立した`ProjectEditPage`（`/projects/:id/edit`）で行う

---

### ProjectEditPage

| Field | Detail |
|-------|--------|
| Intent | プロジェクト情報の編集機能を提供 |
| Requirements | 8.1-8.8, 21.12, 21.17, 21.21 |
| Owner / Reviewers | Frontend Team |

**Responsibilities & Constraints**
- 既存プロジェクトデータの編集フォーム表示
- クライアントサイドバリデーション
- 楽観的排他制御による競合検出
- **プロジェクト名重複エラーの表示**（8.7）
- 保存成功時の詳細ページへの遷移

**Dependencies**
- Inbound: Router — ページ遷移 (P0)
- Outbound: ProjectService API — データ取得・更新 (P0)
- Outbound: ProjectForm — フォームUI (P0)
- Outbound: ToastNotification — 通知 (P1)

**Contracts**: Service [ ] / API [ ] / Event [ ] / Batch [ ] / State [x]

##### State Management

```typescript
interface ProjectEditState {
  project: ProjectDetail | null;
  isLoading: boolean;
  isSubmitting: boolean;
  error: string | null;
  conflictError: ConflictError | null;
  duplicateNameError: string | null;  // プロジェクト名重複エラー
}
```

**Implementation Notes**
- Integration: 編集時の競合検出と再読み込み誘導
- Validation: ProjectFormコンポーネントでクライアントサイドバリデーション実行
- **409エラー処理**: プロジェクト名重複時は「このプロジェクト名は既に使用されています」を表示
- Risks: 楽観的排他制御失敗時のUX（ユーザーへの明確な説明が必要）
- Breadcrumb: 「ダッシュボード > プロジェクト一覧 > [プロジェクト名] > 編集」のパンくずを表示（21.17）
- 設計方針: 取引先管理機能の`TradingPartnerEditPage`と同一パターン

---

## Frontend / Components

### ProjectListTable（差分設計）

| Field | Detail |
|-------|--------|
| Intent | プロジェクト一覧テーブルを表示（**ID列削除、営業担当者・工事担当者列追加**） |
| Requirements | 2.2, 6.1-6.5 |
| Owner / Reviewers | Frontend Team |

**変更内容**:
- 列構成の変更（ID列削除、営業担当者・工事担当者列追加）
- SortField型の更新
- テーブルセルのレンダリング変更

**変更後の列定義**:
```typescript
const COLUMNS: Array<{
  key: SortField;
  label: string;
  sortable: boolean;
}> = [
  { key: 'name', label: 'プロジェクト名', sortable: true },
  { key: 'customerName', label: '顧客名', sortable: true },
  { key: 'salesPersonName', label: '営業担当者', sortable: true },
  { key: 'constructionPersonName', label: '工事担当者', sortable: true },
  { key: 'status', label: 'ステータス', sortable: true },
  { key: 'updatedAt', label: '更新日', sortable: true },
];
```

**担当者列のレンダリング**:
```typescript
// 営業担当者列
<td>{project.salesPerson.displayName}</td>

// 工事担当者列（nullableなのでオプショナルチェイン）
<td>{project.constructionPerson?.displayName ?? '-'}</td>
```

---

### ProjectForm

| Field | Detail |
|-------|--------|
| Intent | プロジェクト作成・編集フォームを提供 + **顧客選択時の現場住所自動入力** |
| Requirements | 1.1-1.19, 8.1-8.12, 13.1-13.11, 16.1-16.13, 17.1-17.12 |
| Owner / Reviewers | Frontend Team |

**Responsibilities & Constraints**
- フォームフィールドのレンダリング
- クライアントサイドバリデーション
- 担当者デフォルト値の設定
- 送信処理とエラーハンドリング
- **プロジェクト名重複エラーの表示**（1.15, 8.7）
- **顧客選択時に現場住所フィールドが空欄であれば取引先の住所を自動入力し、既に値がある場合は上書きしない**（1.6, 1.7）

**Dependencies**
- Inbound: ProjectListPage, ProjectDetailPage — フォーム表示 (P0)
- Outbound: TradingPartnerSelect — 取引先選択（onSelectコールバックで取引先情報を受信） (P1)
- Outbound: UserSelect — 担当者選択 (P1)
- Outbound: useAuth — ログインユーザー取得 (P0)

**Contracts**: Service [x] / API [ ] / Event [ ] / Batch [ ] / State [ ]

##### Service Interface

```typescript
interface ProjectFormProps {
  mode: 'create' | 'edit';
  initialData?: Partial<ProjectFormData>;
  onSubmit: (data: ProjectFormData) => Promise<void>;
  onCancel: () => void;
  isSubmitting: boolean;
  submitError?: string | null;  // サーバーエラー（409等）
}

interface ProjectFormData {
  name: string;
  tradingPartnerId?: string | null;  // 取引先ID（外部キー）
  salesPersonId: string;
  constructionPersonId?: string;
  siteAddress?: string;
  description?: string;
}
```

**Implementation Notes**
- Integration: 既存のフォームパターン（React Hook Form等）の検討
- Validation: Zodスキーマでクライアント・サーバー共通バリデーション
- **409エラー処理**: プロジェクト名重複時はnameフィールドにエラーメッセージを表示
- TradingPartner連携: TradingPartnerSelectで取引先選択機能を提供（外部キー連携実装済み）
- **住所自動入力（差分9）**: TradingPartnerSelectの`onSelect`コールバックで取引先オブジェクトを受け取り、`siteAddress`が空欄の場合のみ`partner.address`を自動設定する。`handleTradingPartnerSelect`コールバックで判定ロジックを実装

---

### TradingPartnerSelect（取引先選択コンポーネント）

| Field | Detail |
|-------|--------|
| Intent | 取引先の選択UIを提供（ドロップダウン + オートコンプリート、**ひらがな・カタカナ両対応、ラベル「顧客名」、onSelectコールバック追加**） |
| Requirements | 1.6, 1.7, 16.1-16.13, 22.1-22.11 |
| Owner / Reviewers | Frontend Team |

**Responsibilities & Constraints**
- **UIラベル「顧客名」**（「取引先」から変更）✅ 実装済み
- 取引先管理機能（`trading-partner-management`）との外部キー連携 ✅ 実装済み
- 取引先種別に「顧客」を含む取引先一覧を候補として表示 ✅ 実装済み
- 取引先名またはフリガナで部分一致検索（オートコンプリート） ✅ 実装済み
- **ひらがな入力でもカタカナフリガナを検索（16.3, 22.5）** ~~:x: **クライアントサイドフィルタリング未対応（差分8で対応）**~~ ✅ 実装済み。**再実測では実装済みである**——`grep -c "from '../../utils/kana-converter'" frontend/src/components/projects/TradingPartnerSelect.tsx` の出力が `1` であり、同ファイルの `matchesSearchQuery` が `toKatakana` / `toHiragana` を呼ぶ。起票時の状態記録は取り消し線の内側に残し、現況は同じ箇条の他の行と同じ `✅ 実装済み` の形で並べる。タスク 70.1。コミット `86b89517`。2026-09-30 にリポジトリルートで実測
- 入力文字列に部分一致する取引先を最大10件まで候補表示 ✅ 実装済み
- 任意選択（null許容） ✅ 実装済み
- キーボード操作（上下キー選択、Enter確定）とマウス操作の両方に対応 ✅ 実装済み
- **取引先選択時に`onSelect`コールバックで取引先オブジェクト全体を通知**（1.6, 1.7）~~:x: **未実装（差分9で対応）**~~ ✅ 実装済み。**再実測では実装済みである**——`grep -c 'onSelect?.(partner)' frontend/src/components/projects/TradingPartnerSelect.tsx` の出力が `1` であり、通知を受ける `frontend/src/components/projects/ProjectForm.tsx` は住所の自動入力を持つ（`grep -c 'setSiteAddress(partner.address)' frontend/src/components/projects/ProjectForm.tsx` の出力が `1`）。起票時の状態記録は取り消し線の内側に残し、現況は同じ箇条の他の行と同じ `✅ 実装済み` の形で並べる。タスク 70.1。コミット `86b89517`。2026-09-30 にリポジトリルートで実測

**Dependencies**
- Inbound: ProjectForm — 取引先選択 (P0)
- Outbound: TradingPartnerAPI — 取引先検索（オートコンプリート候補取得）(P1)
- Outbound: kana-converter — ひらがな・カタカナ変換（**差分8で追加**）(P1)

**Contracts**: Service [ ] / API [x] / Event [ ] / Batch [ ] / State [ ]

##### API Contract

| Method | Endpoint | Request | Response | Errors |
|--------|----------|---------|----------|--------|
| GET | /api/trading-partners | ?search=string&types=CUSTOMER | TradingPartner[] | 400, 401, 403 |

**Implementation Notes**
- Integration: 取引先管理機能と連携、取引先IDを外部キーとして保存
- Validation: 選択された取引先IDの存在確認（サーバーサイド）
- **ひらがな・カタカナ変換**: バックエンドで変換処理（既存実装済み）、**クライアントサイドフィルタリング（差分8で対応）**
- UX: 500ミリ秒以内のレスポンス、ローディングインジケータ表示、候補なし時のメッセージ表示
- **onSelectコールバック（差分9）**: `selectPartner`関数内で`onChange`に加えて`onSelect`も呼び出し、取引先オブジェクト全体（`TradingPartnerInfo | null`）を親コンポーネントに通知する。`onSelect`はオプショナルプロパティのため、既存の利用箇所（見積依頼機能の`EstimateRequestSectionCard`等）への影響はない

**アーキテクチャ決定（2025-12-12）**:
- `customerName`フリーテキストフィールドから`tradingPartnerId`外部キーへ移行完了
- 取引先未選択時は`null`を許容（任意フィールド）
- Prismaスキーマ: `tradingPartnerId String?`、`@relation(fields: [tradingPartnerId], references: [id])`

**2025-12-15 ギャップ対応（差分8）**:
- `frontend/src/utils/kana-converter.ts`を新規作成（バックエンドから移植）
- `matchesSearchQuery`関数にかな変換ロジックを追加
- 詳細は「差分8: TradingPartnerSelectのクライアントサイドフィルタリングでひらがな・カタカナ両対応」を参照

**2026-02-08 要件追加対応（差分9）**:
- `onSelect`コールバックプロパティを追加（オプショナル）
- `selectPartner`関数で`onSelect?.(partner)`を呼び出し
- 詳細は「差分9: 顧客選択時の現場住所自動入力」を参照

---

### UserSelect

| Field | Detail |
|-------|--------|
| Intent | 担当者選択ドロップダウンを提供 |
| Requirements | 17.1-17.12 |
| Owner / Reviewers | Frontend Team |

**Responsibilities & Constraints**
- admin以外の有効なユーザー一覧の表示
- ログインユーザーのデフォルト選択
- 500ms以内のレスポンス

**Dependencies**
- Inbound: ProjectForm — 担当者選択 (P0)
- Outbound: UserAPI — ユーザー一覧取得 (P1)

**Contracts**: Service [ ] / API [x] / Event [ ] / Batch [ ] / State [ ]

##### API Contract

| Method | Endpoint | Request | Response | Errors |
|--------|----------|---------|----------|--------|
| GET | /api/users/assignable | - | AssignableUser[] | 401, 403 |

**Implementation Notes**
- Integration: 既存のUserモデルを活用、adminユーザーを除外
- Validation: 選択されたユーザーIDの存在確認
- Risks: ユーザー数が多い場合のパフォーマンス

---

### SiteSurveySectionCard

| Field | Detail |
|-------|--------|
| Intent | プロジェクト詳細画面に現場調査セクションを表示（直近2件・総数・一覧リンク） |
| Requirements | 24.1, 24.2 |
| Owner / Reviewers | Frontend Team |

**Responsibilities & Constraints**
- 現場調査の総数と直近2件の参照リンクを表示（24.1）
- 「すべて表示」リンクで現場調査一覧画面に遷移（24.2）
- 調査名、調査日、サムネイル画像をカード形式で表示
- ローディング中はスケルトンローダーを表示

**Dependencies**
- Inbound: ProjectDetailPage — セクション表示 (P0)
- Outbound: react-router-dom — 画面遷移 (P0)

**Contracts**: Service [ ] / API [ ] / Event [ ] / Batch [ ] / State [ ]

**Implementation Notes**
- Integration: `ProjectDetailSummary.sections.siteSurveys`から受け取ったデータを表示。既存実装済みコンポーネント
- props: `{ projectId, totalCount, latestSurveys, isLoading }`

---

### QuantityTableSectionCard

| Field | Detail |
|-------|--------|
| Intent | プロジェクト詳細画面に数量表セクションを表示（直近カード・総数・新規作成・一覧リンク） |
| Requirements | 25.1, 25.2, 25.3, 25.4, 25.5, 25.6, 25.7 |
| Owner / Reviewers | Frontend Team |

**Responsibilities & Constraints**
- 数量表セクションを表示（25.1）、総数・ヘッダー表示（25.2）
- 直近の数量表カード一覧表示: 名称・更新日時・数量項目数（25.3）
- 「すべて見る」リンクで数量表一覧画面に遷移（25.4）
- カードクリックで数量表編集画面に遷移（25.5）
- 数量表がない場合「数量表はまだありません」メッセージと新規作成ボタンを表示（25.6）
- 新規作成ボタンクリックで数量表新規作成画面に遷移（25.7）

**Dependencies**
- Inbound: ProjectDetailPage — セクション表示 (P0)
- Outbound: react-router-dom — 画面遷移 (P0)

**Contracts**: Service [ ] / API [ ] / Event [ ] / Batch [ ] / State [ ]

**Implementation Notes**
- Integration: `ProjectDetailSummary.sections.quantityTables`から受け取ったデータを表示。既存実装済みコンポーネント
- props: `{ projectId, totalCount, latestTables, isLoading }`

---

### ItemizedStatementSectionCard

| Field | Detail |
|-------|--------|
| Intent | プロジェクト詳細画面に内訳書セクションを表示（降順一覧・数量表依存メッセージ・新規作成・一覧リンク） |
| Requirements | 26.1, 26.2, 26.3, 26.4, 26.5, 26.6, 26.7, 26.8, 26.9, 26.10, 26.11 |
| Owner / Reviewers | Frontend Team |

**Responsibilities & Constraints**
- 数量表セクションの下に内訳書セクションを表示（26.1）
- 数量表セクションと同様のカードレイアウトを使用（26.2）
- 作成済み内訳書を作成日時の降順で一覧表示（26.3）
- 数量表が存在しない場合「まず数量表を作成してください」メッセージを表示（26.4）
- 数量表はあるが内訳書がない場合「内訳書はまだありません」メッセージを表示（26.5）
- 各行に内訳書名、作成日時、集計元数量表名、合計項目数を表示（26.6）
- 内訳書行クリックで詳細画面に遷移（26.7）
- 数量表が存在する場合に新規作成ボタンを表示（26.8, 26.9）
- 一覧画面へのリンクを表示（26.10, 26.11）

**Dependencies**
- Inbound: ProjectDetailPage — セクション表示 (P0)
- Outbound: react-router-dom — 画面遷移 (P0)

**Contracts**: Service [ ] / API [ ] / Event [ ] / Batch [ ] / State [ ]

**Implementation Notes**
- Integration: `ProjectDetailSummary.sections.itemizedStatements`と`quantityTables`から受け取ったデータを表示。既存実装済みコンポーネント
- props: `{ projectId, totalCount, latestStatements, quantityTables, isLoading }`
- 数量表の存在判定は`quantityTables.totalCount > 0`で行う

---

### EstimateRequestSectionCard

| Field | Detail |
|-------|--------|
| Intent | プロジェクト詳細画面に見積依頼セクションを表示（一覧・新規作成・すべて見るリンク・空状態表示） |
| Requirements | 27.1, 27.2, 27.3, 27.4, 27.5, 27.6, 27.7, 27.8 |
| Owner / Reviewers | Frontend Team |

**Responsibilities & Constraints**
- 内訳書セクションの下に見積依頼セクションを表示（27.1）
- 見積依頼がない場合「見積依頼はまだありません」メッセージ表示（27.2）
- 見積依頼がない場合、メッセージの下に「新規作成」ボタン表示（27.3）
- 見積依頼がない場合、セクション右上の「新規作成」ボタンと「すべて見る」リンクを非表示（27.4）
- 見積依頼がある場合、セクション内に一覧表示（27.5）
- 見積依頼がある場合、セクション右上に「新規作成」ボタンと「すべて見る」リンク表示（27.6）
- 「新規作成」クリックで見積依頼作成画面に遷移（27.7）
- 「すべて見る」クリックで見積依頼一覧画面に遷移（27.8）

**Dependencies**
- Inbound: ProjectDetailPage — セクション表示 (P0)
- Outbound: react-router-dom — 画面遷移 (P0)

**Contracts**: Service [ ] / API [ ] / Event [ ] / Batch [ ] / State [ ]

**Implementation Notes**
- Integration: `ProjectDetailSummary.sections.estimateRequests`から受け取ったデータを表示。既存実装済みコンポーネント
- props: `{ projectId, totalCount, latestRequests, isLoading }`

---

### EstimateSectionCard

| Field | Detail |
|-------|--------|
| Intent | プロジェクト詳細画面に見積書セクションを表示（直近カード・総数・新規作成・一覧リンク・スケルトンローダー） |
| Requirements | 28.1, 28.2, 28.3, 28.4, 28.5, 28.6, 28.7, 28.8, 28.9, 28.10, 28.11, 28.12, 28.13 |
| Owner / Reviewers | Frontend Team |

**Responsibilities & Constraints**
- 見積依頼セクションの下に見積書セクションを表示（28.1）
- セクションタイトル「見積書」を表示（28.2）
- 見積書の総数を表示（28.3）
- 直近の見積書をカード形式で表示（28.4）
- カードに見積書名、作成日時、合計金額を表示（28.5）
- カードクリックで見積書画面に遷移（28.6）
- 「すべて見る」リンク表示（28.7）、クリックで一覧画面に遷移（28.8）
- 新規作成ボタン表示（28.9）、クリックで作成画面に遷移（28.10）
- 見積書がない場合「見積書はまだありません」メッセージと新規作成ボタン表示（28.11）
- ローディング中はスケルトンローダー表示（28.12）
- 見積依頼セクションと同様のスタイル使用（28.13）

**Dependencies**
- Inbound: ProjectDetailPage — セクション表示 (P0)
- Outbound: react-router-dom — 画面遷移 (P0)

**Contracts**: Service [ ] / API [ ] / Event [ ] / Batch [ ] / State [ ]

**Implementation Notes**
- Integration: `ProjectDetailSummary.sections.estimates`から受け取ったデータを表示。既存実装済みコンポーネント
- props: `{ projectId, totalCount, latestEstimates, isLoading }`

---

### ContractSectionCard

| Field | Detail |
|-------|--------|
| Intent | プロジェクト詳細画面に契約書セクションを表示（直近カード・総数・新規作成・一覧リンク・スケルトンローダー） |
| Requirements | 36.1, 36.2, 36.3, 36.4, 36.5, 36.6, 36.7, 36.8, 36.9, 36.10, 36.11, 36.12, 36.13 |
| Owner / Reviewers | Frontend Team |

**Responsibilities & Constraints**
- 見積書セクションの下に契約書セクションを表示（36.1）
- セクションタイトル「契約書」を表示（36.2）
- 契約書の総数を表示（36.3）
- 直近の契約書をカード形式で表示（36.4）
- カードに契約種類（新規契約/変更契約）、契約日、ステータス（契約前/契約済）、請負代金額を表示（36.5）
- カードクリックで契約書詳細画面に遷移（36.6）
- 「すべて見る」リンク表示（36.7）、クリックで契約書一覧画面に遷移（36.8）
- 新規作成ボタン表示（36.9）、クリックで契約書作成画面に遷移（36.10）
- 契約書がない場合「契約書はまだありません」メッセージと新規作成ボタン表示（36.11）
- ローディング中はスケルトンローダー表示（36.12）
- 見積書セクションと同様のスタイル使用（36.13）

**Dependencies**
- Inbound: ProjectDetailPage — セクション表示 (P0)
- Outbound: react-router-dom — 画面遷移 (P0)

**Contracts**: Service [ ] / API [ ] / Event [ ] / Batch [ ] / State [ ]

**Implementation Notes**
- Integration: `ProjectDetailSummary.sections.contracts`から受け取ったデータを表示。または個別API `getContracts()` から取得。
- props: `{ projectId, totalCount, latestContracts, isLoading }`
- 遷移先URL:
  - 契約書詳細: `/projects/{projectId}/contracts/{contractId}`
  - 契約書一覧: `/projects/{projectId}/contracts`
  - 契約書新規作成: `/projects/{projectId}/contracts/new`

---

### StatusTransitionUI

| Field | Detail |
|-------|--------|
| Intent | ステータス遷移UI（順方向・差し戻し・終端の視覚的区別）を提供 |
| Requirements | 10.1-10.16 |
| Owner / Reviewers | Frontend Team |

**Responsibilities & Constraints**
- 現在のステータスと遷移可能なステータスの表示
- 順方向遷移と差し戻し遷移の視覚的区別
- 差し戻し時の理由入力ダイアログ
- ステータス変更履歴の表示（遷移種別と差し戻し理由を含む）

**Dependencies**
- Inbound: ProjectDetailPage — ステータス表示・遷移 (P0)
- Outbound: ProjectStatusService API — ステータス遷移 (P1)

**Contracts**: Service [x] / API [ ] / Event [ ] / Batch [ ] / State [x]

##### Service Interface

```typescript
interface StatusTransitionUIProps {
  projectId: string;
  currentStatus: ProjectStatus;
  allowedTransitions: AllowedTransition[];
  statusHistory: ProjectStatusHistory[];
  onTransition: (newStatus: ProjectStatus, reason?: string) => Promise<void>;
  isLoading: boolean;
}

interface AllowedTransition {
  status: ProjectStatus;
  type: TransitionType;
  requiresReason: boolean;
}
```

##### State Management

ステータス遷移UI視覚区別:
```typescript
const TRANSITION_TYPE_STYLES: Record<TransitionType, { icon: string; color: string; bgColor: string }> = {
  initial: {
    icon: 'plus-circle',      // 初期作成アイコン
    color: 'text-blue-700',
    bgColor: 'bg-blue-50'
  },
  forward: {
    icon: 'arrow-right',      // 順方向矢印
    color: 'text-green-700',
    bgColor: 'bg-green-50'
  },
  backward: {
    icon: 'arrow-left',       // 差し戻し矢印
    color: 'text-orange-700',
    bgColor: 'bg-orange-50'
  },
  terminate: {
    icon: 'x-circle',         // 終端アイコン
    color: 'text-red-700',
    bgColor: 'bg-red-50'
  },
};

// ステータスカラーマップ
const STATUS_COLORS: Record<ProjectStatus, { bg: string; text: string }> = {
  PREPARING: { bg: 'bg-gray-100', text: 'text-gray-800' },
  SURVEYING: { bg: 'bg-blue-100', text: 'text-blue-800' },
  ESTIMATING: { bg: 'bg-yellow-100', text: 'text-yellow-800' },
  APPROVING: { bg: 'bg-orange-100', text: 'text-orange-800' },
  CONTRACTING: { bg: 'bg-purple-100', text: 'text-purple-800' },
  CONSTRUCTING: { bg: 'bg-indigo-100', text: 'text-indigo-800' },
  DELIVERING: { bg: 'bg-cyan-100', text: 'text-cyan-800' },
  BILLING: { bg: 'bg-teal-100', text: 'text-teal-800' },
  AWAITING: { bg: 'bg-lime-100', text: 'text-lime-800' },
  COMPLETED: { bg: 'bg-green-100', text: 'text-green-800' },
  CANCELLED: { bg: 'bg-red-100', text: 'text-red-800' },
  LOST: { bg: 'bg-rose-100', text: 'text-rose-800' },
};
```

**Implementation Notes**
- Integration: Tailwind CSSのカラークラスを使用、アイコンはHeroicons
- Validation: 差し戻し時の理由入力必須チェック（クライアント・サーバー両方）
- Risks: カラーコントラストのアクセシビリティ確認が必要（WCAG 2.1 Level AA準拠）

---

### Breadcrumb Integration

#### Breadcrumb（パンくずナビゲーション - 既存コンポーネント再利用）

| Field | Detail |
|-------|--------|
| Intent | 階層構造を示すナビゲーションを提供し、ユーザーが現在位置を把握・任意の階層へ遷移できるようにする |
| Requirements | 21.14, 21.15, 21.16, 21.17, 21.18 |
| Owner / Reviewers | Frontend Team |

**既存コンポーネントの再利用**

プロジェクト管理機能では、取引先管理機能（`trading-partner-management`）で実装済みの`Breadcrumb`コンポーネント（`frontend/src/components/common/Breadcrumb.tsx`）をそのまま再利用します。

**既存Breadcrumbコンポーネントの仕様**:

```typescript
// frontend/src/components/common/Breadcrumb.tsx

/**
 * パンくずナビゲーションの項目
 */
interface BreadcrumbItem {
  /** 表示テキスト */
  label: string;
  /** リンク先パス（省略時はリンクなし） */
  path?: string;
}

/**
 * Breadcrumbコンポーネントのprops
 */
interface BreadcrumbProps {
  /** パンくず項目の配列 */
  items: BreadcrumbItem[];
}
```

**アクセシビリティ対応**（既存実装済み）:
- `aria-label="パンくずナビゲーション"`: スクリーンリーダー対応
- `aria-current="page"`: 現在ページの識別
- `aria-hidden="true"`: 区切り文字の非読み上げ

**プロジェクト管理ページでの使用パターン**:

```typescript
// 1. プロジェクト一覧ページ（21.14）
const listBreadcrumb: BreadcrumbItem[] = [
  { label: 'ダッシュボード', path: '/' },
  { label: 'プロジェクト一覧' }  // 現在ページ（リンクなし）
];

// 2. プロジェクト詳細ページ（21.15）
const detailBreadcrumb: BreadcrumbItem[] = [
  { label: 'ダッシュボード', path: '/' },
  { label: 'プロジェクト一覧', path: '/projects' },
  { label: project.name }  // 現在ページ（リンクなし）
];

// 3. プロジェクト新規作成ページ（21.16）
const createBreadcrumb: BreadcrumbItem[] = [
  { label: 'ダッシュボード', path: '/' },
  { label: 'プロジェクト一覧', path: '/projects' },
  { label: '新規作成' }  // 現在ページ（リンクなし）
];

// 4. プロジェクト編集ページ（21.17） - 独立ページ方式
// ProjectEditPage.tsx で使用
const editBreadcrumb: BreadcrumbItem[] = [
  { label: 'ダッシュボード', path: '/' },
  { label: 'プロジェクト一覧', path: '/projects' },
  { label: project.name, path: `/projects/${project.id}` },  // 詳細ページへのリンク
  { label: '編集' }  // 現在ページ（リンクなし）
];
```

**設計方針：独立ページ方式（パターンB）**

取引先管理機能との一貫性を重視し、詳細ページと編集ページを独立したページコンポーネントとして分離します：

| ページ | URL | コンポーネント | パンくず |
|--------|-----|---------------|---------|
| 詳細 | `/projects/:id` | `ProjectDetailPage` | ダッシュボード > プロジェクト一覧 > [プロジェクト名] |
| 編集 | `/projects/:id/edit` | `ProjectEditPage` | ダッシュボード > プロジェクト一覧 > [プロジェクト名] > 編集 |

```typescript
// ProjectDetailPage.tsx - 詳細ページ（読み取り専用）
const detailBreadcrumbItems: BreadcrumbItem[] = [
  { label: 'ダッシュボード', path: '/' },
  { label: 'プロジェクト一覧', path: '/projects' },
  { label: project.name }  // 現在ページ（リンクなし）
];

// ProjectEditPage.tsx - 編集ページ
const editBreadcrumbItems: BreadcrumbItem[] = [
  { label: 'ダッシュボード', path: '/' },
  { label: 'プロジェクト一覧', path: '/projects' },
  { label: project.name, path: `/projects/${project.id}` },  // 詳細ページへのリンク
  { label: '編集' }  // 現在ページ（リンクなし）
];
```

**Implementation Notes**
- Integration: 既存の`Breadcrumb`コンポーネントをインポートして使用（`import { Breadcrumb } from '../components/common'`）
- 取引先管理機能と同一パターン: `TradingPartnerListPage`, `TradingPartnerDetailPage`, `TradingPartnerEditPage`の実装を参照
- ルーティング: `routes.tsx`に`/projects/:id/edit`ルートを追加し、`ProjectEditPage`にマッピング

---

### Navigation Integration

#### AppHeader Extension (Summary Only)

既存の`AppHeader`コンポーネントを拡張し、「プロジェクト」リンクを追加します。

- 配置: 「ダッシュボード」リンクの右側
- アイコン: プロジェクトを表すフォルダアイコン
- リンク先: `/projects`

**Implementation Note**: 既存の`Icons`オブジェクトに`Project`アイコンを追加し、ナビゲーションリンクを挿入

---

#### Dashboard Extension (Summary Only)

既存の`Dashboard`コンポーネントを拡張し、「プロジェクト管理」カードを追加します。

- 配置: クイックアクセスセクションの先頭
- 説明文: 「工事案件の作成・管理」
- リンク先: `/projects`

**Implementation Note**: 既存のカードパターンを踏襲

## Data Models

### Domain Model

```mermaid
erDiagram
    Project ||--o{ ProjectStatusHistory : has
    Project }o--|| User : salesPerson
    Project }o--o| User : constructionPerson
    Project }o--|| User : createdBy
    Project }o--o| TradingPartner : tradingPartner

    Project {
        string id PK
        string name UK
        string tradingPartnerId FK
        string salesPersonId FK
        string constructionPersonId FK
        string siteAddress
        string description
        ProjectStatus status
        datetime createdAt
        datetime updatedAt
        datetime deletedAt
        string createdById FK
    }

    TradingPartner {
        string id PK
        string name
        string nameKana
    }

    ProjectStatusHistory {
        string id PK
        string projectId FK
        ProjectStatus fromStatus
        ProjectStatus toStatus
        TransitionType transitionType
        string reason
        string changedById FK
        datetime changedAt
    }
```

**Aggregates and Boundaries**:
- `Project`はプロジェクト管理ドメインのルートエンティティ
- `ProjectStatusHistory`は`Project`に従属するエンティティ（プロジェクトなしでは存在しない）

**Business Rules & Invariants**:
- プロジェクト名は必須かつ1-255文字、**削除されていないプロジェクト内で一意**（1.15, 1.16, 8.7, 8.8）
- 取引先ID（tradingPartnerId）は任意、指定時は有効な取引先への参照
- 営業担当者は必須
- ステータスは定義された12種類のいずれか
- 遷移種別は3種類: forward, backward, terminate（要件10 の 11 の定義）
- TransitionType の列挙値は4値。上の3種類に、遷移ではない初期履歴の印 initial を加えたもの
- プロジェクト作成時の初期履歴はfromStatus=null、transitionType='initial'
- 差し戻し遷移時は理由が必須
- 論理削除されたプロジェクトは一覧に表示されない

### Logical Data Model

**Structure Definition**:

| Entity | Attribute | Type | Constraints |
|--------|-----------|------|-------------|
| Project | id | UUID | PK, auto-generated |
| Project | name | VARCHAR(255) | NOT NULL, **UNIQUE (deletedAt=null)** |
| Project | tradingPartnerId | UUID | FK → trading_partners.id, NULLABLE |
| Project | salesPersonId | UUID | FK → users.id, NOT NULL |
| Project | constructionPersonId | UUID | FK → users.id, NULLABLE |
| Project | siteAddress | VARCHAR(500) | NULLABLE |
| Project | description | TEXT | NULLABLE, max 5000 chars |
| Project | status | ENUM | NOT NULL, default 'PREPARING' |
| Project | createdAt | TIMESTAMP | NOT NULL, auto-generated |
| Project | updatedAt | TIMESTAMP | NOT NULL, auto-updated |
| Project | deletedAt | TIMESTAMP | NULLABLE |
| Project | createdById | UUID | FK → users.id, NOT NULL |
| ProjectStatusHistory | id | UUID | PK, auto-generated |
| ProjectStatusHistory | projectId | UUID | FK → projects.id, NOT NULL |
| ProjectStatusHistory | fromStatus | ENUM | NULLABLE (null for initial transition) |
| ProjectStatusHistory | toStatus | ENUM | NOT NULL |
| ProjectStatusHistory | transitionType | ENUM | NOT NULL |
| ProjectStatusHistory | reason | TEXT | NULLABLE, required for backward |
| ProjectStatusHistory | changedById | UUID | FK → users.id, NOT NULL |
| ProjectStatusHistory | changedAt | TIMESTAMP | NOT NULL |

**Consistency & Integrity**:
- プロジェクト作成時に初期ステータス履歴を同時に作成（トランザクション）
- ステータス変更時に履歴を同時に作成（遷移種別と差し戻し理由を含む、トランザクション）
- 論理削除時はdeletedAtを設定（物理削除は行わない）
- 差し戻し遷移時はreason必須、その他の遷移時はreason任意
- 取引先ID（tradingPartnerId）は外部キー制約で参照整合性を保証
- **プロジェクト名の一意性はサービス層で検証（deletedAt=nullの範囲内）**

### Physical Data Model

**Prisma Schema Definition**:

```prisma
model Project {
  id                   String        @id @default(uuid())
  name                 String        // 一意（deletedAt=nullの範囲内、サービス層で検証）
  tradingPartnerId     String?       // 取引先ID（任意、外部キー）
  salesPersonId        String
  constructionPersonId String?
  siteAddress          String?
  description          String?
  status               ProjectStatus @default(PREPARING)
  createdAt            DateTime      @default(now())
  updatedAt            DateTime      @updatedAt
  deletedAt            DateTime?
  createdById          String

  // リレーション
  tradingPartner     TradingPartner? @relation(fields: [tradingPartnerId], references: [id])
  salesPerson        User            @relation("SalesPersonProjects", fields: [salesPersonId], references: [id])
  constructionPerson User?           @relation("ConstructionPersonProjects", fields: [constructionPersonId], references: [id])
  createdBy          User            @relation("CreatedProjects", fields: [createdById], references: [id])
  statusHistory      ProjectStatusHistory[]

  @@index([name])
  @@index([tradingPartnerId])
  @@index([status])
  @@index([salesPersonId])
  @@index([createdAt])
  @@index([updatedAt])
  @@index([deletedAt])
  @@map("projects")
}

model ProjectStatusHistory {
  id             String          @id @default(uuid())
  projectId      String
  fromStatus     ProjectStatus?  // nullable: initial遷移時はnull
  toStatus       ProjectStatus
  transitionType TransitionType
  reason         String?
  changedById    String
  changedAt      DateTime        @default(now())

  project        Project         @relation(fields: [projectId], references: [id], onDelete: Cascade)
  changedBy      User            @relation("StatusChangedByUser", fields: [changedById], references: [id])

  @@index([projectId])
  @@index([changedAt])
  @@index([transitionType])
  @@map("project_status_histories")
}

enum ProjectStatus {
  PREPARING     // 準備中
  SURVEYING     // 調査中
  ESTIMATING    // 見積中
  APPROVING     // 決裁待ち
  CONTRACTING   // 契約中
  CONSTRUCTING  // 工事中
  DELIVERING    // 引渡中
  BILLING       // 請求中
  AWAITING      // 入金待ち
  COMPLETED     // 完了
  CANCELLED     // 中止
  LOST          // 失注
}

enum TransitionType {
  initial   // 初期遷移（プロジェクト作成時）
  forward   // 順方向遷移
  backward  // 差し戻し遷移
  terminate // 終端遷移
}
```

**Indexes**:
- 検索用: `name`（部分一致検索）、取引先名は`tradingPartner`リレーション経由で検索、営業担当者・工事担当者は`salesPerson`/`constructionPerson`リレーション経由で検索
- 外部キー用: `tradingPartnerId`, `salesPersonId`
- フィルタリング用: `status`, `createdAt`
- ソート用: `createdAt`, `updatedAt`
- 論理削除確認用: `deletedAt`
- 履歴フィルタリング用: `transitionType`

## Error Handling

### Error Categories and Responses

**User Errors (4xx)**:
- 400 Bad Request: バリデーションエラー（必須フィールド未入力、文字数超過、無効なステータス等）
- 401 Unauthorized: 未認証アクセス → ログインページへリダイレクト
- 403 Forbidden: 権限不足 → 権限エラーメッセージ表示
- 404 Not Found: プロジェクト不存在 → 404ページ表示
- **409 Conflict**: 楽観的排他制御エラー → 最新データ確認を促すメッセージ表示、**プロジェクト名重複エラー → 「このプロジェクト名は既に使用されています」（1.15, 8.7）**
- 422 Unprocessable Entity: 無効なステータス遷移、差し戻し理由未入力 → 許可された遷移先を表示

**System Errors (5xx)**:
- 500 Internal Server Error: サーバーエラー → 「しばらくしてからお試しください」メッセージ
- ~~503 Service Unavailable: サービス停止 → メンテナンスメッセージ~~ 503 Service Unavailable: 500 と同じく要件 18.3 の文言「システムエラーが発生しました。しばらくしてからお試しください。」を表示する（タスク 72.1）。**再実測ではメンテナンスメッセージの経路は実装されていない**——`grep -rlE 'メンテナンス' frontend/src --include=*.ts --include=*.tsx | wc -l` の出力が `0` であり、これはタスク 71 より前からである。タスク 71.2（コミット `276a6289`）以後、プロジェクトの一覧・詳細・編集の画面は `frontend/src/hooks/useNetworkError.ts` の `getNetworkOrServerErrorMessage` を通し、503 を含む 5xx（`getErrorTypeFromStatusCode` がステータス 500 以上 600 未満を `server` に分類する）に 18.3 の文言を表示する。起票時の記述は取り消し線の内側に残し、現況を同じ行に並べた（規約 (a)。`site-survey` の design.md「実測値の書き方（タスク 115.212）」に従う併記である）。コミット `027410af`。2026-09-30 にリポジトリルートで実測

**設計判断: 5xx でもプロジェクトの画面は再試行ボタンを表示する（タスク 72.1 が記録。判断はタスク 71.2）**:
- `frontend/src/hooks/useNetworkError.ts` の分類は `server` の種別に `canRetry = false` を与える（`grep -A2 "case 'server':" frontend/src/hooks/useNetworkError.ts | grep -c 'canRetry = false;'` の出力が `1`。`network` の種別は `canRetry = true`）。この値は同フックの `retry` と、それを使う取引先の画面の `NetworkErrorDisplay` の再試行ボタンの表示を決める
- プロジェクトの一覧・詳細・編集の画面は、このフックを使わず `getNetworkOrServerErrorMessage` で**文言だけ**を揃えた。画面内の再試行ボタンは 71.2 より前から、エラーの種別を問わず表示されていた（コミット `276a6289` の親の版でも一覧は `onClick={handleRetry}`、詳細・編集は `onClick={fetchProject}` のボタンを持つ）。71.2 は既存の機能を維持し、5xx でもボタンを残した
- **`canRetry` を採らなかった理由**: 要件 18.3 は 5xx で再試行ボタンを求めも禁じもしない（18.1 はネットワークエラーでのボタンを求める）。5xx の多くは一時的であり、表示を狭めると既存の回復手段を減らすことになる。ボタンは失敗した取得を再実行するだけで（18.2）、副作用を持たない読み込みである
- **帰結**: 5xx での再試行ボタンの有無は、取引先の画面（`canRetry` に従い表示しない）とプロジェクトの画面（表示する）で異なる。`canRetry` はフックの利用者のための値であり、プロジェクトの画面の表示を縛るものではない。取引先の画面の所管は `trading-partner-management` であり、両者を揃えるかどうかは本タスクの境界の外である

**Business Logic Errors (422)**:
- 無効なステータス遷移 → 現在のステータスと許可された遷移先を表示
- 差し戻し理由未入力 → 「差し戻し理由は必須です」エラーメッセージ表示
- 関連データ存在時の削除 → 警告ダイアログ表示

### Monitoring

- エラーログ: Pinoロガーによる構造化ログ出力
- 監査ログ: プロジェクト作成・更新・削除・ステータス変更を記録（差し戻し理由を含む）
- Sentryエラートラッキング: 予期せぬエラーの自動報告

## Testing Strategy

### Unit Tests

- ProjectService: CRUD操作、バリデーション、エラーハンドリング、**プロジェクト名一意性チェック**（1.15, 1.16, 8.7, 8.8）、**getStatusCounts: 全プロジェクト対象のステータス別件数集計（23.1-23.6）**、**excludeTerminalStatusesフィルタの適用（2.7, 2.8）**
- ProjectStatusService: ステータス遷移ロジック（順方向・差し戻し・終端）、遷移種別判定、履歴記録、差し戻し理由検証
- ProjectForm: フォームバリデーション、送信処理、**プロジェクト名重複エラー表示**、**顧客選択時の住所自動入力（空欄時のみ、既存値保持確認）**（差分9）
- TradingPartnerSelect: 取引先検索ロジック、候補表示、**ひらがな・カタカナ変換（差分8）、ラベル「顧客名」**、**onSelectコールバック呼び出し確認**（差分9）
- kana-converter（フロントエンド版）: toKatakana/toHiragana関数のテスト（差分8）
- UserSelect: ユーザー一覧取得、フィルタリング
- StatusTransitionUI: 遷移種別の視覚的区別、差し戻し理由入力ダイアログ
- **ProjectListTable: 列構成変更（ID列削除、営業担当者・工事担当者列追加）**
- **StatsSummary: ステータス別件数の表示（全12ステータス表示、0件表示、合計件数表示）**（差分13）
- **paginationSchema: デフォルト値100の検証**（差分11）
- **SiteSurveySectionCard: 直近2件表示、総数表示、すべて表示リンク、ローディング状態**（24.1-24.2）
- **QuantityTableSectionCard: 直近カード表示、総数表示、空状態メッセージ、新規作成ボタン、一覧リンク**（25.1-25.7）
- **ItemizedStatementSectionCard: 降順一覧表示、数量表依存メッセージ、新規作成ボタン、一覧リンク**（26.1-26.11）
- **EstimateRequestSectionCard: 一覧表示、空状態表示・新規作成ボタン切替、すべて見るリンク**（27.1-27.8）
- **EstimateSectionCard: カード表示、総数、スケルトンローダー、空状態、新規作成ボタン**（28.1-28.13）

### Integration Tests

- POST /api/projects: プロジェクト作成フロー（認証、権限、バリデーション、DB保存、**一意性チェック**）
- GET /api/projects: 一覧取得（ページネーション、**営業担当者・工事担当者検索、かな検索両対応**、フィルタ、ソート）、**excludeTerminalStatuses=trueでの終端ステータス除外確認**（差分10）、**デフォルトlimit=100の確認**（差分11）
- **GET /api/projects/status-counts: ステータス別件数取得（全12ステータス件数、0件ステータス、合計件数、論理削除除外）**（差分13）
- PUT /api/projects/:id: 更新フロー（楽観的排他制御、監査ログ、**一意性チェック**）
- PATCH /api/projects/:id/status: ステータス遷移（順方向・差し戻し・終端遷移ルール、差し戻し理由必須チェック、履歴記録）
- DELETE /api/projects/:id: 削除フロー（論理削除、関連データ確認）
- GET /api/projects/:id/status-history: ステータス変更履歴取得（遷移種別・差し戻し理由表示）
- **GET /api/projects/:id/detail-summary: 一括取得API（プロジェクト基本情報+ステータス履歴+5セクションサマリー、個別セクションエラー時のフォールバック確認、レスポンス形式の互換性）**（29.1-29.6）

### E2E/UI Tests

- プロジェクト作成フロー: フォーム入力 → 送信 → 詳細画面遷移、**重複名でのエラー表示**、**顧客選択時の住所自動入力（空欄時のみ、既存値保持確認）**（差分9）
- プロジェクト一覧操作: 検索（**営業担当者・工事担当者含む、ひらがな・カタカナ両対応**） → フィルタ → ソート → ページ遷移
- **一覧表示列確認**: ID列なし、営業担当者・工事担当者列あり
- **ラベル表示確認**: TradingPartnerSelectとProjectDetailPageで「顧客名」ラベル表示（実装済み）
- **TradingPartnerSelectかな検索**: ひらがな入力でカタカナフリガナ候補が表示されることを確認（差分8）
- **デフォルト表示時の終端ステータス除外確認**（差分10）: 初期表示で完了・中止・失注のプロジェクトが非表示であること
- **ステータスフィルタで終端ステータス選択時の表示確認**（差分10, 差分12）: 「完了」を選択した場合に完了ステータスのプロジェクトが表示されること
- **フィルタクリア時のデフォルト状態復帰確認**（差分12）: フィルタクリア後に終端ステータスのプロジェクトが再度除外されること
- **デフォルト表示件数100件の確認**（差分11）: 初期表示で100件まで表示されること
- **ステータス別件数表示（全プロジェクト対象）確認**（差分13）: 全12ステータスの件数が表示されること、フィルタ変更後も件数が変わらないこと、合計件数が正しいこと
- **プロジェクト詳細画面セクション表示確認**:
  - 現場調査セクション: 直近2件表示、総数表示、「すべて表示」リンク遷移（24.1-24.2）
  - 数量表セクション: 直近カード表示、総数表示、空状態メッセージ、新規作成ボタン遷移、一覧リンク遷移（25.1-25.7）
  - 内訳書セクション: 降順一覧表示、数量表未作成時メッセージ、数量表あり内訳書なし時メッセージ、新規作成ボタン遷移（26.1-26.11）
  - 見積依頼セクション: 空状態表示、見積依頼あり時一覧表示、新規作成ボタン遷移、すべて見るリンク遷移（27.1-27.8）
  - 見積書セクション: カード表示、総数、スケルトンローダー、空状態表示、新規作成ボタン遷移（28.1-28.13）
- **プロジェクト詳細API効率化確認**（29.1-29.6）: 1リクエストで全セクションデータが取得されること、個別セクションエラー時に他セクションが正常表示されること
- ステータス順方向遷移: ステータスボタン → 順方向遷移選択 → 確認
- ステータス差し戻し遷移: ステータスボタン → 差し戻し遷移選択 → 理由入力 → 確認
- ステータス遷移UIの視覚的区別: 順方向（緑）、差し戻し（オレンジ）、終端（赤）の表示確認
- パンくずナビゲーション（21.14-21.18）:
  - 一覧ページ: 「ダッシュボード > プロジェクト一覧」の表示確認
  - 詳細ページ: 「ダッシュボード > プロジェクト一覧 > [プロジェクト名]」の表示確認
  - 新規作成ページ: 「ダッシュボード > プロジェクト一覧 > 新規作成」の表示確認
  - 編集モード時: 「ダッシュボード > プロジェクト一覧 > [プロジェクト名] > 編集」の動的表示確認
  - パンくずクリック遷移: 各階層クリックで該当ページへ遷移確認
- レスポンシブ表示: デスクトップ → タブレット → モバイル
- キーボードナビゲーション: Tab, Enter, Escape操作

### Performance

- 一覧表示: 1000件以上のデータで2秒以内の表示
- API応答: CRUD操作500ms以内
- 検索・フィルタ: 1秒以内の結果表示

## Security Considerations

### Authentication and Authorization

- 全APIエンドポイントで`authenticate.middleware.ts`による認証必須
- 操作別の権限チェック（`authorize.middleware.ts`）:
  - `project:create`: プロジェクト作成
  - `project:read`: プロジェクト閲覧
  - `project:update`: プロジェクト更新
  - `project:delete`: プロジェクト削除
- 既存のPermissionテーブルへの権限追加（マイグレーション）

### Data Protection

- 担当者IDの検証: admin以外の有効なユーザーIDであることを確認
- 入力サニタイズ: XSS対策（React自動エスケープ）
- SQLインジェクション対策: Prisma ORMによるパラメータ化クエリ
- 差し戻し理由のサニタイズ: XSS対策

### Audit Trail

- 監査対象操作:
  - PROJECT_CREATED: プロジェクト作成
  - PROJECT_UPDATED: プロジェクト更新
  - PROJECT_DELETED: プロジェクト削除
  - PROJECT_STATUS_CHANGED: ステータス変更（遷移種別・差し戻し理由を含む）
- 記録内容: actorId, targetId, before/after, metadata（IPアドレス、User-Agent、transitionType、reason）

## Performance & Scalability

### Target Metrics

| Operation | Target | Measurement |
|-----------|--------|-------------|
| 一覧表示（初期表示） | 2秒以内 | First Contentful Paint |
| 詳細表示 | 1秒以内 | Time to Interactive |
| CRUD操作 | 500ms以内 | API Response Time |
| 検索・フィルタ | 1秒以内 | API Response Time |
| オートコンプリート | 500ms以内 | API Response Time |

### Optimization Techniques

- ページネーション: 1ページ100件でデータ量制限（3.1）
- インデックス: 検索・フィルタ・ソート対象カラムにインデックス設定
- N+1防止: Prisma includeによる効率的なクエリ
- デバウンス: 検索・オートコンプリートのリクエスト抑制（300ms）
- 仮想スクロール: 大量データ時の検討（将来対応）

### Caching Strategy

- 権限キャッシュ: 既存のRBACキャッシュ（Redis、15分TTL）を活用
- ユーザー一覧キャッシュ: 担当者選択用（将来検討）

---

## 差分設計（2026-02-13要件変更対応）: プロジェクト詳細セクション集約とAPI効率化

### 背景

プロジェクト詳細画面には、現場調査セクション、数量表セクション、内訳書セクション、見積依頼セクション、見積書セクションの5つのセクションが存在します。これらのセクション要件は各機能specに分散して定義されていましたが、project-management spec（Requirement 24-28）に集約されました。

また、プロジェクト詳細画面の初期表示時に7つの個別APIリクエストが発生しており（プロジェクト詳細、ステータス履歴、現場調査サマリー、数量表サマリー、内訳書サマリー、見積依頼サマリー、見積書サマリー）、リクエスト負荷の軽減が必要です（Requirement 29）。

### 現状のAPI呼び出し構成

`frontend/src/pages/ProjectDetailPage.tsx` の `fetchProject` 関数における実際の呼び出し構成:

```
ProjectDetailPage 初期表示:
  ├── [並列] Promise.all([
  │   ├── getProject(id)         → GET /api/projects/:id               ← プロジェクト基本情報
  │   └── getStatusHistory(id)   → GET /api/projects/:id/status-history ← ステータス変更履歴
  │ ])
  ├── [逐次] getLatestSiteSurveys(id)        → GET /api/projects/:id/site-surveys/latest     ← 現場調査サマリー
  ├── [逐次] getLatestQuantityTables(id)     → GET /api/projects/:id/quantity-tables/summary  ← 数量表サマリー
  ├── [逐次] getLatestItemizedStatements(id) → GET /api/projects/:id/itemized-statements/latest ← 内訳書サマリー
  ├── [逐次] getLatestEstimateRequests(id)   → GET /api/projects/:id/estimate-requests/latest   ← 見積依頼サマリー
  └── [逐次] getEstimatesSummary(id)         → GET /api/projects/:id/estimates/latest           ← 見積書サマリー
合計: 7リクエスト（2並列 + 5逐次）
```

**フロントエンドAPI関数の定義元**:
| API関数 | 定義ファイル |
|---------|-------------|
| `getProject` | `frontend/src/api/projects.ts` |
| `getStatusHistory` | `frontend/src/api/projects.ts` |
| `getLatestSiteSurveys` | `frontend/src/api/site-surveys.ts` |
| `getLatestQuantityTables` | `frontend/src/api/quantity-tables.ts` |
| `getLatestItemizedStatements` | `frontend/src/api/itemized-statements.ts` |
| `getLatestEstimateRequests` | `frontend/src/api/estimate-requests.ts` |
| `getEstimatesSummary` | `frontend/src/api/estimates.ts` |

**注記**: 5つのセクションサマリー取得は`await`で逐次実行されており、各取得が個別のtry-catchブロックで囲まれています。これにより1つのセクション取得に失敗しても他のセクションは正常に表示されますが、逐次実行のため合計レイテンシが加算されます。

### 改善設計: 一括取得APIエンドポイント

#### 新規APIエンドポイント

```
GET /api/projects/:id/detail-summary
```

**レスポンス構造:**

```typescript
interface ProjectDetailSummary {
  project: ProjectDetail;          // 既存 getProject() と同一
  statusHistory: StatusHistoryResponse[]; // 既存 getStatusHistory() と同一
  sections: {
    siteSurveys: ProjectSurveySummary;       // { totalCount, latestSurveys[] }
    quantityTables: ProjectQuantityTableSummary; // { totalCount, latestTables[] }
    itemizedStatements: ProjectItemizedStatementSummary; // { totalCount, latestStatements[] }
    estimateRequests: ProjectEstimateRequestSummary; // { totalCount, latestRequests[] }
    estimates: EstimateSummary;               // { totalCount, latestEstimates[] }
  };
}
```

**エラーハンドリング:**
- プロジェクト取得失敗: 404/403エラーをそのまま返却
- 個別セクション取得失敗: エラーが発生したセクションはデフォルト値（`{ totalCount: 0, latest*: [] }`）を返却し、他のセクションは正常に返却する

#### バックエンド実装

**ファイル**: `backend/src/routes/projects.routes.ts`

```typescript
// GET /api/projects/:id/detail-summary
router.get('/:id/detail-summary', authenticateToken, async (req, res) => {
  const { id } = req.params;

  // プロジェクト基本情報とステータス履歴（必須）
  const [project, statusHistory] = await Promise.all([
    projectService.getProject(id),
    projectStatusService.getStatusHistory(id)
  ]);

  // 各セクションサマリー（個別にtry-catchで安全に取得）
  const sections = await getProjectSections(id);

  res.json({ project, statusHistory, sections });
});
```

**ヘルパー関数**: `getProjectSections(projectId: string)`
- 5つのセクションサマリー取得を`Promise.allSettled()`で並列実行
- 個別のエラーをキャッチしてデフォルト値にフォールバック
- 全セクション取得を1回のDB I/Oサイクルで完了

**呼び出し対象サービスメソッド（すべて既存メソッドを再利用）**:

| サービス | メソッドシグネチャ | ファイルパス | 返却型 |
|----------|-------------------|-------------|--------|
| `SiteSurveyService` | `findLatestByProjectId(projectId: string, limit?: number): Promise<ProjectSurveySummary>` | `backend/src/services/site-survey.service.ts` | `{ totalCount, latestSurveys[] }` |
| `QuantityTableService` | `findLatestByProjectId(projectId: string, limit?: number): Promise<ProjectQuantityTableSummary>` | `backend/src/services/quantity-table.service.ts` | `{ totalCount, latestTables[] }` |
| `ItemizedStatementService` | `findLatestByProjectId(projectId: string, limit?: number): Promise<ProjectItemizedStatementSummary>` | `backend/src/services/itemized-statement.service.ts` | `{ totalCount, latestStatements[] }` |
| `EstimateRequestService` | `findLatestByProjectId(projectId: string, limit?: number): Promise<ProjectEstimateRequestSummary>` | `backend/src/services/estimate-request.service.ts` | `{ totalCount, latestRequests[] }` |
| `EstimateService` | `findLatestByProjectId(projectId: string, limit?: number): Promise<{ estimates: EstimateInfo[], totalCount: number }>` | `backend/src/services/estimate.service.ts` | `{ totalCount, latestEstimates[] }`（※ルートハンドラでフィールド名を`estimates`→`latestEstimates`に変換） |

**注記**: 全サービスはクラスベースで、コンストラクタにて`PrismaClient`と`AuditLogService`を注入するDIパターン。既存ルートハンドラ（`site-surveys.routes.ts`等）と同一のサービスインスタンスを共有する。`limit`パラメータはデフォルト値2（プロジェクト詳細画面での表示件数）。

```typescript
// getProjectSections の実装イメージ
async function getProjectSections(projectId: string) {
  const results = await Promise.allSettled([
    siteSurveyService.findLatestByProjectId(projectId),
    quantityTableService.findLatestByProjectId(projectId),
    itemizedStatementService.findLatestByProjectId(projectId),
    estimateRequestService.findLatestByProjectId(projectId),
    estimateService.findLatestByProjectId(projectId),
  ]);

  return {
    siteSurveys: results[0].status === 'fulfilled'
      ? results[0].value
      : { totalCount: 0, latestSurveys: [] },
    quantityTables: results[1].status === 'fulfilled'
      ? results[1].value
      : { totalCount: 0, latestTables: [] },
    itemizedStatements: results[2].status === 'fulfilled'
      ? results[2].value
      : { totalCount: 0, latestStatements: [] },
    estimateRequests: results[3].status === 'fulfilled'
      ? results[3].value
      : { totalCount: 0, latestRequests: [] },
    estimates: results[4].status === 'fulfilled'
      ? { totalCount: results[4].value.totalCount, latestEstimates: results[4].value.estimates }
      : { totalCount: 0, latestEstimates: [] },
  };
}
```

#### フロントエンド実装

**ファイル**: `frontend/src/api/projects.ts`

```typescript
export async function getProjectDetailSummary(id: string): Promise<ProjectDetailSummary> {
  return apiClient.get<ProjectDetailSummary>(`/api/projects/${id}/detail-summary`);
}
```

**ファイル**: `frontend/src/pages/ProjectDetailPage.tsx`

変更前: 7リクエスト（2並列 + 5逐次）
変更後: 1リクエスト（`getProjectDetailSummary`）

```typescript
const fetchProject = useCallback(async () => {
  setIsLoading(true);
  try {
    const data = await getProjectDetailSummary(id);
    setProject(data.project);
    setStatusHistory(data.statusHistory);
    setSurveySummary(data.sections.siteSurveys);
    setQuantityTableSummary(data.sections.quantityTables);
    setItemizedStatementSummary(data.sections.itemizedStatements);
    setEstimateRequestSummary(data.sections.estimateRequests);
    setEstimateSummary(data.sections.estimates);
  } catch (err) { /* エラーハンドリング */ }
  finally { setIsLoading(false); }
}, [id]);
```

### 改善後のAPI呼び出し構成

```
ProjectDetailPage 初期表示:
  └── GET /api/projects/:id/detail-summary ← 全データ一括取得
合計: 1リクエスト
```

### 影響範囲

| ファイル | 変更内容 |
|----------|----------|
| `backend/src/routes/projects.routes.ts` | 新規エンドポイント追加 |
| `frontend/src/api/projects.ts` | 新規API関数追加、型定義追加 |
| `frontend/src/pages/ProjectDetailPage.tsx` | fetchProject関数をリファクタリング |

### 既存API互換性

既存の個別エンドポイント（`/site-surveys/latest`、`/quantity-tables/summary`等）は削除せず、そのまま残す。一括取得エンドポイントは内部的にこれらと同じサービス層メソッドを呼び出すため、レスポンス形式は完全に互換。

---

## Requirements 30-35: プロジェクト詳細画面の改善（2026-02-21追加）

### 実装状態

- フェーズ: **要件追加対応** - 既存実装済みのプロジェクト詳細画面に対する改善
- 主要変更:
  - **detail-summary APIのサムネイルURL変換修正**（Requirement 30）
  - **パンくずナビゲーション更新**（Requirement 31）
  - **「一覧に戻る」リンク削除**（Requirement 32）
  - **基本情報のクリップボードコピー機能**（Requirement 33）
  - **基本情報の日時フィールド非表示**（Requirement 34）
  - **ステータス変更履歴の表示制限と全件表示ダイアログ**（Requirement 35）

---

### Component 30: detail-summary APIのサムネイルURL変換（Requirement 30）

**Requirements Coverage**: 30.1, 30.2, 30.3, 30.4, 30.5

#### 問題分析

`GET /api/projects/:id/detail-summary` エンドポイント（`projects.routes.ts`）の `getProjectSections()` ヘルパーは、`siteSurveyService.findLatestByProjectId()` の結果をそのまま返却している。このサービスメソッドは `thumbnailUrl` にストレージパス（例: `surveys/{surveyId}/{timestamp}_thumb_{fileName}`）を設定するが、detail-summary APIではこのパスを署名付きURLに変換する処理がない。

一方、`GET /api/projects/:projectId/site-surveys/latest` エンドポイント（`site-surveys.routes.ts`）では、同じサービスメソッドの結果に対して `storageProvider.getSignedUrl()` による変換処理が実装されている。

#### 設計

**変更対象ファイル**: `backend/src/routes/projects.routes.ts`

**変更内容**: `getProjectSections()` の戻り値のうち `siteSurveys` セクションに対して、`site-surveys.routes.ts` の `/latest` エンドポイントと同一のサムネイルURL変換ロジックを適用する。

```typescript
// backend/src/routes/projects.routes.ts - getProjectSections() 修正

async function getProjectSections(projectId: string) {
  const results = await Promise.allSettled([
    siteSurveyService.findLatestByProjectId(projectId),
    // ... 他のセクション
  ]);

  // 現場調査セクションのサムネイルURL変換
  let siteSurveys = results[0].status === 'fulfilled'
    ? results[0].value
    : { totalCount: 0, latestSurveys: [] };

  if (siteSurveys.latestSurveys.length > 0 && isStorageConfigured()) {
    const storageProvider = getStorageProvider();
    if (storageProvider) {
      const enrichedSurveys = await Promise.all(
        siteSurveys.latestSurveys.map(async (survey) => {
          let thumbnailUrl: string | null = null;
          let thumbnailOriginalUrl: string | null = null;

          if (survey.thumbnailUrl) {
            try {
              thumbnailUrl = await storageProvider.getSignedUrl(survey.thumbnailUrl);
            } catch (error) {
              logger.warn(
                { surveyId: survey.id, thumbnailPath: survey.thumbnailUrl, error },
                'Failed to generate signed URL for thumbnail'
              );
            }
          }

          if (survey.thumbnailOriginalPath) {
            try {
              thumbnailOriginalUrl = await storageProvider.getSignedUrl(
                survey.thumbnailOriginalPath
              );
            } catch (error) {
              logger.warn(
                { surveyId: survey.id, originalPath: survey.thumbnailOriginalPath, error },
                'Failed to generate signed URL for original image'
              );
            }
          }

          return { ...survey, thumbnailUrl, thumbnailOriginalUrl };
        })
      );
      siteSurveys = { ...siteSurveys, latestSurveys: enrichedSurveys };
    }
  }

  return {
    siteSurveys,
    // ... 他のセクション（変更なし）
  };
}
```

**依存関係**: `isStorageConfigured`, `getStorageProvider` を `../storage/index.js` からインポートする必要がある（既に `site-surveys.routes.ts` で使用されているパターン）。

**現況（Task 72.2、2026-10-06。利用者の判断「製品を修正」）**: 上のコード例は設計時点の記述として残す。現在は、署名付き URL を作る処理が `backend/src/utils/site-survey-thumbnail-urls.ts` の `signSiteSurveyThumbnailUrls` に移っている。個別 API（`site-surveys.routes.ts` の `/latest`）と detail-summary（`projects.routes.ts` の `getProjectSections`）の両方がこれを呼ぶ。detail-summary の `latestSurveys` の各要素は `thumbnailUrl` / `thumbnailOriginalUrl` に加えて `annotatedThumbnailUrl` も返し、個別 API と同じデータ構造になる（Requirement 29.6）。ストレージが未設定のときは、3 つの URL をいずれも省かず `null` にする（`NULL_SITE_SURVEY_THUMBNAIL_URLS`。Requirement 30.3）。

---

### Component 31: パンくずナビゲーション更新（Requirement 21 AC14-17, Requirement 31）

**Requirements Coverage**: 21.14, 21.15, 21.16, 21.17, 31.1, 31.2, 31.3, 31.4

#### 設計

**変更対象ファイル**:
- `frontend/src/pages/ProjectDetailPage.tsx`
- `frontend/src/pages/ProjectListPage.tsx`
- `frontend/src/pages/ProjectCreatePage.tsx`
- `frontend/src/pages/ProjectEditPage.tsx`

**変更内容**: 全プロジェクトページのBreadcrumbコンポーネントで第2階層のラベルを「プロジェクト」→「プロジェクト一覧」に統一する。

```tsx
// 1. ProjectListPage.tsx（R21 AC14）
// 変更前:
{ label: 'プロジェクト' }
// 変更後:
{ label: 'プロジェクト一覧' }

// 2. ProjectDetailPage.tsx（R31.1-31.4）
// 変更前:
<Breadcrumb
  items={[
    { label: 'ダッシュボード', path: '/' },
    { label: 'プロジェクト', path: '/projects' },
    { label: project.name },
  ]}
/>
// 変更後:
<Breadcrumb
  items={[
    { label: 'ダッシュボード', path: '/' },
    { label: 'プロジェクト一覧', path: '/projects' },
    { label: 'プロジェクト詳細' },
  ]}
/>

// 3. ProjectCreatePage.tsx（R21 AC16）
// 変更前:
{ label: 'プロジェクト', path: '/projects' }
// 変更後:
{ label: 'プロジェクト一覧', path: '/projects' }

// 4. ProjectEditPage.tsx（R21 AC17）
// 変更前:
{ label: 'プロジェクト', path: '/projects' }
// 変更後:
{ label: 'プロジェクト一覧', path: '/projects' }
```

**ポイント**:
- 全4ページで第2階層のラベルを「プロジェクト」→「プロジェクト一覧」に変更
- ProjectDetailPage: 第3階層のラベルを `project.name`（動的）→「プロジェクト詳細」（固定テキスト）に変更（R31.1）
- 第3階層は `path` なしで現在地テキストとして表示される（既存のBreadcrumbコンポーネントの動作）

---

### Component 32: 「一覧に戻る」リンク削除（Requirement 32）

**Requirements Coverage**: 32.1, 32.2

#### 設計

**変更対象ファイル**: `frontend/src/pages/ProjectDetailPage.tsx`

**変更内容**: 以下のJSXブロックを削除する。

```tsx
// 削除対象（`styles.backLink` を用いる `<Link to="/projects">` ブロック）:
<Link to="/projects" style={styles.backLink}>
  ← 一覧に戻る
</Link>
```

また、不要になった `styles.backLink` のスタイル定義も削除する。

---

### Component 33: 基本情報のクリップボードコピー機能（Requirement 33）

**Requirements Coverage**: 33.1, 33.2, 33.3, 33.4, 33.5, 33.6, 33.7, 33.8, 33.9

#### 設計

**変更対象ファイル**: `frontend/src/pages/ProjectDetailPage.tsx`

**新規コンポーネント**: `CopyButton`（ProjectDetailPage.tsx 内のローカルコンポーネント）

**デザインレビュー指摘対応**:
- 既存の `frontend/src/utils/copy-to-clipboard.ts` ユーティリティを活用し、clipboard API非対応時のフォールバック（`document.execCommand`）を含める
- 既存の `frontend/src/components/estimate-request/ClipboardCopyButton.tsx` のアイコンパターン（CopyIcon/CheckIcon）を参考にする
- エラー時にユーザーへのフィードバック（エラー状態表示）を提供する

```tsx
import { copyToClipboard } from '../../utils/copy-to-clipboard';

/**
 * クリップボードコピーボタン（小型アイコンボタン版）
 *
 * 既存の copy-to-clipboard ユーティリティを活用し、
 * clipboard API非対応時のフォールバックとエラーハンドリングを提供する。
 */
function CopyButton({ text }: { text: string }) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'error'>('idle');

  const handleCopy = useCallback(async () => {
    const success = await copyToClipboard(text);
    if (success) {
      setStatus('copied');
      setTimeout(() => setStatus('idle'), 2000);
    } else {
      setStatus('error');
      setTimeout(() => setStatus('idle'), 2000);
    }
  }, [text]);

  const color = status === 'copied' ? '#16a34a' : status === 'error' ? '#dc2626' : '#6b7280';
  const feedbackText = status === 'copied' ? 'コピーしました' : status === 'error' ? 'コピーに失敗しました' : null;

  return (
    <button
      type="button"
      onClick={handleCopy}
      title="コピー"
      aria-label={`${text}をコピー`}
      style={{
        background: 'none',
        border: 'none',
        cursor: 'pointer',
        padding: '4px',
        color,
        display: 'inline-flex',
        alignItems: 'center',
        marginLeft: '4px',
      }}
    >
      {status === 'copied' ? (
        // チェックマークアイコン
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <polyline points="20 6 9 17 4 12" />
        </svg>
      ) : (
        // クリップボードアイコン
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
          <path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" />
        </svg>
      )}
      {feedbackText && <span style={{ fontSize: '12px', marginLeft: '4px' }}>{feedbackText}</span>}
    </button>
  );
}
```

**基本情報セクションでの使用**:

```tsx
{/* プロジェクト名 */}
<div style={styles.field}>
  <div style={styles.fieldLabel}>プロジェクト名</div>
  <div style={{ ...styles.fieldValue, display: 'flex', alignItems: 'center' }}>
    {project.name}
    <CopyButton text={project.name} />
  </div>
</div>

{/* 顧客名 */}
<div style={styles.field}>
  <div style={styles.fieldLabel}>顧客名</div>
  <div style={{ ...styles.fieldValue, display: 'flex', alignItems: 'center' }}>
    {project.tradingPartner?.name ?? '-'}
    {project.tradingPartner?.name && <CopyButton text={project.tradingPartner.name} />}
  </div>
</div>

{/* 現場住所 */}
<div style={styles.field}>
  <div style={styles.fieldLabel}>現場住所</div>
  <div style={{ ...styles.fieldValue, display: 'flex', alignItems: 'center' }}>
    {project.siteAddress || '-'}
    {project.siteAddress && <CopyButton text={project.siteAddress} />}
  </div>
</div>
```

---

### Component 34: 基本情報の日時フィールド非表示（Requirement 34）

**Requirements Coverage**: 34.1, 34.2

#### 設計

**変更対象ファイル**: `frontend/src/pages/ProjectDetailPage.tsx`

**変更内容**: 基本情報セクションから以下の2ブロックを削除する。

```tsx
// 削除対象1（作成日時フィールド）:
<div style={styles.field}>
  <div style={styles.fieldLabel}>作成日時</div>
  <div style={styles.fieldValue}>{formatDate(project.createdAt)}</div>
</div>

// 削除対象2（更新日時フィールド）:
<div style={styles.field}>
  <div style={styles.fieldLabel}>更新日時</div>
  <div style={styles.fieldValue}>{formatDate(project.updatedAt)}</div>
</div>
```

---

### Component 35: ステータス変更履歴の表示制限と全件表示ダイアログ（Requirement 35）

**Requirements Coverage**: 35.1, 35.2, 35.3, 35.4, 35.5, 35.6, 35.7, 35.8

#### 設計

**変更対象ファイル**: `frontend/src/components/projects/StatusTransitionUI.tsx`

**変更内容**: ステータス変更履歴セクションを以下のように変更する。

1. 履歴表示を `statusHistory.slice(0, 3)` で直近3件に制限する
2. 4件以上の場合に「すべての履歴を表示」リンクを追加する
3. 全件表示用のモーダルダイアログを追加する

```tsx
// StatusTransitionUI コンポーネント内に状態追加
const [isHistoryDialogOpen, setIsHistoryDialogOpen] = useState(false);

// 表示用の履歴（直近3件）
const displayedHistory = statusHistory.slice(0, 3);
const hasMoreHistory = statusHistory.length > 3;

// ステータス変更履歴セクション:
{/* 変更後の履歴リスト */}
<ul style={styles.historyList}>
  {displayedHistory.map((history) => {
    // 既存のレンダリングロジック（変更なし）
  })}
</ul>

{/* 全件表示リンク */}
{hasMoreHistory && (
  <button
    type="button"
    onClick={() => setIsHistoryDialogOpen(true)}
    style={{
      background: 'none',
      border: 'none',
      color: '#2563eb',
      cursor: 'pointer',
      fontSize: '14px',
      padding: '8px 0',
      fontWeight: 500,
    }}
  >
    すべての履歴を表示（全{statusHistory.length}件）
  </button>
)}

{/* 全件表示ダイアログ */}
{isHistoryDialogOpen && (
  <StatusHistoryDialog
    statusHistory={statusHistory}
    projectId={projectId}
    onClose={() => setIsHistoryDialogOpen(false)}
  />
)}
```

**新規コンポーネント**: `StatusHistoryDialog`（StatusTransitionUI.tsx 内のローカルコンポーネント）

**デザインレビュー指摘対応**:
- 既存の `FocusManager` コンポーネント（`frontend/src/components/FocusManager.tsx`）を使用する
- コードベースの全ダイアログ（`BackwardReasonDialog`, `DeleteConfirmationDialog` 等）と同一のパターンを採用
- FocusManagerがフォーカストラップ、Escapeキーでのクローズ、オーバーレイ管理を一括提供
- 同ファイル内の `BackwardReasonDialog` と実装パターンを統一

```tsx
import FocusManager from '../FocusManager';

/**
 * ステータス変更履歴の全件表示ダイアログ
 *
 * FocusManagerラッパーを使用し、フォーカストラップ・Escapeキー・
 * オーバーレイクリックによるクローズをサポートする。
 * BackwardReasonDialogと同一のアクセシビリティパターンを採用。
 */
function StatusHistoryDialog({
  isOpen,
  statusHistory,
  projectId,
  onClose,
}: {
  isOpen: boolean;
  statusHistory: StatusHistoryResponse[];
  projectId: string;
  onClose: () => void;
}) {
  if (!isOpen) return null;

  return (
    <FocusManager onClose={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={`history-dialog-title-${projectId}`}
        style={{
          backgroundColor: '#ffffff',
          borderRadius: '12px',
          padding: '24px',
          maxWidth: '640px',
          width: '90%',
          maxHeight: '80vh',
          overflow: 'auto',
        }}
      >
        <div style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: '16px',
        }}>
          <h3 id={`history-dialog-title-${projectId}`} style={{ margin: 0, fontSize: '18px' }}>
            ステータス変更履歴（全{statusHistory.length}件）
          </h3>
          <button type="button" onClick={onClose} aria-label="閉じる" style={{
            background: 'none', border: 'none', cursor: 'pointer',
            fontSize: '20px', color: '#6b7280', padding: '4px',
          }}>
            ✕
          </button>
        </div>
        <ul style={styles.historyList}>
          {statusHistory.map((history) => {
            // 既存の履歴アイテムレンダリングロジックを再利用
            // （HistoryItem サブコンポーネントとして切り出し）
          })}
        </ul>
        <div style={{ textAlign: 'right', marginTop: '16px' }}>
          <button type="button" onClick={onClose} style={{
            padding: '8px 16px',
            backgroundColor: '#e5e7eb',
            border: 'none',
            borderRadius: '6px',
            cursor: 'pointer',
            fontSize: '14px',
          }}>
            閉じる
          </button>
        </div>
      </div>
    </FocusManager>
  );
}
```

**呼び出し側の変更**:
```tsx
{/* 全件表示ダイアログ - isOpen propsで制御 */}
<StatusHistoryDialog
  isOpen={isHistoryDialogOpen}
  statusHistory={statusHistory}
  projectId={projectId}
  onClose={() => setIsHistoryDialogOpen(false)}
/>
```

**リファクタリング**: 履歴アイテムのレンダリングロジックを `HistoryItem` サブコンポーネントとして切り出し、メインの履歴リストとダイアログ内の両方で再利用する。

---

### 影響範囲サマリー

| ファイル | 変更内容 | Requirements |
|----------|----------|-------------|
| `backend/src/routes/projects.routes.ts` | `getProjectSections()` にサムネイルURL変換ロジック追加 | 30 |
| `frontend/src/pages/ProjectDetailPage.tsx` | パンくず更新、「一覧に戻る」削除、コピーボタン追加、日時フィールド削除 | 31, 32, 33, 34 |
| `frontend/src/components/projects/StatusTransitionUI.tsx` | 履歴表示3件制限、全件表示ダイアログ追加 | 35 |

### テスト方針

| テスト対象 | テスト種別 | ファイル |
|------------|-----------|---------|
| サムネイルURL変換 | 単体テスト | `backend/src/__tests__/unit/routes/projects.routes.test.ts` |
| パンくず更新 | 単体テスト | `frontend/src/__tests__/pages/ProjectDetailPage.test.tsx` |
| コピーボタン | 単体テスト | `frontend/src/__tests__/pages/ProjectDetailPage.test.tsx` |
| 日時フィールド非表示 | 単体テスト | `frontend/src/__tests__/pages/ProjectDetailPage.test.tsx` |
| 履歴表示制限 | 単体テスト | `frontend/src/__tests__/components/projects/StatusTransitionUI.test.tsx` |
| 全件表示ダイアログ | 単体テスト | `frontend/src/__tests__/components/projects/StatusTransitionUI.test.tsx` |

---

### 差分設計（2026-03-13要件更新）: 契約書セクション追加（Requirement 36, 37）

#### 概要

プロジェクト詳細画面に契約書セクションを追加する。見積書セクション（EstimateSectionCard）と同様のUIパターンを使用し、契約書一覧画面・契約書詳細画面への遷移を提供する。また、detail-summary APIに契約書サマリーを統合し、API呼び出し効率を維持する。

#### 変更箇所

| ファイル | 変更内容 | Requirements |
|----------|----------|-------------|
| `frontend/src/components/projects/ContractSectionCard.tsx` | 契約書セクションカードコンポーネント（既存実装済み） | 36 |
| `frontend/src/pages/ProjectDetailPage.tsx` | ContractSectionCard統合、契約書サマリーデータ取得 | 36 |
| `backend/src/routes/projects.routes.ts` | detail-summary APIに契約書セクション統合 | 37 |
| `frontend/src/api/projects.ts` | ProjectDetailSummary型に契約書セクション追加 | 37 |

#### ContractService.findLatestByProjectId インターフェース

```typescript
/**
 * プロジェクトに紐づく契約書の直近データとカウントを取得する。
 * EstimateService.findLatestByProjectId と同一パターン。
 *
 * @param projectId - プロジェクトID
 * @returns totalCount（論理削除除く全件数）と直近3件の契約書サマリー
 */
async findLatestByProjectId(projectId: string): Promise<{
  totalCount: number;
  latestContracts: ContractSectionItem[];
}>;
```

- **取得件数**: 3件（他セクションと統一）
- **ソート順**: `createdAt DESC`（作成日時の降順）
- **フィルタ**: `deletedAt IS NULL`（論理削除除外）
- **実装パターン**: `Promise.all([prisma.contract.count(...), prisma.contract.findMany(...)])` による並列実行

#### detail-summary APIレスポンス拡張

```typescript
interface ProjectDetailSummary {
  project: ProjectDetail;
  statusHistory: StatusHistoryItem[];
  sections: {
    siteSurveys: ProjectSurveySummary;
    quantityTables: ProjectQuantityTableSummary;
    itemizedStatements: ProjectItemizedStatementSummary;
    estimateRequests: ProjectEstimateRequestSummary;
    estimates: EstimateSummary;
    contracts: {  // 新規追加
      totalCount: number;
      latestContracts: ContractSectionItem[];
    };
  };
}

interface ContractSectionItem {
  id: string;
  contractType: 'NEW' | 'AMENDMENT';
  contractDate: string;
  status: 'BEFORE_CONTRACT' | 'CONTRACTED';
  contractAmount: number;
  createdAt: string;
}
```

#### テスト方針

| テスト対象 | テスト種別 | ファイル |
|------------|-----------|---------|
| 契約書セクションカード | 単体テスト | `frontend/src/__tests__/components/projects/ContractSectionCard.test.tsx` |
| detail-summary API契約書統合 | 単体テスト | `backend/src/__tests__/unit/routes/projects.routes.test.ts` |
| 契約書セクション遷移 | E2Eテスト | `e2e/specs/project-contract-navigation.spec.ts` |

### 差分設計（2026-03-14要件更新）: 工程表セクション追加（Requirement 38, 39）

#### 概要

プロジェクト詳細画面に工程表セクションを追加する。契約書セクション（ContractSectionCard）と同様のUIパターンを使用し、工程表一覧画面・工程表詳細画面への遷移を提供する。また、detail-summary APIに工程表サマリーを統合し、API呼び出し効率を維持する。

#### 変更箇所

| ファイル | 変更内容 | Requirements |
|----------|----------|-------------|
| `frontend/src/components/projects/ScheduleSectionCard.tsx` | 工程表セクションカードコンポーネント新規作成 | 38 |
| `frontend/src/pages/ProjectDetailPage.tsx` | ScheduleSectionCard統合、工程表サマリーデータ取得 | 38 |
| `backend/src/services/schedule.service.ts` | findLatestByProjectIdメソッド追加 | 39 |
| `backend/src/routes/projects.routes.ts` | detail-summary APIに工程表セクション統合 | 39 |
| `frontend/src/api/projects.ts` | ProjectDetailSummary型に工程表セクション追加 | 39 |

#### ScheduleService.findLatestByProjectId インターフェース

```typescript
/**
 * プロジェクトに紐づく工程表の直近データとカウントを取得する。
 * ContractService.findLatestByProjectId と同一パターン。
 *
 * @param projectId - プロジェクトID
 * @returns totalCount（論理削除除く全件数）と直近3件の工程表サマリー
 */
async findLatestByProjectId(projectId: string): Promise<{
  totalCount: number;
  latestSchedules: ScheduleSectionItem[];
}>;
```

- **取得件数**: 3件（他セクションと統一）
- **ソート順**: `updatedAt DESC`（更新日時の降順）
- **フィルタ**: `deletedAt IS NULL`（論理削除除外）
- **実装パターン**: `Promise.all([prisma.constructionSchedule.count(...), prisma.constructionSchedule.findMany(...)])` による並列実行
- **工程項目数**: `_count.items` で取得

#### detail-summary APIレスポンス拡張

```typescript
interface ProjectDetailSummary {
  project: ProjectDetail;
  statusHistory: StatusHistoryItem[];
  sections: {
    siteSurveys: ProjectSurveySummary;
    quantityTables: ProjectQuantityTableSummary;
    itemizedStatements: ProjectItemizedStatementSummary;
    estimateRequests: ProjectEstimateRequestSummary;
    estimates: EstimateSummary;
    contracts: {
      totalCount: number;
      latestContracts: ContractSectionItem[];
    };
    schedules: {  // 新規追加
      totalCount: number;
      latestSchedules: ScheduleSectionItem[];
    };
  };
}

interface ScheduleSectionItem {
  id: string;
  name: string;
  updatedAt: string;
  itemCount: number;
}
```

#### ScheduleSectionCard コンポーネント設計

| Field | Detail |
|-------|--------|
| Intent | プロジェクト詳細画面に工程表セクションを表示（直近カード・総数・新規作成・一覧リンク・スケルトンローダー） |
| Requirements | 38.1, 38.2, 38.3, 38.4, 38.5, 38.6, 38.7, 38.8, 38.9, 38.10, 38.11, 38.12, 38.13 |
| Owner / Reviewers | Frontend Team |

**Responsibilities & Constraints**
- 契約書セクションの下に工程表セクションを表示（38.1）
- セクションタイトル「工程表」を表示（38.2）
- 工程表の総数を表示（38.3）
- 直近の工程表をカード形式で表示（38.4）
- カードに工程表名、更新日時、工程項目数を表示（38.5）
- カードクリックで工程表詳細画面に遷移（38.6）
- 「すべて見る」リンク表示（38.7）、クリックで工程表一覧画面に遷移（38.8）
- 新規作成ボタン表示（38.9）、クリックで工程表作成画面に遷移（38.10）
- 工程表がない場合「工程表はまだありません」メッセージと新規作成ボタン表示（38.11）
- ローディング中はスケルトンローダー表示（38.12）
- 契約書セクションと同様のスタイル使用（38.13）

**Dependencies**
- Inbound: ProjectDetailPage — セクション表示 (P0)
- Outbound: react-router-dom — 画面遷移 (P0)

**Implementation Notes**
- props: `{ projectId, totalCount, latestSchedules, isLoading }`
- 遷移先URL:
  - 工程表詳細: `/schedules/{scheduleId}`
  - 工程表一覧: `/projects/{projectId}/schedules`
  - 工程表新規作成: `/projects/{projectId}/schedules/new`

#### テスト方針

| テスト対象 | テスト種別 | ファイル |
|------------|-----------|---------|
| 工程表セクションカード | 単体テスト | `frontend/src/__tests__/components/projects/ScheduleSectionCard.test.tsx` |
| detail-summary API工程表統合 | 単体テスト | `backend/src/__tests__/unit/routes/projects.routes.test.ts` |
| 工程表セクション遷移 | E2Eテスト | `e2e/specs/project-schedule-navigation.spec.ts` |

### 差分設計（2026-03-19要件更新）: 実行予算セクション追加（Requirement 40, 41）

#### 概要

プロジェクト詳細画面に実行予算セクションを追加する。実行予算はプロジェクトに対して1つしか存在しないため、他のセクション（契約書・工程表等の1:N関係）とは異なるUIパターンを使用する。具体的には、「すべて見る」リンクや総数表示は不要で、単一のサマリーカードまたは未作成状態を表示する。また、detail-summary APIに実行予算サマリーを統合し、API呼び出し効率を維持する。

#### 変更箇所

| ファイル | 変更内容 | Requirements |
|----------|----------|-------------|
| `frontend/src/components/projects/ExecutionBudgetSectionCard.tsx` | 既存コンポーネントの修正（props型の調整、空状態メッセージ修正） | 40 |
| `frontend/src/pages/ProjectDetailPage.tsx` | 個別 `getExecutionBudget` フェッチの削除、detail-summary レスポンスからのデータ参照に切り替え | 40 |
| `backend/src/services/execution-budget.service.ts` | `getSummaryByProjectId` メソッド新規追加（既存 `findByProjectId` とは別） | 41 |
| `backend/src/routes/projects.routes.ts` | detail-summary APIに実行予算セクション統合 | 41 |
| `frontend/src/api/projects.ts` | ProjectDetailSummary型に実行予算セクション追加 | 41 |

**注記**: `ExecutionBudgetSectionCard` は execution-budget-management 仕様（Task 8.1/14.1）で既に実装済み。本対応では既存コンポーネントの軽微な修正と、detail-summary API への統合を行う。

#### ExecutionBudgetService.getSummaryByProjectId インターフェース

```typescript
/**
 * プロジェクトに紐づく実行予算のサマリーを取得する（detail-summary API用の軽量メソッド）。
 * 実行予算はプロジェクトに対して1つのみ存在する（1:1関係）。
 * 他セクション（findLatestByProjectId）と異なり、配列ではなくオブジェクトまたはnullを返す。
 *
 * 既存の findByProjectId（基本情報のみ返却）とは別に、
 * サマリー表示に必要な集計データを含むメソッドとして新規追加する。
 *
 * @param projectId - プロジェクトID
 * @returns 実行予算サマリーまたはnull（未作成時）
 */
async getSummaryByProjectId(projectId: string): Promise<ExecutionBudgetSectionItem | null>;
```

- **取得件数**: 1件（1:1関係のため）
- **フィルタ**: `deletedAt IS NULL`（論理削除除外）
- **関連データ**: 契約書名（`contract.name`経由）、契約金額、実行金額合計（集計計算）
- **利益見込額**: 契約金額 − 実行金額合計（算出値）
- **発注進捗率**: 発注済み項目数 / 全項目数（算出値）
- **既存メソッドとの関係**: `findByProjectId` は `{ id, projectId, contractId }` のみ返却する軽量メソッドとして維持。`getSummaryByProjectId` はフロントエンド表示に必要な集計データを含む

#### detail-summary APIレスポンス拡張

```typescript
interface ProjectDetailSummary {
  project: ProjectDetail;
  statusHistory: StatusHistoryItem[];
  sections: {
    siteSurveys: ProjectSurveySummary;
    quantityTables: ProjectQuantityTableSummary;
    itemizedStatements: ProjectItemizedStatementSummary;
    estimateRequests: ProjectEstimateRequestSummary;
    estimates: EstimateSummary;
    contracts: {
      totalCount: number;
      latestContracts: ContractSectionItem[];
    };
    schedules: {
      totalCount: number;
      latestSchedules: ScheduleSectionItem[];
    };
    executionBudget: ExecutionBudgetSectionItem | null;  // 新規追加（1:1関係のためオブジェクトまたはnull）
  };
}

/**
 * detail-summary APIレスポンス用の型。
 * フロントエンド既存型 ExecutionBudgetSectionInfo と互換性を持つ。
 * 金額フィールドは既存コンポーネントに合わせて string 型（フォーマット済み）で返却する。
 */
interface ExecutionBudgetSectionItem {
  id: string;
  contractName: string;
  contractAmount: number;
  createdAt: string;
  executionAmountTotal: string;   // 既存型 ExecutionBudgetSectionInfo に合わせて string
  profitForecast: string;         // 既存型に合わせて string
  orderProgressRate: string;      // 発注進捗率（既存コンポーネントで表示済み）
}
```

#### ExecutionBudgetSectionCard コンポーネント設計

| Field | Detail |
|-------|--------|
| Intent | プロジェクト詳細画面に実行予算セクションを表示（単一サマリーカード・新規作成・スケルトンローダー、1:1関係） |
| Requirements | 40.1, 40.2, 40.3, 40.4, 40.5, 40.6, 40.7, 40.8, 40.9, 40.10 |
| Owner / Reviewers | Frontend Team |

**Responsibilities & Constraints**
- 工程表セクションの下に実行予算セクションを表示（40.1）
- セクションタイトル「実行予算」を表示（40.2）
- 実行予算が存在する場合、サマリーカードを表示（40.3）
- カードに契約書名、契約金額、実行金額合計、利益見込額、発注進捗率、作成日時を表示（40.4）
- カードクリックで実行予算管理画面に遷移（40.5）
- 実行予算が存在しない場合「実行予算はまだありません」メッセージと新規作成ボタン表示（40.6）
- 新規作成ボタンクリックで実行予算作成画面に遷移（40.7）
- ローディング中はスケルトンローダー表示（40.8）
- 「すべて見る」リンクを表示しない（40.9、1:1関係のため）
- 契約書セクションと同様のスタイル使用（40.10）

**Dependencies**
- Inbound: ProjectDetailPage — セクション表示 (P0)
- Outbound: react-router-dom — 画面遷移 (P0)

**Implementation Notes**
- props: `{ projectId, budgetInfo: ExecutionBudgetSectionInfo | null, isLoading }` （既存の `ExecutionBudgetSectionCardProps` を維持）
- 遷移先URL:
  - 実行予算管理: `/projects/{projectId}/execution-budget`
  - 実行予算新規作成: `/projects/{projectId}/execution-budget/new`
- 他のセクションカードとの主な差異:
  - `totalCount` prop なし（1:1関係のため総数表示不要）
  - `latestItems` 配列ではなく単一オブジェクトまたはnull
  - 「すべて見る」リンクなし
- 金額表示: 3桁区切りカンマ付き（例: ¥1,234,567）
- 利益見込額が負の場合は赤色で警告表示

#### テスト方針

| テスト対象 | テスト種別 | ファイル |
|------------|-----------|---------|
| 実行予算セクションカード | 単体テスト | `frontend/src/__tests__/components/projects/ExecutionBudgetSectionCard.test.tsx` |
| detail-summary API実行予算統合 | 単体テスト | `backend/src/__tests__/unit/routes/projects.routes.test.ts` |
| 実行予算セクション遷移 | E2Eテスト | `e2e/specs/project-execution-budget-navigation.spec.ts` |

## Requirements 42-46: 受領見積書のセクションと IPA の是正（2026-11-09 の追加）

### Overview

**Purpose**: プロジェクト詳細画面に受領見積書のセクションを置き、estimate-request の案件の受領見積書の一覧（同 spec の Requirement 43）への入口にする（42・43）。同じ回に、IPA 注意喚起に基づく是正計画 §5.3 として、プロジェクトの画面での閲覧範囲外の表示を揃え（44）、担当者の変更で自分が閲覧範囲から外れるときに保存の前に確かめ（45）、論理削除したプロジェクトを 90 日保持した後に関連データとストレージのファイルと共に完全に削除する（46）。既存の 9.5・9.6（関連データの警告）・28.1（見積書セクションの位置）を改訂に合わせて実装する（roadmap の実施順 3）。

**Users**: 見積担当者（受領見積書の確認と登録への移動）、営業担当者・工事担当者（担当者の変更）、プロジェクトを削除する利用者、システム管理者（完全削除の記録の確認）。

**Impact（既存前提の是正。2026-11-09 の調べもの〔読むだけ。HEAD `be72c627`〕）**:

1. プロジェクト詳細画面は detail-summary の一括取得で各セクションを描くが、受領見積書のデータを含まない。受領見積書の一覧の経路（`GET /api/projects/:projectId/quotations`）は配列だけを返し、件数と直近の取得の部品を持たない。受領見積書の登録・編集・削除の経路は `estimate_request:update` を求める（estimate-request の design の D3 が 10.2・43.11 の「作成・編集・削除の権限」をこの権限で読む）
2. 閲覧範囲外・不在・論理削除済みのプロジェクトの詳細画面は汎用の 404 の画面（「404 - ページが見つかりません」）へ移り、編集画面はその場に「プロジェクトが見つかりません」と一覧への戻るリンクを出す。二つの画面の表示が揃っておらず、詳細画面は 21.13 の表示を満たさない。21.13 の E2E は `test.fail()` の印で失敗を予期している
3. 編集画面の保存は成功すると常に詳細画面へ移る。自分を担当者から外して閲覧範囲の外へ出ると 404 の画面になる。編集フォームは工事担当者を空にしても `undefined` を送り、サーバーは `null` のときだけ紐づけを外すため、工事担当者を空にする変更が保存されない
4. 削除確認ダイアログは関連データの警告の表示を持つが、詳細画面は関連データの有無を常に「無し」で渡し、関連データの件数の部品（`ProjectService.getRelatedCounts`）は常に 0 を返す。経路も無い
5. プロジェクトの論理削除は削除の印を付けるだけで、関連データとストレージのファイルは残り続ける。完全に削除する処理は無い。関連データの各機能の閲覧範囲の判定（`ProjectScopeService.evaluateProjectAccess`）は論理削除されたプロジェクトを「存在しない」と判定するため、論理削除の後は関連データも ID 指定で 404 になる
6. プロジェクトの木の外部キーは大半が `Cascade` だが、受領見積書の案件（`Restrict`）と、木の中の `Restrict`（実行予算→契約、見積依頼→内訳書、見積依頼の項目→内訳書の項目、発注の項目・出来高の項目→実行予算の項目）がある。ストレージのキーはプロジェクトの単位の接頭辞を持たず（現場調査・アルバム・見積依頼の ID ごと）、ストレージの部品は一覧も一括削除も持たない。削除できないキーの削除は失敗せず何もしない

### Goals
- プロジェクト詳細画面から受領見積書の件数・直近・一覧・登録へ移れる
- 閲覧範囲外・不在・論理削除済みのプロジェクトの詳細・編集画面が同じ表示になる
- 自分を担当者から外す保存は確認を経て一覧へ移り、工事担当者を空にする変更が保存される
- 論理削除したプロジェクトは関連データの件数を示して確かめ、90 日の後に関連データとファイルと共に完全に削除され、記録が残る

### Non-Goals
- 受領見積書の一覧画面・登録フォームそのもの（estimate-request の Requirement 43）
- 論理削除されていないプロジェクトの配下で個別に論理削除された現場調査・工事写真のアルバムのファイルの扱い（是正計画 §5.2・§5.4）
- 論理削除したプロジェクトを元に戻す画面、保持期間の設定の画面
- 実行予算セクションと工程表セクションの並び（40.1 と画面の並びの食い違い。本章の境界の外として research.md に記録する）

### Boundary Commitments

#### This Spec Owns
- プロジェクト詳細画面の受領見積書セクションと、detail-summary の受領見積書のデータ（42・43）
- プロジェクトの詳細画面・編集画面での不在の表示（44）と、担当者の変更の確認と遷移（45）
- 関連データの件数の経路と削除確認ダイアログの警告・保持期間の表示（9.5・46.4）
- 論理削除したプロジェクトの完全削除の処理と定期処理の定義、完全削除の監査の種別（46）

#### Out of Boundary
- 閲覧範囲の判定の規則と拒否の記録（user-authentication の要件39）。本章は判定の結果を表示に使うだけで、判定を変えない
- 定期処理の仕組み（user-authentication が持つ scheduled-job-runner）。本章は処理を一つ登録するだけ
- 受領見積書の一覧画面の権限・表示（estimate-request の 43.11・43.13）。本章は一覧画面に「登録フォームを開いて表示する」入口を一つ足すだけ
- 監査ログの保持・アーカイブ（user-authentication の要件41）

#### Allowed Dependencies
- `ProjectScopeService`（判定の結果と全案件の閲覧権限の有無）、`getSharedRBACService().hasPermission`（受領見積書の閲覧権限の有無）
- `ReceivedQuotationService`（件数と直近の取得の部品を足す）
- `StorageProvider.delete`、`AuditLogService.createLog`、scheduled-job-runner の `createScheduledJobDefinitions`
- 画面の `usePermission`・`useAuth`・`useToast`・`FocusManager`・`ResourceNotFound`

#### Revalidation Triggers
- プロジェクトの木に外部キーを持つモデルが増えた・`onDelete` が変わった（完全削除の順と件数の数え方を見直す）
- ストレージのファイルの列が増えた（完全削除のファイルの集め方を見直す）
- 受領見積書の登録の権限（D3 の読み）が変わった（新規登録のボタンの出し分けを見直す）
- 閲覧範囲の判定の規則（要件39）が変わった（45 の確認の条件を見直す）

### Architecture

```mermaid
graph TB
  subgraph Frontend
    PDP[ProjectDetailPage] --> RQS[ReceivedQuotationSectionCard]
    PDP --> DCD[DeleteConfirmationDialog]
    PEP[ProjectEditPage] --> ASR[AssigneeSelfRemovalDialog]
    RQS --> PRQ[ProjectReceivedQuotationListPage]
  end
  subgraph Backend
    DSR[detail-summary route] --> RQSvc[ReceivedQuotationService]
    RCR[related-counts route] --> PSvc[ProjectService]
    Job[SoftDeletedProjectPurgeJob] --> Purge[ProjectPurgeService]
    Purge --> Storage[StorageProvider]
    Purge --> Audit[AuditLogService]
  end
  PDP --> DSR
  PDP --> RCR
```

### Technology Stack
新しい依存は持たない。定期処理は既存の Bull の `scheduled-jobs`（Asia/Tokyo の 5 項目の cron）に一つ足す。

### File Structure Plan

#### Directory Structure
```
backend/src/
├── routes/projects.routes.ts                        # detail-summary の受領見積書、関連データの件数の経路（変更）
├── services/project.service.ts                      # getRelatedCounts の実装（変更）
├── services/received-quotation.service.ts           # findLatestByProjectId（件数と直近）（変更）
├── services/project-purge.service.ts                # 論理削除したプロジェクトの完全削除（新設）
├── jobs/soft-deleted-project-purge.job.ts           # 定期処理の本体（新設）
├── jobs/scheduled-job-runner.ts                     # 定期処理の登録（変更）
└── types/audit-log.types.ts                         # PROJECT_PURGED（変更）
frontend/src/
├── api/projects.ts                                  # 受領見積書のデータの型、関連データの件数の取得（変更）
├── types/project.types.ts                           # ProjectDetail の createdById（変更）
├── pages/ProjectDetailPage.tsx                      # セクションの配置・不在の表示・関連データの件数（変更）
├── pages/ProjectEditPage.tsx                        # 確認・遷移（変更）
├── pages/ProjectReceivedQuotationListPage.tsx       # 遷移の状態で登録フォームを開く（変更）
├── components/projects/ReceivedQuotationSectionCard.tsx   # 受領見積書セクション（新設）
├── components/projects/AssigneeSelfRemovalDialog.tsx      # 自分が外れるときの確認（新設）
├── components/projects/DeleteConfirmationDialog.tsx       # 種類ごとの件数・保持期間の表示（変更）
├── components/projects/ProjectForm.tsx              # 工事担当者を空にしたら null を送る（変更）
├── hooks/useToast.ts、components/ToastProvider.tsx  # projectUpdatedWithoutAccess（変更）
└── types/audit-log.types.ts、utils/audit-log-actions.ts   # PROJECT_PURGED のラベル（変更）
```

#### Modified Files
- e2e/specs/projects/project-navigation.spec.ts — 21.13 の `test.fail()` を外し、「プロジェクトが見つかりません」と一覧への戻るリンクを主張する
- e2e/specs/projects/project-access-scope.spec.ts — 詳細画面の不在の主張を汎用の 404 の画面から「プロジェクトが見つかりません」の表示へ追随させる（主張は消さない）
- e2e/specs/projects/project-crud.spec.ts — 9.5・9.6 の E2E を関連データのあるプロジェクトで警告と件数を確かめる形へ改める

### System Flows

**完全削除（46.5〜46.7）**

```mermaid
sequenceDiagram
  participant Job as SoftDeletedProjectPurgeJob
  participant Svc as ProjectPurgeService
  participant DB
  participant St as StorageProvider
  Job->>Svc: purgeExpired(now)
  Svc->>DB: deletedAt が now-90日 より前のプロジェクト（最大 20 件）
  loop プロジェクトごと
    Svc->>DB: ファイルのキーと種類ごとの件数を集める
    Svc->>St: キーを 1 件ずつ delete
    alt 一つでも失敗
      Svc-->>Job: failed に入れ、DB は消さない
    else すべて成功
      Svc->>DB: トランザクションで葉から削除し、PROJECT_PURGED を記録
    end
  end
  Svc-->>Job: purged・failed・remaining
```

ファイルを先に消し、DB を後に消す。ファイルの削除が失敗すれば DB は残り、次の回にやり直す（46.7）。ファイルを消した後に DB の削除が失敗しても、次の回は既に無いキーの削除が何もせず成功し、DB の削除をやり直す（どちらの順で止まっても次の回で完了する）。

### Requirements Traceability

| Requirement | Summary | Components | Interfaces | Flows |
|-------------|---------|------------|------------|-------|
| 42.1, 42.2 | 受領見積書セクションの配置と権限による出し分け | ProjectDetailPage | `GET /api/projects/:id/detail-summary` | - |
| 42.3, 42.4, 42.5, 42.6, 42.13, 42.14 | 見出し・総数・カード・ロード中・スタイル | ReceivedQuotationSectionCard | `GET /api/projects/:id/detail-summary` | - |
| 42.7, 42.8, 42.9, 42.10, 42.11, 42.12 | カード・すべて見る・新規登録・空の表示 | ReceivedQuotationSectionCard, ProjectReceivedQuotationListPage | - | - |
| 28.1 | 見積書セクションの位置 | ProjectDetailPage | - | - |
| 43.1, 43.2, 43.3, 43.4, 43.5 | detail-summary の受領見積書のデータ | ProjectsRoutes, ReceivedQuotationService | `GET /api/projects/:id/detail-summary` | - |
| 44.1 | 一覧・件数に閲覧範囲外を含めない | ProjectsRoutes | `GET /api/projects`、`GET /api/projects/status-counts` | - |
| 44.2, 44.3, 44.4 | 詳細・編集の不在の表示 | ProjectDetailPage, ProjectEditPage | `GET /api/projects/:id/detail-summary`、`GET /api/projects/:id` | - |
| 45.1, 45.2 | 自分が外れるときの確認 | ProjectEditPage, AssigneeSelfRemovalDialog | `PUT /api/projects/:id` | - |
| 45.3, 45.4, 45.5 | 保存の後の遷移と通知、確認を経た保存 | ProjectEditPage, ProjectForm | `PUT /api/projects/:id` | - |
| 9.5 | 関連データの種類ごとの件数の警告 | DeleteConfirmationDialog, ProjectDetailPage, ProjectService, ProjectsRoutes | `GET /api/projects/:id/related-counts` | - |
| 9.6 | 関連データを表示・取得の対象から外し、保持期間の後に共に削除 | ProjectPurgeService | 各機能の閲覧範囲の判定 | 完全削除 |
| 46.5 | 1 日 1 回の定期処理 | ProjectPurgeService, SoftDeletedProjectPurgeJob | `createScheduledJobDefinitions` | 完全削除 |
| 46.1, 46.6, 46.7, 46.8, 46.9 | 保持期間・記録・やり直し・導入前の分・監査ログを消さない | ProjectPurgeService | - | 完全削除 |
| 46.2 | 保持期間中の不在の扱い | ProjectDetailPage, ProjectsRoutes | 各機能の閲覧範囲の判定 | - |
| 46.3, 46.4 | 元に戻す手段を持たない・保持期間の表示 | DeleteConfirmationDialog | - | - |

### Components and Interfaces

| Component | Layer | Intent | Req Coverage |
|-----------|-------|--------|--------------|
| ReceivedQuotationSectionCard | UI | 受領見積書の総数・直近・入口 | 42.3, 42.4, 42.5, 42.6, 42.7, 42.8, 42.9, 42.10, 42.11, 42.12, 42.13, 42.14 |
| AssigneeSelfRemovalDialog | UI | 自分が外れるときの確認 | 45.1, 45.2 |
| ProjectPurgeService | Service | 完全削除の本体 | 9.6, 46.1, 46.5, 46.6, 46.7, 46.8, 46.9 |
| SoftDeletedProjectPurgeJob | Job | 1 日 1 回の起動 | 46.5 |

#### ReceivedQuotationSectionCard

| Field | Detail |
|-------|--------|
| Intent | 受領見積書の総数と直近 3 件のカード、「すべて見る」「新規登録」、空・ロード中の表示 |
| Requirements | 42.3, 42.4, 42.5, 42.6, 42.7, 42.8, 42.9, 42.10, 42.11, 42.12, 42.13, 42.14 |

`ScheduleSectionCard` と同じ形（`role="region"`、見出し「受領見積書」、`全{totalCount}件`、骨組み 2 枚、空の表示）。カードとすべて見るは `/projects/:projectId/quotations` へ、新規登録は同じ画面へ遷移の状態 `{ openRegisterForm: true }` を付けて移る。新規登録は `canRegister`（親が `hasPermission('estimate_request:update')` で渡す。D3 の読み）のときだけ出す。提出日・NET 金額の表示は受領見積書の一覧画面と同じ形（日付は年月日、NET 金額は空なら「-」）を本部品の中に持つ。

```typescript
interface ReceivedQuotationSectionItem {
  id: string;
  name: string;
  vendorName: string;
  submittedAt: string;
  netAmount: number | null;
  createdAt: string;
}
interface ReceivedQuotationSectionSummary {
  totalCount: number;
  latestReceivedQuotations: ReceivedQuotationSectionItem[];
}
interface ReceivedQuotationSectionCardProps {
  projectId: string;
  totalCount: number;
  latestReceivedQuotations: ReceivedQuotationSectionItem[];
  isLoading: boolean;
  canRegister: boolean;
}
```

#### AssigneeSelfRemovalDialog

| Field | Detail |
|-------|--------|
| Intent | 保存すると自分が閲覧できなくなることを告げ、「保存する」「キャンセル」を選ばせる |
| Requirements | 45.1, 45.2 |

`DeleteConfirmationDialog` と同じく `FocusManager`（外側のクリックで閉じない、初めのフォーカスはキャンセル）で作る。文言は 45.1 の逐語。

```typescript
interface AssigneeSelfRemovalDialogProps {
  isOpen: boolean;
  isSaving: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}
```

#### ProjectPurgeService

| Field | Detail |
|-------|--------|
| Intent | 論理削除から 90 日を過ぎたプロジェクトのファイルと DB の行を完全に削除し、記録する |
| Requirements | 9.6, 46.1, 46.5, 46.6, 46.7, 46.8, 46.9 |

```typescript
interface ProjectPurgeCounts {
  siteSurveys: number;
  surveyImages: number;
  quantityTables: number;
  itemizedStatements: number;
  estimateRequests: number;
  receivedQuotations: number;
  estimates: number;
  contracts: number;
  schedules: number;
  executionBudgets: number;
  constructionPhotoAlbums: number;
  constructionPhotos: number;
  files: number;
}
interface ProjectPurgeResult {
  purgedProjectIds: string[];
  failedProjectIds: string[];
  remainingCandidates: number;
}
interface ProjectPurgeService {
  purgeExpired(now: Date): Promise<ProjectPurgeResult>;
}
```

- 対象: `deletedAt` が `now` から 90 日（`PROJECT_PURGE_RETENTION_DAYS = 90`）より前のプロジェクト。導入前に論理削除されたものも同じ条件で選ぶ（46.8）。1 回に `deletedAt` の古い順で最大 20 件（`PROJECT_PURGE_BATCH_SIZE`）を処理し、残りの件数を返す
- ファイル: 関連データの側で個別に論理削除されたものを含め、現場調査の画像（原本・サムネイル・注釈つきのサムネイル）、工事写真（原本・サムネイル）、受領見積書のファイル（見積依頼に紐づくものと紐づかないもの）のキーを DB から集め、重複を除いて 1 件ずつ `StorageProvider.delete` する
- DB: 一つのトランザクションで、`Restrict` の外部キーを持つ行を葉から先に消す（出来高の項目→発注の項目→出来高・発注・月次の締め・改定の履歴→実行予算の項目→実行予算、受領見積書、見積依頼の項目・状態の履歴→見積依頼）。その後に `project.delete` で残りを `Cascade` に任せる。同じトランザクションで `PROJECT_PURGED` を記録する
- 記録: `actorId: null`（システム）、`targetType: 'Project'`、`targetId` はプロジェクト ID、`metadata` に論理削除の日時・完全削除の日時・`ProjectPurgeCounts`。プロジェクト名・ファイルのキーは入れない。監査ログは消さない（46.9。監査ログは外部キーを持たず、削除はトリガーが拒む）
- 失敗: ファイルの削除の失敗・DB の削除の失敗は、そのプロジェクトを `failedProjectIds` に入れ、`logger.error`（プロジェクト ID と失敗の段階）を出して次のプロジェクトへ進む。DB は消さない（46.7）

#### SoftDeletedProjectPurgeJob

| Field | Detail |
|-------|--------|
| Intent | `ProjectPurgeService.purgeExpired` を 1 日 1 回起動する |
| Requirements | 46.5 |

`createScheduledJobDefinitions` に `{ name: 'soft-deleted-project-purge', cron: '30 3 * * *', run }` を足す。`inactive-user-deactivation.job.ts` と同じ `createXRun(prisma, createService, clock)` の形で、サービスとストレージを遅延して作る。結果に `failedProjectIds` があっても処理そのものは成功として返し（次の回で再び試す）、全件の失敗の連続は `logger.error` の記録で運用が気づく。

#### その他の部品（変更）
- **ProjectsRoutes**（`backend/src/routes/projects.routes.ts`）: `getProjectSections(projectId, { includeReceivedQuotations })` に引数を足す。ハンドラーが `getSharedRBACService().hasPermission(userId, 'estimate_request:read')` を求めて渡し、偽なら応答に `receivedQuotations` の鍵を含めない（43.4）。真なら `receivedQuotationService.findLatestByProjectId(projectId)` を他のセクションと並べて取り、失敗は `{ totalCount: 0, latestReceivedQuotations: [] }`（43.5）。関連データの件数の経路 `GET /api/projects/:id/related-counts` を `authenticate` → `requirePermission('project:delete')` → 検証 → `requireProjectInScope` で足す（9.5）
- **ReceivedQuotationService**: `findLatestByProjectId(projectId, limit = 3)` を足す。件数と直近の条件は `findByProjectId` の `include: 'all'` と同じ（論理削除されていない受領見積書のうち、見積依頼の無いものと、論理削除されていない見積依頼に紐づくもの）にし、43.3 の一致を保つ。並びは登録日時の新しい順
- **ProjectService**: `getRelatedCounts` を、論理削除されていない関連データの種類ごとの件数（現場調査・数量表・内訳書・見積依頼・受領見積書〔上と同じ条件〕・見積書・契約書・工程表・実行予算・論理削除されていないアルバムの工事写真）を返す実装に替える
- **ProjectDetailPage**（`frontend/src/pages/ProjectDetailPage.tsx`）: 見積依頼セクションと見積書セクションの間に受領見積書セクションを置く（42.1・28.1）。応答に `receivedQuotations` が無ければ描かない（42.2）。ロード中は `hasPermission('estimate_request:read')` のときだけ骨組みを出す。404 は汎用の画面へ移らず、編集画面と同じ `ResourceNotFound`（「プロジェクトが見つかりません」、一覧への戻るリンク）をその場に出す（44.2・44.4・21.13）。削除のボタンで関連データの件数を取得してからダイアログを開き、取得に失敗したら失敗の通知を出してダイアログを開かない
- **DeleteConfirmationDialog**: 件数の型を種類ごとの件数に替え、件数が 1 以上の種類だけを並べる。関連データがあるときは「関連データがあります。本当に削除しますか？」と「削除する」「キャンセル」を出す（9.5）。常に保持期間の文（関連データと共に 90 日後に完全に削除され元に戻せない旨）を出す（46.4）
- **ProjectEditPage**（`frontend/src/pages/ProjectEditPage.tsx`）: 保存の前に、ログインの利用者が作成者でも `project:read_all` の保持者（`usePermission`）でもなく、変更後の営業担当者・工事担当者のどちらでもないときは `AssigneeSelfRemovalDialog` を開く（45.1）。「保存する」で保存し、成功したら `projectUpdatedWithoutAccess()` の通知（45.3 の逐語）を出して `/projects` へ移る。それ以外は従来どおり詳細画面へ（45.4）。404 の表示は今の `ResourceNotFound` のまま（44.3）
- **ProjectForm**（`frontend/src/components/projects/ProjectForm.tsx`）: 編集で工事担当者を空にしたら `constructionPersonId: null` を送る（変更後の担当者の判定と保存を一致させる）
- **ProjectReceivedQuotationListPage**（`frontend/src/pages/ProjectReceivedQuotationListPage.tsx`）: 遷移の状態 `openRegisterForm` を受けたら、一覧の読み込みの成功の後に登録フォームを開き、状態を置き換えて消す（読み込み直しで開き直さない）（42.11）
- **ProjectDetail の型**（`frontend/src/types/project.types.ts`）: サーバーが既に返す `createdById` を型に足す

### Data Models
スキーマと migration は変えない。監査の種別 `PROJECT_PURGED` は文字列の列に入るため DB の変更を要しない（backend と frontend の型・表示のラベル「プロジェクトの完全削除」を足す）。

### 決定

**D1 受領見積書セクションの権限**: セクションの表示は `estimate_request:read`、新規登録のボタンは `estimate_request:update` で出し分ける。42.10・42.12 の「見積依頼の作成権限」は、estimate-request の 43.11 と design の D3 が受領見積書の登録・編集・削除を `estimate_request:update` で読む既存の対応に合わせて読む（`estimate_request:create` だけを持つ利用者にボタンを出すと、押した先の登録が 403 になるため）
**D2 受領見積書のデータの有無**: 閲覧権限の判定はサーバーが行い、権限が無ければ応答に鍵を含めない。画面は応答の鍵の有無で描き分ける（件数を画面の判定だけで隠すと、応答から件数が読めるため。43.4）
**D3 不在の表示**: 詳細画面の 404 を、汎用の 404 の画面への遷移から、編集画面と同じ `ResourceNotFound` のその場の表示に替える。閲覧範囲外・不在・論理削除済みはサーバーが同じ 404 を返すため、画面の表示も一つになる（44.4）。403 の遷移は変えない
**D4 自分が外れるかの判定**: 画面で判定する（作成者の ID・`project:read_all` の有無・変更後の担当者）。サーバーの判定（要件39.1）と同じ材料であり、保存前の確認のためにサーバーへ問い合わせを増やさない。管理者（`*:*`）は `project:read_all` を含むため確認を出さない
**D5 関連データの件数**: 削除のボタンを押したときに専用の経路で取る。detail-summary の件数は権限で受領見積書を隠し、実行予算は件数を持たないため流用しない。削除できる利用者には全種類の件数を示す（消すデータを知らせるため）
**D6 完全削除の順**: ファイル→DB の順で、ファイルが一つでも消せなければ DB を残す。DB は一つのトランザクションで `Restrict` の行を葉から消してから `project.delete` で残りを `Cascade` に任せる（`Restrict` は即時に検査され、連鎖の順に依存させないため）
**D7 1 回の件数**: 最大 20 件。1 件で数百のファイルを持ちうるため、1 回の所要と R2 の要求を抑え、残りは翌日以降に回す（保持期間を数日超えて消えることがある）
**D8 監査の中身**: 件数と日時だけを入れ、プロジェクト名・ファイルのキーを入れない（完全削除の後に名前を残さないため。論理削除の時点の `PROJECT_DELETED` は名前を含み、要件41 の保持に従う）

### Error Handling
- detail-summary の受領見積書の取得の失敗は、そのセクションを 0 件として返し、他のセクションを妨げない（43.5）
- 関連データの件数の取得の失敗は、画面に失敗の通知を出し、ダイアログを開かない（件数を示さずに消させない）
- 完全削除のファイル・DB の失敗は、そのプロジェクトを残して記録し、次のプロジェクトへ進む（46.7）。キーの欠落は失敗としない
- 担当者の変更の保存の失敗（409 の重複・競合など）は従来の表示のまま、確認ダイアログを閉じて編集画面に留まる

### Testing Strategy
- **単体（backend）**: `ProjectPurgeService` で、90 日の境界（89 日は対象外・90 日を過ぎたものは対象）、件数の上限、ファイルの削除の失敗で DB を消さないこと、DB の失敗の記録、監査の中身（件数と日時、名前とキーを含まない）を主張する。`findLatestByProjectId` の条件と件数、`getRelatedCounts` の種類ごとの件数、detail-summary の権限による鍵の有無と失敗の既定値を主張する。所在は次のファイル
  backend/src/__tests__/unit/services/project-purge.service.test.ts（新設）
  backend/src/__tests__/unit/jobs/soft-deleted-project-purge.job.test.ts（新設）
  `backend/src/__tests__/unit/services/project.service.test.ts`
- **統合（backend）**: 実際の DB とローカルのストレージで、`Restrict` を持つ全種類の関連データ（受領見積書の両方の文脈・実行予算の発注と出来高・内訳書を参照する見積依頼）とファイルを持つプロジェクトを論理削除の日時を 91 日前にして作り、完全削除の後に行もファイルも残らず `PROJECT_PURGED` が一件あることを主張する。89 日前のものと論理削除されていないものが残ること、ファイルの削除が失敗したときに行が残り、次の実行で消えることも主張する。新設のファイルは backend/src/__tests__/integration/project-purge.integration.test.ts
- **単体（frontend）**: `ReceivedQuotationSectionCard`（総数・カード・空・骨組み・新規登録の出し分け・遷移の状態）、`AssigneeSelfRemovalDialog`、`DeleteConfirmationDialog`（種類ごとの件数・逐語・保持期間の文）、`ProjectDetailPage`（セクションの位置と権限・404 のその場の表示）、`ProjectEditPage`（確認の条件の組み合わせ・遷移・通知）、`ProjectReceivedQuotationListPage`（遷移の状態でフォームを開く）。新しい部品は stories も足す（Storybook の被覆）
- **E2E**: 受領見積書セクション（件数が一覧の画面と一致する、カード・すべて見る・新規登録で一覧へ移りフォームが開く、権限の無い利用者に出ない）、閲覧範囲外・不在・論理削除済みの詳細・編集の表示が同じであること、自分を担当者から外す保存の確認・キャンセル・一覧への遷移と通知、関連データのあるプロジェクトの削除の警告と件数・保持期間の文、論理削除の後に関連データの詳細の URL が見つからない表示になること。新しいファイルは e2e/specs/projects/project-received-quotation-section.spec.ts と e2e/specs/projects/project-assignee-self-removal.spec.ts。既存の 3 本は File Structure Plan の Modified Files のとおり追随させる
- **E2E で確かめないもの**: 46.1・46.5〜46.9（定期処理は E2E の環境で登録されない）と 46.3（元に戻す手段が無いこと）、43.5（取得の失敗）。実装のタスクで除外の台帳へ代替の検証（上の統合・単体）つきで登録する
- 関門: 45.1・45.3・9.5 の逐語を実装に入れて `check:criterion-literals` を通す。被覆の印と除外を足したら `check:req-coverage`・`check:req-exclusions`・`check:design-measurement-freshness` を名指しで流す
- 挙動の変更（不在の表示・確認・件数・完全削除）は RED → GREEN で進める

### Security Considerations
- 受領見積書の件数は閲覧権限の無い利用者の応答に含めない（43.4）
- 不在の表示は閲覧範囲外・不在・論理削除済みで同じにし、存在をうかがわせない（44.4）
- 関連データの件数の経路は閲覧範囲の判定と削除の権限を経る
- 完全削除の記録にプロジェクト名とファイルのキーを入れない（D8）。完全削除は監査ログを消さない（46.9）

### Migration Strategy
- スキーマの変更は無い。本番へ入れた後の最初の定期処理で、導入前に論理削除され 90 日を過ぎたプロジェクトが 1 回 20 件ずつ完全に削除される（46.8。利用者の承認 2026-11-09）

## Requirements 46.10-46.15: 完全削除の失敗の扱い（2026-11-11 の追加）

### Overview

**Purpose**: 完全削除（46.5）が毎回失敗するプロジェクトに枠を占められて、他のプロジェクトが保持期間を過ぎても消えない状態をなくす。失敗したプロジェクトを後ろに回し（46.10）、5 回続けて失敗したら対象から外して全てのシステム管理者へ知らせ（46.11・46.12）、原因を直した後に運用の手順で対象に戻せるようにする（46.14）。1 回ごとの結果を監査ログに残す（46.15）。失敗の原因の一つ（別のプロジェクトの内訳書を参照する見積依頼）は、2026-11-04 の是正（estimate-request の 42.10）から新たには作られず、それより前の不整合は estimate-request の Requirement 51.3 で確かめる。

**Users**: システム管理者（通知を受け、原因を直して対象に戻す）。

**Impact（既存前提の是正。2026-11-11 の調べもの〔読むだけ。HEAD `8a7976dc`〕）**:

1. `ProjectPurgeService.selectTargets` は `deletedAt` の古い順に毎回 20 件を選ぶ。失敗は `logger.error` に出すだけで DB に残らず、次の回の選び方に使われない。毎回失敗するプロジェクトが 20 件あれば、それより新しい対象は選ばれない
2. 失敗の段階は `collect`・`files`・`database` の三つ。DB の段の失敗の主な原因は、他のプロジェクトの行が対象の木の行を `Restrict` で参照していること（例: 別のプロジェクトの見積依頼が対象の内訳書を参照する。estimate-request の Requirement 51 の経緯）
3. 管理者への通知は `AdminNotificationService.notifyAllAdmins`（admin ロールの有効な利用者へメール、同時に Sentry）がある。サーバー上で実行する運用の手順の先例は `backend/src/scripts/reactivate-user.ts`（`npm run user:reactivate`、終了コード 0・1・2、実行者の無い監査に `trigger='operator_script'`）
4. 監査ログの `targetType`・`targetId` は必須の文字列で、種別は文字列の列に入る（DB の enum ではない）

### Goals
- 失敗が続くプロジェクトがあっても、他のプロジェクトは保持期間の後の最初の数回の定期処理で完全に削除される
- 直らない失敗は 5 回で止まり、システム管理者が知る
- 原因を直したプロジェクトは運用の手順で対象に戻り、次の回に完全削除を試みる

### Non-Goals
- 失敗の原因を自動で直すこと（参照している他のプロジェクトの行を消す・付け替えるなど）
- 対象に戻す画面、対象から外れたプロジェクトの一覧の画面
- 失敗の上限・1 回の件数を設定で変えること

### Boundary Commitments

#### This Spec Owns
- 完全削除の対象の選び方（失敗の回数・最後に試みた日時・対象から外したこと）とその記録の表
- 対象から外したときと 1 回ごとの結果の監査の種別、対象から外したときの通知の中身
- 対象に戻す運用の手順（スクリプト）

#### Out of Boundary
- 別のプロジェクトの内訳書を参照する見積依頼を作らせないこと・既存の不整合を確かめること（estimate-request の Requirement 51）
- 通知の宛先の決め方と送り方（user-authentication の `AdminNotificationService`。本章は種別を一つ足すだけ）
- 定期処理の仕組みと監査ログの保持（user-authentication）

#### Allowed Dependencies
- `AdminNotificationService.notifyAllAdmins`（種別 `PROJECT_PURGE_EXCLUDED` を足す）
- `AuditLogService.createLog`、`StorageProvider.delete`（既存のまま）
- 運用の手順の起動の形は `reactivate-user.ts` に揃える（`getPrismaClient`・`disconnectPrisma`・終了コード）

#### Revalidation Triggers
- `Project` の削除の連鎖が変わった（記録の表は `Cascade` でプロジェクトと共に消える前提）
- 通知の種別の型・宛先の規則が変わった（user-authentication）
- 失敗の上限・1 回の件数を変えた（46.10・46.11 の主張と E2E の除外の代替の検証を見直す）

### Architecture

```mermaid
graph TB
  Job[SoftDeletedProjectPurgeJob] --> Purge[ProjectPurgeService]
  Purge --> State[(project_purge_states)]
  Purge --> Audit[AuditLogService]
  Purge --> Notify[AdminNotificationService]
  Script[requeue-project-purge script] --> Requeue[ProjectPurgeRequeuer.requeue]
  Requeue --> State
  Requeue --> Audit
```

### Technology Stack
新しい依存は持たない。表を一つ足す（Prisma の migration）。

### File Structure Plan

#### Directory Structure
```
backend/
├── prisma/schema.prisma                                   # ProjectPurgeState と Project の関係（変更）
├── prisma/migrations/20261111000000_project_purge_states/migration.sql   # 表の作成（新設）
├── package.json                                           # project:purge-requeue（変更）
└── src/
    ├── services/project-purge.service.ts                  # 選び方・失敗の記録・対象から外す・結果の記録・requeue（変更）
    ├── services/admin-notification.service.ts             # 種別 PROJECT_PURGE_EXCLUDED（変更）
    ├── jobs/soft-deleted-project-purge.job.ts             # 通知の部品を渡す（変更）
    ├── scripts/requeue-project-purge.ts                   # 対象に戻す運用の手順（新設）
    └── types/audit-log.types.ts                           # 監査の種別 3 つ（変更）
frontend/src/
├── types/audit-log.types.ts                               # 監査の種別 3 つ（変更）
└── utils/audit-log-actions.ts                             # 表示名（変更）
```

#### Modified Files
- `.kiro/steering/tech.md` の定期処理の `soft-deleted-project-purge` の行に失敗の扱いを足し、`.kiro/steering/structure.md` の `scripts/` の欄に対象に戻す運用の手順を足す
- 上の欄に載せる名前は `requeue-project-purge.ts`
- `docs/deployment/data-protection.md` に、論理削除したプロジェクトの完全削除の失敗の扱い（5 回で対象から外れて通知が来ること）と、対象に戻す手順 `npm run project:purge-requeue` を足す

### System Flows

**完全削除の 1 回（46.10・46.11・46.15）**

```mermaid
sequenceDiagram
  participant Job as SoftDeletedProjectPurgeJob
  participant Svc as ProjectPurgeService
  participant DB
  participant N as AdminNotificationService
  Job->>Svc: purgeExpired(now)
  Svc->>DB: 対象（対象から外していない・90日を過ぎた）を、最後に試みた日時の無いもの→古いもの→deletedAt の古い順に最大 20 件
  loop プロジェクトごと
    Svc->>Svc: ファイル→DB（既存）
    alt 失敗
      Svc->>DB: 失敗の回数 +1、最後に試みた日時 = now
      opt 回数が 5 に届いた
        Svc->>DB: 対象から外した日時 = now、PROJECT_PURGE_EXCLUDED を記録
      end
    end
  end
  Svc->>DB: PROJECT_PURGE_RUN_COMPLETED（件数）を記録
  opt 対象から外したものがある
    Svc->>N: 全システム管理者へ 1 通（プロジェクト ID と回数）
  end
```

**対象に戻す（46.14）**: `npm run project:purge-requeue -- --project-id <ID>` → 論理削除されていて対象から外されているかを確かめる → 失敗の回数 0・最後に試みた日時と対象から外した日時を空にする → `PROJECT_PURGE_REQUEUED` を記録。最後に試みた日時が空のものは次の回に先に選ばれる。

### Requirements Traceability

| Requirement | Summary | Components | Interfaces | Flows |
|-------------|---------|------------|------------|-------|
| 46.10 | 失敗したプロジェクトを後ろに回す | ProjectPurgeService, ProjectPurgeState | `purgeExpired` | 完全削除の 1 回 |
| 46.11, 46.12 | 5 回で対象から外し、記録し、名前を含めずに知らせる | ProjectPurgeService, AdminNotificationService | `notifyAllAdmins` | 完全削除の 1 回 |
| 46.13 | 対象から外した間も表示しない | ProjectPurgeService | 各機能の閲覧範囲の判定（既存） | - |
| 46.14 | 運用の手順で対象に戻す | RequeueProjectPurgeScript, ProjectPurgeService | `requeue` | 対象に戻す |
| 46.15 | 1 回ごとの件数の記録 | ProjectPurgeService | `purgeExpired` | 完全削除の 1 回 |

### Components and Interfaces

| Component | Layer | Intent | Req Coverage |
|-----------|-------|--------|--------------|
| ProjectPurgeService（変更） | Service | 選び方・失敗の記録・対象から外す・結果の記録・対象に戻す | 46.10, 46.11, 46.12, 46.13, 46.14, 46.15 |
| ProjectPurgeState | Data | 失敗の回数と日時の記録 | 46.10, 46.11, 46.14 |
| RequeueProjectPurgeScript | Script | 対象に戻す運用の手順 | 46.14 |

#### ProjectPurgeService（変更）

| Field | Detail |
|-------|--------|
| Intent | 失敗を記録して次の回の選び方に使い、5 回で対象から外して知らせ、1 回ごとの結果を記録する |
| Requirements | 46.10, 46.11, 46.12, 46.13, 46.14, 46.15 |

```typescript
/** 対象から外すまでの、続けての失敗の回数（46.11） */
export const PROJECT_PURGE_MAX_FAILURES = 5;

interface ProjectPurgeResult {
  purgedProjectIds: string[];
  failedProjectIds: string[];
  excludedProjectIds: string[];   // 追加: この回で対象から外したもの
  remainingCandidates: number;
}

type ProjectPurgeRequeueOutcome = 'requeued' | 'not_excluded' | 'not_found';

interface ProjectPurgeServiceDependencies {
  prisma: PrismaClient;
  storageProvider: StorageProvider;
  auditLogService?: Pick<IAuditLogService, 'createLog'>;
  adminNotificationService?: Pick<IAdminNotificationService, 'notifyAllAdmins'>; // 追加
}

interface ProjectPurgeService {
  purgeExpired(now: Date): Promise<ProjectPurgeResult>;
  /** 運用の手順から呼ぶ（46.14）。DB の削除はしない */
  requeue(projectId: string, now: Date): Promise<ProjectPurgeRequeueOutcome>;
}
```

- **選び方（46.10・46.13）**: `deletedAt` が締めより前で、記録の無いもの、または記録の `excludedAt` が空のもの。並びは `purgeState.lastAttemptAt` の昇順で空を先（試みていないもの）→ `deletedAt` の昇順 → `id` の昇順。最大 20 件。`remainingCandidates` は対象から外したものを除いて数える。対象から外したものは `deletedAt` を持ったままのため、既存の閲覧範囲の判定で表示・提供されない（46.13 は振る舞いを変えず、主張だけを足す）
- **失敗の記録（46.10）**: 段階を問わず失敗したら、削除のトランザクションの外で記録を upsert し、`failureCount` を 1 増やし `lastAttemptAt = now` とする。成功したプロジェクトは記録ごと消える（`Cascade`）ため、記録の回数はそのまま「続けての失敗」の回数になる。記録の書き込みの失敗は `logger.error` に出して次のプロジェクトへ進む（その回の失敗は数えられないが、次の回にもう一度試みる）
- **対象から外す（46.11・46.12）**: 増やした回数が `PROJECT_PURGE_MAX_FAILURES` に届いたら、同じ書き込みで `excludedAt = now` とし、`PROJECT_PURGE_EXCLUDED`（`actorId: null`、`targetType: 'Project'`、`targetId` はプロジェクト ID、`metadata` に `failureCount`・`deletedAt`・`excludedAt`・最後の失敗の段階）を記録する。名前・ファイルのキー・エラーの文言は入れない
- **通知（46.11・46.12）**: その回で対象から外したものが一つ以上あれば、回の終わりに `notifyAllAdmins({ kind: 'PROJECT_PURGE_EXCLUDED', subject, lines })` を 1 通送る。`lines` はプロジェクト ID と失敗の回数、対象に戻す手順のコマンド名だけ。通知の失敗は `notifyAllAdmins` が吸収する（処理を失敗にしない）
- **結果の記録（46.15）**: 回の終わりに `PROJECT_PURGE_RUN_COMPLETED`（`actorId: null`、`targetType: 'ProjectPurgeRun'`、`targetId` は回の開始の日時の ISO 文字列、`metadata` に `purged`・`failed`・`excluded`・`remainingCandidates` の件数）を記録する。対象が 0 件の回も記録する（定期処理が動いていることを追えるようにする）。記録の失敗は `logger.error` に出し、処理の結果は返す
- **対象に戻す（46.14）**: プロジェクトが無い、または論理削除されていなければ `not_found`、記録が無いか `excludedAt` が空なら `not_excluded`（何も変えない）。それ以外は一つのトランザクションで `failureCount = 0`・`lastAttemptAt = null`・`excludedAt = null` とし、`PROJECT_PURGE_REQUEUED`（`actorId: null`、`metadata.trigger = 'operator_script'`、戻す前の `failureCount`・`excludedAt`）を記録して `requeued`

#### ProjectPurgeState

| Field | Detail |
|-------|--------|
| Intent | 完全削除の失敗の回数と日時、対象から外した日時を、プロジェクトごとに 1 行持つ |
| Requirements | 46.10, 46.11, 46.14 |

```prisma
model ProjectPurgeState {
  projectId     String    @id @map("project_id")
  failureCount  Int       @default(0) @map("failure_count")
  lastAttemptAt DateTime? @map("last_attempt_at")
  excludedAt    DateTime? @map("excluded_at")
  updatedAt     DateTime  @updatedAt @map("updated_at")
  project       Project   @relation(fields: [projectId], references: [id], onDelete: Cascade)

  @@index([excludedAt, lastAttemptAt])
  @@map("project_purge_states")
}
// Project に: purgeState ProjectPurgeState?
```

#### RequeueProjectPurgeScript

| Field | Detail |
|-------|--------|
| Intent | サーバー上でプロジェクト ID を指定して対象に戻す |
| Requirements | 46.14 |

`backend/src/scripts/requeue-project-purge.ts`。`npm run project:purge-requeue -- --project-id <ID>`（`user:reactivate` と同じく、ソースがあれば tsx、無ければ `dist/src/scripts/requeue-project-purge.js` を node で動かす）。終了コードは 0 = 戻した、または既に対象（`not_excluded`）、1 = 該当するプロジェクトが無い・実行の失敗、2 = 引数の誤り（ID が UUID の形でない場合を含む）。出力にプロジェクト名を出さない。

**2026-11-12 の改訂（利用者の指示「1,2を直して」）**: 対象に戻す処理を `ProjectPurgeRequeuer`（`ProjectPurgeService` と同じファイル。データベースと監査だけに依存）へ切り出し、運用の手順はこれをデータベースだけで組み立てる。`ProjectPurgeService.requeue` は `ProjectPurgeRequeuer` に任せる。当初は定期処理と同じ組み立て（ストレージが要る）で作っており、ストレージの不調が完全削除の失敗の原因のときに戻す手順まで止まっていた（機能レベルの検証の指摘）。

### Data Models
- 表 `project_purge_states` を足す（上の `ProjectPurgeState`）。プロジェクトの完全削除で `Cascade` により消える。既存の行は持たない（導入の後の最初の失敗で作られる）
- 監査の種別 `PROJECT_PURGE_EXCLUDED`・`PROJECT_PURGE_REQUEUED`・`PROJECT_PURGE_RUN_COMPLETED` は文字列の列に入るため DB の変更を要しない。frontend の表示名はそれぞれ「プロジェクトの完全削除の対象外化」「プロジェクトの完全削除の対象への復帰」「プロジェクトの完全削除の定期処理の結果」

### 決定

**D9 記録の持ち方**: `Project` に列を足さず、別の表に 1 対 1 で持つ。完全削除の関心だけの値であり、プロジェクトの一覧・詳細の取得や型に混ぜないため。`Cascade` で完全削除と共に消え、成功の後に記録が残らない
**D10 後ろへ回す並び**: 最後に試みた日時の空を先、古い順を後にする。失敗したものは試みた日時が付いて後ろへ回り、新しく 90 日を過ぎたものが先に選ばれる。全件が失敗しても、20 件の枠を毎回違うプロジェクトが使う
**D11 続けての失敗の数え方**: 成功すれば記録ごと消えるため、記録の回数は常に続けての失敗の回数になる。対象に戻すと 0 に戻る
**D12 通知の単位**: 回ごとに 1 通にまとめる（同じ回で複数を外しても通知は 1 通）。通知には ID と回数だけを入れる（46.12。完全削除の前のプロジェクトでも名前を外へ出さない）
**D13 対象に戻す手段**: 運用の手順のスクリプトとする（46.3 の画面を作らない方針と、`user:reactivate` の先例に合わせる）。原因を直したかは確かめない（直さずに戻せば、また 5 回で外れて知らせが来る）。手順はストレージに頼らず、データベースだけで組み立てる（2026-11-12 の改訂。RequeueProjectPurgeScript の節）
**D14 結果の記録**: 対象が 0 件の回も `PROJECT_PURGE_RUN_COMPLETED` を残す。1 日 1 件で量は小さく、定期処理が止まっていることに監査ログから気づける

### Error Handling
- 失敗の記録の書き込み・監査の記録の失敗は `logger.error` に出し、その回の他のプロジェクトの処理を止めない
- 通知の失敗は `AdminNotificationService` がログと Sentry に送り、処理を失敗にしない
- 運用の手順は、DB に届かない・引数の誤りを終了コードで返し、変更は一つのトランザクションで行う

### Testing Strategy
- **単体（backend）**: `ProjectPurgeService` で次を主張する。所在は `backend/src/__tests__/unit/services/project-purge.service.test.ts`
  - 失敗したプロジェクトが次の回で試みていないものの後に回ること（46.10）
  - 4 回目の失敗では外さず 5 回目で外し、`PROJECT_PURGE_EXCLUDED` を記録し、通知が 1 通であること（46.11・D12）
  - 記録と通知に名前・キー・エラーの文言が無いこと（46.12）
  - 対象から外したものを選ばないこと
  - `PROJECT_PURGE_RUN_COMPLETED` の件数（0 件の回を含む）（46.15）
  - `requeue` の 3 つの結果と記録（46.14）
- **単体（backend）**: 運用の手順の引数・終了コード・出力に名前が無いこと。新設のファイルは backend/src/__tests__/unit/scripts/requeue-project-purge.test.ts
- **統合（backend）**: 実際の DB で、別のプロジェクトの見積依頼が対象の内訳書を参照して DB の段で毎回失敗するプロジェクトを 20 件と、失敗しないプロジェクトを 1 件作り、1 回目で失敗しないものが消えること（46.10）、5 回の実行で失敗するものが対象から外れ記録が残ること、`requeue` の後の回で再び試みられること、対象から外れたものが関連データの詳細の取得で 404 のままであること（46.13）を主張する。所在は `backend/src/__tests__/integration/project-purge.integration.test.ts`
- **単体（frontend）**: 3 つの監査の種別の表示名。所在は `frontend/src/__tests__/utils/audit-log-actions.test.ts`
- **E2E で確かめないもの**: 46.10〜46.15（定期処理は E2E の環境で登録されず、運用の手順は画面を持たない）。実装のタスクで除外の台帳へ代替の検証（上の統合・単体）つきで登録する
- **実装の記録（タスク84.2、2026-11-11）**: 46.10〜46.15 は除外の台帳（e2e/requirement-exclusions.json）へ登録しない。46.10・46.11・46.13・46.14・46.15 は統合（backend/src/__tests__/integration/project-purge.integration.test.ts）の被覆の印で、46.12 は単体（backend/src/__tests__/unit/services/project-purge.service.test.ts）の被覆の印で、本番に到達する被覆と既に数えられているためである。被覆された受入基準を除外すると宣言が実態と食い違う（estimate-request のタスク120.3 の 48.8・49.7 と同じ扱い）
- 挙動の変更は RED → GREEN で進める

### Security Considerations
- 記録・通知・運用の手順の出力にプロジェクト名・ファイルのキー・エラーの文言を入れない（46.12・D8 の延長）
- 運用の手順はサーバー上の実行に限り、画面と API を持たない（対象に戻すことを利用者に開かない）

### Migration Strategy
- migration で表を作るだけで、既存の行は変えない。導入の後の最初の回は、既存の失敗の履歴を持たないため従来どおり `deletedAt` の古い順に選び、失敗したものから記録が付く
