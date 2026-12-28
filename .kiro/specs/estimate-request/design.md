# Technical Design Document

## Overview

**Purpose**: 見積依頼機能は、プロジェクトに紐づく協力業者への見積依頼を効率的に管理するための機能を提供する。ユーザーは内訳書の項目を選択し、メールまたはFAX送信に必要な情報（宛先、表題、本文）を生成できる。生成された情報はクリップボードへのコピーやExcelファイル出力が可能で、外部メールクライアントやFAX送信ツールでの利用を支援する。さらに、協力業者から届いた受領見積書をファイルアップロードおよび構造化データ入力で登録し、OCR/データパースによる入力支援を提供する。

**Users**: 営業担当者および工事担当者が、協力業者への見積依頼作成・管理・送信準備、および受領見積書の登録・管理に使用する。

**Impact**: プロジェクト管理機能に見積依頼セクションを追加し、内訳書・取引先・プロジェクトエンティティと連携する新規機能を実装する。受領見積書はファイルアップロードと構造化明細行データの共存モデルへ移行し、OCR/データパースによる入力支援機能を追加する。項目選択セクションの保存方式をクライアントサイド状態管理+保存ボタン方式に変更し、受領見積書への項目選択一括転記機能を追加する。受領見積書の明細行における数値表示形式と丸め規則を統一し、数量は小数2桁常時表示、単価・金額は整数表示とする。見積依頼関連画面（一覧・新規作成・詳細）のパンくずナビゲーションをダッシュボード起点の正確な階層構造に改善し、戻るリンクを削除する。

### Goals

- 協力業者への見積依頼を効率的に作成・管理できる
- 内訳書項目の選択によるカスタマイズ可能な見積依頼を実現する
- メール/FAX送信に必要な情報のクリップボードコピーを提供する
- 選択項目のExcelファイル出力機能を提供する
- 既存の内訳書・取引先・プロジェクト機能との統合を実現する
- 協力業者から届いた受領見積書をファイルアップロードと構造化データ入力で登録・管理できる
- アップロードファイルのインラインプレビューとOCR/データパースによる入力支援を提供する
- 受領見積書の明細行データをデータベースに永続化し、比較検討の基盤を構築する
- 見積依頼のステータスを管理し、進捗状況を把握できる
- 項目選択セクションでの選択操作をクライアントサイドで管理し、保存ボタンで一括永続化する
- 項目選択セクションで選択した内訳書項目の内容を受領見積書の明細行に一括転記できる
- 受領見積書の明細行における数値表示形式と丸め規則を統一する（数量: 小数2桁常時表示、単価: 整数表示、金額: 整数表示）
- 見積依頼関連画面のパンくずナビゲーションをダッシュボード起点の正確な階層構造で表示し、上位階層への素早いナビゲーションを提供する

### Non-Goals

- メールの直接送信機能（外部メールクライアントを使用）
- FAXの直接送信機能（外部FAXサービスを使用）
- 見積依頼のテンプレート管理機能
- 複数の協力業者への一括見積依頼
- 受領見積書の金額分析・比較機能（将来の拡張として検討）
- OCRモデルの学習・カスタマイズ（Tesseract.jsのデフォルトモデルを使用）
- サーバーサイドOCR処理（ブラウザサイドでの処理に限定）

## Architecture

### Existing Architecture Analysis

本機能は既存のArchiTrackアーキテクチャを踏襲し、以下のパターンに従う:

- **バックエンド**: Express 5.2 + Prisma 7 + TypeScript（サービス層パターン）
- **フロントエンド**: React 19 + Vite 7 + TypeScript
- **データベース**: PostgreSQL 15（論理削除、楽観的排他制御）
- **認証・認可**: JWT認証 + RBAC権限管理

**既存パターンの活用**:
- 内訳書機能（`itemized-statement`）の実装パターンを参考にCRUD操作を実装
- 取引先検索機能（`TradingPartnerSelect`）のオートコンプリートパターンを再利用
- Excel出力（`export-excel.ts`）のSheetJSパターンを拡張
- クリップボードコピー（`copy-to-clipboard.ts`）のパターンを再利用
- StorageProvider、multer、署名付きURL生成パターンを受領見積書ファイル管理に再利用
- xlsx（SheetJS）ライブラリをExcelファイルパース（データ抽出）にも活用

**データモデル移行**:
- 既存のReceivedQuotationモデルはcontentType: TEXT/FILEの排他的モードを使用
- 新設計ではcontentType列を廃止し、ファイルアップロードと明細行データの共存を許可
- ReceivedQuotationLineItemモデルを新規作成して構造化データを永続化

### Architecture Pattern & Boundary Map

```mermaid
graph TB
    subgraph Frontend
        ProjectDetailPage[ProjectDetailPage]
        EstimateRequestListPage[EstimateRequestListPage]
        EstimateRequestCreatePage[EstimateRequestCreatePage]
        EstimateRequestDetailPage[EstimateRequestDetailPage]
        EstimateRequestEditPage[EstimateRequestEditPage]
    end

    subgraph Frontend_OCR[Frontend - OCR and Preview]
        FileInlinePreview[FileInlinePreview]
        OcrDataExtractor[OcrDataExtractor]
        LineItemEditor[LineItemEditor]
    end

    subgraph Backend
        EstimateRequestRoutes[estimate-requests.routes]
        EstimateRequestService[estimate-request.service]
        EstimateRequestTextService[estimate-request-text.service]
        ReceivedQuotationService[received-quotation.service]
        EstimateRequestStatusService[estimate-request-status.service]
        StorageProvider[StorageProvider]
    end

    subgraph Database
        EstimateRequest[EstimateRequest Model]
        EstimateRequestItem[EstimateRequestItem Model]
        ReceivedQuotation[ReceivedQuotation Model]
        ReceivedQuotationLineItem[ReceivedQuotationLineItem Model]
        EstimateRequestStatusHistory[EstimateRequestStatusHistory Model]
        TradingPartner[TradingPartner Model]
        ItemizedStatement[ItemizedStatement Model]
        Project[Project Model]
    end

    ProjectDetailPage --> EstimateRequestListPage
    EstimateRequestListPage --> EstimateRequestCreatePage
    EstimateRequestListPage --> EstimateRequestDetailPage
    EstimateRequestDetailPage --> EstimateRequestEditPage

    EstimateRequestCreatePage --> EstimateRequestRoutes
    EstimateRequestDetailPage --> EstimateRequestRoutes
    EstimateRequestEditPage --> EstimateRequestRoutes

    EstimateRequestDetailPage --> FileInlinePreview
    EstimateRequestDetailPage --> OcrDataExtractor
    EstimateRequestDetailPage --> LineItemEditor

    OcrDataExtractor --> LineItemEditor

    EstimateRequestRoutes --> EstimateRequestService
    EstimateRequestRoutes --> EstimateRequestTextService
    EstimateRequestRoutes --> ReceivedQuotationService
    EstimateRequestRoutes --> EstimateRequestStatusService

    ReceivedQuotationService --> ReceivedQuotation
    ReceivedQuotationService --> ReceivedQuotationLineItem
    ReceivedQuotationService --> StorageProvider
    EstimateRequestStatusService --> EstimateRequestStatusHistory
    EstimateRequestStatusService --> EstimateRequest

    EstimateRequestService --> EstimateRequest
    EstimateRequestService --> EstimateRequestItem
    EstimateRequestService --> TradingPartner
    EstimateRequestService --> ItemizedStatement
    EstimateRequestService --> Project
```

**Architecture Integration**:
- Selected pattern: レイヤードアーキテクチャ（既存パターン踏襲）
- Domain boundaries: 見積依頼はプロジェクトドメインの拡張として配置
- Existing patterns preserved: サービス層パターン、論理削除、楽観的排他制御
- New components rationale: OCR/データパース処理はフロントエンド側で実行し、サーバー負荷を回避。明細行データはバックエンドで永続化。項目選択の状態管理はクライアントサイドで行い、保存ボタンで一括送信
- Steering compliance: TypeScript strict mode、Prisma 7 Driver Adapter

### Technology Stack

| Layer | Choice / Version | Role in Feature | Notes |
|-------|------------------|-----------------|-------|
| Frontend | React 19.2 + TypeScript 5.9 | UI/UX実装 | 既存パターン踏襲 |
| Backend | Express 5.2 + TypeScript 5.9 | API実装 | 既存パターン踏襲 |
| Data | PostgreSQL 15 + Prisma 7 | データ永続化 | 新規テーブル追加（ReceivedQuotationLineItem） |
| Excel | xlsx 0.20.3 (SheetJS) | Excel出力およびExcelパース | 既存ライブラリ再利用、パース機能を追加活用 |
| Clipboard | Navigator Clipboard API | クリップボード操作 | 既存パターン再利用 |
| OCR | Tesseract.js 7.0.0 | PDF/画像ファイルのOCR処理 | 新規追加、ブラウザサイドWASM実行 |
| PDF Preview | react-pdf 10.3.0 | PDFインラインプレビュー | 新規追加、PDF.jsベース |

## System Flows

### 見積依頼作成フロー

```mermaid
sequenceDiagram
    participant User as ユーザー
    participant UI as 見積依頼作成画面
    participant API as Backend API
    participant DB as PostgreSQL

    User->>UI: 新規作成ボタンクリック
    UI->>API: GET /api/trading-partners/search?types=SUBCONTRACTOR
    API->>DB: 協力業者取引先検索（types配列にSUBCONTRACTORを含む）
    DB-->>API: 取引先一覧
    API-->>UI: 取引先一覧
    UI->>API: GET /api/projects/:projectId/itemized-statements
    API->>DB: プロジェクトの内訳書取得
    DB-->>API: 内訳書一覧
    API-->>UI: 内訳書一覧
    User->>UI: フォーム入力（名前、宛先、内訳書選択）
    User->>UI: 保存ボタンクリック
    UI->>API: POST /api/projects/:projectId/estimate-requests
    API->>DB: 見積依頼作成
    DB-->>API: 作成結果
    API-->>UI: 201 Created
    UI->>UI: 詳細画面へ遷移
```

### 項目選択・保存フロー（改訂版）

```mermaid
sequenceDiagram
    participant User as ユーザー
    participant UI as 見積依頼詳細画面
    participant State as クライアント状態
    participant API as Backend API

    UI->>API: GET /api/estimate-requests/:id/items-with-status
    API-->>UI: 項目一覧（選択状態 + 他依頼情報）
    UI->>State: サーバー状態を初期値として設定
    User->>UI: チェックボックス変更
    UI->>State: 選択状態をローカル更新
    UI->>UI: 保存ボタンを強調表示（未保存変更あり）
    User->>UI: 追加のチェックボックス変更
    UI->>State: 選択状態をローカル更新
    User->>UI: 保存ボタンクリック
    UI->>API: PATCH /api/estimate-requests/:id/items
    API-->>UI: 更新完了
    UI->>UI: 保存完了フィードバック表示
    UI->>State: 未保存変更フラグをリセット
```

### 見積依頼文生成・コピーフロー

```mermaid
sequenceDiagram
    participant User as ユーザー
    participant UI as 見積依頼詳細画面
    participant API as Backend API
    participant Clipboard as Clipboard API

    User->>UI: 見積依頼文表示ボタンクリック
    UI->>API: GET /api/estimate-requests/:id/text
    API-->>UI: 宛先、表題、本文
    User->>UI: コピーボタンクリック
    UI->>Clipboard: navigator.clipboard.writeText()
    Clipboard-->>UI: コピー成功
    UI->>UI: コピー完了フィードバック表示
```

> **改訂の注記（2026-10-31、機能検証の指摘。利用者の判断「推奨案で進める」）**: 上の図のコピーは `navigator.clipboard.writeText()` を直接呼ぶ形であり、タスク107.1（`3cf87a04`、Requirement 42.13・42.14）の前の記録である。現在の宛先・表題・本文のコピーは、クリックの処理の中で最初の `await` として user-authentication の `runRecordedClipboardWrite` を呼び、出力の記録（種別 `estimate_request_text_clipboard`）の成功の後にだけ書き込み、記録の失敗では何も書かずに `EXPORT_RECORD_FAILED_MESSAGE` を表示する。現在の正本は末尾の章「2026-10-30 の追加: 受領見積書の経路の食い違いの記録と、見積依頼文のコピー・メールで開く操作の出力の記録（Requirement 42.12〜42.16）」の「決定」の節の「クリップボードへのコピー（42.13・42.14）」と「実装の記録（タスク107.1、2026-10-30）」

### 受領見積書登録フロー（ファイル + 構造化データ）

```mermaid
sequenceDiagram
    participant User as ユーザー
    participant Form as 登録フォーム
    participant Preview as FileInlinePreview
    participant OCR as OcrDataExtractor
    participant Editor as LineItemEditor
    participant API as Backend API
    participant Storage as StorageProvider
    participant DB as PostgreSQL

    User->>Form: 受領見積書登録ボタンクリック
    Form->>Form: フォーム表示（名前、提出日、ファイル、明細行）
    User->>Form: ファイルをアップロード
    Form->>Preview: ファイルインラインプレビュー表示
    Form->>OCR: OCR/データパース処理開始
    OCR->>OCR: 処理中インジケーター表示
    OCR-->>Form: 抽出結果テキスト表示
    User->>Form: 一括取り込みボタンクリック
    Form->>Editor: 抽出データを明細行に自動入力
    Editor->>Editor: 金額自動計算、合計再計算
    User->>Editor: 明細行を確認・修正
    User->>Form: 保存ボタンクリック
    Form->>API: POST /api/estimate-requests/:id/quotations (multipart)
    API->>Storage: ファイルアップロード
    API->>DB: ReceivedQuotation + LineItems 作成
    DB-->>API: 作成結果
    API-->>Form: 201 Created
```

### 項目選択一括転記フロー（新規）

```mermaid
sequenceDiagram
    participant User as ユーザー
    participant Form as 受領見積書登録フォーム
    participant Detail as 見積依頼詳細画面
    participant Editor as LineItemEditor

    User->>Form: 「項目選択から転記」ボタンクリック
    Form->>Detail: 選択済み項目データを要求
    Detail-->>Form: 選択済み内訳書項目一覧
    alt 選択済み項目が0件
        Form->>Form: エラーメッセージ「選択された項目がありません」
    else 既存明細行データあり
        Form->>Form: 確認ダイアログ「既存の明細行データが上書きされます。続行しますか？」
        alt ユーザーが「キャンセル」
            Form->>Form: 転記中止、既存データ保持
        else ユーザーが「続行」
            Form->>Editor: 選択項目を明細行に一括転記（単価は空欄）
            Editor->>Editor: 転記完了メッセージ表示
        end
    else 既存明細行データなし
        Form->>Editor: 選択項目を明細行に一括転記（単価は空欄）
        Editor->>Editor: 転記完了メッセージ表示
    end
    User->>Editor: 転記結果を確認・修正
```

## Requirements Traceability

| Requirement | Summary | Components | Interfaces | Flows |
|-------------|---------|------------|------------|-------|
| 1.1-1.5 | 見積依頼セクション表示 | ProjectDetailPage, EstimateRequestSectionCard | - | プロジェクト詳細表示 |
| 2.1-2.7 | 見積依頼一覧画面 | EstimateRequestListPage, EstimateRequestListTable | GET /api/projects/:id/estimate-requests | 一覧取得 |
| 3.1-3.9 | 見積依頼新規作成 | EstimateRequestCreatePage, EstimateRequestForm | POST /api/projects/:id/estimate-requests | 作成フロー |
| 4.1-4.3 | 見積依頼詳細画面 - 項目表示 | EstimateRequestDetailPage, ItemSelectionPanel | GET /api/estimate-requests/:id/items-with-status | 項目表示 |
| 4.4-4.9 | 項目選択 - クライアントサイド状態管理・保存ボタン | ItemSelectionPanel | PATCH /api/estimate-requests/:id/items | 項目選択・保存フロー |
| 4.10-4.12 | 見積依頼詳細画面 - 他依頼選択状態表示 | ItemSelectionPanel | GET /api/estimate-requests/:id/items-with-status | 項目選択状態表示 |
| 4.13 | 見積依頼方法ラジオボタン | ItemSelectionPanel | - | - |
| 4.14-4.15 | 見積依頼方法クライアントサイド管理 | ItemSelectionPanel | - | - |
| 4.15-4.17 | 他の見積依頼での選択状態表示 | ItemSelectionPanel | GET /api/estimate-requests/:id/items-with-status | 項目選択状態表示 |
| 4.19-4.20 | 未保存変更検知・ページ離脱確認 | ItemSelectionPanel | - | 項目選択・保存フロー |
| 5.1-5.3 | 内訳書Excel出力 | ExcelExportButton, export-excel.ts | - | Excel生成 |
| 6.1-6.10 | 見積依頼文表示 | EstimateRequestTextPanel | GET /api/estimate-requests/:id/text | テキスト生成 |
| 7.1-7.6 | クリップボードコピー機能 | ClipboardCopyButton, copy-to-clipboard.ts | - | クリップボード操作 |
| 8.1-8.5 | 見積依頼データ管理 | EstimateRequestService | CRUD APIs | データ管理 |
| 9.1-9.7 | 見積依頼編集・削除（宛先と内訳書は作成の後に変えない。2026-11-14 改訂） | EstimateRequestEditPage | PUT/DELETE APIs | 編集・削除 |
| 10.1-10.4 | 権限管理（Requirement 42 の案件の閲覧範囲で読む。2026-10-27 改訂） | authorize.middleware | RBAC | 権限制御 |
| 11.1-11.8 | 受領見積書登録（フォーム・ファイル） | ReceivedQuotationForm, FileInlinePreview | POST /api/estimate-requests/:id/quotations | 受領見積書登録 |
| 11.9-11.21 | 受領見積書登録（構造化データ入力） | LineItemEditor | POST /api/estimate-requests/:id/quotations | 明細行入力 |
| 11.22-11.24 | 受領見積書登録バリデーション | ReceivedQuotationForm | POST /api/estimate-requests/:id/quotations | 登録バリデーション |
| 11.25-11.27 | 受領見積書一覧表示 | ReceivedQuotationList | GET /api/estimate-requests/:id/quotations | 一覧取得 |
| 11.28-11.30 | 受領見積書編集・削除 | ReceivedQuotationForm | PUT/DELETE /api/quotations/:quotationId | 編集・削除 |
| 12.1-12.4 | ステータス表示 | StatusBadge, StatusTransitionButton | GET /api/estimate-requests/:id | ステータス表示 |
| 12.5-12.8 | ステータス遷移ボタン | StatusTransitionButton | PATCH /api/estimate-requests/:id/status | ステータス遷移 |
| 12.9-12.10 | ステータス遷移実行 | EstimateRequestStatusService | PATCH /api/estimate-requests/:id/status | ステータス更新 |
| 12.11 | ステータス変更履歴 | EstimateRequestStatusHistory Model | GET /api/estimate-requests/:id/status-history | 履歴管理 |
| 12.12 | 一覧画面ステータス表示 | EstimateRequestListTable | GET /api/projects/:id/estimate-requests | 一覧表示 |
| 13.1-13.4 | インラインプレビュー | FileInlinePreview | - | プレビュー表示 |
| 13.5-13.6 | OCR/データパース実行 | OcrDataExtractor | - | OCR処理 |
| 13.7-13.9 | OCR結果表示 | OcrDataExtractor | - | 結果表示 |
| 13.10-13.13 | 一括取り込み | OcrDataExtractor, LineItemEditor | - | データ取り込み |
| 13.14 | OCRエラーハンドリング | OcrDataExtractor | - | エラー処理 |
| 14.1-14.6 | 受領見積書データ管理 | ReceivedQuotationService, ReceivedQuotationLineItem Model | CRUD APIs | データ永続化 |
| 15.1-15.11 | 項目選択一括転記 | ReceivedQuotationForm, ItemSelectionPanel, LineItemEditor | クライアントサイドデータフロー | 項目選択一括転記フロー |
| 16.1-16.4 | 編集画面OCR実行 | ReceivedQuotationForm, OcrDataExtractor | GET /api/quotations/:quotationId/preview | 既存ファイルOCR実行フロー |
| 16.5-16.6 | OCRリトライ | OcrDataExtractor | - | OCRリトライフロー |
| 16.7-16.8 | 編集画面データパース実行 | ReceivedQuotationForm, OcrDataExtractor | GET /api/quotations/:quotationId/preview | 既存ファイルデータパースフロー |
| 16.9 | OCR失敗時の保存許可 | ReceivedQuotationForm | - | バリデーションフロー |
| 16.10-16.12 | 編集画面OCR結果取り込み | OcrDataExtractor, LineItemEditor | - | データ取り込みフロー |
| 17.1-17.5 | PDFテキスト抽出ハイブリッドアプローチ | OcrDataExtractor | - | PDFテキスト抽出フロー（pdfjs-dist → Tesseract OCRフォールバック） |
| 17.6 | PDFプレビューページナビゲーション | FileInlinePreview | - | プレビュー表示 |
| 17.7-17.8 | 処理中インジケーター・タイムアウト | OcrDataExtractor | - | OCR処理フロー |
| 18.1-18.2 | 数量の小数2桁常時表示（登録・編集画面） | LineItemEditor | - | 数値フォーマット |
| 18.3-18.4 | 単価の整数表示（登録・編集画面） | LineItemEditor | - | 数値フォーマット |
| 18.5-18.6 | 金額の整数表示（登録・編集画面） | LineItemEditor | - | 金額自動計算 |
| 18.7 | 数量フォーカスアウト時フォーマット | LineItemEditor | - | 数値フォーマット |
| 18.8 | 単価フォーカスアウト時フォーマット | LineItemEditor | - | 数値フォーマット |
| 18.9 | 金額自動計算の丸め規則 | LineItemEditor | - | 金額自動計算 |
| 18.10 | OCR/データパース取り込み時の丸め適用 | OcrDataExtractor, LineItemEditor | - | データ取り込み |
| 18.11 | 項目選択転記時の数量フォーマット適用 | ReceivedQuotationForm, LineItemEditor | - | 項目選択一括転記フロー |
| 18.12 | 合計金額の整数表示 | LineItemEditor | - | 合計計算 |
| 19.1 | Canvas描画スケール引き上げ（2.0→4.0） | pdf-text-extractor.ts | - | OCR前処理 |
| 19.2 | グレースケール変換 | pdf-text-extractor.ts | - | OCR前処理 |
| 19.3 | 大津の二値化 | pdf-text-extractor.ts | - | OCR前処理 |
| 19.4 | 水平線除去 | pdf-text-extractor.ts | - | OCR前処理 |
| 19.5 | 垂直線除去 | pdf-text-extractor.ts | - | OCR前処理 |
| 19.6 | 画像前処理パイプライン挿入 | pdf-text-extractor.ts | - | OCR前処理 |
| 19.7 | 新規外部依存なし制約 | pdf-text-extractor.ts | - | OCR前処理 |
| 19.8 | タイムアウト維持（30秒） | OcrDataExtractor | - | OCR処理フロー |
| 20.1 | ゴミ行フィルタ（漢字/かな/英数字なし行除外） | OcrDataExtractor | - | テキスト変換改善 |
| 20.2 | ゴミ行フィルタ（極端に短い行除外） | OcrDataExtractor | - | テキスト変換改善 |
| 20.3 | 集計行除外（合計/小計等キーワード行除外） | OcrDataExtractor | - | テキスト変換改善 |
| 20.4 | カンマ区切り数値の正規化 | OcrDataExtractor | - | テキスト変換改善 |
| 20.5 | フィルタ適用タイミング（行分割直後） | OcrDataExtractor | - | テキスト変換改善 |
| 20.6 | Excelパース処理への非影響 | OcrDataExtractor | - | テキスト変換改善 |

> **改訂（2026-10-27、利用者の判断。タスク103）**: 10.1〜10.4 の条文は「プロジェクトの閲覧権限」「プロジェクトの編集権限」を、user-authentication の要件39 の案件の閲覧範囲とロールの権限の表の両方として読むよう改訂した（requirements.md の Requirement 10 の改訂の記録）。閲覧範囲の適用そのもの（範囲外の 404・作成の内訳書と項目の選択の保存の判定・一覧の絞り込み・署名付きURLの発行の判定・出力の記録）は Requirement 42 の受入基準として持ち、受入基準ごとの追跡は本書の「Requirement 42: 案件の閲覧範囲と出力の記録の適用」章の追跡表が持つ。本表の 10 の行の担い手は改めていない。

> **追記（2026-10-29、利用者の判断「推奨案で進める」。タスク104・105）**: 本表は行を足していない。10.5・10.6（画面が 404 を受けたときの表示）と 42.10（作成の要求が指す内訳書の所属）・42.11（プロジェクトの配下の経路の食い違いの記録）の追跡は、末尾の章「2026-10-29 の追加: 作成の内訳書の所属・食い違いの記録・不在の表示」の追跡表が持つ

## Components and Interfaces

| Component | Domain/Layer | Intent | Req Coverage | Key Dependencies (P0/P1) | Contracts |
|-----------|--------------|--------|--------------|--------------------------|-----------|
| EstimateRequest (Model) | Data | 見積依頼データの永続化 | 8.1-8.5 | Project (P0), TradingPartner (P0), ItemizedStatement (P0) | State |
| EstimateRequestItem (Model) | Data | 選択項目データの永続化 | 4.4-4.5 | EstimateRequest (P0), ItemizedStatementItem (P1) | State |
| EstimateRequestService | Backend | 見積依頼CRUD操作 | 3.6, 8.1-8.5, 9.1-9.6 | Prisma (P0), AuditLogService (P1) | Service |
| EstimateRequestTextService | Backend | 見積依頼文生成 | 6.1-6.10 | EstimateRequestService (P0), Project (P1) | Service |
| estimate-requests.routes | Backend | API エンドポイント | All API reqs | Services (P0), Middleware (P0) | API |
| EstimateRequestSectionCard | Frontend | プロジェクト詳細セクション | 1.1-1.5 | - | - |
| EstimateRequestListPage | Frontend | 一覧画面 | 2.1-2.7 | EstimateRequestListTable (P0) | - |
| EstimateRequestForm | Frontend | 作成・編集フォーム | 3.1-3.9 | TradingPartnerSelect (P0), ItemizedStatementSelect (P1) | - |
| EstimateRequestDetailPage | Frontend | 詳細画面 | 4.1-4.20, 5.1-5.3, 6.1-6.10, 7.1-7.6, 11.1-11.30, 12.1-12.10, 13.1-13.14, 15.1-15.11 | ItemSelectionPanel (P0), EstimateRequestTextPanel (P0), ReceivedQuotationList (P0), StatusBadge (P0), StatusTransitionButton (P0) | - |
| ReceivedQuotation (Model) | Data | 受領見積書データの永続化 | 11.1-11.30, 14.1-14.6 | EstimateRequest (P0), StorageProvider (P1) | State |
| ReceivedQuotationLineItem (Model) | Data | 受領見積書明細行データの永続化 | 11.9-11.13, 14.2 | ReceivedQuotation (P0) | State |
| EstimateRequestStatusHistory (Model) | Data | ステータス変更履歴の永続化 | 12.11 | EstimateRequest (P0) | State |
| ReceivedQuotationService | Backend | 受領見積書CRUD操作（明細行を含む） | 11.1-11.30, 14.1-14.6 | Prisma (P0), StorageProvider (P0), SignedUrlService (P1) | Service, API |
| EstimateRequestStatusService | Backend | ステータス遷移管理 | 12.1-12.11 | Prisma (P0), AuditLogService (P1) | Service |
| ReceivedQuotationForm | Frontend | 受領見積書登録フォーム（ファイル + 明細行 + 項目選択転記） | 11.1-11.30, 15.1-15.11, 18.11 | FileInlinePreview (P0), LineItemEditor (P0), OcrDataExtractor (P1) | State |
| FileInlinePreview | Frontend | ファイルインラインプレビュー | 13.1-13.4 | react-pdf (P0), xlsx (P0) | - |
| OcrDataExtractor | Frontend | OCR/データパース処理と結果表示 | 13.5-13.14, 18.10 | Tesseract.js (P0), xlsx (P0) | State |
| LineItemEditor | Frontend | 構造化明細行入力エディタ | 11.9-11.21, 18.1-18.12 | - | State |
| ReceivedQuotationList | Frontend | 受領見積書一覧表示 | 11.1, 11.25-11.27 | ReceivedQuotationForm (P1) | - |
| StatusBadge | Frontend | ステータス表示バッジ | 12.1, 12.4, 12.12 | - | - |
| StatusTransitionButton | Frontend | ステータス遷移ボタン | 12.5-12.10 | EstimateRequestStatusService (P0) | - |

### Data Layer

#### EstimateRequest (Prisma Model)

| Field | Detail |
|-------|--------|
| Intent | 見積依頼のマスターデータを永続化 |
| Requirements | 8.1, 8.2, 8.3, 8.4, 8.5 |

**Responsibilities & Constraints**
- プロジェクトに紐付く見積依頼データの管理
- 論理削除（deletedAt）による削除管理
- 楽観的排他制御（updatedAt）による同時更新防止

**Dependencies**
- Inbound: EstimateRequestService -- CRUD操作 (P0)
- Outbound: Project -- プロジェクト参照 (P0)
- Outbound: TradingPartner -- 宛先取引先参照 (P0)
- Outbound: ItemizedStatement -- 参照内訳書 (P0)

**Contracts**: State [x]

##### State Management

**Prisma Schema Definition**:
```prisma
enum EstimateRequestMethod {
  EMAIL
  FAX
}

model EstimateRequest {
  id                   String               @id @default(uuid())
  projectId            String
  tradingPartnerId     String
  itemizedStatementId  String
  name                 String               // 見積依頼名（必須、最大200文字）
  method               EstimateRequestMethod @default(EMAIL) // 見積依頼方法
  includeBreakdownInBody Boolean            @default(false)  // 内訳書を本文に含める
  createdAt            DateTime             @default(now())
  updatedAt            DateTime             @updatedAt
  deletedAt            DateTime?            // 論理削除

  project             Project              @relation(fields: [projectId], references: [id], onDelete: Cascade)
  tradingPartner      TradingPartner       @relation(fields: [tradingPartnerId], references: [id])
  itemizedStatement   ItemizedStatement    @relation(fields: [itemizedStatementId], references: [id])
  selectedItems       EstimateRequestItem[]

  @@index([projectId])
  @@index([tradingPartnerId])
  @@index([deletedAt])
  @@index([createdAt])
  @@map("estimate_requests")
}
```

#### EstimateRequestItem (Prisma Model)

| Field | Detail |
|-------|--------|
| Intent | 見積依頼で選択された内訳書項目の参照を保持 |
| Requirements | 4.4, 4.5, 8.2 |

**Prisma Schema Definition**:
```prisma
model EstimateRequestItem {
  id                      String  @id @default(uuid())
  estimateRequestId       String
  itemizedStatementItemId String
  selected                Boolean @default(false)

  estimateRequest       EstimateRequest       @relation(fields: [estimateRequestId], references: [id], onDelete: Cascade)
  itemizedStatementItem ItemizedStatementItem @relation(fields: [itemizedStatementItemId], references: [id])

  @@unique([estimateRequestId, itemizedStatementItemId])
  @@index([estimateRequestId])
  @@map("estimate_request_items")
}
```

#### EstimateRequestStatus (Enum)

| Field | Detail |
|-------|--------|
| Intent | 見積依頼のステータスを定義 |
| Requirements | 12.2, 12.3 |

**Prisma Schema Definition**:
```prisma
enum EstimateRequestStatus {
  BEFORE_REQUEST  // 依頼前
  REQUESTED       // 依頼済
  QUOTATION_RECEIVED  // 見積受領済
}
```

#### ReceivedQuotation (Prisma Model) - 改訂

| Field | Detail |
|-------|--------|
| Intent | 協力業者から届いた受領見積書データを永続化（ファイル + 構造化明細行の共存モデル） |
| Requirements | 11.1-11.30, 14.1-14.6 |

**Responsibilities & Constraints**
- 見積依頼に紐付く受領見積書の管理
- ファイルアップロード（任意）と構造化明細行データ（任意）の共存を許可
- ファイルまたは明細行データのいずれか一方は必須
- 論理削除（deletedAt）による削除管理
- 楽観的排他制御（updatedAt）による同時更新防止

**Dependencies**
- Inbound: ReceivedQuotationService -- CRUD操作 (P0)
- Outbound: EstimateRequest -- 見積依頼参照 (P0)
- Outbound: ReceivedQuotationLineItem -- 明細行リレーション (P0)
- External: StorageProvider -- ファイルストレージ (P1)

**Contracts**: State [x]

##### State Management

**Prisma Schema Definition（改訂版）**:
```prisma
model ReceivedQuotation {
  id                  String    @id @default(uuid())
  estimateRequestId   String
  name                String    // 受領見積書名（必須、最大200文字）(11.3)
  submittedAt         DateTime  @db.Date // 提出日 (11.4)
  // contentType列を廃止: ファイルと明細行の共存を許可
  filePath            String?   // R2オブジェクトパス（ファイルアップロード時）
  fileName            String?   // 元ファイル名
  fileMimeType        String?   // MIMEタイプ
  fileSize            Int?      // ファイルサイズ（バイト）
  createdAt           DateTime  @default(now())
  updatedAt           DateTime  @updatedAt
  deletedAt           DateTime? // 論理削除

  estimateRequest EstimateRequest            @relation(fields: [estimateRequestId], references: [id], onDelete: Cascade)
  lineItems       ReceivedQuotationLineItem[] // 明細行リレーション (11.9)

  @@index([estimateRequestId])
  @@index([deletedAt])
  @@index([createdAt])
  @@map("received_quotations")
}
```

**Business Rules（改訂版）**:
- contentType列を廃止し、ファイルアップロードと明細行データの共存を許可する
- ファイルアップロードまたは1行以上の明細行データ入力のいずれかは必須（11.22, 11.24）
- ファイルが存在しない場合、filePath/fileName/fileMimeType/fileSizeはすべてnull
- 許可されるファイル形式: PDF (.pdf)、Excel (.xlsx, .xls)、画像 (.jpg, .jpeg, .png)（11.7）
- ファイルサイズ上限: 10MB（11.8）

**Migration Strategy**:
- 既存データのcontentType='TEXT'レコード: textContent列を廃止するため、マイグレーション時にテキストデータを1行の明細行（名称=textContent全文）に変換
- 既存データのcontentType='FILE'レコード: ファイル情報をそのまま保持。明細行は0件で保存
- contentType列およびtextContent列はマイグレーションで削除

#### ReceivedQuotationLineItem (Prisma Model) - 改訂

| Field | Detail |
|-------|--------|
| Intent | 受領見積書の構造化明細行データを永続化 |
| Requirements | 11.9-11.13, 14.2 |

**Responsibilities & Constraints**
- 受領見積書に紐付く明細行データの管理
- 任意分類、工種、名称、規格、単位、数量、単価、金額、備考の各フィールドを保持
- 金額は単価と数量の積として自動計算（フロントエンド側）し、永続化する
- 表示順序（sortOrder）を保持

**Dependencies**
- Inbound: ReceivedQuotationService -- CRUD操作 (P0)
- Outbound: ReceivedQuotation -- 受領見積書参照 (P0)

**Contracts**: State [x]

##### State Management

**Prisma Schema Definition（改訂版）**:
```prisma
model ReceivedQuotationLineItem {
  id                    String  @id @default(uuid())
  receivedQuotationId   String
  sortOrder             Int     // 表示順序（0始まり）
  customCategory        String? // 任意分類
  workType              String? // 工種
  name                  String  // 名称（必須）
  specification         String? // 規格
  unit                  String? // 単位
  quantity              Decimal? @db.Decimal(15, 4) // 数量
  unitPrice             Decimal? @db.Decimal(15, 2) // 単価
  amount                Decimal? @db.Decimal(15, 2) // 金額（数量 x 単価、自動計算）
  remarks               String? // 備考

  receivedQuotation ReceivedQuotation @relation(fields: [receivedQuotationId], references: [id], onDelete: Cascade)

  @@index([receivedQuotationId])
  @@index([sortOrder])
  @@map("received_quotation_line_items")
}
```

**Business Rules**:
- 明細行のnameフィールドは必須
- customCategory（任意分類）およびworkType（工種）はオプショナル
- quantity、unitPrice、amountはDecimal型で精度を保証
- amountはフロントエンドで quantity * unitPrice として自動計算し、サーバーサイドでも検証・保存
- sortOrderは0始まりの連番で、表示順序を制御

#### EstimateRequestStatusHistory (Prisma Model)

| Field | Detail |
|-------|--------|
| Intent | 見積依頼ステータス変更履歴を永続化 |
| Requirements | 12.11 |

**Responsibilities & Constraints**
- ステータス変更履歴の記録
- 変更者と変更日時の追跡

**Dependencies**
- Inbound: EstimateRequestStatusService -- 履歴記録 (P0)
- Outbound: EstimateRequest -- 見積依頼参照 (P0)
- Outbound: User -- 変更者参照 (P0)

**Contracts**: State [x]

##### State Management

**Prisma Schema Definition**:
```prisma
model EstimateRequestStatusHistory {
  id                String               @id @default(uuid())
  estimateRequestId String
  fromStatus        EstimateRequestStatus?  // 変更前ステータス（nullable: 初回は null）
  toStatus          EstimateRequestStatus
  changedById       String
  changedAt         DateTime             @default(now())

  estimateRequest EstimateRequest @relation(fields: [estimateRequestId], references: [id], onDelete: Cascade)
  changedBy       User            @relation("EstimateRequestStatusChangedByUser", fields: [changedById], references: [id])

  @@index([estimateRequestId])
  @@index([changedAt])
  @@map("estimate_request_status_histories")
}
```

#### EstimateRequest (Prisma Model) - 拡張

| Field | Detail |
|-------|--------|
| Intent | 見積依頼モデルにステータスフィールドとリレーションを追加 |
| Requirements | 12.1-12.12 |

**追加フィールドとリレーション**:
```prisma
model EstimateRequest {
  // 既存フィールド...
  status                 EstimateRequestStatus @default(BEFORE_REQUEST) // ステータス（12.3）

  // 既存リレーション...
  receivedQuotations     ReceivedQuotation[]   // 受領見積書リレーション
  statusHistory          EstimateRequestStatusHistory[] // ステータス変更履歴

  // 追加インデックス
  @@index([status])
}
```

### Backend Services

#### EstimateRequestService

| Field | Detail |
|-------|--------|
| Intent | 見積依頼のCRUD操作を提供 |
| Requirements | 3.6, 3.7, 3.8, 3.9, 8.1-8.5, 9.1-9.6 |

**Responsibilities & Constraints**
- 見積依頼の作成・取得・更新・削除
- 選択項目の自動初期化（内訳書項目をEstimateRequestItemとして複製）
- 論理削除の実装
- 楽観的排他制御の実装
- 監査ログの記録

**Dependencies**
- Inbound: estimate-requests.routes -- API呼び出し (P0)
- Outbound: Prisma -- データアクセス (P0)
- Outbound: AuditLogService -- 監査ログ記録 (P1)
- External: - (外部依存なし)

**Contracts**: Service [x]

##### Service Interface

```typescript
interface EstimateRequestServiceDependencies {
  prisma: PrismaClient;
  auditLogService: IAuditLogService;
}

interface CreateEstimateRequestInput {
  name: string;
  projectId: string;
  tradingPartnerId: string;
  itemizedStatementId: string;
  method?: EstimateRequestMethod;
}

interface UpdateEstimateRequestInput {
  name?: string;
  tradingPartnerId?: string;
  itemizedStatementId?: string;
  method?: EstimateRequestMethod;
  includeBreakdownInBody?: boolean;
}

interface EstimateRequestInfo {
  id: string;
  projectId: string;
  tradingPartnerId: string;
  tradingPartnerName: string;
  itemizedStatementId: string;
  itemizedStatementName: string;
  name: string;
  method: EstimateRequestMethod;
  includeBreakdownInBody: boolean;
  createdAt: Date;
  updatedAt: Date;
}

interface OtherRequestInfo {
  estimateRequestId: string;
  estimateRequestName: string;
  tradingPartnerName: string;
}

interface ItemWithOtherRequestStatus {
  id: string;
  itemizedStatementItemId: string;
  itemizedStatementItem: ItemizedStatementItemInfo;
  selected: boolean;
  otherRequests: OtherRequestInfo[];
}

interface EstimateRequestService {
  create(input: CreateEstimateRequestInput, actorId: string): Promise<EstimateRequestInfo>;
  findById(id: string): Promise<EstimateRequestDetailInfo | null>;
  findByProjectId(
    projectId: string,
    pagination: { page: number; limit: number }
  ): Promise<PaginatedEstimateRequests>;
  update(
    id: string,
    input: UpdateEstimateRequestInput,
    actorId: string,
    expectedUpdatedAt: Date
  ): Promise<EstimateRequestInfo>;
  delete(id: string, actorId: string, expectedUpdatedAt: Date): Promise<void>;
  updateItemSelection(
    id: string,
    itemSelections: Array<{ itemId: string; selected: boolean }>,
    actorId: string
  ): Promise<void>;
  // 4.10-4.12: 他の見積依頼での選択状態を含む項目一覧を取得
  findItemsWithOtherRequestStatus(id: string): Promise<ItemWithOtherRequestStatus[]>;
}
```

- Preconditions: 有効なプロジェクトID、取引先ID、内訳書IDが必要
- Postconditions: 作成時に内訳書項目がEstimateRequestItemとして自動初期化される。**作成時にEstimateRequestStatusHistoryへ初期ステータスレコード（fromStatus: null, toStatus: BEFORE_REQUEST）を記録する**。これによりステータス変更履歴が作成時点から完全に追跡可能となる（Requirement 12.11）
- Invariants: 内訳書項目が0件の場合は作成エラー

**Initial Status History Recording**:
- EstimateRequestService.create()内で、見積依頼レコード作成と同一トランザクション内で初期ステータス履歴レコードを作成する
- 履歴レコード: `{ fromStatus: null, toStatus: 'BEFORE_REQUEST', changedById: actorId }`
- EstimateRequestStatusServiceは呼び出さず、create()内で直接EstimateRequestStatusHistoryを作成する（サービス間の循環依存を回避するため）

**updateItemSelection 改訂事項**:
- 既存の実装はチェックボックス変更のたびに個別にAPI呼び出しを行う設計であったが、改訂版ではクライアントサイドで選択状態を管理し、保存ボタン押下時に選択状態の全量を一括送信する
- updateItemSelectionメソッドのitemSelectionsパラメータに全項目の選択状態（itemId + selected）を一括で受け取る設計は変更なし
- クライアントサイドの変更のみで対応可能であり、バックエンドAPIの契約変更は不要

#### EstimateRequestTextService

| Field | Detail |
|-------|--------|
| Intent | 見積依頼文（宛先、表題、本文）の生成 |
| Requirements | 6.1-6.10 |

**Responsibilities & Constraints**
- 見積依頼方法（メール/FAX）に応じた宛先の生成
- 表題の生成（[プロジェクト名] 御見積依頼）
- 本文の生成（所定フォーマット）
- 内訳書項目の成形（チェック有無で出力内容を切り替え）
  - **2026-10-01 の再実測（Task 93.1、コミット `b85e9833` に同タスクの変更を載せた作業ツリー）**: 切り替えの未チェック側は、Task 93.1 まで項目のセクションを省くだけで「添付内訳書の通り」を出していなかった（R-39-1 の持ち越し）。現況はチェックされていないときと内訳書未紐付けのときに【内容】へ「添付内訳書の通り」を置く（Req 6 AC 9 / Req 39 AC 9）。詳細は `#### EstimateRequestTextService（改訂）` の Implementation Notes と R-39-1 を参照

**Dependencies**
- Inbound: estimate-requests.routes -- API呼び出し (P0)
- Outbound: EstimateRequestService -- 見積依頼データ取得 (P0)
- Outbound: Project -- プロジェクト情報取得 (P1)
- Outbound: TradingPartner -- 取引先情報取得 (P0)

**Contracts**: Service [x]

##### Service Interface

```typescript
interface EstimateRequestText {
  recipient: string;           // 宛先（メールアドレスまたはFAX番号）
  subject: string;             // 表題
  body: string;                // 本文
  recipientError?: string;     // 宛先エラー（メールアドレス/FAX番号未登録時）
}

interface EstimateRequestTextService {
  generateText(estimateRequestId: string): Promise<EstimateRequestText>;
}
```

- Preconditions: 有効な見積依頼IDが必要
- Postconditions: 見積依頼方法と設定に基づいたテキストが生成される
- Invariants: プロジェクト、取引先、内訳書の情報が取得可能であること

**Implementation Notes**
- Integration: EstimateRequestServiceから見積依頼データを取得し、関連エンティティの情報を組み合わせてテキストを生成
- Validation: 見積依頼方法がメールの場合はメールアドレス、FAXの場合はFAX番号の存在を検証
- Risks: 取引先にメールアドレス/FAX番号が未登録の場合のエラーハンドリング

#### ReceivedQuotationService - 改訂

| Field | Detail |
|-------|--------|
| Intent | 受領見積書のCRUD操作とファイル管理、明細行データ管理を提供 |
| Requirements | 11.1-11.30, 14.1-14.6 |

**Responsibilities & Constraints**
- 受領見積書の作成・取得・更新・削除（明細行データを含む）
- ファイルアップロード（StorageProvider経由、任意）
- 明細行データの一括作成・更新・削除
- ファイル物理削除（削除時にStorageProviderから物理削除）
- 署名付きURL生成（ファイルプレビュー用）
- 論理削除の実装
- 楽観的排他制御の実装
- ファイルまたは明細行データのいずれか一方は必須の検証

**Dependencies**
- Inbound: estimate-requests.routes -- API呼び出し (P0)
- Outbound: Prisma -- データアクセス (P0)
- Outbound: StorageProvider -- ファイルストレージ (P0)
- Outbound: SignedUrlService -- 署名付きURL生成 (P1)
- External: - (外部依存なし)

**Contracts**: Service [x], API [x]

##### Service Interface

```typescript
interface ReceivedQuotationServiceDependencies {
  prisma: PrismaClient;
  storageProvider: IStorageProvider;
}

interface LineItemInput {
  customCategory?: string;  // 任意分類（改訂: 追加）
  workType?: string;        // 工種（改訂: 追加）
  name: string;
  specification?: string;
  unit?: string;
  quantity?: number;
  unitPrice?: number;
  amount?: number;
  remarks?: string;
  sortOrder: number;
}

interface CreateReceivedQuotationInput {
  estimateRequestId: string;
  name: string;
  submittedAt: Date;
  file?: {
    buffer: Buffer;
    originalName: string;
    mimeType: string;
    size: number;
  };
  lineItems?: LineItemInput[];
}

interface UpdateReceivedQuotationInput {
  name?: string;
  submittedAt?: Date;
  file?: {
    buffer: Buffer;
    originalName: string;
    mimeType: string;
    size: number;
  };
  removeFile?: boolean; // 既存ファイルを削除する場合
  lineItems?: LineItemInput[]; // 明細行の全量置換
}

interface LineItemInfo {
  id: string;
  receivedQuotationId: string;
  sortOrder: number;
  customCategory: string | null;  // 任意分類（改訂: 追加）
  workType: string | null;        // 工種（改訂: 追加）
  name: string;
  specification: string | null;
  unit: string | null;
  quantity: number | null;
  unitPrice: number | null;
  amount: number | null;
  remarks: string | null;
}

interface ReceivedQuotationInfo {
  id: string;
  estimateRequestId: string;
  name: string;
  submittedAt: Date;
  fileName: string | null;
  fileMimeType: string | null;
  fileSize: number | null;
  lineItems: LineItemInfo[];
  totalAmount: number | null; // 明細行の金額合計（算出値）
  createdAt: Date;
  updatedAt: Date;
}

interface ReceivedQuotationService {
  create(input: CreateReceivedQuotationInput, actorId: string): Promise<ReceivedQuotationInfo>;
  findById(id: string): Promise<ReceivedQuotationInfo | null>;
  findByEstimateRequestId(estimateRequestId: string): Promise<ReceivedQuotationInfo[]>;
  update(
    id: string,
    input: UpdateReceivedQuotationInput,
    actorId: string,
    expectedUpdatedAt: Date
  ): Promise<ReceivedQuotationInfo>;
  delete(id: string, actorId: string, expectedUpdatedAt: Date): Promise<void>;
  getFilePreviewUrl(id: string): Promise<string>;
}
```

- Preconditions: 有効な見積依頼IDが必要、ファイル形式とサイズの検証
- Postconditions:
  - 作成時: ファイルがStorageProviderに保存される（ファイルが存在する場合）、明細行がDBに保存される
  - 削除時: DBレコード論理削除後、StorageProviderからファイルを物理削除（ファイルが存在する場合）
  - 更新時: 明細行は全量置換（DELETE + INSERT）。ファイル変更時は新ファイルアップロード後、旧ファイルを物理削除
- Invariants: ファイルまたは明細行データのいずれか一方は必須

##### API Contract

| Method | Endpoint | Request | Response | Errors |
|--------|----------|---------|----------|--------|
| POST | /api/estimate-requests/:id/quotations | CreateReceivedQuotationInput (multipart) | ReceivedQuotationInfo | 400, 401, 403, 404, 413, 415 |
| GET | /api/estimate-requests/:id/quotations | - | ReceivedQuotationInfo[] | 401, 403, 404 |
| GET | /api/quotations/:quotationId | - | ReceivedQuotationInfo | 401, 403, 404 |
| PUT | /api/quotations/:quotationId | UpdateReceivedQuotationInput (multipart) + updatedAt | ReceivedQuotationInfo | 400, 401, 403, 404, 409, 413, 415 |
| DELETE | /api/quotations/:quotationId | ?updatedAt（クエリ。2026-10-31 の是正） | 204 No Content | 400, 401, 403, 404, 409 |
| GET | /api/quotations/:quotationId/preview | - | { url: string } | 401, 403, 404, 422 |

**multipart/form-data フィールド構成（改訂版）**:
- `name` (string, 必須): 受領見積書名
- `submittedAt` (string, ISO8601, 必須): 提出日
- `file` (File, 任意): アップロードファイル
- `removeFile` (string, "true"/"false", 任意): 既存ファイル削除フラグ（更新時のみ）
- `lineItems` (string, JSON配列, 任意): 明細行データ（JSON.stringify済み）。各要素にcustomCategory、workTypeフィールドを含む
- `expectedUpdatedAt` (string, ISO8601, 更新時必須): 楽観的排他制御用

**Implementation Notes**
- Integration: StorageProviderを使用してファイルをアップロード（パス: `quotations/{estimateRequestId}/{quotationId}/{fileName}`）
- Validation: 許可ファイル形式（PDF, Excel, 画像）、サイズ上限10MB、ファイルまたは明細行の存在検証
- **Transaction Management**: 明細行の全量置換（DELETE + INSERT）およびReceivedQuotation本体の更新は、Prismaの`$transaction()`（interactive transaction）内で実行し、部分更新によるデータ不整合を防止する。ファイルアップロード（StorageProvider）はトランザクション外で先行実行し、DB更新失敗時はアップロード済みファイルをロールバック（削除）する
- LineItem Update Strategy: 更新時は既存明細行を全削除（DELETE）し、新しい明細行を一括作成（INSERT）する。全量置換により差分管理の複雑さを回避。DELETE + INSERTはinteractive transaction内で原子的に実行される
- File Deletion Strategy:
  - 削除時: DBレコード論理削除（deletedAt設定）-> StorageProvider.delete()でファイル物理削除
  - 更新時（ファイル変更）: 新ファイルアップロード -> DB更新（interactive transaction内）-> 旧ファイル物理削除
  - **エラー時リカバリスコープ（初期リリース）**: DB更新成功・ファイル削除失敗の場合はログ記録（`logger.error`）のみとし、孤立ファイルは定期的な手動クリーンアップで対応する。バックグラウンドジョブによる自動リトライは将来の拡張として検討し、初期リリースのスコープには含めない
- Risks: ファイル削除時のストレージとDBの整合性（DB更新を先に実行し、ファイル削除失敗は許容。初期リリースではログ記録+手動クリーンアップで対応）

#### EstimateRequestStatusService

| Field | Detail |
|-------|--------|
| Intent | 見積依頼ステータスの遷移ロジックと履歴管理 |
| Requirements | 12.1-12.11 |

**Responsibilities & Constraints**
- ステータス遷移ルールの検証
- ステータス更新と履歴記録
- 許可された遷移のみ実行
- 監査ログの記録

**Dependencies**
- Inbound: estimate-requests.routes -- API呼び出し (P0)
- Outbound: Prisma -- データアクセス (P0)
- Outbound: AuditLogService -- 監査ログ記録 (P1)

**Contracts**: Service [x]

##### Service Interface

```typescript
type EstimateRequestStatus = 'BEFORE_REQUEST' | 'REQUESTED' | 'QUOTATION_RECEIVED';

interface EstimateRequestStatusServiceDependencies {
  prisma: PrismaClient;
  auditLogService: IAuditLogService;
}

interface AllowedStatusTransition {
  status: EstimateRequestStatus;
}

interface EstimateRequestStatusHistory {
  id: string;
  estimateRequestId: string;
  fromStatus: EstimateRequestStatus | null;
  toStatus: EstimateRequestStatus;
  changedById: string;
  changedAt: Date;
  changedBy?: {
    id: string;
    displayName: string;
  };
}

interface EstimateRequestStatusService {
  getAllowedTransitions(currentStatus: EstimateRequestStatus): AllowedStatusTransition[];
  transitionStatus(
    estimateRequestId: string,
    newStatus: EstimateRequestStatus,
    actorId: string
  ): Promise<{ id: string; status: EstimateRequestStatus; updatedAt: Date }>;
  getStatusHistory(estimateRequestId: string): Promise<EstimateRequestStatusHistory[]>;
}
```

**Status Transition Rules**:
```
BEFORE_REQUEST -> REQUESTED (依頼前 -> 依頼済)
REQUESTED -> QUOTATION_RECEIVED (依頼済 -> 見積受領済)
QUOTATION_RECEIVED -> REQUESTED (見積受領済 -> 依頼済)
```

- 依頼前から依頼済への遷移は可能
- 依頼済から依頼前への遷移は不可（12.7）
- 見積受領済から依頼済への遷移は可能（12.8）

```typescript
const STATUS_TRANSITIONS: Record<EstimateRequestStatus, EstimateRequestStatus[]> = {
  BEFORE_REQUEST: ['REQUESTED'],
  REQUESTED: ['QUOTATION_RECEIVED'],
  QUOTATION_RECEIVED: ['REQUESTED'],
};
```

- Preconditions: 有効な見積依頼ID、許可された遷移先ステータス
- Postconditions: ステータス更新、履歴記録、監査ログ記録
- Invariants: 遷移ルールの厳守

**Implementation Notes**
- Integration: ProjectStatusServiceパターンを踏襲
- Validation: 遷移ルールに基づく検証、無効な遷移は400エラー
- Risks: 同時更新時のステータス不整合（楽観的排他制御で対応）

### Backend Routes

#### estimate-requests.routes

| Field | Detail |
|-------|--------|
| Intent | 見積依頼関連のRESTful APIエンドポイントを提供 |
| Requirements | All API requirements |

**Contracts**: API [x]

##### API Contract

| Method | Endpoint | Request | Response | Errors |
|--------|----------|---------|----------|--------|
| POST | /api/projects/:projectId/estimate-requests | CreateEstimateRequestInput | EstimateRequestInfo | 400, 401, 403, 404, 409 |
| GET | /api/projects/:projectId/estimate-requests | ?page, limit | PaginatedEstimateRequests | 401, 403 |
| GET | /api/estimate-requests/:id | - | EstimateRequestDetailInfo | 401, 403, 404 |
| PUT | /api/estimate-requests/:id | UpdateEstimateRequestInput + updatedAt | EstimateRequestInfo | 400, 401, 403, 404, 409 |
| DELETE | /api/estimate-requests/:id | ?updatedAt（クエリ。2026-10-31 の是正） | 204 No Content | 400, 401, 403, 404, 409 |
| PATCH | /api/estimate-requests/:id/items | { items: [{ itemId, selected }] } | 200 OK | 400, 401, 403, 404 |
| GET | /api/estimate-requests/:id/items-with-status | - | ItemWithOtherRequestStatus[] | 401, 403, 404 |
| GET | /api/estimate-requests/:id/text | - | EstimateRequestText | 401, 403, 404, 422 |
| GET | /api/estimate-requests/:id/excel | - | Blob (xlsx) | 400, 401, 403, 404 |
| POST | /api/estimate-requests/:id/quotations | multipart/form-data | ReceivedQuotationInfo | 400, 401, 403, 404, 413, 415 |
| GET | /api/estimate-requests/:id/quotations | - | ReceivedQuotationInfo[] | 401, 403, 404 |
| GET | /api/quotations/:quotationId | - | ReceivedQuotationInfo | 401, 403, 404 |
| PUT | /api/quotations/:quotationId | multipart/form-data + updatedAt | ReceivedQuotationInfo | 400, 401, 403, 404, 409, 413, 415 |
| DELETE | /api/quotations/:quotationId | ?updatedAt（クエリ。2026-10-31 の是正） | 204 No Content | 400, 401, 403, 404, 409 |
| GET | /api/quotations/:quotationId/preview | - | { url: string } | 401, 403, 404, 422 |
| PATCH | /api/estimate-requests/:id/status | { status: EstimateRequestStatus } | { id, status, updatedAt } | 400, 401, 403, 404 |
| GET | /api/estimate-requests/:id/status-history | - | EstimateRequestStatusHistory[] | 401, 403, 404 |

**Implementation Notes**
- Integration: authenticate + requirePermission ミドルウェアで認証・認可を実装
- Validation: Zodスキーマによるリクエストバリデーション。lineItemsフィールドはJSON文字列としてmultipart内で送信し、バックエンドでパース・検証。lineItemsの各要素にcustomCategory、workTypeフィールドを含むZodスキーマに更新
- Risks: 権限管理はプロジェクトの閲覧/編集権限に基づく（10.1-10.4）
  - **改訂（2026-10-27、タスク103）**: 上の項の「プロジェクトの閲覧/編集権限」は、実装上ロールの権限の表（`requirePermission`）だけを指し、案件の範囲を判定していなかった。2026-10-27 の判断（Requirement 10 の改訂と Requirement 42 の新設）で、各経路は `requirePermission` の後に `requireProjectScope` を置き、閲覧範囲外の指定を不在と同じ汎用の 404（`NOT_FOUND`）にする。上表の Errors 列の 404 には閲覧範囲外が加わり、範囲外を 403 で返す経路は無い（Requirement 42.2・42.3。詳細は「Requirement 42: 案件の閲覧範囲と出力の記録の適用」章）

### Frontend Components

#### EstimateRequestSectionCard

| Field | Detail |
|-------|--------|
| Intent | プロジェクト詳細画面の見積依頼セクションを表示 |
| Requirements | 1.1, 1.2, 1.3, 1.4, 1.5 |

**Implementation Notes**
- Integration: QuantityTableSectionCard と同様のレイアウト・スタイルを踏襲
- Validation: 見積依頼の存在有無に応じた表示切り替え
- Risks: なし

#### EstimateRequestListPage

| Field | Detail |
|-------|--------|
| Intent | 見積依頼一覧画面を提供 |
| Requirements | 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7 |

**Implementation Notes**
- Integration: ItemizedStatementListPage と同様のレイアウト・パターンを踏襲
- Validation: ページネーション、空リスト表示
- Risks: なし

#### EstimateRequestForm

| Field | Detail |
|-------|--------|
| Intent | 見積依頼の作成・編集フォームを提供 |
| Requirements | 3.1-3.9, 9.3, 9.6, 30.1-30.9 |

**Dependencies**
- Outbound: TradingPartnerSelect -- 取引先選択 (P0)
- Outbound: ItemizedStatementSelect -- 内訳書選択 (P1)

**Implementation Notes**
- Integration: TradingPartnerSelectを再利用し、`filterTypes`プロパティに`['SUBCONTRACTOR']`を指定して協力業者のみをフィルタリング
- Integration: TradingPartnerSelectコンポーネントに`filterTypes?: TradingPartnerType[]`プロパティを追加拡張する
- Integration: 内訳書選択時に項目数を事前取得し、項目が0件の内訳書は選択不可として表示（disabled + ツールチップ「項目がありません」）
- Validation: 必須項目のバリデーション、協力業者/内訳書の存在チェック
- Risks: なし

**Requirement 30対応: 宛先フィールドUI改善**

現在の`EstimateRequestForm`の宛先フィールドは素の`<select>`タグを使用しているが、`ProjectForm`の顧客名フィールドと同様に`TradingPartnerSelect`コンポーネントを使用するよう変更する。

変更対象ファイル:
- `frontend/src/components/estimate-request/EstimateRequestForm.tsx`

変更内容:
1. `TradingPartnerSelect`をインポート（`from '../projects/TradingPartnerSelect'`）
2. 宛先フィールドの`<select>`タグを`<TradingPartnerSelect>`コンポーネントに置換
3. プロパティ設定:
   - `value={tradingPartnerId}` - 選択中の取引先ID
   - `onChange={handleTradingPartnerChange}` - 取引先変更ハンドラ（IDのみ受け取るよう調整）
   - `filterTypes={['SUBCONTRACTOR']}` - 協力業者のみフィルタ
   - `error={errors.tradingPartnerId}` - バリデーションエラー表示
4. `getTradingPartners`による手動データ取得を削除（TradingPartnerSelect内部で取得するため）
5. `hasNoSubcontractors`の判定ロジックをTradingPartnerSelectの内部状態または空候補メッセージで代替
6. 既存の`handleTradingPartnerChange`のシグネチャを`TradingPartnerSelect`の`onChange`コールバック形式に調整（`ChangeEvent<HTMLSelectElement>` → `string`（取引先ID））

参考実装（ProjectForm.tsx）:
```tsx
<TradingPartnerSelect
  value={tradingPartnerId}
  onChange={setTradingPartnerId}
  onSelect={handleTradingPartnerSelect}
  filterTypes={['CUSTOMER']}
  error={errors.tradingPartnerId}
/>
```

見積依頼フォームでの適用:
```tsx
<TradingPartnerSelect
  value={tradingPartnerId}
  onChange={(id) => {
    setTradingPartnerId(id);
    setIsDirty(true);
  }}
  filterTypes={['SUBCONTRACTOR']}
  error={errors.tradingPartnerId}
/>
```

#### EstimateRequestDetailPage

| Field | Detail |
|-------|--------|
| Intent | 見積依頼詳細画面（項目選択、テキスト表示、各種アクション）を提供 |
| Requirements | 4.1-4.20, 5.1-5.3, 6.1-6.10, 7.1-7.6, 9.1, 9.2, 9.4, 9.5, 15.1-15.11 |

**Dependencies**
- Outbound: ItemSelectionPanel -- 項目選択UI (P0)
- Outbound: EstimateRequestTextPanel -- テキスト表示UI (P0)
- Outbound: ExcelExportButton -- Excel出力 (P1)
- Outbound: ClipboardCopyButton -- クリップボードコピー (P1)

**Implementation Notes**
- Integration: 項目選択の状態管理をクライアントサイドで行い、保存ボタン押下時にPATCH API呼び出しで一括保存（4.4-4.9）
- Integration: GET /api/estimate-requests/:id/items-with-status で他の見積依頼での選択状態を取得
- Integration: 受領見積書登録フォームに選択済み項目データを提供し、一括転記機能をサポート（15.1-15.11）
- Validation: 項目未選択時のExcel出力エラー
- Risks: 未保存変更がある状態でのページ離脱に対する確認ダイアログ（4.20）

#### ItemSelectionPanel - 改訂

| Field | Detail |
|-------|--------|
| Intent | 内訳書項目の選択UIを提供（クライアントサイド状態管理・保存ボタン方式、他の見積依頼での選択状態表示を含む） |
| Requirements | 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9, 4.10, 4.11, 4.12, 4.13, 4.14, 4.15, 4.16, 4.17, 4.18, 4.19, 4.20 |

**Responsibilities & Constraints**
- 内訳書項目の一覧表示とチェックボックスによる選択
- チェックボックス変更時はクライアントサイドの状態のみ更新し、サーバーへのリクエストは送信しない（4.4, 4.5）
- 「保存」ボタンの表示と、クリック時にサーバーへ選択状態を一括送信（4.6, 4.7）
- 保存成功時のフィードバック表示、失敗時のエラーメッセージ表示とサーバー状態への復元（4.8, 4.9）
- 未保存の変更が存在する場合、保存ボタンを視覚的に強調表示（4.19）
- 未保存の変更がある状態でページを離脱しようとした場合、確認ダイアログを表示（4.20）
- 見積依頼方法（メール/FAX）ラジオボタンのクライアントサイド管理（4.14）
- 他の見積依頼で選択済みの項目の視覚的な区別（背景色変更）
- 他の見積依頼の依頼先取引先名の表示（一番右の列）
- 複数の見積依頼で選択されている場合は全ての取引先名を表示
- 列ヘッダーの「カテゴリ」を「任意分類」に名称変更

**Dependencies**
- Inbound: EstimateRequestDetailPage -- 項目選択UI埋め込み (P0)
- Outbound: estimate-requests API -- 項目選択状態・他依頼情報取得 (P0)

**Contracts**: State [x]

##### State Management

```typescript
interface ItemWithOtherRequestStatus {
  id: string;
  itemizedStatementItemId: string;
  itemizedStatementItem: {
    id: string;
    customCategory: string | null;  // 改訂: category -> customCategory（任意分類）
    workType: string;
    name: string;
    specification: string | null;
    unit: string;
    quantity: number;
    unitPrice: number | null;
    amount: number | null;
  };
  selected: boolean;
  // 他の見積依頼での選択状態
  otherRequests: Array<{
    estimateRequestId: string;
    estimateRequestName: string;
    tradingPartnerName: string;
  }>;
}

interface ItemSelectionPanelProps {
  estimateRequestId: string;
  items: ItemWithOtherRequestStatus[];
  onSaveSelection: (itemSelections: Array<{ itemId: string; selected: boolean }>) => Promise<void>;
  onMethodChange?: (method: EstimateRequestMethod) => void;
  method?: EstimateRequestMethod;
  disabled?: boolean;
}

interface ItemSelectionPanelState {
  /** クライアントサイドの選択状態（サーバー状態との差分を管理） */
  localSelections: Map<string, boolean>;
  /** サーバーから取得した初期選択状態（復元用） */
  serverSelections: Map<string, boolean>;
  /** 未保存の変更が存在するか */
  hasUnsavedChanges: boolean;
  /** 保存中フラグ */
  isSaving: boolean;
}
```

**Implementation Notes**
- Integration: チェックボックス変更時はlocalSelectionsのみ更新し、hasUnsavedChangesフラグをtrueに設定する。保存ボタンクリック時にonSaveSelectionコールバックを呼び出し、全項目の選択状態を一括送信する。従来のdebounce処理は削除する
- Integration: 保存失敗時はlocalSelectionsをserverSelectionsから復元する（4.9）
- Integration: useEffect内でbeforeunloadイベントを監視し、hasUnsavedChanges=trueの場合にブラウザ離脱確認ダイアログを表示する（4.20）
- Integration: React Router のuseBlocker/usePromptを使用してSPA内ナビゲーション時の離脱確認を実装する
- Validation: 項目が存在しない場合のメッセージ表示
- Visual: 他の見積依頼で選択済みの項目は背景色を薄いオレンジ（bg-orange-50）で区別
- Visual: 未保存変更がある場合、保存ボタンにprimary色（bg-blue-600等）を適用し、通常時はsecondary色で表示
- Visual: 列ヘッダー「カテゴリ」を「任意分類」に変更
- Display: 依頼先取引先名はカンマ区切りで表示（複数の場合）
- Risks: 大量項目時のパフォーマンス（仮想スクロール検討）

#### ExcelExportButton - 改訂

| Field | Detail |
|-------|--------|
| Intent | 選択した内訳書項目のExcelファイル出力を提供 |
| Requirements | 5.1, 5.2, 5.3 |

**Implementation Notes**
- Integration: SheetJSを使用してExcelファイルを生成
- Visual: Excel列ヘッダー「カテゴリ」を「任意分類」に名称変更
- Validation: 項目が1つも選択されていない場合のエラーメッセージ表示

#### EstimateRequestTextPanel

| Field | Detail |
|-------|--------|
| Intent | 見積依頼文（宛先、表題、本文）の表示とコピー機能を提供 |
| Requirements | 6.1-6.10, 7.1-7.6 |

**Implementation Notes**
- Integration: GET /api/estimate-requests/:id/text APIを呼び出し
- Validation: メールアドレス/FAX番号未登録時のエラー表示
- Risks: Clipboard APIがブラウザで利用不可の場合のフォールバック

#### ReceivedQuotationForm - 改訂（OCR再実行対応）

| Field | Detail |
|-------|--------|
| Intent | 受領見積書の登録・編集フォームを提供（ファイルアップロード + 構造化データ入力 + 項目選択一括転記 + 既存ファイルOCR再実行） |
| Requirements | 11.1-11.30, 15.1-15.11, 16.1-16.12 |

**Responsibilities & Constraints**
- 受領見積書名、提出日の入力
- ファイルアップロード（ドラッグ&ドロップ対応）
- ファイルインラインプレビュー表示（FileInlinePreview）
- OCR/データパース処理と結果表示（OcrDataExtractor）
- **改訂: 編集画面での既存ファイルOCR/データパース実行**（16.1-16.4, 16.7-16.8）
- **改訂: 編集画面での既存ファイルのFileInlinePreview表示**（16.12）
- 構造化明細行データ入力（LineItemEditor）
- 「項目選択から転記」ボタンによる一括転記機能（15.1）
- ファイル形式とサイズのバリデーション
- ファイルまたは明細行データのいずれか必須の検証（16.9: OCR失敗時もファイルアップロードのみで保存可能）

**Dependencies**
- Inbound: ReceivedQuotationList -- フォーム呼び出し (P0)
- Outbound: FileInlinePreview -- ファイルプレビュー (P0)
- Outbound: OcrDataExtractor -- OCR/データパース (P1)
- Outbound: LineItemEditor -- 明細行入力 (P0)
- Inbound: EstimateRequestDetailPage -- 選択済み項目データの提供 (P0)
- External: received-quotations API -- 既存ファイルプレビューURL取得 (P0)

**Contracts**: State [x]

##### State Management

```typescript
interface ReceivedQuotationFormProps {
  mode: 'create' | 'edit';
  estimateRequestId: string;
  initialData?: ReceivedQuotationInfo;
  onSubmit: (data: CreateReceivedQuotationInput | UpdateReceivedQuotationInput) => Promise<void>;
  onCancel: () => void;
  isSubmitting?: boolean;
  /** 項目選択セクションの選択済み項目データ（一括転記用） */
  selectedItems?: SelectedItemForTranscription[];
  /** 既存ファイルのプレビューURL（編集時のOCR再実行用） */
  existingFilePreviewUrl?: string | null;  // 改訂: 追加（16.1, 16.2）
}

/** 一括転記用の選択済み項目データ */
interface SelectedItemForTranscription {
  customCategory: string | null;
  workType: string;
  name: string;
  specification: string | null;
  unit: string;
  quantity: number;
  remarks: string | null;
}

interface ReceivedQuotationFormState {
  name: string;
  submittedAt: Date;
  file: File | null;
  existingFileName: string | null; // 編集時の既存ファイル名
  removeFile: boolean; // 既存ファイルを削除するフラグ
  lineItems: LineItemFormData[];
  errors: {
    name?: string;
    submittedAt?: string;
    file?: string;
    content?: string; // ファイルも明細行もない場合のエラー
  };
}
```

**一括転記ロジック（15.1-15.11）**:
- 「項目選択から転記」ボタンクリック時、selectedItemsプロパティから選択済み項目を取得（15.2）
- selectedItemsが空の場合、エラーメッセージ「選択された項目がありません」を表示（15.7）
- 既存の明細行データが存在する場合（空の1行のみでない場合）、確認ダイアログを表示（15.8）
- ユーザーが「キャンセル」を選択した場合、転記を中止し既存データを保持（15.9）
- 転記実行時、各選択済み項目からLineItemFormDataを生成（15.3, 15.4）:
  - customCategory: 項目のcustomCategory
  - workType: 項目のworkType
  - name: 項目のname
  - specification: 項目のspecification
  - unit: 項目のunit
  - quantity: 項目のquantityに`formatQuantity()`を適用して小数2桁固定表示（15.3, 18.11）
  - unitPrice: 空欄（15.10）
  - amount: null（単価が空のため計算不可）
  - remarks: 項目のremarks
- 転記完了後、転記された行数を含む完了メッセージを表示（15.5, 15.6）
- 転記後もユーザーが各フィールドを自由に編集可能（15.11）

**Validation Rules（改訂版）**:
- 受領見積書名: 必須、最大200文字（11.3）
- 提出日: 必須（11.4）
- ファイル形式: PDF (.pdf), Excel (.xlsx, .xls), 画像 (.jpg, .jpeg, .png)（11.7）
- ファイルサイズ: 最大10MB（11.8）
- コンテンツ検証: ファイルがアップロードされておらず、かつすべての明細行が空の場合はエラー（11.24）

**Implementation Notes**
- Integration: ファイルアップロードのドラッグ&ドロップ対応（11.6）。ファイル選択時にFileInlinePreviewとOcrDataExtractorを起動
- Integration: 「項目選択から転記」ボタンはLineItemEditorの上部に配置し、selectedItemsプロパティが提供されている場合のみ表示する
- Validation: 必須項目チェック、ファイル形式・サイズチェック、コンテンツ存在チェック
- Visual: フォーム内にファイルプレビュー、OCR結果、明細行エディタを統合表示
- **改訂: 編集画面のOCR再実行対応（16.1-16.12）**:
  - 編集画面（mode='edit'）で既存ファイルが存在する場合: `existingFilePreviewUrl`プロパティと`initialData.fileMimeType`をOcrDataExtractorに渡す
  - OcrDataExtractorに`autoStart={false}`を設定し、手動トリガーモードで起動（ユーザーが「OCR実行」ボタンをクリックして開始）
  - 新規アップロード時（selectedFile !== null）: 従来通りOcrDataExtractorに`file`プロパティで渡し`autoStart={true}`（自動開始）
  - 既存ファイルの場合もFileInlinePreviewに`existingPreviewUrl`を渡してプレビュー表示する
  - OCR処理の成功・失敗にかかわらず、ファイルアップロードのみでの保存を許可（16.9）（既存バリデーションで対応済み）

#### FileInlinePreview - 改訂（PDFページナビゲーション対応）

| Field | Detail |
|-------|--------|
| Intent | アップロードされたファイルのインラインプレビューを表示（PDFはページナビゲーション付き全ページ閲覧に対応） |
| Requirements | 13.1, 13.2, 13.3, 13.4, 17.6 |

**Responsibilities & Constraints**
- PDFファイル: react-pdfによるPDFビューア表示 + **ページナビゲーション機能（前ページ/次ページボタン、現在ページ/総ページ数表示）**（13.2, 17.6）
- 画像ファイル: `<img>`タグによるインライン画像表示（13.3）
- Excelファイル: SheetJS（xlsx）でパースし、テーブル形式で表示（13.4）
- ファイルタイプに応じたプレビュー方法の自動選択

**Dependencies**
- Inbound: ReceivedQuotationForm -- プレビュー表示 (P0)
- External: react-pdf 10.3.0 -- PDFレンダリング (P0)
- External: xlsx 0.20.3 -- Excelパース (P0)

**Contracts**: State [x]

##### State Management

```typescript
interface FileInlinePreviewProps {
  file: File | null;
  existingPreviewUrl?: string; // 編集時の既存ファイルプレビューURL
  fileMimeType?: string;
}

interface FileInlinePreviewState {
  previewType: 'pdf' | 'image' | 'excel' | 'none';
  pdfUrl: string | null;
  imageUrl: string | null;
  excelData: Array<Array<string | number | null>> | null;
  isLoading: boolean;
  error: string | null;
  // 改訂: PDFページナビゲーション（17.6）
  currentPage: number;  // 現在表示中のページ番号（1始まり）
  totalPages: number;   // PDF総ページ数
}
```

- **現況（タスク 94.1。下流の利用者が足した任意の props）**: 上の `FileInlinePreviewProps` は本スペックが書いた3つの props の記録として残す。実装の `FileInlinePreviewProps` は、これに加えて下流の quantity-table-generation スペック（数量表の取り込みダイアログ）が足した既定値つきの任意の props を2つ持つ——`showPageNavigationForSinglePage?: boolean`（同スペックのタスク 96.2。既定 false。総ページ数1の PDF でもページナビゲーションを出すか。既定では本スペックの「1ページなら出さない」（17.6）を保つ）と、`resizeStorageKey?: string`（同スペックのタスク 97.9。既定は `architrack:received-quotation:preview-height`。縦幅の保存キーを `useResizableHeight` へ渡す。取り込みダイアログは `architrack:quantity-table-import:preview-height` を渡し、受領見積書登録と縦幅を共有しない）。`grep -cE 'showPageNavigationForSinglePage\?: boolean|resizeStorageKey\?: string' frontend/src/components/estimate-requests/FileInlinePreview.tsx` の出力が `2`（2026-10-01、コミット `05ba46fb`、リポジトリルートで実測）。本スペックの呼び出し側はどちらも渡さず既定値で動く。既定と異なる値を渡すのは `frontend/src/components/quantity-table-import/ImportDialog.tsx` だけである（`git grep -nE 'showPageNavigationForSinglePage|resizeStorageKey' -- frontend/src/components/quantity-table-import/` の出力が同ファイルの2行。2026-10-01、コミット `05ba46fb`）。下流の側の記録は quantity-table-generation の設計文書の「インラインプレビューの実体（タスク 96.2…）」の項にある。`### Components and Interfaces - 改訂（Requirements 36-38）` の `function useResizableHeight(): ResizableHeightHandle` も同じ理由で実装（保存キーを任意の引数に取る形）から遅れている
- **再評価が必要なトリガー（タスク 94.1）**: `FileInlinePreview` の props・ページナビゲーションの表示条件・縦幅の保存と復元を変えるときは、本スペックの検証に加えて、下流の取り込みダイアログ（`frontend/src/components/quantity-table-import/ImportDialog.tsx`）を再検証すること（`e2e/specs/quantity-tables/import-e2e.spec.ts` を含む）。2つの props の既定値が本スペックの挙動を変えないことは、下流のタスク 96.2 / 97.9 が本スペックの E2E を再走して確かめている

**Implementation Notes**
- Integration: PDFプレビューはreact-pdfの`<Document>` + `<Page>`コンポーネントを使用。PDF.jsのworkerをViteで設定
- **改訂: PDFページナビゲーション（17.6）**: `<Document onLoadSuccess={({numPages}) => setTotalPages(numPages)}>`で総ページ数を取得し、`<Page pageNumber={currentPage}>`で現在ページを表示。前ページ/次ページボタンと「ページ X / Y」テキストを表示。1ページ目では「前へ」ボタンを非活性、最終ページでは「次へ」ボタンを非活性にする
- Integration: ExcelプレビューはXLSX.read()でパース後、sheet_to_jsonで2次元配列に変換し、HTMLテーブルとして表示
- Integration: 画像プレビューはURL.createObjectURL()でBlobURLを生成し、`<img>`タグで表示
- Validation: ファイルタイプの判定はfileMimeTypeを使用
- Risks: 大容量PDFファイルのレンダリング負荷（ページナビゲーションにより1ページずつ表示で軽減）。大容量Excelの先頭100行のみ表示

#### OcrDataExtractor - 改訂（PDFテキスト抽出ハイブリッドアプローチ・OCR再実行・リトライ対応）

| Field | Detail |
|-------|--------|
| Intent | OCR/データパースによるテキスト抽出と構造化データ取り込み機能を提供。PDFファイルに対してpdfjs-distテキスト抽出+Tesseract OCRフォールバックのハイブリッドアプローチを採用。編集画面での既存ファイルOCR再実行とリトライ機能を含む |
| Requirements | 13.5-13.14, 16.1-16.12, 17.1-17.8 |

**Responsibilities & Constraints**
- PDF/画像ファイル: **PDFはpdfjs-distのgetTextContent() APIによるテキスト抽出を優先し、テキストが不十分な場合（スキャンPDF）のみCanvas→Tesseract OCRフォールバックを実行**（17.1, 17.3, 17.4）。画像ファイルは従来通りTesseract.jsによるOCR処理（13.5）
- Excelファイル: SheetJS（xlsx）によるデータパース（直接データ読み取り）（13.6）
- 処理中インジケーター表示（13.7）
- 抽出結果をテキストデータとして表示（13.8）
- 抽出テキストの選択・コピー可能表示（13.9）
- 一括取り込みボタンによる明細行への自動入力（13.10-13.13）
- OCR/パースエラー時のフォールバック（13.14）
- **改訂: 手動トリガーモード**: `autoStart`プロパティがfalseの場合、OCR/パース処理を自動開始せず「OCR実行」/「データパース実行」ボタンを表示する（16.1, 16.7）
- **改訂: リトライ機能**: OCR/パース処理が失敗した場合に「OCRリトライ」ボタンを表示し、再実行を可能にする（16.5, 16.6）
- **改訂: ファイルURL対応**: `fileUrl`プロパティで署名付きURLからファイルを取得してOCR処理を実行する（16.2, 16.8）
- **改訂: PDFテキスト抽出ハイブリッドアプローチ**: PDFファイルに対してpdfjs-distのgetTextContent() APIで全ページからテキストを直接抽出する（17.1, 17.2）。抽出テキストが閾値（50文字）以上の場合はそのまま使用し、閾値未満の場合（スキャンPDF）はCanvas描画→画像変換→Tesseract OCRにフォールバックする（17.3, 17.4）

**Dependencies**
- Inbound: ReceivedQuotationForm -- 抽出処理呼び出し (P0)
- Outbound: LineItemEditor -- 抽出データの一括取り込み (P0)
- External: pdfjs-dist (react-pdf経由) -- PDFテキスト抽出・Canvas描画 (P0)
- External: Tesseract.js 7.0.0 -- OCR処理（画像・スキャンPDFフォールバック）(P0)
- External: xlsx 0.20.3 -- Excelデータパース (P0)

**Contracts**: State [x]

##### State Management

```typescript
interface OcrDataExtractorProps {
  /** 処理対象ファイル（新規アップロード時） */
  file: File | null;
  /** 処理対象ファイルのURL（編集時の既存ファイル） */
  fileUrl?: string | null;
  /** 既存ファイルのMIMEタイプ（fileUrl使用時に必須） */
  fileMimeType?: string | null;
  /** 一括取り込み時のコールバック */
  onImportLineItems: (items: LineItemFormData[]) => void;
  /** 自動開始フラグ（デフォルト: true） */
  autoStart?: boolean;
}

interface OcrDataExtractorState {
  status: 'idle' | 'processing' | 'completed' | 'error';
  progress: number; // 0-100
  extractedText: string | null;
  parsedLineItems: LineItemFormData[] | null;
  errorMessage: string | null;
  importCompleted: boolean;
}
```

**OCR/パース処理フロー（改訂版 - ハイブリッドアプローチ）**:

1. **新規アップロード時（autoStart=true）**: `file`プロパティのファイル変更をトリガーに自動実行
2. **編集画面 既存ファイル時（autoStart=false）**:
   a. 「OCR実行」/「データパース実行」ボタンを表示（16.1, 16.7）
   b. ユーザーがボタンクリック → `fileUrl`から署名付きURLでファイルをfetch → Blobに変換 → Fileオブジェクト生成
   c. 生成したFileオブジェクトに対してOCR/パース処理を実行
3. **PDFファイルの処理フロー（ハイブリッドアプローチ）**（17.1-17.4）:
   a. FileオブジェクトからArrayBufferを読み取り、pdfjs-distの`getDocument()`でPDFドキュメントを取得
   b. 全ページ（1〜numPages）を順に`page.getTextContent()`で処理し、テキストアイテムを結合（17.2）
   c. 抽出テキスト量の判定: テキスト文字数が閾値（50文字）以上か
      - **テキストPDF（閾値以上）**: pdfjs-dist抽出テキストをそのまま使用（高速・高精度）（17.3）
      - **スキャンPDF（閾値未満）**: 各ページをCanvas描画→**画像前処理パイプライン**→`canvas.toBlob()`で画像化→Tesseract.jsでOCR実行（17.4, 19.1-19.6）
   d. スキャンPDFフォールバック時は、pdfjs-distの`page.render()`でCanvas描画し、**画像前処理パイプライン（19.2-19.5）を適用後**、描画結果をPNG画像に変換してTesseract.jsに渡す
   e. **改訂: スキャンPDFフォールバック画像前処理パイプライン（19.1-19.7）**:
      - Canvas描画スケールを`CANVAS_RENDER_SCALE = 4.0`に引き上げ（19.1。従来: 2.0）
      - Canvas描画後に`context.getImageData()`でピクセルデータを取得
      - **Step 1: グレースケール変換（19.2）**: RGB加重平均（0.299R + 0.587G + 0.114B）で各ピクセルをグレースケール値に変換
      - **Step 2: 大津の二値化（19.3）**: ヒストグラムからクラス間分散を最大化する閾値を自動算出し、各ピクセルを0（黒）または255（白）に変換
      - **Step 3: 水平線除去（19.4）**: 各行を走査し、連続する黒ピクセル（値=0）のランレングスが画像幅×30%以上の場合、そのランを白ピクセル（255）で置換
      - **Step 4: 垂直線除去（19.5）**: 各列を走査し、連続する黒ピクセルのランレングスが画像高さ×30%以上の場合、そのランを白ピクセル（255）で置換
      - `context.putImageData()`で前処理済み画像をCanvasに書き戻し、`canvas.toBlob()`でPNG変換
      - 全処理はCanvas APIのgetImageData/putImageDataのみで実装し、新規外部依存なし（19.7）
4. **画像ファイルの処理フロー**: 従来通りTesseract.jsのworker.recognize()で直接OCR実行
5. **OCR失敗時リトライ（16.5, 16.6）**:
   a. エラー表示エリアに「OCRリトライ」ボタンを追加表示
   b. リトライボタンクリック → 同一ファイルに対してOCR処理を再実行
   c. 処理中はリトライボタンを非活性化（16.11）
6. 完了: 抽出テキスト表示 + パース済み構造化データ保持（17.5）
7. ユーザーが「一括取り込み」ボタンクリック -> onImportLineItemsコールバック実行（16.10）
8. 「取り込み結果の確認・修正を促すメッセージ」表示（13.13）

**テキストから構造化データへの変換ロジック（改訂版2 - ゴミ行フィルタ・集計行除外対応）**:
- OCRテキストをタブ区切りまたはスペース区切りで行分割
- **改訂: ゴミ行フィルタ（20.1, 20.2）**: 行分割直後に以下のフィルタを適用（20.5）:
  - 漢字（\u4E00-\u9FFF）、ひらがな（\u3040-\u309F）、カタカナ（\u30A0-\u30FF）、英数字（a-zA-Z0-9）のいずれも含まない行を除外（20.1）
  - 空白を除いた文字数が2文字以下の行を除外（20.2）
- **改訂: 集計行除外（20.3）**: 以下のキーワードを含む行を明細行変換対象から除外:
  - キーワード: 合計、小計、直接工事費、諸経費、一般管理費、値引き、消費税
- **改訂: カンマ区切り数値正規化（20.4）**: 数値認識の前処理として、カンマ区切り数値パターン（例: `1,234,567`）からカンマを除去して数値として認識
- 各行から任意分類、工種、名称、規格、単位、数量、単価を推定（パターンマッチング）
- Excelデータはヘッダー行検出後、列マッピングにより自動変換（任意分類、工種列を含む）。ゴミ行フィルタ・集計行除外はExcelパース処理には適用しない（20.6）
- 変換精度は完璧でないため、手動修正を前提とする設計
- **改訂: 数値表示形式の適用（18.10）**: 一括取り込み時にLineItemFormDataを生成する際、数量は`formatQuantity()`（小数2桁固定）、単価は`formatUnitPrice()`（整数丸め）を適用し、金額は`calculateAmount()`で再計算する。これにより取り込み直後から統一された表示形式が適用される

**Implementation Notes**
- Integration: **PDFテキスト抽出**: pdfjs-distの`getDocument()`でPDFを読み込み、各ページの`getTextContent()`でテキストアイテムを取得。テキストアイテムの`str`プロパティを結合してテキストを構築する。pdfjs-distはreact-pdfの依存として既にインストール済みであり、`import { getDocument } from 'pdfjs-dist'`で直接利用可能（17.1）
- Integration: **スキャンPDFフォールバック**: `page.getViewport({ scale: 4.0 })`でビューポートを取得し（19.1）、Canvas要素を作成して`page.render()`で描画。**描画後に画像前処理パイプラインを適用（19.2-19.5）**: `context.getImageData()`でImageDataを取得→グレースケール変換→大津の二値化→水平線除去→垂直線除去→`context.putImageData()`でCanvasに書き戻し。`canvas.toBlob('image/png')`で画像Blobに変換し、Tesseract.jsの`worker.recognize()`に渡す。全ページの結果を結合する（17.4）
- Integration: **画像前処理の実装構成（19.7）**: 全処理は`pdf-text-extractor.ts`内にpure functionとして実装する。`preprocessImageData(imageData: ImageData): ImageData`を公開関数とし、内部で`toGrayscale()`、`otsuBinarize()`、`removeHorizontalLines()`、`removeVerticalLines()`の4ステップを順次適用する。Canvas APIのgetImageData/putImageDataのみを使用し、新規npm依存は追加しない
- Integration: **閾値判定**: 全ページのテキスト結合後、空白を除いた文字数が50文字以上であればテキストPDFと判定。閾値は定数`PDF_TEXT_THRESHOLD = 50`として定義する（17.3）
- Integration: 画像ファイルは従来通りTesseract.js 7.0.0のcreateWorker()でワーカーを初期化し、worker.recognize()でOCR実行。言語は'jpn'（日本語）を使用
- Integration: ExcelパースはXLSX.read() + XLSX.utils.sheet_to_jsonで構造化データを抽出
- Validation: テキスト抽出/OCR処理のタイムアウト（30秒）を設定し、超過時はエラー表示（17.8）
  - **現況（タスク 94.1。下流の利用者が足した任意の引数）**: `pdf-text-extractor.ts` の `extractPdfHybrid` / `extractPdfWithOcrFallback` は、下流の quantity-table-generation スペックのタスク 97.8 が足した任意の3番目の引数 `options: PdfExtractionOptions = {}`（`{ signal?: AbortSignal }`）を持つ。中断されると工程の区切りと認識の待ちで打ち切り、Tesseract.js のワーカーを終了して `AbortError` で失敗する。省略時の挙動は従来どおりである。`grep -cE 'options: PdfExtractionOptions = \{\}' frontend/src/components/estimate-requests/pdf-text-extractor.ts` の出力が `2`（2026-10-01、コミット `05ba46fb`、リポジトリルートで実測）。**本スペックの `OcrDataExtractor.tsx` はシグナルを渡さない**（`grep -c signal frontend/src/components/estimate-requests/OcrDataExtractor.tsx` の出力が `0`。2026-10-01、コミット `05ba46fb`）ため、上の30秒のタイムアウトは表示を打ち切るだけで、時間切れ後も OCR が裏で完走しうる挙動は変わらない。シグナルを渡すのは下流の `frontend/src/components/quantity-table-import/pdf-ocr-extractor.ts` である。下流の側の記録は quantity-table-generation の設計文書の「現況（タスク 97.8…）」の項にある
  - **現況（タスク 96.1、2026-10-06、コミット `00147512`、リポジトリルートで実測）**: 上の項はタスク 94.1 の時点の記述として残す。`OcrDataExtractor.tsx` の `processPdfHybrid` は Tesseract.js のフォールバックに入る前に `AbortController` を作り、その signal を `extractPdfHybrid` の第3引数（`{ signal }`）へ渡す。30秒の時間切れのときとアンマウントのときに abort し、ワーカーが終了する（`frontend/src/__tests__/components/estimate-requests/OcrDataExtractor.pdfAbort.test.tsx`）。`grep -c signal frontend/src/components/estimate-requests/OcrDataExtractor.tsx` の出力が `2`。`pdf-text-extractor.ts` の引数・戻り値・中断の扱いは変えていないため、下の再評価のトリガーは発火していない（それでも本スペックの機能検証で `e2e/specs/quantity-tables/import-e2e.spec.ts` 46 件の緑を確かめた）。Claude Vision の段階で中断した場合と、処理中にファイルを差し替えた場合は、この中断の対象外である
  - **再評価が必要なトリガー（タスク 94.1）**: `extractPdfHybrid` / `extractPdfWithOcrFallback` / `renderPdfPagesToBase64` の引数・戻り値・中断の扱いを変えるときは、本スペックの検証に加えて、下流の取り込みダイアログの PDF 経路（`frontend/src/components/quantity-table-import/pdf-ocr-extractor.ts`。`e2e/specs/quantity-tables/import-e2e.spec.ts` を含む）を再検証すること。**`options` の追加そのものは、下流のタスク 97.8 が単体の検証だけで確かめており、本スペックの E2E は再走していない**（本スペックのタスク 94 の経緯の記述による）
- Risks: スキャンPDFのCanvas描画→画像前処理→OCR処理は時間がかかる可能性がある。scale 4.0への引き上げ（19.1）によりCanvas画像サイズが4倍（面積16倍）になるため、PDFページ数が多い場合のメモリ使用量に注意。ただしCanvas参照は各ページ処理後に即座に解放される（既存実装）
- **改訂: ファイルURL→Fileオブジェクト変換**: `fileUrl`からfetch APIでBlobを取得し、`new File([blob], fileName, { type: mimeType })`でFileオブジェクトを生成する。これにより既存のprocessOcr/processExcelロジックを再利用可能
- **改訂: リトライ実装**: `retryCount` stateを用いてuseEffectの依存配列に含め、リトライ時にカウントをインクリメントすることで再実行をトリガー
- **改訂: pdfjs-dist workerの設定**: react-pdfの`pdfjs.GlobalWorkerOptions.workerSrc`設定を共有する。OcrDataExtractorではpdfjs-distのAPIを直接使用してテキスト抽出するが、workerの初期化はFileInlinePreviewと同じ設定を使用する
- **バンドルサイズ・WASM初期化対策**:
  - OcrDataExtractorコンポーネントは`React.lazy()`による動的インポートで遅延ロードし、フロントエンド全体のバンドルサイズへの影響を回避する
  - Tesseract.jsのワーカーおよび日本語OCRモデル（15MB超）は、受領見積書登録フォームの表示時に非同期プリフェッチを開始する（`useEffect`内でワーカー初期化を事前実行）
  - OCR処理の初回実行時にWASMバイナリとトレーニングデータのダウンロードが発生するため、プリフェッチ中はUI上に「OCR準備中...」のインジケーターを表示し、ユーザーの待機体験を改善する
  - `React.Suspense`のfallbackにはスケルトンUIを表示し、コンポーネント遅延ロード中の視覚的フィードバックを提供する

#### LineItemEditor - 改訂（数値表示形式・丸め規則対応）

| Field | Detail |
|-------|--------|
| Intent | 受領見積書の構造化明細行データ入力エディタを提供（数値表示形式・丸め規則を含む） |
| Requirements | 11.9-11.21, 18.1-18.12 |

**Responsibilities & Constraints**
- 明細行の追加・削除・編集UI
- フィールド: 任意分類、工種、名称、規格、単位、数量、単価、金額（自動計算）、備考（11.10 改訂）
- 金額の自動計算: 数量 x 単価（11.11, 11.12）
- 全明細行の金額合計の自動計算（11.13）
- 初期表示時に1行の空明細行を表示（11.14）
- 明細行追加・削除（11.15-11.18）
- 最終行の削除不可（11.19）
- Tab キーによるフィールド間移動（11.20, 11.21）
- **改訂: 数値表示形式と丸め規則（18.1-18.12）**:
  - 数量: 小数2桁常時表示（例: 1.00、2.50、10.25）。フォーカスアウト時に`toFixed(2)`でフォーマット適用（18.1, 18.2, 18.7）
  - 単価: 小数第1位で四捨五入して常時整数表示（例: 1234）。フォーカスアウト時に`Math.round()`で丸めた整数値にフォーマット適用（18.3, 18.4, 18.8）
  - 金額: 数量（小数2桁精度）×単価（整数）の自動計算結果を小数第1位で四捨五入して整数表示（18.5, 18.6, 18.9）
  - 合計金額: 整数表示（小数第1位で四捨五入）（18.12）

**Dependencies**
- Inbound: ReceivedQuotationForm -- エディタ埋め込み (P0)
- Inbound: OcrDataExtractor -- 一括取り込みデータ受信 (P1)

**Contracts**: State [x]

##### State Management

```typescript
interface LineItemFormData {
  id: string; // クライアントサイド一時ID（uuid or nanoid）
  customCategory: string;  // 任意分類（改訂: 追加）
  workType: string;        // 工種（改訂: 追加）
  name: string;
  specification: string;
  unit: string;
  quantity: string; // 入力用は文字列、送信時にnumber変換
  unitPrice: string; // 入力用は文字列、送信時にnumber変換
  amount: number | null; // 自動計算値
  remarks: string;
}

interface LineItemEditorProps {
  lineItems: LineItemFormData[];
  onLineItemsChange: (items: LineItemFormData[]) => void;
  disabled?: boolean;
}

// フィールド順序（Tabキー移動用）- 改訂: customCategory, workTypeを先頭に追加
const FIELD_ORDER: (keyof LineItemFormData)[] = [
  'customCategory',
  'workType',
  'name',
  'specification',
  'unit',
  'quantity',
  'unitPrice',
  'remarks',
];

// ============================================================================
// 数値表示形式・丸め規則（Requirement 18）
// ============================================================================

/**
 * 数量を小数2桁固定でフォーマットする（18.1, 18.2, 18.7）
 * フォーカスアウト時に適用する
 */
function formatQuantity(value: string): string {
  const num = parseFloat(value);
  if (isNaN(num)) return value;
  return num.toFixed(2);
}

/**
 * 単価を小数第1位で四捨五入して整数にフォーマットする（18.3, 18.4, 18.8）
 * フォーカスアウト時に適用する
 */
function formatUnitPrice(value: string): string {
  const num = parseFloat(value);
  if (isNaN(num)) return value;
  return String(Math.round(num));
}

/**
 * 金額を計算する（18.5, 18.6, 18.9 改訂）
 *
 * 数量（小数2桁精度）×単価（整数）の計算結果を
 * 小数第1位で四捨五入して整数で保持する
 */
function calculateAmount(quantity: string, unitPrice: string): number | null {
  const q = parseFloat(quantity);
  const p = parseFloat(unitPrice);
  if (isNaN(q) || isNaN(p)) return null;
  // 18.9: 数量×単価の結果を小数第1位で四捨五入して整数
  return Math.round(q * p);
}

// 合計金額計算（18.12: 整数表示）
function calculateTotalAmount(items: LineItemFormData[]): number {
  return items.reduce((sum, item) => sum + (item.amount ?? 0), 0);
}
```

**Implementation Notes**
- Integration: 各フィールドのonChangeで数量・単価変更時に金額を自動再計算。合計金額はuseMemoで算出
- Integration: Tabキーフォーカス移動はtabIndexの適切な設定とonKeyDownハンドラで実装。最終フィールドTab時は次行の最初のフィールドへ移動（11.21）
- Validation: 明細行が1行のみの場合は削除ボタン非活性（11.19）
- Visual: テーブル形式レイアウト。各行にNo列、任意分類、工種、名称、規格、単位、数量、単価、金額（読み取り専用）、備考、操作列（削除ボタン）を表示。末尾に合計行を表示
- **改訂: 数値フォーマット（18.7, 18.8）**: 数量フィールドのonBlurイベントで`formatQuantity()`を適用し小数2桁固定表示にフォーマットする。単価フィールドのonBlurイベントで`formatUnitPrice()`を適用し小数第1位で四捨五入した整数値にフォーマットする。フォーマット適用後に金額を再計算する
- **改訂: 金額表示（18.5, 18.6, 18.12）**: 金額フィールドおよび合計金額は整数表示（小数点以下なし）。`calculateAmount()`の戻り値がそのまま整数であるため、表示時に追加フォーマットは不要
- **改訂: 外部データ取り込み時のフォーマット適用（18.10, 18.11）**: OcrDataExtractorからの一括取り込みデータおよびReceivedQuotationFormからの項目選択転記データに対して、数量は`formatQuantity()`、単価は`formatUnitPrice()`を適用してからLineItemFormDataに設定する。金額は`calculateAmount()`で再計算する
- Risks: 大量行入力時のレンダリングパフォーマンス（50行超で仮想スクロール検討）

#### ReceivedQuotationList - 改訂

| Field | Detail |
|-------|--------|
| Intent | 受領見積書の一覧表示と操作UIを提供 |
| Requirements | 11.1, 11.25-11.27, 11.28-11.30 |

**Responsibilities & Constraints**
- 登録済み受領見積書の一覧表示
- 「受領見積書登録」ボタンの表示
- ファイル有無の表示（アイコン）
- 明細行数と合計金額の表示
- 編集・削除アクションの提供

**Dependencies**
- Inbound: EstimateRequestDetailPage -- 一覧埋め込み (P0)
- Outbound: ReceivedQuotationForm -- 登録/編集フォーム (P1)
- Outbound: estimate-requests API -- 一覧取得 (P0)

**Contracts**: State [x]

##### State Management

```typescript
interface ReceivedQuotationListProps {
  estimateRequestId: string;
  quotations: ReceivedQuotationInfo[];
  onAddClick: () => void;
  onEditClick: (quotation: ReceivedQuotationInfo) => void;
  onDeleteClick: (quotation: ReceivedQuotationInfo) => void;
  onPreviewClick: (quotation: ReceivedQuotationInfo) => void;
  disabled?: boolean;
}
```

**Implementation Notes**
- Integration: 一覧表示には受領見積書名、提出日、ファイル有無アイコン、明細行数、合計金額、登録日時を表示（11.27）
- Validation: 削除確認ダイアログを表示（11.30）
- Visual: ファイルタイプに応じたアイコン表示（PDF/Excel/画像）。ファイルなしの場合はアイコン非表示

#### StatusBadge

| Field | Detail |
|-------|--------|
| Intent | 見積依頼のステータスを視覚的に表示 |
| Requirements | 12.1, 12.4, 12.12 |

**Responsibilities & Constraints**
- 現在のステータスをバッジ形式で表示
- ステータスごとに異なる色で視覚的に区別

**Dependencies**
- Inbound: EstimateRequestDetailPage -- ステータス表示 (P0)
- Inbound: EstimateRequestListTable -- 一覧ステータス表示 (P0)

**Contracts**: State [x]

##### State Management

```typescript
type EstimateRequestStatus = 'BEFORE_REQUEST' | 'REQUESTED' | 'QUOTATION_RECEIVED';

interface StatusBadgeProps {
  status: EstimateRequestStatus;
  size?: 'sm' | 'md' | 'lg';
}

const STATUS_DISPLAY: Record<EstimateRequestStatus, { label: string; color: string }> = {
  BEFORE_REQUEST: { label: '依頼前', color: 'bg-gray-100 text-gray-800' },
  REQUESTED: { label: '依頼済', color: 'bg-blue-100 text-blue-800' },
  QUOTATION_RECEIVED: { label: '見積受領済', color: 'bg-green-100 text-green-800' },
};
```

**Implementation Notes**
- Visual: Tailwind CSSによるバッジスタイリング
- Accessibility: ステータス変更時のaria-live通知

#### StatusTransitionButton

| Field | Detail |
|-------|--------|
| Intent | ステータス遷移ボタンを提供 |
| Requirements | 12.5-12.10 |

**Responsibilities & Constraints**
- 現在のステータスに応じた遷移ボタンの表示/非表示
- 遷移実行とフィードバック表示

**Dependencies**
- Inbound: EstimateRequestDetailPage -- 遷移ボタン表示 (P0)
- Outbound: EstimateRequestStatusService -- ステータス更新 (P0)

**Contracts**: State [x]

##### State Management

```typescript
interface StatusTransitionButtonProps {
  currentStatus: EstimateRequestStatus;
  estimateRequestId: string;
  onStatusChange: (newStatus: EstimateRequestStatus) => void;
  disabled?: boolean;
}

// ボタン表示ルール
// BEFORE_REQUEST: 「依頼済にする」ボタンを表示（12.5）
// REQUESTED: 「見積受領済にする」ボタンを表示（12.6）、「依頼前に戻す」は非表示（12.7）
// QUOTATION_RECEIVED: 「依頼済に戻す」ボタンを表示（12.8）
```

**Implementation Notes**
- Integration: PATCH /api/estimate-requests/:id/status APIを呼び出し
- Validation: 遷移ルールに基づくボタン表示制御
- Visual: 更新完了時のトースト通知（12.10）

## Data Models

### Domain Model

**Aggregates and Boundaries**:
- EstimateRequest: 見積依頼のルートエンティティ
- EstimateRequestItem: EstimateRequestに従属するエンティティ（項目選択状態）
- ReceivedQuotation: EstimateRequestに従属するエンティティ（受領見積書）
- ReceivedQuotationLineItem: ReceivedQuotationに従属するエンティティ（明細行データ）

**Entities**:
- EstimateRequest: id, name, method, includeBreakdownInBody, status
- EstimateRequestItem: id, selected
- ReceivedQuotation: id, name, submittedAt, filePath, fileName, fileMimeType, fileSize
- ReceivedQuotationLineItem: id, sortOrder, customCategory, workType, name, specification, unit, quantity, unitPrice, amount, remarks

**Business Rules & Invariants**:
- 見積依頼は必ず1つのプロジェクト、1つの取引先、1つの内訳書に紐付く
- 内訳書に項目がない場合は見積依頼を作成できない
- 取引先は協力業者（SUBCONTRACTOR）タイプを持つ必要がある（types配列にSUBCONTRACTORを含む）
- 受領見積書はファイルまたは明細行データのいずれか一方は必須（両方も可）
- 受領見積書の金額フィールドは数量と単価の積として自動計算される
- 見積依頼のステータスは定義された遷移ルールに従う

**内訳書削除制限**:
- 見積依頼が紐付いている内訳書の削除は制限される（RESTRICT）
- 内訳書削除を試みた際に、紐付く見積依頼が存在する場合はエラーを返す
- エラーメッセージ: 「この内訳書は見積依頼で使用されているため、削除できません」
- 注: 内訳書には項目の追加・削除機能がないため、項目レベルのロックは不要

### Logical Data Model

**Entity Relationships**:
```
Project 1--* EstimateRequest
TradingPartner 1--* EstimateRequest
ItemizedStatement 1--* EstimateRequest
EstimateRequest 1--* EstimateRequestItem
EstimateRequest 1--* ReceivedQuotation
EstimateRequest 1--* EstimateRequestStatusHistory
ReceivedQuotation 1--* ReceivedQuotationLineItem
ItemizedStatementItem 1--* EstimateRequestItem
User 1--* EstimateRequestStatusHistory (changedBy)
```

**Referential Integrity**:
- EstimateRequest.projectId -> Project.id (CASCADE DELETE)
- EstimateRequest.tradingPartnerId -> TradingPartner.id (RESTRICT)
- EstimateRequest.itemizedStatementId -> ItemizedStatement.id (RESTRICT)
- EstimateRequestItem.estimateRequestId -> EstimateRequest.id (CASCADE DELETE)
- EstimateRequestItem.itemizedStatementItemId -> ItemizedStatementItem.id (RESTRICT)
- ReceivedQuotation.estimateRequestId -> EstimateRequest.id (CASCADE DELETE)
- ReceivedQuotationLineItem.receivedQuotationId -> ReceivedQuotation.id (CASCADE DELETE)
- EstimateRequestStatusHistory.estimateRequestId -> EstimateRequest.id (CASCADE DELETE)
- EstimateRequestStatusHistory.changedById -> User.id (RESTRICT)

**内訳書削除制約（既存サービスへの影響）**:
- ItemizedStatementService.delete(): 見積依頼が紐付いている内訳書の削除を禁止
- 判定ロジック: EstimateRequestテーブルでitemizedStatementIdの存在チェック（deletedAt IS NULL）

### Physical Data Model

**Table: estimate_requests**

| Column | Type | Constraints | Notes |
|--------|------|-------------|-------|
| id | UUID | PK, NOT NULL | 主キー |
| project_id | UUID | FK, NOT NULL | プロジェクト参照 |
| trading_partner_id | UUID | FK, NOT NULL | 取引先参照 |
| itemized_statement_id | UUID | FK, NOT NULL | 内訳書参照 |
| name | VARCHAR(200) | NOT NULL | 見積依頼名 |
| method | VARCHAR(10) | NOT NULL, DEFAULT 'EMAIL' | EMAIL/FAX |
| include_breakdown_in_body | BOOLEAN | NOT NULL, DEFAULT FALSE | 内訳書を本文に含める |
| status | VARCHAR(30) | NOT NULL, DEFAULT 'BEFORE_REQUEST' | ステータス |
| created_at | TIMESTAMP | NOT NULL | 作成日時 |
| updated_at | TIMESTAMP | NOT NULL | 更新日時 |
| deleted_at | TIMESTAMP | NULL | 論理削除日時 |

**Indexes**:
- idx_estimate_requests_project_id (project_id)
- idx_estimate_requests_trading_partner_id (trading_partner_id)
- idx_estimate_requests_deleted_at (deleted_at)
- idx_estimate_requests_created_at (created_at)
- idx_estimate_requests_status (status)

**Table: estimate_request_items**

| Column | Type | Constraints | Notes |
|--------|------|-------------|-------|
| id | UUID | PK, NOT NULL | 主キー |
| estimate_request_id | UUID | FK, NOT NULL | 見積依頼参照 |
| itemized_statement_item_id | UUID | FK, NOT NULL | 内訳書項目参照 |
| selected | BOOLEAN | NOT NULL, DEFAULT FALSE | 選択状態 |

**Indexes**:
- idx_estimate_request_items_estimate_request_id (estimate_request_id)
- UNIQUE (estimate_request_id, itemized_statement_item_id)

**Table: received_quotations（改訂版）**

| Column | Type | Constraints | Notes |
|--------|------|-------------|-------|
| id | UUID | PK, NOT NULL | 主キー |
| estimate_request_id | UUID | FK, NOT NULL | 見積依頼参照 |
| name | VARCHAR(200) | NOT NULL | 受領見積書名 |
| submitted_at | DATE | NOT NULL | 提出日 |
| file_path | VARCHAR(500) | NULL | ファイルパス（任意） |
| file_name | VARCHAR(255) | NULL | 元ファイル名 |
| file_mime_type | VARCHAR(100) | NULL | MIMEタイプ |
| file_size | INT | NULL | ファイルサイズ |
| created_at | TIMESTAMP | NOT NULL | 作成日時 |
| updated_at | TIMESTAMP | NOT NULL | 更新日時 |
| deleted_at | TIMESTAMP | NULL | 論理削除日時 |

**Indexes**:
- idx_received_quotations_estimate_request_id (estimate_request_id)
- idx_received_quotations_deleted_at (deleted_at)
- idx_received_quotations_created_at (created_at)

**削除列**:
- content_type: 廃止（ファイルと明細行の共存モデルへ移行）
- text_content: 廃止（明細行データに移行）

**Table: received_quotation_line_items（改訂版）**

| Column | Type | Constraints | Notes |
|--------|------|-------------|-------|
| id | UUID | PK, NOT NULL | 主キー |
| received_quotation_id | UUID | FK, NOT NULL | 受領見積書参照 |
| sort_order | INT | NOT NULL | 表示順序（0始まり） |
| custom_category | VARCHAR(500) | NULL | 任意分類（改訂: 追加） |
| work_type | VARCHAR(500) | NULL | 工種（改訂: 追加） |
| name | VARCHAR(500) | NOT NULL | 名称 |
| specification | VARCHAR(500) | NULL | 規格 |
| unit | VARCHAR(50) | NULL | 単位 |
| quantity | DECIMAL(15,4) | NULL | 数量 |
| unit_price | DECIMAL(15,2) | NULL | 単価 |
| amount | DECIMAL(15,2) | NULL | 金額 |
| remarks | TEXT | NULL | 備考 |

**Indexes**:
- idx_received_quotation_line_items_quotation_id (received_quotation_id)
- idx_received_quotation_line_items_sort_order (sort_order)

**Table: estimate_request_status_histories**

| Column | Type | Constraints | Notes |
|--------|------|-------------|-------|
| id | UUID | PK, NOT NULL | 主キー |
| estimate_request_id | UUID | FK, NOT NULL | 見積依頼参照 |
| from_status | VARCHAR(30) | NULL | 変更前ステータス |
| to_status | VARCHAR(30) | NOT NULL | 変更後ステータス |
| changed_by_id | UUID | FK, NOT NULL | 変更者参照 |
| changed_at | TIMESTAMP | NOT NULL | 変更日時 |

**Indexes**:
- idx_estimate_request_status_histories_estimate_request_id (estimate_request_id)
- idx_estimate_request_status_histories_changed_at (changed_at)

## Error Handling

### Error Categories and Responses

**User Errors (4xx)**:
- 400 Bad Request: バリデーションエラー（必須項目未入力、文字数超過、明細行データ不正）
- 401 Unauthorized: 認証エラー
- 403 Forbidden: 権限不足
- 404 Not Found: リソースが見つからない（見積依頼、プロジェクト、取引先、内訳書）
  - **追記（2026-10-29、タスク105）**: 画面は 404 を分類しておらず、取得の失敗・操作の失敗の汎用の文言や応答の英語の文言を表示していた。404 は見つからない種別に分類し、読み込みでは共通部品 `ResourceNotFound`、操作では見つからない旨の日本語のメッセージを表示する（Requirement 10.5・10.6。末尾の章「2026-10-29 の追加: 作成の内訳書の所属・食い違いの記録・不在の表示」）
- 409 Conflict: 楽観的排他制御エラー、同名重複

**Business Logic Errors (422)**:
- 内訳書に項目がない場合（EMPTY_ITEMIZED_STATEMENT_ITEMS）
- 取引先にメールアドレス/FAX番号が未登録（MISSING_CONTACT_INFO）
- 項目が1つも選択されていない場合のExcel出力（NO_ITEMS_SELECTED）
- 無効なステータス遷移（INVALID_STATUS_TRANSITION）
- ファイルも明細行データもない受領見積書（MISSING_QUOTATION_CONTENT）
- テキストコンテンツの受領見積書に対するファイルプレビュー要求（NO_FILE_FOR_PREVIEW）

**File Upload Errors (413, 415)**:
- ファイルサイズ超過（FILE_TOO_LARGE）- 413 Payload Too Large
- 許可されていないファイル形式（UNSUPPORTED_FILE_TYPE）- 415 Unsupported Media Type

### Monitoring

- エラーログ: Pino loggerによる構造化ログ出力
- 監査ログ: 作成・更新・削除操作をAuditLogServiceで記録

## Testing Strategy

### Unit Tests

- EstimateRequestService: 作成、取得、更新、削除、項目選択更新
- EstimateRequestService.findItemsWithOtherRequestStatus: 他の見積依頼での選択状態取得
- EstimateRequestTextService: テキスト生成（メール/FAX、内訳書含む/含まない）
- ReceivedQuotationService: CRUD操作（明細行データ含む、customCategory・workTypeフィールド検証）、ファイルアップロード、プレビューURL生成、明細行全量置換
- EstimateRequestStatusService: ステータス遷移、許可遷移取得、履歴記録
- Zodスキーマ: バリデーションルールのテスト（受領見積書、ステータス、明細行データ含む、customCategory・workTypeフィールド検証）
- エラークラス: カスタムエラーのテスト
- ItemSelectionPanel: クライアントサイド状態管理テスト、保存ボタン動作テスト、未保存変更検知テスト、ページ離脱確認テスト、他依頼選択状態の背景色表示、取引先名表示、列ヘッダー「任意分類」表示
- ReceivedQuotationForm: フォームバリデーション、ファイル選択、コンテンツ存在検証、項目選択一括転記（空選択エラー、確認ダイアログ、転記結果、転記時の数量小数2桁フォーマット適用（18.11））
- LineItemEditor: 明細行追加・削除、金額自動計算、合計計算、Tab移動（customCategory・workType含む）、最終行削除不可、数量フォーカスアウト時の小数2桁固定フォーマット（18.7）、単価フォーカスアウト時の整数丸めフォーマット（18.8）、金額の整数計算（18.9）、合計金額の整数表示（18.12）
- FileInlinePreview: PDF/画像/Excelプレビュー表示、ファイルタイプ判定
- OcrDataExtractor: OCR処理実行、Excelパース（customCategory・workType列マッピング含む）、一括取り込み、エラーハンドリング、OCRリトライ、手動トリガーモード、既存ファイルURL経由のOCR実行、一括取り込み時の数値表示形式適用（18.10: 数量小数2桁・単価整数・金額再計算）、ゴミ行フィルタ（20.1, 20.2）、集計行除外（20.3）、カンマ区切り数値正規化（20.4）
- pdf-text-extractor: 画像前処理パイプライン（19.2-19.6）: グレースケール変換、大津の二値化、水平線除去、垂直線除去、パイプライン統合、Canvas描画スケール4.0（19.1）
- StatusBadge: ステータス表示、色分け
- StatusTransitionButton: 遷移ボタン表示制御
- ExcelExportButton: 列ヘッダー「任意分類」表示

### Integration Tests

- API統合テスト: 認証・認可フロー、CRUD操作
- データベーストランザクション: 見積依頼作成時の項目自動初期化
- 楽観的排他制御: 同時更新時の409エラー
- 受領見積書API統合テスト: ファイルアップロード + 明細行データ（customCategory・workType含む）の同時送信、プレビューURL
- 受領見積書明細行テスト: 明細行の作成・更新（全量置換、customCategory・workType含む）・削除
- ステータス遷移API統合テスト: 遷移実行、履歴取得、無効遷移拒否
- ストレージ統合テスト: ファイルアップロード・削除の整合性

### E2E Tests

- 見積依頼作成フロー: フォーム入力->保存->詳細画面遷移
- 項目選択・保存フロー: チェックボックス操作->保存ボタンクリック->保存成功フィードバック
- 未保存変更検知: チェックボックス変更->保存ボタン強調表示->ページ離脱確認ダイアログ
- 他依頼選択状態表示: 複数の見積依頼作成->項目選択->背景色・取引先名の確認
- Excel出力: 項目選択->ダウンロード->列ヘッダー「任意分類」確認
- クリップボードコピー: 各項目のコピー操作
- 受領見積書登録フロー: ボタンクリック->フォーム入力->ファイルアップロード->明細行入力（任意分類・工種含む）->保存
- 受領見積書インラインプレビュー: ファイルアップロード->プレビュー表示確認（PDF/画像/Excel）
- 受領見積書OCR/パース: ファイルアップロード->OCR実行->結果表示->一括取り込み->明細行確認（任意分類・工種フィールド含む）
- 受領見積書OCR再実行: 編集画面表示->「OCR実行」ボタン->OCR処理->結果表示->一括取り込み->保存（16.1-16.4, 16.10）
- 受領見積書OCRリトライ: ファイルアップロード->OCR失敗->「OCRリトライ」ボタン->再実行->結果表示（16.5, 16.6）
- 受領見積書PDFのみ保存→後からOCR: 新規登録（PDF+空明細行）->保存->編集画面表示->「OCR実行」->一括取り込み->保存（16.9, 16.1-16.4, 16.10）
- 受領見積書明細行操作: 行追加->数値入力->金額自動計算->合計確認->行削除
- 受領見積書一覧表示: 登録済み見積書の確認、ファイルプレビュー、明細行数・合計金額表示
- 受領見積書編集・削除: 編集->保存、削除確認->削除
- 項目選択一括転記: 項目選択->「項目選択から転記」ボタン->明細行確認（任意分類・工種・名称・規格・単位・数量・備考転記、単価空欄）
- 項目選択一括転記（空選択）: 項目未選択状態->「項目選択から転記」ボタン->エラーメッセージ確認
- 項目選択一括転記（上書き確認）: 既存明細行あり->「項目選択から転記」ボタン->確認ダイアログ表示->キャンセル/続行
- ステータス遷移フロー: 依頼前->依頼済->見積受領済の遷移
- ステータス表示: 詳細画面・一覧画面でのステータスバッジ確認
- 数値表示形式（登録画面）: 数量入力->フォーカスアウト->小数2桁表示確認、単価入力->フォーカスアウト->整数表示確認、金額自動計算->整数表示確認、合計金額->整数表示確認（18.1, 18.3, 18.5, 18.7, 18.8, 18.9, 18.12）
- 数値表示形式（編集画面）: 既存データの数量小数2桁表示確認、単価整数表示確認、金額整数表示確認（18.2, 18.4, 18.6）
- 数値表示形式（OCR取り込み）: OCR一括取り込み後の数量・単価・金額フォーマット確認（18.10）
- 数値表示形式（項目転記）: 項目選択転記後の数量小数2桁表示確認（18.11）
- OCR精度改善: スキャンPDF（罫線つき表形式見積書）のOCR一括取り込み後にゴミ行が除外され、実データのみが明細行に取り込まれることの確認（19.1-19.6, 20.1-20.5）

## Security Considerations

- **認証**: JWT認証（既存の authenticate ミドルウェア）
- **認可**: RBAC（estimate_request:create, estimate_request:read, estimate_request:update, estimate_request:delete）
- **権限継承**: プロジェクトの閲覧権限->見積依頼の閲覧権限、プロジェクトの編集権限->見積依頼のCUD権限
  - **改訂（2026-10-27、タスク103）**: 上の項は当初の設計の記録として残す。実装はこれをロールの権限の表だけで読み、担当外の利用者もID指定で他の案件の見積依頼・受領見積書を読み書きできた（user-authentication の機能検証、2026-10-25）。2026-10-27 の判断（Requirement 10 の改訂と Requirement 42 の新設）で、データ分離は案件の閲覧範囲（user-authentication の要件39）とロールの権限の表の両方で判定する。範囲外は不在と同じ汎用の 404 とし、受領見積書のファイルの署名付きURLも範囲内に限って発行する（R10.1-10.4, Requirement 42.2・42.7）
- **データ保護**: 論理削除による監査証跡の保持
- **ファイルアップロード**: MIMEタイプ検証、ファイルサイズ制限（10MB）、署名付きURLによるアクセス制御
- **OCR処理**: ブラウザサイド実行のため、サーバーにOCRデータは送信されない（プライバシー保護）

## Migration Strategy

### ReceivedQuotationモデル移行

既存のcontentType: TEXT/FILE排他モデルから、ファイル + 明細行共存モデルへの移行:

1. **Phase 1: スキーマ追加**
   - ReceivedQuotationLineItemテーブルを新規作成
   - ReceivedQuotationテーブルのcontentType列とtextContent列をnullableに変更

2. **Phase 2: データ移行**
   - contentType='TEXT'のレコード: textContentを1行の明細行（name=textContent）に変換してReceivedQuotationLineItemに挿入
   - contentType='FILE'のレコード: 変更不要（明細行0件のまま）

3. **Phase 3: スキーマクリーンアップ**
   - ReceivedQuotationテーブルからcontentType列を削除
   - ReceivedQuotationテーブルからtextContent列を削除
   - ReceivedQuotationContentType Enumを削除

**Rollback Strategy**: Phase 1, 2は個別にロールバック可能。Phase 3実行前にデータ整合性を検証

### ReceivedQuotationLineItem列追加（改訂: 追加）

received_quotation_line_itemsテーブルへのcustom_category列およびwork_type列の追加:

1. **Phase 1: 列追加マイグレーション**
   - `custom_category VARCHAR(500) NULL`列を追加
   - `work_type VARCHAR(500) NULL`列を追加
   - 既存データへの影響なし（両列ともNULLABLE）

**Rollback Strategy**: 列削除マイグレーションで即座にロールバック可能

## Supporting References

### 数値表示形式と丸め規則の設計（Requirement 18対応）

#### 丸め規則の定義

| フィールド | 内部精度 | 表示形式 | 丸め方法 | 適用タイミング | 例 |
|-----------|---------|---------|---------|--------------|-----|
| 数量 | Decimal(15, 4) | 小数2桁固定 | toFixed(2) | フォーカスアウト時、外部データ取り込み時 | 1.00、2.50、10.25 |
| 単価 | Decimal(15, 2) | 整数 | 小数第1位で四捨五入（Math.round） | フォーカスアウト時、外部データ取り込み時 | 1234、5678 |
| 金額 | Decimal(15, 2) | 整数 | 数量×単価の結果を小数第1位で四捨五入 | 数量・単価変更時の自動計算 | 12345、67890 |
| 合計金額 | - | 整数 | 各行の金額（整数）の合計 | 明細行変更時の自動計算 | 100000 |

#### 見積書作成機能（estimate-creation REQ-22）との共通パターン

受領見積書の数値表示形式・丸め規則は、見積書作成機能（estimate-creation/design.md REQ-22）で確立されたパターンに準拠する。主な共通点:

- **数量の小数2桁表示**: `toFixed(2)`による固定小数点フォーマット
- **単価の整数丸め**: `Math.round()`による小数第1位四捨五入
- **金額の計算式**: 数量 × 単価 → 小数第1位四捨五入 → 整数

ただし、見積書作成機能ではDecimal.jsを使用した高精度計算（`toDecimalPlaces(0, ROUND_HALF_UP)`）を採用しているのに対し、受領見積書ではJavaScriptのネイティブ`Math.round()`を使用する。受領見積書の数値精度要件では`Math.round()`で十分であり、Decimal.jsへの依存追加は不要と判断する。

#### フォーマット適用のフロー

```
[ユーザー入力]
  |
  v
[onChange] --> 入力値をそのまま保持（フリー入力を許可）
  |
  v
[onBlur（フォーカスアウト）]
  |-- 数量: formatQuantity(value) --> "1" -> "1.00"、"2.5" -> "2.50"
  |-- 単価: formatUnitPrice(value) --> "1234.6" -> "1235"、"999.4" -> "999"
  |
  v
[金額再計算] --> calculateAmount(quantity, unitPrice) --> Math.round(q * p)
  |
  v
[合計再計算] --> calculateTotalAmount(items) --> 各行amountの合計
```

#### 外部データ取り込み時のフォーマット適用

1. **OCR/データパース一括取り込み（18.10）**:
   - OcrDataExtractorがLineItemFormDataを生成する際に、`formatQuantity()`と`formatUnitPrice()`を適用
   - 金額は`calculateAmount()`で再計算
   - 取り込み直後から統一された表示形式が適用される

2. **項目選択一括転記（18.11）**:
   - ReceivedQuotationFormが転記データを生成する際に、数量に`formatQuantity()`を適用
   - 単価は空欄（Requirement 15.10）のため`formatUnitPrice()`は不要
   - 金額はnull（単価が空のため計算不可）

3. **編集画面の既存データ読み込み**:
   - バックエンドから取得した数量・単価・金額をLineItemFormDataに設定する際にフォーマットを適用
   - 数量: `formatQuantity(String(quantity))`
   - 単価: `formatUnitPrice(String(unitPrice))`
   - 金額: バックエンドの値をそのまま使用（整数として保存済み）

---

## Claude Vision API連携 - 設計追記（Requirements 21-26）

### Overview（追記）

**Purpose**: Claude Vision API（Anthropic Messages API）を活用したOCR精度の大幅改善を実現する。フロントエンドでPDFページをCanvas画像化し、バックエンドのClaude API（claude-haiku-4-5-20251001モデル）のVision機能に送信して建設見積書の表データをJSON形式で構造化抽出する。Tesseract.jsの日本語認識精度の限界（空セルのゴミ漢字誤認識、文字分離）を根本的に解決する。

**Impact**: バックエンドにClaude Vision API連携エンドポイントと専用サービスを新規追加し、フロントエンドのOcrDataExtractorにClaude Vision抽出パスを追加する。Tesseract.jsフォールバックは維持し、API利用不可時のグレースフルデグラデーションを実現する。

### Goals（追記）

- Claude Vision APIによる高精度な建設見積書OCR構造化抽出を実現する
- Anthropic APIキーの安全な環境変数管理を実現する
- Claude Vision APIの各種エラーを適切にハンドリングする
- フロントエンドにClaude Vision抽出パスを追加し、Tesseract.jsフォールバックを維持する
- API利用不可時のグレースフルデグラデーション（自動切り替え）を実現する

### Non-Goals（追記）

- Claude APIの直接フロントエンド呼び出し（APIキーの露出を防止するためバックエンド経由とする）
- Claude APIレスポンスのキャッシング（見積書画像はユニークであるため不要）
- Claude APIのストリーミングレスポンス（構造化データ抽出では不要）

### Architecture（追記）

#### Architecture Pattern & Boundary Map（追記）

```mermaid
graph TB
    subgraph Frontend_OCR_Extended[Frontend - OCR Extended]
        OcrDataExtractor_Ext[OcrDataExtractor - Claude Vision Path]
        ClaudeVisionApi[api/claude-vision.ts]
    end

    subgraph Backend_Claude[Backend - Claude Vision]
        ClaudeVisionRoutes[claude-vision.routes]
        ClaudeVisionService[claude-vision.service]
        ClaudeVisionError[claudeVisionError.ts]
    end

    subgraph External[External Services]
        AnthropicAPI[Anthropic Messages API]
    end

    OcrDataExtractor_Ext -->|Base64画像送信| ClaudeVisionApi
    ClaudeVisionApi -->|POST /api/claude-vision/extract| ClaudeVisionRoutes
    ClaudeVisionRoutes --> ClaudeVisionService
    ClaudeVisionService -->|claude-haiku-4-5-20251001| AnthropicAPI
    AnthropicAPI -->|JSON構造化データ| ClaudeVisionService
    ClaudeVisionService -->|LineItem[]| ClaudeVisionRoutes
    ClaudeVisionRoutes -->|レスポンス| ClaudeVisionApi
    ClaudeVisionApi -->|LineItemFormData[]| OcrDataExtractor_Ext

    OcrDataExtractor_Ext -->|フォールバック| TesseractFallback[Tesseract.js OCR]
```

**Architecture Integration（追記）**:
- Selected pattern: レイヤードアーキテクチャ（既存パターン踏襲）。新規バックエンドサービス/ルート + 既存フロントエンドコンポーネント拡張のハイブリッドアプローチ
- Domain boundaries: Claude Vision API連携はバックエンドの独立したサービス/ルートとして配置し、既存の受領見積書機能への影響を最小化
- New components rationale: APIキーの保護のためバックエンド経由が必須。フロントエンドは既存OcrDataExtractorの拡張で対応
- Steering compliance: TypeScript strict mode、Prisma 7 Driver Adapter（データ層は変更なし）

### Technology Stack（追記）

| Layer | Choice / Version | Role in Feature | Notes |
|-------|------------------|-----------------|-------|
| Backend | @anthropic-ai/sdk 0.74.x | Anthropic Messages API クライアント | 新規追加 |
| Backend | Express 5.2 + TypeScript 5.9 | Claude Vision APIエンドポイント | 既存パターン踏襲 |
| Frontend | React 19.2 + TypeScript 5.9 | OcrDataExtractor拡張 | 既存コンポーネント拡張 |

### System Flows（追記）

#### Claude Vision抽出フロー

```mermaid
sequenceDiagram
    participant User as ユーザー
    participant OCR as OcrDataExtractor
    participant API as api/claude-vision.ts
    participant Backend as claude-vision.routes
    participant Service as ClaudeVisionService
    participant Claude as Anthropic API

    User->>OCR: PDFファイルアップロード / OCR実行
    OCR->>OCR: PDFページをCanvas画像に変換
    OCR->>OCR: Canvas画像をBase64エンコード
    OCR->>API: extractWithClaudeVision(base64Images)
    API->>Backend: POST /api/claude-vision/extract
    Backend->>Service: extractLineItems(images)
    Service->>Claude: Messages API (claude-haiku-4-5-20251001, Vision)
    Claude-->>Service: JSON構造化データ
    Service->>Service: レスポンスパース・LineItem[]変換
    Service-->>Backend: LineItem[]
    Backend-->>API: 200 OK + LineItem[]
    API-->>OCR: LineItemFormData[]
    OCR->>OCR: 抽出結果表示 + 一括取り込みボタン表示
```

#### Claude Vision フォールバックフロー

```mermaid
sequenceDiagram
    participant OCR as OcrDataExtractor
    participant API as api/claude-vision.ts
    participant Backend as claude-vision.routes
    participant Tesseract as Tesseract.js

    OCR->>API: extractWithClaudeVision(base64Images)
    API->>Backend: POST /api/claude-vision/extract

    alt HTTP 503 機能無効
        Backend-->>API: 503 Service Unavailable
        API-->>OCR: ClaudeVisionUnavailableError
        OCR->>OCR: フォールバック通知表示
        OCR->>Tesseract: 既存OCRパイプライン実行
    else タイムアウト 30秒
        Backend-->>API: タイムアウトエラー
        API-->>OCR: ClaudeVisionTimeoutError
        OCR->>OCR: フォールバック通知表示
        OCR->>Tesseract: 既存OCRパイプライン実行
    else その他エラー
        Backend-->>API: エラーレスポンス
        API-->>OCR: ClaudeVisionError
        OCR->>OCR: フォールバック通知表示
        OCR->>Tesseract: 既存OCRパイプライン実行
    else 成功
        Backend-->>API: 200 OK + LineItem[]
        API-->>OCR: LineItemFormData[]
        OCR->>OCR: Claude Vision結果を表示
    end
```

### Requirements Traceability（追記）

| Requirement | Summary | Components | Interfaces | Flows |
|-------------|---------|------------|------------|-------|
| 21.1 | Claude Vision APIエンドポイント（POST） | claude-vision.routes, ClaudeVisionService | POST /api/claude-vision/extract | Claude Vision抽出フロー |
| 21.2 | Base64画像データ受信 | claude-vision.routes, claude-vision.schema | POST /api/claude-vision/extract | Claude Vision抽出フロー |
| 21.3 | Anthropic Messages API（claude-haiku-4-5-20251001）使用 | ClaudeVisionService | Anthropic SDK | Claude Vision抽出フロー |
| 21.4 | 建設見積書プロンプト | ClaudeVisionService | - | Claude Vision抽出フロー |
| 21.5 | JSON形式表データ抽出 | ClaudeVisionService | - | Claude Vision抽出フロー |
| 21.6 | LineItem[]形式変換 | ClaudeVisionService | POST /api/claude-vision/extract | Claude Vision抽出フロー |
| 21.7 | 明細行フィールド定義 | ClaudeVisionService, claude-vision.schema | POST /api/claude-vision/extract | Claude Vision抽出フロー |
| 21.8 | 複数ページ一括処理 | ClaudeVisionService, claude-vision.routes | POST /api/claude-vision/extract | Claude Vision抽出フロー |
| 21.9 | APIエンドポイント認証 | claude-vision.routes, authenticate middleware | POST /api/claude-vision/extract | Claude Vision抽出フロー |
| 22.1 | ANTHROPIC_API_KEY環境変数読み取り | env.d.ts, ClaudeVisionService | - | - |
| 22.2 | APIキー未設定時の機能無効化 | ClaudeVisionService | - | - |
| 22.3 | 機能無効ログ出力 | ClaudeVisionService | - | - |
| 22.4 | APIキーのログ/レスポンス非出力 | ClaudeVisionService | - | - |
| 22.5 | .env.example設定例 | .env.example | - | - |
| 22.6 | 機能無効時のHTTP 503レスポンス | claude-vision.routes, ClaudeVisionService | POST /api/claude-vision/extract | フォールバックフロー |
| 23.1 | タイムアウトエラー（30秒） | ClaudeVisionService, claudeVisionError | POST /api/claude-vision/extract | エラーハンドリング |
| 23.2 | レート制限エラー（429） | ClaudeVisionService, claudeVisionError | POST /api/claude-vision/extract | エラーハンドリング |
| 23.3 | 認証エラー（401） | ClaudeVisionService, claudeVisionError | POST /api/claude-vision/extract | エラーハンドリング |
| 23.4 | レスポンスパースエラー | ClaudeVisionService, claudeVisionError | POST /api/claude-vision/extract | エラーハンドリング |
| 23.5 | 汎用エラー | ClaudeVisionService, claudeVisionError | POST /api/claude-vision/extract | エラーハンドリング |
| 23.6 | エラーログ記録（APIキー除外） | ClaudeVisionService | - | エラーハンドリング |
| 23.7 | エラー種別レスポンス | claudeVisionError, claude-vision.routes | POST /api/claude-vision/extract | エラーハンドリング |
| 24.1 | OcrDataExtractor Claude Vision抽出パス追加 | OcrDataExtractor | - | Claude Vision抽出フロー |
| 24.2 | Claude Vision優先試行 | OcrDataExtractor | - | Claude Vision抽出フロー |
| 24.3 | Canvas APIでPDFページ画像変換 | OcrDataExtractor | - | Claude Vision抽出フロー |
| 24.4 | Base64エンコード・バックエンド送信 | OcrDataExtractor, api/claude-vision | POST /api/claude-vision/extract | Claude Vision抽出フロー |
| 24.5 | 正常返却時の抽出結果表示 | OcrDataExtractor | - | Claude Vision抽出フロー |
| 24.6 | 正常返却時の一括取り込みボタン表示 | OcrDataExtractor | - | Claude Vision抽出フロー |
| 24.7 | Claude Vision処理中インジケーター | OcrDataExtractor | - | Claude Vision抽出フロー |
| 24.8 | Requirement 18準拠の数値表示 | OcrDataExtractor, LineItemEditor | - | Claude Vision抽出フロー |
| 25.1 | HTTP 503時のTesseract.jsフォールバック | OcrDataExtractor | - | フォールバックフロー |
| 25.2 | タイムアウト時のフォールバック | OcrDataExtractor | - | フォールバックフロー |
| 25.3 | エラー時のフォールバック | OcrDataExtractor | - | フォールバックフロー |
| 25.4 | フォールバック通知メッセージ | OcrDataExtractor | - | フォールバックフロー |
| 25.5 | 既存OCRパイプライン実行 | OcrDataExtractor | - | フォールバックフロー |
| 25.6 | 自動切り替え（ユーザー操作不要） | OcrDataExtractor | - | フォールバックフロー |
| 25.7 | 両方失敗時のエラー表示 | OcrDataExtractor | - | フォールバックフロー |
| 26.1 | プロンプト: フィールド定義 | ClaudeVisionService | - | Claude Vision抽出フロー |
| 26.2 | プロンプト: JSON配列形式指示 | ClaudeVisionService | - | Claude Vision抽出フロー |
| 26.3 | プロンプト: 集計行除外指示 | ClaudeVisionService | - | Claude Vision抽出フロー |
| 26.4 | プロンプト: ヘッダー行除外指示 | ClaudeVisionService | - | Claude Vision抽出フロー |
| 26.5 | JSONパーサー実装 | ClaudeVisionService | - | Claude Vision抽出フロー |
| 26.6 | JSON配列未検出時のパースエラー | ClaudeVisionService, claudeVisionError | - | エラーハンドリング |
| 26.7 | 数値データのNumber型変換 | ClaudeVisionService | - | Claude Vision抽出フロー |
| 26.8 | カンマ区切り数値のNumber型変換 | ClaudeVisionService | - | Claude Vision抽出フロー |

### Components and Interfaces（追記）

| Component | Domain/Layer | Intent | Req Coverage | Key Dependencies (P0/P1) | Contracts |
|-----------|--------------|--------|--------------|--------------------------|-----------|
| ClaudeVisionService | Backend | Claude Vision APIによる構造化データ抽出 | 21.1-21.8, 22.1-22.4, 23.1-23.7, 26.1-26.8 | @anthropic-ai/sdk (P0), Prisma (不要) | Service |
| claude-vision.routes | Backend | Claude Vision API連携エンドポイント | 21.1, 21.2, 21.8, 21.9, 22.6 | ClaudeVisionService (P0), authenticate middleware (P0) | API |
| claude-vision.schema | Backend | リクエスト/レスポンスのZodバリデーション | 21.2, 21.7 | zod (P0) | - |
| claudeVisionError | Backend | Claude Vision API固有エラークラス | 23.1-23.7 | ApiError (P0) | - |
| api/claude-vision.ts | Frontend | Claude Vision APIクライアント | 24.4 | client.ts (P0) | API |
| OcrDataExtractor（拡張） | Frontend | Claude Vision抽出パス + Tesseract.jsフォールバック | 24.1-24.8, 25.1-25.7 | api/claude-vision.ts (P0), Tesseract.js (P1) | State |

#### Backend Services（追記）

##### ClaudeVisionService

| Field | Detail |
|-------|--------|
| Intent | Claude Vision API（Anthropic Messages API）を使用してPDFページ画像から建設見積書の表データを構造化抽出する |
| Requirements | 21.1-21.8, 22.1-22.4, 23.1-23.7, 26.1-26.8 |

**Responsibilities & Constraints**
- Anthropic Messages API（claude-haiku-4-5-20251001モデル）のVision機能によるPDFページ画像解析
- 建設見積書の表構造を解析するプロンプトの構築と送信
- Claude APIレスポンスからJSON形式の表データの抽出とパース
- 抽出データのLineItem[]形式への変換（数値型変換、カンマ区切り数値処理を含む）
- ANTHROPIC_API_KEY環境変数の存在チェックによる機能の有効/無効判定
- Claude APIの各種エラー（タイムアウト、レート制限、認証エラー、パースエラー）のハンドリング
- APIキーをログ出力やレスポンスに含めない
- リクエストタイムアウト30秒の設定

**Dependencies**
- Inbound: claude-vision.routes -- API呼び出し (P0)
- External: @anthropic-ai/sdk -- Anthropic Messages API クライアント (P0)
- External: Anthropic Messages API -- Vision機能 (P0)

**Contracts**: Service [x]

###### Service Interface

```typescript
interface ClaudeVisionServiceDependencies {
  anthropicApiKey: string | undefined;
}

/** Claude Vision APIに送信する画像データ */
interface ClaudeVisionImageInput {
  /** Base64エンコードされた画像データ（data URL prefixなし） */
  base64Data: string;
  /** 画像のメディアタイプ */
  mediaType: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';
}

/** Claude Vision APIから抽出された明細行データ */
interface ClaudeVisionLineItem {
  customCategory: string | null;
  workType: string | null;
  name: string;
  specification: string | null;
  unit: string | null;
  quantity: number | null;
  unitPrice: number | null;
  amount: number | null;
  remarks: string | null;
}

/** Claude Vision抽出結果 */
interface ClaudeVisionExtractionResult {
  lineItems: ClaudeVisionLineItem[];
  /** 処理されたページ数 */
  pageCount: number;
}

/** エラー種別 */
type ClaudeVisionErrorType =
  | 'timeout'
  | 'rate_limit'
  | 'auth_error'
  | 'parse_error'
  | 'service_unavailable'
  | 'unknown';

interface ClaudeVisionService {
  /** Claude Vision APIが有効かどうかを返す */
  isEnabled(): boolean;

  /** PDFページ画像から明細行データを抽出する */
  extractLineItems(
    images: ClaudeVisionImageInput[]
  ): Promise<ClaudeVisionExtractionResult>;
}
```

- Preconditions: ANTHROPIC_API_KEYが環境変数に設定されていること（isEnabled()がtrueを返すこと）
- Postconditions: Claude APIから返却されたJSON構造化データがClaudeVisionLineItem[]に変換される
- Invariants: APIキーがログ出力やレスポンスに含まれないこと。リクエストタイムアウトが30秒であること

**Implementation Notes**
- Integration: `@anthropic-ai/sdk`の`Anthropic`クライアントを使用して`client.messages.create()`を呼び出す。モデルは`claude-haiku-4-5-20251001`を使用する。タイムアウトはSDKの`timeout`オプションで30秒（30000ミリ秒）を設定する
- Integration: 複数ページの画像は1つのMessagesリクエスト内のcontentとして全画像を含める。各画像は`{ type: 'image', source: { type: 'base64', media_type, data } }`形式で送信する。画像の後にプロンプトテキストを含める
- Integration: サービスインスタンス生成時にANTHROPIC_API_KEYの存在を確認し、未設定の場合はisEnabled()がfalseを返す。サーバー起動時にログに「Claude Vision機能が無効です（ANTHROPIC_API_KEY未設定）」と記録する（22.3）
- Validation: Claude APIレスポンスのcontentブロックからtext型の最初のブロックを取得し、JSON配列を抽出する。レスポンステキスト内の```json...```マーカーまたは最初の`[`から最後の`]`までを抽出してJSON.parse()する（26.5）
- Validation: パース結果が配列でない場合、またはJSON.parse()が失敗した場合はparse_errorとして処理する（26.6）
- Validation: 各明細行のquantity、unitPrice、amountフィールドについて、文字列型で返された場合はカンマを除去してparseFloat()でNumber型に変換する（26.7, 26.8）
- Risks: Claude APIの応答時間はモデル負荷により変動する。30秒タイムアウトで打ち切る。レート制限（429）は一時的であり、フロントエンドでフォールバックが発動する

**プロンプト設計（26.1-26.4）**:

```typescript
const EXTRACTION_PROMPT = `あなたは建設見積書の表データを抽出するAIです。
以下の画像は建設見積書のページです。表から明細行データを抽出してJSON配列形式で返してください。

## 抽出対象フィールド
各明細行について以下のフィールドを抽出してください:
- customCategory: 任意分類（該当する列がない場合はnull）
- workType: 工種（該当する列がない場合はnull）
- name: 名称（必須。項目名、品名、摘要などの列）
- specification: 規格（該当する列がない場合はnull）
- unit: 単位（該当する列がない場合はnull）
- quantity: 数量（数値。該当する列がない場合はnull）
- unitPrice: 単価（数値。該当する列がない場合はnull）
- amount: 金額（数値。該当する列がない場合はnull）
- remarks: 備考（該当する列がない場合はnull）

## 除外ルール
- ヘッダー行（列名の行）は除外してください
- 集計行は除外してください（以下のキーワードを含む行: 合計、小計、直接工事費、諸経費、一般管理費、値引き、消費税、計）
- 空行は除外してください

## 出力形式
JSON配列のみを出力してください。説明文やマークダウンは不要です。
数値はカンマなしの数値で出力してください（例: 1234567）。

例:
[
  {"customCategory": null, "workType": "土工", "name": "掘削工", "specification": "バックホウ0.45m3", "unit": "m3", "quantity": 150, "unitPrice": 2500, "amount": 375000, "remarks": null},
  {"customCategory": null, "workType": "土工", "name": "埋戻し工", "specification": null, "unit": "m3", "quantity": 80, "unitPrice": 1800, "amount": 144000, "remarks": "現場発生土使用"}
]`;
```

##### claudeVisionError

| Field | Detail |
|-------|--------|
| Intent | Claude Vision API固有のエラークラスを定義 |
| Requirements | 23.1-23.7 |

**Responsibilities & Constraints**
- Claude Vision APIの各種エラーを型安全にハンドリング
- エラー種別（timeout、rate_limit、auth_error、parse_error、service_unavailable、unknown）の区別
- 既存のApiErrorクラスを拡張

**Dependencies**
- Outbound: ApiError -- 基底エラークラス (P0)

**Contracts**: -

```typescript
import { ApiError } from './apiError.js';

type ClaudeVisionErrorType =
  | 'timeout'
  | 'rate_limit'
  | 'auth_error'
  | 'parse_error'
  | 'service_unavailable'
  | 'unknown';

class ClaudeVisionError extends ApiError {
  readonly errorType: ClaudeVisionErrorType;

  constructor(
    message: string,
    errorType: ClaudeVisionErrorType,
    statusCode: number
  ) {
    super(message, statusCode);
    this.errorType = errorType;
    this.name = 'ClaudeVisionError';
  }

  static timeout(): ClaudeVisionError {
    return new ClaudeVisionError(
      'Claude Vision APIリクエストがタイムアウトしました（30秒）',
      'timeout',
      504
    );
  }

  static rateLimit(): ClaudeVisionError {
    return new ClaudeVisionError(
      'Claude Vision APIのレート制限に達しました。しばらく待ってからリトライしてください',
      'rate_limit',
      429
    );
  }

  static authError(): ClaudeVisionError {
    return new ClaudeVisionError(
      'Claude Vision APIの認証に失敗しました。APIキーが無効です',
      'auth_error',
      401
    );
  }

  static parseError(): ClaudeVisionError {
    return new ClaudeVisionError(
      'Claude Vision APIのレスポンスから構造化データを抽出できませんでした',
      'parse_error',
      422
    );
  }

  static serviceUnavailable(): ClaudeVisionError {
    return new ClaudeVisionError(
      'Claude Vision機能は無効です（ANTHROPIC_API_KEY未設定）',
      'service_unavailable',
      503
    );
  }

  static unknown(originalMessage: string): ClaudeVisionError {
    return new ClaudeVisionError(
      `Claude Vision APIで予期しないエラーが発生しました: ${originalMessage}`,
      'unknown',
      500
    );
  }

  toJSON(): { error: string; errorType: ClaudeVisionErrorType } {
    return {
      error: this.message,
      errorType: this.errorType,
    };
  }
}
```

**Implementation Notes**
- Integration: 既存のApiErrorクラスを拡張し、errorTypeプロパティを追加。errorHandlerミドルウェアでClaudeVisionError固有のレスポンス形式（errorTypeフィールドを含む）を返す
- Validation: Anthropic SDKのエラーオブジェクト（APIError、APIConnectionError、RateLimitError、AuthenticationError）からClaudeVisionError型への変換をClaudeVisionService内で実装する

#### Backend Routes（追記）

##### claude-vision.routes

| Field | Detail |
|-------|--------|
| Intent | Claude Vision API連携のRESTful APIエンドポイントを提供 |
| Requirements | 21.1, 21.2, 21.8, 21.9, 22.6 |

**Contracts**: API [x]

###### API Contract

| Method | Endpoint | Request | Response | Errors |
|--------|----------|---------|----------|--------|
| POST | /api/claude-vision/extract | ClaudeVisionExtractRequest | ClaudeVisionExtractResponse | 400, 401, 403, 422, 429, 500, 503, 504 |

**Request Schema（claude-vision.schema.ts）**:
```typescript
import { z } from 'zod';

const claudeVisionImageSchema = z.object({
  base64Data: z.string().min(1, 'Base64データは必須です'),
  mediaType: z.enum(['image/png', 'image/jpeg', 'image/gif', 'image/webp']),
});

const claudeVisionExtractRequestSchema = z.object({
  images: z
    .array(claudeVisionImageSchema)
    .min(1, '1つ以上の画像が必要です')
    .max(20, '一度に処理できる画像は最大20ページです'),
});

type ClaudeVisionExtractRequest = z.infer<typeof claudeVisionExtractRequestSchema>;
```

**Response Schema**:
```typescript
interface ClaudeVisionExtractResponse {
  lineItems: ClaudeVisionLineItem[];
  pageCount: number;
}

/** エラーレスポンス */
interface ClaudeVisionErrorResponse {
  error: string;
  errorType: ClaudeVisionErrorType;
}
```

**Implementation Notes**
- Integration: authenticate + requirePermission('estimate_request:read')ミドルウェアで認証・認可を実装（21.9）
- Integration: リクエストボディのバリデーションはZodスキーマで実行。Base64データの最大サイズはExpress body-parserの制限（デフォルト100kb）を拡張する必要がある。`express.json({ limit: '50mb' })`を設定するか、ルート専用のbody-parser設定を適用する
- Integration: ClaudeVisionService.isEnabled()がfalseの場合はHTTP 503を返却する（22.6）
- Validation: images配列は1〜20要素の制約。Base64データは空文字でないこと。mediaTypeは許可された画像形式のみ
- Risks: 大量のBase64画像データを含むリクエストのメモリ使用量。body-parserの制限値を適切に設定する

##### app.ts 変更

既存の`app.ts`に以下のルート登録を追加:
```typescript
// Claude Vision API routes
app.use('/api/claude-vision', claudeVisionRoutes);
```

##### env.d.ts 変更

既存の`env.d.ts`のProcessEnv interfaceに以下を追加:
```typescript
// Anthropic Claude Vision API
ANTHROPIC_API_KEY?: string;
```

##### .env.example 変更

既存の`backend/.env.example`に以下を追加:
```
# Anthropic Claude Vision API（オプション: 設定しない場合はClaude Vision機能が無効化されます）
# ANTHROPIC_API_KEY=sk-ant-api03-xxxxx
```

#### Frontend Components（追記）

##### api/claude-vision.ts（新規）

| Field | Detail |
|-------|--------|
| Intent | Claude Vision APIエンドポイントへのフロントエンドクライアント |
| Requirements | 24.4 |

**Dependencies**
- Outbound: client.ts -- APIクライアント基盤 (P0)

**Contracts**: API [x]

```typescript
import { apiClient } from './client';

interface ClaudeVisionImageInput {
  base64Data: string;
  mediaType: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';
}

interface ClaudeVisionLineItem {
  customCategory: string | null;
  workType: string | null;
  name: string;
  specification: string | null;
  unit: string | null;
  quantity: number | null;
  unitPrice: number | null;
  amount: number | null;
  remarks: string | null;
}

interface ClaudeVisionExtractResponse {
  lineItems: ClaudeVisionLineItem[];
  pageCount: number;
}

interface ClaudeVisionErrorResponse {
  error: string;
  errorType: 'timeout' | 'rate_limit' | 'auth_error' | 'parse_error' | 'service_unavailable' | 'unknown';
}

/**
 * Claude Vision APIでPDFページ画像から明細行データを抽出する
 *
 * @throws ClaudeVisionApiError - Claude Vision API固有エラー（errorType付き）
 */
async function extractWithClaudeVision(
  images: ClaudeVisionImageInput[]
): Promise<ClaudeVisionExtractResponse>;

/**
 * Claude Vision APIが利用可能かどうかを判定する
 * HTTP 503が返された場合はfalseを返す
 */
function isClaudeVisionApiError(error: unknown): error is ClaudeVisionApiError;

class ClaudeVisionApiError extends Error {
  readonly errorType: string;
  readonly statusCode: number;

  constructor(message: string, errorType: string, statusCode: number);

  /** フォールバックすべきエラーかどうか */
  get shouldFallback(): boolean;
}
```

**Implementation Notes**
- Integration: 既存の`apiClient`（`client.ts`）を使用してPOSTリクエストを送信する。エラーレスポンスのbodyからerrorTypeフィールドを抽出してClaudeVisionApiErrorに変換する
- Integration: `shouldFallback`プロパティで503（service_unavailable）、504（timeout）、その他のエラーすべてについてtrueを返す。フロントエンド側でこのプロパティを使ってTesseract.jsフォールバックの判定を行う
- Risks: Base64画像データが大きい場合のネットワーク転送時間。PDFが多ページの場合のリクエストサイズ

##### OcrDataExtractor（拡張 - Claude Vision抽出パス追加）

| Field | Detail |
|-------|--------|
| Intent | 既存のOcrDataExtractorにClaude Vision APIによる抽出パスを追加し、Tesseract.jsフォールバックを維持する |
| Requirements | 24.1-24.8, 25.1-25.7 |

**拡張内容**:

OcrDataExtractorPropsインターフェースの変更は不要（既存のfile、fileUrl、fileMimeType、onImportLineItems、autoStartプロパティで対応可能）。

**State Management（追記）**:

```typescript
/** OcrDataExtractorStateの拡張 */
interface OcrDataExtractorStateExtended {
  // 既存フィールド（変更なし）
  status: 'idle' | 'processing' | 'completed' | 'error';
  progress: number;
  extractedText: string | null;
  parsedLineItems: LineItemFormData[] | null;
  errorMessage: string | null;
  importCompleted: boolean;

  // 追加フィールド（Claude Vision対応）
  /** Claude Vision抽出が使用されたか */
  usedClaudeVision: boolean;
  /** Tesseract.jsフォールバックが発動したか */
  fallbackActivated: boolean;
  /** フォールバック理由 */
  fallbackReason: string | null;
}
```

**Claude Vision抽出フロー（OcrDataExtractor内部ロジック追加）**:

1. PDFファイルに対してOCR処理を開始する際、まずClaude Vision抽出を試行する（24.2）
2. PDFの各ページをCanvas APIで画像に変換する（24.3）。既存の`extractPdfHybrid`関数内のCanvas描画ロジック（`page.render()`）を再利用する。描画スケールは`CANVAS_RENDER_SCALE = 4.0`を使用
3. Canvas画像を`canvas.toDataURL('image/png')`でBase64エンコードし、`data:image/png;base64,`プレフィックスを除去する（24.4）
4. `extractWithClaudeVision(images)`を呼び出してバックエンドに送信する（24.4）
5. 正常レスポンスの場合:
   - 返却されたlineItemsをLineItemFormData[]に変換する。数値フィールドにはformatQuantity()、formatUnitPrice()、calculateFormattedAmount()を適用する（24.8）
   - Claude Vision抽出結果として表示する（24.5）。抽出テキストはJSON.stringify(lineItems, null, 2)で整形表示する
   - 一括取り込みボタンを表示する（24.6）
   - `usedClaudeVision = true`を設定する
6. エラーの場合（25.1-25.3）:
   - ClaudeVisionApiErrorのshouldFallbackがtrueの場合、自動的にTesseract.js OCRにフォールバックする（25.6）
   - `fallbackActivated = true`を設定し、フォールバック理由を記録する
   - フォールバック通知メッセージを表示する（25.4）:「Claude Vision APIが利用できないため、Tesseract.js OCRで処理しています」
   - 既存のOCR処理パイプライン（Requirement 17、19、20の処理）を実行する（25.5）
7. Claude VisionとTesseract.jsの両方が失敗した場合、エラーメッセージを表示し手動入力を促す（25.7）

**Implementation Notes**
- Integration: Claude Vision抽出パスは既存のprocessPdf()関数の前に挿入する。まずextractWithClaudeVision()を呼び出し、成功すればprocessPdf()をスキップする。失敗した場合のみprocessPdf()（既存のpdfjs-dist + Tesseract.jsハイブリッドアプローチ）にフォールバックする
- Integration: Canvas→Base64変換はextractPdfHybrid()内のCanvas描画ロジックを共有するヘルパー関数`renderPdfPagesToBase64(file: File): Promise<ClaudeVisionImageInput[]>`として切り出す。この関数は既存のextractPdfHybrid()からも呼び出し可能な形式で実装する
- Integration: 画像ファイル（非PDF）に対してもClaude Vision抽出を試行する。画像の場合はFileReaderでBase64変換し、1つのClaudeVisionImageInputとして送信する
- Validation: Claude Vision処理中のインジケーター表示（24.7）は既存のstatusフィールドを'processing'に設定して対応。プログレスバーのテキストを「Claude Vision APIで解析中...」に変更する
- Visual: フォールバック通知は黄色の警告バナー（bg-yellow-50 border-yellow-200）で表示し、「Claude Vision APIが利用できないため、従来のOCR処理で実行しています」のテキストを含む
- Visual: Claude Vision抽出成功時は青色のインフォバナー（bg-blue-50 border-blue-200）で「Claude Vision APIで抽出しました」のテキストを表示する
- Risks: PDFページ数が多い場合のBase64データサイズが大きくなる可能性がある。最大20ページの制約をフロントエンド側でも検証する

### Error Handling（追記）

#### Claude Vision APIエラー戦略

**バックエンドエラーハンドリング（ClaudeVisionService内）**:

| Anthropic SDK エラー | ClaudeVisionError | HTTP Status | ユーザーメッセージ |
|---------------------|-------------------|-------------|----------------|
| APIConnectionTimeoutError | timeout | 504 | Claude Vision APIリクエストがタイムアウトしました（30秒） |
| RateLimitError (429) | rate_limit | 429 | Claude Vision APIのレート制限に達しました |
| AuthenticationError (401) | auth_error | 401 | Claude Vision APIの認証に失敗しました |
| JSON.parse失敗 / 配列未検出 | parse_error | 422 | レスポンスから構造化データを抽出できませんでした |
| ANTHROPIC_API_KEY未設定 | service_unavailable | 503 | Claude Vision機能は無効です |
| その他のError | unknown | 500 | 予期しないエラーが発生しました |

**エラーログ記録（23.6）**:
- すべてのClaude APIエラーをPino loggerの`logger.error()`で構造化ログに記録する
- ログにはerrorType、元のエラーメッセージ、リクエストの画像枚数を含める
- APIキー（ANTHROPIC_API_KEY）はログに含めない（23.6）

**フロントエンドエラーハンドリング（OcrDataExtractor内）**:

| バックエンドエラー | フロントエンド動作 | ユーザー通知 |
|------------------|------------------|-------------|
| 503 (service_unavailable) | Tesseract.jsフォールバック自動発動 | 黄色バナー: Claude Vision APIが利用できません |
| 504 (timeout) | Tesseract.jsフォールバック自動発動 | 黄色バナー: Claude Vision APIがタイムアウトしました |
| 429 (rate_limit) | Tesseract.jsフォールバック自動発動 | 黄色バナー: Claude Vision APIのレート制限です |
| 401 (auth_error) | Tesseract.jsフォールバック自動発動 | 黄色バナー: Claude Vision APIの認証エラーです |
| 422 (parse_error) | Tesseract.jsフォールバック自動発動 | 黄色バナー: Claude Vision APIの解析に失敗しました |
| 500 (unknown) | Tesseract.jsフォールバック自動発動 | 黄色バナー: Claude Vision APIでエラーが発生しました |
| フォールバックも失敗 | エラー表示 + 手動入力促進 | 赤色バナー: OCR処理に失敗しました。手動入力してください |

### Testing Strategy（追記）

#### Unit Tests（追記）

- **ClaudeVisionService**: Anthropic SDK呼び出しのモック、正常レスポンスのパース、JSON配列抽出、数値型変換、カンマ区切り数値処理、タイムアウトエラー、レート制限エラー、認証エラー、パースエラー、汎用エラー、isEnabled()判定、プロンプト構築
- **claudeVisionError**: 各ファクトリメソッドの戻り値検証（statusCode、errorType、message）、toJSON()出力
- **claude-vision.schema**: Zodスキーマバリデーション（正常データ、空配列、最大件数超過、無効なmediaType、空のbase64Data）
- **claude-vision.routes**: 認証チェック、isEnabled()=false時の503レスポンス、正常リクエストのサービス呼び出し、エラーレスポンスのフォーマット
- **api/claude-vision.ts（フロントエンド）**: 正常レスポンスの変換、エラーレスポンスのClaudeVisionApiError変換、shouldFallback判定
- **OcrDataExtractor（Claude Vision拡張）**: Claude Vision成功時のフロー（usedClaudeVision=true）、Claude Vision失敗→Tesseract.jsフォールバック発動（fallbackActivated=true）、フォールバック通知メッセージ表示、Claude Vision成功時の数値フォーマット適用（24.8）、両方失敗時のエラー表示、renderPdfPagesToBase64関数のBase64変換テスト

#### Integration Tests（追記）

- **Claude Vision API統合テスト**: 認証・認可フロー、リクエストバリデーション（Zodスキーマ）
- **Claude Vision 503テスト**: ANTHROPIC_API_KEY未設定時のHTTP 503レスポンス
- **Claude Vision エラーレスポンステスト**: 各エラー種別（timeout、rate_limit、auth_error、parse_error）のレスポンス形式検証

#### E2E Tests（追記）

- **Claude Vision抽出フロー**: PDFアップロード→Claude Vision抽出→結果表示→一括取り込み→明細行確認（API利用可能時）
- **Claude Visionフォールバック**: Claude Vision API無効時（503）→Tesseract.jsフォールバック発動→フォールバック通知表示→既存OCR結果表示
- **Claude Vision数値フォーマット**: Claude Vision抽出後の数量小数2桁・単価整数・金額整数表示確認

### Security Considerations（追記）

- **APIキー保護**: ANTHROPIC_API_KEYはバックエンド環境変数でのみ管理し、フロントエンドには一切露出しない。フロントエンドからバックエンドAPIエンドポイント経由でClaude APIを呼び出す
- **APIキーログ非出力**: エラーログ、デバッグログ、APIレスポンスにAPIキーを含めない（22.4）
- **認証・認可**: Claude Vision APIエンドポイントには既存のauthenticate + requirePermissionミドルウェアを適用し、認証済みユーザーのみアクセス可能とする（21.9）
- **入力サイズ制限**: images配列は最大20要素。Body-parser制限を50MBに設定してDoS攻撃リスクを軽減
- **Base64データの検証**: Zodスキーマで空文字チェックとmediaType検証を実施

### Performance & Scalability（追記）

- **リクエストタイムアウト**: 30秒のタイムアウトを設定し、Claude APIの応答遅延による長時間ブロッキングを防止（23.1）
- **ページ数制限**: 一度に処理できる最大ページ数を20ページに制限し、リクエストサイズと処理時間を制御
- **Body-parser制限**: Claude Visionエンドポイント専用のbody-parser制限（50MB）を設定。他のエンドポイントのデフォルト制限（100KB）には影響しない
- **フォールバック性能**: Claude Vision APIエラー時のTesseract.jsフォールバックは追加のネットワークラウンドトリップなしにフロントエンド側で即座に実行される

---

## レイアウト変更・NET金額追加 - 設計追記（Requirements 27-28）

### Overview（追記2）

**Purpose**: 見積依頼詳細画面のレイアウトを最適化し、選択状況セクションと受領見積書セクションを項目選択セクションの下に移動してフルワイドレイアウト化する。これにより各セクションが横幅全体を使用でき、テーブル表示や明細行の視認性が向上する。また、受領見積書にNET金額入力欄を追加し（受領見積書1件につき1フィールド）、値引きや調整後の実際の取引金額を記録できるようにする。

**Impact**: フロントエンドのEstimateRequestDetailPageのCSS Gridレイアウトを変更する。ReceivedQuotationFormにNET金額フィールドを追加し、バックエンドのデータモデル（received_quotations）にnet_amount列を追加する。

### Goals（追記2）

- 見積依頼詳細画面の各セクションが横幅全体を使用できるフルワイドレイアウトを実現する
- 受領見積書単位でNET金額を記録・管理できる（明細行ごとではなく受領見積書1件につき1フィールド）

### Non-Goals（追記2）

- NET金額の自動計算（手動入力のみ）
- NET金額に基づく値引き率の自動算出

### Architecture（追記2）

変更範囲はフロントエンドのレイアウトとコンポーネント更新、およびバックエンドのデータモデル拡張に限定される。新規コンポーネントやサービスの追加は不要。

### Components and Interfaces - 改訂（Requirements 27-28）

#### EstimateRequestDetailPage - 改訂2（レイアウト変更）

| Field | Detail |
|-------|--------|
| Intent | 見積依頼詳細画面のレイアウトをフルワイドシングルカラムに変更 |
| Requirements | 27.1-27.7 |

**改訂内容**:

既存の2カラムCSS Gridレイアウト（`1fr 400px`）をシングルカラムフルワイドレイアウトに変更する。

**変更前**:
```
┌─────────────────────────────┬──────────────┐
│ メインカラム (1fr)           │ サイドバー    │
│                             │ (400px)      │
│ ・ステータス管理             │              │
│ ・基本情報                  │ ・選択状況    │
│ ・アクション                │ ・受領見積書  │
│ ・見積依頼文パネル           │              │
│ ・項目選択セクション         │              │
└─────────────────────────────┴──────────────┘
```

**変更後**:
```
┌──────────────────────────────────────────────┐
│ フルワイド                                    │
│                                              │
│ ・ステータス管理                              │
│ ・基本情報                                   │
│ ・アクション                                  │
│ ・見積依頼文パネル                             │
│ ・項目選択セクション                           │
│ ・選択状況セクション                           │
│ ・受領見積書セクション                         │
└──────────────────────────────────────────────┘
```

**Contracts**: Style [x]

##### Style Changes

```typescript
// 変更前
const styles = {
  content: {
    display: 'grid',
    gridTemplateColumns: '1fr 400px',
    gap: '24px',
  },
};

// 変更後
const styles = {
  content: {
    display: 'flex',
    flexDirection: 'column' as const,
    gap: '24px',
  },
};
```

**JSXレイアウト変更**:

```typescript
// 変更前: 2カラムGrid
<div style={styles.content}>
  <div style={styles.mainColumn}>
    {/* ステータス、基本情報、アクション、見積依頼文、項目選択 */}
  </div>
  <div style={styles.sideColumn}>
    {/* 選択状況、受領見積書 */}
  </div>
</div>

// 変更後: シングルカラム
<div style={styles.content}>
  {/* ステータス、基本情報、アクション、見積依頼文 */}
  {/* 項目選択セクション */}
  {/* 選択状況セクション（項目選択の下に移動） */}
  {/* 受領見積書セクション（選択状況の下に移動） */}
</div>
```

**Implementation Notes**
- Integration: sideColumnのdivラッパーとmainColumnのdivラッパーを削除し、全セクションを同一の親div直下にフラットに配置する（27.1）
- Integration: 選択状況セクションの配置順序を項目選択セクションの直下に変更する（27.2）
- Integration: 受領見積書セクションの配置順序を選択状況セクションの直下に変更する（27.3）
- Integration: gridTemplateColumnsの設定を削除し、flexDirection: 'column'に変更する（27.4）
- Validation: 既存の全機能（項目選択、保存、受領見積書CRUD、選択状況表示）が正常に動作することを確認する（27.6）
- Visual: 各セクションの内部スタイル（padding、border等）は変更なし。横幅がフルワイドになることで内部テーブルの列幅が自動調整される
- Risks: サイドバー用に最適化されていたコンポーネント（選択状況、受領見積書一覧）のフルワイド表示でのスタイル調整が必要な可能性がある

#### LineItemEditor - 改訂2（NET金額列削除）

| Field | Detail |
|-------|--------|
| Intent | 受領見積書の明細行エディタからNET金額列を除外する（NET金額は受領見積書フォームレベルで管理） |
| Requirements | 28.5 |

**改訂内容**:

LineItemEditorのテーブルにはNET金額列を含めない。NET金額は受領見積書1件につき1つのフィールドとしてReceivedQuotationFormで管理する。

**テーブル列（変更なし）**:
```
No | 任意分類 | 工種 | 名称 | 規格 | 単位 | 数量 | 単価 | 金額 | 備考 | 操作
```

**State Management（変更なし）**:

```typescript
interface LineItemFormData {
  id: string;
  customCategory: string;
  workType: string;
  name: string;
  specification: string;
  unit: string;
  quantity: string;
  unitPrice: string;
  amount: number | null;
  remarks: string;
  // NOTE: netAmountは含めない（受領見積書フォームレベルで管理）
}
```

**Implementation Notes**
- Integration: 明細行にNET金額列を含めない（28.5）
- Integration: LineItemFormDataにnetAmountフィールドを持たない
- Integration: Tab移動順序にnetAmountを含めない

#### ReceivedQuotationForm - 改訂2（NET金額フィールド追加）

| Field | Detail |
|-------|--------|
| Intent | 受領見積書フォームに受領見積書単位のNET金額入力フィールドを追加する |
| Requirements | 28.1-28.4, 28.6-28.11 |

**改訂内容**:

ReceivedQuotationFormの合計金額表示エリアにNET金額入力フィールドを追加する。NET金額は受領見積書1件につき1つのフィールドであり、明細行の外側に配置する。

**レイアウト**:

```
┌─────────────────────────────────────────────────────────────┐
│ 受領見積書登録フォーム                                        │
│                                                             │
│ ・受領見積書名                                               │
│ ・提出日                                                    │
│ ・ファイルアップロード                                        │
│ ・構造化データ入力エリア（明細行テーブル）                      │
│   ┌──────────────────────────────────────────────────────┐   │
│   │ No | 任意分類 | 工種 | 名称 | 規格 | 単位 | ...      │   │
│   │ ...                                                  │   │
│   └──────────────────────────────────────────────────────┘   │
│                                                             │
│   合計金額: ¥XXX,XXX                                         │
│   NET金額:  [_____________] ← 手動入力フィールド（任意）       │
│                                                             │
└─────────────────────────────────────────────────────────────┘
```

**State Management（改訂）**:

```typescript
// ReceivedQuotationFormのstate
interface ReceivedQuotationFormState {
  // 既存フィールド...
  netAmount: string;  // 追加: NET金額（受領見積書単位、手動入力、任意）
}
```

```typescript
// ============================================================================
// NET金額のフォーマット関数（Requirement 28.8, 28.9）
// ============================================================================

/**
 * NET金額を小数第1位で四捨五入して整数にフォーマットする（28.8, 28.9）
 * フォーカスアウト時に適用する
 */
function formatNetAmount(value: string): string {
  const num = parseFloat(value);
  if (isNaN(num)) return value;
  return String(Math.round(num));
}
```

**Implementation Notes**
- Integration: NET金額フィールドを合計金額表示エリア（明細行テーブルの下部）に配置する（28.1, 28.2, 28.3）
- Integration: NET金額は受領見積書1件につき1つのフィールド（28.4）。明細行ごとではない
- Integration: NET金額フィールドはユーザーが手動入力する（28.6）。自動計算はしない
- Integration: NET金額フィールドは任意入力（28.7）。空欄可
- Integration: NET金額のonBlurイベントでformatNetAmount()を適用し、整数値にフォーマットする（28.8, 28.9）
- Integration: submit処理でnetAmountをAPIリクエストに含める。空文字列の場合はnullを送信する（28.10）
- Integration: 編集画面の既存データ読み込み時、バックエンドから取得したnetAmountをformatNetAmount()で整数フォーマットして表示する（28.11）
- Visual: NET金額のラベルは「NET金額」、合計金額の下に配置
- Visual: NET金額入力フィールドの幅は合計金額表示と揃える

#### ReceivedQuotationList - 改訂2（NET金額表示）

| Field | Detail |
|-------|--------|
| Intent | 受領見積書一覧にNET金額を表示する |
| Requirements | 28.1, 28.2 |

**改訂内容**:

受領見積書一覧の各行にNET金額を追加表示する。

**Implementation Notes**
- Integration: 受領見積書一覧の表示項目に「NET金額」を追加する
- Visual: NET金額がない場合は「-」と表示する

### Data Models - 改訂2（Requirements 27-28）

#### Physical Data Model変更

**Table: received_quotations（改訂2）**

追加列:

| Column | Type | Constraints | Notes |
|--------|------|-------------|-------|
| net_amount | DECIMAL(15,2) | NULL | NET金額（受領見積書1件につき1つ、任意入力） |

NOTE: NET金額は明細行テーブル（received_quotation_line_items）ではなく、受領見積書テーブル（received_quotations）に追加する。

#### Domain Model変更

**Entities（改訂）**:
- ReceivedQuotation: id, name, submissionDate, estimateRequestId, **netAmount**, ...(既存フィールド)
- ReceivedQuotationLineItem: id, sortOrder, customCategory, workType, name, specification, unit, quantity, unitPrice, amount, remarks（変更なし）

### API Contract Changes（Requirements 28）

#### ReceivedQuotationInput（改訂）

```typescript
interface ReceivedQuotationInput {
  name: string;
  submissionDate: string;
  netAmount?: number | null;  // 追加: NET金額（受領見積書単位、任意）
  lineItems: LineItemInput[];
}
```

#### LineItemInput（変更なし）

```typescript
interface LineItemInput {
  name: string;
  customCategory?: string;
  workType?: string;
  specification?: string;
  unit?: string;
  quantity?: number;
  unitPrice?: number;
  amount?: number;
  remarks?: string;
  sortOrder: number;
  // NOTE: netAmountは含めない（受領見積書レベルで管理）
}
```

#### ReceivedQuotationレスポンス（改訂）

```typescript
interface ReceivedQuotationResponse {
  id: string;
  name: string;
  submissionDate: string;
  netAmount: number | null;  // 追加: NET金額
  lineItems: ReceivedQuotationLineItemResponse[];
  // ...既存フィールド
}
```

#### Zodスキーマ変更

```typescript
// received-quotation.schema.ts（改訂）
const receivedQuotationSchema = z.object({
  // 既存フィールド...
  netAmount: z.number().nullable().optional(),  // 追加: 受領見積書レベルのNET金額
  // ...
});
// NOTE: lineItemSchemaにnetAmountは追加しない
```

### Migration Strategy（追記2）

#### received_quotations net_amount列追加

1. **Phase 1: 列追加マイグレーション**
   - received_quotationsテーブルに`net_amount DECIMAL(15,2) NULL`列を追加
   - 既存データへの影響なし（NULLABLEのため）
   - Prismaスキーマに`netAmount Decimal? @db.Decimal(15, 2) @map("net_amount")`を追加

**Rollback Strategy**: 列削除マイグレーションで即座にロールバック可能

### Testing Strategy（追記2）

#### Unit Tests（追記2）

- **EstimateRequestDetailPage**: レイアウト変更後のセクション表示順序テスト（項目選択→選択状況→受領見積書）、フルワイドレイアウトの適用確認
- **ReceivedQuotationForm（NET金額）**: NET金額フィールドの表示（合計金額エリア）、NET金額入力・フォーカスアウト時の整数フォーマット（28.8, 28.9）、submit時のnetAmountデータ送信（28.10）、編集画面での既存netAmountデータ表示（28.11）
- **ReceivedQuotationService（NET金額）**: CRUD操作でのnetAmountフィールドの永続化・取得（received_quotationsテーブル）
- **Zodスキーマ（NET金額）**: received_quotationスキーマのnetAmountフィールドのバリデーション（null許容、number型）

#### Integration Tests（追記2）

- **受領見積書API（NET金額）**: 受領見積書データのnetAmountフィールドの作成・更新・取得

#### E2E Tests（追記2）

- **レイアウト変更**: 見積依頼詳細画面のセクション表示順序確認（項目選択→選択状況→受領見積書）、フルワイド表示の確認
- **NET金額入力**: 受領見積書登録画面でのNET金額入力（合計金額エリア）→フォーカスアウト→整数表示確認→保存→編集画面で表示確認
- **NET金額未入力**: NET金額を空欄のまま保存→編集画面でNET金額が空欄であることを確認

### Requirements Traceability（追記2）

| Requirement | Summary | Components | Interfaces | Flows |
|-------------|---------|------------|------------|-------|
| 27.1 | シングルカラムフルワイドレイアウトに変更 | EstimateRequestDetailPage | - | - |
| 27.2 | 選択状況セクションを項目選択の下に配置 | EstimateRequestDetailPage | - | - |
| 27.3 | 受領見積書セクションを選択状況の下に配置 | EstimateRequestDetailPage | - | - |
| 27.4 | 各セクションがコンテンツ横幅全体を使用 | EstimateRequestDetailPage | - | - |
| 27.5 | ステータス・基本情報・アクションの位置維持 | EstimateRequestDetailPage | - | - |
| 27.6 | 既存機能の正常動作維持 | EstimateRequestDetailPage | - | - |
| 27.7 | レスポンシブデザイン対応 | EstimateRequestDetailPage | - | - |
| 28.1 | 登録画面の合計金額エリアにNET金額フィールド表示 | ReceivedQuotationForm | - | - |
| 28.2 | 編集画面の合計金額エリアにNET金額フィールド表示 | ReceivedQuotationForm | - | - |
| 28.3 | NET金額を明細行の外側（合計金額近傍）に配置 | ReceivedQuotationForm | - | - |
| 28.4 | NET金額は受領見積書1件につき1フィールド | ReceivedQuotationForm | - | - |
| 28.5 | 明細行にNET金額列を含めない | LineItemEditor | - | - |
| 28.6 | NET金額は手動入力フィールド | ReceivedQuotationForm | - | - |
| 28.7 | NET金額は任意入力 | ReceivedQuotationForm, Zodスキーマ | - | - |
| 28.8 | NET金額の整数表示（四捨五入） | ReceivedQuotationForm | - | - |
| 28.9 | NET金額フォーカスアウト時の整数フォーマット | ReceivedQuotationForm | - | - |
| 28.10 | NET金額のDB永続化 | ReceivedQuotationService, Prisma | received-quotations API | - |
| 28.11 | 編集画面で既存NET金額データ表示 | ReceivedQuotationForm | - | - |

---

## パンくずナビゲーション改善 - 設計追記（Requirement 29）

### Overview（追記3）

**Purpose**: 見積依頼関連画面（一覧・新規作成・詳細）のパンくずナビゲーションをダッシュボード起点の正確な階層構造に改善する。既存の「プロジェクト一覧 > プロジェクト詳細 > 見積依頼一覧」というパンくずを「ダッシュボード > プロジェクト一覧 > {プロジェクト名} > 見積依頼一覧」に変更し、プロジェクト名を動的に表示する。また、新規作成画面の「← 一覧に戻る」リンクと詳細画面の「← 見積依頼一覧に戻る」リンクを削除する（パンくずナビゲーションで同等のナビゲーションが提供されるため冗長）。

**Impact**: フロントエンドの3つの見積依頼関連ページコンポーネント（EstimateRequestListPage、EstimateRequestCreatePage、EstimateRequestDetailPage）のBreadcrumbコンポーネントのitems配列を更新する。バックエンドの変更は不要。内訳書一覧画面（ItemizedStatementListPage）で既に実装済みのパンくず改善パターンに準拠する。

### Goals（追記3）

- 見積依頼関連画面のパンくずナビゲーションをダッシュボード起点に統一する
- パンくずにプロジェクト名を動的に表示し、ユーザーが現在のコンテキストを正確に把握できるようにする
- 冗長な「戻る」リンクを削除し、パンくずナビゲーションに一本化する

### Non-Goals（追記3）

- パンくずナビゲーションのスタイル変更（既存のBreadcrumbコンポーネントのUIを維持）
- バックエンドAPIの変更

### Architecture（追記3）

変更範囲はフロントエンドの3つのページコンポーネントのみに限定される。既存のBreadcrumbコンポーネント（`frontend/src/components/common/Breadcrumb.tsx`）を変更なしで使用する。新規コンポーネントやサービスの追加は不要。

**既存パターンの準拠先**: ItemizedStatementListPage等で改善済みのパンくずパターン（ダッシュボード起点 + プロジェクト名動的表示）に準拠する。

### Components and Interfaces - 改訂（Requirement 29）

#### EstimateRequestListPage - 改訂（パンくずナビゲーション改善）

| Field | Detail |
|-------|--------|
| Intent | 見積依頼一覧画面のパンくずナビゲーションをダッシュボード起点の正確な階層構造に改善する |
| Requirements | 29.1, 29.2, 29.3, 29.4, 29.5 |

**改訂内容**:

パンくずナビゲーションのitems配列を更新する。プロジェクト名はAPIから取得した見積依頼一覧データまたはプロジェクト情報から取得する。

**変更前**:
```typescript
<Breadcrumb
  items={[
    { label: 'プロジェクト一覧', path: '/projects' },
    { label: 'プロジェクト詳細', path: `/projects/${projectId}` },
    { label: '見積依頼一覧' },
  ]}
/>
```

**変更後**:
```typescript
<Breadcrumb
  items={[
    { label: 'ダッシュボード', path: '/' },
    { label: 'プロジェクト一覧', path: '/projects' },
    { label: projectName || 'プロジェクト', path: `/projects/${projectId}` },
    { label: '見積依頼一覧' },
  ]}
/>
```

**Implementation Notes**
- Integration: パンくずの先頭に「ダッシュボード」リンク（path: `/`）を追加する（29.1, 29.2）
- Integration: 「プロジェクト一覧」リンクのパスは`/projects`とする（29.3）
- Integration: 「プロジェクト」の表示ラベルをプロジェクト名に動的変更する（29.4）。プロジェクト名は既存のAPI呼び出し（`GET /api/projects/:projectId`またはページで保持しているプロジェクト情報）から取得する。取得前は「プロジェクト」をフォールバック表示する
- Integration: 「見積依頼一覧」は最後の項目としてリンクなしで表示する（29.5）
- Integration: 既存の「← プロジェクト詳細に戻る」リンクは削除しない（Requirement 29のスコープ外。見積依頼一覧画面は削除対象として指定されていない）
- Visual: ItemizedStatementListPageの改善済みパンくずパターンに準拠

#### EstimateRequestCreatePage - 改訂（パンくずナビゲーション改善）

| Field | Detail |
|-------|--------|
| Intent | 見積依頼新規作成画面のパンくずナビゲーションをダッシュボード起点の正確な階層構造に改善し、「← 一覧に戻る」リンクを削除する |
| Requirements | 29.6, 29.7, 29.8, 29.9, 29.10, 29.11, 29.12 |

**改訂内容**:

パンくずナビゲーションのitems配列を更新し、「← 一覧に戻る」リンクを削除する。

**変更前**:
```typescript
<Breadcrumb
  items={[
    { label: 'プロジェクト一覧', path: '/projects' },
    { label: 'プロジェクト詳細', path: `/projects/${projectId}` },
    { label: '見積依頼一覧', path: `/projects/${projectId}/estimate-requests` },
    { label: '新規作成' },
  ]}
/>

{/* 「← 一覧に戻る」リンク */}
<Link
  to={`/projects/${projectId}/estimate-requests`}
  style={styles.backLink}
  aria-label="一覧に戻る"
>
  ← 一覧に戻る
</Link>
```

**変更後**:
```typescript
<Breadcrumb
  items={[
    { label: 'ダッシュボード', path: '/' },
    { label: 'プロジェクト一覧', path: '/projects' },
    { label: projectName || 'プロジェクト', path: `/projects/${projectId}` },
    { label: '見積依頼一覧', path: `/projects/${projectId}/estimate-requests` },
    { label: '新規作成' },
  ]}
/>

{/* 「← 一覧に戻る」リンクを削除 */}
```

**Implementation Notes**
- Integration: パンくずの先頭に「ダッシュボード」リンク（path: `/`）を追加する（29.6, 29.7）
- Integration: 「プロジェクト一覧」リンクのパスは`/projects`とする（29.8）
- Integration: 「プロジェクト」の表示ラベルをプロジェクト名に動的変更する（29.9）。プロジェクト名は既存のAPI呼び出しまたはページで保持しているプロジェクト情報から取得する
- Integration: 「見積依頼一覧」は見積依頼一覧画面へのリンクとする（29.10）
- Integration: 「新規作成」は最後の項目としてリンクなしで表示する（29.11）
- Integration: 「← 一覧に戻る」リンク（`Link`コンポーネント）を削除する（29.12）。パンくずナビゲーションの「見積依頼一覧」リンクが同等のナビゲーションを提供するため冗長
- Visual: ItemizedStatementCreatePageの改善済みパンくずパターンに準拠

#### EstimateRequestDetailPage - 改訂3（パンくずナビゲーション改善）

| Field | Detail |
|-------|--------|
| Intent | 見積依頼詳細画面のパンくずナビゲーションをダッシュボード起点の正確な階層構造に改善し、「← 見積依頼一覧に戻る」リンクを削除する |
| Requirements | 29.13, 29.14, 29.15, 29.16, 29.17, 29.18, 29.19 |

**改訂内容**:

パンくずナビゲーションのitems配列を更新し、「← 見積依頼一覧に戻る」リンクを削除する。

**変更前**:
```typescript
<Breadcrumb
  items={[
    { label: 'プロジェクト一覧', path: '/projects' },
    { label: 'プロジェクト詳細', path: `/projects/${request.projectId}` },
    {
      label: '見積依頼一覧',
      path: `/projects/${request.projectId}/estimate-requests`,
    },
    { label: request.name },
  ]}
/>

{/* 「← 見積依頼一覧に戻る」リンク */}
<Link
  to={`/projects/${request.projectId}/estimate-requests`}
  style={styles.backLink}
  aria-label="見積依頼一覧に戻る"
>
  ← 見積依頼一覧に戻る
</Link>
```

**変更後**:
```typescript
<Breadcrumb
  items={[
    { label: 'ダッシュボード', path: '/' },
    { label: 'プロジェクト一覧', path: '/projects' },
    { label: projectName || 'プロジェクト', path: `/projects/${request.projectId}` },
    {
      label: '見積依頼一覧',
      path: `/projects/${request.projectId}/estimate-requests`,
    },
    { label: request.name },
  ]}
/>

{/* 「← 見積依頼一覧に戻る」リンクを削除 */}
```

**Implementation Notes**
- Integration: パンくずの先頭に「ダッシュボード」リンク（path: `/`）を追加する（29.13, 29.14）
- Integration: 「プロジェクト一覧」リンクのパスは`/projects`とする（29.15）
- Integration: 「プロジェクト」の表示ラベルをプロジェクト名に動的変更する（29.16）。プロジェクト名は見積依頼データのプロジェクト情報（`request.projectName`等）またはプロジェクト詳細API（`GET /api/projects/:projectId`）から取得する
- Integration: 「見積依頼一覧」は見積依頼一覧画面へのリンクとする（29.17）
- Integration: 「見積依頼」は最後の項目としてリンクなしで表示し、見積依頼名（`request.name`）を表示する（29.18）
- Integration: 「← 見積依頼一覧に戻る」リンク（`Link`コンポーネント）を削除する（29.19）。パンくずナビゲーションの「見積依頼一覧」リンクが同等のナビゲーションを提供するため冗長
- Visual: ItemizedStatementDetailPageの改善済みパンくずパターンに準拠

### プロジェクト名取得の設計（Requirement 29共通）

パンくずナビゲーションにプロジェクト名を動的に表示するため、各画面でプロジェクト名の取得方法を統一する。

**取得戦略**:

1. **EstimateRequestListPage**: プロジェクト情報を取得するAPI呼び出し（`GET /api/projects/:projectId`）を追加するか、見積依頼一覧APIのレスポンスに含まれるプロジェクト名を使用する。既存のItemizedStatementListPageのパターン（`projectName`ステート + useEffect内でのfetch）を踏襲する
2. **EstimateRequestCreatePage**: 見積依頼作成画面でプロジェクト名を表示するため、マウント時にプロジェクト情報をAPIから取得する（`GET /api/projects/:projectId`）か、React Routerのstate経由でプロジェクト名を受け渡す
3. **EstimateRequestDetailPage**: 見積依頼詳細データ取得時にプロジェクト情報（プロジェクト名を含む）も取得する。既存の`GET /api/estimate-requests/:id`レスポンスに`projectName`フィールドが含まれていない場合は、プロジェクト詳細API（`GET /api/projects/:projectId`）を追加呼び出しする

**フォールバック**: プロジェクト名が未取得の状態（APIレスポンス待ち中）では「プロジェクト」というフォールバックテキストを表示する。これにより、パンくずナビゲーションがAPIレスポンス前にも適切に表示される。

### Requirements Traceability（追記3）

| Requirement | Summary | Components | Interfaces | Flows |
|-------------|---------|------------|------------|-------|
| 29.1 | 見積依頼一覧画面パンくず「ダッシュボード > プロジェクト一覧 > プロジェクト > 見積依頼一覧」 | EstimateRequestListPage | - | - |
| 29.2 | 一覧画面「ダッシュボード」をダッシュボード画面へのリンク | EstimateRequestListPage | - | - |
| 29.3 | 一覧画面「プロジェクト一覧」をプロジェクト一覧画面へのリンク | EstimateRequestListPage | - | - |
| 29.4 | 一覧画面「プロジェクト」をプロジェクト詳細画面へのリンク、プロジェクト名表示 | EstimateRequestListPage | - | - |
| 29.5 | 一覧画面「見積依頼一覧」をリンクなしで表示 | EstimateRequestListPage | - | - |
| 29.6 | 新規作成画面パンくず「ダッシュボード > プロジェクト一覧 > プロジェクト > 見積依頼一覧 > 新規作成」 | EstimateRequestCreatePage | - | - |
| 29.7 | 新規作成画面「ダッシュボード」をダッシュボード画面へのリンク | EstimateRequestCreatePage | - | - |
| 29.8 | 新規作成画面「プロジェクト一覧」をプロジェクト一覧画面へのリンク | EstimateRequestCreatePage | - | - |
| 29.9 | 新規作成画面「プロジェクト」をプロジェクト詳細画面へのリンク、プロジェクト名表示 | EstimateRequestCreatePage | - | - |
| 29.10 | 新規作成画面「見積依頼一覧」を見積依頼一覧画面へのリンク | EstimateRequestCreatePage | - | - |
| 29.11 | 新規作成画面「新規作成」をリンクなしで表示 | EstimateRequestCreatePage | - | - |
| 29.12 | 新規作成画面「← 一覧に戻る」リンク削除 | EstimateRequestCreatePage | - | - |
| 29.13 | 詳細画面パンくず「ダッシュボード > プロジェクト一覧 > プロジェクト > 見積依頼一覧 > 見積依頼」 | EstimateRequestDetailPage | - | - |
| 29.14 | 詳細画面「ダッシュボード」をダッシュボード画面へのリンク | EstimateRequestDetailPage | - | - |
| 29.15 | 詳細画面「プロジェクト一覧」をプロジェクト一覧画面へのリンク | EstimateRequestDetailPage | - | - |
| 29.16 | 詳細画面「プロジェクト」をプロジェクト詳細画面へのリンク、プロジェクト名表示 | EstimateRequestDetailPage | - | - |
| 29.17 | 詳細画面「見積依頼一覧」を見積依頼一覧画面へのリンク | EstimateRequestDetailPage | - | - |
| 29.18 | 詳細画面「見積依頼」をリンクなしで表示、見積依頼名表示 | EstimateRequestDetailPage | - | - |
| 29.19 | 詳細画面「← 見積依頼一覧に戻る」リンク削除 | EstimateRequestDetailPage | - | - |

### Testing Strategy（追記3）

#### Unit Tests（追記3）

- **EstimateRequestListPage（パンくず改善）**: パンくずナビゲーションが「ダッシュボード > プロジェクト一覧 > {プロジェクト名} > 見積依頼一覧」の順序で表示されることの確認。「ダッシュボード」リンクが`/`へ遷移すること。「プロジェクト一覧」リンクが`/projects`へ遷移すること。プロジェクト名がリンクとして表示されること。「見積依頼一覧」がリンクなし（現在のページ）で表示されること
- **EstimateRequestCreatePage（パンくず改善）**: パンくずナビゲーションが「ダッシュボード > プロジェクト一覧 > {プロジェクト名} > 見積依頼一覧 > 新規作成」の順序で表示されることの確認。「見積依頼一覧」リンクが見積依頼一覧画面へ遷移すること。「新規作成」がリンクなし（現在のページ）で表示されること。「← 一覧に戻る」リンクが存在しないことの確認
- **EstimateRequestDetailPage（パンくず改善）**: パンくずナビゲーションが「ダッシュボード > プロジェクト一覧 > {プロジェクト名} > 見積依頼一覧 > {見積依頼名}」の順序で表示されることの確認。見積依頼名がリンクなし（現在のページ）で表示されること。「← 見積依頼一覧に戻る」リンクが存在しないことの確認

#### E2E Tests（追記3）

- **パンくずナビゲーション（見積依頼一覧）**: 見積依頼一覧画面のパンくずが「ダッシュボード > プロジェクト一覧 > {プロジェクト名} > 見積依頼一覧」の順序で表示される確認。各リンクをクリックして正しい画面に遷移する確認
- **パンくずナビゲーション（新規作成）**: 見積依頼新規作成画面のパンくずが「ダッシュボード > プロジェクト一覧 > {プロジェクト名} > 見積依頼一覧 > 新規作成」の順序で表示される確認。「← 一覧に戻る」リンクが存在しない確認
- **パンくずナビゲーション（詳細）**: 見積依頼詳細画面のパンくずが「ダッシュボード > プロジェクト一覧 > {プロジェクト名} > 見積依頼一覧 > {見積依頼名}」の順序で表示される確認。「← 見積依頼一覧に戻る」リンクが存在しない確認

---

## 受領見積書ダイアログ改善 - 設計追記（Requirements 31-34）

### Overview（追記4）

**Purpose**: 受領見積書の登録・編集ダイアログのユーザビリティを改善する。PDFプレビューに拡大縮小機能を追加し、ダイアログの横幅を拡大して表示領域を広くする。明細行のテキストボックスを数量表画面の対応する列と同じサイズ・文字サイズ・パディングに統一する。一括取り込みボタン押下時にNET金額欄が空欄の場合、明細行の合計金額をNET金額欄に自動入力する。

**Impact**: フロントエンドのFileInlinePreview、ReceivedQuotationForm、LineItemEditor、OcrDataExtractorコンポーネントの変更に限定される。バックエンドの変更は不要。データモデルの変更は不要。

### Goals（追記4）

- PDFプレビューの拡大縮小操作により、細かい文字や表の内容を確認しやすくする
- ダイアログ横幅の拡大によりPDFプレビューと明細行入力エリアの表示領域を広げる
- 明細行テキストボックスのサイズを数量表画面と統一し、一貫したUI体験を提供する
- 一括取り込み時のNET金額自動入力により、入力の手間を省く

### Non-Goals（追記4）

- マウスホイールによるPDFプレビューのピンチズーム操作
- ダイアログ内のドラッグによるPDFプレビューのパン操作
- 明細行テーブルの列幅を数量表画面と完全に一致させること（テキストボックスのサイズ・文字サイズ・パディングの統一のみ）

### Architecture（追記4）

変更範囲はフロントエンドの既存コンポーネント更新に限定される。新規コンポーネントやサービスの追加は不要。バックエンドの変更は不要。

### Requirements Traceability（追記4）

| Requirement | Summary | Components | Interfaces | Flows |
|-------------|---------|------------|------------|-------|
| 31.1 | 登録画面PDFプレビューに拡大ボタン表示 | FileInlinePreview | - | - |
| 31.2 | 登録画面PDFプレビューに縮小ボタン表示 | FileInlinePreview | - | - |
| 31.3 | 編集画面PDFプレビューに拡大ボタン表示 | FileInlinePreview | - | - |
| 31.4 | 編集画面PDFプレビューに縮小ボタン表示 | FileInlinePreview | - | - |
| 31.5 | 拡大ボタンで表示倍率を段階的に拡大 | FileInlinePreview | - | - |
| 31.6 | 縮小ボタンで表示倍率を段階的に縮小 | FileInlinePreview | - | - |
| 31.7 | 現在の表示倍率をパーセンテージで表示 | FileInlinePreview | - | - |
| 31.8 | 初期表示倍率をプレビューエリア幅に自動フィット | FileInlinePreview | - | - |
| 31.9 | 最大倍率で拡大ボタンを非活性化 | FileInlinePreview | - | - |
| 31.10 | 最小倍率で縮小ボタンを非活性化 | FileInlinePreview | - | - |
| 31.11 | 拡大時にスクロールで表示位置移動可能 | FileInlinePreview | - | - |
| 31.12 | 拡大縮小後もページナビゲーション正常動作 | FileInlinePreview | - | - |
| 32.1 | 登録ダイアログ横幅を広い表示領域で表示 | ReceivedQuotationForm | - | - |
| 32.2 | 編集ダイアログ横幅を広い表示領域で表示 | ReceivedQuotationForm | - | - |
| 32.3 | 横幅拡大後もレイアウト適切 | ReceivedQuotationForm | - | - |
| 32.4 | 横幅拡大後も既存機能正常動作 | ReceivedQuotationForm | - | - |
| 32.5 | 画面端からの余白確保 | ReceivedQuotationForm | - | - |
| 32.6 | レスポンシブデザイン対応 | ReceivedQuotationForm | - | - |
| 33.1 | 任意分類テキストボックスサイズ統一 | LineItemEditor | - | - |
| 33.2 | 工種テキストボックスサイズ統一 | LineItemEditor | - | - |
| 33.3 | 名称テキストボックスサイズ統一 | LineItemEditor | - | - |
| 33.4 | 規格テキストボックスサイズ統一 | LineItemEditor | - | - |
| 33.5 | 単位テキストボックスサイズ統一 | LineItemEditor | - | - |
| 33.6 | 数量テキストボックスサイズ統一 | LineItemEditor | - | - |
| 33.7 | 単価テキストボックスサイズ統一 | LineItemEditor | - | - |
| 33.8 | 備考テキストボックスサイズ統一 | LineItemEditor | - | - |
| 33.9 | 文字サイズ統一 | LineItemEditor | - | - |
| 33.10 | パディング統一 | LineItemEditor | - | - |
| 33.11 | 編集画面にも同じスタイル適用 | LineItemEditor | - | - |
| 33.12 | Tabキー移動正常動作維持 | LineItemEditor | - | - |
| 33.13 | 明細行追加・削除正常動作維持 | LineItemEditor | - | - |
| 34.1 | 一括取り込み時にNET金額欄の空欄確認 | ReceivedQuotationForm, OcrDataExtractor | - | NET金額自動入力フロー |
| 34.2 | NET金額空欄時に合計金額を自動入力 | ReceivedQuotationForm, OcrDataExtractor | - | NET金額自動入力フロー |
| 34.3 | NET金額に既存値がある場合は変更しない | ReceivedQuotationForm, OcrDataExtractor | - | NET金額自動入力フロー |
| 34.4 | 自動入力NET金額にReq 18丸め規則適用 | ReceivedQuotationForm | - | - |
| 34.5 | 自動入力NET金額にReq 28表示形式適用 | ReceivedQuotationForm | - | - |
| 34.6 | 項目選択転記時もNET金額自動入力 | ReceivedQuotationForm | - | NET金額自動入力フロー |
| 34.7 | 自動入力後も手動編集可能 | ReceivedQuotationForm | - | - |

### Components and Interfaces - 改訂（Requirements 31-34）

| Component | Domain/Layer | Intent | Req Coverage | Key Dependencies | Contracts |
|-----------|--------------|--------|--------------|------------------|-----------|
| FileInlinePreview（拡張） | Frontend/UI | PDFプレビューの拡大縮小機能を追加 | 31.1-31.12 | react-pdf (P0) | State |
| ReceivedQuotationForm（改訂3） | Frontend/UI | ダイアログ横幅拡大、NET金額自動入力 | 32.1-32.6, 34.1-34.7 | LineItemEditor (P0), OcrDataExtractor (P0) | State |
| LineItemEditor（改訂3） | Frontend/UI | テキストボックスサイズを数量表画面と統一 | 33.1-33.13 | - | Style |
| OcrDataExtractor（拡張2） | Frontend/UI | 一括取り込み完了時のNET金額自動入力コールバック対応 | 34.1-34.3 | ReceivedQuotationForm (P0) | State |

#### FileInlinePreview - 改訂（PDFプレビュー拡大縮小機能）

| Field | Detail |
|-------|--------|
| Intent | PDFプレビューに拡大・縮小操作機能を追加し、ズームレベルのコントロールを提供する |
| Requirements | 31.1-31.12 |

**Responsibilities & Constraints**
- PDFプレビューのズームレベル管理（拡大・縮小・自動フィット）
- ズームレベルに応じたPDFページの描画サイズ制御
- ズームレベルの上下限制御
- 拡大時のスクロール可能なプレビューエリアの提供
- ページナビゲーション機能との共存

**Dependencies**
- External: react-pdf（Document、Page） -- PDFレンダリング (P0)

**Contracts**: State [x]

##### State Management

```typescript
/** PDFズーム関連の状態 */
interface PdfZoomState {
  /** 現在のズームスケール（1.0 = 100%） */
  scale: number;
  /** プレビューエリア幅に基づくフィットスケール（初期値計算用） */
  fitScale: number;
  /** フィットスケールの計算完了フラグ */
  fitScaleReady: boolean;
}

/** ズーム定数 */
const ZOOM_STEP = 0.25;       // 1段階あたりの倍率変化量（25%刻み）
const ZOOM_MIN = 0.5;         // 最小倍率（50%）
const ZOOM_MAX = 3.0;         // 最大倍率（300%）
const ZOOM_FIT_DEFAULT = 1.0; // フィットスケール未計算時のデフォルト値
```

**ズーム操作フロー**:

```
[初期表示]
  |
  v
[PDFドキュメントロード完了]
  |
  v
[プレビューエリア幅を取得] --> containerRef.current.clientWidth
  |
  v
[fitScale計算] --> fitScale = containerWidth / pdfPageWidth
  |
  v
[scale = fitScale] --> 初期表示は幅フィット（31.8）
  |
  v
[ユーザー操作]
  |-- [拡大ボタン] --> scale = Math.min(scale + ZOOM_STEP, ZOOM_MAX)（31.5）
  |-- [縮小ボタン] --> scale = Math.max(scale - ZOOM_STEP, ZOOM_MIN)（31.6）
  |
  v
[Pageコンポーネント再描画] --> <Page scale={scale} ... />
```

**Implementation Notes**
- Integration: react-pdfの`<Page>`コンポーネントの`scale`プロパティでズームレベルを制御する。`<Page scale={scale} />`として、状態の`scale`値を直接渡す
- Integration: PDFドキュメントの読み込み完了時（`onLoadSuccess`）にページ幅を取得し、プレビューコンテナの幅と比較してfitScaleを計算する。`<Document onLoadSuccess={({ numPages }) => ...}>`内で`<Page onLoadSuccess={({ width }) => { setFitScale(containerWidth / width); setScale(containerWidth / width); }}`として初期スケールを設定する（31.8）
- Integration: プレビューコンテナに`ref`を設定し、`containerRef.current.clientWidth`でコンテナ幅を取得する。コンテナの`overflow: 'auto'`設定により、拡大時にスクロールが自動的に有効になる（31.11）
- Integration: 拡大縮小操作後もページナビゲーション（前ページ/次ページ）のステートは独立しているため、ページ切り替え時にscaleは維持される（31.12）
- Visual: ズームコントロールバーをページナビゲーションバーの横に配置する。レイアウト: `[← 前ページ] [1/5] [次ページ →] | [−] [100%] [+]`
- Visual: 拡大ボタン: `+`アイコン。縮小ボタン: `−`アイコン。スタイルは既存のpdfNavButtonスタイルを再利用する
- Visual: 倍率表示は`${Math.round(scale * 100)}%`のフォーマット（31.7）
- Visual: scale >= ZOOM_MAXの場合に拡大ボタンを非活性化（31.9）、scale <= ZOOM_MINの場合に縮小ボタンを非活性化（31.10）。非活性スタイルは既存のpdfNavButtonDisabledを再利用する
- Visual: pdfContainerスタイルの`maxHeight: '300px'`を維持し、`overflow: 'auto'`とする。拡大時はコンテナ内でスクロールする（31.11）

##### スタイル変更

```typescript
// FileInlinePreview styles追加
const styles = {
  // ...既存スタイル

  pdfZoomControls: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '8px',
    marginLeft: '12px',
    borderLeft: '1px solid #e5e7eb',
    paddingLeft: '12px',
  } as React.CSSProperties,

  pdfZoomText: {
    fontSize: '13px',
    color: '#6b7280',
    minWidth: '48px',
    textAlign: 'center' as const,
  } as React.CSSProperties,
};
```

#### ReceivedQuotationForm - 改訂3（ダイアログ横幅拡大）

| Field | Detail |
|-------|--------|
| Intent | 受領見積書ダイアログの横幅を拡大して表示領域を広げる |
| Requirements | 32.1-32.6 |

**改訂内容**:

ReceivedQuotationFormは、EstimateRequestDetailPage内でモーダルダイアログとして表示される。ダイアログコンテナのmax-widthを拡大する。

**現在のダイアログコンテナ**: EstimateRequestDetailPageのダイアログ表示ロジック内のインラインスタイルで制御されている。

**変更対象**: EstimateRequestDetailPageの受領見積書ダイアログコンテナのスタイル

##### Style Changes

```typescript
// EstimateRequestDetailPageのダイアログコンテナスタイル

// 変更前（想定される現在値）
const dialogContentStyle = {
  backgroundColor: '#ffffff',
  borderRadius: '8px',
  maxWidth: '800px',       // 現在の横幅
  width: '90%',
  maxHeight: '90vh',
  overflow: 'auto',
};

// 変更後
const dialogContentStyle = {
  backgroundColor: '#ffffff',
  borderRadius: '8px',
  maxWidth: '95vw',        // ビューポート幅の95%に拡大（32.1, 32.2）
  width: '1400px',         // 基本幅を1400pxに設定
  maxHeight: '90vh',
  overflow: 'auto',
  margin: '20px',          // 画面端からの余白確保（32.5）
};
```

**Implementation Notes**
- Integration: ダイアログの`maxWidth`を`95vw`に設定し、`width`を`1400px`に拡大する。これにより1920px幅のディスプレイでは1400px幅で表示され、それ以下の画面幅ではビューポート幅の95%に自動縮小される（32.1, 32.2, 32.5, 32.6）
- Integration: ダイアログ内部のPDFプレビューエリアと明細行入力エリアは横幅100%のため、ダイアログの横幅拡大に自動追従する（32.3）
- Validation: 既存のすべての機能（ファイルアップロード、OCR実行、一括取り込み、明細行編集、保存、キャンセル）は横幅変更に影響されない（32.4）
- Visual: `margin: '20px'`で画面端からの最小余白を確保する（32.5）
- Risks: 小画面（タブレット等）での表示。`maxWidth: '95vw'`により画面幅に応じて自動縮小されるため問題なし（32.6）

#### LineItemEditor - 改訂3（テキストボックスサイズ統一）

| Field | Detail |
|-------|--------|
| Intent | 受領見積書の明細行テキストボックスを数量表画面の対応する列と同じサイズ・文字サイズ・パディングに統一する |
| Requirements | 33.1-33.13 |

**改訂内容**:

LineItemEditorのテキスト入力フィールドのスタイルを、数量表画面のEditableQuantityItemRowコンポーネントのスタイルに合わせる。

**数量表画面のスタイル基準値（EditableQuantityItemRow / gridConstants.ts）**:

```typescript
// gridConstants.ts のカラム幅定義
// 大項目(76px)・中項目(76px)・小項目(76px)・任意分類(76px)・工種(88px)
// 名称(202px)・規格(202px)・計算方法(90px)・数量(80px)・単位(46px)・備考(76px)・操作(80px)

// EditableQuantityItemRow のinputスタイル
const quantityTableInputStyle = {
  width: '100%',
  height: '22px',
  padding: '2px 4px',
  border: '1px solid #d1d5db',
  borderRadius: '0px',
  fontSize: '12px',
  color: '#1f2937',
  backgroundColor: '#ffffff',
  outline: 'none',
  transition: 'border-color 0.2s',
  boxSizing: 'border-box' as const,
};
```

**LineItemEditorの現在のスタイル**:

```typescript
const currentInputStyle = {
  width: '100%',
  padding: '6px 8px',
  borderRadius: '4px',
  border: '1px solid #d1d5db',
  fontSize: '13px',
  outline: 'none',
  transition: 'border-color 0.15s',
  boxSizing: 'border-box' as const,
};
```

**変更後のスタイル**:

```typescript
// LineItemEditor styles.input を数量表画面に統一
const unifiedInputStyle = {
  width: '100%',
  height: '22px',             // 22px（数量表に統一）
  padding: '2px 4px',         // 2px 4px（数量表に統一）（33.10）
  border: '1px solid #d1d5db',
  borderRadius: '0px',        // 0px（数量表に統一）
  fontSize: '12px',           // 12px（数量表に統一）（33.9）
  color: '#1f2937',
  backgroundColor: '#ffffff',
  outline: 'none',
  transition: 'border-color 0.2s',
  boxSizing: 'border-box' as const,
};
```

**テーブル列の最小幅設定（数量表に準拠）**:

```typescript
// LineItemEditor のthスタイル変更
const columnWidths = {
  thNo: { width: '40px' },                 // 変更なし
  thCustomCategory: { minWidth: '76px' },   // 80px → 76px（数量表に準拠）（33.1）
  thWorkType: { minWidth: '88px' },         // 80px → 88px（数量表に準拠）（33.2）
  thName: { minWidth: '202px' },            // 120px → 202px（数量表に準拠）（33.3）
  thSpec: { minWidth: '202px' },            // 80px → 202px（数量表に準拠）（33.4）
  thUnit: { width: '46px' },               // 60px → 46px（数量表に準拠）（33.5）
  thQuantity: { width: '80px' },            // 変更なし（数量表と同一）（33.6）
  thUnitPrice: { width: '100px' },          // 変更なし（33.7）
  thRemarks: { minWidth: '76px' },          // 変更なし（数量表に準拠）（33.8）
  thAction: { width: '50px' },              // 変更なし
};
```

**Implementation Notes**
- Integration: LineItemEditorのstyles.inputオブジェクトのプロパティ（height、padding、borderRadius、fontSize、color）を数量表画面のEditableQuantityItemRowのinputスタイルに合わせて更新する（33.1-33.8, 33.9, 33.10）
- Integration: thスタイルの列幅（minWidth/width）を数量表画面のgridConstants.tsの値に準拠して調整する。ただし、数量表はCSS Grid、LineItemEditorはHTMLテーブルのため、列幅は`minWidth`/`width`で制御する
- Integration: styles.thのfontSizeとpaddingも数量表に合わせて調整する。fontSize: '12px' → '11px'（数量表のfieldLabelと統一）、padding: '8px 6px' → '4px 4px'（数量表の行間に統一）
- Integration: styles.tdのpaddingも調整する。'4px 4px' → '2px 2px'（数量表のgap: '2px'に準拠）
- Integration: 登録画面と編集画面の両方で同一のLineItemEditorコンポーネントを使用しているため、スタイル変更は自動的に両画面に適用される（33.11）
- Validation: Tabキーによるフィールド間移動のロジック（FIELD_ORDER配列とhandleKeyDown関数）はスタイル変更の影響を受けない（33.12）
- Validation: 明細行の追加・削除ロジック（handleAddItem、handleDeleteItem関数）はスタイル変更の影響を受けない（33.13）
- Risks: 列幅の変更（特にthNameとthSpecの大幅拡大）により、ダイアログ内でテーブルが横方向にスクロール可能になる場合がある。LineItemEditorのcontainerスタイル（overflow: 'auto'）で対応済み。ダイアログ横幅拡大（Requirement 32）により表示領域が広がるため、横スクロールの発生は最小限に抑えられる

#### ReceivedQuotationForm - 改訂3b（NET金額自動入力）

| Field | Detail |
|-------|--------|
| Intent | 一括取り込みボタン押下時にNET金額欄が空欄の場合、明細行の合計金額をNET金額欄に自動入力する |
| Requirements | 34.1-34.7 |

**改訂内容**:

ReceivedQuotationFormの一括取り込み完了時のコールバック処理に、NET金額自動入力ロジックを追加する。

##### System Flow

```mermaid
sequenceDiagram
    participant User as ユーザー
    participant OCR as OcrDataExtractor
    participant Form as ReceivedQuotationForm
    participant Editor as LineItemEditor

    User->>OCR: 一括取り込みボタンクリック
    OCR->>Form: onImportLineItems(lineItems)
    Form->>Editor: setLineItems(lineItems)
    Form->>Form: 合計金額を計算 calculateTotalAmount(lineItems)
    Form->>Form: NET金額欄が空欄か確認
    alt NET金額欄が空欄
        Form->>Form: NET金額 = formatUnitPrice(String(合計金額))
    else NET金額欄に値あり
        Form->>Form: NET金額を変更しない
    end
```

**State Management（改訂）**:

```typescript
/**
 * 一括取り込み完了時のNET金額自動入力ロジック（34.1-34.5）
 *
 * ReceivedQuotationFormのonImportLineItems コールバック内に追加
 */
function handleImportLineItems(importedItems: LineItemFormData[]): void {
  // 既存処理: 明細行データをセット
  setLineItems(importedItems);

  // NET金額自動入力ロジック（34.1）
  if (netAmount.trim() === '') {
    // NET金額欄が空欄の場合（34.2）
    const totalAmount = calculateTotalAmount(importedItems);
    if (totalAmount > 0) {
      // 合計金額をNET金額に設定（34.4: 整数表示、小数第1位で四捨五入）
      const formattedNetAmount = formatUnitPrice(String(totalAmount));
      setNetAmount(formattedNetAmount);
    }
  }
  // NET金額欄に既存値がある場合は変更しない（34.3）
}
```

**項目選択転記時のNET金額自動入力（34.6）**:

```typescript
/**
 * 項目選択からの一括転記完了時のNET金額自動入力ロジック（34.6）
 *
 * ReceivedQuotationFormのhandleTranscriptionImport コールバック内に追加
 */
function handleTranscriptionImport(transcribedItems: LineItemFormData[]): void {
  // 既存処理: 転記データを明細行にセット
  setLineItems(transcribedItems);

  // NET金額自動入力ロジック（34.6）
  if (netAmount.trim() === '') {
    const totalAmount = calculateTotalAmount(transcribedItems);
    if (totalAmount > 0) {
      const formattedNetAmount = formatUnitPrice(String(totalAmount));
      setNetAmount(formattedNetAmount);
    }
  }
}
```

**Implementation Notes**
- Integration: OcrDataExtractorの`onImportLineItems`コールバックが呼び出された後に、ReceivedQuotationForm内でNET金額自動入力ロジックを実行する。OcrDataExtractor自体の変更は不要（ReceivedQuotationFormがコールバック内で処理する）
- Integration: `calculateTotalAmount()`は既存のLineItemEditorからエクスポート済みの関数を使用する
- Integration: `formatUnitPrice()`は既存のnumber-formatからインポート済みの関数を使用する。これにより整数表示（小数第1位で四捨五入）が自動適用される（34.4, 34.5）
- Integration: 項目選択からの一括転記（Requirement 15）時も同じロジックを適用する（34.6）。ただし、転記時は単価が空欄（Requirement 15.10）のため金額がnullとなり、合計金額は0になる可能性が高い。合計金額が0の場合はNET金額を自動入力しない（意味のある値がないため）
- Integration: NET金額の自動入力後もフィールドはユーザーが手動で編集可能な状態を維持する（34.7）。自動入力はsetNetAmount()による状態更新のみであり、フィールドのdisabled属性は変更しない
- Risks: なし。既存のフォーマット関数を再利用するため、丸め規則の一貫性は保証される

### Testing Strategy（追記4）

#### Unit Tests（追記4）

- **FileInlinePreview（PDFズーム）**: 拡大ボタンクリックでscaleが増加すること、縮小ボタンクリックでscaleが減少すること、scale >= ZOOM_MAXで拡大ボタンが非活性であること（31.9）、scale <= ZOOM_MINで縮小ボタンが非活性であること（31.10）、倍率テキストが正しく表示されること（31.7）、PDFロード完了時にfitScaleが設定されること（31.8）、ページ切り替え後もscaleが維持されること（31.12）
- **ReceivedQuotationForm（ダイアログ横幅）**: ダイアログコンテナのmaxWidthが95vwであること（32.1, 32.2）、widthが1400pxであること
- **LineItemEditor（テキストボックスサイズ統一）**: inputスタイルのfontSizeが12pxであること（33.9）、paddingが'2px 4px'であること（33.10）、heightが22pxであること、borderRadiusが0pxであること、列ヘッダーのminWidthが数量表に準拠していること（33.1-33.8）、Tabキー移動が正常動作すること（33.12）、明細行追加・削除が正常動作すること（33.13）
- **ReceivedQuotationForm（NET金額自動入力）**: 一括取り込み時にNET金額欄が空の場合に合計金額が自動入力されること（34.1, 34.2）、NET金額欄に既存値がある場合は変更されないこと（34.3）、自動入力値が整数フォーマットであること（34.4, 34.5）、項目選択転記時にもNET金額自動入力が動作すること（34.6）、自動入力後にNET金額フィールドが編集可能であること（34.7）、合計金額が0の場合はNET金額を自動入力しないこと

#### E2E Tests（追記4）

- **PDFプレビュー拡大縮小**: PDFアップロード→プレビュー表示→拡大ボタンクリック→倍率増加確認→縮小ボタンクリック→倍率減少確認→ページ切り替え→倍率維持確認
- **ダイアログ横幅拡大**: 受領見積書登録ダイアログの表示幅がデフォルトより広いことの確認、PDFプレビューと明細行テーブルの両方が適切に表示されることの確認
- **テキストボックスサイズ統一**: 受領見積書登録画面の明細行テキストボックスのフォントサイズ・パディングが数量表画面と同じであることの視覚的確認
- **NET金額自動入力（OCR一括取り込み）**: PDFアップロード→OCR実行→一括取り込み→NET金額欄に合計金額が自動入力されることの確認→NET金額欄を手動編集できることの確認
- **NET金額自動入力（既存値保持）**: NET金額欄に手動で値を入力→OCR一括取り込み→NET金額欄の値が変更されないことの確認
- **NET金額自動入力（項目選択転記）**: 項目選択→「項目選択から転記」ボタン→転記完了後のNET金額自動入力確認（単価が空のため合計が0→自動入力されないことの確認）

---

## 現場調査報告書出力機能 - 設計追記（Requirement 35）

### Overview（追記5）

**Purpose**: 見積依頼詳細画面のアクションセクションに「現場調査報告書出力」ボタンを追加し、該当プロジェクトに紐づく現場調査を選択して調査報告書PDFを出力する機能を提供する。協力業者に見積依頼を行う際に、現場情報を調査報告書として共有するワークフローを実現する。

**Impact**: フロントエンドのEstimateRequestDetailPageに現場調査報告書出力ボタンと現場調査選択UIを追加する。既存の現場調査報告書出力機能（`PdfExportService`、`PdfReportService`、`AnnotationRendererService`）と現場調査API（`getSiteSurveys`、`getSiteSurvey`）を再利用するため、バックエンドの変更は不要。新規コンポーネントやサービスの追加は不要。

### Goals（追記5）

- 見積依頼詳細画面から現場調査報告書を直接出力できるようにする
- 既存の現場調査報告書出力機能を再利用し、一貫性のあるPDF出力を提供する
- 現場調査が存在しない場合の適切なハンドリングを提供する

### Non-Goals（追記5）

- 見積依頼画面での報告書出力対象項目の設定変更（現場調査画面で設定済みの前提）
- 複数の現場調査報告書の一括出力
- 現場調査報告書のカスタマイズオプション

### Architecture（追記5）

変更範囲はフロントエンドのEstimateRequestDetailPageに限定される。新規コンポーネントの追加は不要。既存の現場調査API（`getSiteSurveys`、`getSiteSurvey`）と現場調査報告書出力サービス（`PdfExportService`、`AnnotationRendererService`）を組み合わせて使用する。

**再利用する既存モジュール**:
- `frontend/src/api/site-surveys.ts` - `getSiteSurveys()`: プロジェクト紐付き現場調査一覧取得
- `frontend/src/api/site-surveys.ts` - `getSiteSurvey()`: 現場調査詳細取得（画像一覧含む）
- `frontend/src/services/export/AnnotationRendererService.ts` - `renderImagesForReport()`: 注釈付き画像レンダリング
- `frontend/src/services/export/PdfExportService.ts` - `exportAndDownloadPdf()`: PDF生成・ダウンロード
- `frontend/src/types/site-survey.types.ts` - `SiteSurveyInfo`、`SiteSurveyDetail`型

### System Flows（追記5）

```mermaid
sequenceDiagram
    participant User as ユーザー
    participant Page as EstimateRequestDetailPage
    participant API as Site Survey API
    participant Renderer as AnnotationRendererService
    participant Exporter as PdfExportService

    User->>Page: 「現場調査報告書出力」ボタンクリック
    Page->>API: getSiteSurveys(projectId)
    API-->>Page: 現場調査一覧

    alt 現場調査が0件
        Page->>Page: 「現場調査が登録されていません」メッセージ表示
    else 現場調査が1件以上
        Page->>Page: 現場調査選択ドロップダウン表示
        User->>Page: 現場調査を選択
        User->>Page: 「出力」ボタンクリック
        Page->>API: getSiteSurvey(selectedSurveyId)
        API-->>Page: 現場調査詳細（画像一覧含む）
        Page->>Page: 報告書出力対象画像をフィルタ（includeInReport）
        Page->>Renderer: renderImagesForReport(exportTargetImages)
        Renderer-->>Page: 注釈付き画像配列
        Page->>Exporter: exportAndDownloadPdf(surveyDetail, annotatedImages)
        Exporter-->>Page: PDFダウンロード完了
    end
```

### Requirements Traceability（追記5）

| Requirement | Summary | Components | Interfaces | Flows |
|-------------|---------|------------|------------|-------|
| 35.1 | アクションセクションに「現場調査報告書出力」ボタン表示 | EstimateRequestDetailPage | - | - |
| 35.2 | ボタン押下で現場調査選択UI表示 | EstimateRequestDetailPage | getSiteSurveys API | 現場調査報告書出力フロー |
| 35.3 | 現場調査選択UIに調査名と調査日を表示 | EstimateRequestDetailPage | SiteSurveyInfo | - |
| 35.4 | 1件の現場調査を選択可能 | EstimateRequestDetailPage | - | - |
| 35.5 | 選択後に既存の報告書出力機能を呼び出してPDF生成 | EstimateRequestDetailPage | getSiteSurvey API, renderImagesForReport, exportAndDownloadPdf | 現場調査報告書出力フロー |
| 35.6 | 出力対象項目の設定は現場調査画面の設定をそのまま使用 | EstimateRequestDetailPage | includeInReportフラグ | - |
| 35.7 | 生成されたPDFファイルをダウンロード | EstimateRequestDetailPage | exportAndDownloadPdf | 現場調査報告書出力フロー |
| 35.8 | 生成中のインジケーター表示 | EstimateRequestDetailPage | PdfExportProgress | - |
| 35.9 | 現場調査0件時に「現場調査が登録されていません」メッセージ表示 | EstimateRequestDetailPage | - | - |
| 35.10 | 未選択時のバリデーションエラー表示 | EstimateRequestDetailPage | - | - |
| 35.11 | PDF生成失敗時のエラーメッセージ表示 | EstimateRequestDetailPage | - | - |

### Components and Interfaces - 改訂（Requirement 35）

| Component | Domain/Layer | Intent | Req Coverage | Key Dependencies | Contracts |
|-----------|--------------|--------|--------------|------------------|-----------|
| EstimateRequestDetailPage（改訂4） | Frontend/Page | アクションセクションに現場調査報告書出力機能を追加 | 35.1-35.11 | getSiteSurveys (P0), getSiteSurvey (P0), renderImagesForReport (P0), exportAndDownloadPdf (P0) | State |

#### EstimateRequestDetailPage - 改訂4（現場調査報告書出力機能）

| Field | Detail |
|-------|--------|
| Intent | 見積依頼詳細画面のアクションセクションに現場調査報告書出力ボタンと選択UIを追加し、選択した現場調査の報告書PDFをダウンロードする |
| Requirements | 35.1, 35.2, 35.3, 35.4, 35.5, 35.6, 35.7, 35.8, 35.9, 35.10, 35.11 |

**Responsibilities & Constraints**
- アクションセクションへの「現場調査報告書出力」ボタンの追加
- ボタン押下時の現場調査一覧取得とドロップダウン表示
- 選択した現場調査の詳細取得、注釈付き画像レンダリング、PDF生成・ダウンロード
- 現場調査0件時の適切なメッセージ表示
- PDF生成中のローディングインジケーター表示
- エラーハンドリング（API失敗、PDF生成失敗）

**Dependencies**
- External: `getSiteSurveys` (site-surveys API) -- プロジェクト紐付き現場調査一覧取得 (P0)
- External: `getSiteSurvey` (site-surveys API) -- 現場調査詳細取得（画像一覧含む） (P0)
- External: `renderImagesForReport` (AnnotationRendererService) -- 注釈付き画像レンダリング (P0)
- External: `exportAndDownloadPdf` (PdfExportService) -- PDF生成・ダウンロード (P0)

**Contracts**: State [x]

##### State Management

```typescript
/** 現場調査報告書出力関連の状態 */
interface SurveyReportState {
  /** 現場調査選択ドロップダウンの表示状態 */
  showSurveySelector: boolean;
  /** プロジェクトに紐づく現場調査一覧 */
  siteSurveys: SiteSurveyInfo[];
  /** 現場調査一覧の取得中フラグ */
  isLoadingSurveys: boolean;
  /** 選択された現場調査ID */
  selectedSurveyId: string;
  /** PDF生成中フラグ */
  isGeneratingReport: boolean;
  /** PDF生成進捗 */
  reportProgress: PdfExportProgress | null;
  /** 報告書出力関連のエラーメッセージ */
  reportError: string | null;
}
```

**UIレイアウト（アクションセクション変更部分）**:

```
┌──────────────────────────────────────────────────────────┐
│ アクション                                                │
│                                                          │
│ [見積依頼文を表示] [Excel出力] [クリップボードにコピー]      │
│ [現場調査報告書出力]                                        │
│                                                          │
│ ※「現場調査報告書出力」クリック後:                           │
│ ┌─────────────────────────────────────────────────┐      │
│ │ 現場調査を選択:                                    │      │
│ │ [▼ 現場調査名 (2026-03-01)                     ]  │      │
│ │                              [出力] [キャンセル]   │      │
│ └─────────────────────────────────────────────────┘      │
│                                                          │
│ ※生成中:                                                 │
│ [生成中... (50%)]                                         │
│                                                          │
│ ※0件時:                                                  │
│ 「現場調査が登録されていません」                              │
└──────────────────────────────────────────────────────────┘
```

**現場調査報告書出力フロー**:

```typescript
/**
 * 現場調査報告書出力ボタンのクリックハンドラ（35.1, 35.2）
 *
 * ボタンクリック時にプロジェクトの現場調査一覧を取得し、
 * 選択ドロップダウンを表示する。
 */
async function handleSurveyReportClick(): Promise<void> {
  setIsLoadingSurveys(true);
  setReportError(null);

  try {
    // プロジェクトに紐づく現場調査一覧を取得（全件取得）
    const result = await getSiteSurveys(request.projectId, {
      limit: 100,
      sort: 'surveyDate',
      order: 'desc',
    });

    setSiteSurveys(result.data);

    if (result.data.length === 0) {
      // 現場調査0件の場合（35.9）
      setReportError('現場調査が登録されていません');
    } else {
      setShowSurveySelector(true);
      // 先頭の現場調査をデフォルト選択
      setSelectedSurveyId(result.data[0].id);
    }
  } catch {
    setReportError('現場調査一覧の取得に失敗しました');
  } finally {
    setIsLoadingSurveys(false);
  }
}

/**
 * 報告書出力実行ハンドラ（35.5, 35.6, 35.7, 35.8）
 *
 * 選択された現場調査の詳細を取得し、既存の報告書出力機能を使用して
 * PDF報告書を生成・ダウンロードする。
 */
async function handleGenerateReport(): Promise<void> {
  // 未選択バリデーション（35.10）
  if (!selectedSurveyId) {
    setReportError('現場調査を選択してください');
    return;
  }

  setIsGeneratingReport(true);
  setReportError(null);
  setReportProgress(null);

  try {
    // 現場調査詳細を取得（画像一覧含む）
    const surveyDetail = await getSiteSurvey(selectedSurveyId);

    // 報告書出力対象の画像をフィルタ（35.6: 現場調査画面の設定をそのまま使用）
    const exportTargetImages = surveyDetail.images.filter(
      (img) => img.includeInReport
    );

    if (exportTargetImages.length === 0) {
      setReportError(
        '報告書出力対象の写真がありません。現場調査画面で出力対象を選択してください。'
      );
      setIsGeneratingReport(false);
      return;
    }

    // 注釈付き画像をレンダリング
    const renderedImages = await renderImagesForReport(exportTargetImages);

    // AnnotatedImageWithComment形式に変換
    const annotatedImages: AnnotatedImageWithComment[] = renderedImages.map(
      (img) => ({
        imageInfo: img.imageInfo,
        dataUrl: img.dataUrl,
        comment: img.imageInfo.comment ?? null,
      })
    );

    // PDF生成・ダウンロード（35.7, 35.8）
    await exportAndDownloadPdf(surveyDetail, annotatedImages, {
      onProgress: (progress) => {
        setReportProgress(progress);
      },
    });

    // 成功時にセレクターを閉じる
    setShowSurveySelector(false);
  } catch {
    setReportError('現場調査報告書の生成に失敗しました');
  } finally {
    setIsGeneratingReport(false);
    setReportProgress(null);
  }
}
```

**Implementation Notes**
- Integration: アクションセクションの既存ボタン（見積依頼文表示、Excel出力、クリップボードコピー）の下に「現場調査報告書出力」ボタンを追加する（35.1）
- Integration: `getSiteSurveys(request.projectId, { limit: 100, sort: 'surveyDate', order: 'desc' })`でプロジェクトの現場調査一覧を取得する。`request.projectId`は既存のEstimateRequestDetailPageで保持しているプロジェクトIDを使用する（35.2）
- Integration: 現場調査選択ドロップダウンは`<select>`タグで実装する。各optionに現場調査名と調査日を「{name} ({surveyDate})」形式で表示する（35.3, 35.4）。シンプルなUIのためTradingPartnerSelect等の高度なコンポーネントは不要
- Integration: 既存の`SiteSurveyDetailInfo.tsx`の`handleExportPdf`処理パターン（`renderImagesForReport` → `exportAndDownloadPdf`）をそのまま踏襲する。出力対象画像のフィルタリング（`img.includeInReport`）も同一ロジックを使用する（35.5, 35.6）
- Integration: `PdfExportService`の`exportAndDownloadPdf`が生成するファイル名のデフォルト値（`現場調査報告書_YYYYMMDD.pdf`）をそのまま使用する（35.7）
- Integration: PDF生成中は`isGeneratingReport`フラグでボタンを非活性化し、`reportProgress`で進捗を表示する（35.8）。進捗表示はSiteSurveyDetailInfoで使用済みのパターン（`PdfExportProgress`型）を踏襲する
- Integration: 現場調査選択ドロップダウンの表示・非表示は`showSurveySelector`フラグで制御する。「キャンセル」ボタンで`showSurveySelector = false`に設定しドロップダウンを閉じる
- Integration: `reportError`は5秒後に自動的にnullにクリアする（SiteSurveyDetailInfoの既存パターンに準拠）
- Visual: 「現場調査報告書出力」ボタンのスタイルは既存のactionButtonスタイルを再利用する。現場調査選択ドロップダウンはボタンの下にインラインで表示し、モーダルダイアログは使用しない
- Visual: 生成中のインジケーターは「生成中... ({percent}%)」のテキスト表示とする。SiteSurveyDetailInfoの既存パターンに準拠
- Visual: エラーメッセージは赤色テキストでアクションセクション内に表示する
- Risks: プロジェクトに100件以上の現場調査がある場合、limit: 100では全件取得できない可能性があるが、実運用上は十分な上限値である。必要に応じて将来的にページネーション対応を追加可能

### Testing Strategy（追記5）

#### Unit Tests（追記5）

- **EstimateRequestDetailPage（現場調査報告書出力ボタン）**: アクションセクションに「現場調査報告書出力」ボタンが表示されることの確認（35.1）
- **EstimateRequestDetailPage（現場調査一覧取得）**: ボタンクリック時にgetSiteSurveysが呼び出されることの確認（35.2）。取得中のローディング状態の確認
- **EstimateRequestDetailPage（選択UI表示）**: 現場調査一覧取得後にドロップダウンが表示されることの確認。各optionに調査名と調査日が表示されることの確認（35.3, 35.4）
- **EstimateRequestDetailPage（0件ハンドリング）**: 現場調査0件時に「現場調査が登録されていません」メッセージが表示されることの確認。ドロップダウンが表示されないことの確認（35.9）
- **EstimateRequestDetailPage（未選択バリデーション）**: 現場調査未選択で出力ボタンクリック時にバリデーションエラーが表示されることの確認（35.10）
- **EstimateRequestDetailPage（PDF生成）**: 現場調査選択後の出力ボタンクリック時にgetSiteSurvey、renderImagesForReport、exportAndDownloadPdfが順次呼び出されることの確認（35.5）
- **EstimateRequestDetailPage（生成中インジケーター）**: PDF生成中にボタンが非活性化され、進捗表示が更新されることの確認（35.8）
- **EstimateRequestDetailPage（エラーハンドリング）**: PDF生成失敗時にエラーメッセージが表示されることの確認（35.11）。報告書出力対象写真が0件時のエラーメッセージ確認

#### E2E Tests（追記5）

- **現場調査報告書出力（正常系）**: 見積依頼詳細画面→「現場調査報告書出力」ボタンクリック→現場調査選択ドロップダウン表示→現場調査を選択→「出力」ボタンクリック→PDF生成中インジケーター表示→PDFダウンロード完了
- **現場調査報告書出力（0件）**: 現場調査が存在しないプロジェクトの見積依頼詳細画面→「現場調査報告書出力」ボタンクリック→「現場調査が登録されていません」メッセージ表示確認
- **現場調査報告書出力（キャンセル）**: 「現場調査報告書出力」ボタンクリック→選択ドロップダウン表示→「キャンセル」ボタンクリック→ドロップダウンが閉じることの確認

## 受領見積書ダイアログ改善2 - 設計追記（Requirements 36-38）

### Overview（追記6）

**Purpose**: 受領見積書登録/編集ダイアログのユーザビリティとデータ保全性を強化する。インラインプレビューエリアの縦幅をユーザーがハンドルドラッグでリサイズできるようにし、リサイズ後の高さを localStorage に永続化する（Requirement 36）。明細行の並び順（sortOrder）を保持し、各行のアクションメニューに「上に移動」「下に移動」「削除」を統合してユーザーが任意の順序に並び替えられるようにする（Requirement 37）。受領見積書編集中のセッション切れに対し、`user-authentication/REQ-30` で実装済みの `SessionExpiredModal` を経由したインプレース再認証フローと、再認証成功後の保存処理自動リトライを組み合わせ、編集状態を完全保持する。さらに未保存変更状態でのダイアログクローズ・ページ離脱時に確認ダイアログを表示する（Requirement 38）。

**Impact**: フロントエンドの `FileInlinePreview`、`LineItemEditor`、`ReceivedQuotationForm` の改訂と、明細行アクションメニューのサブコンポーネント新規追加に限定される。バックエンド・データモデル・APIスキーマの変更は不要（`LineItemInput.sortOrder` と `LineItemInfo.sortOrder` は既存）。新規外部ライブラリ追加は不要（リサイズハンドルは Pointer Events で実装、再認証モーダルは既存コンポーネントを再利用）。

### Goals（追記6）

- インラインプレビューの縦幅をユーザー操作で調整でき、明細行の入力スペースとバランスをとれる UI を提供する
- リサイズ後の縦幅を同一ブラウザ環境で永続化し、ダイアログを反復する作業フローを快適にする
- 受領見積書の明細行の順序を意図したとおりに保持し、上下移動による並び替えを可能にする
- アクションメニュー集約により明細行の表示密度を保ちながら操作可能性を担保する（quantity-table の SortOrderButtons 集約と整合）
- セッション切れ時の編集破棄ケースを完全解消する（再認証モーダル → 編集状態完全保持 → 保存自動リトライのワンストップフロー）
- 未保存変更状態でのダイアログクローズ／ページ離脱時の誤操作防止を提供する

### Non-Goals（追記6）

- ドラッグ＆ドロップによる明細行並び替え（要件 37 ではアクションメニュー内の上下ボタン操作のみ）
- リサイズ後の縦幅をサーバーに永続化してマルチデバイス共有する機能
- 編集中フォーム全体をローカルドラフトとして自動保存する機能（受領見積書フォームの全状態を localStorage に逐次保存する仕組みは作らない）
- セッション切れ以外の認証関連エラー（権限不足、アカウントロック等）の特別扱い
- 既存 `SessionExpiredModal` の挙動変更（モーダル本体の仕様は user-authentication 側に従う）
- リサイズ操作のキーボードショートカット（マウス/タッチドラッグのみ）

### Architecture（追記6）

変更範囲はフロントエンドの既存コンポーネント拡張に限定される。新規追加は明細行アクションメニュー用の小さなサブコンポーネント `LineItemActionMenu`（`LineItemEditor.tsx` 内）と、リサイズ高さ管理のカスタムフック `useResizableHeight`（`FileInlinePreview.tsx` 内）のみ。

**再利用する既存モジュール**:
- `frontend/src/components/SessionExpiredModal.tsx` -- 既存の再認証モーダル（user-authentication/REQ-30 で実装済み、`ProtectedLayout` でグローバルマウント）
- `frontend/src/contexts/AuthContext.tsx` -- `sessionExpiredDuringOperation` フラグ、`sessionExpired` フラグ、`handleReauthSuccess`、`navigateToLogin`
- `frontend/src/api/client.ts` -- 401 検知時の自動トークンリフレッシュおよび `sessionExpiredCallback` 通知（既存）
- `frontend/src/api/received-quotations.ts` -- 既存 `LineItemInput.sortOrder` / `LineItemInfo.sortOrder` フィールド
- `frontend/src/components/quantity-table/SortOrderButtons.tsx` -- 上下移動ボタン UI 先例（コンセプトを参照、受領見積書側はメニュー内に再構成）

**新規追加（フロントエンドのみ）**:
- `LineItemActionMenu` -- `LineItemEditor.tsx` 内のサブコンポーネント。明細行ごとのアクションメニュー（上に移動・下に移動・削除）
- `useResizableHeight` -- `FileInlinePreview.tsx` 内のカスタムフック。Pointer Events によるドラッグ追従、最小・最大値クランプ、localStorage 永続化を担う
- localStorage キー: `architrack:received-quotation:preview-height`

### System Flows（追記6）

#### セッション切れ時の保存自動リトライフロー（Requirements 38.1-38.7, 38.9, 38.11）

```mermaid
sequenceDiagram
    participant User as ユーザー
    participant Form as ReceivedQuotationForm
    participant ApiClient as ApiClient
    participant TokenMgr as TokenRefreshManager
    participant AuthCtx as AuthContext
    participant Modal as SessionExpiredModal
    participant Server as Server

    User->>Form: 「保存」ボタンクリック
    Form->>Form: pendingSaveOperationRef = saveFn を保持
    Form->>ApiClient: createReceivedQuotation()/updateReceivedQuotation()
    ApiClient->>Server: POST/PUT
    Server-->>ApiClient: 401 Unauthorized
    ApiClient->>TokenMgr: refreshToken()
    TokenMgr->>Server: refresh
    Server-->>TokenMgr: 401（refresh失敗）
    TokenMgr-->>ApiClient: refresh失敗
    ApiClient->>AuthCtx: sessionExpiredCallback()
    AuthCtx->>AuthCtx: setSessionExpiredDuringOperation(true)
    AuthCtx->>Modal: isOpen = true
    Note over Form: ダイアログと編集状態は React state で維持
    Modal->>User: 認証情報入力フォーム表示

    alt ユーザーが認証成功
        User->>Modal: パスワード入力＋送信
        Modal->>ApiClient: login()
        ApiClient->>Server: POST /auth/login
        Server-->>ApiClient: 200 + 新トークン
        Modal->>AuthCtx: onReauthSuccess()
        AuthCtx->>AuthCtx: setSessionExpiredDuringOperation(false)
        Form->>Form: useEffect が false 遷移を検知
        Form->>Form: pendingSaveOperationRef を再実行
        Form->>ApiClient: 保存リトライ
        ApiClient->>Server: POST/PUT（新トークン付き）
        Server-->>ApiClient: 200 OK
        Form->>User: 完了フィードバック・ダイアログクローズ
    else ユーザーが「ログイン画面へ移動」を選択
        Modal->>AuthCtx: onNavigateToLogin()
        AuthCtx->>AuthCtx: setSessionExpiredDuringOperation(false), setSessionExpired(true)
        Form->>Form: useEffect が sessionExpired=true を検知してリトライをスキップ
        Note over Form: アプリ全体がログイン画面へ遷移、編集状態はユーザー選択により破棄
    end
```

#### 明細行並び替えフロー（Requirements 37.7-37.13）

```mermaid
sequenceDiagram
    participant User as ユーザー
    participant Row as LineItemRow
    participant Menu as LineItemActionMenu
    participant Editor as LineItemEditor
    participant Form as ReceivedQuotationForm
    participant Server as Server

    User->>Row: アクションメニュー（︙）クリック
    Row->>Menu: メニュー展開
    User->>Menu: 「上に移動」クリック
    Menu->>Editor: onMoveUp(rowIndex)
    Editor->>Editor: lineItems 配列内で index と index-1 をスワップ
    Editor->>Editor: reassignSortOrder(items)（連続値再採番）
    Editor->>Form: onLineItemsChange(newItems)
    Note over Form: クライアント状態のみ更新、サーバーリクエストなし

    User->>Form: 「保存」ボタンクリック
    Form->>Server: createReceivedQuotation/updateReceivedQuotation（lineItems に sortOrder 含む）
    Server-->>Form: 200 OK
    Form->>Form: 取得 API レスポンスを sortOrder 昇順で再ソートして再表示
```

### Requirements Traceability（追記6）

| Requirement | Summary | Components | Interfaces | Flows |
|-------------|---------|------------|------------|-------|
| 36.1 | 登録画面プレビューエリアにリサイズハンドル表示 | FileInlinePreview | useResizableHeight | - |
| 36.2 | 編集画面プレビューエリアにリサイズハンドル表示 | FileInlinePreview | useResizableHeight | - |
| 36.3 | PDF/画像/Excelプレビューに統一適用 | FileInlinePreview | useResizableHeight | - |
| 36.4 | ハンドルドラッグで縦幅追従 | FileInlinePreview | useResizableHeight (PointerEvents) | - |
| 36.5 | 縦幅最小値の定義 | FileInlinePreview | RESIZE_MIN_HEIGHT | - |
| 36.6 | 縦幅最大値の動的算出 | FileInlinePreview | RESIZE_MAX_HEIGHT | - |
| 36.7 | 最小値到達時の縮小抑止 | FileInlinePreview | useResizableHeight clamp | - |
| 36.8 | 最大値到達時の拡大抑止 | FileInlinePreview | useResizableHeight clamp | - |
| 36.9 | リサイズ完了時に永続化領域へ保存 | FileInlinePreview | useResizableHeight persist | - |
| 36.10 | ダイアログ再表示時に保存値を初期値復元 | FileInlinePreview | useResizableHeight restore | - |
| 36.11 | 保存値なし時のデフォルト値使用 | FileInlinePreview | RESIZE_DEFAULT_HEIGHT | - |
| 36.12 | リサイズ後もページナビ・拡大縮小（Req 17/31）正常動作 | FileInlinePreview | - | - |
| 36.13 | ダイアログ高さ上限の維持 | FileInlinePreview, ReceivedQuotationForm | RESIZE_MAX_HEIGHT 算出 | - |
| 36.14 | リサイズハンドルの視覚的明示 | FileInlinePreview | resizeHandle styles | - |
| 37.1 | 明細行に並び順情報を保持 | LineItemEditor | LineItemFormData.sortOrder | 並び替えフロー |
| 37.2 | 登録画面で sortOrder 昇順表示 | LineItemEditor | sortBySortOrder | 並び替えフロー |
| 37.3 | 編集画面で sortOrder 昇順表示 | LineItemEditor, ReceivedQuotationForm | sortBySortOrder | 並び替えフロー |
| 37.4 | 行ごとのアクションメニュー表示 | LineItemEditor, LineItemActionMenu | - | - |
| 37.5 | アクションメニュー内に上下/削除統合 | LineItemActionMenu | - | - |
| 37.6 | 行内既存削除ボタンをメニュー内に統合（Req 11 AC 17 改訂） | LineItemEditor | - | - |
| 37.7 | 上に移動操作 | LineItemEditor, LineItemActionMenu | onMoveUp | 並び替えフロー |
| 37.8 | 下に移動操作 | LineItemEditor, LineItemActionMenu | onMoveDown | 並び替えフロー |
| 37.9 | 先頭行の上ボタン非活性 | LineItemActionMenu | isUpDisabled | - |
| 37.10 | 末尾行の下ボタン非活性 | LineItemActionMenu | isDownDisabled | - |
| 37.11 | 1行のみ時の上下ボタン非活性 | LineItemActionMenu | isUpDisabled, isDownDisabled | - |
| 37.12 | 並び替えはクライアントサイドで管理 | LineItemEditor | onLineItemsChange | 並び替えフロー |
| 37.13 | 保存ボタン押下時に並び順を含めて一括コミット | ReceivedQuotationForm | createReceivedQuotation, updateReceivedQuotation | 並び替えフロー, 保存リトライフロー |
| 37.14 | 一括取り込み/一括転記時に sortOrder 順次割当 | ReceivedQuotationForm, OcrDataExtractor | applyExtractedLineItems, applySelectedItems | - |
| 37.15 | 行追加時に末尾連続 sortOrder 割当 | LineItemEditor | createEmptyLineItem 改訂 | - |
| 37.16 | 行削除後の sortOrder 連続性維持 | LineItemEditor | reassignSortOrder | - |
| 37.17 | 並び替え後も Tab 順序が表示順に追従 | LineItemEditor | useTabNavigation | - |
| 38.1 | 保存処理での 401 検知時にダイアログ保持 | ReceivedQuotationForm | usePendingSaveAfterReauth | 保存リトライフロー |
| 38.2 | セッション切れ検知時に再認証モーダル表示 | SessionExpiredModal（既存） | sessionExpiredDuringOperation | 保存リトライフロー |
| 38.3 | モーダルにユーザー認証情報入力欄 | SessionExpiredModal（既存） | - | - |
| 38.4 | モーダル表示中はダイアログ操作非活性 | ReceivedQuotationForm | isReauthInProgress | - |
| 38.5 | モーダル表示中は編集状態完全保持 | ReceivedQuotationForm | React state 維持 | 保存リトライフロー |
| 38.6 | 再認証成功時に保存自動リトライ | ReceivedQuotationForm | usePendingSaveAfterReauth | 保存リトライフロー |
| 38.7 | リトライ成功時の通常完了フィードバック | ReceivedQuotationForm | onSaveSuccess | 保存リトライフロー |
| 38.8 | 認証エラー時のメッセージ表示と再入力許可 | SessionExpiredModal（既存） | - | - |
| 38.9 | ~~削除（design review Issue 1, 2026-04-27）: 既存 SessionExpiredModal にキャンセル UI 不在のため撤廃~~ | - | - | - |
| 38.10 | リトライ後の楽観的排他制御競合は別エラーフロー | ReceivedQuotationForm | optimisticConflictHandler | - |
| 38.11 | アップロード/OCR中のセッション切れも同フロー | ReceivedQuotationForm, OcrDataExtractor | sessionExpiredDuringOperation 監視 | 保存リトライフロー |
| 38.12 | 未保存変更時のダイアログクローズ確認 | ReceivedQuotationForm | useUnsavedChangesGuard | - |
| 38.13 | 未保存変更時のページ離脱確認 | ReceivedQuotationForm | beforeunload event | - |
| 38.14 | モーダル経由認証は通常ログインと同等検証 | SessionExpiredModal（既存） | login API | - |

### Components and Interfaces - 改訂（Requirements 36-38）

| Component | Domain/Layer | Intent | Req Coverage | Key Dependencies | Contracts |
|-----------|--------------|--------|--------------|------------------|-----------|
| FileInlinePreview（拡張2） | Frontend/UI | プレビューエリアの縦幅リサイズ機能を追加し、localStorage に永続化 | 36.1-36.14 | useResizableHeight (新規 hook), Pointer Events API | State |
| LineItemActionMenu（新規） | Frontend/UI | 明細行アクションメニュー（上下移動・削除を統合） | 37.4-37.5, 37.9-37.11 | - | Component |
| LineItemEditor（改訂4） | Frontend/UI | 並び順保持・上下移動・アクションメニュー集約 | 37.1-37.2, 37.4, 37.6-37.12, 37.15-37.17 | LineItemActionMenu (P0) | State |
| ReceivedQuotationForm（改訂4） | Frontend/UI | 並び順を含む一括保存・セッション切れ時の保存自動リトライ・未保存変更ガード | 36.13, 37.3, 37.13-37.14, 38.1, 38.4-38.7, 38.9-38.13 | LineItemEditor (P0), SessionExpiredModal (既存・P0), AuthContext (P0) | State |
| OcrDataExtractor（拡張3） | Frontend/UI | アップロード/OCR中セッション切れの保存リトライフロー連携 | 38.11 | AuthContext (P0) | State |

#### FileInlinePreview - 改訂2（プレビュー縦幅リサイズ）

| Field | Detail |
|-------|--------|
| Intent | インラインプレビューエリア（PDF/画像/Excel）に縦方向リサイズハンドルを追加し、ユーザーがドラッグで縦幅を調整できるようにする。リサイズ後の高さは localStorage に永続化し、次回ダイアログ表示時に復元する |
| Requirements | 36.1, 36.2, 36.3, 36.4, 36.5, 36.6, 36.7, 36.8, 36.9, 36.10, 36.11, 36.12, 36.13, 36.14 |

**Responsibilities & Constraints**
- プレビューエリア（pdfContainer/imageContainer/excelContainer）の縦幅を `height` プロパティで動的制御する
- 各コンテナ下端にリサイズハンドル（高さ 6-8px のドラッグ可能バー）を表示する
- Pointer Events（pointerdown/pointermove/pointerup）でドラッグ追従を実装する
- 最小値（200px）／最大値（min(800px, viewport_height * 0.7)）でクランプする
- リサイズ完了時（pointerup）に高さを localStorage に保存する
- 既存の Req 17 ページナビゲーション、Req 31 拡大縮小、Req 33 明細行サイズ統一の挙動を変更しない
- ダイアログ全体の `maxHeight: 90vh` 上限を尊重し、プレビュー単体で枠外にはみ出さない

**Dependencies**
- Internal: `useResizableHeight` カスタムフック（同ファイル内に新規実装） (P0)
- External: ブラウザ標準 Pointer Events API、Web Storage API (P0)

**Contracts**: State [x]

##### State Management

```typescript
/** リサイズ可能な高さの定数 */
const RESIZE_MIN_HEIGHT = 200;
const RESIZE_DEFAULT_HEIGHT = 400;
const RESIZE_MAX_VIEWPORT_RATIO = 0.7;
const RESIZE_MAX_ABSOLUTE_HEIGHT = 800;
const RESIZE_STORAGE_KEY = 'architrack:received-quotation:preview-height';

/** リサイズフックの返却型 */
interface ResizableHeightHandle {
  /** 現在の高さ（px） */
  height: number;
  /** リサイズハンドルに付与する pointerdown ハンドラ */
  onResizeStart: (event: React.PointerEvent<HTMLDivElement>) => void;
  /** リサイズ操作中フラグ（カーソル/視覚効果用） */
  isResizing: boolean;
}

/** 最大値計算（viewport 依存） */
function computeMaxHeight(): number {
  const viewportBased = Math.floor(window.innerHeight * RESIZE_MAX_VIEWPORT_RATIO);
  return Math.min(RESIZE_MAX_ABSOLUTE_HEIGHT, viewportBased);
}

/** localStorage からの復元（Req 36.10, 36.11） */
function loadPersistedHeight(): number {
  try {
    const raw = localStorage.getItem(RESIZE_STORAGE_KEY);
    if (raw === null) return RESIZE_DEFAULT_HEIGHT;
    const parsed = Number.parseInt(raw, 10);
    if (Number.isNaN(parsed)) return RESIZE_DEFAULT_HEIGHT;
    return Math.min(Math.max(parsed, RESIZE_MIN_HEIGHT), computeMaxHeight());
  } catch {
    return RESIZE_DEFAULT_HEIGHT;
  }
}

/** カスタムフック（design review Issue 3 対応: heightRef 方式により useEffect 再アタッチを回避） */
function useResizableHeight(): ResizableHeightHandle {
  const [height, setHeight] = useState<number>(loadPersistedHeight);
  const [isResizing, setIsResizing] = useState<boolean>(false);
  const startYRef = useRef<number>(0);
  const startHeightRef = useRef<number>(0);
  const heightRef = useRef<number>(height);

  // height を ref と同期: 毎レンダで最新値を heightRef.current に反映する
  // これにより listener 内クロージャから常に最新値を参照できる
  heightRef.current = height;

  const onResizeStart = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    startYRef.current = event.clientY;
    startHeightRef.current = heightRef.current;
    setIsResizing(true);
    (event.target as HTMLElement).setPointerCapture(event.pointerId);
  }, []);

  useEffect(() => {
    if (!isResizing) return;
    const onMove = (e: PointerEvent) => {
      const delta = e.clientY - startYRef.current;
      const max = computeMaxHeight();
      const next = Math.min(
        Math.max(startHeightRef.current + delta, RESIZE_MIN_HEIGHT),
        max
      );
      setHeight(next);
    };
    const onUp = () => {
      setIsResizing(false);
      // heightRef.current で最新値を参照（クロージャ経由で安全に取得）
      try {
        localStorage.setItem(RESIZE_STORAGE_KEY, String(Math.floor(heightRef.current)));
      } catch {
        // localStorage 書込失敗時は黙って継続（プライベートブラウジング等）
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [isResizing]); // height を依存配列から外す: heightRef 経由で最新値を参照するため再アタッチ不要

  return { height, onResizeStart, isResizing };
}
```

**Implementation Notes**
- Integration: 既存の `pdfContainer`、`imageContainer`、`excelContainer` の `maxHeight: '300px'/'500px'/'400px'` 固定値を `height: ${height}px` の動的指定に置き換える（Req 36.3）。`overflow: 'auto'` は維持し、コンテンツが高さを超える場合のスクロールを担保する
- Integration: PDF プレビューの場合、Req 31 の拡大時スクロール（`overflow: auto`）と本リサイズが共存する。height 変更時にも react-pdf の `<Page>` の描画は影響を受けない（Req 36.12）
- Integration: ページナビゲーションバー（前/次ページ）はプレビューコンテナの**外側**に配置されているため、リサイズ対象に含まれない。リサイズ対象は描画領域のみ（Req 36.12）
- Visual: リサイズハンドルは各プレビューコンテナの直下に配置する。スタイル: `height: 6px`、`background: #e5e7eb`、`cursor: ns-resize`、ホバー時 `background: #9ca3af`、ドラッグ中 `background: #6b7280`（Req 36.14）
- Visual: ハンドル要素には `aria-label="プレビューエリアの高さを変更"`、`role="separator"`、`aria-orientation="horizontal"` を付与しアクセシビリティを担保
- Visual: ドラッグ中は `body { cursor: ns-resize; user-select: none; }` を適用してテキスト選択を抑止する（`isResizing` 状態で副作用としてクラス付与）
- Persistence: localStorage 書込失敗（プライベートブラウジング、容量超過、無効化）時は黙ってフォールバックし、ダイアログ動作を阻害しない（Req 36.11 と整合）
- Persistence: 保存値は `Math.floor(height)` で整数化し、復元時に min/max でクランプして異常値を防御する（Req 36.7, 36.8）
- Compatibility: Pointer Events は IE 非対応だが、本プロダクトのサポート対象（Chrome/Firefox/Safari/Edge 最新）では問題ない
- Compatibility（追記 2026-11-01）: 上のサポート対象は、steering の tech.md の「対応ブラウザ」の節に全体の定めとして引き上げた（利用者の判断 2026-11-01）。対応ブラウザの権威はその節であり、本行は過去の記述として残す

##### スタイル変更

```typescript
const styles = {
  // ...既存スタイル

  pdfContainer: {
    // 旧: maxHeight: '300px'
    height: 'var(--preview-height, 400px)', // height は useResizableHeight で動的制御
    overflow: 'auto',
    border: '1px solid #d1d5db',
    borderBottom: 'none',
    backgroundColor: '#f9fafb',
  } as React.CSSProperties,

  imageContainer: {
    // 旧: maxHeight: '500px'
    height: 'var(--preview-height, 400px)',
    overflow: 'auto',
    border: '1px solid #d1d5db',
    borderBottom: 'none',
    backgroundColor: '#f9fafb',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  } as React.CSSProperties,

  excelContainer: {
    // 旧: maxHeight: '400px'
    height: 'var(--preview-height, 400px)',
    overflow: 'auto',
    border: '1px solid #d1d5db',
    borderBottom: 'none',
    backgroundColor: '#ffffff',
  } as React.CSSProperties,

  resizeHandle: {
    height: '6px',
    backgroundColor: '#e5e7eb',
    cursor: 'ns-resize',
    border: '1px solid #d1d5db',
    borderTop: 'none',
    transition: 'background-color 0.15s',
  } as React.CSSProperties,

  resizeHandleActive: {
    backgroundColor: '#6b7280',
  } as React.CSSProperties,

  resizeHandleHover: {
    backgroundColor: '#9ca3af',
  } as React.CSSProperties,
};
```

#### LineItemActionMenu - 新規（明細行アクションメニュー）

| Field | Detail |
|-------|--------|
| Intent | 明細行ごとに「上に移動」「下に移動」「削除」を集約したアクションメニュー（ポップオーバー）を提供する |
| Requirements | 37.4, 37.5, 37.9, 37.10, 37.11 |

**Responsibilities & Constraints**
- 縦三点リーダー（︙）アイコンの単一トグルボタンを行末に表示する
- ボタンクリックで小さなポップオーバー（メニューパネル）を開閉する
- メニュー項目: 「上に移動」「下に移動」「削除」の 3 つ
- 各項目クリック時に対応するコールバックを呼び出し、メニューを自動で閉じる
- 上下移動ボタンの非活性制御を `isFirst`/`isLast`/`isOnly` フラグで実施する（Req 37.9-37.11）
- 外側クリック・Escape キーでメニューを閉じる
- 既存の SortOrderButtons コンポーネントは流用せず、メニュー項目として組み込む（quantity-table の「アクションメニュー化」方針と統一）

**Dependencies**
- External: なし（純粋な React コンポーネント）

**Contracts**: Component [x]

##### Component Interface

```typescript
export interface LineItemActionMenuProps {
  /** 該当行が先頭行かどうか（上に移動を非活性にする） */
  isFirst: boolean;
  /** 該当行が末尾行かどうか（下に移動を非活性にする） */
  isLast: boolean;
  /** 明細行が1行のみかどうか（上下と削除を非活性にする。削除は Req 11 AC 19 維持） */
  isOnly: boolean;
  /** 上に移動コールバック */
  onMoveUp: () => void;
  /** 下に移動コールバック */
  onMoveDown: () => void;
  /** 削除コールバック */
  onDelete: () => void;
  /** メニュー全体の非活性化（保存中・再認証中などに使用） */
  disabled?: boolean;
}

export function LineItemActionMenu(props: LineItemActionMenuProps): JSX.Element;
```

**Implementation Notes**
- Visual: トグルボタンは縦三点リーダー（`⋮` または `&vellip;`）。サイズは 24x24px、明細行の高さに揃える
- Visual: メニューパネルは `position: absolute`、`right: 0`、`top: 100%`、影付き白背景、border-radius 4px
- Interaction: メニュー外クリックで閉じる（document level の click リスナを useEffect で登録/解除）
- Interaction: 各メニュー項目は `<button type="button">`。「削除」は赤字（color: #dc2626）でリスクを示す
- A11y: メニュー全体に `role="menu"`、各項目に `role="menuitem"`、トグルボタンに `aria-haspopup="menu"`/`aria-expanded` を付与
- A11y: メニュー展開時にフォーカスを最初の有効項目に移し、Escape で閉じてトグルボタンへフォーカスを戻す

#### LineItemEditor - 改訂4（並び順保持・並び替え・アクションメニュー集約）

| Field | Detail |
|-------|--------|
| Intent | 明細行に sortOrder を保持し、上下移動による並び替えを実装する。既存の行内削除ボタンを LineItemActionMenu に集約する |
| Requirements | 37.1, 37.2, 37.4, 37.6, 37.7, 37.8, 37.10, 37.11, 37.12, 37.15, 37.16, 37.17 |

**Responsibilities & Constraints**
- `LineItemFormData` 型に `sortOrder: number` を追加する
- フォーム表示時に `lineItems` を sortOrder 昇順でソートする
- 上に移動・下に移動操作時、配列内の隣接要素とスワップし、`reassignSortOrder` で 0,1,2,... の連続値に再採番する
- 行追加時、新規行に `sortOrder = 既存の最大値 + 1` を割り当てる
- 行削除時、削除後の残行の sortOrder を 0,1,2,... に再採番する
- Req 11 AC 17（行内削除ボタン）の旧実装を削除し、LineItemActionMenu に集約する
- 既存の Tab 順次移動（Req 11 AC 20-21）の対象列・順序は維持する。並び替えで行が動いても、画面上の表示順に追従する（DOM 順をそのまま保つため自然に追従）

**Dependencies**
- Internal: `LineItemActionMenu`（同ファイル内の新規サブコンポーネント） (P0)
- External: なし

**Contracts**: State [x]

##### Type Changes

```typescript
/**
 * 明細行のフォームデータ（改訂4: sortOrder を追加）
 */
export interface LineItemFormData {
  /** クライアント側の一時 ID（generateId() で生成） */
  id: string;
  /** 並び順（0始まり、連続値） */
  sortOrder: number;
  customCategory: string;
  workType: string;
  name: string;
  specification: string;
  unit: string;
  quantity: string;        // 入力時は文字列、保存時に数値変換
  unitPrice: string;
  amount: string;          // 自動計算結果
  remarks: string;
}

/** 空行ファクトリ（改訂4: sortOrder を引数で受け取る） */
function createEmptyLineItem(sortOrder: number): LineItemFormData {
  return {
    id: generateId(),
    sortOrder,
    customCategory: '',
    workType: '',
    name: '',
    specification: '',
    unit: '',
    quantity: '',
    unitPrice: '',
    amount: '',
    remarks: '',
  };
}

/** sortOrder を 0,1,2,... の連続値に再採番（Req 37.16） */
function reassignSortOrder(items: LineItemFormData[]): LineItemFormData[] {
  return items.map((item, index) => ({ ...item, sortOrder: index }));
}

/** sortOrder 昇順ソート（Req 37.2, 37.3） */
function sortBySortOrder(items: LineItemFormData[]): LineItemFormData[] {
  return [...items].sort((a, b) => a.sortOrder - b.sortOrder);
}
```

##### 並び替え操作

```typescript
/** 上に移動（Req 37.7） */
const handleMoveUp = useCallback((rowIndex: number) => {
  if (rowIndex <= 0) return; // 先頭行は無視（Req 37.9 の防御）
  const next = [...lineItems];
  [next[rowIndex - 1], next[rowIndex]] = [next[rowIndex], next[rowIndex - 1]];
  onLineItemsChange(reassignSortOrder(next));
}, [lineItems, onLineItemsChange]);

/** 下に移動（Req 37.8） */
const handleMoveDown = useCallback((rowIndex: number) => {
  if (rowIndex >= lineItems.length - 1) return; // 末尾行は無視（Req 37.10）
  const next = [...lineItems];
  [next[rowIndex], next[rowIndex + 1]] = [next[rowIndex + 1], next[rowIndex]];
  onLineItemsChange(reassignSortOrder(next));
}, [lineItems, onLineItemsChange]);

/** 行追加（Req 37.15: 末尾連続 sortOrder 割当） */
const handleAddRow = useCallback(() => {
  const nextSortOrder = lineItems.length === 0
    ? 0
    : Math.max(...lineItems.map((item) => item.sortOrder)) + 1;
  const next = [...lineItems, createEmptyLineItem(nextSortOrder)];
  onLineItemsChange(next);
}, [lineItems, onLineItemsChange]);

/** 行削除（Req 37.16: 連続性維持） */
const handleDeleteRow = useCallback((id: string) => {
  const next = lineItems.filter((item) => item.id !== id);
  onLineItemsChange(reassignSortOrder(next));
}, [lineItems, onLineItemsChange]);
```

**Implementation Notes**
- Integration: `LineItemEditor` の Props には影響しない。`onLineItemsChange` で渡す配列は常に表示順（=sortOrder 順）に整列されている前提を維持する
- Integration: `OcrDataExtractor` 経由の一括取り込み（Req 13.11）と「項目選択から転記」（Req 15.4）で生成される明細行リストには、生成箇所で `reassignSortOrder` を適用してから `onLineItemsChange` に渡す（Req 37.14）
- Integration: 編集時にサーバーから取得した `LineItemInfo[]` を `LineItemFormData[]` に変換する箇所で `sortBySortOrder` を呼び出してから state に設定する（Req 37.3）
- Migration: 既存データに sortOrder が NULL のレコードがある場合は、API レイヤで配列インデックス順に 0,1,2,... を割り当ててから返却する（バックエンドは既に sort_order 列を持っているため、データ移行時の互換性は問題にならないが、フロントエンド側の防御として実装する）
- Visual: 既存の行内「削除」ボタン（Req 11 AC 17）は LineItemActionMenu に統合する。これに伴い `LineItemEditor` 内の `<button onClick={() => onDelete(item.id)}>削除</button>` を `<LineItemActionMenu ...>` に置換する
- Visual: `LineItemActionMenu` は既存の削除ボタンと同じ列（行末のアクション列）に配置する。列幅は変更しない
- A11y: アクションメニュー化により Tab 移動は「メニュートグル → メニュー項目」になるため、Req 11 AC 20-21 の編集フィールド間 Tab 移動には干渉しない
- Test: 上下移動・削除操作後の sortOrder の連続性、保存時の lineItems 配列の sortOrder 値が画面表示順と一致することを ユニットテストで検証する

#### ReceivedQuotationForm - 改訂4（保存リトライ・未保存変更ガード）

| Field | Detail |
|-------|--------|
| Intent | 受領見積書登録/編集ダイアログのトップレベルとして、(1) lineItems 保存時の sortOrder 同期、(2) セッション切れ時の保存自動リトライ、(3) 未保存変更状態でのクローズ・離脱ガードを担う |
| Requirements | 36.13, 37.3, 37.13, 37.14, 38.1, 38.4, 38.5, 38.6, 38.7, 38.10, 38.11, 38.12, 38.13 |

**Responsibilities & Constraints**
- ダイアログの表示・編集状態（受領見積書名、提出日、ファイル、明細行、NET金額、PDF プレビュー位置・倍率・縦幅）を React state として保持し、再認証モーダル表示中も維持する（Req 38.5）
- 保存ボタン押下時、`pendingSaveOperationRef` に save 関数をキャッシュしてから API を呼び出す（Req 38.1）
- API 呼び出しがセッション切れにより `sessionExpiredCallback` 経由で中断された場合、`pendingSaveOperationRef` は維持される
- `useAuth().sessionExpiredDuringOperation` を監視し、true → false の遷移時に再認証成功と判定して `pendingSaveOperationRef` を再実行する（Req 38.6）
- ただし `useAuth().sessionExpired` が true の場合（ログイン画面遷移選択）は再実行をスキップして `pendingSaveOperationRef` をクリアし、ユーザー選択の結果として編集状態の保持は行わずアプリ全体がログイン画面へ遷移する
- 再認証中はダイアログ内の操作（保存ボタン、明細行編集、ファイルアップロード、OCR 実行、項目選択転記）を `isReauthInProgress` フラグで非活性化する（Req 38.4）
- 保存リトライ後の楽観的排他制御競合（HTTP 409 等）は再認証フローと別系統のエラーフローで処理する（Req 38.10）
- 未保存変更を `isDirty` フラグで管理し、ダイアログクローズ要求時に確認ダイアログを表示する（Req 38.12）
- ダイアログがマウントされている間、`window.beforeunload` イベントで未保存変更時のページ離脱確認を表示する（Req 38.13）
- 保存時に `lineItems` を sortOrder 昇順で送信する（Req 37.13）。`OcrDataExtractor` 経由および「項目選択から転記」経由で取り込んだデータは `reassignSortOrder` を通してから state に反映する（Req 37.14）

**Dependencies**
- Internal: `LineItemEditor`（改訂4） (P0)
- Internal: `FileInlinePreview`（拡張2） (P0)
- Internal: `OcrDataExtractor`（拡張3） (P0)
- External: `useAuth()`（既存） (P0)
- External: `SessionExpiredModal`（既存・`ProtectedLayout` でグローバル mount） (P0)

**Contracts**: State [x]

##### State Management

```typescript
/** ペンディング保存操作（再認証成功後にリトライする関数） */
type PendingSaveOperation = () => Promise<void>;

/** 受領見積書フォームの拡張状態（改訂4 で追加分） */
interface FormExtendedState {
  /** 再認証進行中フラグ（モーダル表示中の操作非活性化に使用） */
  isReauthInProgress: boolean;
  /** 編集状態が保存後と差分があるかどうか */
  isDirty: boolean;
}

/** カスタムフック: セッション切れ時の保存自動リトライ */
function usePendingSaveAfterReauth(): {
  setPendingSave: (op: PendingSaveOperation) => void;
  clearPendingSave: () => void;
} {
  const { sessionExpiredDuringOperation, sessionExpired } = useAuth();
  const pendingRef = useRef<PendingSaveOperation | null>(null);
  const prevReauthRef = useRef<boolean>(false);

  useEffect(() => {
    const wasReauthInProgress = prevReauthRef.current;
    prevReauthRef.current = sessionExpiredDuringOperation;

    // 再認証モーダルが閉じた瞬間のみ判定（true → false 遷移）
    if (
      wasReauthInProgress &&
      !sessionExpiredDuringOperation &&
      !sessionExpired &&
      pendingRef.current
    ) {
      const op = pendingRef.current;
      pendingRef.current = null;
      void op();
    }

    // ログイン画面遷移選択時は pending をクリア
    if (sessionExpired && pendingRef.current) {
      pendingRef.current = null;
    }
  }, [sessionExpiredDuringOperation, sessionExpired]);

  const setPendingSave = useCallback((op: PendingSaveOperation) => {
    pendingRef.current = op;
  }, []);

  const clearPendingSave = useCallback(() => {
    pendingRef.current = null;
  }, []);

  return { setPendingSave, clearPendingSave };
}

/** カスタムフック: 未保存変更ガード */
function useUnsavedChangesGuard(isDirty: boolean): {
  confirmCloseIfDirty: () => boolean;
} {
  // ページ離脱時のブラウザ標準確認ダイアログ（Req 38.13）
  useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = ''; // 仕様上文字列指定でブラウザ標準ダイアログ表示
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isDirty]);

  // ダイアログクローズ要求時の確認（Req 38.12）
  const confirmCloseIfDirty = useCallback((): boolean => {
    if (!isDirty) return true;
    return window.confirm('変更が保存されていません。閉じてもよろしいですか？');
  }, [isDirty]);

  return { confirmCloseIfDirty };
}
```

##### 保存ハンドラ（リトライ対応）

```typescript
const { sessionExpiredDuringOperation } = useAuth();
const { setPendingSave, clearPendingSave } = usePendingSaveAfterReauth();
const isReauthInProgress = sessionExpiredDuringOperation;

const performSave = useCallback(async (): Promise<void> => {
  // lineItems は表示順 = sortOrder 順で送信される（LineItemEditor 側で整列済み）
  const input: CreateReceivedQuotationInput | UpdateReceivedQuotationInput = {
    name,
    submittedAt,
    file: selectedFile,
    lineItems: lineItems.map((item, index) => ({
      name: item.name,
      customCategory: item.customCategory || undefined,
      workType: item.workType || undefined,
      specification: item.specification || undefined,
      unit: item.unit || undefined,
      quantity: parseQuantity(item.quantity),
      unitPrice: parseUnitPrice(item.unitPrice),
      amount: parseAmount(item.amount),
      remarks: item.remarks || undefined,
      sortOrder: index, // 0,1,2,... の連続値で送信（Req 37.13）
    })),
    netAmount,
  };

  try {
    if (isEditMode) {
      await updateReceivedQuotation(quotationId, input as UpdateReceivedQuotationInput);
    } else {
      await createReceivedQuotation(estimateRequestId, input as CreateReceivedQuotationInput);
    }
    clearPendingSave();
    setIsDirty(false);
    onSaveSuccess?.();
    onClose();
  } catch (err) {
    if (err instanceof ApiError && err.statusCode === 409) {
      // 楽観的排他制御競合: 再認証フローとは別ハンドリング（Req 38.10）
      clearPendingSave();
      setOptimisticConflictError(err);
      return;
    }
    if (err instanceof ApiError && err.statusCode === 401) {
      // 401 はクライアント層で sessionExpiredCallback 経由でモーダル表示中
      // pendingSaveOperationRef を維持して再認証成功時のリトライを待機（Req 38.6）
      // ここでは何もしない（pending は handleSave で既にセット済み）
      return;
    }
    setSaveError(err instanceof Error ? err.message : '保存に失敗しました');
    clearPendingSave();
  }
}, [name, submittedAt, selectedFile, lineItems, netAmount, /* ... */]);

const handleSave = useCallback(async () => {
  if (isReauthInProgress) return; // 再認証中は二重起動を抑止（Req 38.4）
  setPendingSave(performSave);
  await performSave();
}, [isReauthInProgress, performSave, setPendingSave]);
```

**Implementation Notes**
- Integration: 既存の `SessionExpiredModal` は `ProtectedLayout` でグローバルマウント済みのため、本フォーム内に新規モーダルを追加する必要はない。`ReceivedQuotationForm` は `useAuth()` 経由で `sessionExpiredDuringOperation` を購読するだけでよい
- Integration: 既存の API クライアント（`frontend/src/api/client.ts`）は 401 検知時の自動リフレッシュ＋ `sessionExpiredCallback` 通知が動作している。本フォームでは追加の HTTP 拡張は不要
- Integration: `OcrDataExtractor` 内のアップロード/OCR 処理中に 401 が発生した場合も、同じく `sessionExpiredCallback` 経由でモーダルが表示される。フォーム側で個別ハンドリングは不要だが、表示中のフォーム状態（編集中の明細行など）は React state として維持されるため Req 38.11 の「処理を中断して再認証モーダルを表示」は自然に成立する
- Integration: 再認証成功後、OCR/アップロード処理は自動再実行しない（保存処理のみリトライ）。ユーザーは既存の「OCR リトライ」ボタン（Req 16.5）等で再実行する
- isDirty 判定: `ReceivedQuotationForm` 内に **初期スナップショット** を保持し、現在の form state と比較して算出する。フィールド種別ごとに以下の比較規則を適用する：
  - **scalar フィールド**（`name`, `submittedAt`, `netAmount`）: 値の文字列等価で比較（`submittedAt` は `Date` を ISO 文字列化、`netAmount` は数値→文字列化）。`null`/`undefined`/`''` の差異は正規化してから比較し、空入力同士は等価とする
  - **`selectedFile`**（`File` オブジェクト）: 参照同一性（`===`）で判定。React state に `File` オブジェクトを保持しているため、ユーザーがファイルをドロップ/選択して差し替えた場合のみ参照が変わる。ファイル内容のハッシュ比較は不要
  - **`lineItems`**（配列）: (a) 配列長が初期スナップショットと異なる、または (b) いずれかの行で `customCategory`/`workType`/`name`/`specification`/`unit`/`quantity`/`unitPrice`/`remarks`/`sortOrder` のいずれかが初期スナップショットと文字列等価で異なる、のいずれかが成立した場合に dirty。`amount` は数量×単価の自動計算結果のため判定対象から除外する。`id`（client-side 一時ID）は判定対象から除外
  - **初期スナップショット確定タイミング**: ダイアログが open になった瞬間に `useEffect(() => { ... }, [quotationId, isOpen])` で固定する。編集時はサーバー応答を、登録時は空状態（`createEmptyLineItem(0)` 1行＋空スカラー＋ `selectedFile=null`＋ `netAmount=null`）をそのまま保持する
  - **算出**: `useMemo(() => isFormDirty(currentState, snapshot), [name, submittedAt, selectedFile, lineItems, netAmount, snapshot])` で再評価コストを抑える。`isFormDirty` は上記規則を実装する純粋関数として `ReceivedQuotationForm.tsx` 内に定義する
  - **保存成功時のリセット**: 保存成功（`onSaveSuccess`）の直前に snapshot を最新の form state で更新し、`isDirty=false` に戻す（ダイアログを閉じる前に未保存変更ガードが誤発火しないように）
- Visual: ダイアログ閉じる操作（×ボタン、ダイアログ背景クリック、Esc キー）すべてに `confirmCloseIfDirty()` を介在させる
- Visual: 再認証中（`isReauthInProgress`）はダイアログ内の保存ボタン、追加ボタン、削除メニュー、ファイルアップロード、OCR/データパース実行ボタンを `disabled` に切り替え、視覚的に処理保留中であることを示す。インラインプレビューやテキストフィールドの読み取り表示は維持（Req 38.5 の編集状態保持と矛盾しない、操作の非活性化のみ）
- Error Handling: 楽観的排他制御競合（Req 14.6, Req 38.10）時は専用のエラーバナー＋「最新を読み込み」ボタンを表示する。再認証フローとは独立して扱う

#### OcrDataExtractor - 拡張3（セッション切れ時の処理連携）

| Field | Detail |
|-------|--------|
| Intent | OCR/データパース処理中にセッション切れが発生した場合、既存の `sessionExpiredCallback` 経由のモーダル表示に連携し、処理を中断する |
| Requirements | 38.11 |

**Responsibilities & Constraints**
- 既存の OCR 実行（Claude Vision API 呼び出し、Tesseract.js フォールバック）の最中に発生した 401 は、`apiClient` の sessionExpiredCallback 経由で自動的にモーダルを表示する
- OCR 処理中のローディング状態は、再認証モーダル表示中も維持しつつ、処理は中断する（API 呼び出しが reject される）
- 再認証成功後、OCR/データパース処理は自動再開しない。ユーザーが既存の「OCR 実行」「OCR リトライ」（Req 16.5）「データパース実行」ボタンから再実行する

**Dependencies**
- External: `useAuth()`（既存） (P0)
- External: `apiClient`（既存・401 ハンドリング統合済み） (P0)

**Contracts**: State [x]

**Implementation Notes**
- Integration: 本コンポーネントには新規ロジック追加は最小限で、`useAuth().sessionExpiredDuringOperation` を購読し、true の間は OCR 関連ボタンの `disabled` 制御を行う（既に `isExtracting` 等の既存フラグがある場合は、それと OR で結合する）
- Integration: 中断された OCR 処理は、`sessionExpiredDuringOperation` が false になった時点で `onSessionExpiredCancellation` 等のコールバックでクリア状態に戻し、ボタンが再活性化された状態でユーザーが再実行できるようにする

### Data Models（追記6）

データベーススキーマ・API スキーマの変更は不要。本追記での型変更はフロントエンド内部のみ。

**フロントエンド型変更**:
- `LineItemFormData` に `sortOrder: number` フィールド追加（既存型の拡張）
- `LineItemFormData[]` を扱う変換層（API レスポンス → form data、form data → API 入力）に sortOrder の通し採番ロジックを追加

**永続化スキーマ**: 変更なし。`received_quotation_line_items.sort_order` 列および `LineItemInput.sortOrder` / `LineItemInfo.sortOrder` API フィールドは既存。

### Storage（追記6）

**localStorage 仕様**:

| Key | Value | Purpose | Lifecycle | Failure Mode |
|-----|-------|---------|-----------|--------------|
| `architrack:received-quotation:preview-height` | 整数文字列（例: `"450"`） | プレビューエリア縦幅の永続化（Req 36.9, 36.10） | リサイズ完了時に書き込み、ダイアログ表示時に読み込み | プライベートブラウジング/容量超過/無効化時はサイレントフォールバックして `RESIZE_DEFAULT_HEIGHT (400)` を使用（Req 36.11） |

**衝突回避**: キーには `architrack:` 接頭辞と機能ドメイン（`received-quotation`）を含めて、他機能との衝突を防ぐ。

### Migration Strategy（追記6）

**データ移行**: 不要。

**移行に伴う互換性**:
- 既存の受領見積書データの `sort_order` 列はバックエンド側で既に保持されている。フロントエンドは取得時に sortOrder 昇順で表示するように変更する
- もし既存データに sortOrder が NULL または未設定のレコードが存在する場合、フロントエンド側の変換層で配列インデックス順に 0,1,2,... を割り当てて防御的にハンドリングする
- localStorage キーは新規追加であるため、既存ユーザー環境での衝突は発生しない

**ロールバック**: 本追記の機能をロールバックする場合、フロントエンドの変更を巻き戻すのみで完結する。データベース・API 互換性に影響なし。

### Testing Strategy（追記6）

#### Unit Tests（追記6）

**FileInlinePreview（拡張2）**:
- リサイズハンドルが PDF/画像/Excel すべてのプレビューモードで表示されることの確認（Req 36.1, 36.2, 36.3）
- ハンドルへの pointerdown → pointermove → pointerup イベント連鎖で height state がドラッグ位置に追従することの確認（Req 36.4）
- 縦幅が `RESIZE_MIN_HEIGHT (200)` 未満にならないことの確認（Req 36.5, 36.7）
- 縦幅が `computeMaxHeight()` の戻り値を超えないことの確認（Req 36.6, 36.8）
- pointerup 完了時に `localStorage.setItem` が呼ばれ、`Math.floor(height)` 文字列が保存されることの確認（Req 36.9）
- 初期マウント時に `localStorage.getItem` から取得した値が初期 height として復元されることの確認（Req 36.10）
- localStorage に値がない場合のデフォルト値（`RESIZE_DEFAULT_HEIGHT (400)`）使用の確認（Req 36.11）
- ページナビゲーション・拡大縮小操作後もリサイズ後の height が維持されることの確認（Req 36.12）
- リサイズ操作中に `cursor: ns-resize` 等の視覚スタイルが適用されることの確認（Req 36.14）
- localStorage アクセス失敗（モック失敗）時にエラーがスローされず、デフォルト値で継続動作することの確認（Req 36.11 の防御）

**LineItemActionMenu（新規）**:
- トグルボタンクリックでメニューが開閉することの確認（Req 37.4）
- メニュー内に「上に移動」「下に移動」「削除」の 3 項目が表示されることの確認（Req 37.5）
- `isFirst` true 時に「上に移動」が disabled となることの確認（Req 37.9）
- `isLast` true 時に「下に移動」が disabled となることの確認（Req 37.10）
- `isOnly` true 時に「上に移動」「下に移動」が両方 disabled となることの確認（Req 37.11）
- 各メニュー項目クリック時に対応するコールバックが呼ばれ、メニューが自動で閉じることの確認
- 外側クリック・Escape キーでメニューが閉じることの確認

**LineItemEditor（改訂4）**:
- 受領見積書編集時にサーバーから取得した lineItems が sortOrder 昇順で表示されることの確認（Req 37.2, 37.3）
- 上に移動操作で対象行が 1 つ上に移動し、sortOrder が 0,1,2,... に再採番されることの確認（Req 37.7, 37.16）
- 下に移動操作で対象行が 1 つ下に移動し、sortOrder が再採番されることの確認（Req 37.8, 37.16）
- 行追加時に新規行の sortOrder が `Math.max(...sortOrders) + 1` となることの確認（Req 37.15）
- 行削除時に残行の sortOrder が 0,1,2,... に再採番されることの確認（Req 37.16）
- アクションメニュー化により行内に旧「削除」ボタンが存在しないことの確認（Req 37.6）
- 並び替え後に Tab キーで明細行間を移動した際、表示順序通りに移動することの確認（Req 37.17）

**ReceivedQuotationForm（改訂4）**:
- 保存時に lineItems が sortOrder 順で送信され、各行の sortOrder が 0,1,2,... の連続値であることの確認（Req 37.13）
- OCR 一括取り込み・項目選択転記で取り込んだ明細行に対して `reassignSortOrder` が適用されることの確認（Req 37.14）
- セッション切れ（`sessionExpiredDuringOperation` が true）中にダイアログ内の操作ボタンが disabled となることの確認（Req 38.4）
- セッション切れ中にダイアログの編集状態（name, submittedAt, lineItems, netAmount, file 等）が保持されることの確認（Req 38.5）
- `sessionExpiredDuringOperation` が true → false に遷移した時点で `pendingSaveOperationRef` が再実行されることの確認（Req 38.6）
- 再認証成功後の保存リトライが成功した際に `onSaveSuccess` と `onClose` が呼ばれることの確認（Req 38.7）
- `sessionExpired` が true（ログイン画面遷移）の場合、`pendingSaveOperationRef` がクリアされ、再実行されないことの確認（Req 38.9）
- 保存リトライ後の HTTP 409 競合時に楽観的排他制御エラーフローが起動し、再認証フローとは独立してエラーハンドリングされることの確認（Req 38.10）
- isDirty=true で `onClose` を呼び出した際に `window.confirm` ダイアログが表示されることの確認（Req 38.12）
- isDirty=true 時に `beforeunload` イベントで preventDefault が呼ばれることの確認（Req 38.13）

#### Integration Tests（追記6）

- ダイアログ表示 → リサイズ → ダイアログ閉じる → 再表示で同じ高さが復元される完全な永続化フローの確認（Req 36.9, 36.10）
- 明細行を 5 行追加 → 中央の行を上に 2 回移動 → 保存 → 再取得して表示順が変更後の順序で復元されることの確認（Req 37.7, 37.13, 37.3）
- セッション切れシミュレーション（API モックで 401 + リフレッシュ失敗）→ モーダル表示 → ダイアログ状態維持の確認 → モーダルで再認証成功 → 保存 API が同じペイロードでリトライされ成功することの確認（Req 38.1, 38.5, 38.6, 38.7）

#### E2E Tests（追記6）

- **プレビュー縦幅リサイズ（永続化）**: 受領見積書登録ダイアログを開く → PDF をアップロード → リサイズハンドルを下方向にドラッグして縦幅を拡大 → ダイアログを閉じる → 別の受領見積書登録ダイアログを開く → リサイズした縦幅が初期値として復元されていることの確認
- **明細行並び替え**: 受領見積書編集画面を開く → 既存明細行 5 行が sortOrder 順で表示されることの確認 → 3 行目のアクションメニューを開く → 「上に移動」を 2 回クリック → 該当行が 1 行目に移動 → 保存 → 再度編集画面を開いて並び順が永続化されていることの確認
- **アクションメニュー集約**: 明細行のアクションメニュー（︙）を開く → 「上に移動」「下に移動」「削除」が表示される → 行内に旧「削除」ボタンが存在しない → 1 行のみの状態では上下ボタンが非活性 → 「削除」も Req 11 AC 19 に従って非活性
- **セッション切れ時の保存リトライ（再認証成功）**: 受領見積書登録ダイアログで明細行に複数行入力 → サーバ側でセッション期限切れをシミュレート → 「保存」ボタンクリック → SessionExpiredModal が表示される → ダイアログの編集内容（明細行、ファイル等）が背後で保持されている → モーダルで再認証成功 → 保存処理が自動実行される → 保存完了通知＋ダイアログクローズ → 一覧画面に新規受領見積書が表示される
- **セッション切れ時のキャンセル**: 上記と同様の状況で SessionExpiredModal が表示された後、「ログイン画面へ移動」を選択 → ログイン画面へ遷移 → 再ログイン → 受領見積書登録ダイアログは閉じている（ペンディング保存はクリア済み）
- **未保存変更時のクローズ確認**: 受領見積書編集ダイアログで明細行を変更 → ダイアログの ✕ ボタンをクリック → 「変更が保存されていません。閉じてもよろしいですか？」確認ダイアログが表示される → キャンセルでダイアログが閉じない・OK でダイアログが閉じることの確認
- **未保存変更時のページ離脱確認**: 受領見積書編集ダイアログで内容を変更 → ブラウザのリロードボタン押下 → ブラウザ標準の「ページから移動しますか？」確認が表示される

### Security Considerations（追記6）

- **再認証**: `SessionExpiredModal` 経由の認証は通常のログインAPI（`POST /auth/login`）と同じエンドポイント・同じ認証検証ロジックを通る（Req 38.14）。本追記で認証経路を新設・短絡しない
- **localStorage**: プレビュー縦幅は機密情報ではないため、localStorage への平文保存で問題ない。整数値のみを保存し、ユーザー入力起源の文字列を含めない（XSS 経路にしない）
- **未保存変更ガード**: `window.confirm` および `beforeunload` はブラウザ標準機能であり、追加のセキュリティリスクは導入しない

### Performance & Scalability（追記6）

- リサイズ操作の `pointermove` イベントは ~60Hz で発火するが、state 更新は React の自動バッチ処理に任せる。サブピクセル変動を抑えたい場合は `requestAnimationFrame` ベースのスロットリングを Implementation Notes に記載済みの通り将来追加可能
- 明細行の上下移動は O(n) の配列スワップ＋ O(n) の sortOrder 再採番。明細行は通常数十行レベルでありパフォーマンス影響なし
- セッション切れリトライは pending operation を 1 件のみ保持する（重複起動なし）。再認証成功後の単発リトライのため負荷増なし

## 内訳書任意化 - 設計追記（Requirement 39）

### Overview（追記7）

**Purpose**: 数量表（内訳書）作成前に協力業者へ取り急ぎ見積依頼を行うユースケースを成立させるため、見積依頼作成時の内訳書選択を必須から任意に変更する。データモデルでは `EstimateRequest.itemizedStatementId` を NULL 許容に変更し、Service 層では内訳書未紐付けケース（以後「クイックリクエスト」）の作成パスを分岐実装する。フロントエンドでは関連 UI（項目選択、Excel 出力、本文オプション、一覧表示、編集画面）を内訳書の有無に応じて条件レンダリングする。受領見積書セクションは従来通り利用可能とし、後段の見積書作成機能は受領見積書の内訳を活用する想定（本要件のスコープ外）。

**Impact**: DB スキーマ 1 列の nullable 化＋単一マイグレーション、バックエンド 3 ファイル（schema/service/route）、本文生成 1 ファイル、フロントエンド 7 ファイル（types/form/list/detail/edit/textPanel）、テスト 4 ファイル。新規外部ライブラリ追加なし。新規コンポーネント・新規 API エンドポイント追加なし。

### Goals（追記7）

- 内訳書未紐付けの見積依頼を作成・参照・編集できる UI とデータ経路を提供する
- 既存の「内訳書あり」ケースの挙動・データを一切変更しない（Req 39 AC 12）
- 監査ログとレスポンス型の互換性を保ちつつ nullable 化を反映する
- 受領見積書セクションを内訳書未紐付けでも従来通り利用可能とする（Req 39 AC 11）

### Non-Goals（追記7）

- 既存見積依頼に対する内訳書後付け機能（ユーザー回答により撤廃）
- 受領見積書から内訳書を自動生成する機能（後段の見積書作成スペックの領域）
- Req 6 AC 9（「添付内訳書の通り」表示）の実装ギャップ解消（既存ドリフトとして本要件のスコープ外、R-39-1 で確定）
  - **2026-10-01 の再実測（Task 93.1、コミット `b85e9833` に同タスクの変更を載せた作業ツリー）**: 本項は追記7の時点の判断として残す。R-39-1 は Task 93.1 で消化した（利用者の判断、2026-10-01）。現況は `EstimateRequestTextService` が「内訳書を本文に含める」未チェックのときと内訳書未紐付けのときに本文の【内容】へ「添付内訳書の通り」を置く。詳細は本節末尾の R-39-1 を参照
- 内訳書なし専用のクイック作成画面・専用フォームの新設（既存フォームの条件レンダリングで対応、Option B を Gap Analysis で却下）
- `EstimateRequestStatus` 遷移ロジックの変更（R-39-7 で内訳書非依存を確認済み）

### Boundary Commitments（追記7）

#### このスペックが所有するもの

- `EstimateRequest.itemizedStatementId` の nullable 化（Prisma スキーマ＋マイグレーション）
- `EstimateRequestService.create()` の内訳書未紐付け分岐ロジック（ItemizedStatement 検証スキップ、`EstimateRequestItem` 自動初期化スキップ、監査ログの nullable 反映）
- `createEstimateRequestSchema` の `itemizedStatementId` optional 化と OpenAPI required リスト更新
- `EstimateRequestTextService.generate{Email,Fax}Body()` の内訳書 null セーフ化（`includeBreakdownInBody && hasItemizedStatement` ガード）
- `EstimateRequestInfo` 型の `itemizedStatementId` / `itemizedStatementName` を `string | null` 化（FE/BE 両方）
- 内訳書未紐付け状態の UI 条件レンダリング（フォーム必須解除、一覧の「-」、詳細の項目選択セクション・Excel・本文オプション非表示、編集画面の内訳書ブロック条件表示）
- 既存テストの「内訳書必須」前提 assertion 更新と「内訳書なし」パスの新規テスト追加

#### スコープ外（Out of Boundary）

- 内訳書あり ↔ なし の編集による相互変換（編集画面では内訳書フィールドは引き続き読み取り専用、R-39-4）
- Req 6 AC 9 と現行実装のドリフト解消
  - **2026-10-01 の再実測（Task 93.1、コミット `b85e9833` に同タスクの変更を載せた作業ツリー）**: 追記7の境界としては残す。ドリフトは Task 93.1 で解消した（R-39-1 を参照）
- `ItemizedStatement` モデル・関連サービス・関連画面の変更
- `EstimateRequestStatus` の遷移条件・StatusTransitionButton の変更
- 監査ログ閲覧 UI の変更
- 受領見積書データから内訳書を派生させる経路

#### 許容される依存

- Internal: 既存の `EstimateRequestService` / `EstimateRequestTextService` / `auditLogService` / `EstimateRequestForm` / `EstimateRequestListPage` / `EstimateRequestDetailPage` / `EstimateRequestEditPage` / `ItemSelectionPanel` / `ExcelExportButton` / `EstimateRequestTextPanel` の改訂
- External: Prisma マイグレーション（`ALTER COLUMN ... DROP NOT NULL`）、Zod `.optional().nullable()` API、既存 React パターンによる条件レンダリング
- 新規依存ライブラリ: なし

#### 再評価が必要なトリガー（Revalidation Triggers）

- 後続スペックで「内訳書なし → 内訳書あり」への変換（後付け）機能を追加するとき → `EstimateRequestService` に attach API 設計が必要、本設計の Out of Boundary に含めた前提が崩れる
- `includeBreakdownInBody` を内訳書なしでも true 設定可能にする要件が出たとき → DB の制約強化（CHECK 制約等）を検討
- `EstimateRequestItem` の auto-create を内訳書なしでも生成する要件が出たとき → 現設計の skip 分岐を解除
- Req 6 AC 9 を実装と整合させる要件が出たとき → `EstimateRequestTextService` の generate*Body の本文生成ロジックを再設計
  - **2026-10-01 の再実測（Task 93.1、コミット `b85e9833` に同タスクの変更を載せた作業ツリー）**: このトリガーは Task 93.1 で成立し、本文生成を改めた（R-39-1 を参照）

### Architecture（追記7）

変更範囲は既存の見積依頼関連レイヤ全体（DB → BE Service → BE Schema/Route → BE Text Service → FE Types → FE Form/List/Detail/Edit）に薄く広く渡るが、各レイヤの変更は「nullable パスの追加と null セーフ化」に限定される。新規レイヤ・新規ファイル・新規依存はない（Prisma マイグレーション SQL 1 ファイルを除く）。

**変更モジュールマップ**

```mermaid
graph LR
  subgraph DB
    Schema[schema.prisma]
    Migration[migration.sql]
  end
  subgraph BE
    BeSchema[estimate-request.schema.ts]
    Service[estimate-request.service.ts]
    TextService[estimate-request-text.service.ts]
    Routes[estimate-requests.routes.ts]
  end
  subgraph FE
    Types[estimate-request.types.ts]
    Form[EstimateRequestForm.tsx]
    ListPage[EstimateRequestListPage.tsx]
    DetailPage[EstimateRequestDetailPage.tsx]
    EditPage[EstimateRequestEditPage.tsx]
    TextPanel[EstimateRequestTextPanel.tsx]
  end

  Schema --> Migration
  Schema --> Service
  BeSchema --> Routes
  Service --> Routes
  Service --> TextService
  Routes --> Types
  Types --> Form
  Types --> ListPage
  Types --> DetailPage
  Types --> EditPage
  Types --> TextPanel
```

**依存方向**: DB → Backend Service / Schema → API Route → Frontend Types → Frontend UI（既存パターン踏襲、逆方向なし）

### System Flows（追記7）

#### クイックリクエスト作成フロー（Requirements 39.1-39.5）

```mermaid
sequenceDiagram
    participant User as ユーザー
    participant Form as EstimateRequestForm
    participant Api as POST /estimate-requests
    participant Svc as EstimateRequestService.create
    participant DB as Prisma

    User->>Form: 名前・宛先のみ入力（内訳書未選択）
    User->>Form: 「作成」ボタンクリック
    Form->>Form: validate() で name/tradingPartnerId のみ検証
    Form->>Api: { name, tradingPartnerId, itemizedStatementId: undefined }
    Api->>Api: createEstimateRequestSchema.parse()（itemizedStatementId は optional）
    Api->>Svc: create(input)
    Svc->>DB: tradingPartner 検証（既存）
    Svc->>DB: subcontractor type 確認（既存）
    alt input.itemizedStatementId が null/undefined
        Note over Svc: 内訳書検証・items 0件検証・EstimateRequestItem 自動初期化をスキップ
        Svc->>DB: estimateRequest.create({ ..., itemizedStatementId: null })
        Svc->>Svc: 監査ログ after.itemizedStatementId=null, itemCount=0
    else input.itemizedStatementId が指定
        Svc->>DB: itemizedStatement 検証（既存）
        Svc->>DB: items 0件チェック（既存）
        Svc->>DB: estimateRequest.create + estimateRequestItem.createMany
        Svc->>Svc: 監査ログ after.itemizedStatementId=値, itemCount=N
    end
    Svc-->>Api: EstimateRequestInfo（itemizedStatementId/Name は string | null）
    Api-->>Form: 201 Created
    Form->>User: 詳細画面へ遷移
```

#### 内訳書未紐付け詳細画面の表示フロー（Requirements 39.7-39.10）

```mermaid
flowchart TD
    Start[詳細画面マウント] --> Fetch[GET /estimate-requests/:id]
    Fetch --> Check{itemizedStatementId<br/>=== null?}
    Check -->|Yes| HideItem[項目選択セクション<br/>非表示]
    HideItem --> HideExcel[Excel出力ボタン<br/>非表示]
    HideExcel --> HideToggle[「内訳書を本文に含める」<br/>チェックボックス非表示]
    HideToggle --> ShowDash[「参照内訳書」表示行に「-」]
    ShowDash --> ShowMethod[見積依頼方法ラジオ＋保存ボタン<br/>表示維持]
    ShowMethod --> ShowReceived[受領見積書セクション<br/>表示維持]
    Check -->|No| Existing[既存挙動<br/>すべてのセクションを表示]
    Existing --> ShowReceived
```

### Requirements Traceability（追記7）

| Requirement | Summary | Components | Interfaces | Flows |
|-------------|---------|------------|------------|-------|
| 39.1 | 内訳書選択フィールドを任意項目化 | EstimateRequestForm | validate (内訳書必須チェック削除), required属性削除 | クイックリクエスト作成フロー |
| 39.2 | 内訳書未選択での保存→詳細画面遷移 | EstimateRequestForm, EstimateRequestService.create | createEstimateRequestSchema.itemizedStatementId.optional, create 内訳書なしブランチ | クイックリクエスト作成フロー |
| 39.3 | 内訳書選択時は従来通り | EstimateRequestService.create | create 内訳書ありブランチ（既存維持） | クイックリクエスト作成フロー |
| 39.4 | データモデル NULL 許容 | EstimateRequest model | Prisma `itemizedStatementId String?`, migration `DROP NOT NULL` | - |
| 39.5 | 内訳書未登録時のメッセージ「（任意）」付与＋保存許可 | EstimateRequestForm | hasNoItemizedStatements の disabled 連動を解除 | クイックリクエスト作成フロー |
| 39.6 | 一覧の参照内訳書名列に「-」表示 | EstimateRequestListPage | `request.itemizedStatementName ?? '-'` レンダリング | - |
| 39.7 | 詳細画面の項目選択セクション非表示 | EstimateRequestDetailPage | `itemizedStatementId === null` ガード | 内訳書未紐付け詳細画面の表示フロー |
| 39.8 | 「本文に含める」「Excel出力」非表示 | EstimateRequestDetailPage, EstimateRequestTextPanel, ExcelExportButton | `itemizedStatementId === null` ガード | 内訳書未紐付け詳細画面の表示フロー |
| 39.9 | 本文【内容】が「添付内訳書の通り」固定（Req 6 AC 9 と同等） | EstimateRequestTextService.generateEmailBody/generateFaxBody, EstimateRequestService.update | `includeBreakdownInBody && itemizedStatement !== null` ガード（実装現状: 該当時セクション省略）／update() の `includeBreakdownInBody` 強制 false 正規化（design review Issue 1）。**2026-10-01 の再実測（Task 93.1、コミット `b85e9833` に同タスクの変更を載せた作業ツリー）**: 該当時は【内容】に「添付内訳書の通り」を置く（セクション省略ではない） | クイックリクエスト作成フロー |
| 39.10 | 見積依頼方法・保存ボタン利用可能 | EstimateRequestDetailPage, EstimateRequestService.update | 既存の updateEstimateRequestSchema（method/name のみ）を継続利用 | - |
| 39.11 | 受領見積書セクション利用可 | EstimateRequestDetailPage（受領見積書セクション部分） | 既存リレーション・既存 UI 変更なし | - |
| 39.12 | 既存（内訳書あり）見積依頼の挙動・データ・表示無変更 | 全コンポーネント | nullable 分岐を「null の場合のみ追加挙動」として閉じる | - |

### Components and Interfaces - 改訂（Requirement 39）

| Component | Domain/Layer | Intent | Req Coverage | Key Dependencies | Contracts |
|-----------|--------------|--------|--------------|------------------|-----------|
| EstimateRequest model（改訂） | Backend/Data | `itemizedStatementId` を nullable 化 | 39.4, 39.12 | Prisma 7 (P0) | State |
| createEstimateRequestSchema（改訂） | Backend/Schema | `itemizedStatementId` optional 化 | 39.1, 39.2 | Zod 4 (P0) | API |
| EstimateRequestService（改訂2） | Backend/Service | クイックリクエスト分岐（内訳書検証・項目自動初期化スキップ）と監査ログ nullable 化 | 39.2, 39.3, 39.4, 39.12 | EstimateRequest model (P0), auditLogService (P0) | Service |
| EstimateRequestTextService（改訂） | Backend/Service | 内訳書 null セーフ化と本文生成ガード | 39.9 | EstimateRequest model (P0) | Service |
| EstimateRequest routes（改訂） | Backend/Route | OpenAPI required リスト更新と req body 型反映 | 39.1, 39.2, 39.4 | createEstimateRequestSchema (P0), EstimateRequestService (P0) | API |
| EstimateRequestInfo / CreateEstimateRequestInput types（改訂） | Frontend/Types | nullable 化を FE 型に伝搬 | 39.4, 39.12 | - | State |
| EstimateRequestForm（改訂2） | Frontend/UI | 内訳書必須化を解除（マーカー・validate・disabled） | 39.1, 39.2, 39.5 | EstimateRequestInfo type (P0) | State |
| EstimateRequestListPage（改訂） | Frontend/UI | 参照内訳書名の「-」フォールバック | 39.6, 39.12 | EstimateRequestInfo type (P0) | State |
| EstimateRequestDetailPage（改訂） | Frontend/UI | 内訳書未紐付け時の項目選択／Excel／本文オプション／参照内訳書表示の条件レンダリング | 39.7, 39.8, 39.10, 39.11, 39.12 | ItemSelectionPanel, ExcelExportButton, EstimateRequestTextPanel (各 P0) | State |
| EstimateRequestTextPanel（改訂） | Frontend/UI | 「内訳書を本文に含める」チェックを内訳書ありの時のみ表示 | 39.8 | EstimateRequestInfo type (P0) | State |
| EstimateRequestEditPage（改訂） | Frontend/UI | 内訳書（読み取り専用）ブロックを内訳書ありの時のみ表示 | 39.12 | EstimateRequestInfo type (P0) | State |

#### EstimateRequest model（改訂）

| Field | Detail |
|-------|--------|
| Intent | `itemizedStatementId` を `String` から `String?` に変更し、リレーション側も optional 化 |
| Requirements | 39.4, 39.12 |

**Schema 変更（差分）**

```prisma
model EstimateRequest {
  id                     String                @id @default(uuid())
  projectId              String
  tradingPartnerId       String
  itemizedStatementId    String?               // 旧: String → String? に変更（Req 39.4）
  name                   String
  method                 EstimateRequestMethod @default(EMAIL)
  status                 EstimateRequestStatus @default(BEFORE_REQUEST)
  includeBreakdownInBody Boolean               @default(false)
  createdAt              DateTime              @default(now())
  updatedAt              DateTime              @updatedAt
  deletedAt              DateTime?

  project            Project                        @relation(fields: [projectId], references: [id], onDelete: Cascade)
  tradingPartner     TradingPartner                 @relation(fields: [tradingPartnerId], references: [id])
  itemizedStatement  ItemizedStatement?             @relation(fields: [itemizedStatementId], references: [id])  // 旧: 必須 → optional に変更
  selectedItems      EstimateRequestItem[]
  receivedQuotations ReceivedQuotation[]
  statusHistory      EstimateRequestStatusHistory[]

  @@index([projectId])
  @@index([tradingPartnerId])
  @@index([status])
  @@index([deletedAt])
  @@index([createdAt])
  @@map("estimate_requests")
}
```

**Migration（新規ファイル）**: `backend/prisma/migrations/{timestamp}_make_estimate_request_itemized_statement_optional/migration.sql`

```sql
ALTER TABLE "estimate_requests"
  ALTER COLUMN "itemized_statement_id" DROP NOT NULL;
```

**Implementation Notes**
- Integration: 既存行は `itemizedStatementId` が必須の状態で投入されているため、`DROP NOT NULL` のみで追加データ変換は不要（Req 39.12）
- Migration: 既存の連番命名規則（`YYYYMMDDHHMMSS_description`）に従う。実行タイムスタンプは `npx prisma migrate dev` 生成値を採用
- Reverse migration: ロールバック時は `ALTER COLUMN ... SET NOT NULL` だが、すでに NULL 行が存在すると失敗する可能性があるため、本要件で書き戻し戦略は提供しない
- Index: `itemizedStatementId` には現在インデックスがなく、外部キー制約のみ。nullable 化後も検索パターン変更なしのためインデックス追加なし

#### createEstimateRequestSchema（改訂）

| Field | Detail |
|-------|--------|
| Intent | `itemizedStatementId` を optional 化し、空文字も許容 |
| Requirements | 39.1, 39.2 |

**Schema 変更（差分）**

```typescript
export const createEstimateRequestSchema = z.object({
  name: z.string().min(1, ...).max(200, ...).refine(...),
  tradingPartnerId: z.string().min(1, ...).regex(UUID_REGEX, ...),

  // 旧: 必須 (z.string().min(1, ...).regex(UUID_REGEX, ...))
  // 新: optional + nullable + 空文字許容（FE から '' で送信される可能性に対応）
  itemizedStatementId: z
    .string()
    .regex(UUID_REGEX, ESTIMATE_REQUEST_VALIDATION_MESSAGES.ITEMIZED_STATEMENT_ID_INVALID_UUID)
    .optional()
    .nullable()
    .or(z.literal('').transform(() => null)),

  method: z.enum(...).default('EMAIL'),
  includeBreakdownInBody: z.boolean().default(false),
});
```

**Implementation Notes**
- Validation: UUID 形式チェックは値が指定された場合のみ適用（`.optional()` により undefined 許容、`.nullable()` で null 許容、空文字は変換で null へ）
- Compatibility: 既存の `ITEMIZED_STATEMENT_ID_REQUIRED` メッセージ定数は他箇所で参照していないかを確認のうえ撤去/保持を決定（撤去推奨）
- API doc: routes 側で OpenAPI `required` から `itemizedStatementId` を削除し、説明に「省略時は内訳書未紐付けの見積依頼として作成される」を追記

#### EstimateRequestService（改訂2）

| Field | Detail |
|-------|--------|
| Intent | クイックリクエストブランチを `create()` に追加し、`EstimateRequestInfo` の nullable 化を `toEstimateRequestInfo()` 全箇所に伝搬 |
| Requirements | 39.2, 39.3, 39.4, 39.12 |

**Interface 変更**

```typescript
export interface CreateEstimateRequestInput {
  name: string;
  projectId: string;
  tradingPartnerId: string;
  itemizedStatementId?: string | null; // 旧: string（必須） → optional + nullable
  method?: EstimateRequestMethod;
  includeBreakdownInBody?: boolean;
}

export interface EstimateRequestInfo {
  id: string;
  projectId: string;
  tradingPartnerId: string;
  tradingPartnerName: string;
  itemizedStatementId: string | null;     // 旧: string → string | null
  itemizedStatementName: string | null;   // 旧: string → string | null
  name: string;
  method: EstimateRequestMethod;
  includeBreakdownInBody: boolean;
  status: EstimateRequestStatus;
  createdAt: Date;
  updatedAt: Date;
  receivedQuotationCount?: number;
}
```

**create() 分岐ロジック（差分）**

```typescript
async create(input: CreateEstimateRequestInput, actorId: string): Promise<EstimateRequestInfo> {
  return await this.prisma.$transaction(async (tx) => {
    // 1-2. 取引先・協力業者検証（既存通り、変更なし）
    // ...

    const hasItemizedStatement =
      input.itemizedStatementId !== undefined && input.itemizedStatementId !== null;

    let itemCount = 0;
    if (hasItemizedStatement) {
      // 3-4. 内訳書検証 + items 0件チェック（既存通り、ガード内に集約）
      const itemizedStatement = await tx.itemizedStatement.findUnique({ ... });
      if (!itemizedStatement || itemizedStatement.deletedAt !== null) {
        throw new ItemizedStatementNotFoundError(input.itemizedStatementId!);
      }
      if (itemizedStatement.items.length === 0) {
        throw new EmptyItemizedStatementItemsError(input.itemizedStatementId!);
      }
      itemCount = itemizedStatement.items.length;
    }

    // 5. 見積依頼の作成
    const estimateRequest = await tx.estimateRequest.create({
      data: {
        projectId: input.projectId,
        tradingPartnerId: input.tradingPartnerId,
        itemizedStatementId: hasItemizedStatement ? input.itemizedStatementId! : null,
        name: input.name.trim(),
        method: input.method ?? 'EMAIL',
        includeBreakdownInBody: hasItemizedStatement ? (input.includeBreakdownInBody ?? false) : false,
      },
      include: {
        tradingPartner: { select: { id: true, name: true } },
        itemizedStatement: { select: { id: true, name: true } }, // null 許容（Prisma の optional relation）
      },
    });

    // 6. EstimateRequestItem の自動初期化（内訳書ありの時のみ実行）
    if (hasItemizedStatement) {
      const itemsData = /* 既存のロジック */;
      await tx.estimateRequestItem.createMany({ data: itemsData });
    }

    // 7. 監査ログ（itemizedStatementId・itemCount は nullable / 0 で記録）
    await this.auditLogService.createLog({
      action: 'ESTIMATE_REQUEST_CREATED',
      actorId,
      targetType: ESTIMATE_REQUEST_TARGET_TYPE,
      targetId: estimateRequest.id,
      before: null,
      after: {
        projectId: estimateRequest.projectId,
        tradingPartnerId: estimateRequest.tradingPartnerId,
        itemizedStatementId: estimateRequest.itemizedStatementId, // string | null
        name: estimateRequest.name,
        method: estimateRequest.method,
        itemCount, // 0 または N
      },
    });

    return this.toEstimateRequestInfo(estimateRequest);
  });
}
```

**update() でのガード追加（design review Issue 1, 2026-05-08 対応）**

`create()` で確立した「内訳書なし → `includeBreakdownInBody=false` 強制」（R-39-3）の制約は `update()` でも一貫させる。`updateEstimateRequestSchema` は `includeBreakdownInBody.optional()` のため API 経由で内訳書なしの見積依頼に対し `true` を PATCH 可能だが、Service 層で対象レコードの `itemizedStatementId === null` を確認のうえ、入力 `includeBreakdownInBody` を無視（または false に正規化）する。

```typescript
// EstimateRequestService.update() 内、updateData 構築箇所（差分）
if (input.includeBreakdownInBody !== undefined) {
  // 内訳書なしの見積依頼は本文へ含めることが意味を持たないため false 強制（Req 39.9, R-39-3）
  updateData.includeBreakdownInBody =
    estimateRequest.itemizedStatementId === null ? false : input.includeBreakdownInBody;
}
```

監査ログの `before` / `after` には正規化後の値を記録する（input ではなく `updateData` ベース）。

**Implementation Notes**
- Integration: `toEstimateRequestInfo()` の戻り値で `itemizedStatementId: request.itemizedStatementId ?? null`、`itemizedStatementName: request.itemizedStatement?.name ?? null` に変更（R-39-2）
- Integration: `findById` / `findByProjectId` / `findLatestByProjectId` / `update` / `delete` の `include: { itemizedStatement: { select: ... } }` は Prisma の optional relation により null 返却が許容される。Service 側で追加の null チェックは不要（select 句のみ変更不要）
- Audit log: `delete` の `before.itemizedStatementId` も nullable 反映（既存 `select` ステートメントの結果が `string | null` になるため自動追従）
- Test impact: `backend/src/__tests__/unit/services/estimate-request.service.test.ts` で `create()` の「内訳書なし」ケース 2 件追加（保存成功＋監査ログ確認、`EstimateRequestItem` 未生成確認）。さらに `update()` のガードに対し「内訳書なしの見積依頼に `includeBreakdownInBody=true` を更新リクエスト → 永続化された値が false で監査ログも false」のテストを 1 件追加
- includeBreakdownInBody（create）: 内訳書なしで作成した見積依頼は `includeBreakdownInBody=false` で固定保存（R-39-3）。ユーザー入力の `true` は無視
- includeBreakdownInBody（update）: 上記 update() ガード参照。create と同等の制約を適用

#### EstimateRequestTextService（改訂）

| Field | Detail |
|-------|--------|
| Intent | `generateEmailBody` / `generateFaxBody` で `itemizedStatement` が null の場合に【見積対象項目】セクション生成を抑止 |
| Requirements | 39.9 |

**Body 生成ガード（差分）**

```typescript
private async getEstimateRequestWithDetails(estimateRequestId: string) {
  const request = await this.prisma.estimateRequest.findUnique({
    where: { id: estimateRequestId },
    include: {
      tradingPartner: { ... },
      itemizedStatement: { select: { id: true, name: true } }, // null 許容（Prisma optional relation）
      project: { ... },
    },
  });
  // 既存の deletedAt チェック維持
  return request;
}

private async getSelectedItems(estimateRequestId: string): Promise<SelectedItemInfo[]> {
  // 既存のまま。内訳書なしの見積依頼では EstimateRequestItem が 0 件のため空配列を返す
  // （EstimateRequestService.create で auto-init をスキップしているため自然に 0 件）
}

// generateEmailBody / generateFaxBody 内（差分）
if (request.includeBreakdownInBody && selectedItems.length > 0) { // 旧: includeBreakdownInBody のみ
  lines.push('【見積対象項目】');
  // ...
}
```

**Implementation Notes**
- Behavior: 内訳書未紐付けでは `EstimateRequestItem` が存在しない＋ `includeBreakdownInBody=false` 強制保存のため、二重ガードで【見積対象項目】セクションは確実に省略される
- 既存ドリフト: Req 6 AC 9（「添付内訳書の通り」表示）と現行実装の不一致は本要件のスコープ外（Out of Boundary）
- **2026-10-01 の再実測（Task 93.1、コミット `b85e9833` に同タスクの変更を載せた作業ツリー）**: 上の二項は追記7の時点の記述として残す。現況の本文生成は次のとおり（R-39-1 の消化）
  - 判定 `listsSelectedItems`: 「内訳書を本文に含める」がチェックされ、かつ `itemizedStatement` が null でないときだけ選択項目を並べる。内訳書未紐付けは `includeBreakdownInBody` が残っていても並べない
  - 並べないとき: 【内容】の見出しの直後に「添付内訳書の通り」を置く（Req 6 AC 9 / Req 39 AC 9。メールと FAX の両方）
  - 並べるとき: 既存の【見積対象項目】セクションをそのまま出す（見出し・行の形は変えない。Req 39 AC 12）
  - 入口の `NoItemsSelectedError` は、並べる場合に選択項目が 0 件のときだけ投げる。内訳書未紐付けの見積依頼と、紐付いていても項目を 1 件も選ばず「含めない」の見積依頼は、例外にならず本文を生成する
  - 「含める」がチェックされ項目が 0 件のときは 422 `NO_ITEMS_SELECTED` を保つ。Req 6 AC 8 は【内容】へ「チェックされた内訳書項目」を出すと定めるだけで 0 件の内容を定めず、Req 6 AC 9 の文言は未チェックのときに限られるため（Task 93.1 の判断。利用者へ報告済み）
  - **2026-10-06（Task 97.2、利用者の判断「422 維持＋案内表示」）**: backend は上の 422 `NO_ITEMS_SELECTED` を変えない。frontend の `EstimateRequestDetailPage` は見積依頼文の取得失敗の応答の `code` を判別し、`NO_ITEMS_SELECTED` のときは `EstimateRequestTextPanel` の `errorMessage` に「本文に含める項目が選択されていません。項目を選択してください」を渡す。それ以外の失敗は従来どおり汎用の「見積依頼文を取得できませんでした」を表示する
  - **2026-10-06（Task 98.1）**: `EstimateRequestDetailPage.handleItemSelectionChange` は、保存（`updateItemSelection`）と項目の再取得の後、`showTextPanel` が真なら `getEstimateRequestText` で本文を再取得する（`handleMethodChange` / `handleIncludeBreakdownChange` と同じ形。失敗は `resolveTextFetchFailure`、成功時は `textErrorMessage` を消す）。本文の再取得の失敗は保存の失敗として扱わない（4.8）。保存の失敗だけを `ItemSelectionPanel` へ伝える（4.9）
- Type safety: `request.itemizedStatement` は Prisma の optional relation として `{ id: string; name: string } | null` 型で取得され、生成関数内で参照する箇所はないため追加修正なし

#### EstimateRequestForm（改訂2）

| Field | Detail |
|-------|--------|
| Intent | 内訳書フィールドの必須化を全面解除し、validate / disabled / required マーカー / メッセージから内訳書必須前提を除去 |
| Requirements | 39.1, 39.2, 39.5 |

**Component 変更（差分）**

```typescript
// 1. 必須マーカーを削除（`itemizedStatementId` の `<label>` ブロック）
<label htmlFor="itemizedStatementId" style={styles.label}>
  内訳書 <span style={styles.helperText}>（任意）</span> {/* 旧: <span style={styles.required}>*</span> */}
</label>

// 2. select の disabled を hasNoItemizedStatements 連動から isSubmitting のみに変更
<select
  ...
  disabled={isSubmitting} // 旧: isSubmitting || hasNoItemizedStatements
  aria-required={false}   // 旧: 'true'
  ...
/>

// 3. 内訳書未登録メッセージを「（任意）」付き＋色を警告から情報トーンに変更
{hasNoItemizedStatements && (
  <div style={styles.infoMessage}> {/* 既存 emptyMessage は警告色 */}
    内訳書が登録されていません（任意）。
  </div>
)}

// 4. validate() から itemizedStatementId 必須チェックを削除
const validate = useCallback((): boolean => {
  const newErrors: FormErrors = {};
  if (!name.trim()) newErrors.name = '見積依頼名を入力してください';
  if (!tradingPartnerId) newErrors.tradingPartnerId = '宛先を選択してください';
  // 旧: itemizedStatementId 必須チェック削除
  // 内訳書が選択されている場合のみ「項目0件」エラーを残す
  if (itemizedStatementId && selectedStatement && selectedStatement.itemCount === 0) {
    newErrors.itemizedStatementId = '選択された内訳書に項目がありません';
  }
  setErrors(newErrors);
  return Object.keys(newErrors).length === 0;
}, [name, tradingPartnerId, itemizedStatementId, selectedStatement]);

// 5. 提出ボタンの disabled から hasNoItemizedStatements を除外
<button
  type="submit"
  disabled={isSubmitting || hasNoSubcontractors} // 旧: || hasNoItemizedStatements
  ...
>

// 6. 送信時に空文字を undefined に変換
const input: CreateEstimateRequestInput = {
  name: name.trim(),
  tradingPartnerId,
  itemizedStatementId: itemizedStatementId || undefined, // 旧: itemizedStatementId
};
```

**Implementation Notes**
- Visual: `infoMessage` スタイルを新規追加（既存 `emptyMessage` の警告色 `#fef3c7/#92400e` から情報色 `#eff6ff/#1e40af` へ調整）
- Accessibility: `aria-required="false"` 化と `aria-invalid` の連動も既存ロジックで自動追従
- Form behavior: 内訳書を選択 → 解除（空文字に戻す）も許可。選択された内訳書の items 0 件チェックは残す（選んだ場合は項目必須）
- Test impact: `EstimateRequestForm.test.tsx` の「必須バリデーション」テストから内訳書部分を削除し、「内訳書未選択での送信成功」「内訳書未登録時もボタン非活性にならない」のケースを追加

#### EstimateRequestListPage（改訂）

| Field | Detail |
|-------|--------|
| Intent | 一覧の参照内訳書名列で null フォールバック「-」を表示 |
| Requirements | 39.6, 39.12 |

**Implementation Notes**
- 単一行修正: `{request.itemizedStatementName ?? '-'}`（一覧の参照内訳書名セル）
- Accessibility: 表示文字列が `-` でも既存のセル構造で問題なし
- Test impact: `e2e` 側で「内訳書なしの見積依頼が一覧に表示され、参照内訳書名列が `-` であること」を 1 ケース追加

#### EstimateRequestDetailPage（改訂）

| Field | Detail |
|-------|--------|
| Intent | 内訳書未紐付け時に項目選択・Excel・本文オプション・参照内訳書セクションを条件レンダリングし、見積依頼方法・受領見積書セクションは維持 |
| Requirements | 39.7, 39.8, 39.10, 39.11, 39.12 |

**Implementation Notes**
- ガード変数: `const hasItemizedStatement = request.itemizedStatementId !== null;`
- 条件レンダリング対象（hasItemizedStatement === false で非表示）:
  - `<ItemSelectionPanel>`（項目選択セクション全体）
  - `<ExcelExportButton>`
  - 「内訳書を本文に含める」チェックボックス（`<EstimateRequestTextPanel>` 内のサブ要素 → コンポーネント側で同等のガード、本ページからは props 経由で `showIncludeBreakdownToggle={hasItemizedStatement}` を渡す）
- 表示維持対象:
  - 見積依頼方法ラジオボタン（method 変更可能）
  - 「保存」ボタン（method/name の更新は通常通り可能、Req 39.10）
  - 受領見積書セクション（Req 39.11）
  - ステータス遷移ボタン（既存挙動維持、Req 39 範囲外）
- 「参照内訳書」表示行: `{request.itemizedStatementName ?? '-'}`（詳細画面の参照内訳書セクション）
- Layout: 項目選択セクション非表示時は、レイアウト崩れを避けるため上部の見積依頼方法／保存ボタンと受領見積書セクションが詰まる形になる。既存のフルワイドレイアウト（Req 27）配下でも自然な詰まりとなり追加の調整不要

#### EstimateRequestTextPanel（改訂）

| Field | Detail |
|-------|--------|
| Intent | 「内訳書を本文に含める」チェックボックスを内訳書ありの時のみ表示 |
| Requirements | 39.8 |

**Implementation Notes**
- Props 拡張: `showIncludeBreakdownToggle?: boolean`（デフォルト `true` で後方互換）
- 親（DetailPage）から `showIncludeBreakdownToggle={hasItemizedStatement}` を渡す
- 内部実装: `{showIncludeBreakdownToggle && <Checkbox ... />}` のシンプルなガード

#### EstimateRequestEditPage（改訂）

| Field | Detail |
|-------|--------|
| Intent | 内訳書（読み取り専用）ブロックを内訳書ありの時のみ表示 |
| Requirements | 39.12 |

**Implementation Notes**
- 単一ブロックガード: `{request.itemizedStatementName !== null && <div>...</div>}`（編集画面の内訳書読み取り専用ブロック）
- 編集画面では内訳書を新規付与しない（R-39-4 で確定、Out of Boundary）

### Data Models（追記7）

#### Domain Model 影響

- **EstimateRequest**: ItemizedStatement との関連が「必須」→「任意」に変更。アグリゲートとしての整合性は `EstimateRequestItem` の存在有無で表現される（内訳書なし → `EstimateRequestItem` 0 件）
- **EstimateRequestItem**: 既存通り。内訳書なしの EstimateRequest に対しては作成されない（既存の cascade delete 整合性は `EstimateRequest` 削除時にのみ機能）
- **ItemizedStatement**: 一切の変更なし。`estimateRequests` リレーションは optional 側からの参照になるが、ItemizedStatement 単独での挙動は不変

#### API Contract 変更

- `POST /estimate-requests`（routes.ts）の OpenAPI required リスト: `itemizedStatementId` を削除。説明欄に「省略時は内訳書未紐付けの見積依頼として作成される」追記
- レスポンスの `EstimateRequestInfo.itemizedStatementId` / `itemizedStatementName`: `string` → `string | null`（破壊的変更扱いだが、既存クライアントは null セーフ実装済みであるべき。本要件で FE 側を同時更新するため整合）

### Error Handling（追記7）

- `ItemizedStatementNotFoundError`: 内訳書 ID が指定された場合のみ throw（既存）。内訳書なしブランチでは到達しない
- `EmptyItemizedStatementItemsError`: 同上。内訳書なしブランチでは到達しない
- `EstimateRequestNotFoundError` / `EstimateRequestConflictError`: 既存挙動変更なし
- 新規エラー: 追加なし
- API レスポンスの 404/422 シナリオ: 内訳書 ID 指定時のみ発生（既存と同じ）

### Testing Strategy（追記7）

#### Backend Unit Tests（追記7）

- `EstimateRequestService.create()` 内訳書なしケース:
  - 保存成功時に `itemizedStatementId=null`、`includeBreakdownInBody=false` で永続化されることの確認（Req 39.2, 39.4）
  - `EstimateRequestItem.createMany` が呼ばれないことの確認（R-39-5）
  - 監査ログ `after.itemizedStatementId=null`、`after.itemCount=0` の確認（R-39-6）
- `EstimateRequestService.create()` 内訳書ありケース（既存）: 挙動変更なしの回帰確認（Req 39.3, 39.12）
- `EstimateRequestService.update()` 内訳書なし対象に `includeBreakdownInBody=true` を渡すケース: 永続化された値が `false` に正規化され、監査ログ `after.includeBreakdownInBody=false` で記録されることの確認（Req 39.9, R-39-3, design review Issue 1）
- `EstimateRequestTextService.generate{Email,Fax}Body()`: 内訳書なし＋ `includeBreakdownInBody=false`（強制）で【見積対象項目】セクションが省略されることの確認（Req 39.9）
  - **2026-10-01 の再実測（Task 93.1、コミット `b85e9833` に同タスクの変更を載せた作業ツリー）**: 確認の内容を改めた。内訳書なしで【見積対象項目】が無いことに加え、【内容】に「添付内訳書の通り」が在ること、`generateText()` が例外にならず本文を返すことを確かめる。「含める」がチェックされ項目がある本文は全文一致で変わらないことを確かめる（Req 39.12）
- `createEstimateRequestSchema`: `itemizedStatementId` 未指定／null／空文字／UUID で各々 valid（Req 39.1）。不正な UUID 文字列のみ invalid

#### Backend Integration Tests（追記7）

- `POST /estimate-requests` ボディから `itemizedStatementId` を省略 → 201 + `itemizedStatementId=null` レスポンスの確認（Req 39.2, 39.4）
- `POST /estimate-requests` で `itemizedStatementId` を空文字送信 → 201 + null 化の確認（Req 39.1）
- 既存の `itemizedStatementId` 必須前提の 422 ケースは削除し、不正 UUID の場合のみ 422 とすることの確認

#### Frontend Component Tests（追記7）

- `EstimateRequestForm`:
  - 内訳書未選択でも「作成」ボタンが活性であることの確認（Req 39.5）
  - 内訳書未選択での送信が `itemizedStatementId: undefined` で API へ届くことの確認（Req 39.2）
  - 必須マーカー `*` が表示されないことの確認（Req 39.1）
  - 内訳書未登録時のメッセージが「（任意）」付きであることの確認（Req 39.5）
  - 内訳書を選択してから解除（空文字に戻す）→ 送信成功する確認

#### E2E Tests（追記7）

- **クイックリクエスト作成 → 詳細表示**: プロジェクト詳細から見積依頼新規作成 → 名前・宛先のみ入力（内訳書空欄）→ 「作成」→ 詳細画面で項目選択セクション・Excel 出力・「本文に含める」チェックボックスが非表示であることの確認、参照内訳書表示が「-」であることの確認、見積依頼方法ラジオと保存ボタンは表示されていることの確認、受領見積書セクションは利用可能であることの確認（Req 39.2, 39.7, 39.8, 39.10, 39.11）
- **一覧の「-」表示**: 内訳書なしの見積依頼を一覧から開く → 参照内訳書名列に「-」が表示されることの確認（Req 39.6）
- **編集画面での挙動**: 内訳書なしの見積依頼の編集画面 → 内訳書（読み取り専用）ブロックが非表示であることの確認、name/method の更新は可能であることの確認（Req 39.10, 39.12）
- **既存（内訳書あり）の回帰**: 既存の内訳書ありの見積依頼を作成 → 詳細・一覧・編集すべての画面で従来通りの表示であることの確認（Req 39.12）

### Migration Strategy（追記7）

- **DB マイグレーション**: 単一の `ALTER COLUMN ... DROP NOT NULL` を発行する純加算マイグレーション。既存行の影響なし（Req 39.12）
- **既存データ**: 既存見積依頼レコードはすべて `itemizedStatementId` が設定済みのため、本マイグレーション後も影響なし
- **デプロイ順序**: マイグレーション → バックエンド（API レスポンス nullable 化）→ フロントエンドの順で安全。フロントエンドが先行デプロイされるとサーバが旧 schema のまま 422 を返す可能性があるため、CI/CD のデプロイ順序を厳守
- **ロールバック**: ロールバック時は手動で `SET NOT NULL` を実行する必要があるが、すでに NULL 行が存在する場合は失敗する。ロールバック手順は本要件のスコープ外（運用判断）

### Security Considerations（追記7）

- 認可・認証経路に変更なし。既存のミドルウェア・JWT 検証・CSRF 保護を継続利用
- 入力バリデーション: `createEstimateRequestSchema` の UUID 形式チェックは値が指定された場合のみ適用。空文字・null・undefined の混在を Zod で正規化済み
- データ漏洩リスク: なし（nullable 化はメタデータ表現の変更のみ）

### File Structure Plan（追記7）

| Path | Status | Responsibility |
|------|--------|----------------|
| `backend/prisma/schema.prisma` | Modified | `EstimateRequest.itemizedStatementId` を `String?` 化、リレーションを optional 化 |
| `backend/prisma/migrations/{timestamp}_make_estimate_request_itemized_statement_optional/migration.sql` | New | `ALTER COLUMN itemized_statement_id DROP NOT NULL` |
| `backend/src/schemas/estimate-request.schema.ts` | Modified | `createEstimateRequestSchema.itemizedStatementId` を optional/nullable/空文字許容に変更 |
| `backend/src/services/estimate-request.service.ts` | Modified | `CreateEstimateRequestInput.itemizedStatementId?: string \| null`、`EstimateRequestInfo.itemizedStatementId / Name: string \| null`、`create()` のクイックリクエスト分岐、`toEstimateRequestInfo()` の null セーフ化 |
| `backend/src/services/estimate-request-text.service.ts` | Modified | `generate{Email,Fax}Body()` で `selectedItems.length > 0` の追加ガード |
| `backend/src/routes/estimate-requests.routes.ts` | Modified | OpenAPI required から `itemizedStatementId` を削除、説明追記 |
| `frontend/src/types/estimate-request.types.ts` | Modified | `EstimateRequestInfo.itemizedStatementId / Name: string \| null`、`CreateEstimateRequestInput.itemizedStatementId?: string` |
| `frontend/src/components/estimate-request/EstimateRequestForm.tsx` | Modified | 必須マーカー削除、validate 内 itemizedStatementId 必須チェック削除、disabled 連動解除、メッセージ調整、送信時 undefined 変換 |
| `frontend/src/pages/EstimateRequestListPage.tsx` | Modified | 参照内訳書名列に `?? '-'` フォールバック |
| `frontend/src/pages/EstimateRequestDetailPage.tsx` | Modified | `hasItemizedStatement` ガードで項目選択／Excel／参照内訳書／本文含めるチェックを条件レンダリング |
| `frontend/src/components/estimate-request/EstimateRequestTextPanel.tsx` | Modified | `showIncludeBreakdownToggle` props 追加、チェックボックス条件レンダリング |
| `frontend/src/pages/EstimateRequestEditPage.tsx` | Modified | 内訳書（読み取り専用）ブロックを `itemizedStatementName !== null` 時のみ表示 |
| `backend/src/__tests__/integration/estimate-request.api.integration.test.ts` | Modified | 内訳書なしでの作成（201）ケース追加、必須前提 422 ケースを削除 |
| `backend/src/__tests__/unit/services/estimate-request.service.test.ts` | Modified | `create()` の内訳書なしケース、監査ログ確認、`EstimateRequestItem` 未生成確認のテスト追加 |
| `frontend/src/components/estimate-request/EstimateRequestForm.test.tsx` | Modified | 必須バリデーションから内訳書部分を削除、内訳書なし送信成功テスト追加 |
| `e2e/specs/estimate-requests/estimate-request-e2e.spec.ts` | Modified | クイックリクエスト作成→詳細表示、一覧の「-」、編集画面の挙動、既存回帰の各 spec 追加・更新 |

### Open Questions / Risks（追記7）

- **R-39-1（既存ドリフト）**: Req 6 AC 9 と現行実装の不一致は本要件のスコープ外として持ち越す。Req 39 AC 9 は「内訳書未紐付け時に【見積対象項目】セクションを省略する」と読み替え、実装は `selectedItems.length > 0 && includeBreakdownInBody` ガードで統一。後段で Req 6 AC 9 を実装と整合させる場合は別タスクで `EstimateRequestTextService` の追補設計が必要
  - **2026-10-01 の再実測（Task 93.1、コミット `b85e9833` に同タスクの変更を載せた作業ツリー）**: **消化済み**。上の行は追記7の時点の判断として残す。利用者が 2026-10-01 に消化を決め、Task 93.1 が `EstimateRequestTextService` の本文生成を改めた（現況の振る舞いは `#### EstimateRequestTextService（改訂）` の Implementation Notes に並べた）。消化前の測定は `grep -rn '添付内訳書の通り' backend/src frontend/src` の当たりが 0 件（Task 93 の起票、2026-09-02・コミット `5176ee4`）。消化後の同じコマンドの当たりは 21 件（うち `backend/src/services/estimate-request-text.service.ts` が 6 件、残る 15 件は同サービスの単体テスト）。E2E は REQ-6.9 の test が本文に「添付内訳書の通り」が在ることを照合し、REQ-39.9 を名乗る test を独立させた。`scripts/criterion-literal-adjudication.json` の 6.9・39.9 の裁定は取り下げた
- **デプロイ順序**: BE 先行 → FE の順を厳守（FE 先行だと旧 BE の 422 で作成失敗）
- **既存 E2E 環境のデータ依存**: 既存の `estimate-request-e2e.spec.ts` の前提データに「内訳書必須」が組まれている場合、テストデータ整備（fixtures）も併せて更新が必要

---

## OCRセクション折りたたみ機能 - 設計追記（Requirement 40）

### Overview（追記8）

受領見積書登録/編集ダイアログ（`ReceivedQuotationForm`）の OCR セクション（OCR/データパースのアクションエリア）を、セクションヘッダのクリックまたはキーボード操作で折りたたみ可能にする。デフォルトは展開状態、永続化なし（ダイアログを閉じて再度開くと展開状態に戻る）。折りたたみ中も OCR 処理および抽出結果は内部状態として保持し、再展開時に表示される。

本追記は Requirement 40 の 17 件の Acceptance Criteria を満たす設計を定義する。

### Goals（追記8）

- ダイアログ内の縦方向スペースを節約し、明細行編集に集中できる UI を提供する
- 既存の OCR 処理（Requirement 13/16/17/19/20/23/24）と既存のダイアログ機能（Requirement 31-38）に対して挙動を変更しない
- セクションヘッダにアクセシビリティ標準（`<button>` ベース、`aria-expanded`、`aria-controls`、キーボード操作）を適用する

### Non-Goals（追記8）

- 折りたたみ状態の永続化（localStorage 等）— Req 40 AC 10 で明示的に対象外
- 共通 `CollapsibleSection` コンポーネントの抽出— 現状他に折りたたみ要件がないため過剰設計を避ける（R-40-3）
- 折りたたみ機能を本要件以外のセクション（項目選択、選択状況、受領見積書一覧、ファイルプレビュー等）へ適用すること
- OCR エンジン側（`OcrDataExtractor` の内部処理、Tesseract.js / Claude Vision / pdfjs-dist 処理パイプライン）への変更
- 折りたたみ状態をサーバーへ送信／DB へ保存すること

### Boundary Commitments（追記8）

#### このスペックが所有するもの

- `ReceivedQuotationForm.tsx` 内の OCR セクションラッパー（`styles.ocrSection`）に対するセクションヘッダ要素の追加
- `ReceivedQuotationForm.tsx` のローカル state `isOcrSectionExpanded: boolean`（初期値 `true`）と setter
- セクションヘッダ用の新規 styles（`ocrSectionHeader`, `ocrSectionTitle`, `ocrSectionChevron`, `ocrSectionHeaderFocus`）
- OCR セクション本体ラッパーへの表示制御（`hidden` HTML 属性）の適用
- `ChevronIcon` ローカルコンポーネント（`EstimateItemTable.tsx` のパターンを踏襲）

#### スコープ外（Out of Boundary）

- `OcrDataExtractor` コンポーネント本体および内部 state（`status`, `progress`, `extractedText`, `parsedLineItems`, `errorMessage`, `importCompleted`, `usedClaudeVision`, `fallbackActivated`, `fallbackReason`）
- `FileInlinePreview`（PDF プレビューの拡大縮小・縦幅リサイズ等）
- 明細行エディタ（`LineItemEditor`、項目選択からの転記、上下移動、削除）
- バックエンド API・データモデル・Prisma スキーマ
- 共通コンポーネント（`frontend/src/components/common/` 配下）への新規ファイル追加
- 他のダイアログ・他の画面（一覧、詳細、新規作成、編集ページ）の UI 変更
- 受領見積書 1 件あたりの NET 金額（Req 33-34）、明細行並び順（Req 37）等の既存機能

#### 許容される依存

- `react`（既存）— `useState` のみ追加利用
- 既存の `ReceivedQuotationForm` のローカル state / props / handler — 読み取り専用で参照（変更しない）
- 既存の `OcrDataExtractor`（遅延ロード経由）— props および呼び出し方を変更しない

#### 再評価が必要なトリガー（Revalidation Triggers）

- 折りたたみ状態を永続化する要求が将来追加された場合（Req 40 AC 10 を改訂）
- 他セクションに折りたたみ機能を展開する要求が追加された場合（共通 `CollapsibleSection` 抽出の Build vs Adopt 判断を再評価）
- `OcrDataExtractor` の内部 state 設計が変更され、外部 state によって OCR 進行・結果を保持できるようになった場合（unmount/remount 戦略を再評価）
- セッション切れ時の編集状態保護（Req 38 AC 5）の保持対象に折りたたみ状態を含める要求が追加された場合

### Design Review Outcomes（追記8）

design review (2026-05-11, kiro-validate-design) で Critical Issue 1 件を確認し対応を確定:

- **Critical Issue 1（Req 40 AC 16 フォーカス視覚化の OS 依存性）**: ユーザー選択 (a) により、`useState<boolean> isOcrHeaderFocused` + `onFocus`/`onBlur` ハンドラ + 明示的な `styles.ocrSectionHeaderFocus`（`outline` / `boxShadow`）の inline style マージ方式を採用。本セクション以降の State Management / Handlers / JSX 変更例 / Styles 追加 / Testing Strategy / File Structure Plan / Open Questions に反映済み

### Architecture（追記8）

#### コンポーネント構造（変更後）

```mermaid
graph TB
    ReceivedQuotationForm --> OcrSectionWrapper
    OcrSectionWrapper --> OcrSectionHeader
    OcrSectionWrapper --> OcrSectionBody
    OcrSectionHeader --> ChevronIcon
    OcrSectionHeader --> TitleLabel
    OcrSectionBody --> OcrDataExtractor
```

- `OcrSectionWrapper`: 既存の `styles.ocrSection` div を継続利用。条件レンダリングは従来通り（`selectedFile` または `existingFilePreviewUrl` 存在時のみ描画）
- `OcrSectionHeader`: 新規追加の `<button type="button">` 要素。クリック / Enter / Space で `isOcrSectionExpanded` をトグル
- `OcrSectionBody`: 既存の `<Suspense>` + `<OcrDataExtractor>` を `<div>` でラップし、`hidden={!isOcrSectionExpanded}` を付与

#### 折りたたみ実装方式（R-40-1 確定）

- **採用**: `hidden` HTML 属性（`<div hidden={!isOcrSectionExpanded}>...</div>`）
- **理由**:
  - 標準仕様により `display: none` と等価な視覚的非表示を提供
  - Tab フォーカス順から要素が外れるため、ダイアログ全体のキーボードナビゲーション（Tab）と整合
  - ARIA 上「隠す意図」が明確で、`aria-controls` で参照される対象として適切
  - DOM ツリーには残るため `OcrDataExtractor` は unmount されず、内部 state（OCR 進行・結果）が保持される（Req 40 AC 11/12 の必須制約）
- **代替案却下**:
  - `display: none` を直接 style で指定 — `hidden` 属性のほうが意図が宣言的
  - `visibility: hidden` — 領域確保によりレイアウト崩れの懸念
  - 条件レンダリング（`isOcrSectionExpanded && <OcrDataExtractor />`）— **不採用**。OcrDataExtractor が unmount されて OCR 処理と抽出結果が失われるため Req 40 AC 11/12 違反

#### アクセシビリティ実装（R-40-2 確定）

- **採用**: `<button type="button">` ベースのセクションヘッダ
- **理由**:
  - ブラウザ標準でクリック・Enter・Space キーの操作を自動受理（Req 40 AC 4-5）
  - スクリーンリーダー対応（role="button" 暗黙）
  - フォーカス状態の視覚化は **`useState<boolean>` ベースのフォーカス state**（`onFocus`/`onBlur` で切り替え）でインライン style に明示的な `outline` / `boxShadow` を適用する方式を採用（design review 2026-05-11 Critical Issue 1 対応、Req 40 AC 16）。OS デフォルトのフォーカスリングは環境依存（ブラウザ・OS テーマ・アクセシビリティ設定）でテストでも検証困難なため不採用
  - 既存パターン（`EstimateItemTable.tsx`）と整合
- **属性**:
  - `aria-expanded={isOcrSectionExpanded}` — トグル状態を明示
  - `aria-controls="received-quotation-ocr-section-body"` — 関連付ける body 要素の id を参照
  - `aria-label`（または可視ラベル）— セクションの目的を明示

#### ChevronIcon ローカル定義（R-40-3 確定）

`EstimateItemTable.tsx` の `ChevronIcon` パターンを `ReceivedQuotationForm.tsx` 内にローカル定義する。

```typescript
function OcrChevronIcon({ isExpanded }: { isExpanded: boolean }): JSX.Element {
  // 既存 EstimateItemTable.tsx の ChevronIcon と同等の SVG / span 表現
  // transform: rotate で 0deg ↔ 90deg を切り替え
}
```

共通化は本要件のスコープ外（Boundary）。共通 `CollapsibleSection` 抽出は Revalidation Triggers の条件成立時に再検討。

#### ヘッダラベル文言（R-40-4 確定）

- **採用**: `OCR / データパース`
- **理由**: ファイル種別（PDF/画像 → OCR、Excel → データパース）どちらも内包する汎用文言。既存 Req 13 AC 5-6、Req 16 AC 1/7 の用語と整合

#### State 管理

- 新規 state: `const [isOcrSectionExpanded, setIsOcrSectionExpanded] = useState<boolean>(true);`
- 配置: `ReceivedQuotationForm.tsx` の他のローカル state（コンポーネント本体先頭の `useState` 群）と同じスコープ
- 初期値: `true`（Req 40 AC 8-9）
- リセット契機: ダイアログ unmount 時（ダイアログを閉じて再度開くと初期値に戻る、Req 40 AC 10）
- セッション切れ時の保護: 不要（ダイアログが unmount されない限り state は保持される、Req 40 Revalidation Triggers / R-40-5 確定）

#### イベントハンドラ

```typescript
const handleToggleOcrSection = useCallback(() => {
  setIsOcrSectionExpanded((prev) => !prev);
}, []);
```

- `onClick` で呼び出し（Req 40 AC 4）
- `<button>` 要素なので Enter/Space は標準で `click` イベントを発火（Req 40 AC 5）
- `isProcessing` 等で `disabled` 化しない（Req 40 AC 13 — 処理中/完了/失敗いずれでも操作許可）

### Requirements Traceability（追記8）

| Requirement | Summary | Components | Interfaces | Flows |
|-------------|---------|------------|------------|-------|
| 40.1 | 登録ダイアログのヘッダ表示 | `ReceivedQuotationForm` | `OcrSectionHeader` JSX | OCR セクション描画 |
| 40.2 | 編集ダイアログのヘッダ表示 | `ReceivedQuotationForm` | `OcrSectionHeader` JSX | 同上（編集モード分岐内） |
| 40.3 | ラベル + 視覚的指示子 | `OcrChevronIcon` (local) | `<span>OCR / データパース</span>` + `<OcrChevronIcon isExpanded={...} />` | — |
| 40.4 | クリックトグル | `ReceivedQuotationForm` | `handleToggleOcrSection` onClick | — |
| 40.5 | キーボード操作 | `ReceivedQuotationForm` | `<button type="button">` 標準動作 | — |
| 40.6 | 展開状態の本体表示 | `ReceivedQuotationForm` | `<div hidden={!isOcrSectionExpanded}>` | — |
| 40.7 | 折りたたみ状態の本体非表示 | `ReceivedQuotationForm` | 同上 | — |
| 40.8 | 登録初期展開 | `ReceivedQuotationForm` | `useState<boolean>(true)` | ダイアログ open |
| 40.9 | 編集初期展開 | `ReceivedQuotationForm` | 同上 | ダイアログ open |
| 40.10 | 非永続化 | `ReceivedQuotationForm` | state リセットは unmount 任せ。localStorage 等を使わない | ダイアログ close → open |
| 40.11 | 折りたたみ中 OCR 処理継続 | `ReceivedQuotationForm` | `hidden` 属性で unmount 回避。`OcrDataExtractor` 内部 state 維持 | OCR 進行中の折りたたみ |
| 40.12 | 抽出結果の内部保持 | `OcrDataExtractor`（既存） | 内部 state 継続 | 折りたたみ→再展開 |
| 40.13 | 処理中/完了/失敗いずれでも操作可 | `ReceivedQuotationForm` | `<button>` を disabled にしない | — |
| 40.14 | 表示条件未成立時の非表示 | `ReceivedQuotationForm` | 既存の `selectedFile` / `existingFilePreviewUrl` 条件レンダリング継承 | — |
| 40.15 | 全ファイル種別対応 | `ReceivedQuotationForm` | MIME 分岐なし | — |
| 40.16 | フォーカス時の視覚的明示 | `ReceivedQuotationForm`, `styles.ocrSectionHeaderFocus` | `useState isOcrHeaderFocused` + `onFocus`/`onBlur` ハンドラ + `styles.ocrSectionHeaderFocus`（`outline`/`boxShadow`）の inline style マージ | — |
| 40.17 | 既存機能への非影響 | `ReceivedQuotationForm` | OcrDataExtractor props/呼び出し変更なし、保存 handler 変更なし | — |

### Components and Interfaces - 改訂（Requirement 40）

#### ReceivedQuotationForm - 改訂5（OCRセクション折りたたみ）

**Intent**: 既存の OCR セクションラッパーにセクションヘッダを追加し、ローカル state でトグル可能にする。

**Requirements**: 40.1〜40.17

**Dependencies**: なし（既存 import で十分）

##### State Management（追記）

```typescript
// 既存 state 群の末尾に追加
const [isOcrSectionExpanded, setIsOcrSectionExpanded] = useState<boolean>(true);
const [isOcrHeaderFocused, setIsOcrHeaderFocused] = useState<boolean>(false);
```

**Notes**:
- `isOcrSectionExpanded` の初期値 `true` は Req 40 AC 8/9 を満たす
- ダイアログを閉じて再オープンすると `ReceivedQuotationForm` が unmount→remount されるため自動的に初期値に戻る（Req 40 AC 10）
- `isOcrHeaderFocused` は Req 40 AC 16（フォーカス時の視覚的明示）を OS 非依存・テスト検証可能な形で達成するための補助 state（design review 2026-05-11 Critical Issue 1 対応）
- 既存の保存ハンドラ・スナップショット比較・未保存変更ガード・セッション保護フローには関与させない（Req 40 AC 17）

##### Handlers（追記）

```typescript
const handleToggleOcrSection = useCallback(() => {
  setIsOcrSectionExpanded((prev) => !prev);
}, []);

const handleOcrHeaderFocus = useCallback(() => {
  setIsOcrHeaderFocused(true);
}, []);

const handleOcrHeaderBlur = useCallback(() => {
  setIsOcrHeaderFocused(false);
}, []);
```

##### JSX 変更（既存 OCR セクションラッパー）

変更前（`ReceivedQuotationForm.tsx` 付近、模式表現）:

```tsx
{showOcrCondition && (
  <div style={styles.ocrSection}>
    <Suspense fallback={...}>
      <OcrDataExtractor ... />
    </Suspense>
  </div>
)}
```

変更後:

```tsx
{showOcrCondition && (
  <div style={styles.ocrSection}>
    <button
      type="button"
      onClick={handleToggleOcrSection}
      onFocus={handleOcrHeaderFocus}
      onBlur={handleOcrHeaderBlur}
      aria-expanded={isOcrSectionExpanded}
      aria-controls="received-quotation-ocr-section-body"
      style={{
        ...styles.ocrSectionHeader,
        ...(isOcrHeaderFocused ? styles.ocrSectionHeaderFocus : {}),
      }}
    >
      <OcrChevronIcon isExpanded={isOcrSectionExpanded} />
      <span style={styles.ocrSectionTitle}>OCR / データパース</span>
    </button>
    <div
      id="received-quotation-ocr-section-body"
      hidden={!isOcrSectionExpanded}
    >
      <Suspense fallback={...}>
        <OcrDataExtractor ... />
      </Suspense>
    </div>
  </div>
)}
```

**Notes**:
- `showOcrCondition` は既存の `selectedFile ? ... : (mode === 'edit' && existingFileName && !removeFile && existingFilePreviewUrl)` を参照する条件
- 登録時と編集時の両分岐に **同じヘッダ構造** を適用する（Req 40 AC 1/2）
- `<div id="received-quotation-ocr-section-body">` の `id` は `aria-controls` の参照先として固定
- `hidden` 属性により `OcrDataExtractor` は DOM に残るが視覚的に非表示。内部 state（OCR 進行・結果）は維持される（Req 40 AC 11/12）
- `OcrDataExtractor` の props（`file` / `onImportLineItems` / `fileUrl` / `fileMimeType` / `autoStart`）は **一切変更しない**（Req 40 AC 17）

##### Styles 追加

```typescript
// 既存 styles オブジェクトの ocrSection 周辺に追加
ocrSectionHeader: {
  display: 'flex',
  alignItems: 'center',
  gap: '8px',
  padding: '8px 12px',
  width: '100%',
  background: 'transparent',
  border: 'none',
  borderRadius: '4px',
  cursor: 'pointer',
  fontSize: '14px',
  fontWeight: 600,
  color: '#374151',
  textAlign: 'left',
} as React.CSSProperties,
ocrSectionTitle: {
  fontSize: '14px',
  fontWeight: 600,
  color: '#374151',
} as React.CSSProperties,
ocrSectionChevron: {
  transition: 'transform 150ms ease',
} as React.CSSProperties,
ocrSectionHeaderFocus: {
  outline: '2px solid #2563eb',
  outlineOffset: '2px',
  boxShadow: '0 0 0 4px rgba(37, 99, 235, 0.2)',
} as React.CSSProperties,
```

- フォーカス時の視覚化は `useState isOcrHeaderFocused` + `onFocus`/`onBlur` で `ocrSectionHeaderFocus` を inline style マージする方式を採用（design review 2026-05-11 Critical Issue 1 対応、Req 40 AC 16）。OS デフォルトのフォーカスリングではなく **明示的な `outline` / `boxShadow`** をプロジェクトのデザイントークン色（青系 `#2563eb`）で表示し、テストでも `style` プロパティ経由で assertion 可能
- `cursor: 'pointer'` でホバー時の操作可能性を明示（Req 40 AC 16）
- 既存の `ocrSection` style は変更しない

##### OcrChevronIcon ローカル定義

```typescript
function OcrChevronIcon({ isExpanded }: { isExpanded: boolean }): JSX.Element {
  return (
    <span
      style={{
        display: 'inline-block',
        width: '12px',
        height: '12px',
        transform: isExpanded ? 'rotate(90deg)' : 'rotate(0deg)',
        transition: 'transform 150ms ease',
        userSelect: 'none',
      }}
      aria-hidden="true"
    >
      ▶
    </span>
  );
}
```

- `aria-hidden="true"` で支援技術には冗長表現として読み上げさせない（aria-expanded で状態は伝わる）
- SVG ではなく `▶` 文字を採用し、依存とビルドサイズを最小化（既存 EstimateItemTable.tsx の方針と一致）

##### Implementation Notes

- **Integration**: 既存 `OcrDataExtractor` の props は変更しない。`file`, `fileUrl`, `fileMimeType`, `autoStart`, `onImportLineItems` の渡し方は現行コードそのまま
- **Validation Hooks**: なし（フォームバリデーション・送信ペイロードに影響しない）
- **Open Questions / Risks**:
  - フォーカス時の視覚化は `useState isOcrHeaderFocused` ベースで `outline` / `boxShadow` を inline style として明示的に適用する方式を採用（design review 2026-05-11 Critical Issue 1 対応）。OS デフォルトのフォーカスリング依存は不採用（環境依存・テスト検証困難のため）
  - 折りたたみ中の OCR 完了通知（toast 等）が現状存在しないため、ユーザーが折りたたみ中に処理完了を視認できない可能性がある — 既存挙動（OCR 完了通知は抽出結果テキストの出現のみ）を維持しスコープ外とする

### Data Models（追記8）

- 変更なし。本要件は UI 状態（クライアントローカル）のみで完結し、DB スキーマ・API ペイロード・型定義に影響しない

### Testing Strategy（追記8）

#### Frontend Unit Tests（追記8）

`frontend/src/components/estimate-requests/ReceivedQuotationForm.test.tsx` にテストケース追加（R-40-6 確定）:

1. **初期展開**: ダイアログを開いた直後、OCR セクション本体（`OcrDataExtractor` のラッパー）が表示されていることを検証。`aria-expanded="true"` を検証
2. **クリックで折りたたみ**: セクションヘッダ（`<button>`）をクリック後、本体ラッパーが `hidden` 属性を持つこと、`aria-expanded="false"` であることを検証
3. **再クリックで再展開**: 折りたたみ後にもう一度クリックし、`hidden` が外れて `aria-expanded="true"` に戻ることを検証
4. **キーボード（Enter）でトグル**: ヘッダにフォーカスして Enter を押下し、トグルが発火することを検証
5. **キーボード（Space）でトグル**: 同上、Space で発火することを検証
6. **OCRセクションのDOM保持**: 折りたたみ状態でも `OcrDataExtractor` の DOM ノードが残っていることを検証（unmount されないこと）
7. **登録/編集両モードでヘッダ表示**: `mode="create"` と `mode="edit"` の両方でヘッダ要素が描画されることを検証
8. **ファイル未アップロード時はヘッダ非表示**: `selectedFile === null && (mode === 'create' || existingFileName === null)` のとき、ヘッダ要素が DOM に存在しないことを検証
9. **再オープン時に展開状態に戻る**: コンポーネント unmount → remount でデフォルトに戻ることを検証
10. **フォーカス時の視覚的明示**: セクションヘッダに `focus()` を発火後、要素の `style.outline`（または `style` プロパティ）に `styles.ocrSectionHeaderFocus` のスタイル値（`outline: '2px solid #2563eb'` 等）が反映されていることを検証。`blur()` 後にフォーカス style が解除されることも検証（Req 40 AC 16、design review Critical Issue 1 対応）

#### Frontend E2E Tests（追記8）

`e2e/specs/estimate-requests/received-quotation-dialog-improvements-e2e.spec.ts` にシナリオ追加（R-40-6 確定）:

1. **抽出結果保持テスト**: 受領見積書登録ダイアログを開く → PDF をアップロード → OCR 完了を待機 → 抽出結果テキストが表示されることを確認 → セクションヘッダをクリックして折りたたみ → 再度クリックして展開 → 抽出結果テキストが再表示されることを検証（Req 40 AC 11/12）
2. **再オープン時のデフォルト復帰**: 折りたたみ状態でダイアログを閉じる → 同じ受領見積書を再度開く → OCR セクションが展開状態であることを検証（Req 40 AC 10）

#### Backend Tests

- 変更なし（DB スキーマ・API 影響なし）

### Migration Strategy（追記8）

- DB マイグレーションなし
- API バージョニング不要
- ロールアウト: フロントエンドのリリースのみで完結。後方互換性の懸念なし
- ロールバック: 単一ファイルの変更のため、Revert で即時ロールバック可能

### Security Considerations（追記8）

- 認証経路に変更なし
- 入力バリデーション影響なし（折りたたみ state は送信ペイロードに含まない）
- XSS リスク: `OcrChevronIcon` の `▶` 文字は静的、ヘッダラベルも静的、`aria-controls` の id も静的。動的内容を innerHTML で挿入しない
- セッション切れ時の保護: Req 38 のフローに変更なし（折りたたみ state はクライアントローカル UI 状態のため、保存・再認証・編集状態保持に関与しない）

### Performance & Scalability（追記8）

- 描画コスト: `<button>` 1 個 + `<span>` 1 個 + `<div hidden>` 1 個の追加のみ。レンダリング負荷は無視できる
- メモリ: state 1 個（boolean）と handler 1 個（useCallback）追加のみ
- 折りたたみ中のリソース利用: `OcrDataExtractor` は DOM に残るが、CSS により非表示。OCR 処理（Web Worker / Claude API / pdfjs-dist）は折りたたみ状態の影響を受けない（Req 40 AC 11）

### File Structure Plan（追記8）

| Path | Status | Responsibility |
|------|--------|----------------|
| `frontend/src/components/estimate-requests/ReceivedQuotationForm.tsx` | Modified | (1) state `isOcrSectionExpanded` および `isOcrHeaderFocused` と setter を追加、(2) handler `handleToggleOcrSection` / `handleOcrHeaderFocus` / `handleOcrHeaderBlur` を追加、(3) ローカル関数 `OcrChevronIcon` を追加、(4) OCR セクションラッパーに `<button>` ヘッダ要素（`onFocus`/`onBlur` 付き）と body ラッパー (`<div hidden>`) を追加、(5) styles に `ocrSectionHeader` / `ocrSectionTitle` / `ocrSectionChevron` / `ocrSectionHeaderFocus` を追加。登録/編集の両 OCR セクション分岐に同じ変更を適用（design review 2026-05-11 Critical Issue 1 対応でフォーカス state を追加） |
| `frontend/src/components/estimate-requests/ReceivedQuotationForm.test.tsx` | Modified | Testing Strategy §1 の Unit Tests 10 ケース追加（初期展開／クリック・Enter・Space トグル／DOM 保持／登録&編集両モード／ファイル未存在時の非表示／再オープン時のデフォルト復帰／フォーカス時の視覚的明示） |
| `e2e/specs/estimate-requests/received-quotation-dialog-improvements-e2e.spec.ts` | Modified | Testing Strategy §2 の E2E シナリオ 2 件追加 |

### Open Questions / Risks（追記8）

- **R-40-5 確認結果**: Req 38 AC 5（セッション切れ時の編集状態保護）の保持対象に `isOcrSectionExpanded` を含めなくても問題ない。ダイアログが unmount されない限り state は React により保持されるため、再認証成功後の状態保持は自動的に成立する
- **focus-visible 表現**: ~~インライン style では `:focus-visible` 疑似クラスを直接書けない。実装で OS デフォルトのフォーカスリング（ブラウザ標準）を採用し、Req 40 AC 16 はそれで満たすと判断~~ → design review 2026-05-11 Critical Issue 1 対応により方針確定: `useState<boolean> isOcrHeaderFocused` + `onFocus`/`onBlur` ハンドラで `styles.ocrSectionHeaderFocus`（明示的な `outline` / `boxShadow`）を inline style マージする方式を採用。OS 非依存かつテスト検証可能（要素の `style` プロパティで assertion 可）
- **折りたたみ中の完了通知**: OCR 完了は現状抽出結果テキストの出現でしか視認できない。折りたたみ中にユーザーが処理完了に気づきにくい点は既存挙動を維持しスコープ外とする
- **依存性のリスク**: なし。新規ライブラリ・新規 API・新規 DB マイグレーションは一切なし

## 見積依頼文のメーラーワンクリック転記 - 設計追記（Requirement 41）

### Overview（追記9）

見積依頼文表示パネル（`EstimateRequestTextPanel`）に「メールで開く」（OS 既定メーラー起動）と「Gmail で開く」（ブラウザ版 Gmail の新規作成画面起動）の 2 ボタンを追加する。クリック時に、既に取得済みの見積依頼文（宛先 `recipient` / 表題 `subject` / 本文 `body`）を入力済みの新規メール作成状態でメールクライアントを起動する。送信はユーザーがメールクライアント上で手動で行い、本機能は送信前の作成状態の準備までを担う。

本追記は Requirement 41 の 11 件の Acceptance Criteria を満たす設計を定義する。Light Discovery（Extension）を適用し、新規データ取得・新規 API・新規ライブラリなしで実装する。

> **改訂の注記（2026-10-31、機能検証の指摘。利用者の判断「推奨案で進める」）**: 本章の起動の方式は、タスク107.1（`3cf87a04`、Requirement 42.15・42.16）の前の記録である。現在は「メールで開く」「Gmailで開く」とも出力の記録（種別 `estimate_request_text_mail`）の成功の後にだけ起動する。「Gmailで開く」は `window.open(url, '_blank', 'noopener,noreferrer')` でなく、クリックの処理の中で空のタブを開いて `opener` を null にし、記録の成功の後に `rel="noreferrer"` のリンクで Gmail の作成画面へ移し、記録の失敗ではタブを閉じる。`mail-launcher` は URL の組み立ての関数（副作用なし）に加えて、タブとメールクライアントを操作する関数（`openMailClient`・`openBlankMailTab`・`navigateMailTab`・`closeMailTab`）を持つため、本章の「`mail-launcher` は副作用なし」は URL の組み立ての関数についてだけ今も成り立つ。本章の Boundary Commitments・Architecture・Requirements Traceability・Components and Interfaces・Testing Strategy・Security Considerations・File Structure Plan・Open Questions / Risks（R-41-4）の該当の記述は改訂前の記録として残し、現在の正本は末尾の章「2026-10-30 の追加: 受領見積書の経路の食い違いの記録と、見積依頼文のコピー・メールで開く操作の出力の記録（Requirement 42.12〜42.16）」の「決定」の節の「実装の記録（タスク107.1、2026-10-30）」とする

### Goals（追記9）

- 見積依頼文の宛先・表題・本文を、個別コピー＆ペーストなしでメールクライアントへワンクリック転記する
- OS 既定メーラー（`mailto:` URI、RFC 6068）とブラウザ版 Gmail（compose URL）の両経路を提供する
- メーラー起動は作成画面までに留め、自動送信は一切行わない（Req 41 AC 7）
- 既存のクリップボードコピー機能（Req 6）と見積依頼文の生成内容（Req 6）に影響を与えない

### Non-Goals（追記9）

- メール送信機能そのもの（SMTP 送信、バックエンドからのメール配信）— 本機能は送信前の作成状態準備までで送信は行わない（Req 41 AC 7）
- 見積依頼文（宛先・表題・本文）の生成ロジックの変更（Req 6 / `estimate-request-text.service.ts`）
- 宛先メールアドレスのデータモデル変更（`TradingPartner.email` の取得方法・スキーマは現行のまま）
- Gmail 以外の Web メール（Outlook.com / Yahoo! メール等）専用ボタンの追加 — OS 既定メーラー（`mailto:`）経由で各環境のハンドラに委譲する
- バックエンド・API・Prisma スキーマへの変更
- FAX 経路の機能追加（FAX 時はメーラー起動を対象外とし無効化のみ）

### Boundary Commitments（追記9）

#### このスペックが所有するもの

- 新規ユーティリティ `frontend/src/utils/mail-launcher.ts`: `mailto:` URL と Gmail compose URL を組み立てる**純粋関数**（副作用なし）
- `EstimateRequestTextPanel.tsx` への 2 ボタン（「メールで開く」「Gmail で開く」）の追加、活性/非活性制御、無効化理由の表示
- `EstimateRequestTextPanel` の props 拡張（`method?: EstimateRequestMethod` を追加）
- ボタン用の新規 styles（`mailActionRow`, `mailButton`, `mailButtonDisabled`, `mailDisabledReason`）
- `EstimateRequestDetailPage.tsx` から `EstimateRequestTextPanel` への `method={request.method}` 伝搬（1 行追加）
- メーラー起動は mailto をアンカー `<a href>`（副作用なし）、Gmail を `window.open`（onClick ハンドラ内）で行い、副作用を最小化する
  - **改訂の注記（2026-10-31）**: 上の 2 項（`mail-launcher` の副作用なし、起動の方式）はタスク107.1 の前の記録である。現在の `mail-launcher` はタブとメールクライアントを操作する関数も持ち、起動は記録の成功の後に行う（本章の冒頭の改訂の注記と、末尾の章「2026-10-30 の追加: 受領見積書の経路の食い違いの記録と、見積依頼文のコピー・メールで開く操作の出力の記録（Requirement 42.12〜42.16）」の「決定」の節の「実装の記録（タスク107.1、2026-10-30）」）

#### スコープ外（Out of Boundary）

- バックエンド（`estimate-request-text.service.ts` / `estimate-requests.routes.ts`）、API クライアント（`getEstimateRequestText`）
- 見積依頼文の文言・整形（宛先/表題/本文の生成内容）
- `TradingPartner` データモデル、メールアドレス登録 UI
- 既存の `InlineCopyButton`（クリップボードコピー）の挙動（Req 41 AC 11 で非影響を保証）
- 見積依頼方法（method）の変更・保存（`ItemSelectionPanel` の責務）
- FAX 送信、PDF/Excel 出力、現場調査報告書出力など他のアクション

#### 許容される依存

- `react`（既存）— `EstimateRequestTextPanel` 内の追加 state なし（純粋に props と派生値で制御可能）
- 既存型 `EstimateRequestText`（`recipient` / `subject` / `body` / `recipientError?`）— 読み取り専用で参照
- 既存型 `EstimateRequestMethod`（`'EMAIL' | 'FAX'`）— props 経由で受領
- ブラウザ標準 API（`URLSearchParams`, `encodeURIComponent`, `window.location`, `window.open`）— 既存の利用パターン（`api/estimate-requests.ts`, `EstimateRequestDetailPage.tsx`）と整合

#### 再評価が必要なトリガー（Revalidation Triggers）

- 宛先が複数取引先・複数メールアドレス（CC/BCC、担当者単位アドレス）へ拡張される場合（`mail-launcher.ts` の `to` 単一前提を再評価）
- Gmail 以外の Web メール専用ボタンを追加する要求が生じた場合（汎用化／設定化の Build vs Adopt 判断を再評価）
- 本文に内訳明細を大量に含めるなどで URL 長制約（R-41-1）が常態化する場合（フォールバック UX を再設計）
- バックエンドからのメール送信（自動送信）要求が追加された場合（AC 7 の前提と Non-Goals を改訂）

### Architecture（追記9）

#### コンポーネント構造（変更後）

```mermaid
graph TB
    EstimateRequestDetailPage --> EstimateRequestTextPanel
    EstimateRequestTextPanel --> MailActionRow
    MailActionRow --> MailtoButton
    MailActionRow --> GmailButton
    MailtoButton --> MailLauncherUtil
    GmailButton --> MailLauncherUtil
    MailLauncherUtil --> BuildMailtoUrl
    MailLauncherUtil --> BuildGmailComposeUrl
```

- `EstimateRequestDetailPage`: `EstimateRequestTextPanel` に `method={request.method}` を追加伝搬（既存の `text` / `loading` / `showIncludeBreakdownToggle` に加える）
- `EstimateRequestTextPanel`: 宛先セクション付近に `MailActionRow`（2 ボタン + 無効化理由）を描画。活性条件は props から派生
- `mail-launcher.ts`: `buildMailtoUrl` / `buildGmailComposeUrl` の純粋関数。副作用（window 操作）は持たない
  - **改訂の注記（2026-10-31）**: タスク107.1 の前の記録である。現在は window の操作（`openMailClient`・`openBlankMailTab`・`navigateMailTab`・`closeMailTab`）も本部品に置く（末尾の章「2026-10-30 の追加: 受領見積書の経路の食い違いの記録と、見積依頼文のコピー・メールで開く操作の出力の記録（Requirement 42.12〜42.16）」の「決定」の節の「実装の記録（タスク107.1、2026-10-30）」）
- 依存方向: `utils（mail-launcher）→ component（TextPanel）→ page（DetailPage）`。UI 層から utils を一方向に import（既存の依存方向と整合）

#### 活性/非活性の決定（Req 41 AC 8/9/10）

`EstimateRequestTextPanel` 内で props から派生値を算出する（追加 state 不要）:

```typescript
// method は親（DetailPage）から伝搬。text は既存 props。
const isEmailMethod = method === 'EMAIL';
const hasRecipientEmail = !!text && !text.recipientError && text.recipient.trim().length > 0;
const canLaunchMail = isEmailMethod && hasRecipientEmail;

const mailDisabledReason = (() => {
  if (!isEmailMethod) return 'FAX依頼のためメール起動の対象外です';
  if (!hasRecipientEmail) return 'メールアドレスが登録されていません';
  return null;
})();
```

- `canLaunchMail === true` のとき両ボタンを活性化（Req 41 AC 8）
- `method !== 'EMAIL'`（FAX）のとき両ボタンを `disabled` 化し理由を表示（Req 41 AC 10）
- メールアドレス未登録（`recipientError` あり、または `recipient` 空）のとき両ボタンを `disabled` 化し理由を表示（Req 41 AC 9）

#### メーラー起動方式（R-41-4 確定 / design review 2026-06-02 改訂）

- **「メールで開く」（mailto）**: **アンカー要素**（`<a href={mailtoUrl}>`、ボタン風スタイル）を採用（design review 2026-06-02 Critical Issue 1 対応）
  - 理由: `mailto:` はブラウザが OS 既定メールハンドラへ委譲する。アンカーの `href` にビルド済み URL を設定することで、クリック時にブラウザ標準挙動でハンドラが起動し SPA のページ遷移は発生しない。`window.location.href` 代入方式は jsdom で `Not implemented: navigation` ノイズや location 置換が必要でユニットテストが脆弱なため不採用。アンカー方式は `href` 属性を assert するだけで検証でき、ナビゲーション副作用を伴わない
  - ブラウザ版 Gmail を OS/ブラウザの既定メールハンドラに設定済みの環境では、この経路でも Gmail が開く（Req 41 の「ブラウザの Gmail も含む」を `mailto` 経路でも満たす）
  - **無効化時の扱い**: アンカーは `disabled` 属性を持てないため、`canLaunchMail === false` のときは `<a>` を描画せず `<button disabled>`（同一スタイル）を描画する条件分岐とする。これにより Req 41 AC 9/10 の無効化表示を実現
- **「Gmail で開く」（compose）**: `window.open(buildGmailComposeUrl(...), '_blank', 'noopener,noreferrer')` を採用
  - 理由: ブラウザ版 Gmail の新規作成画面を新規タブで確実に開く。`noopener,noreferrer` で被参照元の漏洩を防止（`EstimateRequestDetailPage.tsx` の既存 `window.open` 方針と整合）。`vi.spyOn(window, 'open')` でユニットテスト容易（`EstimateRequestDetailPage.test.tsx:809` の既存パターン）
  - **改訂の注記（2026-10-31）**: 上の採用はタスク107.1 の前の記録である。現在は空のタブを開いて `opener` を null にし、記録の成功の後に `rel="noreferrer"` のリンクで移し、記録の失敗ではタブを閉じる（末尾の章「2026-10-30 の追加: 受領見積書の経路の食い違いの記録と、見積依頼文のコピー・メールで開く操作の出力の記録（Requirement 42.12〜42.16）」の「決定」の節の「実装の記録（タスク107.1、2026-10-30）」）

#### URL ビルダー契約（R-41-2 確定 / build-vs-adopt: RFC 6068 mailto + Gmail compose URL を採用）

```typescript
// frontend/src/utils/mail-launcher.ts
export interface MailComposition {
  /** 宛先メールアドレス（単一） */
  to: string;
  /** 表題 */
  subject: string;
  /** 本文（改行を含むプレーンテキスト） */
  body: string;
}

/** OS 既定メーラー起動用 mailto URL を組み立てる（RFC 6068） */
export function buildMailtoUrl(composition: MailComposition): string;

/** ブラウザ版 Gmail の新規作成画面 URL を組み立てる */
export function buildGmailComposeUrl(composition: MailComposition): string;
```

- **改行エンコード（R-41-2）**: 本文の改行を CRLF（`\r\n`）に正規化したうえで百分率エンコードする。`encodeURIComponent` / `URLSearchParams` により `%0D%0A` に変換され、Windows メールクライアント・Gmail の双方で改行が保持される（Req 41 AC 6）
- **mailto のクエリ生成**: `URLSearchParams` で `subject` / `body` を生成後、スペースを `%20` に置換する（`mailto` 本文では `+` がスペースとして解釈されないクライアントがあるため）。宛先はアドレス位置に配置する
- **Gmail compose URL**: `https://mail.google.com/mail/?view=cm&fs=1&to=<to>&su=<subject>&body=<body>` を `URLSearchParams` で生成（Gmail は `+` をスペースとして解釈するためそのままで可）
- いずれも副作用を持たない純粋関数とし、単体テストで入出力（特殊文字・改行・全角文字のエンコード）を検証可能にする

### Synthesis Outcomes（追記9）

- **Generalization**: 「2 種類のメーラー起動」は共通の `MailComposition`（to/subject/body）を入力とする 2 つの URL ビルダーへ一般化。UI は同一の活性条件・無効化理由ロジックを共有し、ボタンごとに起動関数のみ差し替える
- **Build vs Adopt**: 独自のメール送信機構は構築せず、Web 標準の `mailto:`（RFC 6068）とブラウザ版 Gmail の compose URL（確立した公開エンドポイント）を採用。バックエンド送信は Non-Goals
- **Simplification**: 副作用（window 操作）を持つランチャーコンポーネントは新設せず、純粋 URL ビルダー（utils）＋既存 `EstimateRequestTextPanel` への最小ボタン追加に留める。`MailLauncherButtons` の新規コンポーネント化は現状の単一配置（TextPanel 内）では過剰のため見送り

### Requirements Traceability（追記9）

| Requirement | Summary | Components | Interfaces | Flows |
|-------------|---------|------------|------------|-------|
| 41.1 | 見積依頼文表示領域に 2 ボタン表示 | `EstimateRequestTextPanel` | `MailActionRow` JSX（「メールで開く」「Gmail で開く」） | 見積依頼文パネル描画 |
| 41.2 | mailto で OS 既定メーラー起動（入力済み） | `EstimateRequestTextPanel`, `mail-launcher` | `<a href={buildMailtoUrl(...)}>`（活性時）／無効時は `<button disabled>` | アンカークリック |
| 41.3 | Gmail compose で起動（入力済み） | `EstimateRequestTextPanel`, `mail-launcher` | `handleOpenGmail` → `window.open(buildGmailComposeUrl(...), '_blank', 'noopener,noreferrer')` | ボタンクリック |
| 41.4 | 宛先 = 取引先メールアドレス | `EstimateRequestTextPanel` | `text.recipient`（メール時=メールアドレス） | — |
| 41.5 | 表題 = 見積依頼文の表題 | `EstimateRequestTextPanel` | `text.subject` | — |
| 41.6 | 本文 = 見積依頼文の本文（改行/整形保持） | `mail-launcher` | `normalizeBody` + `encodeURIComponent`（`%0D%0A`） | — |
| 41.7 | 自動送信しない | `EstimateRequestTextPanel`, `mail-launcher` | `mailto`/compose は作成画面まで。送信トリガを実装に含めない | — |
| 41.8 | メール方法かつアドレス登録時に両ボタン活性 | `EstimateRequestTextPanel` | `canLaunchMail = isEmailMethod && hasRecipientEmail` | — |
| 41.9 | アドレス未登録時は無効化＋理由表示 | `EstimateRequestTextPanel` | `disabled` + `mailDisabledReason`「メールアドレスが登録されていません」 | — |
| 41.10 | FAX 時は無効化＋理由表示 | `EstimateRequestTextPanel` | `disabled` + `mailDisabledReason`「FAX依頼のためメール起動の対象外です」 | — |
| 41.11 | 既存コピー機能の非影響 | `EstimateRequestTextPanel` | `InlineCopyButton` を変更しない | — |

### Components and Interfaces - 改訂（Requirement 41）

#### mail-launcher（新規ユーティリティ）

**Intent**: 見積依頼文（to/subject/body）から `mailto:` URL と Gmail compose URL を組み立てる純粋関数を提供する。

**Domain**: frontend / utils

**Requirements**: 41.2, 41.3, 41.6

**Dependencies**: ブラウザ標準 `URLSearchParams` / `encodeURIComponent` のみ（External / P1）。副作用なし。

**Contracts（Service: 純粋関数）**:

```typescript
export interface MailComposition {
  to: string;
  subject: string;
  body: string;
}

/** 本文の改行を CRLF に正規化（メーラー互換性のため） */
function normalizeBody(body: string): string;

/** RFC 6068 準拠の mailto URL を返す（副作用なし） */
export function buildMailtoUrl(composition: MailComposition): string;

/** ブラウザ版 Gmail の新規作成画面 URL を返す（副作用なし） */
export function buildGmailComposeUrl(composition: MailComposition): string;
```

**Implementation Notes**:
- **Integration**: `EstimateRequestTextPanel` の onClick ハンドラからのみ呼び出す。window 操作はハンドラ側に置き、本ユーティリティは文字列生成に専念
- **Validation Hooks**: 入力 `to` は呼び出し側で活性条件（`canLaunchMail`）を満たした場合のみ渡される前提。空文字防御として `to` が空なら空アドレスの mailto を生成しない（呼び出し側でガード済み）
- **Open Questions / Risks**: 本文長が長大な場合の URL 長制約（R-41-1）。`mailto` は一部環境で約 2000 文字前後で切り詰められる例があり、Gmail compose URL にも実用上の上限がある。本設計では本文全体の転記（AC 6）を優先し切り詰めは行わず、欠落が生じうる場合のフォールバックとして既存のクリップボードコピー（Req 6 / AC 11 で維持）を案内経路とする

#### EstimateRequestTextPanel - 改訂（メーラー起動ボタン追加）

**Intent**: 既存の見積依頼文パネルに「メールで開く」「Gmail で開く」ボタンを追加し、活性/非活性と無効化理由を制御する。

**Requirements**: 41.1, 41.4, 41.5, 41.7, 41.8, 41.9, 41.10, 41.11

**Dependencies**: `mail-launcher`（Outbound / P1）、`EstimateRequestMethod` 型（Inbound / P2）

##### Props 拡張

```typescript
import type { EstimateRequestText, EstimateRequestMethod } from '../../types/estimate-request.types';

export interface EstimateRequestTextPanelProps {
  text: EstimateRequestText | null;
  loading?: boolean;
  showIncludeBreakdownToggle?: boolean;
  /**
   * 見積依頼方法（Req 41）。メーラー起動ボタンの活性条件判定に使用。
   * 'EMAIL' かつ宛先メールアドレスありのとき両ボタンを活性化する。
   * 未指定時は安全側に倒し非活性（理由表示）とする。
   */
  method?: EstimateRequestMethod;
  /**
   * 本文を取得できなかったときに汎用の文言の代わりに表示する案内（Task 97.2）。
   * 未指定・null のときは「見積依頼文を取得できませんでした」を表示する。
   */
  errorMessage?: string | null;
}
```

##### Handlers（追記）

```typescript
// mailto はアンカー（href）で起動するためハンドラ不要（design review 2026-06-02 Critical Issue 1 対応）。
// mailtoUrl は活性時のみ算出する（無効化時は <a> を描画しないため未使用）。
const mailtoUrl = canLaunchMail && text
  ? buildMailtoUrl({ to: text.recipient, subject: text.subject, body: text.body })
  : null;

const handleOpenGmail = useCallback(() => {
  if (!text || !canLaunchMail) return;
  const url = buildGmailComposeUrl({
    to: text.recipient,
    subject: text.subject,
    body: text.body,
  });
  window.open(url, '_blank', 'noopener,noreferrer');
}, [text, canLaunchMail]);
```

##### JSX 追加（宛先セクション直下にメールアクション行を追加）

```tsx
{/* メーラー起動アクション（Req 41） */}
<div style={styles.mailActionRow}>
  {/* 「メールで開く」: 活性時はアンカー（href で OS 既定メーラー起動）、無効時は disabled button */}
  {canLaunchMail && mailtoUrl ? (
    <a href={mailtoUrl} style={styles.mailButton}>
      メールで開く
    </a>
  ) : (
    <button
      type="button"
      disabled
      style={{ ...styles.mailButton, ...styles.mailButtonDisabled }}
    >
      メールで開く
    </button>
  )}
  <button
    type="button"
    onClick={handleOpenGmail}
    disabled={!canLaunchMail}
    style={{ ...styles.mailButton, ...(canLaunchMail ? {} : styles.mailButtonDisabled) }}
  >
    Gmailで開く
  </button>
  {mailDisabledReason && (
    <span style={styles.mailDisabledReason}>{mailDisabledReason}</span>
  )}
</div>
```

**Notes**:
- 「メールで開く」は活性時に `<a href={mailtoUrl}>`（ボタン風スタイル）として描画し、クリックで OS 既定メーラーを起動（Req 41 AC 2）。`href` 属性をテストで assert でき、ナビゲーション副作用・location モックを伴わない（design review 2026-06-02 Critical Issue 1 対応）
- アンカーは `disabled` を持てないため、無効化時は `<button disabled>`（同一スタイル）に切り替える（Req 41 AC 9/10）
- 「Gmailで開く」は `window.open(..., '_blank', 'noopener,noreferrer')` で起動（Req 41 AC 3）
  - **改訂の注記（2026-10-31）**: 本項と上のハンドラの例（`handleOpenGmail`）はタスク107.1 の前の記録である。現在の起動の形は本章の冒頭の改訂の注記と末尾の章「2026-10-30 の追加: 受領見積書の経路の食い違いの記録と、見積依頼文のコピー・メールで開く操作の出力の記録（Requirement 42.12〜42.16）」の「決定」の節の「実装の記録（タスク107.1、2026-10-30）」による
- ボタン群は見積依頼文表示の表示領域内（宛先セクション付近）に配置し、Req 41 AC 1 を満たす（R-41-3 確定: TextPanel 内配置。`method` は親 DetailPage から伝搬）
- 無効化はスタイル＋（button の）`disabled` 属性で表現し、`mailDisabledReason` を併記（Req 41 AC 9/10）
- 既存の `InlineCopyButton` 3 か所（宛先・表題・本文）には一切手を加えない（Req 41 AC 11）
- 本パネルには新規 state を追加しない（活性条件は props からの派生値で算出）
- スタイル `mailButton` はアンカー・ボタン双方に適用するため、`textDecoration: 'none'` と `display: 'inline-flex'` を含めてリンクの下線を抑止し外観を統一する

##### Styles 追加

```typescript
mailActionRow: {
  display: 'flex',
  alignItems: 'center',
  flexWrap: 'wrap' as const,
  gap: '8px',
},
mailButton: {
  display: 'inline-flex',
  alignItems: 'center',
  gap: '4px',
  padding: '8px 16px',
  borderRadius: '6px',
  fontSize: '14px',
  fontWeight: 500,
  cursor: 'pointer',
  border: '1px solid #2563eb',
  backgroundColor: '#2563eb',
  color: '#ffffff',
  textDecoration: 'none', // アンカー描画時の下線抑止（button/anchor 外観統一）
},
mailButtonDisabled: {
  cursor: 'not-allowed',
  backgroundColor: '#e5e7eb',
  borderColor: '#d1d5db',
  color: '#9ca3af',
},
mailDisabledReason: {
  fontSize: '12px',
  color: '#6b7280',
},
```

#### EstimateRequestDetailPage - 改訂（method 伝搬）

**Intent**: `EstimateRequestTextPanel` に `method={request.method}` を伝搬する 1 行追加。

**Requirements**: 41.8, 41.9, 41.10（活性条件判定に必要な method を供給）

変更箇所（`EstimateRequestDetailPage.tsx`）:

```tsx
{showTextPanel && (
  <EstimateRequestTextPanel
    text={estimateText}
    loading={isTextLoading}
    showIncludeBreakdownToggle={hasItemizedStatement}
    method={request.method}
  />
)}
```

- `request` は `showTextPanel` 描画時点で非 null（既存ガードに依存）。型安全のため `request.method` を参照

### Data Models（追記9）

- 変更なし。本要件はクライアントローカルの UI 操作（URL 組み立てとメーラー起動）のみで完結し、DB スキーマ・API ペイロード・既存型定義（`EstimateRequestText` / `EstimateRequestInfo`）に変更を加えない。`EstimateRequestMethod` は既存型を参照

### Testing Strategy（追記9）

#### Frontend Unit Tests（追記9）— `frontend/src/utils/mail-launcher.test.ts`（新規）

1. **mailto 基本**: `buildMailtoUrl({to, subject, body})` が `mailto:<to>?subject=...&body=...` 形式を返し、`subject`/`body` が百分率エンコードされていることを検証
2. **mailto 改行保持**: 本文の `\n` が `%0D%0A`（CRLF）にエンコードされることを検証（Req 41 AC 6）
3. **mailto スペース**: 本文・表題のスペースが `%20`（`+` ではない）にエンコードされることを検証
4. **mailto 全角・特殊文字**: 日本語表題・本文、`&`/`?`/`#` などが正しくエンコードされることを検証
5. **Gmail compose 基本**: `buildGmailComposeUrl(...)` が `https://mail.google.com/mail/?...view=cm&fs=1&to=...&su=...&body=...` を返すことを検証
6. **Gmail 改行・全角保持**: 本文の改行・日本語が正しくエンコードされることを検証

#### Frontend Unit Tests（追記9）— `frontend/src/components/estimate-request/EstimateRequestTextPanel.test.tsx`（改訂）

7. **メール方法かつアドレスありで活性**: `method="EMAIL"` かつ `recipientError` なしのとき、「メールで開く」「Gmailで開く」両ボタンが活性（`disabled` でない）であることを検証（Req 41 AC 8）
8. **アドレス未登録で無効化＋理由**: `method="EMAIL"` かつ `text.recipientError` ありのとき、両ボタンが `disabled` で「メールアドレスが登録されていません」が表示されることを検証（Req 41 AC 9）
9. **FAX 方法で無効化＋理由**: `method="FAX"` のとき、両ボタンが `disabled` で「FAX依頼のためメール起動の対象外です」が表示されることを検証（Req 41 AC 10）
10. **mailto アンカー href**: 活性時、「メールで開く」アンカー（`<a>`）の `href` 属性が `buildMailtoUrl(...)` 相当の値（`mailto:` で始まり `subject`/`body` を含む）であることを検証。ナビゲーションや `window.location` モックは不要（design review 2026-06-02 Critical Issue 1 対応、Req 41 AC 2）。無効化時は `<a>` が存在せず `<button disabled>` が描画されることを検証
11. **Gmail クリック起動**: 「Gmailで開く」クリックで `window.open` が Gmail compose URL と `'_blank', 'noopener,noreferrer'` で呼ばれることを検証（`window.open` をモック）（Req 41 AC 3）
    - **改訂の注記（2026-10-31）**: タスク107.1 の前の記録である。現在の単体テストは、空のタブを開くこと、記録の成功の後に作成画面へ移ること、記録の失敗でタブを閉じることを主張する（末尾の章「2026-10-30 の追加: 受領見積書の経路の食い違いの記録と、見積依頼文のコピー・メールで開く操作の出力の記録（Requirement 42.12〜42.16）」の「決定」の節の「実装の記録（タスク107.1、2026-10-30）」の「テスト」の項）
12. **既存コピー機能の非影響**: 宛先・表題・本文の `InlineCopyButton` が従来通り存在し、コピー動作に変化がないことを検証（Req 41 AC 11）

#### Frontend E2E Tests（追記9）— `e2e/specs/estimate-requests/estimate-request-e2e.spec.ts`（改訂）

1. **メール方法でボタン活性・mailto 経路**: メールアドレス登録済み取引先のメール方法見積依頼で見積依頼文を表示 → 「メールで開く」「Gmailで開く」が活性であることを確認 → 「Gmailで開く」クリックで Gmail compose URL（`mail.google.com/mail/?...view=cm`、`to`/`su`/`body` を含む）の新規タブ／ポップアップが開かれることを検証（Req 41 AC 1/3/4/5/6/8）
2. **未登録/FAX で無効化**: メールアドレス未登録の取引先（または FAX 方法）の見積依頼で、両ボタンが無効化され理由が表示されることを検証（Req 41 AC 9/10）

#### Backend Tests

- 変更なし（DB スキーマ・API 影響なし）

### Migration Strategy（追記9）

- DB マイグレーションなし、API バージョニング不要
- ロールアウト: フロントエンドのリリースのみで完結。後方互換性の懸念なし（`method` prop は任意で未指定時は安全側に非活性）
- ロールバック: 追加 utils 1 ファイルと TextPanel/DetailPage の局所変更のため Revert で即時ロールバック可能

### Security Considerations（追記9）

- 認証経路に変更なし
- `window.open` は `noopener,noreferrer` を指定し、被リンク先からの `window.opener` 経由の干渉・リファラ漏洩を防止
- URL インジェクション対策: `to`/`subject`/`body` は `encodeURIComponent` / `URLSearchParams` で確実にエンコードし、クエリパラメータ境界の破壊（`&`/`=` 等の混入）を防止
- 宛先・本文の内容はサーバーへ送信されず、ブラウザからメールクライアントへ直接渡る（外部送信は発生しない）

> **改訂の注記（2026-10-31、機能検証の指摘。利用者の判断「推奨案で進める」）**: 上の `window.open` の `noopener,noreferrer` の項はタスク107.1（`3cf87a04`）の前の記録である。現在は、空のタブを開いて `opener` を null にすることで移った先から元の画面を参照させず、記録の成功の後に `rel="noreferrer"` のリンクで移ることで参照元を渡さない（後から移すにはタブの参照が要るため `noopener` は付けない）。記録の失敗ではタブを閉じる。また起動の前に出力の記録（種別 `estimate_request_text_mail`。見積依頼の案件・見積依頼の ID・件数）をサーバーへ送る。見積依頼文の宛先・本文の内容は記録に載せない。現在の正本は末尾の章「2026-10-30 の追加: 受領見積書の経路の食い違いの記録と、見積依頼文のコピー・メールで開く操作の出力の記録（Requirement 42.12〜42.16）」の「決定」の節の「実装の記録（タスク107.1、2026-10-30）」

### Performance & Scalability（追記9）

- 描画コスト: ボタン 2 個 + 理由ラベル 1 個の追加のみで無視できる
- URL 組み立ては純粋関数の同期処理。メモリ・CPU 影響は軽微
- 追加ネットワークリクエストなし（既存取得済みデータを再利用）

### File Structure Plan（追記9）

| Path | Status | Responsibility |
|------|--------|----------------|
| `frontend/src/utils/mail-launcher.ts` | New | `MailComposition` 型、`buildMailtoUrl` / `buildGmailComposeUrl` 純粋関数、`normalizeBody`（CRLF 正規化）。副作用なし（Req 41.2/41.3/41.6） |
| `frontend/src/utils/mail-launcher.test.ts` | New | Testing Strategy §Unit 1-6（mailto/Gmail の URL 形式・改行・スペース・全角/特殊文字エンコード） |
| `frontend/src/components/estimate-request/EstimateRequestTextPanel.tsx` | Modified | (1) props に `method?: EstimateRequestMethod` 追加、(2) 派生値 `canLaunchMail` / `mailDisabledReason` / `mailtoUrl` 算出、(3) `handleOpenGmail` ハンドラ追加（mailto はアンカー href で起動するためハンドラ不要）、(4) 宛先セクション直下に `mailActionRow`（mailto アンカー＋Gmail ボタン＋理由、無効時は mailto も disabled button）追加、(5) styles に `mailActionRow`/`mailButton`（`textDecoration:'none'`）/`mailButtonDisabled`/`mailDisabledReason` 追加。`InlineCopyButton` は変更しない（design review 2026-06-02 Critical Issue 1 対応でアンカー方式に変更、Req 41.1/41.4-41.11） |
| `frontend/src/components/estimate-request/EstimateRequestTextPanel.test.tsx` | Modified | Testing Strategy §Unit 7-12（活性条件・無効化理由・mailto/Gmail 起動・既存コピー非影響） |
| `frontend/src/pages/EstimateRequestDetailPage.tsx` | Modified | `EstimateRequestTextPanel` 呼び出しに `method={request.method}` を追加（1 行、Req 41.8-41.10） |
| `e2e/specs/estimate-requests/estimate-request-e2e.spec.ts` | Modified | Testing Strategy §E2E 1-2（メール方法でのボタン活性・Gmail 起動、未登録/FAX での無効化） |

> **改訂の注記（2026-10-31、機能検証の指摘。利用者の判断「推奨案で進める」）**: 上表の `mail-launcher.ts` の「副作用なし」と `EstimateRequestTextPanel.tsx` の `handleOpenGmail` の記述はタスク107.1（`3cf87a04`）の前の記録である。現在の `mail-launcher.ts` は URL の組み立ての関数に加えてタブとメールクライアントを操作する関数（`openMailClient`・`openBlankMailTab`・`navigateMailTab`・`closeMailTab`）を持ち、パネルは出力の記録の成功の後にだけ起動する。現在の正本は末尾の章「2026-10-30 の追加: 受領見積書の経路の食い違いの記録と、見積依頼文のコピー・メールで開く操作の出力の記録（Requirement 42.12〜42.16）」の「決定」の節の「実装の記録（タスク107.1、2026-10-30）」

### Open Questions / Risks（追記9）

- **R-41-1（本文 URL 長制約）確定**: 本文全体の転記（AC 6）を優先し切り詰めは行わない。長大な本文で `mailto`/Gmail compose URL が環境上限を超える場合は欠落の可能性があるが、フォールバックとして既存のクリップボードコピー（Req 6 / AC 11 で維持）で本文全文を手動転記できる。常態化する場合は Revalidation Triggers に従い UX を再設計
- **R-41-2（改行エンコード）確定**: CRLF 正規化 + `encodeURIComponent`/`URLSearchParams` で `%0D%0A` を生成。mailto はスペースを `%20` に置換、Gmail は標準エンコードのまま
- **R-41-3（ボタン配置）確定**: `EstimateRequestTextPanel` 内（宛先セクション直下）に配置。`method` は親 `EstimateRequestDetailPage` から伝搬
- **R-41-4（起動方式）確定**: ~~mailto は `window.location.href`~~ → design review 2026-06-02 Critical Issue 1 対応により **mailto はアンカー `<a href={mailtoUrl}>`（活性時）／無効時は `<button disabled>`** に変更。jsdom のナビゲーションノイズ・location モックを回避し `href` 属性で検証可能。Gmail は `window.open(..., '_blank', 'noopener,noreferrer')`
- **Design Review Outcomes（2026-06-02, kiro-validate-design）**: GO 判断。Critical Issue 1（mailto を `window.location.href` 代入で起動する設計のユニットテスト脆弱性）に対し、ユーザー選択により「メールで開く」をアンカー方式に変更。起動方式 / Handlers / JSX / Styles（`textDecoration:'none'`）/ Requirements Traceability 41.2 / Testing Strategy §Unit 10 / File Structure Plan を更新。無効化理由は `mailDisabledReason` のロジックを維持（FAX 方法かつ有効な FAX 番号ありのケースは `recipientError` が空のため、`recipientError` 再利用では表現できず本ロジックが必要）。approvals.design.approved は引き続き false（ユーザーレビュー待ち）
- **R-41-5（自動送信なし / AC 7）確定**: 実装に送信 API 呼び出し・フォーム自動 submit を一切含めない。mailto/compose はメールクライアントの作成画面までを開くのみ。E2E では Gmail compose URL が開かれること（=作成画面まで）を検証し、送信は対象外
- **依存性のリスク**: なし。新規ライブラリ・新規 API・新規 DB マイグレーションは一切なし

## Requirement 42: 案件の閲覧範囲と出力の記録の適用

### Overview

**Purpose**: user-authentication の要件39（案件単位の閲覧範囲）と要件40.9〜40.11（データ出力の記録）を本機能の API と出力へ適用する。上流は判定の部品（`ProjectScopeService` の `evaluateProjectAccess`・`buildProjectScopeWhere`、`canAccessProject`、`requireProjectScope`）と出力の記録の手段（`ExportAuditService`、`runRecordedExport`）を実装済みであり、各業務機能への適用は各 spec の所管と定めている（user-authentication の design.md の Boundary Commitments の Out of Boundary）。本章は本機能の適用箇所を設計として固定する。

**Users**: 担当外の案件の見積依頼・受領見積書を閲覧・操作させたくないシステム管理者と、出力の経緯を追跡する監査の担当者。

**Impact（既存前提の是正）**: user-authentication の機能検証（2026-10-25、HEAD `b85b8124`）で次の二点が確かめられた（タスク103 の経緯）。

1. 本機能の API はロールの権限の表（見積依頼の閲覧・作成・編集・削除の権限）だけを判定し、案件の範囲を判定しない。担当外の利用者が ID 指定で他の案件の見積依頼・受領見積書を読み書きできる
2. 本機能の出力（内訳書の Excel、現場調査報告書の PDF）は記録を経ずに生成される。`runRecordedExport` を本番で呼び出す箇所は無い

### 要件 10.1〜10.4 の読み替え（2026-10-27、利用者の判断）

利用者は、要件 10.1〜10.4 の条文を改訂して改訂の記録を残すと判断した（採らなかった案は、条文を変えず本書だけで読み替える案）。改訂の内容と理由は requirements.md の Requirement 10 の改訂の記録が持ち、本書は設計上の読み方だけを記す。当初の設計の記述（Backend Routes の Implementation Notes の Risks、Security Considerations の権限継承）は消さずに残し、それぞれに置き換えの追記を置いた。

| 条文 | 改訂前の設計上の読み方 | 改訂後の設計上の読み方 |
|---|---|---|
| 10.1 | 見積依頼の閲覧の権限（ロールの権限の表）を持てば、全プロジェクトの見積依頼を閲覧できる | 閲覧範囲（営業担当者・工事担当者・作成者、または全案件閲覧の権限）に含まれるプロジェクトの見積依頼に限り、閲覧の権限に従って閲覧できる |
| 10.2 | 見積依頼の作成・編集・削除の権限を持てば、全プロジェクトの見積依頼を操作できる | 閲覧範囲に含まれるプロジェクトの見積依頼に限り、作成・編集・削除の権限に従って操作できる |
| 10.3 | 権限の無いアクセスは 401 / 403。範囲外の区別なし | 閲覧範囲内で権限の無いアクセスは従来どおり拒否。範囲外は存在しない場合と同じ汎用の 404（42.2・42.3） |
| 10.4 | 権限の無い操作は 401 / 403。範囲外の区別なし | 閲覧範囲内で権限の無い操作は従来どおり拒否。範囲外は存在しない場合と同じ汎用の 404（42.2・42.3） |

**読み替えに伴って主張が変わる既存のテスト**: Requirement 10 を名乗る既存の E2E（認証済みの利用者が一覧を表示できること、未認証はログイン画面へ送られること）は、前提のプロジェクトを当該の利用者が閲覧範囲に含む限り主張を変えない。担当外の利用者の操作が通ることを主張する統合テストがあれば、担当外は不在と同じ 404 でデータが変わらないこと、工事担当者・営業担当者・作成者に設定すると通ることの主張へ書き換える（主張を消さない。対象の洗い出しはタスク103.1 の着手時に行う）。

### Boundary Commitments

#### This Spec Owns
- 本機能の API の各経路への `requireProjectScope` の適用（`requirePermission` の後に置く）。対象はタスク103.1 の本文が挙げる 3 ルートファイルの 18 経路（42.1-42.6）
- 見積依頼・受領見積書の ID から案件の ID を引く解決関数（新設。置き場所は実装時に決める。受領見積書は親の見積依頼の案件で判定する）
- 見積依頼の作成の要求が指す内訳書の案件の判定（42.4）と、項目の選択の保存の全件か無しかの扱い（42.5）
- 他の見積依頼での選択状態（`findItemsWithOtherRequestStatus`）に載せる他の見積依頼を範囲内へ限ること（42.6）
- 受領見積書のファイルのプレビュー用の署名付きURL（`getFilePreviewUrl`）の発行を範囲内に限ること（42.7）
- 見積依頼の詳細画面の出力の開始の処理を `runRecordedExport` で包むこと（42.8・42.9）。対象は `ExcelExportButton` の `handleExport`（内訳書の Excel、種別 `estimate_request_xlsx`）と `EstimateRequestDetailPage` の `handleGenerateReport`（現場調査報告書の PDF、種別 `site_survey_report_pdf`）

#### Out of Boundary
- 閲覧範囲の判定の規則と判定の部品の実装（user-authentication の要件39 と同 spec の `ProjectScopeService`・`ProjectScopeGuard`）
- 範囲外のアクセスの拒否のセキュリティログ（user-authentication の要件39.7。`requireProjectScope` が記録する）
- 出力の記録の受け口と記録の内容（user-authentication の要件40.9 と `ExportAuditService`）
- 現場調査報告書の出力に用いる現場調査の一覧・詳細・画像の取得の閲覧範囲（site-survey の Requirement 39 が所管）。本機能は出力の開始の記録だけを持つ
- プロジェクト単位の受領見積書の取得（`/api/projects/:projectId/quotations`。estimate-creation が所管）と、案件を指さない Claude Vision の抽出の経路

#### Allowed Dependencies
- 本機能のルート → user-authentication の `requireProjectScope`・`ProjectScopeService`
- 本機能の署名付きURLの発行の判定と他の見積依頼の絞り込み → `canAccessProject`・`evaluateProjectAccess`・`buildProjectScopeWhere`
- 本機能の出力の画面 → `runRecordedExport`（`frontend/src/api/export-audit.ts`）

### Components and Interfaces

| Component | Layer | Intent | Req | Key Deps | Contracts |
|-----------|-------|--------|-----|----------|-----------|
| 見積依頼・受領見積書・ステータスの経路 | Routes | 範囲外の ID 指定を不在と同じ 404 にし、作成の内訳書・項目の選択の保存の対象と一覧を範囲内へ限る | 42.1, 42.2, 42.3, 42.4, 42.5, 42.6 | `requireProjectScope`（P0）, 案件IDの解決関数（P0） | API |
| 案件IDの解決関数 | Service | 見積依頼・受領見積書・作成の要求が指す内訳書の ID から案件の ID を引く | 42.2, 42.4, 42.5 | Prisma（P0） | Service |
| 他の見積依頼の絞り込み | Service | 他の見積依頼での選択状態に載せる見積依頼を範囲内に限る | 42.6 | `buildProjectScopeWhere`（P0） | Service |
| 署名付きURLの発行の判定 | Service | 範囲内に限って受領見積書のファイルの署名付きURLを発行する | 42.7 | `canAccessProject`（P0）, StorageProvider（P1） | Service |
| 出力の開始の処理 | UI | 内訳書の Excel と現場調査報告書の PDF の生成を記録の成功の後に始め、記録の失敗では中止する | 42.8, 42.9 | `runRecordedExport`（P0） | State |

**判定の順序**: 認証（401）→ `requirePermission`（403）→ `requireProjectScope`（範囲外は 404）→ 本体（見積依頼・受領見積書・内訳書の不在と論理削除の 404、バリデーションの 400、競合の 409）の順とする。逆にすると権限なしの 403 を主張する既存の統合テストが 404 で落ちる（user-authentication の tasks.md の Implementation Notes の 52.2 の区分 D）。

**作成の内訳書**: 見積依頼の作成は、経路で作成先のプロジェクトを判定したうえで、要求が指す内訳書の案件も判定する。範囲外の内訳書は存在しない内訳書と同じ 404 にし、見積依頼を作成しない（42.4）。

**追記（2026-10-29、利用者の判断「推奨案で進める」。タスク104.1）**: 上の段落は範囲外の内訳書だけを拒否しており、範囲内の他のプロジェクトの内訳書を指す作成は通っていた。42.10 により、経路のプロジェクトに属さない内訳書は範囲の内外にかかわらず不在と同じ汎用の 404 にし、範囲外のときだけ記録する（末尾の章「2026-10-29 の追加: 作成の内訳書の所属・食い違いの記録・不在の表示」の「決定」）

**項目の選択の保存（一括の経路）**: 項目の選択の保存は、対象の見積依頼の案件を判定し、不在または範囲外なら要求全体を不在と同じ汎用の 404 にしてどの項目の選択状態にも書き込まない（42.5）。要求の項目は見積依頼の配下に限って更新する既存の契約（見積依頼の ID で絞った更新）を保つため、範囲内の見積依頼の要求に範囲外の項目が混じっても他の見積依頼の項目は変わらない。範囲外の項目だけを除いて残りを書き込む案は、応答の差から範囲外の実在を推測させるうえ、全件か無しかの契約を部分適用へ変えるため採らない（site-survey のタスク119.1・construction-photo のタスク30.2 の決定と同じ）。

**適用の決定（2026-10-27、タスク103.1 の実装）**: site-survey のタスク119.1・construction-photo のタスク30.2 と同じ形で、次のとおりとした。

- 解決関数は次のファイルに置いた（判定そのものは `requireProjectScope` に任せる）。
  backend/src/middleware/estimate-request-project-scope.middleware.ts
- 見積依頼・受領見積書（親の見積依頼を経る）・作成の要求が指す内訳書の ID から案件の ID を引き、それぞれの論理削除は区別しない。範囲内の利用者には、本体の従来の 404（論理削除された見積依頼の `ESTIMATE_REQUEST_NOT_FOUND` など）がそのまま届く
- 対象の不在も範囲外と区別できないよう汎用の 404（`NOT_FOUND`）になる。従来は見積依頼・受領見積書・ステータス・内訳書ごとの符号（`ESTIMATE_REQUEST_NOT_FOUND`・`RECEIVED_QUOTATION_NOT_FOUND`・`ESTIMATE_REQUEST_STATUS_NOT_FOUND`・`ITEMIZED_STATEMENT_NOT_FOUND`）と ID を本文に含めていた。画面は 404 を状態コードで扱っており、符号の変更の影響を受けない
- 二重マウント（`/api/projects/:projectId/estimate-requests/:id`）では、経路の案件 ID でなく見積依頼が属する案件で判定し、両者が食い違うときは見積依頼の不在と同じ 404 にする。受領見積書の二重マウント（`/api/estimate-requests/:id/quotations/:id`）は経路のパラメータ名が重なり子の ID が優先されるため、受領見積書が属する案件で判定する（タスク 106.1・Requirement 42.12 で受領見積書の経路の引数名を `quotationId` へ改め、重なりは解消した。現況の経路は `/api/estimate-requests/:id/quotations/:quotationId` で、経路の見積依頼に属さない受領見積書は不在と同じ 404 にする）
  - **改訂（2026-10-30、利用者の判断「推奨案で進める」）**: 上の項の受領見積書の二重マウントの記述は 2026-10-27 の実装の記録として残す。子の ID が優先されるため経路で指定した見積依頼が読まれず、範囲内の別の見積依頼の受領見積書を指す要求が通っていた。42.12 の追加により、受領見積書の経路の引数名を見積依頼の経路の引数名と分け、受領見積書が経路の見積依頼に属さなければ上流の `projectMismatch`（受領見積書の実際の案件 ID）を返す形へ改める（応答は不在と同じ汎用の 404。タスク106.1。末尾の章「2026-10-30 の追加」の「決定」）
  - **改訂（2026-10-29、利用者の判断「推奨案で進める」）**: 上の項は 2026-10-27 の実装の記録として残す。食い違いは解決関数が null（不在）を返し、判定部品が範囲を判定しないため記録されなかった。42.11 の追加により、解決関数は食い違いを null ではなく上流の `projectMismatch`（見積依頼の実際の案件 ID）で返し、上流の判定部品が実際の案件を判定して範囲外のときだけ記録する形へ改める（応答は同じ汎用の 404。タスク104.2。末尾の章の「決定」）
- 受領見積書の登録・更新は、ファイルの受け取り（multipart の解析）より前に経路の ID の形式の検査と範囲の判定を置く。範囲外の要求のファイルをメモリへ読み込まない
- 他の見積依頼での選択状態（42.6）は、サービスの `findItemsWithOtherRequestStatus` が閲覧者の `buildProjectScopeWhere` の条件と案件の論理削除の除外で他の見積依頼を絞る。全案件閲覧の権限の利用者には従来どおり別の案件の見積依頼も載る
- 署名付きURLの発行（42.7）は経路の判定部品が先に受けたうえで、サービスの `getFilePreviewUrl` も親の見積依頼の案件を `canAccessProject` で判定し、範囲外では発行しない（二重の守り）

**出力の記録**: 種別は `ExportKind` の `estimate_request_xlsx`（内訳書の Excel）・`site_survey_report_pdf`（現場調査報告書の PDF）を用い、対象の案件を添える。記録の失敗では生成もダウンロードも始めず、`EXPORT_RECORD_FAILED_MESSAGE` を画面に表示する（42.9）。項目の未選択のエラー（Requirement 5.3）と現場調査の未選択のエラー（Requirement 35.10）は記録より前に判定し、記録を要求しない。

**追記（2026-10-30、利用者の判断「推奨案で進める」。タスク107.1）**: 上の段落は記録の対象をファイルを生成する二つの出力に限っていた。42.13〜42.16 により、見積依頼文の宛先・表題・本文と選択した項目の一覧のクリップボードへのコピー、見積依頼文をメールクライアント・Gmail で開く操作も記録の対象とする（末尾の章「2026-10-30 の追加」の「決定」）

### Requirements Traceability

| Requirement | Summary | Components | Interfaces | Flows |
|-------------|---------|------------|------------|-------|
| 42.1 | 範囲内（担当者・作成者・全案件閲覧の権限）は従来どおり使える | 見積依頼・受領見積書・ステータスの経路 | `requireProjectScope` | - |
| 42.2 | 範囲外の ID 指定は不在と同じ 404、データを変えない | 見積依頼・受領見積書・ステータスの経路, 案件IDの解決関数 | `requireProjectScope` | - |
| 42.3 | 404 の本文に存在を推測できる情報を含めない | 見積依頼・受領見積書・ステータスの経路 | 汎用の `NOT_FOUND` | - |
| 42.4 | 作成の要求が指す範囲外の内訳書は不在と同じ 404、作成しない | 見積依頼・受領見積書・ステータスの経路, 案件IDの解決関数 | `evaluateProjectAccess` | 見積依頼作成フロー |
| 42.5 | 項目の選択の保存は範囲外なら全体を 404、書き込まない | 見積依頼・受領見積書・ステータスの経路, 案件IDの解決関数 | `requireProjectScope` | 項目選択・保存フロー |
| 42.6 | 一覧・直近・受領見積書の一覧・他の見積依頼での選択状態は範囲内だけ | 見積依頼・受領見積書・ステータスの経路, 他の見積依頼の絞り込み | `requireProjectScope`, `buildProjectScopeWhere` | - |
| 42.7 | 受領見積書のファイルの署名付きURLは範囲内に限る | 署名付きURLの発行の判定 | `GET /api/quotations/:quotationId/preview` | - |
| 42.8 | 生成の前に出力の記録を 1 回要求する | 出力の開始の処理 | `runRecordedExport`, `POST /api/v1/audit-logs/exports` | Excel生成 |
| 42.9 | 記録の失敗では生成せずエラーメッセージを表示する | 出力の開始の処理 | `runRecordedExport`, `EXPORT_RECORD_FAILED_MESSAGE` | - |

### Error Handling

| 失敗 | 挙動 | 根拠 |
|---|---|---|
| 範囲外の見積依頼・受領見積書の ID 指定 | 存在しない場合と同じ 404（`NOT_FOUND`）。本文に案件 ID を含めず、データを変えない | 42.2, 42.3 |
| 範囲外のプロジェクトの見積依頼の一覧・直近の見積依頼・見積依頼の作成 | プロジェクトの不在と同じ 404 | 42.2, 42.6 |
| 作成の要求が範囲外の内訳書を指す | 内訳書の不在と同じ 404。見積依頼を作成しない | 42.4 |
| 範囲外の見積依頼への項目の選択の保存 | 要求全体を 404。どの項目の選択状態にも書き込まない | 42.5 |
| 範囲外の受領見積書のファイルのプレビュー | 404。署名付きURLを返さない | 42.7 |
| 出力の記録の要求が失敗 | 生成もダウンロードも始めず、エラーメッセージを表示する | 42.9 |

### Testing Strategy

- **統合（バックエンド）**: 担当外の利用者の ID 指定（見積依頼・受領見積書の閲覧・書き込み・項目の選択の保存・ステータスの変更・ステータス変更履歴・見積依頼文・プレビュー）が不在と同じ 404 になり DB とストレージが変わらないこと、本文に案件 ID が出ないこと、範囲外のプロジェクトの一覧と作成が 404 になること、範囲外の内訳書を指す作成が 404 で見積依頼が増えないこと、他の見積依頼での選択状態に範囲外の見積依頼が載らないこと、担当者・作成者・全案件閲覧の権限では従来どおりであること、範囲外では署名付きURLが返らないこと（42.1-42.7）
- **E2E**: 担当外の利用者が見積依頼の URL を直接開くと見つからない扱いになること（42.2）。内訳書の Excel と現場調査報告書の PDF のそれぞれが生成より前に `POST /api/v1/audit-logs/exports` を種別・案件つきで 1 回要求すること、記録を 500 にすると生成もダウンロードも始まらずエラーメッセージが出ること（42.8, 42.9）
- 挙動の変更であるため RED → GREEN で進める（タスク103.1・103.2）

## 2026-10-29 の追加: 作成の内訳書の所属・食い違いの記録・不在の表示（Requirement 42.10・42.11、10.5・10.6）

### Overview

**Purpose**: 利用者の判断（2026-10-29「推奨案で進める」）で起票した三件を設計として固定する。(1) 見積依頼の作成の要求が指す内訳書が経路のプロジェクトに属さないとき、範囲の内外にかかわらず内訳書の不在と同じ応答で拒否し、範囲外のときだけ記録する（42.10。estimate-creation の Requirement 57.4 と同じ型）。(2) プロジェクトの配下の経路の食い違いで、汎用の 404 を保ったまま、見積依頼の実際の案件が閲覧範囲外なら範囲外の拒否として記録する（42.11。user-authentication の要件39.8 の本機能への適用）。(3) 見積依頼の画面が 404 を受けたときに、障害ではなく見つからない旨を表示する（10.5・10.6）。

**Impact（既存前提の是正。2026-10-29 の調査）**:

1. 作成の要求が指す内訳書の判定部品（`requireBodyItemizedStatementProjectScope`）は内訳書の案件の閲覧範囲だけを判定し、経路のプロジェクトとの所属を照合しない。サービスの作成の処理（`EstimateRequestService` の `create`）も内訳書の存在と論理削除だけを確かめる。そのため範囲内の他のプロジェクトの内訳書を指す作成が通り、他のプロジェクトの内訳書の項目を写した見積依頼ができる。範囲外のプロジェクトの内訳書は判定部品が汎用の 404 にして記録している（42.4）
2. 見積依頼の判定部品の解決関数（`requireEstimateRequestProjectScope`）は、経路の案件と見積依頼の案件が食い違うと null（不在）を返し、判定部品は範囲を判定せずに 404 にする。見積依頼の実際の案件が範囲外でも記録が残らない（本書の「Requirement 42: 案件の閲覧範囲と出力の記録の適用」章の「適用の決定」）
3. 見積依頼の画面は 404 を分類しない。一覧・詳細・編集の画面は読み込みの失敗を一律に取得の失敗の固定の文言にし、詳細の画面は再試行の釦を出す。新規作成の画面はフォームの内訳書の取得の失敗をデータの取得の失敗の文言にする。操作は、見積依頼の作成と受領見積書の保存が応答の本文（汎用の 404 では英語の `Not found`）をそのまま表示し、見積依頼の論理的な取り除き・編集の保存・ステータスの変更・項目の選択の保存が操作の失敗の汎用の文言を表示し、見積依頼方法と内訳書を本文に含める設定の変更と受領見積書の論理的な取り除きはエラーを握りつぶす

### 受入基準の置き場所の判断

- 42.10・42.11 は Requirement 42 の続きの番号とした。42.10 は 42.4（作成の要求が指す範囲外の内訳書）の対象を経路のプロジェクトに属さない内訳書全体へ広げるもの、42.11 は同要件の In scope（本機能の API への閲覧範囲の適用）の内側にある二重マウントの経路の応答と記録を定めるものである。新しい Requirement を立てると、同じ要求の応答と記録の定めが二つの要件に分かれる。42.11 は、上流の起票先の一覧が記すとおり本機能に食い違いの条文が無かったため、記録だけでなく応答（見積依頼の不在と同じ 404）も条文に含めた
- 10.5・10.6 は Requirement 10（権限管理）の続きの番号とした。同要件は見積依頼へのアクセス・操作が拒否されたときの画面の表示を定め（10.3・10.4 のアクセス拒否エラー・操作拒否エラー）、範囲外を存在しない見積依頼と同じ扱いとすることも条文に持つ。存在しない見積依頼・プロジェクトを受けたときの表示はその補いに当たる。本機能にはエラーの種別ごとの画面のフィードバックをまとめた要件が無い（contract-management の Requirement 11 に相当する要件が無い）。Requirement 42 は API と出力の開始の記録を In scope とし画面の表示を含まないため、置くと In scope の改訂が要る。Requirement 2（一覧）・9（編集・削除）など画面ごとの要件に分けて置く案は、同じ 404 の分類を画面ごとの要件に散らすため採らない。新しい Requirement を立てる案は、10.3・10.4 と同じ拒否の表示の並びを別の要件に分けるため採らない
- 既存の受入基準の条文は改訂していない。42.4 は 42.10 に含まれる。二重マウントの食い違いを記録しないとしていたのは本書の Requirement 42 章の設計の記述と実装であり、その記述には下の「決定」に従い改訂の記録を置いた

### Boundary Commitments

#### This Spec Owns
- 作成の要求が指す内訳書の判定部品の解決関数が、内訳書の案件が経路のプロジェクトと食い違うとき、上流の `projectMismatch`（内訳書の実際の案件 ID）を返すこと（42.10）
- 見積依頼の判定部品の解決関数（`requireEstimateRequestProjectScope` の解決関数）が、食い違いを null ではなく上流の `projectMismatch`（見積依頼の実際の案件 ID）で返すこと（42.11）
- 食い違いを「範囲を判定しない」「記録しない」と主張する本機能の既存のテストの書き換え（42.11）と、範囲内の他のプロジェクトの内訳書を指す作成のテストの追加（42.10）
- 見積依頼の画面（一覧・新規作成・詳細・編集）と、詳細の画面の操作（項目の選択の保存・見積依頼方法と内訳書を本文に含める設定の変更・ステータスの変更・論理的な取り除き・受領見積書の登録・更新・論理的な取り除き）が 404 を受けたときの表示（10.5・10.6）

#### Out of Boundary
- 食い違いを受けたときの判定と記録の実体（user-authentication の `requireProjectScope`・`projectMismatch`。同 spec のタスク63.1）と記録の内容（同要件39.7）
- サーバーの 404 の応答の形（汎用の `NOT_FOUND`。範囲外と不在を区別しない。user-authentication の要件39.2）。本追加は応答を変えない
- 共通部品 `ResourceNotFound` の見た目と文言（共通部品の所管。本機能は使うだけ）
- プロジェクト詳細画面の見積依頼セクション（project-management の所管）と、見積依頼の詳細画面から使う現場調査の取得（site-survey の所管）
- 受領見積書の二重マウント（`/api/estimate-requests/:id/quotations/:id`）。経路のパラメータ名が重なり子の ID だけが残るため、経路の親と対象の食い違いが生じない（Requirement 42 章の「適用の決定」）。※ タスク 106.1・Requirement 42.12 で引数名を `quotationId` へ改めたため、現況では経路の見積依頼が読め、属さない受領見積書は不在と同じ 404 になる
  - **改訂（2026-10-30、利用者の判断「推奨案で進める」）**: 上の項は 2026-10-29 の判断の記録として残す。子の ID だけが残ることは食い違いが生じないことではなく、経路で指定した見積依頼が照合されないことであった。42.12 で受領見積書の食い違いを本機能の受け持ちとし、設計は末尾の章「2026-10-30 の追加」が持つ

#### Allowed Dependencies
- 本機能の判定部品 → user-authentication の `projectMismatch`（`ProjectIdResolver` の戻り値の上位の型）
- 本機能の画面 → 共通部品 `ResourceNotFound`

### Components and Interfaces

| Component | Layer | Intent | Req | Key Deps | Contracts |
|-----------|-------|--------|-----|----------|-----------|
| 作成の内訳書の所属の照合 | Middleware | 作成の要求が指す内訳書の案件が経路のプロジェクトと食い違うとき、内訳書の実際の案件 ID を食い違いとして判定部品へ返す | 42.10 | `projectMismatch`（P0）, `requireProjectScope`（P0） | Service |
| 見積依頼の食い違いの解決 | Middleware | 経路の案件と見積依頼の案件が食い違うとき、見積依頼の実際の案件 ID を食い違いとして判定部品へ返す | 42.11 | `projectMismatch`（P0）, `requireProjectScope`（P0） | Service |
| 404 の分類 | Frontend/Util | 見積依頼の画面の失敗のうち 404（code `NOT_FOUND` を含む）を見つからない種別に分類し、対象ごとの日本語の文言を返す | 10.5, 10.6 | `ApiError`（P0） | - |
| 見積依頼の画面の不在の表示 | Frontend/Page | 一覧・新規作成・詳細・編集の画面が読み込みの 404 で見つからない旨と戻り先のリンクを表示する | 10.5 | `ResourceNotFound`（P0）, 404 の分類（P0） | State |
| 操作の不在のメッセージ | Frontend/Page | 作成・編集の保存・項目の選択の保存・設定の変更・ステータスの変更・論理的な取り除き・受領見積書の保存と論理的な取り除きの 404 で見つからない旨のメッセージを表示する | 10.6 | 404 の分類（P0）, `ItemSelectionPanel`（P1）, `StatusTransitionButton`（P1）, `ReceivedQuotationForm`（P1） | State |

### 決定

**作成の内訳書の所属（42.10）**: 作成の要求が指す内訳書の判定部品の解決関数が、内訳書の案件を引いた後、経路の `projectId` と食い違えば `projectMismatch(内訳書の案件 ID)` を返す。上流の判定部品が内訳書の実際の案件を判定し、範囲外のときだけ `PROJECT_SCOPE_DENIED` を記録し、判定の結果に関わらず汎用の 404 を返す。内訳書の不在は従来どおり null で汎用の 404（記録なし）になるため、食い違いと不在は同じ応答になる。同じプロジェクトの内訳書は従来どおり案件 ID を返し、サービスの存在・論理削除・項目 0 件の確かめへ進む。内訳書を指さない作成（内訳書なし）は従来どおり判定しない。

- 範囲外の内訳書の扱いは変わらない。従来も判定部品が内訳書の案件を判定して範囲外を記録しており（42.4）、食い違いの経路でも同じ形の記録が 1 件残る。変わるのは範囲内の他のプロジェクトの内訳書で、従来は通っていたものが記録なしの汎用の 404 になる
- 内訳書の論理削除は区別しない（Requirement 42 章の「適用の決定」の、見積依頼・受領見積書・内訳書の論理削除を区別せずに案件 ID を引く定めを保つ）。他のプロジェクトの論理削除済みの内訳書は食い違いとして扱い、その案件が範囲外なら記録する（従来も範囲外として記録していた）
- **estimate-creation の 57.4 と置き場所が違う理由**: estimate-creation は内訳書を判定部品で判定せず、サービスの作成の処理の中で所属を照合し、内訳書の不在の符号（`ITEMIZED_STATEMENT_NOT_FOUND`）と同じ応答にした。本機能は 42.4 で内訳書を判定部品で判定しており、内訳書の不在の応答は判定部品の汎用の 404 である。不在と同じ応答にするには食い違いも判定部品で汎用の 404 にする必要があり、サービスで照合すると不在と異なる符号と本文になるか、サービスが汎用の 404 を投げる例外的な形になる。範囲外の記録も既に判定部品が行っており、サービスに置くと記録が二つの層に分かれる。受入基準（属さなければ不在と同じ応答、範囲外だけ記録）と観測できる振る舞いは 57.4 と揃う
- 上流の `projectMismatch` を使うため、上流のタスク63.1 が入るまで本機能は切り替えられない（タスク104.1 の Depends）。上流を待たずに解決関数の中で範囲を判定して null を返す案は、判定と記録を上流の一か所に置く上流の決定（user-authentication の design.md の ProjectScopeGuard の節の「食い違いの記録（39.8）」）に反するため採らない
- 更新の要求は内訳書を指さない（更新の本文の検査は名前・見積依頼方法・内訳書を本文に含める設定だけを受け取る）ため、更新の側には置かない

**食い違いの記録（42.11）**: user-authentication の design.md の ProjectScopeGuard の節の「食い違いの記録（39.8）」に従う。`requireEstimateRequestProjectScope` の解決関数は、経路に `projectId` があり見積依頼の案件と食い違うとき、null ではなく `projectMismatch(見積依頼の案件 ID)` を返す。判定と記録（見積依頼の案件が範囲外のときだけ `PROJECT_SCOPE_DENIED`）と、判定の結果に関わらない汎用の 404 は上流の判定部品が行う。見積依頼の不在は従来どおり null を返し、記録しない。範囲内の案件どうしの食い違い（経路の誤り）は記録しない。見積依頼の論理削除は区別しない（Requirement 42 章の「適用の決定」）ため、論理削除済みの見積依頼の食い違いもその案件が範囲外なら記録する（`/api/estimate-requests/:id` の経路で範囲外の論理削除済みの見積依頼を指したときに記録されるのと揃う）。経路に `projectId` の無い経路（`/api/estimate-requests/:id` と受領見積書の経路）は食い違いが生じず、変わらない。上流のタスク63.1 が入るまで本機能は切り替えられない（タスク104.2 の Depends）。

**改訂（2026-10-29、利用者の判断「推奨案で進める」）**: 本書の「Requirement 42: 案件の閲覧範囲と出力の記録の適用」章の「適用の決定」の二重マウントの項は、食い違いを見積依頼の不在と同じ 404 にするとだけ定め、実装は範囲を判定せず記録しなかった（改訂前の文は同章にそのまま残し、本節を指す改訂の注記を置いた）。改訂後は、食い違いのうち見積依頼の実際の案件が範囲外のものを記録する（42.11）。応答（範囲の内外にかかわらず不在と同じ汎用の 404、データを変えない）は改訂の対象外である。理由は上流の要件39.8 の改訂の記録のとおり（範囲内の案件を経路に置いて範囲外の見積依頼の ID を総当たりする探りが、応答では区別できない一方で記録にも検知にも現れなかったため）。判定部品のファイルの冒頭の注釈（`@fileoverview`）の食い違いの記述にも記録の条件を書き足す。

**既存のテストの書き換え（42.10・42.11）**: 次のテストは食い違いで「範囲を判定しない」ことを主張しており、条文どおりに書き換える（主張を消さない）。

- 単体テスト（`backend/src/__tests__/unit/middleware/estimate-request-project-scope.middleware.test.ts`）の「二重マウントで経路の案件 ID と見積依頼の案件が食い違うときは、範囲を判定せずに不在と同じ 404 にする」: 範囲の判定の回数が 1 回（食い違わない要求の分だけ）であることの主張を、見積依頼の案件が範囲外の場合に記録が 1 件で 404、範囲内の場合に記録なしで 404 を主張する形へ改める
- 同じ単体テストの「作成の要求が指す内訳書の判定（42.4）」は経路にプロジェクトの ID を持たない形で組まれている。経路のプロジェクトと同じ案件の内訳書は通り、範囲内の他のプロジェクトの内訳書は記録なしの汎用の 404、範囲外の他のプロジェクトの内訳書は記録 1 件の汎用の 404 になる場合を、経路にプロジェクトの ID を持つ形で足す（既存の主張は消さない）
- 統合テスト（`backend/src/__tests__/integration/estimate-request-project-scope.api.integration.test.ts`）の「二重マウントの経路で、経路の案件と見積依頼の案件が食い違うと見積依頼の不在と同じ 404 にする」は全案件閲覧の権限の利用者（範囲内どうしの食い違い）で 404 だけを主張しており、条文どおりで変えない。範囲外の案件の見積依頼を範囲内の案件の経路で指す場合（記録が 1 件増える）を足す。同じ describe の「作成の要求が範囲外の案件の内訳書を指すと」のテストは主張を変えず、範囲内の他のプロジェクトの内訳書を指す作成が内訳書の不在と同じ 404 で見積依頼が増えず記録も増えない場合を足す
- 範囲内の他のプロジェクトの内訳書を指す作成が成功することを主張する既存のテストは、2026-10-29 の調査では見当たらない。着手時に backend と e2e の全体で探し、あれば 42.10 に合わせて改める

**404 の分類（10.5・10.6）**: 見積依頼の画面の失敗のうち、`ApiError` の状態コードが 404 のもの（汎用の `NOT_FOUND` と、範囲内の利用者に届く本体の 404 の両方）を見つからない種別に分類する部品を本機能の画面の共通に置き（置き場所は実装時に決める）、対象ごとの日本語の文言を返す。文言の逐語は実装時に決め、本節へ記す。404 は範囲外と不在で同じ応答であり、画面も区別しない（範囲外を示唆する文言を出さない）。再試行で解けないため再試行の釦は出さない。見積依頼の作成の 404 は経路のプロジェクトと要求の内訳書のどちらの不在かを応答から区別できない（いずれも汎用の 404）ため、両方を含む文言とする。取引先の不在など本体の固有の符号を持つ 404 で、本文が日本語のものはその本文を表示する。

**文言の逐語（2026-10-29、タスク105.1 で決定）**: 404 の分類の文言は、見積依頼が対象のとき「見積依頼が見つかりません。存在しないか、削除されています。」、プロジェクトが対象のとき「プロジェクトが見つかりません。存在しないか、削除されています。」、見積依頼の作成のとき「プロジェクトまたは内訳書が見つかりません。存在しないか、削除されています。」、受領見積書が対象のとき「受領見積書が見つかりません。存在しないか、削除されています。」とする（定数 `ESTIMATE_REQUEST_NOT_FOUND_MESSAGE`・`PROJECT_NOT_FOUND_MESSAGE`・`PROJECT_OR_ITEMIZED_STATEMENT_NOT_FOUND_MESSAGE`・`RECEIVED_QUOTATION_NOT_FOUND_MESSAGE`）。共通部品 `ResourceNotFound` の見出しと説明の文に揃え、contract-management のタスク21.1 の文言の型とも揃えた。対象は分類の関数 `getEstimateRequestNotFoundMessage` の第二引数で選ぶ。見積依頼の取得・編集の保存・項目の選択の保存・設定の変更・ステータスの変更・見積依頼の論理的な取り除き・受領見積書の登録は見積依頼、一覧の画面と新規作成の画面の読み込みはプロジェクト、見積依頼の作成は両方を含む文言、受領見積書の更新と論理的な取り除きは受領見積書を対象とする。見積依頼・受領見積書・内訳書の不在の符号（`ESTIMATE_REQUEST_NOT_FOUND`・`ESTIMATE_REQUEST_STATUS_NOT_FOUND`・`RECEIVED_QUOTATION_NOT_FOUND`・`ITEMIZED_STATEMENT_NOT_FOUND`）の本文は対象の ID を含み範囲外の汎用の 404 と文言が異なるため、本文を出さずに対象ごとの文言にそろえる（範囲外と不在を区別しない表示）。それ以外の 404 で本文が日本語のもの（取引先の不在。符号は汎用の `NOT_FOUND`）はその本文を表示する。読み込みの 404 の `ResourceNotFound` は、詳細・編集の画面で対象の名前を「見積依頼」、一覧・新規作成の画面で「プロジェクト」とし、戻り先のリンクの文言はいずれも「プロジェクト一覧に戻る」とする。詳細の画面で従来エラーの欄を持たなかった操作（設定の変更・ステータスの変更・見積依頼と受領見積書の論理的な取り除き）の見つからない旨は、ヘッダーの下の通知の欄（`role="alert"`）に表示する。ステータスの変更は部品 `StatusTransitionButton` のエラーの通知（`onError`）を詳細の画面がこの欄へ結ぶ（従来は詳細の画面が `onError` を渡しておらず、ステータスの変更の失敗は 404 以外も表示されていなかった。結んだ後は 404 以外の失敗も部品の従来の文言でこの欄に出る）。受領見積書の登録・更新の 404 は、詳細の画面の保存の処理が失敗をフォームへ伝え、フォームの既存の保存のエラーの欄に表示する

文言の定数と 404 の分類は `frontend/src/utils/estimateRequestNotFound.ts` に置く（タスク105.1）

**読み込みの表示（10.5）**: 詳細・編集の画面は見積依頼の読み込みの 404 で、一覧・新規作成の画面はプロジェクトの読み込み（一覧の取得とプロジェクトの取得、新規作成のフォームの内訳書の一覧の取得）の 404 で、共通部品 `ResourceNotFound` を表示する。詳細・編集の経路は案件の ID を持たず、見積依頼を読めないと案件が分からないため、戻り先はプロジェクトの一覧とする。一覧・新規作成の画面の戻り先もプロジェクトの一覧とする。詳細の画面は見積依頼・項目・受領見積書を同時に読むため、いずれかが 404 なら見積依頼が見つからない表示にする。404 以外の失敗の従来の文言（取得の失敗）と再試行の釦は残す。

**操作のメッセージ（10.6）**: 見積依頼の作成・編集の保存は画面の既存のエラーの欄に、項目の選択の保存は項目選択のパネルの既存のフィードバックに（Requirement 4.9 の選択状態の復元は保つ）、ステータスの変更は既存のエラーの通知に（詳細の画面はもともと `StatusTransitionButton` の失敗の通知を受け取っておらず、ステータスの変更の失敗は何も表示されていなかった。タスク105.1 でこれを繋いだため、404 以外の失敗も部品の従来の文言で表示されるようになった。2026-10-30、機能検証の指摘で書き添えた）、受領見積書の登録・更新はフォームの既存の保存のエラーの欄に、見つからない旨を表示する。見積依頼の論理的な取り除きは、従来は失敗で画面全体を取得の失敗の表示へ置き換えていたが、404 では見つからない旨を表示する。見積依頼方法と内訳書を本文に含める設定の変更と受領見積書の論理的な取り除きは従来エラーを握りつぶしていたため、404 で見つからない旨を表示する（404 以外の失敗の扱いは本追加の対象外）。見積依頼文の取得（Requirement 6 のパネル）・受領見積書のプレビュー用の URL の取得・出力（Requirement 5・35）は、画面を読み込んだ後の付随の読み取りで、従来の表示が英語でも汎用の障害でもない（見積依頼文を取得できない旨、プレビューを使えない表示、出力の失敗の文言）ため本追加の対象としない。

### Requirements Traceability

| Requirement | Summary | Components | Interfaces | Flows |
|-------------|---------|------------|------------|-------|
| 10.5 | 画面の読み込みの 404 で見つからない旨と戻り先のリンク | 見積依頼の画面の不在の表示, 404 の分類 | `ResourceNotFound` | - |
| 10.6 | 操作の 404 で見つからない旨のメッセージ | 操作の不在のメッセージ, 404 の分類 | `ItemSelectionPanel`, `StatusTransitionButton`, `ReceivedQuotationForm` | - |
| 42.10 | 作成の要求が指す、経路のプロジェクトに属さない内訳書は不在と同じ 404、範囲外だけ記録 | 作成の内訳書の所属の照合 | `POST /api/projects/:projectId/estimate-requests`, `projectMismatch` | 見積依頼作成フロー |
| 42.11 | プロジェクトの配下の経路の食い違いは不在と同じ 404、見積依頼の案件が範囲外なら記録 | 見積依頼の食い違いの解決 | `requireProjectScope`, `projectMismatch` | - |

### Error Handling

| 失敗 | 挙動 | 根拠 |
|---|---|---|
| 作成の要求が範囲内の他のプロジェクトの内訳書を指す | 内訳書の不在と同じ汎用の 404。見積依頼を作成せず、記録しない | 42.10 |
| 作成の要求が範囲外のプロジェクトの内訳書を指す | 内訳書の不在と同じ汎用の 404。見積依頼を作成しない。`PROJECT_SCOPE_DENIED` を 1 回記録する（対象は内訳書の案件） | 42.4, 42.10 |
| プロジェクトの配下の経路で、範囲外の案件の見積依頼を指す | 不在と同じ汎用の 404。データを変えない。`PROJECT_SCOPE_DENIED` を 1 回記録する（対象は見積依頼の案件） | 42.11 |
| プロジェクトの配下の経路で、範囲内の他の案件の見積依頼を指す | 不在と同じ汎用の 404。データを変えず、記録しない | 42.11 |
| 画面の読み込みが 404 を受ける | `ResourceNotFound` で見つからない旨と戻り先のリンク。取得の失敗の文言と再試行の釦を出さない | 10.5 |
| 作成・保存・設定の変更・ステータスの変更・論理的な取り除きが 404 を受ける | 見つからない旨の日本語のメッセージ。応答の英語の文言と操作の失敗の汎用の文言を出さず、握りつぶさない | 10.6 |

### Testing Strategy

- **単体（backend）**: 判定部品の単体テストの書き換えと追加（42.10・42.11。上の「既存のテストの書き換え」）
- **統合（backend）**: 範囲内の他のプロジェクトの内訳書を指す作成が存在しない内訳書と同じ 404 になり、見積依頼が増えず記録も増えないこと、範囲外のプロジェクトの内訳書では同じ 404 で記録が 1 件増えること（42.10）。範囲外の案件の見積依頼を範囲内の案件の経路で指すと 404 で記録が 1 件増え、範囲内の他の案件では増えず、不在の見積依頼でも同じ 404 で増えないこと（42.11）
- **単体（frontend）**: 404 の分類、各画面が読み込みの 404 で `ResourceNotFound` を表示し取得の失敗の文言と再試行の釦を出さないこと、各操作が 404 で見つからない旨を表示し英語の文言と汎用の失敗の文言を出さないこと（現状で赤になることを先に示す。10.5・10.6）
- **E2E**: 担当外の利用者が見積依頼の詳細・編集の URL を直接開くと見つからない旨とプロジェクトの一覧へのリンクが表示され、存在しない見積依頼の表示と同じになること、範囲外のプロジェクトの見積依頼の一覧・新規作成の URL ではプロジェクトが見つからない旨が表示されること（10.5）。開いた後に見積依頼が論理的に取り除かれた状態で、項目の選択の保存・ステータスの変更・受領見積書の登録などを行うと見つからない旨のメッセージが出ること（10.6）。範囲外の案件の見積依頼を範囲内の案件の経路で指す要求が 404 になり監査の記録が 1 件増えること（42.11。上流の要件39.8 の E2E の被覆も兼ねる）、範囲内の他のプロジェクトの内訳書を指す作成が 404 になり見積依頼が作成されないこと（42.10）
- 挙動の変更であるため RED → GREEN で進める（タスク104.1・104.2・105.1）

## 2026-10-30 の追加: 受領見積書の経路の食い違いの記録と、見積依頼文のコピー・メールで開く操作の出力の記録（Requirement 42.12〜42.16）

### Overview

**Purpose**: 利用者の判断（2026-10-30「推奨案で進める」）で起票した二件を設計として固定する。(1) 見積依頼の配下の受領見積書の経路で、経路で指定した見積依頼に属さない受領見積書を不在と同じ汎用の 404 にし、受領見積書の実際の案件が閲覧範囲外なら範囲外の拒否として記録する（42.12。user-authentication の要件39.8 とその 2026-10-30 の改訂〔対象のデータが論理削除済みでも実在して実際の案件が範囲外なら記録する。同 spec の design.md の ProjectScopeGuard の節の「対象のデータの論理削除の扱い」〕の本機能への適用）。(2) 見積依頼の詳細画面のクリップボードへのコピーと、見積依頼文をメールクライアント・Gmail で開く操作を、出力の記録の成功の後にだけ行う（42.13〜42.16。user-authentication の要件40.10・40.11 と、同 spec の design.md の ExportAuditService の節の「見積依頼の詳細画面のコピーとメールで開く操作の種別」）。

**Impact（既存前提の是正。2026-10-30 の調査）**:

1. 受領見積書の経路は二つにマウントされている（`/api/estimate-requests/:id/quotations` と `/api/quotations`）。経路の部品は `mergeParams: true` で作られ、配下の `/:id` の経路（詳細の取得、更新、論理的な取り除き、プレビュー用の署名付きURLの発行の四つ）では子の `:id`（受領見積書）が親の `:id`（見積依頼）を上書きする（Express の `mergeParams` は名前が重なると子の値を優先する）。判定部品 `requireReceivedQuotationProjectScope` は受領見積書の ID だけから案件を引くため、経路で指定した見積依頼は読まれない。そのため範囲内の別の見積依頼（同じ案件か範囲内の別の案件）の受領見積書を指す要求が 404 にならず通り、存在しない見積依頼の ID を経路に置いても通る。範囲外の案件の受領見積書は受領見積書の実際の案件で判定され、従来から不在と同じ汎用の 404 で `PROJECT_SCOPE_DENIED` が記録されている（受領見積書と見積依頼の論理削除は区別しない）。所在は次の 3 ファイル
   backend/src/app.ts
   backend/src/routes/received-quotation.routes.ts
   backend/src/middleware/estimate-request-project-scope.middleware.ts
2. 画面は受領見積書の配下の `/:id` の経路を使わない。画面の API の部品は見積依頼の配下の経路を登録と一覧（`POST /` と `GET /`）にだけ使い、詳細・更新・論理的な取り除き・プレビューは `/api/quotations/:id` を使う（2026-10-30 に frontend/src の全体を検めた）。画面の API の部品の所在は次のファイル
   frontend/src/api/received-quotations.ts
   - e2e/ と backend のテストにも見積依頼の配下の `/:id` の経路を呼ぶものは見当たらない（Claude Vision の E2E の後始末が呼ぶ `received-quotations` の経路は別の経路で、本件と関わらない）。したがって画面の変更は要らない
3. 見積依頼の詳細画面のクリップボードへのコピーは二か所ある。見積依頼文のパネル（`EstimateRequestTextPanel`）の内部の部品 `InlineCopyButton` が宛先・表題・本文を一つずつ書き込み（Requirement 7.1〜7.4）、アクションの欄の `ClipboardCopyButton` が選択した項目の一覧（任意分類・工種・名称・規格・単位・数量のタブ区切り）を書き込む。どちらも `navigator.clipboard.writeText` を直接呼び、出力の記録を経ない。本書の当初の設計は `ClipboardCopyButton` を Requirement 7 の部品としているが、実装ではパネルの内部の部品が Requirement 7 を受け持ち、`ClipboardCopyButton` は選択した項目の一覧のコピーになっている
4. 「メールで開く」は活性時にアンカー（`href` に mailto の URL）で、「Gmailで開く」はクリックの処理の中の `window.open` で起動し、どちらも出力の記録を経ない（「見積依頼文のメーラーワンクリック転記 - 設計追記（Requirement 41）」章）。パネルは見積依頼と案件の ID を受け取っていない

### 受入基準の置き場所の判断

- 42.12〜42.16 は Requirement 42 の続きの番号とした。42.12 は同要件の In scope（本機能の API への閲覧範囲の適用）の内側にある受領見積書の経路の応答と記録、42.13〜42.16 は同要件の出力の記録（42.8・42.9）の対象を広げるものである。新しい Requirement を立てると、同じ API と同じ詳細画面の出力の記録の定めが二つの要件に分かれる。目的・In scope・Out of scope は改訂した（requirements.md の Requirement 42 の改訂の記録）
- 42.12 は 42.11（プロジェクトの配下の経路の食い違い）と同じ型であるが、経路の親が見積依頼で対象が受領見積書であるため別の受入基準とした
- 既存の受入基準の条文は改訂していない。受領見積書の二重マウントで食い違いが生じないとしていたのは本書の Requirement 42 章の「適用の決定」と 2026-10-29 の章の Out of Boundary であり、それぞれに改訂の注記を置いた

### Boundary Commitments

#### This Spec Owns
- 受領見積書の経路の引数名を見積依頼の経路の引数名と分けることと、受領見積書の判定部品の解決関数が、経路に見積依頼の ID があり受領見積書がその見積依頼に属さないとき、上流の `projectMismatch`（受領見積書の実際の案件 ID）を返すこと（42.12）
- 見積依頼の詳細画面のクリップボードへのコピー（パネルの宛先・表題・本文、アクションの欄の選択した項目の一覧）を上流の `runRecordedClipboardWrite` で包むこと（42.13・42.14）
- 「メールで開く」「Gmailで開く」の起動を出力の記録の成功の後に行うこと（42.15・42.16）
- 上の振る舞いを主張する本機能のテストの追加と、既存のテストの追随

#### Out of Boundary
- 判定と記録の実体（user-authentication の `requireProjectScope`・`projectMismatch`・`recordProjectScopeDenied`）と記録の内容（同要件39.7）。上流の部品の契約と振る舞いは変えない（同 spec のタスク66.1 が確かめる）
- 出力の種別の列挙と記録の受け口、包み `runRecordedClipboardWrite`・`runRecordedExport` の振る舞い（user-authentication の要件40.9〜40.11。種別の追加は同 spec のタスク67.1）
- `/api/quotations` の経路の URL と応答、受領見積書の OpenAPI の経路（`/api/quotations/{id}` の引数名は文書の上の名前であり、経路の部品の引数名を改めても URL は変わらない）。2026-10-31 に OpenAPI の引数名を実装に合わせて `{quotationId}` へ改めた（「決定」の節のタスク106.1 の項の改訂の注記）
- 見積依頼文の生成の内容（Requirement 6）、メールの URL の組み立て（`mail-launcher` の `buildMailtoUrl`・`buildGmailComposeUrl`）、活性の条件と非活性の理由の表示（Requirement 41.8〜41.10）
- Requirement 7.6（クリップボードの API が使えないときのフォールバック）。包みはクリップボードの API の無い環境で記録を要求せずに失敗を返し、本追加はその扱いを変えない

#### Allowed Dependencies
- 本機能の判定部品 → user-authentication の `projectMismatch`（既存の依存）
- 本機能の画面 → `runRecordedClipboardWrite`・`runRecordedExport`・`EXPORT_RECORD_FAILED_MESSAGE`（`frontend/src/api/export-audit.ts`。既存の依存）

### Components and Interfaces

| Component | Layer | Intent | Req | Key Deps | Contracts |
|-----------|-------|--------|-----|----------|-----------|
| 受領見積書の食い違いの解決 | Middleware | 経路の見積依頼に属さない受領見積書の実際の案件 ID を食い違いとして判定部品へ返す | 42.12 | `projectMismatch`（P0）, `requireProjectScope`（P0） | Service |
| 記録されるコピー | Frontend/Component | パネルの宛先・表題・本文とアクションの欄の選択した項目の一覧のコピーを、記録の成功の後にだけ書き込み、記録の失敗では何も書かずにエラーメッセージを表示する | 42.13, 42.14 | `runRecordedClipboardWrite`（P0） | State |
| 記録されるメールの起動 | Frontend/Component | 「メールで開く」「Gmailで開く」を記録の成功の後にだけ起動し、記録の失敗では開かずにエラーメッセージを表示する | 42.15, 42.16 | `runRecordedExport`（P0）, `mail-launcher`（P1） | State |

### 決定

**受領見積書の経路の食い違い（42.12）**: 受領見積書の経路の部品の `/:id` の経路の引数名を受領見積書の名前（例 `quotationId`）へ改め、見積依頼の経路の引数名（`id`）と分ける。ID の形式の検査の構造（`receivedQuotationIdParamSchema`）と各経路の本体が読む引数名も合わせて改める。どちらの引数名を改めるかは、画面と OpenAPI の URL を変えない範囲で実装時に決めて本節へ記す（既定は子を改める）。`requireReceivedQuotationProjectScope` の解決関数は、受領見積書の行から親の見積依頼の ID とその案件 ID を引き、経路に見積依頼の ID があり受領見積書の見積依頼と食い違うとき `projectMismatch(受領見積書の案件 ID)` を返す。上流の判定部品が実際の案件を判定し、範囲外のときだけ `PROJECT_SCOPE_DENIED` を記録し、判定の結果に関わらず汎用の 404 を返す。

- 受領見積書の不在は従来どおり null で汎用の 404（記録なし）になり、食い違いと不在は同じ応答になる。経路の見積依頼に属する受領見積書は従来どおり案件 ID を返し、本体の不在・論理削除の 404、409、400 へ進む
- 受領見積書と見積依頼の論理削除は区別しない（Requirement 42 章の「適用の決定」と上流の 39.8 の 2026-10-30 の改訂）。範囲外の案件の論理削除済みの受領見積書を食い違いの経路で指しても記録する
- 経路の見積依頼そのものの範囲は判定しない。記録の対象は対象のデータ（受領見積書）の実際の案件であり、42.11 の判定（経路の案件でなく見積依頼の実際の案件で判定する）と上流の 39.8 の設計に揃える。経路の見積依頼が存在しなくても、受領見積書がそれに属さないので食い違いとして扱う
- 同じ案件の別の見積依頼の受領見積書と範囲内の他の案件の受領見積書は、判定が `allowed` となり記録しない（経路の誤り）。変わるのはこれらの要求で、従来は通っていたものが記録なしの汎用の 404 になる。範囲外の案件の受領見積書の応答と記録は変わらない
- `/api/quotations` の経路は経路に見積依頼の ID を持たず、食い違いが生じないため振る舞いは変わらない。登録と一覧（見積依頼の配下の `POST /` と `GET /`）は見積依頼の判定部品で判定しており変わらない
- 上流の判定部品へ照合を移す案は採らない。親のデータと対象の照合は各業務 spec の解決関数が受け持つ上流の定め（user-authentication の design.md の ProjectScopeGuard の節）に従う。見積依頼の配下の `/:id` の経路を閉じる案は、画面が使っていなくても API の利用者の経路を予告なく変えるため採らない
- 経路の部品の冒頭の注釈（`mergeParams` の理由）と判定部品のファイルの冒頭の注釈に食い違いの扱いを書き足す
- 上流のタスク66.1（論理削除済みの対象でも実際の案件で記録することの確かめ）に依存する（各 spec の切り替えを 66.1 に依存させる上流の起票の定め）
- **実装の決定（2026-10-30、タスク106.1）**: 子（受領見積書の経路の部品）の引数名を改めた。`/:id` の四つの経路を `/:quotationId` にし、ID の形式の検査の構造 `receivedQuotationIdParamSchema` の鍵と各経路の本体が読む引数も `quotationId` にした。親のマウント（`/api/estimate-requests/:id/quotations`）と登録・一覧の経路（`estimateRequestIdForQuotationSchema` の `id`）は変えていない。解決関数は受領見積書の行から見積依頼の ID と案件 ID を引き（`findOwnerOfReceivedQuotation`）、親の経路の引数 `id` があり受領見積書の見積依頼と異なるとき `projectMismatch(受領見積書の案件 ID)` を返す。受領見積書の引数名に `id` を渡された場合は親の値が子に上書きされて読めないため照合しない。URL は変わらず、`docs:generate` で作り直した OpenAPI の文書にも差分は出なかった（文書の `/api/quotations/{id}` の引数名は注釈の上の名前のまま）
  - 引数名を改めたことに伴う唯一の外から見える変化は、形式の誤った受領見積書の ID（`/api/quotations/invalid-uuid` など）の 400 の本文の `details[].path` が `id` から `quotationId` に変わることである。状態コードと文言は変わらない。画面は形式の誤った ID を送らず、本文の `details[].path` を読まない。親の引数名を改める案は、登録・一覧の経路の同じ 400 の `path` を変え、見積依頼の判定部品の引数も改める必要があるため採らなかった
  - **改訂（2026-10-31、機能検証の指摘。利用者の判断「推奨案で進める」）**: OpenAPI の注釈の経路の引数名も実装の経路の引数名に合わせ、受領見積書の 4 つの操作（`/api/quotations/{quotationId}` の GET・PUT・DELETE と `/api/quotations/{quotationId}/preview` の GET）の経路の引数名を改め、`docs:generate` で `backend/docs/api-spec.json` を作り直した（差分は 4 つの操作の経路の引数名と引数の説明だけ）。引数の説明に、形式の誤った ID の 400 の `details[].path` が `quotationId` であることを書いた。URL と応答は変わらない。見積依頼の配下の登録・一覧（`/api/estimate-requests/{id}/quotations`）の親の引数名 `id` は変えていない。上の項の「文書の `/api/quotations/{id}` の引数名は注釈の上の名前のまま」は本改訂の前の記録である

**クリップボードへのコピー（42.13・42.14）**: itemized-statement-generation のタスク28.1（`0f1970a5`）と同じ形で、各コピーのクリックの処理の中で `await` を挟まずに上流の `runRecordedClipboardWrite` を呼ぶ（Safari はクリックの処理の中で同期的に始めた書き込みしか許さない）。記録の入力は次のとおりとする。

- パネルの宛先・表題・本文: 種別 `estimate_request_text_clipboard`、案件は見積依頼の案件、対象は見積依頼の ID、件数は 1。宛先だけのコピーも記録する（宛先は取引先の連絡先であり、項目ごとに記録の要否を分けると基準が増える）。パネルへ見積依頼の ID と案件の ID を渡す props を足す
- アクションの欄の選択した項目の一覧: 種別 `estimate_request_items_clipboard`（下の「案の比較（種別）」の案 A。利用者の判断）、案件は見積依頼の案件、対象は選択した項目の ID（内訳書の Excel の `estimate_request_xlsx` と同じ）、件数は選択した項目の数。`ClipboardCopyButton` へ記録の入力を渡す props を足す
- 中身は記録の成功の後にだけ作る。記録の失敗では何も書かず、`EXPORT_RECORD_FAILED_MESSAGE` を表示する。記録の成功の後の書き込みの失敗は各部品の従来の表示（`ClipboardCopyButton` の「コピーに失敗しました」、パネルは従来どおり表示しない）のままとする。記録の要求中はボタンを止める。表示の置き場所（パネルは `role="alert"` の欄、`ClipboardCopyButton` はボタンの近く）は実装時に決めて本節へ記す

**メールクライアントで開く操作を記録の対象にするか（42.15・42.16）**: 次の案を比べ、案 A を推奨した。記録の種別の追加（上流の改訂）と、記録の失敗でメールを開かない振る舞いの変化を伴うため利用者の判断を仰ぎ、利用者の判断（2026-10-30、案 A）で案 A に決まった。専用の種別 `estimate_request_text_mail` で記録し、記録の成功の後に開き、失敗では開かずに中止の文言を出す。

| 案 | 内容 | 長所 | 短所 |
|---|---|---|---|
| A（推奨） | 記録する。上流に種別 `estimate_request_text_mail`（案件必須）を足す | 見積依頼文の持ち出しの経路を全て記録し、記録の基準が経路で変わらない。種別でコピーとメールを見分けられる | 上流のタスク67.1 の種別の追加を広げる起票の改訂が要る。記録の失敗でメールを開けない |
| B | 記録する。種別はコピーの `estimate_request_text_clipboard` を使う | 上流の変更が要らない | 種別の名前と操作が食い違い、監査ログの検索で経路を見分けられない |
| C | 記録しない | 変更が要らない | コピーを記録しても同じ内容をメールで開く操作で記録なしに持ち出せる。Gmail で開く操作は内容を URL に載せて外部のサービスへ送る |

- 理由: 「メールで開く」「Gmailで開く」は見積依頼文の宛先・表題・本文をそのままアプリの外へ渡す操作であり、コピーと同じ持ち出しの経路である。Gmail で開く操作は内容を URL に載せて Google のサービスへ送るため、手元へのコピーより外へ出る度合いが大きい。上流がコピーの種別を設けた理由（どの出力かを種別で見分ける）と、内訳書の Excel とコピーを種別で分けた先例（`itemized_statement_xlsx` と `itemized_statement_clipboard`）から、経路ごとの種別とする
- 起動の形: 記録の入力は種別 `estimate_request_text_mail`、見積依頼の案件、対象は見積依頼の ID、件数は 1 とし、上流の `runRecordedExport` の生成の処理で起動する。「メールで開く」はアンカーのまま、クリックの既定の動作を止めて記録を要求し、成功の後に mailto の URL へ移る（`href` は残し、既存の E2E が主張するリンクの描画を保つ）。「Gmailで開く」は、記録を待ってから `window.open` すると利用者の操作による起動の扱いが切れてポップアップが止められうるため、クリックの処理の中で同期的に空の新しいタブを開き、記録の成功の後に Gmail の作成画面の URL へ移し、記録の失敗ではそのタブを閉じる。参照元を Gmail へ渡さない（従来の `noopener,noreferrer`）保ち方と、mailto の起動が記録の待ちの後も各ブラウザで働くことは、実装時に本番ビルドの画面を Chromium と WebKit で確かめて本節へ記す（itemized-statement-generation のタスク28.1 の実ブラウザの確認の形）
- 記録の失敗ではメールクライアントも Gmail も開かず、パネルの `role="alert"` の欄に `EXPORT_RECORD_FAILED_MESSAGE` を表示する。記録の要求中は両ボタンを止める

**案の比較（種別。選択した項目の一覧のコピー）**: アクションの欄の `ClipboardCopyButton` の中身は見積依頼文ではなく、内訳書の項目の選択の一覧（内訳書の Excel と同じ項目）である。次の案を比べ、案 A を推奨し、利用者の判断（2026-10-30、案 A）で案 A に決まった。

| 案 | 内容 | 長所 | 短所 |
|---|---|---|---|
| A（推奨） | 上流に種別 `estimate_request_items_clipboard`（案件必須）を足す | 種別でどのデータが持ち出されたかを見分けられる（上流がコピーの種別を内訳書と分けた理由と同じ） | 上流のタスク67.1 の起票の改訂が要る |
| B | 見積依頼文の種別 `estimate_request_text_clipboard` を使う | 上流の変更が要らない | 上流の定める種別の意味（見積依頼文の宛先・表題・本文）と食い違う |
| C | 記録の対象にしない | 変更が要らない | 内訳書の Excel を記録しても同じ項目をコピーで記録なしに持ち出せる |

**上流を待つ理由**: タスク106.1 は上流のタスク66.1（論理削除済みの対象でも実際の案件で記録する方針の確かめ）に、タスク107.1 は上流のタスク67.1（種別の追加）に依存する。利用者の判断（案 A）を受け、上流の 67.1 は `estimate_request_text_clipboard`・`estimate_request_text_mail`・`estimate_request_items_clipboard` の 3 種別を足す形へ改訂した（user-authentication の要件40.10 の改訂の記録、2026-10-30）。

**実装の記録（タスク107.1、2026-10-30）**:

- 置き場所: 見積依頼文のパネル（`EstimateRequestTextPanel`）は props に `estimateRequestId` と `projectId`（必須）を足し、詳細の画面が見積依頼の ID と案件の ID を渡す。パネルの内部の `InlineCopyButton` は記録の入力と、記録の開始・失敗をパネルへ知らせる関数を受け取る。`ClipboardCopyButton` は props に記録の入力 `exportRecord`（必須）を足し、詳細の画面が種別 `estimate_request_items_clipboard`・見積依頼の案件・選択した項目の `estimateRequestItemId`（表示順）・選択した項目の数を渡す。各コピーのクリックの処理は、押し直しの判定と表示の状態の切り替えの後、最初の `await` として `runRecordedClipboardWrite` を呼ぶ
- 表示の置き場所: パネルの記録の失敗（宛先・表題・本文のコピーとメールで開く操作で共有）は、パネルの見出しの直下の `role="alert"` の欄に出し、次の操作の開始で消す。`ClipboardCopyButton` の記録の失敗は、ボタンの直後（アクションの欄の中、内訳書の Excel の記録の失敗と同じ置き方）の `role="alert"` の段落に出し、次のコピーの開始で消す。記録の成功の後の書き込みの失敗は、`ClipboardCopyButton` が従来の「コピーに失敗しました」、パネルが従来どおり表示しない。記録の要求中は、各コピーのボタンと、「Gmailで開く」のボタン・「メールで開く」のリンク（`aria-disabled="true"` と無効の見た目にし、クリックは既定の動作を止めて何もしない）を止める
- 「メールで開く」: アンカーの `href`（mailto の URL）は残し、`onClick` で既定の動作を止めて `runRecordedExport`（種別 `estimate_request_text_mail`・見積依頼の案件・見積依頼の ID・件数 1）を呼び、生成の処理で mailto の URL へ移る（`window.location.href` への代入）。中クリック（`onAuxClick` の中ボタン）も同じ処理を通し、既定の動作で記録なしに開かせない。右クリックのメニューのリンクのアドレスのコピーは記録を経ない（`href` を残す設計の帰結）
- 「Gmailで開く」: クリックの処理の中で同期的に `window.open('', '_blank')` で空のタブを開き、開いたタブの `opener` を null にする。記録の成功の後、そのタブの文書に `rel="noreferrer"` のリンクを置いてクリックし、Gmail の作成画面へ移す。記録の失敗（`GENERATION_FAILED` を含む）ではタブを閉じる。空のタブを開けない（ポップアップが止められた）ときは何も開かないため記録を要求しない。参照元を渡さない保ち方: 後から移すにはタブの参照が要るため `noopener` は付けず、`opener` を null にして移った先から元の画面を参照させない。参照元は `noreferrer` のリンクで送らない（本番の nginx の `Referrer-Policy: no-referrer` に頼らない）。タブの操作は mail-launcher の `openMailClient`・`openBlankMailTab`・`navigateMailTab`・`closeMailTab` に置いた（URL の組み立ての関数は副作用を持たないまま）
  - **改訂（2026-10-31、利用者の判断「推奨案で進める」）**: 上の項は 2026-10-30 の決定の記録として残す。空のタブを開けないときに記録を要求しないこと、記録の後の失敗（`GENERATION_FAILED`）でタブを閉じることは変えない。42.17・42.18 の追加により、前者ではポップアップがブロックされた旨と許可を促す文言を、後者では作成画面を開けなかった旨と再操作を促す文言を、パネルの `role="alert"` の欄に表示する。設計は末尾の章「2026-10-31 の追加: Gmail で開く操作の失敗の表示」が持つ
- 画面の破棄: 記録の要求中にパネルが閉じられたら、mailto へは移らず、Gmail の空のタブは閉じる（内訳書の Excel の記録の要求中の破棄と同じ扱い）
- テスト: 単体は `EstimateRequestTextPanel.test.tsx`・`ClipboardCopyButton.test.tsx`・`mail-launcher.test.ts`・`EstimateRequestDetailPage.test.tsx`（記録の要求を API クライアントの `post` の差し替えで模擬し、書き込みは上流の包みの実物）。E2E は `estimate-request-export-audit.spec.ts` の describe「見積依頼文と選択した項目の一覧のコピー・メールで開く操作の事前記録」（42.13〜42.16 の印。「メールで開く」は OS のメールクライアントを起動するため E2E では押さず、単体と下の実ブラウザの確認が受け持つ）
- 実ブラウザの確認（2026-10-30）: テスト環境の本番ビルド（frontend 5174 / backend 3100。frontend は `--force-recreate` で作り直し、配信の束に `estimate_request_items_clipboard` が含まれることを確かめた後）の見積依頼の詳細画面で、Chromium と WebKit の両方で確かめた。手順は itemized-statement-generation のタスク28.1 と同じ形: リポジトリの外（スクラッチパッド）の使い捨てのスクリプトで、E2E の補助（`createSessionUser`・`loginAsUser`）を使い利用者・案件・取引先（メールあり）・内訳書（項目 2 件）・見積依頼（メール、項目 2 件を選択）を DB に作り、ホストの Chromium でブラウザごとに別にログインした storageState を書き出し、Playwright の公式イメージ（`mcr.microsoft.com/playwright:v1.62.0-noble`）の中で `docker run --rm --ipc=host --network host` にリポジトリの `@playwright/test`（1.62.0）を読み取り専用で渡して流した。クリップボードは画面に差し込んだ textarea へのキーボードのコピーで前の中身を入れ、貼り付け（`ControlOrMeta+V`）で読んだ。記録が成功する場合は記録の要求を `page.route` で約 500ms 止めてから実際の backend へ通し（201）、失敗する場合は 500 を返した。Gmail の作成画面の要求は `context.route` で捕まえて空のページを返した（失敗の場合は中断）。mailto の起動は、同じ URL の素のリンクを押したときの観測（Chromium は mailto の要求と `net::ERR_ABORTED`、WebKit は mailto の要求）と比べた。確かめた後にデータと利用者を消した
  - WebKit 26.5（headless）: 本文のコピーは記録の要求が 1 回（種別 `estimate_request_text_clipboard`・見積依頼の案件・見積依頼の ID・件数 1）、要求中はボタンが止まり、記録の応答の後に貼り付けた中身が表示中の本文と一致した。選択した項目の一覧のコピーは記録の要求が 1 回（種別 `estimate_request_items_clipboard`・案件・選択した項目の ID 2 件・件数 2）、貼り付けはタブ区切りの 2 行。記録が 500 のときは、本文・項目の一覧のどちらも記録の要求が 1 回ずつ、記録の失敗の文言の alert が出て、貼り付けは前の中身のまま。「Gmailで開く」は記録の要求中は両ボタンが止まり作成画面の要求が出ず、記録の応答（201）の後に空のタブが `mail.google.com` の作成画面（`view=cm`、宛先つき）へ移り、その要求に `Referer` が無く、移った先の `window.opener` は null、`document.referrer` は空だった。記録が 500 のときは作成画面の要求が出ず、空のタブは閉じ、記録の失敗の文言が出た。「メールで開く」は記録の要求中にリンクが `aria-disabled="true"` になり、記録の応答（201）の後に素のリンクと同じ mailto の起動の観測が出て、画面は詳細の画面のまま。記録の要求を約 6 秒止めた場合（Chromium の利用者の操作の猶予の 5 秒を超える）も同じく起動した。記録が 500 のときは起動の観測が出ず、記録の失敗の文言が出た
  - Chromium 151.0.7922.34（headless。`clipboard-read`・`clipboard-write` を与えた）: 同じ結果
  - 留意: Playwright の WebKit は Safari の利用者の操作の制約を再現せず、headless のブラウザは mailto を OS のメールクライアントへ渡さない（観測は mailto の要求の発生まで）。コピーの包みの呼び出しと空のタブを開く処理がクリックの処理の中で `await` より前に行われることは単体テスト（クリックのイベントの配送が同期で戻った時点で記録の要求が送られていること、`window.open` が呼ばれていること）が担保し、実機の Safari とメールクライアントでの確認は本環境では行えない

### Requirements Traceability

| Requirement | Summary | Components | Interfaces | Flows |
|-------------|---------|------------|------------|-------|
| 42.12 | 見積依頼の配下の経路で、その見積依頼に属さない受領見積書は不在と同じ 404、受領見積書の案件が範囲外なら記録 | 受領見積書の食い違いの解決 | `requireProjectScope`, `projectMismatch` | - |
| 42.13 | 宛先・表題・本文と選択した項目の一覧のコピーは記録の成功の後にだけ書き込む | 記録されるコピー | `runRecordedClipboardWrite`, `POST /api/v1/audit-logs/exports` | クリップボード操作 |
| 42.14 | コピーの記録の失敗では何も書かずエラーメッセージを表示する | 記録されるコピー | `runRecordedClipboardWrite`, `EXPORT_RECORD_FAILED_MESSAGE` | - |
| 42.15 | メールで開く・Gmail で開くは記録の成功の後にだけ起動する | 記録されるメールの起動 | `runRecordedExport`, `POST /api/v1/audit-logs/exports` | - |
| 42.16 | メールで開く操作の記録の失敗では開かずエラーメッセージを表示する | 記録されるメールの起動 | `runRecordedExport`, `EXPORT_RECORD_FAILED_MESSAGE` | - |

### Error Handling

| 失敗 | 挙動 | 根拠 |
|---|---|---|
| 見積依頼の配下の経路で、範囲外の案件の受領見積書（論理削除済みを含む）を指す | 不在と同じ汎用の 404。データとストレージを変えず、署名付きURLを返さない。`PROJECT_SCOPE_DENIED` を 1 回記録する（対象は受領見積書の案件） | 42.12 |
| 同じ経路で、同じ案件の別の見積依頼か範囲内の他の案件の受領見積書を指す | 不在と同じ汎用の 404。データを変えず、記録しない | 42.12 |
| 同じ経路で、存在しない受領見積書を指す | 不在と同じ汎用の 404。記録しない | 42.12 |
| コピーの記録の要求が失敗する | クリップボードへ何も書かず、`EXPORT_RECORD_FAILED_MESSAGE` を表示する | 42.14 |
| 記録の成功の後のクリップボードへの書き込みが失敗する | 各部品の従来の表示。記録は再送しない | 42.13 |
| メールで開く操作の記録の要求が失敗する | メールクライアントも Gmail も開かず（先に開いた空のタブは閉じる）、`EXPORT_RECORD_FAILED_MESSAGE` を表示する | 42.16 |

### Testing Strategy

- **単体（backend）**: 判定部品の単体テストで、経路に見積依頼の ID を持つ形で、属する受領見積書は通り、範囲内の別の見積依頼の受領見積書は記録なしの汎用の 404、範囲外の案件の受領見積書は記録 1 件の汎用の 404、受領見積書の不在は記録なしの 404 になることを足す。既存の「受領見積書の ID は親の見積依頼を経て案件を引く」は問い合わせの選択の形を主張しており、見積依頼の ID を引く形に合わせて改める（範囲の内外と不在の主張は消さない）。所在は次のファイル
  backend/src/__tests__/unit/middleware/estimate-request-project-scope.middleware.test.ts
- **統合（backend）**: 閲覧範囲の統合テストに、見積依頼の配下の経路の詳細の取得・更新・論理的な取り除き・プレビューで、同じ案件の別の見積依頼の受領見積書を指すと不在と同じ汎用の 404 になりデータとストレージが変わらず記録も増えないこと、範囲外の案件の受領見積書（論理削除済みを含む）では同じ 404 で `PROJECT_SCOPE_DENIED` が 1 件増えること（対象は受領見積書の案件）、属する受領見積書では従来どおり通ること、`/api/quotations` の経路が変わらないことを足す。所在は次のファイル
  backend/src/__tests__/integration/estimate-request-project-scope.api.integration.test.ts
- **単体（frontend）**: パネルの宛先・表題・本文のコピーと `ClipboardCopyButton` が、記録の要求の前にクリップボードへ書かず、記録の成功の後に中身を書き、記録の失敗では何も書かずエラーメッセージを出すこと、記録の入力（種別・案件・対象・件数）、要求中にボタンが止まること。「メールで開く」「Gmailで開く」が記録の成功の後にだけ起動し、記録の失敗では起動せず（先に開いた空のタブを閉じ）エラーメッセージを出すこと。既存の `EstimateRequestTextPanel.test.tsx`・`ClipboardCopyButton.test.tsx` の主張（コピーの完了の表示、非活性の条件、mailto のリンクの描画）が記録の成功の模擬のもとで緑のままであることを確かめる
- **E2E**: 見積依頼の詳細画面で、見積依頼文の本文のコピーと選択した項目の一覧のコピーが `POST /api/v1/audit-logs/exports` を種別・案件つきで 1 回要求し、記録の要求中はクリップボードが前の中身のまま、成功の後に中身が書かれること、記録を 500 にすると何も書かれずエラーメッセージが出ること。「Gmailで開く」が記録の後に Gmail の作成画面を開き、記録を 500 にすると開かずエラーメッセージが出ること。見積依頼の配下の経路で範囲外の案件の受領見積書を指す要求が 404 になり監査の記録が 1 件増え、同じ案件の別の見積依頼の受領見積書を指す要求が 404 になること（42.12。上流の要件39.8 の改訂の被覆も兼ねる）。所在は次の 2 ファイル
  e2e/specs/estimate-requests/estimate-request-export-audit.spec.ts
  e2e/specs/estimate-requests/estimate-request-project-scope.spec.ts
- 挙動の変更であるため RED → GREEN で進め、追加したテストが現状で赤になることを先に示す（タスク106.1・107.1）

## 2026-10-31 の是正: 見積依頼の削除の基準時刻をクエリで受け取る

**不具合の芽**（2026-10-31 の調査。利用者の判断「推奨案で進める」）: 画面の `deleteEstimateRequest` は楽観的排他制御の基準時刻 `updatedAt` を DELETE の本文で送り、見積依頼の削除の経路は `validate(deleteEstimateRequestBodySchema, 'body')` で本文を検証していた。画面とサーバーは食い違っておらず現状で削除はできるが、HTTP（RFC 9110）は DELETE の本文に意味を定めておらず、中継の装置やクライアントの実装が本文を落とすと基準時刻が届かず 400 になり、見積依頼を消せなくなる（Requirement 8.4・8.5 を満たせなくなる）。見積書の削除は同じ理由で基準時刻をクエリで受け取る形に改めており（estimate-creation の design.md の章「2026-10-30 の是正: 見積書の削除の基準時刻をクエリで受け取る」、e5fd9877）、同じ形にそろえる。

**是正**: 経路は基準時刻をクエリ（`?updatedAt=`）で受け取り、本文を読まない。検証を `validate(deleteEstimateRequestQuerySchema, 'query')` へ改め（スキーマの名前も本文からクエリへ改めた）、本体は `req.validatedQuery` から読む。画面の `deleteEstimateRequest` は `?updatedAt=` を付けて本文を送らない。本文の受け取りは残さない（見積書の是正と同じく、本文だけの要求は 400）。形式の検査と楽観的排他制御の 409 は従来どおり。判定の順序（`requirePermission` → ID の形式 → `requireEstimateRequestProjectScope` による範囲の判定 → クエリの検証 → 本体）は保ち、範囲外と不在は基準時刻の有無にかかわらず 400 より先に汎用の 404 になる（Requirement 42.2）。OpenAPI の注釈を本文からクエリの引数へ改め、api-spec.json を再生成した。上の API Contract の表の行もクエリへ改めた。受領見積書の論理的な取り除き（`/api/quotations/:quotationId`）はこの是正の時点では本文で基準時刻を受け取っており対象外としたが、利用者の判断を受けて同じ形にそろえた（次の章「2026-10-31 の是正: 受領見積書の論理的な取り除きの基準時刻をクエリで受け取る」）。

**被覆の所在**: 画面の操作の E2E は REQ-8.4 のテスト（`@requirement estimate-request/REQ-8.4`）で、確認のダイアログの後の要求が成功し、その要求の URL に基準時刻のクエリが付き、本文が無いことを主張する。
  e2e/specs/estimate-requests/estimate-request-e2e.spec.ts
後始末の共通の手続きは `deleteEstimateRequestViaApi` で、基準時刻を読み直してクエリで送り、204 以外を失敗にする。見積依頼の E2E の後始末 10 か所（7 本）をこの手続きへ改めた（従来は基準時刻を送らずに 400 を受け、状態コードを見ていなかった）。範囲外の要求の E2E は基準時刻をクエリで送る形へ改めた。
  e2e/helpers/estimate-request-preconditions.ts
  e2e/specs/estimate-requests/estimate-request-project-scope.spec.ts

**テスト**: 単体（経路: クエリで 204 と本体への基準時刻の受け渡し、本文だけで 400、基準時刻なしで 400、形式の不正で 400、404、409。画面の API: URL に基準時刻のクエリが付き、本文の引数を渡さない）、統合（見積依頼の要求をクエリへ改め、本文だけ・基準時刻なしの要求が 400 でデータが残ること、古い基準時刻の 409 でデータが残ることを足した。閲覧範囲の統合テストに、基準時刻の無い要求も範囲外では存在しない ID と同じ 404 になることを足した。検証を範囲の判定の前へ動かすと赤になることを確かめた）。RED は旧実装で、backend の単体 4 件、統合 5 件、frontend の単体 1 件が赤だった。
  backend/src/__tests__/unit/routes/estimate-requests.routes.test.ts
  backend/src/__tests__/integration/estimate-request.api.integration.test.ts
  backend/src/__tests__/integration/estimate-request-project-scope.api.integration.test.ts
  frontend/src/__tests__/api/estimate-requests.test.ts

## 2026-10-31 の是正: 受領見積書の論理的な取り除きの基準時刻をクエリで受け取る

**不具合の芽**（2026-10-31 の機能検証。利用者の判断「推奨案で進める」）: 前の章で見積依頼の削除の基準時刻をクエリへ改めた後も、画面の `deleteReceivedQuotation` は楽観的排他制御の基準時刻 `updatedAt` を DELETE の本文で送り、受領見積書の論理的な取り除きの経路は `validate(deleteReceivedQuotationBodySchema, 'body')` で本文を検証していた。HTTP（RFC 9110）は DELETE の本文に意味を定めておらず、中継の装置やクライアントの実装が本文を落とすと基準時刻が届かず 400 になり、受領見積書を取り除けなくなる（Requirement 11.29・11.30・14.5・14.6 を満たせなくなる）。同じ詳細の画面の中で見積依頼の削除と受け取り方が分かれてもいた。また ocr-retry-e2e.spec.ts と number-format-e2e.spec.ts の受領見積書の後始末は基準時刻を送らずに状態コードを見ておらず、400 で残っても気づけなかった。

**是正**: 前の章と同じ形にそろえる。経路は基準時刻をクエリ（`?updatedAt=`）で受け取り、本文を読まない。検証を `validate(deleteReceivedQuotationQuerySchema, 'query')` へ改め（スキーマの名前も本文からクエリへ改めた）、本体は `req.validatedQuery` から読む。画面の `deleteReceivedQuotation` は `?updatedAt=` を付けて本文を送らない。本文の受け取りは残さない（本文だけの要求は 400）。形式の検査と楽観的排他制御の 409 は従来どおり。判定の順序（`requirePermission` → ID の形式 → `requireReceivedQuotationProjectScope` による範囲の判定 → クエリの検証 → 本体）は保ち、範囲外と不在は基準時刻の有無にかかわらず 400 より先に汎用の 404 になる（Requirement 42.2）。同じ経路の部品は見積依頼の配下（`/api/estimate-requests/:id/quotations/:quotationId`）にも載っているため、配下の経路の取り除きも同じくクエリで受け取る。OpenAPI の注釈を本文からクエリの引数へ改め、api-spec.json を再生成した。上の二つの API Contract の表の行もクエリへ改めた。

**被覆の所在**: 画面の操作の E2E は REQ-11.30 のテスト（`@requirement estimate-request/REQ-11.30`）で、確認のダイアログの後の要求が成功し、その要求の URL に基準時刻のクエリが付き、本文が無いことを主張する。
  e2e/specs/estimate-requests/received-quotation-status-e2e.spec.ts
後始末の共通の手続きは `deleteReceivedQuotationViaApi` で、基準時刻を読み直してクエリで送り、204 以外を失敗にする。受領見積書の E2E の後始末 2 か所（2 本）をこの手続きへ改めた。範囲外の要求の E2E は基準時刻をクエリで送る形へ改めた。
  e2e/helpers/estimate-request-preconditions.ts
  e2e/specs/estimate-requests/ocr-retry-e2e.spec.ts
  e2e/specs/estimate-requests/number-format-e2e.spec.ts
  e2e/specs/estimate-requests/estimate-request-project-scope.spec.ts

**テスト**: 単体（経路: クエリで 204 と本体への基準時刻の受け渡し、本文だけで 400、基準時刻なしで 400、形式の不正で 400、404、409。スキーマの名前の改め。画面の API: URL に基準時刻のクエリが付き、本文を送らない）、統合（受領見積書の要求をクエリへ改め、本文だけ・基準時刻なしの要求が 400 でデータが残ること、古い基準時刻の 409 でデータが残ることを足した。閲覧範囲の統合テストに、基準時刻の無い要求も範囲外では存在しない ID と同じ 404 になることを足し、見積依頼の配下の経路の要求もクエリへ改めた。検証を範囲の判定の前へ動かすと赤になることを確かめた）。RED は旧実装で、backend の単体 7 件（経路 4・スキーマ 3）、統合 6 件（うち 1 件は前のテストの後始末が残した見積依頼による巻き添え）、frontend の単体 1 件が赤だった。
  backend/src/__tests__/unit/routes/received-quotation.routes.test.ts
  backend/src/__tests__/unit/schemas/received-quotation.schema.test.ts
  backend/src/__tests__/integration/received-quotation-status.api.integration.test.ts
  backend/src/__tests__/integration/estimate-request-project-scope.api.integration.test.ts
  frontend/src/__tests__/api/received-quotations.test.ts

## 2026-10-31 の追加: Gmail で開く操作の失敗の表示（Requirement 42.17・42.18）

### Overview

**Purpose**: 利用者の判断（2026-10-31「推奨案で進める」）で、「Gmailで開く」の二つの失敗を利用者に分かる日本語で表示する。(1) ブラウザがポップアップを止めて新しいタブを開けないとき（42.17）、(2) 出力の記録の成功の後に、開いたタブを Gmail の作成画面へ移す処理が例外になったとき（42.18）。どちらも今は何も表示せずに終わる。

**Impact（既存前提の是正。2026-10-31 の調査）**:

1. パネルの「Gmailで開く」の処理（`EstimateRequestTextPanel` の `handleOpenGmail`。タスク107.1、コミット `3cf87a04`）は、クリックの処理の中で mail-launcher の `openBlankMailTab` で空のタブを開き、null（ポップアップが止められた）なら記録を要求せずに何も表示せず戻る。開けたら上流の `runRecordedExport` で記録を要求し、成功の後に `navigateMailTab` で作成画面へ移す。結果が失敗ならタブを閉じ、記録の失敗（`RECORD_FAILED`）のときだけ `EXPORT_RECORD_FAILED_MESSAGE` をパネルの `role="alert"` の欄に出す。作成画面へ移す処理の例外（`GENERATION_FAILED`）ではタブを閉じるだけで何も表示しない。所在は次の 2 ファイル
   frontend/src/components/estimate-request/EstimateRequestTextPanel.tsx
   frontend/src/utils/mail-launcher.ts
2. 既存の単体テストの「空のタブを開けない（ポップアップが止められた）ときは記録を要求しない（Requirement 42.15）」は、記録を要求しないことに加えて `role="alert"` の要素が無いことを主張している。42.17 と矛盾するため、記録を要求しない主張は保ち、alert の主張を 42.17 の文言の表示へ改める（主張を消さない）。作成画面へ移す処理の例外を主張するテストは無い。所在は次のファイル
   frontend/src/components/estimate-request/EstimateRequestTextPanel.test.tsx
3. E2E（見積依頼の出力の記録の E2E）の「Gmailで開く」の 2 本は、記録の成功の後に作成画面を開くことと、記録の 500 で開かずにタブを閉じ記録の失敗の文言を出すことを主張し、ポップアップの拒否と移す処理の例外は扱わない。所在は次のファイル
   e2e/specs/estimate-requests/estimate-request-export-audit.spec.ts

### 受入基準の置き場所の判断

- 42.17・42.18 は Requirement 42 の続きの番号とした。どちらも「Gmailで開く」の出力の記録（42.15・42.16）と同じ処理の失敗の段を定め、記録の要否（42.17 は記録を要求しない、42.18 は記録が残る）を条文に含む。Requirement 42 の In scope は「見積依頼文をメールクライアントで開く操作（Requirement 41）の前の記録」を含み、その失敗の表示は In scope の内側として読めるため、目的・In scope・Out of scope は改訂していない
- Requirement 41（メーラーへのワンクリック転記）へ置く案は採らない。41.3 は起動の成功を定める条文であり、失敗の段の表示と記録の要否を 41 と 42 に分けると、同じ処理の記録の扱いが二つの要件に散るため
- 既存の受入基準の条文は改訂していない

### Boundary Commitments

#### This Spec Owns
- 「Gmailで開く」で空のタブを開けないときの表示（42.17）と、記録の成功の後に作成画面へ移せないときの表示（42.18）
- 二つの文言と表示の置き場所

#### Out of Boundary
- 出力の記録の部品（`runRecordedExport`・`EXPORT_RECORD_FAILED_MESSAGE`）と記録の内容（user-authentication の要件40.9〜40.11）。本追加は部品と記録を変えない
- mail-launcher のタブの操作（`openBlankMailTab`・`navigateMailTab`・`closeMailTab`）の契約。本追加は戻り値と例外を読むだけで変えない
- 「メールで開く」（mailto）の失敗の表示。mailto へのページの遷移は例外になる経路がほぼ無く、利用者の判断の範囲は「Gmailで開く」である。同じ形の穴（記録の後の `GENERATION_FAILED` で何も表示しない）は残り、必要なら別に起票する。加えて、メールソフトを開けなかったこと（既定のメールソフトが無い、利用者が起動を断った等）は画面から検知できない。mailto はブラウザが外部のメールソフトへ渡し、開けたかどうかを画面へ返さないためである（追記 2026-10-31、機能検証の指摘）
- 記録の失敗の表示（42.16）、コピーの記録（42.13・42.14）
- 先送り（利用者の判断（2026-11-01、推奨案で進める））: 「メールで開く」（mailto）でメールソフトを開けなかったこと（既定のメールソフトが無い、利用者が起動を断った等）の検知は行わない。ブラウザが mailto を外部のメールソフトへ渡し、開けたかどうかの結果を画面へ返さないため検知できず、制約として受け入れる（上の「メールで開く」の失敗の表示の項の後半）
- 先送り（利用者の判断（2026-11-01、推奨案で進める））: WebKit（Safari）でポップアップが止められたときに 42.17 の文言が出ることの実ブラウザの確認は、Safari を対応ブラウザに入れると決めたときに確かめる。Playwright の WebKit はポップアップを止めず Safari の「ポップアップウインドウをブロック」の設定を再現できない（下の Testing Strategy の「実施の記録（タスク108.1、2026-10-31）」の WebKit の項）。止められたときの分岐（`window.open` が null）は単体と E2E が主張する
- 先送りの条件が満たされた（追記 2026-11-01）: steering の tech.md の「対応ブラウザ」の節で Safari を対応ブラウザに定めた（利用者の判断 2026-11-01、推奨案で進める）。上の WebKit（Safari）の実ブラウザの確認は、タスク110.1 で実機の Safari（macOS の最新版）を使って確かめ、結果を下の Testing Strategy の「実施の記録」の WebKit の項の続きへ記す

#### Allowed Dependencies
- `EstimateRequestTextPanel` → `runRecordedExport`・mail-launcher（既存の依存。新しい依存は足さない）

### Components and Interfaces

| Component | Layer | Intent | Req | Key Deps | Contracts |
|-----------|-------|--------|-----|----------|-----------|
| Gmail で開く操作の失敗の表示 | Frontend/Component | 空のタブを開けないときと、記録の成功の後に作成画面へ移せないときに、原因と次の行動を示す日本語の文言をパネルの alert の欄に出す | 42.17, 42.18 | `runRecordedExport`（P0）, `mail-launcher`（P1） | State |

### 決定

**文言**: 次の二つとする。文言の定数の名前と置き場所は実装時に決めて本節へ記す（パネルの中の定数か、mail-launcher の隣か）。

- 42.17（ポップアップが止められた）: 「ポップアップがブロックされたため Gmail を開けませんでした。ブラウザの設定でこのサイトのポップアップを許可してください。」
- 42.18（記録の成功の後に作成画面へ移せない）: 「Gmail の作成画面を開けませんでした。もう一度お試しください。」
- 定数（タスク108.1 で決定）: パネルの中のモジュールの定数 `GMAIL_POPUP_BLOCKED_MESSAGE`（42.17）と `GMAIL_COMPOSE_OPEN_FAILED_MESSAGE`（42.18）とした。表示するのはパネルだけであり、mail-launcher はタブの操作だけを持つ（Out of Boundary のとおり契約を変えない）ため、文言をその隣へ置かない。export はしない（テストは文言を完全一致で主張する）

**表示の置き場所**: 記録の失敗と同じ、パネルの見出しの直下の `role="alert"` の欄（コピーとメールで開く操作で共有する欄）に出し、次の操作の開始で消す。欄は一つであり、同時に出る文言は一つである。

**処理の順**:

- 42.17: `openBlankMailTab` が null を返したら、記録を要求せず（`runRecordedExport` を呼ばない）、前の文言を消して 42.17 の文言を出して戻る。記録の要求中の状態（両ボタンを止める）にはしない
- 42.18: `runRecordedExport` の結果が `GENERATION_FAILED`（作成画面へ移す処理の例外）なら、タブを閉じ（従来どおり）、パネルが残っていれば 42.18 の文言を出す。`RECORD_FAILED` は従来どおり `EXPORT_RECORD_FAILED_MESSAGE`。パネルが閉じられた後（記録の要求中の破棄）に生成の処理がタブを閉じて戻った場合は成功の扱いで、文言は出さない（従来どおり）
- 作成画面へ移す処理で例外が出る経路は、開いたタブが記録の待ちの間に利用者に閉じられた・別の文書へ移された（タブの文書へ触れられない）などである。どの例外でも同じ文言とし、原因を区別しない

**記録の扱い（42.15・42.16 と矛盾しないこと）**:

- 42.15 は「開く前に記録を要求し、成功の後にだけ開く」と定める。42.17 はタブを開けず、見積依頼文をどこへも渡さないため、42.15 の「開く操作」の記録の対象に当たらない。記録を要求しないことは 2026-10-30 の決定（空のタブを開けないときは記録を要求しない）のままであり、42.15 と矛盾しない
- 42.16 は記録の要求の失敗の表示であり、42.17（記録の前の失敗）と 42.18（記録の成功の後の失敗）とは段が違う。文言を分け、記録の失敗の文言を記録が成功した場合に出さない
- 42.18 では記録の要求が成功しており、記録は残る。記録は出力の開始の記録であり（user-authentication の要件40.9）、出力の後の失敗で取り消さない。内訳書の Excel・現場調査報告書の PDF（42.8・42.9）で記録の後に生成が失敗した場合と同じ扱いである。利用者がもう一度操作すれば 42.15 のとおり新たに 1 回記録する

**採らなかった案**: ポップアップが止められたときに同じタブで作成画面を開く——記録の前に元の画面を離れ（記録を待てない）、編集中の状態も失わせるため。記録の失敗の文言を流用する——記録が成功した 42.18 で記録できなかったと告げることになり、42.17 では記録を要求していないため。

### Requirements Traceability

| Requirement | Summary | Components | Interfaces | Flows |
|-------------|---------|------------|------------|-------|
| 42.17 | 空のタブを開けないときは記録を要求せず、ポップアップの許可を促す文言を出す | Gmail で開く操作の失敗の表示 | `window.open` | - |
| 42.18 | 記録の成功の後に作成画面へ移せないときはタブを閉じ、再操作を促す文言を出す（記録は残る） | Gmail で開く操作の失敗の表示 | `runRecordedExport`, `POST /api/v1/audit-logs/exports` | - |

### Error Handling

| 失敗 | 挙動 | 根拠 |
|---|---|---|
| 「Gmailで開く」で空のタブを開けない（ポップアップが止められた） | 記録を要求せず、作成画面を開かず、42.17 の文言をパネルの alert の欄に表示する | 42.17, 42.15 |
| 記録の要求が失敗する | 従来どおり、タブを閉じ `EXPORT_RECORD_FAILED_MESSAGE` を表示する | 42.16 |
| 記録の成功の後に作成画面へ移す処理が例外になる | タブを閉じ、42.18 の文言を表示する。記録は残る | 42.18 |
| 記録の要求中にパネルが閉じられる | 従来どおり、タブを閉じ、文言は出さない | 42.15 |

### Testing Strategy

- **単体（frontend）**: パネルの単体テストで、`window.open` が null を返すと記録を要求せず 42.17 の文言が `role="alert"` に出ること（既存の「空のタブを開けない（ポップアップが止められた）ときは記録を要求しない（Requirement 42.15）」の alert が無いことの主張をこの文言の表示へ改め、記録を要求しない主張は保つ）、作成画面へ移す処理が例外になるとタブを閉じ 42.18 の文言が出て記録の要求は 1 回であること、次の操作の開始で文言が消えること、記録の失敗では従来どおり記録の失敗の文言だけが出ることを主張する。所在は次のファイル
  frontend/src/components/estimate-request/EstimateRequestTextPanel.test.tsx
- **E2E**: 出力の記録の E2E に、`window.open` を null を返す形に差し替えて（`page.addInitScript`）「Gmailで開く」を押すと記録の要求が出ず 42.17 の文言が表示されること、開いたタブの文書へ触れられない形にして（記録の成功の後に移す処理を例外にする）作成画面を開かず 42.18 の文言が表示され記録が 1 回であることを主張し、`@requirement estimate-request/REQ-42.17`・`REQ-42.18` の印を置く。後者を E2E で再現できない場合は単体の被覆に寄せ、その理由を本節へ記す。所在は次のファイル
  e2e/specs/estimate-requests/estimate-request-export-audit.spec.ts
- 本番ビルドの画面で、Chromium と WebKit のポップアップの拒否の設定のもとで 42.17 の文言が出ることを確かめ、本節へ記す（タスク107.1 の実ブラウザの確認の形）。確かめられない場合は理由を記す
- 挙動の変更であるため RED → GREEN で進め、追加・改めたテストが現状で赤になることを先に示す（タスク108.1）
- **実施の記録（タスク108.1、2026-10-31）**:
  - E2E の 42.18 は、`page.addInitScript` で `window.open` を包み、実際に開いたタブを使いつつ、返すタブの `document` の読み出しだけを例外（`SecurityError`）にして再現した（閉じる操作は実際のタブへ渡し、タブが閉じたことを `popup.isClosed()` で主張する）。先に、記録の要求中に開いたタブを Playwright で別のオリジンの文書へ移す形を試したところ、42.18 の文言は表示されたが、タブは閉じなかった。利用者の操作で別のオリジンへ移ったタブは、元の画面のスクリプトから閉じられない（ブラウザの制約。mail-launcher の `closeMailTab` は従来どおり例外を握り、そのタブは利用者が閉じる）。この場合も文言は出るため利用者は失敗を知る
  - 実ブラウザの確認（Chromium）: 本番ビルドの画面（テスト環境の frontend）で、Playwright の既定の `--disable-popup-blocking` を外した新しい headless の Chromium を使い、利用者の操作の扱いが切れた後（6 秒後）のクリックで「Gmailで開く」を押した。ポップアップブロッカーが `window.open` を止めて null を返し、記録の要求が出ず、42.17 の文言がパネルの alert に表示された（一時的な spec で確かめ、spec は残していない）。サイト単位のポップアップの拒否の設定（`popups: 2`）は利用者のクリックによる `window.open` を止めなかった（実測）
  - 実ブラウザの確認（WebKit）: 確かめられなかった。Playwright の WebKit はポップアップを止めない（実測: 利用者の操作の無い `window.open` もタブを返す）ため、Safari の「ポップアップウインドウをブロック」の設定を再現できない。WebKit でも止められたときの `window.open` の戻り値は null であり、その分岐は単体と E2E（null を返す差し替え）が主張する
  - 実機の Safari の確認（タスク110.1）: 未確認のまま閉じた（利用者の判断 2026-11-08「未確認のまま閉じる」）。利用者の開発環境は Windows で Safari を動かせず、直近で確かめる手段が無い。確かめた範囲は、Chromium の実ブラウザ（上の項）、WebKit の単体と E2E の null の分岐（上の項）である。Safari で止められたときに `window.open` が null 以外を返す場合だけが未確認の危険として残る。Safari の利用者から「Gmailで開く」を押しても何も起きない・文言が出ないという報告があれば、その時点で別のタスクを起票する

## 2026-11-01 の追加: 見積依頼の作成・更新・論理削除・項目の選択・ステータスの変更の監査ログをトランザクションの中で書く（Requirement 8.6）

### Overview

**Purpose**: 利用者の判断（2026-11-01「推奨案で進めて下さい」。親の推奨「同じ spec の同じ欠陥はまとめて直す。各 1 行で、記録を同じトランザクションの中で書く」）で、見積依頼の作成・更新・論理削除・項目の選択の保存・ステータスの変更の監査ログを、見積依頼の変更と同じトランザクションの中で書く。処理が確定しなかった（巻き戻った）操作の監査ログを残さず、確定した操作だけを従来どおり記録する（8.6）。estimate-creation の Requirement 11.8（タスク70.1、`750843e5`）と同じ直し方である。

**Impact（既存前提の是正。2026-11-01 の調べもの〔読むだけ。HEAD `cda7b00a`〕）**:

1. `EstimateRequestService` の作成（`create`。種別 `ESTIMATE_REQUEST_CREATED`）・更新（`update`。`ESTIMATE_REQUEST_UPDATED`）・論理削除（`delete`。`ESTIMATE_REQUEST_DELETED`）・項目の選択の保存（`updateItemSelection`。`ESTIMATE_REQUEST_ITEMS_UPDATED`）は、いずれも `prisma.$transaction` のコールバックの中で `this.auditLogService.createLog({...})` を第 2 引数（トランザクションのクライアント）を渡さずに呼ぶ。所在は次のファイル
   backend/src/services/estimate-request.service.ts
2. `EstimateRequestStatusService` のステータスの変更（`transitionStatus`。種別 `ESTIMATE_REQUEST_STATUS_CHANGED`）も同じ形である。同じコールバックの中のステータスの変更の履歴（`tx.estimateRequestStatusHistory.create`、Requirement 12.11）は `tx` で書いており、監査ログだけがトランザクションの外にある。所在は次のファイル
   backend/src/services/estimate-request-status.service.ts
3. `AuditLogService` の `createLog(input, tx?)` は、`tx` を受けるとその `tx` で実行者の写しを読み（`snapshotAuditActor`）監査ログの行を書き、`tx` が無いとトランザクションの外の接続で読み書きする。記録の後の副作用は持たない。型（`IAuditLogService`）も `tx` を任意で受ける形で、呼び出し側の型の変更は要らない（estimate-creation の design.md の同じ追加の章の Impact の 2）
4. そのため、記録の後にトランザクションが巻き戻ると（Prisma の既定の制限時間 5 秒の超過、確定の時の失敗など）、見積依頼・項目の選択・ステータスは変わらないのに監査ログだけが残る。逆向き（記録の失敗）は、`createLog` の例外がコールバックから投げられてトランザクションが巻き戻るため、従来から見積依頼の変更も残らない
5. 型の申し送り: 二つのサービスはそれぞれ局所の型 `PrismaTransactionClient` を `PrismaClient` から接続の操作を除いた形（`Omit`）で持ち、コールバックの引数の注記に使う（どちらもファイルの冒頭の型の宣言）。estimate-creation のタスク70.1 では同じ形の局所の型が `createLog` の受ける `Prisma.TransactionClient` へ代入できなかった（同 spec の design.md の同章の「実装（タスク70.1、2026-11-01）」）。本追加でも同じになる見込みが高い

### 受入基準の置き場所の判断

- 8.6 は Requirement 8（見積依頼データ管理）の続きの番号とした。本機能の requirements.md に見積依頼の操作の監査ログを定める受入基準は無い（Requirement 42 の記録は出力の記録と閲覧範囲外の記録である）。記録の対象の五つの操作は Requirement 3・4・9・12 に分かれるが、どれも見積依頼のデータの追跡性の定めであり、Requirement 8 の目的（データの整合性と追跡性）に最も近い
- 五つの操作を一つの条文にまとめた。どれも同じ形の同じ変更（`createLog` に `tx` を渡す）で決まり、同じテストの対照（確定した場合の 1 件）と本体（巻き戻した場合の 0 件）で被覆するため、被覆の印とタスクを分けない

### Boundary Commitments

#### This Spec Owns
- 見積依頼の作成・更新・論理削除・項目の選択の保存・ステータスの変更の監査ログを、見積依頼の変更と同じトランザクションの中で書くこと（8.6）

#### Out of Boundary
- 監査ログの記録の内容（操作の種別・対象・変更の前後）と記録の部品（`AuditLogService`。user-authentication の要件40 の所管）。`createLog` は変えない
- 五つの操作の応答、トランザクションの制限時間（いずれも Prisma の既定のまま）、書き込みの順序と方式、ステータスの変更の履歴（12.11）
- 閲覧範囲外の記録（`PROJECT_SCOPE_DENIED`）と出力の記録（Requirement 42）。user-authentication の要件39.7・40.9 の定めどおりトランザクションの外で書く記録であり、`$transaction` のコールバックの中で書くものではないため、欠陥の型が違い本追加の対象にしない
- 受領見積書のサービス（`ReceivedQuotationService` の `create`・`update`・`delete`）。`$transaction` を使うが `createLog` を呼ばず、監査ログを書かない（2026-11-01 に読んだ範囲）。巻き戻りで監査ログだけが残る形ではなく本追加の対象にしない。受領見積書の操作を監査ログに記録するかは別の判断であり、必要なら別に起票する。所在は次のファイル
  backend/src/services/received-quotation.service.ts
- 追記（2026-11-01、利用者の判断「推奨案で進めて下さい」）: 上の受領見積書の操作の監査ログは、受入基準14.7 として起票した（本書の末尾の章「2026-11-01 の追加: 受領見積書の作成・更新・論理削除の監査ログ（Requirement 14.7）」、タスク111.1）
- 見積依頼文のサービス（`EstimateRequestTextService`）。読み出しだけで、トランザクションも監査ログも持たない
- 本機能の外の同じ形（他の業務のサービスの `$transaction` の中の `createLog`）。本機能の所管ではなく調べ尽くしていない

#### Allowed Dependencies
- 見積依頼のサービスとステータスのサービス → 監査ログのサービスの `createLog` の第 2 引数（トランザクションのクライアント。既存の型が受ける形）

### 決定

**記録をトランザクションの中で書く（8.6）**:

- 直し方: 上の Impact の 1・2 の五か所の `this.auditLogService.createLog({...})` の第 2 引数に、それぞれの `$transaction` のコールバックが受けるトランザクションのクライアント（`tx`）を渡す。各 1 行の変更で、記録の入力（`action`・`actorId`・`targetType`・`targetId`・`before`・`after`）は変えない
- 型の別名: 二つのサービスの局所の型 `PrismaTransactionClient` を `Prisma.TransactionClient` の別名にそろえる（型だけの変更で、キャストは使わない）。`Omit` の形のまま `as` で通す案は、型の食い違いを隠すため採らない。使う所はコールバックの引数の注記だけで、振る舞いは変わらない（estimate-creation のタスク70.1 と同じ形）
- 効果: 監査ログの行と実行者の写しの読み出しが見積依頼の変更と同じトランザクションに入る。トランザクションが確定すれば監査ログも 1 件確定し、巻き戻れば監査ログも書かれない。記録の失敗で見積依頼の変更も巻き戻る振る舞いは従来どおりである
- 副作用の扱い: `createLog` は記録の後の副作用を持たないため、トランザクションの中へ入れて確定の前に外へ漏れるものは無い。実行者の写しの読み出しも同じ `tx` で行う
- 記録の時点: 五か所とも記録はコールバックの最後（変更の後、結果を返す前）のまま変えない。記録の分だけトランザクションの所要が延びるが、行 1 件の作成と写しの読み出し 1 回であり、既定の制限時間 5 秒に対して無視できる
- 実装の記録: 実装時に、変えた五か所、型の別名の扱い、テストの結果を本節へ記す（タスク109.1）
- 実装（タスク109.1、2026-11-01）: `EstimateRequestService` の `create`（`ESTIMATE_REQUEST_CREATED`）・`update`（`ESTIMATE_REQUEST_UPDATED`）・`delete`（`ESTIMATE_REQUEST_DELETED`）・`updateItemSelection`（`ESTIMATE_REQUEST_ITEMS_UPDATED`）と `EstimateRequestStatusService` の `transitionStatus`（`ESTIMATE_REQUEST_STATUS_CHANGED`）の 5 か所の `createLog` の第 2 引数に `tx` を渡した。記録の入力・記録の時点・応答・制限時間・ステータスの変更の履歴は変えていない。二つのサービスの局所の型 `PrismaTransactionClient` を `Prisma.TransactionClient` の別名に改めた（キャストは使っていない）。`Omit` の形のまま `tx` を渡すと tsc が `Argument of type 'PrismaTransactionClient' is not assignable to parameter of type 'TransactionClient'` で失敗することを確かめた（estimate-creation のタスク70.1 と同じ）。使う所は 5 つの `$transaction` のコールバックの注記だけで、振る舞いは変わらない
  - 単体: 見積依頼のサービスの単体の 5 件（内訳書ありの作成・内訳書なしの作成・更新・論理削除・項目の選択の保存）とステータスのサービスの単体の 1 件で、`createLog` の第 2 引数が `$transaction` のコールバックへ渡したクライアントと同じオブジェクトであることを `toBe` で主張する。改修の前（第 2 引数を渡さない形）では 6 件とも `expected undefined to be` で赤だった。`createLog` の呼び出しを引数の数ごと主張していた既存の 3 件（内訳書なしの作成 2 件、内訳書なしの更新の正規化 1 件）は、第 2 引数に `expect.anything()` を足した。backend の単体の全件は 263 ファイル・7275 件が緑
  - 統合: 見積依頼の API の統合テストのファイルの `describe` 「見積依頼の監査ログとトランザクション（Requirement 8.6）」に、巻き戻しの 5 件と確定の対照 1 件を置いた。監査ログは対象の `targetId` と操作の種別で数える（作成の巻き戻しは包みが受けた `targetId`）。改修の前は巻き戻しの 5 件とも監査ログが 1 件残って `expected 1 to be +0` で赤になり、見積依頼・項目・名前・論理削除・項目の選択・ステータスとその履歴の主張は通っていた（巻き戻し自体は従来から起きていて、残っていたのは監査ログだけであることの確認）。改修の後は同ファイルの 39 件が緑。backend の統合の全件は 118 ファイル・1542 件が緑
  - 見積依頼の既存の E2E（e2e/specs/estimate-requests/ の全件）は 358 件が緑（backend の変更だけで frontend は作り直していない）
  - E2E は置かず、E2E の除外の台帳に 8.6 を一件足した（`category` は `data-integrity`、`method` は `integration-test`）。台帳の件数の宣言（`requirement-exclusions-total`）が 130 から 131 へ、統合テストのファイルが機能名つきの印を得たことで機能名を欠く見出しの自機能での解決の数の宣言が 586 から 588 へ動き、いずれも帰属つきで貼り直した

**採らなかった案**: 記録を確定の後にトランザクションの外で書く——確定の後に記録が失敗すると起きた操作の記録が残らず、user-authentication の要件40 の監査の完全さを損なうため採らない。ステータスの変更を別のタスクに分ける——同じ spec の同じ形の欠陥で、同じテストの形で被覆でき、分けると片方だけ直った状態が生じるため採らない。受領見積書のサービスを併せて扱う——監査ログを書いておらず欠陥の型が違うため採らない（Out of Boundary）

### Requirements Traceability

| Requirement | Summary | Components | Interfaces | Flows |
|-------------|---------|------------|------------|-------|
| 8.6 | 見積依頼の作成・更新・論理削除・項目の選択の保存・ステータスの変更が巻き戻ったら監査ログを残さず、確定したら従来どおり 1 件記録する | EstimateRequestService の create・update・delete・updateItemSelection, EstimateRequestStatusService の transitionStatus, AuditLogService の createLog | `POST /api/projects/:projectId/estimate-requests`, `PUT /api/estimate-requests/:id`, `DELETE /api/estimate-requests/:id`, `PATCH /api/estimate-requests/:id/items`, `PATCH /api/estimate-requests/:id/status` | - |

### Error Handling

| 失敗 | 挙動 | 根拠 |
|---|---|---|
| 監査ログの記録の後に五つの操作のトランザクションが巻き戻る（制限時間の超過、確定の時の失敗） | 見積依頼・項目の選択・ステータス・ステータスの変更の履歴も監査ログも残らない。応答は従来どおり（P2028 はエラーハンドラーの 500 など） | 8.6 |
| 五つの操作が確定する | 従来どおり監査ログを 1 件記録する（内容は変えない） | 8.6 |
| 監査ログの記録が失敗する | 従来どおりトランザクションが巻き戻り、見積依頼の変更も残らない | 8.6 |

### Testing Strategy

- **単体（backend）**: 見積依頼のサービスの単体に、作成（内訳書ありと内訳書なし）・更新・論理削除・項目の選択の保存で、ステータスのサービスの単体に、ステータスの変更で、`createLog` が第 2 引数に `$transaction` のコールバックへ渡されたトランザクションのクライアントと同じオブジェクトを受けることを足す（モックの `$transaction` が渡す `tx` を捕まえて `toBe` で比べる）。改修の前は第 2 引数が `undefined` で赤になることを先に示す。所在は次のファイル
  backend/src/__tests__/unit/services/estimate-request.service.test.ts
  backend/src/__tests__/unit/services/estimate-request-status.service.test.ts
- **統合（backend）**: 実際の DB で、記録の後に巻き戻す状況を作る。二つのサービスを統合テストの中で直接組み立て、依存の監査ログのサービスに、本物の `AuditLogService` の `createLog(input, tx)` を呼んでから例外を投げる包みを注入する。五つの操作のそれぞれで、操作が例外で終わり、見積依頼が作られず・名前が変わらず・論理削除されず・項目の選択が変わらず・ステータスとその変更の履歴が変わらず、その操作の種別の監査ログが対象の `targetId` で 0 件であることを主張する（作成の巻き戻しは包みが受けた `targetId` で数える）。改修の前は包みが受ける `tx` が `undefined` のため本物の `createLog` がトランザクションの外で書き、監査ログが 1 件残って赤になることを先に示す。対照として、包まない本物の `AuditLogService` で同じ五つの操作が確定し、その操作の監査ログが 1 件残ることを主張する。`@requirement estimate-request/REQ-8.6` の被覆の印を置き、印を足したら `check:design-measurement-freshness` を名指しで流す。置き場所は既存の見積依頼の API の統合テストのファイル（経路はモジュールの読み込み時にサービスを組み立てるため依存を差し替えられず、サービスを直接組み立てる `describe` を足す）。所在は次のファイル
  backend/src/__tests__/integration/estimate-request.api.integration.test.ts
- **E2E**: 新しい E2E は置かない。巻き戻し（記録の後の制限時間の超過や確定の時の失敗）は画面からもテストの経路の差し替えからも起こせず、確定した場合の振る舞い（応答と監査ログ 1 件）は変えないためである。見積依頼の既存の E2E（e2e/specs/estimate-requests/ の全件）を流し、作成・更新・論理削除・項目の選択・ステータスの変更と閲覧範囲・出力の記録に回帰の起きないことを確かめる。backend の変更だけで frontend は変えないため、テスト環境の frontend の作り直しは要らない
- **E2E の被覆の対象からの除外**: 要件の被覆の関門（`check:req-coverage`）は 8.6 を E2E の適用対象として数え、E2E の印が無いと赤にする。E2E を置かないため、実装で E2E の除外の台帳に 8.6 を一件足す（`category` は `data-integrity`、`alternativeVerification` の `method` は `integration-test` で、上の統合テストのファイルと `@requirement estimate-request/REQ-8.6` を名指す。`criterionText` は条文の逐語）。台帳の件数を宣言する関門があれば宣言を追随させる（estimate-creation のタスク70.1 では `requirement-exclusions-total` が 129 から 130 へ動いた）。所在は次のファイル
  e2e/requirement-exclusions.json
- 挙動の変更であるため RED → GREEN で進め、追加した単体と統合が改修の前に赤になることを先に示す

## 2026-11-01 の追加: 受領見積書の作成・更新・論理削除の監査ログ（Requirement 14.7）

### Overview

**Purpose**: 利用者の判断（2026-11-01「推奨案で進めて下さい」）で、受領見積書の作成・更新・論理削除が確定したときに、その操作の監査ログを見積依頼（8.6）・見積書（estimate-creation の Requirement 11.8）とそろえて 1 件記録する。記録はその操作の変更と同じトランザクションの中で、トランザクションのクライアントを渡して書き（タスク109.1、estimate-creation のタスク70.1 と同じ形）、確定しなかった操作の監査ログを残さない（14.7）。

**Impact（既存前提の是正。2026-11-01 の調べもの〔読むだけ。HEAD `3924e697`〕）**:

1. `ReceivedQuotationService` の作成（`create`）・更新（`update`）・論理削除（`delete`）は、いずれも `prisma.$transaction` のコールバックの中で受領見積書を変えるが、`createLog` を一度も呼ばず、監査ログを書かない。サービスは監査ログのサービスを依存に持たず（依存は `prisma`・`storageProvider`・`projectScopeService`）、三つの操作は操作した利用者を引数に受けない。所在は次のファイル
   backend/src/services/received-quotation.service.ts
2. 監査ログの種別 `RECEIVED_QUOTATION_CREATED`・`RECEIVED_QUOTATION_UPDATED`・`RECEIVED_QUOTATION_DELETED`、その一覧 `RECEIVED_QUOTATION_AUDIT_ACTIONS`、対象の種類 `RECEIVED_QUOTATION_TARGET_TYPE`（`ReceivedQuotation`）は定義済みで、定義の外のどこからも使われていない（backend・frontend・e2e を grep した）。所在は次のファイル
   backend/src/types/audit-log.types.ts
3. サービスを組み立てる所は二つある。受領見積書の経路（遅延の組み立て `getReceivedQuotationService`）と、案件の配下の受領見積書の一覧の経路（`getService`。読み出しだけ）。見積依頼の経路は監査ログのサービスをモジュールの読み込み時に `new AuditLogService({ prisma })` で組み立てて `EstimateRequestService` へ注入している。所在は次のファイル
   backend/src/routes/received-quotation.routes.ts
   backend/src/routes/project-quotations.routes.ts
   backend/src/routes/estimate-requests.routes.ts
4. 受領見積書の状態の遷移の経路は無い。状態の遷移（`statusTransitionSchema`）は見積依頼のステータスの変更（Requirement 12、`ESTIMATE_REQUEST_STATUS_CHANGED`）であり、8.6 の記録の対象である
5. 作成はコールバックの中でファイルをストレージへ送り（手順 7）、更新はコールバックの中で新しいファイルを送り、差し替え前のファイルをストレージから取り除く（手順 4・7）。いずれもトランザクションで巻き戻らない外部の副作用である

### Boundary Commitments

#### This Spec Owns
- 受領見積書の作成・更新・論理削除が確定したときにその操作の監査ログを 1 件記録し、確定しなかった操作の監査ログを残さないこと（14.7）
- 記録に入れる変更の前後の中身（下の「決定」の「記録の中身」）

#### Out of Boundary
- 監査ログの記録の部品（`AuditLogService` と `createLog`。user-authentication の要件40 の所管）と、監査ログの閲覧・出力の画面と API。本追加は部品を変えない
- 新しい監査ログの種別。定義済みの 3 種別に限る（ファイルの差し替え・明細行の変更を分けた種別は足さない。requirements.md の 14.7 の「採らなかった案」）
- 受領見積書の OCR・データパース・ファイルのプレビューの署名付き URL の発行（データを変えない操作）と、受領見積書の一覧・詳細の読み出し
- 三つの操作の応答・検証・楽観的排他制御・トランザクションの制限時間（Prisma の既定のまま）・ファイルの扱い。上の Impact の 5 の外部の副作用（巻き戻ってもストレージのファイルが残る、または取り除かれる）は従来からの性質であり、本追加は直さない。本追加で記録の失敗が新しい失敗の段になるため、記録を外部の副作用より前に置いて新しい窓を作らない（下の「決定」の「記録の時点」）
- 見積依頼の操作の監査ログ（8.6、タスク109.1 で実装済み）と、閲覧範囲外の記録・出力の記録（Requirement 42）

#### Allowed Dependencies
- `ReceivedQuotationService` → `IAuditLogService` の `createLog(input, tx)`（見積依頼のサービスと同じ依存。新しく足す依存）
- 受領見積書の経路と案件の配下の一覧の経路 → `AuditLogService` の組み立て（見積依頼の経路と同じ形）

### 決定

**依存の注入**: `ReceivedQuotationServiceDependencies` に `auditLogService: IAuditLogService` を足し、コンストラクタで受ける（`EstimateRequestServiceDependencies` と同じ形の必須の依存）。二つの経路の組み立てで `new AuditLogService({ prisma })` を渡す。案件の配下の一覧の経路は記録する操作を呼ばないが、必須の依存のため同じく渡す（任意の依存にして省略時に記録しない形は、組み立ての漏れで記録が黙って止まるため採らない）

**操作した利用者**: `create(input, actorId)`・`update(id, input, expectedUpdatedAt, actorId)`・`delete(id, expectedUpdatedAt, actorId)` のように、三つの操作が操作した利用者の ID を受ける。経路は `req.user!.userId` を渡す（ファイルのプレビューの経路が `getFilePreviewUrl(id, req.user!.userId)` で渡している形）。引数の位置は実装時に決めて本節へ記す
- 決めた位置（タスク111.1、2026-11-01）: いずれも最後の引数に足した。`create(input, actorId)`・`update(id, input, expectedUpdatedAt, actorId)`・`delete(id, expectedUpdatedAt, actorId)`。見積依頼のサービス（`update(id, input, actorId, expectedUpdatedAt)`）とは位置が違うが、既存の引数の並びを変えずに足すことを選んだ（既存の呼び出しとテストの引数の意味が入れ替わらない）

**記録の呼び方**: 三つの操作の `$transaction` のコールバックの中で、`this.auditLogService.createLog({ action, actorId, targetType: RECEIVED_QUOTATION_TARGET_TYPE, targetId, before, after }, tx)` を呼ぶ。第 2 引数はコールバックが受けるトランザクションのクライアントである。サービスの局所の型 `PrismaTransactionClient`（`Omit` の形）は `Prisma.TransactionClient` の別名にそろえる（型だけの変更で、キャストは使わない。タスク109.1 で `Omit` の形のままでは tsc が通らないことを確かめた）

**記録の中身**: 見積依頼・見積書の既存の記録と同じく、識別子と名前などの属性だけを入れ、金額は入れない（見積依頼は案件・取引先・内訳書の ID・名前・方法・項目の数、見積書は案件・名前・元の内訳書の ID と名前で、いずれも金額を持たない）。

| 種別 | before | after |
|---|---|---|
| `RECEIVED_QUOTATION_CREATED` | null | `estimateRequestId`・`name`・`submittedAt`・`fileName`・`lineItemCount` |
| `RECEIVED_QUOTATION_UPDATED` | 変更の前の `name`・`submittedAt`・`fileName` | 変更の後の `name`・`submittedAt`・`fileName` |
| `RECEIVED_QUOTATION_DELETED` | `estimateRequestId`・`name`・`submittedAt`・`fileName` | null |

- 入れないもの: NET 金額（`netAmount`）、明細行の中身（名称・数量・単価・金額など）、ファイルの中身とストレージの格納先（`filePath`）。協力業者の金額は取引先との間の社外秘の情報であり、監査ログの一覧と出力（`GET /api/v1/audit-logs` と同 `/export`、JSON）は閲覧の権限（`audit:read`）だけで判定し、案件の閲覧範囲で絞らないため、記録に入れた金額は案件の範囲外の人にも読めるからである。監査ログの目的（誰がいつどの受領見積書を登録し・直し・取り除いたか）には識別子と名前で足りる。金額の変更の経緯を監査ログで追う要望が出たら、別に判断する
- `submittedAt` は ISO 8601 の文字列で入れる。`lineItemCount` は作成で保存した明細行の数（入力が無ければ 0）とする。更新の明細行の数の前後は入れない（変更の前の数を読むための追加の読み出しを持ち込まないため。見積依頼の更新の記録も項目の数を持たない）

**記録の時点**: 記録は、受領見積書のデータベースの変更を済ませた後、かつトランザクションで巻き戻らない外部の副作用の前に置く。

- 作成: レコードと明細行を作った後（手順 6 の後）、ファイルをストレージへ送る前（手順 7 の前）。記録の失敗ではファイルを送らずに巻き戻る
- 更新: 本体の更新の後（手順 6 の後）、差し替え前のファイルをストレージから取り除く前（手順 7 の前）。記録の失敗で差し替え前のファイルを失わない。新しいファイルの送信（手順 4）は記録より前のままで、記録の失敗で新しいファイルがストレージに残るのは、手順 5・6 の失敗と同じ従来の性質である（Out of Boundary）
- 論理削除: 論理削除の更新の後、コールバックの最後。ファイルの取り除きはもとからトランザクションの外（確定の後）である
- 効果: 監査ログの行と実行者の写しの読み出しが受領見積書の変更と同じトランザクションに入る。確定すれば監査ログも 1 件確定し、巻き戻れば監査ログも書かれない。記録の失敗では受領見積書の変更も巻き戻る（8.6 と同じ）。入力の検証・不在・競合で拒否される操作は記録の前に例外で終わり、記録しない

**実装の記録**: 実装時に、変えた所、引数の位置、型の別名の扱い、テストの結果を本節へ記す（タスク111.1）

- 実装（タスク111.1、2026-11-01）: `ReceivedQuotationServiceDependencies` に必須の `auditLogService: IAuditLogService` を足し、受領見積書の経路の `getReceivedQuotationService` と案件の配下の一覧の経路の `getService` の組み立てで `new AuditLogService({ prisma })` を渡した。三つの操作は最後の引数に操作した利用者の ID を受け（上の「操作した利用者」の「決めた位置」）、受領見積書の経路の作成・更新・論理削除が `req.user!.userId` を渡す。記録は上の「記録の中身」の表のとおりで、作成は明細行の保存の後・ファイルの送信の前、更新は本体の更新の後・差し替え前のファイルの取り除きの前、論理削除は論理削除の更新の後（コールバックの最後）に `createLog(input, tx)` で呼ぶ。`submittedAt` は `toISOString()`、`lineItemCount` は金額の補正の後の明細行の数（入力が無ければ 0）とした。局所の型 `PrismaTransactionClient` は `Prisma.TransactionClient` の別名に改めた（キャストは使っていない）。新しい種別は足していない
  - 単体: 受領見積書のサービスの単体の `describe` 「監査ログ（Requirement 14.7、タスク111.1）」に 9 件を置いた（作成は明細行だけ・ファイルあり・記録の失敗・見積依頼の不在、更新は確定・記録の失敗・不在と競合、論理削除は確定・不在と競合）。確定の 4 件は記録の入力を `toEqual` で、第 2 引数を `toBe` で主張し、入力の JSON に金額・単価・`filePath`・明細行の名称が現れないことを主張する。作成と更新は `createLog` がストレージの送信・取り除きより先に呼ばれることを呼び出しの順で、記録の失敗では送信・取り除きを呼ばないことを主張する。経路の単体に、作成・更新が利用者の ID を渡す 2 件を足し、引数を数ごと主張していた既存の 3 件（論理削除・明細行つきの作成・明細行つきの更新）に利用者の ID を足した。既存のサービスの単体の呼び出し 36 か所に利用者の ID を足した。改修の前（記録を外したフラグの状態）は確定の 4 件と記録の失敗の 2 件の計 6 件が赤だった。改修の後は 2 ファイル 107 件が緑、backend の単体の全件は 263 ファイル・7286 件が緑
  - 統合: 受領見積書の統合テストのファイルの `describe` 「受領見積書の監査ログとトランザクション（Requirement 14.7）」に、経路を通る確定の対照 1 件（三つの操作の監査ログが `targetId` と種別で 1 件ずつ、実行者が要求の利用者、before と after が上の表のとおりで金額を含まない）、本物の `createLog(input, tx)` の後に例外を投げる包みを注入した巻き戻しの 3 件、競合で拒否された更新と論理削除の監査ログが 0 件の 1 件を置いた。改修の前は対照（`expected +0 to be 1`）と巻き戻しの 3 件（例外が出ない）の 4 件が赤だった。改修の後は同ファイルの 42 件が緑、backend の統合の全件は 118 ファイル・1547 件が緑
  - 変異: 論理削除の経路が `req.user!.email` を渡す形と、更新の `createLog` から `tx` を外す形を同時に当てると、経路の単体の 1 件とサービスの単体の 1 件、統合の対照（実行者の主張）と更新の巻き戻し（監査ログが 1 件残る `expected 1 to be +0`）の 2 件が赤になることを確かめ、元へ戻した
  - E2E: 受領見積書の既存の E2E の登録（明細行）・編集・削除確認の 3 件に、`audit_logs` を対象の種類 `ReceivedQuotation`・対象の ID（登録の応答と、更新・削除の要求のパスから読む）・種別で数えて 1 件であることの主張と `@requirement estimate-request/REQ-14.7` の印を足した。改修の前は登録・更新・削除の各段で `REQ-14.7: ... が監査ログに 1 件記録される` の主張が赤になることを、三つの記録を順に外して確かめた（同じファイルが順に実行されるため、前の段の記録を戻して次の段を測った）。改修の後は見積依頼の E2E のディレクトリの全件 353 件が緑（backend の変更だけで frontend は作り直していない）
  - 統合テストのファイルが機能名つきの印を得たため、機能名を欠く見出しの自機能での解決の数の宣言が 588 から 590 へ動き、帰属つきで貼り直した（同ファイルだけを HEAD の版へ戻すと 588 へ戻る）

**採らなかった案**: 記録を確定の後にトランザクションの外で書く——確定の後に記録が失敗すると起きた操作の記録が残らないため採らない（8.6 と同じ）。記録をコールバックの最後に置く（見積依頼と同じ位置）——作成と更新ではコールバックの途中にストレージの操作があり、最後に置くと記録の失敗でストレージの操作だけが残る新しい窓ができるため採らない。経路で記録する——サービスの変更と同じトランザクションに入れられないため採らない

### Requirements Traceability

| Requirement | Summary | Components | Interfaces | Flows |
|-------------|---------|------------|------------|-------|
| 14.7 | 受領見積書の作成・更新・論理削除が確定したら監査ログを 1 件記録し、確定しなかったら残さない | ReceivedQuotationService の create・update・delete, AuditLogService の createLog, 受領見積書の経路と案件の配下の一覧の経路の組み立て | `POST /api/estimate-requests/:id/quotations`, `PUT /api/quotations/:quotationId`, `DELETE /api/quotations/:quotationId`（見積依頼の配下の同じ経路を含む） | - |
| 14.8 | 確定しなかった作成と差し替えで送ったファイルを残さない（差し替え前のファイルは残す） | ReceivedQuotationService の create・update（送った格納先を覚え、確定しなかったときに取り除く補償の処理。下の「既存の不具合の是正（2026-11-27、タスク127.1、Requirement 14.8）」） | `POST /api/estimate-requests/:id/quotations`, `PUT /api/quotations/:quotationId` | - |
| 14.9 | 論理削除された見積依頼の配下の受領見積書の詳細は、論理削除された受領見積書と同じ 404 | ReceivedQuotationService の findById（見積依頼の削除日時を同じ問い合わせで読む。下の「既存の不具合の是正（2026-12-01、タスク128.2、Requirement 14.9）」） | `GET /api/quotations/:quotationId` | - |
| 14.10 | 論理削除された見積依頼の配下の受領見積書の更新・論理削除・プレビューは 404 で、変更も署名付き URL の発行もしない | ReceivedQuotationService の update・delete・getFilePreviewUrl（下の「削除した見積依頼の配下の経路の是正（2026-12-28）」） | `PUT`・`DELETE /api/quotations/:quotationId`、`GET /api/quotations/:quotationId/preview` | — |
| 14.11 | 論理削除された見積依頼の受領見積書の一覧は、存在しない見積依頼と同じ 404 | ReceivedQuotationService の findByEstimateRequestId、受領見積書の経路（同上） | `GET /api/estimate-requests/:id/quotations` | — |

### Error Handling

| 失敗 | 挙動 | 根拠 |
|---|---|---|
| 入力の検証、見積依頼または受領見積書の不在、楽観的排他制御の競合で拒否される | 従来どおりの応答。記録の前に例外で終わり、監査ログを残さない | 14.7 |
| 記録の後に三つの操作のトランザクションが巻き戻る（制限時間の超過、確定の時の失敗） | 受領見積書の変更も監査ログも残らない。応答は従来どおり（P2028 はエラーハンドラーの 500 など） | 14.7 |
| 監査ログの記録が失敗する | トランザクションが巻き戻り、受領見積書の変更も残らない。作成ではファイルを送らず、更新では差し替え前のファイルを取り除かない（上の「記録の時点」） | 14.7 |
| 三つの操作が確定する | その操作の監査ログを 1 件記録する（上の「記録の中身」） | 14.7 |

### Testing Strategy

- **単体（backend）**: 受領見積書のサービスの単体に、作成（ファイルありと明細行だけ）・更新・論理削除で、`createLog` が種別（`RECEIVED_QUOTATION_CREATED` など）・対象の種類 `ReceivedQuotation`・対象の ID・操作した利用者・上の「記録の中身」の before と after で呼ばれ、第 2 引数が `$transaction` のコールバックへ渡したクライアントと同じオブジェクトであること（`toBe`）を主張する。金額（`netAmount`・明細行の金額）が記録の入力に入らないことも主張する。作成と更新で `createLog` がストレージへの送信・取り除きより先に呼ばれること（呼び出しの順）と、記録が失敗するとストレージの取り除きを呼ばないことを主張する。不在と競合では `createLog` を呼ばないことを主張する。経路の単体で、三つの経路がサービスへ `req.user` の利用者の ID を渡すことを主張する。改修の前は `createLog` が呼ばれず赤になることを先に示す。所在は次のファイル
  backend/src/__tests__/unit/services/received-quotation.service.test.ts
  backend/src/__tests__/unit/routes/received-quotation.routes.test.ts
- **統合（backend）**: 実際の DB で、三つの操作が確定するとその操作の種別の監査ログが対象の `targetId` で 1 件残ること（対照）と、サービスを統合テストの中で直接組み立て、依存の監査ログのサービスに本物の `AuditLogService` の `createLog(input, tx)` を呼んでから例外を投げる包みを注入すると、操作が例外で終わり、受領見積書が作られず・変わらず・論理削除されず、その操作の種別の監査ログが対象の `targetId` で 0 件であることを主張する（作成の巻き戻しは包みが受けた `targetId` で数える。タスク109.1 と同じ形）。`@requirement estimate-request/REQ-14.7` の被覆の印を置き、印を足したら `check:design-measurement-freshness` を名指しで流す。置き場所は受領見積書の既存の統合テストのファイル。所在は次のファイル
  backend/src/__tests__/integration/received-quotation-status.api.integration.test.ts
- **E2E**: 確定した場合の記録は画面の操作の結果として観測できるため、E2E で確かめる。受領見積書の既存の E2E（登録・編集・取り除きの画面の流れ）に、画面で受領見積書を登録・更新・取り除いた後、記録先の `audit_logs` を対象の種類 `ReceivedQuotation`・対象の ID・種別で数えて 1 件であることを主張する。数え方は取引先の監査ログの E2E（`expectAuditLogRecorded`。E2E の Prisma のクライアントで `auditLog.count` を `expect.poll` で待つ）と、見積依頼の閲覧範囲の E2E の `auditLog.count` の形に揃える。ブラウザは監査ログの API を呼ばないため、画面のリクエストの観測では判定できないからである。対象の ID は登録の応答から読む。`@requirement estimate-request/REQ-14.7` の印を置く。巻き戻し（記録の後の制限時間の超過や確定の時の失敗）は画面から起こせないため、単体と統合が主張する。所在は次のファイル
  e2e/specs/estimate-requests/received-quotation-status-e2e.spec.ts
- backend の変更だけで frontend は変えないため、テスト環境の frontend の作り直しは要らない。振る舞いを変えるため、受領見積書の経路（`/quotations`）を e2e/ 全体で grep して既存の E2E を選び、流す
- 挙動の変更であるため RED → GREEN で進め、追加した単体・統合・E2E が改修の前に赤になる（単体は `createLog` が呼ばれない、統合と E2E は監査ログが 0 件）ことを先に示す

## Requirements 43-50: 受領見積書の台帳の項目と IPA の是正（2026-11-08 の追加）

### Overview

**Purpose**: 受領見積書を単価台帳（unit-price-ledger）の元データとして使えるようにする。見積依頼に紐づかない受領見積書（43）、業者名（44）、明細行の区分・条件・換算（45）、見積の情報（46）、分類キーと数量表の行のキー（47）、原本の指紋と二重登録の検出（48）を加える。同じ回に、IPA 注意喚起に基づく是正計画 §5.5 の残りとして、Claude Vision の送信の確認・停止・専用の権限・記録・回数制限（49）と、受領見積書の署名付き URL の有効期限（50）を行う（roadmap の実施順 2、Issue #869）。

**Users**: 見積担当者（受領見積書の登録・修正）、システム管理者（外部の AI での読み取りの全体の停止）。後続の利用者は unit-price-ledger（台帳の取り込み・検索）と claude-connector（Claude からの登録）。

**Impact（既存前提の是正。2026-11-08 の調べもの〔読むだけ。HEAD `d9fad8ac`〕）**:

1. `ReceivedQuotation` の `estimateRequestId` は必須で、案件の列も業者の列も無い。案件は見積依頼の `projectId` から、業者名は見積依頼の宛先の取引先の名前から引いている。閲覧範囲の判定（`findOwnerOfReceivedQuotation`）、ファイルのプレビュー（`getFilePreviewUrl`）、案件の配下の一覧（`findByProjectId`）、ファイルの格納先（`quotations/${estimateRequestId}/...`）は、いずれも見積依頼を経由する。所在は次のファイル
   backend/prisma/schema.prisma
   backend/src/services/received-quotation.service.ts
   backend/src/middleware/estimate-request-project-scope.middleware.ts
2. サーバーは明細行の数量と単価が両方あると、金額を数量×単価で上書きする（`validateAndCorrectAmounts`）。合計（`calculateTotalAmount`）は全行の単純な和である。明細行の検証（`lineItemSchema`）は数値の範囲も文字の長さの上限も持たない。画面（`LineItemEditor`）も金額を常に数量×単価で表示し、直接入力できない
3. 実行中に切り替えられるシステムの設定を保存する仕組みは無い。運用設定の先例（`GET/POST /api/v1/admin/log-level`、監査の種別 `OPERATIONAL_SETTING_CHANGED`）は値をプロセスのメモリにしか持たない
4. Claude Vision の経路（`POST /api/claude-vision/extract`）は app.ts で API 全体の回数制限（`apiLimiter`）より前に mount され、ハンドラーが応答を返して終わるため、回数制限が効いていない。権限は `estimate_request:read` で、利用者を記録しない。数量表の取り込み（`mode: 'quantity-table'`）も同じ経路を使う。画面（`OcrDataExtractor`）は自動開始と手動実行・再試行のどちらでも、確認なしにまず Vision を試す
5. 受領見積書のプレビューの署名付き URL は `expiresIn: 3600` を直接渡している。画面はプレビューを開くたびに `GET /api/quotations/:id/preview` を呼んで URL を取り直す
6. 受領見積書の監査ログ（14.7）は金額を記録に入れない（協力業者の金額は社外秘で、監査ログは案件の閲覧範囲で絞らずに読めるため）。46.11 はこの方針に合わせて改訂した（requirements.md の 46.11 の改訂の記録）

### Goals
- 見積依頼の無い受領見積書を案件に紐づけて登録・一覧・修正・削除できる
- 受領見積書が台帳の項目（業者名・区分・条件・換算・見積の情報・分類キー・数量表の行のキー・原本の指紋・見積の区別）を持ち、後続の unit-price-ledger と claude-connector が同じモデルを使える
- 外部の AI へ画像を送る前に利用者が選べ、管理者が止められ、送信が利用者ごとに記録・制限される
- 受領見積書の署名付き URL の有効期限を 900 秒にする

### Non-Goals
- 案件の詳細画面への「受領見積書」の欄（project-management の拡張。roadmap の実施順 3）
- 案件の無い受領見積書の作成（unit-price-ledger の取り込み）、按分の計算、似た単価の検索
- 見積書の作成で見積依頼の無い受領見積書を転記元に含めること（estimate-creation の 4.5。roadmap の実施順 5）
- 数量表の取り込みの画面での確認の表示（quantity-table-generation の §5.6）
- Claude からの登録の操作（claude-connector）

### Boundary Commitments

#### This Spec Owns
- 受領見積書と明細行のモデルの拡張（案件・見積依頼の任意化・業者名・取引先・台帳の項目・指紋・見積の区別）と、既存の行の埋め戻し（44.9・45.13・48.8）
- 案件の受領見積書の一覧の画面と API、見積依頼の無い受領見積書の登録・編集・削除（43）
- 受領見積書の保存の規則（業者名と取引先の照合、金額の保持、区分ごとの合計、換算・参考の理由・値引きの検証、読取の確認の遷移、二重登録の検出）
- Claude Vision の経路の送信の可否（管理者の停止・専用の権限・利用者ごとの回数制限）と送信の記録、受領見積書の OCR の画面の確認
- 外部の AI での読み取りの設定（保存・管理者の API と画面・変更の監査）。設定の保存の仕組み（`SystemSetting`）は本追加が新設し、今の利用者は本設定だけである
- 受領見積書の署名付き URL の有効期限

#### Out of Boundary
- 案件の詳細画面の欄と入口（project-management）。本追加は一覧の画面の URL（`/projects/:projectId/quotations`）を提供し、入口は持たない
- 案件の無い受領見積書の作成・管理画面・検索・按分（unit-price-ledger）。本追加の API は案件の無い受領見積書を不在として扱う（43.14）
- 見積書の作成の転記元の選び方（estimate-creation）。案件の配下の一覧の既定の応答は見積依頼に紐づくものだけのまま変えない（下の「決定」の D2）
- 数量表の取り込みの画面（quantity-table-generation）。経路への停止・権限・回数制限・記録は数量表からの送信にも効く
- 監査ログの記録の部品と閲覧の画面（user-authentication）。本追加は種別を足すだけ
- 取引先の登録・管理（trading-partner-management）

#### Allowed Dependencies
- `ReceivedQuotationService` → Prisma（`ReceivedQuotation`・`ReceivedQuotationLineItem`・`EstimateRequest`・`TradingPartner`）、`StorageProvider`、`IAuditLogService`、`projectScopeService`
- 経路 → `requireProjectScope` 系の判定（estimate-request-project-scope.middleware.ts）、`requirePermission`、`createRateLimiters` の制限
- `ClaudeVisionRoutes` → `SystemSettingService`、`IAuditLogService`、`ClaudeVisionService`
- 画面 → `usePermission`、`Breadcrumb`、`ResourceNotFound`、取引先の検索 API（`searchTradingPartners`）
- 依存の向き: 型・スキーマ → サービス → 経路 → API クライアント → 部品 → ページ。下位は上位を import しない

#### Revalidation Triggers
- `ReceivedQuotation` の列の名前・必須の変更（unit-price-ledger・claude-connector・estimate-creation の転記が読む）
- 案件の配下の一覧の応答の形（estimate-creation の `TransferQuotationDialog`・`NetAllocationDialog` が `tradingPartnerName` を読む）
- Claude Vision の経路の権限・状態の API・回数制限（quantity-table-generation の取り込みが同じ経路を使う）
- 一覧の画面の URL（project-management の入口がリンクする）
- 監査の種別の追加（user-authentication の監査ログの画面のラベル）

### Architecture

```mermaid
graph TB
    subgraph Frontend
        ProjectReceivedQuotationListPage --> ReceivedQuotationForm
        EstimateRequestDetailPage --> ReceivedQuotationForm
        ReceivedQuotationForm --> LineItemEditor
        ReceivedQuotationForm --> LedgerInfoSection
        ReceivedQuotationForm --> VendorNameInput
        ReceivedQuotationForm --> OcrDataExtractor
        OcrDataExtractor --> VisionConsentDialog
        AdminSettingsPage
    end
    subgraph Backend
        ProjectQuotationsRoutes --> ReceivedQuotationService
        ReceivedQuotationRoutes --> ReceivedQuotationService
        ClaudeVisionRoutes --> SystemSettingService
        ClaudeVisionRoutes --> ClaudeVisionLimiter
        AdminSettingsRoutes --> SystemSettingService
        ReceivedQuotationService --> ReceivedQuotationSchema
    end
    ProjectReceivedQuotationListPage --> ProjectQuotationsRoutes
    ReceivedQuotationForm --> ReceivedQuotationRoutes
    OcrDataExtractor --> ClaudeVisionRoutes
    AdminSettingsPage --> AdminSettingsRoutes
```

### Technology Stack

| Layer | Choice / Version | Role | Notes |
|---|---|---|---|
| Backend | Express 5、Prisma 7、zod（既存） | 経路・モデル・検証 | 新しい依存は無い |
| Backend | Node.js の `crypto.createHash('sha256')`（標準） | 原本の指紋 | 外部ライブラリを使わない |
| Data | PostgreSQL（既存）、`pg_advisory_xact_lock` | 同じ案件の二重登録の判定の直列化 | 部分一意索引はスキーマに書けないため使わない（下の D6） |
| Backend | `createRateLimiters` の Redis ストア（既存） | 利用者ごとの回数制限 | 招待の制限（`user:${userId}` のキー）と同じ形 |
| Frontend | React 19（既存） | 一覧の画面・確認・設定の画面 | 新しい依存は無い |

### File Structure Plan

#### Directory Structure
```
backend/
├── prisma/
│   ├── schema.prisma                                   # 受領見積書・明細行の列、SystemSetting（変更）
│   └── migrations/20261108000000_received_quotation_ledger_fields/migration.sql  # 列・enum・埋め戻し（44.9・45.13）・権限の付与
├── scripts/backfill-received-quotation-file-hash.ts    # 既存のファイルの指紋の埋め戻し（48.8）
├── src/
│   ├── schemas/received-quotation.schema.ts            # 明細行・台帳の項目の検証（変更）
│   ├── services/received-quotation.service.ts          # 保存の規則・一覧・指紋・二重登録（変更）
│   ├── services/system-setting.service.ts              # 外部の AI での読み取りの設定の読み書き
│   ├── routes/project-quotations.routes.ts             # 案件の配下の登録と全件の一覧（変更）
│   ├── routes/received-quotation.routes.ts             # 業者名・台帳の項目・重複の応答（変更）
│   ├── routes/claude-vision.routes.ts                  # 状態の API、停止・権限・回数制限・記録（変更）
│   ├── routes/admin-settings.routes.ts                 # 設定の取得・変更
│   ├── middleware/estimate-request-project-scope.middleware.ts  # 受領見積書の案件の解決（変更）
│   ├── middleware/rateLimit.middleware.ts              # claudeVisionLimiter（変更）
│   ├── types/audit-log.types.ts                        # CLAUDE_VISION_SENT（変更）
│   └── utils/seed-helpers.ts                           # claude_vision:use の定義と付与（変更）
frontend/src/
├── routes.tsx                                          # /projects/:projectId/quotations、/admin/settings（変更）
├── api/received-quotations.ts                          # 型と案件の配下の登録・全件の一覧（変更）
├── api/claude-vision.ts                                # 状態の取得、回数制限の判別（変更）
├── api/system-settings.ts                              # 外部の AI での読み取りの設定の取得・変更
├── pages/ProjectReceivedQuotationListPage.tsx          # 案件の受領見積書の一覧
├── pages/AdminSettingsPage.tsx                         # 外部の AI での読み取りの停止・再開
├── components/estimate-requests/ReceivedQuotationForm.tsx   # 登録の文脈・業者名・台帳の情報・重複の表示（変更）
├── components/estimate-requests/LineItemEditor.tsx          # 区分・分類キー・参考・行の詳細・小計・金額の直接入力（変更）
├── components/estimate-requests/LedgerInfoSection.tsx       # 台帳の情報の欄
├── components/estimate-requests/VendorNameInput.tsx         # 業者名の入力と取引先の候補
├── components/estimate-requests/VisionConsentDialog.tsx     # 外部の AI へ送る前の確認
├── components/estimate-requests/OcrDataExtractor.tsx        # 確認・停止・権限・回数制限の分岐（変更）
├── components/estimate-requests/ReceivedQuotationList.tsx   # 参考の印・読取の確認の表示（変更）
└── components/Navigation/AppHeader.tsx                 # 管理メニューの「システム設定」（変更）
frontend/src/types/audit-log.types.ts、frontend/src/utils/audit-log-actions.ts  # CLAUDE_VISION_SENT のラベル（変更）
```

#### Modified Files
- backend/src/app.ts — 新設の admin-settings.routes.ts を `/api/v1/admin/settings` に mount する
- backend/package.json — 指紋の埋め戻しの npm script を足す
- frontend/src/pages/EstimateRequestDetailPage.tsx — 受領見積書のフォームへ登録の文脈（見積依頼）と業者名（取引先の名前）を渡す
- 後の変更（unit-price-ledger のタスク 6.6。振る舞いは変えない）— backend/src/services/received-quotation.service.ts の保存の規則（明細行の金額の補い・保存の形・比較の鍵、読取の確認の遷移 D9、監査ログの台帳の項目 D10、業者名と取引先の紐づけ D4）を backend/src/services/received-quotation-rules.ts へ、ReceivedQuotationForm.tsx の明細行の変換と保存の前の検証を frontend/src/components/estimate-requests/received-quotation-line-items.ts へ、LedgerInfoSection.tsx の採否・読取の確認・改修／新営の文字を frontend/src/components/estimate-requests/ledger-info-form.ts へ出し、単価台帳と共有する

### System Flows

**受領見積書の保存（登録・更新）**

```mermaid
sequenceDiagram
    participant UI as ReceivedQuotationForm
    participant R as 経路
    participant S as ReceivedQuotationService
    participant DB as PostgreSQL
    participant ST as Storage
    UI->>R: POST/PUT（multipart。明細行・台帳の項目・業者名）
    R->>R: 認証・権限・案件の範囲・ファイルの受信・検証
    R->>S: create/update(input, actorId)
    S->>S: ファイルの指紋（sha256）を求める
    S->>DB: $transaction 開始・pg_advisory_xact_lock(案件)
    S->>DB: 同じ案件・同じ指紋の受領見積書を読む
    alt 指紋と見積の区別がともに同じものがある
        S-->>R: DuplicateOriginalError（既存の名前・業者名・提出日）
        R-->>UI: 409 DUPLICATE_ORIGINAL
    else
        S->>DB: 本体・明細行の保存、業者名と取引先の照合、読取の確認の遷移
        S->>DB: 監査ログ（金額を除く）
        S->>ST: ファイルの送信（作成）／旧ファイルの取り除き（更新）
        S-->>R: 結果と sharedOriginalCount
        R-->>UI: 201/200
    end
```

**外部の AI での読み取りの分岐（受領見積書の OCR）**

```mermaid
flowchart TD
    A[OCR の開始（自動・手動・再試行）] --> B[GET /api/claude-vision/status]
    B -->|disabled_by_admin| C[49.4 の文言を表示し端末で読み取る]
    B -->|no_permission / not_configured| D[確認を出さず端末で読み取る]
    B -->|available| E[VisionConsentDialog]
    E -->|送って読み取る| F[POST /api/claude-vision/extract]
    E -->|送らずに端末で読み取る| D
    E -->|閉じる| G[OCR を始めない]
    F -->|成功| H[抽出結果を表示]
    F -->|429 利用者の上限| I[49.8 の文言を表示し端末で読み取る]
    F -->|その他の失敗| J[従来のフォールバック（Requirement 25）]
```

### Requirements Traceability

| Requirement | Summary | Components | Interfaces | Flows |
|-------------|---------|------------|------------|-------|
| 43.1, 43.2, 43.3, 43.4 | 案件の受領見積書の一覧（全件・列・空の表示・見積依頼への遷移） | ProjectReceivedQuotationListPage, ProjectQuotationsRoutes, ReceivedQuotationService | `GET /api/projects/:projectId/quotations?include=all` | - |
| 43.5, 43.6, 43.7, 43.8 | 見積依頼の無い受領見積書の登録 | ProjectReceivedQuotationListPage, ReceivedQuotationForm, VendorNameInput, ProjectQuotationsRoutes, ReceivedQuotationService | `POST /api/projects/:projectId/quotations` | 受領見積書の保存 |
| 43.9, 43.10 | 見積依頼の無い受領見積書の編集・削除、紐づけの変更の禁止 | ProjectReceivedQuotationListPage, ReceivedQuotationForm, ReceivedQuotationRoutes, ReceivedQuotationService | `PUT/DELETE /api/quotations/:quotationId` | 受領見積書の保存 |
| 43.11, 43.12, 43.13, 43.14 | 権限・閲覧範囲・404 の表示・案件の無いものの不在 | ProjectQuotationsRoutes, ReceivedQuotationRoutes, EstimateRequestProjectScopeMiddleware, ProjectReceivedQuotationListPage | 上の経路と `GET /api/quotations/:quotationId/preview` | - |
| 43.15 | パンくず | ProjectReceivedQuotationListPage | - | - |
| 44.1, 44.2, 44.3, 44.4, 44.5, 44.6, 44.7, 44.8, 44.9 | 業者名の保持・取引先の照合・既存の行の埋め戻し | ReceivedQuotationSchema, ReceivedQuotationService, VendorNameInput, ReceivedQuotationForm | 上の登録・更新の経路、`GET /api/trading-partners/search` | 受領見積書の保存 |
| 45.1, 45.2, 45.3, 45.4 | 区分の保持・選択・取り込みの既定・値引きの検証 | ReceivedQuotationSchema, ReceivedQuotationValidation, LineItemEditor, ReceivedQuotationForm | 登録・更新の経路 | - |
| 45.5, 45.6, 11.13, 34.2 | 別途を除く合計と区分ごとの小計 | LineItemEditor, ReceivedQuotationService, ReceivedQuotationForm | - | - |
| 45.7, 45.8, 45.9, 45.10 | 条件と換算 | ReceivedQuotationSchema, ReceivedQuotationValidation, LineItemEditor | 登録・更新の経路 | - |
| 45.11, 45.12, 11.11 | 金額の直接入力と、画面以外の経路の金額の保持 | LineItemEditor, ReceivedQuotationService | 登録・更新の経路 | - |
| 45.13 | 既存の明細行の区分の埋め戻し | ReceivedQuotationSchema | migration | - |
| 46.1, 46.2, 46.3, 46.4, 46.5 | 見積の情報・案件の条件・採否・参考の印と理由 | ReceivedQuotationSchema, ReceivedQuotationValidation, LedgerInfoSection, LineItemEditor | 登録・更新の経路 | - |
| 46.6, 46.7, 46.8 | 読取の確認と遷移 | ReceivedQuotationService, LedgerInfoSection | 登録・更新の経路 | 受領見積書の保存 |
| 46.9 | 台帳の情報の欄（既定で折りたたみ） | LedgerInfoSection, ReceivedQuotationForm | - | - |
| 46.10 | 一覧の参考の印・読取の確認の表示 | ReceivedQuotationList, ProjectReceivedQuotationListPage | 一覧の経路 | - |
| 46.11 | 監査ログ（金額は変更の有無だけ） | ReceivedQuotationService | - | 受領見積書の保存 |
| 47.1, 47.2, 47.3, 47.4, 47.5, 47.6 | 分類キーと数量表の行のキー | ReceivedQuotationSchema, ReceivedQuotationValidation, LineItemEditor | 登録・更新の経路 | - |
| 48.1, 48.2, 48.3, 48.4, 48.5, 48.6, 48.7 | 原本の指紋・見積の区別・同じ案件の二重登録の検出 | ReceivedQuotationService, ReceivedQuotationSchema, LedgerInfoSection, ReceivedQuotationForm | 登録・更新の経路（409 `DUPLICATE_ORIGINAL`） | 受領見積書の保存 |
| 48.8 | 既存のファイルの指紋の埋め戻し | FileHashBackfillScript | `npm run backfill:received-quotation-file-hash` | - |
| 49.1, 49.2, 49.3, 24.2 | 送る前の確認と選択 | VisionConsentDialog, OcrDataExtractor | `GET /api/claude-vision/status` | 外部の AI での読み取りの分岐 |
| 49.4, 49.5 | 管理者の全体の停止 | SystemSettingService, AdminSettingsRoutes, AdminSettingsPage, ClaudeVisionRoutes, OcrDataExtractor | `GET/PUT /api/v1/admin/settings/external-ai-reading` | 外部の AI での読み取りの分岐 |
| 49.6 | 専用の権限 | ClaudeVisionRoutes, VisionPermissionSeed, OcrDataExtractor | `claude_vision:use` | 外部の AI での読み取りの分岐 |
| 49.7 | 送信の記録 | ClaudeVisionRoutes | 監査の種別 `CLAUDE_VISION_SENT` | - |
| 49.8 | 利用者ごとの回数制限 | ClaudeVisionLimiter, ClaudeVisionRoutes, OcrDataExtractor | 429 | 外部の AI での読み取りの分岐 |
| 50.1, 50.2 | 署名付き URL の 900 秒と開き直しの再発行 | ReceivedQuotationService | `GET /api/quotations/:quotationId/preview` | - |
| 14.1 | 見積依頼に紐づかない受領見積書の保存 | ReceivedQuotationSchema, ReceivedQuotationService | - | - |

### Components and Interfaces

| Component | Domain/Layer | Intent | Req Coverage | Key Dependencies | Contracts |
|---|---|---|---|---|---|
| ReceivedQuotationSchema | Data | 受領見積書・明細行の列、enum、migration と埋め戻し | 14.1, 44.1, 44.2, 44.9, 45.1, 45.7, 45.8, 45.13, 46.1, 46.2, 46.3, 46.4, 47.1, 47.4, 48.1, 48.2 | Prisma (P0) | State |
| ReceivedQuotationValidation | Backend / Schema | 明細行と台帳の項目の検証 | 45.4, 45.9, 46.5, 47.1, 47.3 | zod (P0) | Service |
| ReceivedQuotationService | Backend / Service | 保存の規則・一覧・指紋・二重登録・監査・署名付き URL | 14.1, 43.1, 43.7, 43.9, 43.10, 43.14, 44.2, 44.5, 44.6, 44.7, 44.8, 45.5, 45.12, 46.6, 46.7, 46.8, 46.11, 48.1, 48.3, 48.4, 48.5, 48.6, 48.7, 50.1, 50.2 | Prisma (P0), StorageProvider (P0), IAuditLogService (P0) | Service |
| ProjectQuotationsRoutes | Backend / Route | 案件の配下の全件の一覧と登録 | 43.1, 43.7, 43.11, 43.12 | ReceivedQuotationService (P0), requireProjectParamScope (P0) | API |
| ReceivedQuotationRoutes | Backend / Route | 更新・削除・詳細・プレビューへの文脈の適用と重複の応答 | 43.9, 43.10, 43.11, 43.14, 48.3 | ReceivedQuotationService (P0) | API |
| EstimateRequestProjectScopeMiddleware | Backend / Middleware | 受領見積書の案件を `projectId` で解決する | 43.12, 43.14 | requireProjectScope (P0) | Service |
| FileHashBackfillScript | Backend / Script | 既存のファイルの指紋の埋め戻し | 48.8 | StorageProvider (P0) | Batch |
| SystemSettingService | Backend / Service | 外部の AI での読み取りの設定の読み書きと変更の監査 | 49.4, 49.5 | Prisma (P0), IAuditLogService (P0) | Service |
| AdminSettingsRoutes | Backend / Route | 設定の取得・変更 | 49.5 | SystemSettingService (P0) | API |
| ClaudeVisionRoutes | Backend / Route | 状態の API と、送信の停止・権限・回数制限・記録 | 49.4, 49.6, 49.7, 49.8 | SystemSettingService (P0), ClaudeVisionLimiter (P0), IAuditLogService (P0) | API |
| ClaudeVisionLimiter | Backend / Middleware | 利用者ごとの回数制限 | 49.8 | RedisRateLimitStore (P1) | Service |
| VisionPermissionSeed | Data / Seed | `claude_vision:use` の定義と既存のロールへの付与 | 49.6 | migration・seed-helpers (P0) | State |
| ProjectReceivedQuotationListPage | Frontend / Page | 案件の受領見積書の一覧・見積依頼の無いものの登録・編集・削除 | 43.1, 43.2, 43.3, 43.4, 43.5, 43.6, 43.9, 43.11, 43.13, 43.15, 46.10 | received-quotations API (P0), Breadcrumb (P1), ResourceNotFound (P1) | State |
| ReceivedQuotationForm | Frontend / Component | 登録の文脈・業者名・台帳の情報・重複の表示 | 43.6, 43.8, 44.3, 44.4, 45.2, 46.9, 48.3, 48.4 | LineItemEditor (P0), LedgerInfoSection (P0), VendorNameInput (P0) | State |
| LineItemEditor | Frontend / Component | 区分・分類キー・参考の列、行の詳細（条件・換算・参考の理由・数量表の行のキー）、小計、金額の直接入力 | 45.2, 45.3, 45.5, 45.6, 45.7, 45.8, 45.10, 45.11, 46.4, 47.2, 47.4, 47.6 | - | State |
| LedgerInfoSection | Frontend / Component | 台帳の情報の欄（見積の情報・読取の確認・見積の区別） | 46.1, 46.2, 46.3, 46.6, 46.7, 46.9, 48.2 | - | State |
| VendorNameInput | Frontend / Component | 業者名の自由入力と協力業者の候補 | 43.6, 44.4, 44.5 | searchTradingPartners (P1) | State |
| ReceivedQuotationList | Frontend / Component | 見積依頼の詳細の一覧に参考の印・読取の確認を出す | 46.10 | - | State |
| OcrDataExtractor | Frontend / Component | 送信の可否の確認と分岐 | 24.2, 49.1, 49.2, 49.3, 49.4, 49.6, 49.8 | VisionConsentDialog (P0), claude-vision API (P0) | State |
| VisionConsentDialog | Frontend / Component | 外部の AI へ送る前の確認 | 24.2, 49.1, 49.2, 49.3 | - | State |
| AdminSettingsPage | Frontend / Page | 外部の AI での読み取りの停止・再開 | 49.5 | system-settings API (P0) | State |

#### ReceivedQuotationService

| Field | Detail |
|---|---|
| Intent | 受領見積書の保存の規則を一か所に持つ |
| Requirements | 14.1, 43.1, 43.7, 43.9, 43.10, 43.14, 44.2, 44.5, 44.6, 44.7, 44.8, 45.5, 45.12, 46.6, 46.7, 46.8, 46.11, 48.1, 48.3, 48.4, 48.5, 48.6, 48.7, 50.1, 50.2 |

##### Service Interface
```typescript
type QuotationContext =
  | { readonly kind: 'estimateRequest'; readonly estimateRequestId: string }
  | { readonly kind: 'project'; readonly projectId: string };

interface LedgerFieldsInput {
  readonly vendorName?: string;            // 文脈が project のとき必須（43.8）。estimateRequest のときは無視（44.3）
  readonly tradingPartnerId?: string | null;
  readonly quoteNumber?: string | null;
  readonly overallConditions?: string | null;
  readonly siteLocation?: string | null;
  readonly constructionKind?: 'RENOVATION' | 'NEW_CONSTRUCTION' | null;
  readonly useType?: string | null;
  readonly constructionPrice?: number | null;
  readonly workConditions?: string | null;
  readonly distanceKm?: number | null;
  readonly adoption?: 'ADOPTED' | 'REJECTED' | 'UNKNOWN';
  readonly confirmedAmount?: number | null;
  readonly readingStatus?: 'UNCONFIRMED' | 'CONFIRMED';
  readonly quoteDiscriminator?: string;
}

type LineCategory = 'DIRECT' | 'OVERHEAD' | 'TRAVEL' | 'WASTE' | 'DISCOUNT' | 'LEGAL_WELFARE' | 'EXCLUDED';

interface LineItemLedgerInput {
  readonly category: LineCategory;
  readonly condition: string | null;
  readonly conversion: { quantity: number; unit: string; unitPrice: number; basis: string } | null;
  readonly classificationKey: string | null;
  readonly quantityRowKey: string | null;
  readonly isReference: boolean;
  readonly referenceReason: string | null;
}

interface SaveResult {
  readonly quotation: ReceivedQuotationInfo;
  readonly sharedOriginalCount: number;   // 48.4。同じ指紋で区別が違う他の受領見積書の数
}

interface ReceivedQuotationService {
  create(context: QuotationContext, input: CreateReceivedQuotationInput, actorId: string): Promise<SaveResult>;
  update(id: string, input: UpdateReceivedQuotationInput, expectedUpdatedAt: Date, actorId: string): Promise<SaveResult>;
  delete(id: string, expectedUpdatedAt: Date, actorId: string): Promise<void>;
  findByProjectId(projectId: string, options: { readonly include: 'requested' | 'all' }): Promise<ProjectQuotationSummary[]>;
  getFilePreviewUrl(id: string, viewerId: string): Promise<string>;
}

class DuplicateOriginalError extends Error {
  readonly existing: { name: string; vendorName: string; submittedAt: string };
}
```
- 事前条件: 経路が権限と案件の範囲を判定済みである。`update` は受領見積書の文脈（見積依頼・案件）を変えない（43.10。入力に文脈の欄を持たない）
- 事後条件: 確定したら監査ログを 1 件書く（14.7・46.11）。`DuplicateOriginalError` ではデータもストレージも変えない（48.3）

### Data Models

#### Physical Data Model（`schema.prisma` の変更。新設の migration `20261108000000_received_quotation_ledger_fields`）

**ReceivedQuotation**

| 列 | 型 | 既定 | 備考 |
|---|---|---|---|
| estimateRequestId | String? | - | 必須を外す（14.1）。`onDelete: Cascade` は残す |
| projectId | String? | - | 新設。`Project` へ `onDelete: Restrict`。見積依頼に紐づくものも見積依頼の案件を入れる（D1） |
| vendorName | VarChar(200) | - | 新設。必須。埋め戻しの後に NOT NULL（44.9） |
| tradingPartnerId | String? | - | 新設。`TradingPartner` へ `onDelete: SetNull` |
| quoteNumber | VarChar(100)? | - | 46.1 |
| overallConditions | VarChar(2000)? | - | 46.1 |
| siteLocation・useType | VarChar(100)? | - | 46.2 |
| constructionKind | `ReceivedQuotationConstructionKind`? | null（未設定） | `RENOVATION`・`NEW_CONSTRUCTION` |
| constructionPrice | Decimal(15,0)? | - | 46.2 |
| workConditions | VarChar(200)? | - | 46.2 |
| distanceKm | Decimal(6,1)? | - | 46.2。0 以上 |
| adoption | `ReceivedQuotationAdoption` | `UNKNOWN` | `ADOPTED`・`REJECTED`・`UNKNOWN` |
| confirmedAmount | Decimal(15,0)? | - | 46.3 |
| readingStatus | `ReceivedQuotationReadingStatus` | `UNCONFIRMED` | `UNCONFIRMED`・`CONFIRMED` |
| readingConfirmedById | String? | - | `User` へ `onDelete: SetNull` |
| readingConfirmedAt | DateTime? | - | 46.7 |
| fileSha256 | Char(64)? | - | 16 進の小文字。ファイルの無いものは null（48.6） |
| quoteDiscriminator | VarChar(100) | `""` | 48.2 |

- 索引: `projectId`、`(projectId, fileSha256)`
- CHECK（migration の SQL）: `estimate_request_id IS NULL OR project_id IS NOT NULL`（見積依頼に紐づくものは案件を持つ）

**ReceivedQuotationLineItem**

| 列 | 型 | 既定 | 備考 |
|---|---|---|---|
| category | `ReceivedQuotationLineCategory` | `DIRECT` | `DIRECT`・`OVERHEAD`・`TRAVEL`・`WASTE`・`DISCOUNT`・`LEGAL_WELFARE`・`EXCLUDED`。表示は直接工事・諸経費・交通費・産廃・値引き・法定福利費・別途 |
| condition | VarChar(500)? | - | 45.7 |
| conversionQuantity | Decimal(15,4)? | - | 45.8。4 つは全部あるか全部無い |
| conversionUnit | VarChar(50)? | - | |
| conversionUnitPrice | Decimal(15,2)? | - | |
| conversionBasis | VarChar(500)? | - | |
| classificationKey | VarChar(50)? | - | 47.1 |
| quantityRowKey | VarChar(1000)? | - | 47.4 |
| isReference | Boolean | false | 46.4 |
| referenceReason | VarChar(200)? | - | 46.4 |

**SystemSetting**（新設）: `key String @id`、`value Json`、`version Int @default(0)`、`updatedById String?`、`updatedAt DateTime @updatedAt`。本追加の行は `key = 'externalAiReading'`、`value = { enabled: boolean }`。行が無いときは有効として読む（既存の環境の振る舞いを変えない）。

**埋め戻し（migration の SQL）**
1. `project_id` を見積依頼の `project_id` で埋める
2. `vendor_name` と `trading_partner_id` を見積依頼の宛先の取引先の名前と ID で埋めてから NOT NULL にする（44.9）
3. 既存の明細行の `category` は列の既定 `DIRECT` で入る（45.13）
4. 権限 `claude_vision:use` を `ON CONFLICT DO NOTHING` で足し、`estimate_request:read` を持つロールへ `INSERT ... SELECT` で付与する（49.6。下の D7）
5. ファイルの指紋は SQL で求められないため、`FileHashBackfillScript` が行う（48.8）

### 決定

**D1 案件の列を全員に持たせる**: 見積依頼に紐づく受領見積書にも `projectId`（見積依頼の案件）を入れる。閲覧範囲の判定・一覧・二重登録の判定・ファイルの格納先を、見積依頼の有無で分けずに `projectId` 一つで行える。見積依頼の案件は作成後に変わらないため、写しがずれない。作成の時はサービスが見積依頼から写し、入力から受けない。案件の無い受領見積書（両方 null）は本機能の経路で不在として扱う（`findOwnerOfReceivedQuotation` が null を返して 404。43.14）

**D2 一覧の既定を変えない**: `GET /api/projects/:projectId/quotations` の既定（`include` 無し）は見積依頼に紐づくものだけのまま返す（estimate-creation の 4.5 の転記元を変えない）。一覧の画面は `include=all` を付ける。応答の `tradingPartnerName` は `vendorName` の値を入れて残し、`vendorName` も足す（estimate-creation の画面の読み方を変えない）
- 実装の記録（タスク113.1、2026-11-08）: 一覧は受領見積書の `projectId` で絞る。`include: 'requested'` は見積依頼の ID を持ち、その見積依頼が論理削除されていないものだけを返す（従来の応答と同じ集合）。`include: 'all'` は見積依頼の無いものと、論理削除されていない見積依頼に紐づくものを返し、見積依頼が論理削除された受領見積書は返さない（見積依頼の論理削除で配下の受領見積書が見えなくなる従来の扱いを保つ）。案件の文脈の作成は案件の不在・論理削除を `ProjectNotFoundError` にし、業者名が空なら 43.8 の文言で拒む（取引先の照合は 113.2）。更新・プレビューは案件の無い受領見積書を不在として扱う

- 追記（2026-11-08、タスク118.1 の着手）: 案件の配下の一覧の応答に見積依頼の名前 `estimateRequestName: string | null`（見積依頼の無いものは null）を足す。一覧の画面の 43.2 の見積依頼名の列に使う。既定の応答にも同じ欄が入るが、estimate-creation の転記と NET の割り当ては読まないため影響しない

**D3 登録の経路**: 見積依頼の無い登録は `POST /api/projects/:projectId/quotations`（multipart）を project-quotations.routes.ts に足す。順は `authenticate` → `requirePermission('estimate_request:update')` → 案件 ID の検証 → `requireProjectParamScope('projectId')` → `upload.single('file')` → 本文の検証（ファイルの受信の前に範囲を判定する既存の方針）。編集・削除・詳細・プレビューは既存の `/api/quotations/:quotationId` を使う。権限は見積依頼に紐づくもの（Requirement 11）と同じく、閲覧に `estimate_request:read`、登録・編集・削除に `estimate_request:update` を求める（Requirement 10.2 の「作成・編集・削除の権限」を実装が `estimate_request:update` で読んでいる既存の対応に合わせる。43.11）。ファイルの格納先は `quotations/projects/${projectId}/${quotationId}/${fileName}` とし、既存の格納先は変えない

**D4 業者名**: 見積依頼に紐づくものは、サービスが見積依頼の宛先の取引先の名前と ID を写し、入力の業者名を無視する（44.2・44.3）。案件の文脈では、入力の `tradingPartnerId` があればその取引先（論理削除されていない協力業者）に紐づけ、名前を業者名に入れる（44.5）。無ければ、前後の空白を除いた業者名と `name` が完全に一致する論理削除されていない協力業者の取引先が 1 件だけのときに紐づける（44.6・44.7）。取引先の変更・削除では業者名を書き換えない（44.8）。画面の `VendorNameInput` は自由入力の欄で、入力に応じて `searchTradingPartners(q, ['SUBCONTRACTOR'], 10)` の候補を出す（`CustomerNameInput` と同じデバウンスの形）。`TradingPartnerSelect` は自由な文字を保持できないため使わない
- 実装の記録（タスク113.2、2026-11-08）: 入力の `tradingPartnerId` が指す取引先が無い・論理削除済み・協力業者の種別を持たない（顧客だけ）ときは、名前の照合へ切り替えずに 400 の検証の誤り（「選んだ取引先が見つからないか、協力業者として登録されていません」）で拒み、何も保存しない。利用者が選んだ取引先と違う取引先へ黙って紐づけたり、顧客の取引先を業者として紐づけたりしないためである（選んだ後に取引先が削除された場合も、選び直しを求める）。顧客と協力業者の両方の種別を持つ取引先は選べる。`tradingPartnerId` が null のときは無いときと同じく名前で照合する。照合は `name` の完全一致（大文字・小文字を区別する）で、論理削除されていない協力業者を 2 件まで読み、1 件のときだけ紐づける。更新は、見積依頼に紐づく受領見積書では入力の業者名と取引先の ID を無視して写しを保つ。案件の文脈では、業者名も取引先の ID も送られないとき、または今と同じ取引先と同じ業者名を送り直したときは書き換えない（送り直しで取引先の今の名前へ書き換えない。44.8）。違う取引先の ID を送れば作成と同じく選んだ取引先として扱い、業者名を打ち直せば（取引先の ID が無い・null・今と同じ）名前で照合し直す。取引先の側（名前の変更・論理削除・物理削除）から受領見積書の業者名を書き換える処理・トリガーは持たない（物理削除では外部キーの `SetNull` で紐づけだけが外れる）
- 実装の記録（タスク117.3、2026-11-08）: 画面の `VendorNameInput` の値は `{ vendorName, tradingPartnerId }` とする。デバウンスは 300 ミリ秒、候補は 10 件まで、業者名の上限は 200 文字。候補を選ぶと取引先の名前と ID を返し、文字を打ち直すと ID を null にする。文字を変えない限り ID を保ち（フォーカスの出入りでは変えない）、取引先を選んだ状態と打っていない状態では検索しない（選んだ名前で一覧を開き直さない）。遅れて届いた古い検索の結果は捨てる。検索の失敗（権限の不足など）では候補も誤りも出さず、自由な入力を続けられる。必須のときに空のまま離れると 43.8 と同じ「業者名を入力してください」を出す
- 実装の記録（タスク117.4、2026-11-08）: フォームは登録の文脈 `ReceivedQuotationFormContext`（見積依頼の文脈は見積依頼の ID と宛先の取引先の名前、案件の文脈は案件の ID）を受ける。見積依頼の文脈では業者名を読むだけの欄に出し（登録は宛先の取引先の名前、編集は保存済みの業者名）、保存の入力に業者名も取引先の ID も入れない。案件の文脈では `VendorNameInput` を必須で出し、空なら保存の前に止める。登録は業者名と取引先の ID（選ばなければ null）を送る。編集で業者名も取引先の ID も変えていないときは、取引先に紐づくなら今の取引先の ID と業者名をそのまま送り、紐づかないなら両方を送らない（null と同じ業者名を送ると名前で照合し直すため）。変えたときは業者名と取引先の ID（打ち直しなら null）を送る。サーバーの 400 の `details` の欄の名前が業者名・取引先の ID のとき、または文言が業者名・取引先を名乗るときは業者名の欄に出す

**D5 金額の保持と合計**: サーバーは送られた金額を保持し、金額が null で数量と単価が両方あるときだけ数量×単価（小数第 1 位の四捨五入）で求める（45.12）。画面は従来どおり数量・単価の変更で金額を求めて送り（11.11・11.12）、単価が空の行では金額を直接入力できる（45.11）。合計は区分が `EXCLUDED` の行を除く（45.5。画面の `calculateTotalAmount` とサービスの `calculateTotalAmount` の両方）。NET 金額の自動入力（34.2）は同じ合計を使う
- 実装の記録（タスク113.3、2026-11-08）: 四捨五入は画面の自動計算と同じ `Math.round` とする（負の値の .5 は 0 の方向へ丸まる）。送られた金額は 0 も保持し、金額が null・省略で数量と単価が両方あるときだけ求める。合計は、別途以外の行に金額を持つものが無いとき null とする（従来の「金額を持つ行が無いとき null」と同じ扱い）。区分の入力が無い行は直接工事として保存する。保存の配線にあわせて、換算の数量と単価に DB の桁の上限（数量は 99,999,999,999.9999 以下、単価は絶対値 9,999,999,999,999.99 以下）を明細行の検証に足した

**D6 指紋と二重登録**: サービスはファイルの `buffer` から sha256 を求めて `fileSha256` に入れる（48.1。送り手の申告値は受けない）。判定はトランザクションの中で `pg_advisory_xact_lock` を案件の ID の hash でかけてから、同じ案件・論理削除されていない・自分以外・同じ指紋の受領見積書を読む。区分も同じなら `DuplicateOriginalError`（409、`code: 'DUPLICATE_ORIGINAL'`、既存の名前・業者名・提出日）、違えば保存して `sharedOriginalCount` を返す（48.3・48.4・48.7）。ファイルの差し替え・見積の区別の変更のときも同じ判定を行う（48.5）。部分一意索引（`WHERE deleted_at IS NULL`）は Prisma のスキーマに書けず、スキーマのずれの検出と食い違うため使わない。画面は 409 の `code` を見て楽観的排他の文言（既存）と分け、48.3 の文言と既存の受領見積書を表示する
- 実装の記録（タスク113.4、2026-11-08）: ロックは `pg_advisory_xact_lock(113004, hashtext(案件の ID))` の 2 キーの形とする（第 1 キーで他の取引ロックと名前空間を分ける。リフレッシュトークンの取引ロックと同じ形）。判定は、登録では文脈の解決の後・レコードの作成とファイルの送信の前に、更新では楽観的排他の確認の後・ファイルの送信の前に置く。拒むときはストレージへ何も送らないため、取り除く後始末は要らない。照会は同じ案件・論理削除されていない・自分以外の受領見積書のうち、見積依頼の無いものと論理削除されていない見積依頼に紐づくものに限る（見積依頼の論理削除で見えなくなった受領見積書で登録を止めない。D2 の扱いと同じ）。既存として示すのは同じ組のうち最も早く作られたもので、提出日は ISO 8601 の文字列とする。更新は、保存後にファイルを持つなら、ファイルの差し替え・見積の区別の変更の有無によらず保存のたびに判定し、同じ組があれば拒む（48.3。指紋の埋め戻しなどで以前から同じ組がある受領見積書は、見積の区別を変える更新なら判定を通るため、それで解ける）。`sharedOriginalCount` は保存後にファイルを持つ登録・更新のたびに数え、ファイルを外す更新とファイルの無いものは判定もロックもせず 0 とする。ファイルを外す更新は指紋を null にする。`DuplicateOriginalError` は 409・`code: 'DUPLICATE_ORIGINAL'`・本文の `details.existing` を持つ（既存の誤りの扱いで 409 の応答になる。応答の形と `sharedOriginalCount` の応答はタスク114.1）
- 実装の記録（タスク114.1、2026-11-08）: 409 の本文は経路が組み立て、既存の経路の誤りの本文（Problem Details の形）に揃えて `{ type: 'https://architrack.example.com/problems/duplicate-original', title: 'Duplicate Original', status: 409, detail: '同じ原本の受領見積書が既に登録されています', code: 'DUPLICATE_ORIGINAL', existing: { name, vendorName, submittedAt } }` とする（`existing` は本文の最上位に置き、提出日は ISO 8601 の文字列。楽観的排他の 409 `RECEIVED_QUOTATION_CONFLICT` とは `code` で分ける）。登録・更新の成功の本文は受領見積書の各欄に `sharedOriginalCount` を足した形とする（見積依頼の配下の登録・案件の配下の登録・更新のどれも同じ）。案件の配下の一覧の `include` は `all` だけを受け、他の値は 400 とし、その検証は案件の範囲の判定の後に置く（範囲外は 400 より先に 404）。ファイルを添えた作成は格納先の書き込みで更新日時が進むため、応答の `updatedAt` はその書き込みの後の値を返す（従来は書き込みの前の値を返し、続けての編集が楽観的排他で競合しえた）
- 実装の記録（タスク117.4、2026-11-08）: フォームは 409 を `isDuplicateOriginalError` と `isReceivedQuotationConflictError` で分け、重複では 48.3 の文言と既存の受領見積書の名前・業者名・提出日（年月日）を出して楽観的排他の文言を消し、競合では楽観的排他の文言だけを出す。見積依頼の詳細画面は保存の失敗をすべてフォームへ投げ返す（従来は 404 だけを投げ返し、400 と 409 を握りつぶしていた）。401 も投げ返し、再認証の後の再試行はフォームの `usePendingSaveAfterReauth` だけが行う（画面が 401 を握りつぶして自前で再送していた経路を外した。その再送の 400・409 は画面に出ずに消えていた）。保存が成功した後の一覧の再取得の失敗は保存の失敗として伝えず、フォームを閉じてから再取得の失敗を知らせる（登録し直して二重に作らせない）。48.4 の知らせはフォームの外に出す: 保存に成功するとフォームは閉じるため、フォームを開いた画面が保存の結果の `sharedOriginalCount` が 1 以上のときに、受領見積書の欄の上へ件数を含む知らせ（`role="status"`。自動では消さない）を出し、次にフォームを開くと消す。文言は `formatSharedOriginalNotice` が作り、案件の受領見積書の一覧の画面（タスク118.1）も同じ関数と同じ置き方を使う。保存の API の呼び出しは従来どおり呼び出し元（画面）が文脈に応じて行い、フォームの `onSubmit` は失敗を投げ返す約束とする

**D7 Vision の送信の可否**:
- 状態の API `GET /api/claude-vision/status` は `{ available: boolean; reason: 'disabled_by_admin' | 'no_permission' | 'not_configured' | null }` を返す（認証だけを求める）
- `POST /api/claude-vision/extract` の順は `express.json({limit:'50mb'})` → `authenticate` → `claudeVisionLimiter` → `requirePermission('claude_vision:use')` → 検証 → 設定の確認（停止なら 503 `CLAUDE_VISION_DISABLED_BY_ADMIN`）→ 送信 → 記録。mount の位置（50MB の本文のため全体の本文の解析より前）は変えず、利用者ごとの制限を経路の中に置く
- 専用の権限 `claude_vision:use` は seed とmigration で定義し、migration で `estimate_request:read` を持つロールへ付与する（既存の環境で Vision を使えた利用者が使い続けられる。49.6）。管理者は `*:*` で持つ
- 回数制限 `claudeVisionLimiter` は `createRateLimiters` に足し、キーは `user:${userId}`、1 時間に 30 回（1 回の要求は 20 枚まで）とする。超過は 429 `{ error, retryAfter, code: 'CLAUDE_VISION_USER_RATE_LIMITED' }`。画面は `code` で外部のサービスの 429（`CLAUDE_VISION_RATE_LIMIT`）と分け、49.8 の文言を出す
- 記録: 送信の後に監査の種別 `CLAUDE_VISION_SENT`（対象の種類 `ClaudeVision`、対象の ID は機能 `received_quotation`・`quantity_table`）を、`metadata` に機能・枚数・結果（`success`・`failure`）・失敗の種別だけを入れて書く。画像と読み取りの結果は入れない（49.7）。記録が失敗したら結果を返さず 500 とする（出力の記録の先例と同じく、記録の無い利用を残さない）
- 画面: `OcrDataExtractor` は自動開始・手動実行・再試行のどれでも、Vision を試す前に状態を読み、`available` のときだけ `VisionConsentDialog` を出す。閉じたら OCR を始めず、手動実行のボタンの状態へ戻す（49.3）
- **実装の記録（タスク116.2、2026-11-08）**: 状態の API の理由は `disabled_by_admin` → `no_permission` → `not_configured` の順に判定する（API キーの無い試験の環境でも停止と権限なしを観測できるように）。`POST /api/claude-vision/extract` も設定の確認を API キーの有無の確認より先に行う。停止の 503 は `errorType` を従来の機能無効と同じ `service_unavailable` とし（画面の従来の端末の読み取りへの切り替えを保つ）、停止の区別は `code` の `CLAUDE_VISION_DISABLED_BY_ADMIN` で行う。記録の失敗の 500 は `code` を `CLAUDE_VISION_AUDIT_FAILED` とする。外部の API の失敗も記録し（結果 `failure`）、失敗の種別は `ClaudeVisionError` の `errorType`、それ以外の誤りは `unknown` とする。状態の API は回数に数えない。`claudeVisionLimiter` の無効化の判定は他の制限と同じ（試験の実行環境と開発での `DISABLE_RATE_LIMIT` の明示のときだけ外れる）ため、回数制限の試験は本番の判定で組み立てた制限を経路の組み立て（`createClaudeVisionRouter` の依存）へ渡して確かめる。監査ログの画面は種別の表示名「外部AIでの読み取りの送信」で表示し、絞り込みに加える
- 実装の記録（タスク119.1、2026-11-08）: 画面の確認は `VisionConsentDialog`（frontend/src/components/estimate-requests/VisionConsentDialog.tsx）で、文言は frontend/src/components/estimate-requests/vision-consent-messages.ts に置く。`OcrDataExtractor` は PDF・画像の OCR を始めるたび（自動開始・「OCR実行」・「OCRリトライ」）に状態を読み、Excel のデータパースでは状態を読まない。状態の取得が失敗したときは送ってよいか分からないため送らない側に倒し、確認を出さずに端末で読む（従来の切り替えの知らせに「外部のAIでの読み取りの状態を確認できませんでした」を添える）。権限なし・未設定も確認を出さずに端末で読み、従来の切り替えの知らせに理由（「外部のAIでの読み取りの権限がありません」「外部のAIでの読み取りが設定されていません」）を添える。停止（状態の `disabled_by_admin` と、送った後の 503 `CLAUDE_VISION_DISABLED_BY_ADMIN`）と利用者の上限の 429 は、従来の切り替えの知らせの代わりに 49.4・49.8 の文言を `role="status"` の知らせで出して端末で読む。端末を選んだときは知らせを出さない。確認は「送って読み取る」「送らずに端末で読み取る」「閉じる」の順のボタンを持つモーダルのダイアログで、開くと送らない側のボタンへフォーカスを移し、Tab をダイアログの中で巡回させ、Escape は「閉じる」と同じにして外側のダイアログへ伝えず、閉じると開く前の要素へフォーカスを戻す。OCR の区画が折りたたまれていても見えるように body へ描く。閉じたときは自動開始のときも「OCR実行」のボタンを出す（再試行の確認を閉じたときもエラーの表示から戻す）。状態を読む間と確認を出している間は開始のボタンを押せなくし、状態の取得の待ちの間にファイルが変わる・画面を閉じると、その開始の続きを捨てる

**D8 設定の保存**: `SystemSettingService.getExternalAiReading(): Promise<{ enabled: boolean; version: number }>` と `setExternalAiReading(enabled, expectedVersion, actorId)` を持つ。変更は同じトランザクションで `OPERATIONAL_SETTING_CHANGED`（対象の種類 `SystemSetting`、対象の ID `externalAiReading`、before・after）を記録する（49.5）。経路 `GET/PUT /api/v1/admin/settings/external-ai-reading` は `settings:update`（定義済み・一般のロールに付与されていない）を求める。画面 `AdminSettingsPage`（`/admin/settings`）は管理者のルートのブロックに置き、管理メニューに「システム設定」を足す。キャッシュは持たない（複数のインスタンスで停止がすぐ効くように、送信のたびに 1 行を読む）
- 実装の記録（タスク116.1、2026-11-08）: 版は、行が無いとき 0、行を作ると 1、変更のたびに 1 ずつ上がる。今と同じ値を送る変更も版を上げ、監査に記録する。版は条件つきの更新（今の版と送られた版が同じ行だけを書く）で比べる。版が違えば 409 を返し、本文は既定の誤りの形に `code: 'SYSTEM_SETTING_CONFLICT'` と `details: { expectedVersion, actualVersion }` を持つ。行の無い状態から同時に作ってぶつかったときは今の版が分からないため、`actualVersion` を入れない。監査の before・after は `{ enabled }` だけで、metadata は `{ setting: 'externalAiReading' }` とする。行があるのに値の `enabled` が真偽でない（文字列・null・欄が無い・配列など）ときは、止めた側に倒して無効として読む。本設定は外部への送信を止める安全側の切り替えであり、壊れた値で送信が再開してはならないためである（行が無いときの有効は変えない）

**D9 読取の確認の遷移**: 保存のたびにサービスが次のとおり決める（46.6〜46.8）。
- 入力が `CONFIRMED` で、保存前が `UNCONFIRMED` → `CONFIRMED`、確認者は操作した利用者、日時は今
- 保存前が `CONFIRMED` で、明細行・NET 金額・ファイルのいずれかが変わる → `UNCONFIRMED`、確認者と日時を消す（同じ保存で入力が `CONFIRMED` でも戻す。直した内容は改めて確かめる）
- それ以外 → 入力のとおり（`UNCONFIRMED` にすれば確認者と日時を消す）
- 明細行の変化は、保存前と保存後の明細行を並び順と全列で比べて判定する
- 実装の記録（タスク113.3、2026-11-08）: 作成は保存前を未確認とみる（確認済みを送れば確認者と日時を記録する）。読取の確認を送らない更新は、上の 1 つ目に当たらない限り確認に触れない。確認済みを送り直したときは確認者と日時を保つ。明細行は、保存前を表示順で読み、保存後を入力の表示順で並べ、明細行の全 20 列（数量・単価・金額・換算の数量と単価は DB の小数の桁で揃える）を順に比べる。明細行の比較は保存前が確認済みのときだけ行う。ファイルは新しいファイルを送れば変化とみる（内容の同一は見ない）。ファイルの削除はファイルを持つときだけ変化とみる。NET 金額は送られた値が保存前と違うときだけ変化とみる
- 実装の記録（タスク117.3、2026-11-08）: 画面の `LedgerInfoSection` は、読取の確認が確認済みで保存済みの確認の日時があるとき「確認者: {名前}　確認日時: {日時}」を欄の下に出し、保存前に確認済みへ変えたときは「保存すると確認者と日時を記録します」を出す（未確認では何も出さない）。受領見積書の応答は確認者の ID（`readingConfirmedById`）だけを持ち、画面に利用者の名前を引く API が無いため、確認者の名前は呼び出し元が `readingConfirmedByName` で渡し、無ければ「—」とする。**46.7 の「確認済みにした利用者…を表示する」はタスク117.3 では満たしていない**。受領見積書の応答に確認者の表示名（`readingConfirmedBy: { id, displayName } | null` か、それに当たる欄）を足すサーバーの変更は必須であり、その変更とフォームが名前を `readingConfirmedByName` へ渡すことはタスク117.4 が受け持つ。「—」は名前を引けない場合（確認者の利用者が削除された古いデータなど）だけの扱いで、46.7 を満たすものではない。欄は既定で閉じ、見出しの `<button>` の `aria-expanded`・`aria-controls` と中身の `hidden` で開閉する（閉じても値は親が持つため失われない）。数の欄（工事価格・確定金額・距離）は入力の途中の文字を保つため文字で持ち、`validateLedgerInfo` がサーバーと同じ規則と文言（整数円は 0〜999,999,999,999,999、距離は 0〜99,999.9 で小数第 1 位まで、見積の区別の前後の空白）で検証し、`toLedgerInfoInput` が空の欄を null、数の欄を数にして保存の入力へ直す
- 実装の記録（タスク117.4、2026-11-08）: 受領見積書の応答（作成・更新・詳細・見積依頼の配下と案件の配下の一覧）に `readingConfirmedBy: { id, displayName } | null` を足した。サービスが確認者の利用者の `id` と `displayName`（利用者の表示名の列）だけを読み、確認者がいない・利用者が物理削除されて紐づけが外れたときは null とする。監査ログの中身は変えない（D10 のとおり確認者を入れない）。フォームは `readingConfirmedBy` の表示名を `LedgerInfoSection` の `readingConfirmedByName` へ渡し、46.7 の表示を満たす。保存済みの確認の日時は受領見積書の `readingConfirmedAt` を渡す

**D10 監査ログの中身（46.11）**: 14.7 の記録の中身に、`vendorName`・`quoteNumber`・`overallConditions`・`siteLocation`・`constructionKind`・`useType`・`workConditions`・`distanceKm`・`adoption`・`readingStatus`・`quoteDiscriminator` を before・after で足す。`constructionPrice`・`confirmedAmount` は値を入れず、更新の after にだけ `constructionPriceChanged`・`confirmedAmountChanged`（真偽）を入れる。明細行の中身（参考の印を含む）は従来どおり入れない（明細行の数だけ）
- 実装の記録（タスク113.3、2026-11-08）: 台帳の項目は作成の after、更新の before と after、論理削除の before に入れる。距離は数で入れる。変更の有無は保存前と保存後の値を円の整数で比べる。読取の確認の確認者と日時は入れない

**D11 明細行の画面**: 列は No・区分・任意分類・工種・名称・規格・単位・数量・単価・金額・分類キー・参考・備考・操作とする。条件・換算・参考の理由・数量表の行のキー（読むだけ）は、行の操作のメニューの「詳細」で開く行の下の欄に置く（横幅を増やさない）。フッターに区分ごとの小計と、別途を除く合計を出す。明細行ごとの検証のエラーは行の下に出す。既存の列幅の E2E（e2e/specs/estimate-requests/lineitem-textbox-size-unification-e2e.spec.ts）の既存の列の主張は変えない
- 実装の記録（タスク117.2、2026-11-08）: 画面の明細行の型は台帳の項目（区分・条件・換算の 4 欄・分類キー・数量表の行のキー・参考の印と理由）を省略できる形とし、省略は既定（区分は直接工事、文字は空、参考の印は無）として読む（`getLineItemLedgerFields`）。新しい行・OCR とデータパースの取り込みの行・項目選択からの転記の行は既定（`createLineItemLedgerDefaults`）を明示して持つ（45.3・47.6）。区分の選択の表示名は Data Models の表のとおり。「詳細」は行の操作のメニューの末尾に置き（既存の上下の移動・削除の順とフォーカスの規則を変えない）、`aria-expanded` と `aria-controls` で行の下の欄を指す。開くと条件の欄へ、閉じると操作のメニューのトグルへフォーカスを移す。詳細を開いた行の備考からの Tab は既定の順（操作のメニュー → 詳細の欄）に任せ、閉じた行は従来どおり次の行の最初の欄（区分の選択）へ移す。単価が空の行の金額の欄は入力の途中の文字（負の符号など）を欄の中で保ち、数として読めた値を `Math.round` で整数にして行の金額にする。単価が空の行では数量の変更・数量の欄の書式の適用で金額を求め直さない。換算の単価は欄を離れると単価と同じ整数の書式にし（45.10）、換算の数量は DB の小数 4 桁を保つため書式を適用しない。小計は 7 つの区分をすべて表示し（金額の無い区分は 0）、合計の表示に「（別途を除く）」を添える。行ごとの検証のエラーは部品の入力 `lineItemErrors`（行の ID → 文言の並び）で受け、行の下に表示する（文言と行の番号から ID への対応づけはタスク117.4 のフォームが持つ）。文字の欄の上限は Data Models の長さ（条件 500・換算の単位 50・換算の根拠 500・分類キー 50・参考の理由 200）を入力の上限にする
- 実装の記録（タスク117.4、2026-11-08）: 保存の入力（明細行）は区分・条件・換算・分類キー・数量表の行のキー・参考の印と理由を送る（省略された欄は既定で補う）。文字の欄は入力のまま送り、空なら null とする。換算は 4 つが揃うときだけ値を送り、どれも無ければ null とする。保存の前にサーバーと同じ規則と文言で 45.4（値引きの行の金額。金額が空なら数量×単価）・45.9（換算の一部だけ、数量が 0 以下、単価が数でない）・46.5 を確かめ、誤りのある行の下に文言を出して保存しない。サーバーの「明細行の{n}行目: 文言」は、送った明細行（名称の空の行を除いた並び）の n 番目の行へ対応づけて出す。行の誤りは明細行を変えると消し、次の保存で確かめ直す。台帳の情報は既定で閉じているため、`validateLedgerInfo` の誤りで保存を止めたとき、またはサーバーの 400 が台帳の項目の誤り（`details` の欄の名前か文言で判定）のときは、欄の見出しのすぐ下に誤りがあることの知らせを出し、サーバーの誤りは欄の `errors` へ渡す。未保存の変更の判定は台帳の情報の各欄・案件の文脈の業者名と取引先の ID・明細行の台帳の 10 欄も比べる（単価が空の行で直接入れた金額も比べる（単価がある行の金額は求めた値のため比べない））
- 実装の記録（タスク117.5、2026-11-08）: 一覧の参考の印と読取の確認（46.10）は、共有の部品 `ReceivedQuotationLedgerIndicators`（frontend/src/components/estimate-requests/ReceivedQuotationLedgerIndicators.tsx）が出し、`ReceivedQuotationList` の各項目の提出日・明細行数の並びに置く。タスク118.1 の `ProjectReceivedQuotationListPage` も同じ部品を使う。部品は明細行（参考の印だけを読む）と読取の確認の状態を受け、明細行の一つでも参考の印が有れば「参考の印あり」の札を出し（無ければ出さない）、読取の確認は常に「読取: 未確認」か「読取: 確認済み」の札で出す。色は補助で、状態は文字で示す（文字の色は札の地に対し 4.5:1 以上）。表示の文字と判定（`hasReferenceLineItem`）は frontend/src/components/estimate-requests/received-quotation-ledger-indicators.ts に置く。一覧の応答は既に明細行（参考の印を含む）と読取の確認の状態を持つため、サーバーの変更は無い

**D12 署名付き URL（50）**: 受領見積書の定数 `RECEIVED_QUOTATION_SIGNED_URL_EXPIRES_IN = 900` を置いて `getSignedUrl` に渡す。画面はプレビューを開くたびに `GET /api/quotations/:quotationId/preview` を呼ぶ既存の振る舞いのままで、開き直しは新しい URL を得る（50.2）

**採らなかった案**: 案件の列を見積依頼の無いものだけに持たせる——判定と一覧が見積依頼の有無で二通りになり、取り違えが漏れの原因になるため採らない。設定を環境変数で持つ——管理者が画面で止められず（49.5）、再起動が要るため採らない。ログレベルと同じくメモリで持つ——インスタンス間で共有されず、再起動で戻るため採らない。二重登録を部分一意索引で止める——上の D6 のとおり採らない。業者名の欄に `TradingPartnerSelect` を使う——自由な文字を保持できないため採らない

### Error Handling

| 失敗 | 応答 | 画面 | 根拠 |
|---|---|---|---|
| 案件の文脈で業者名が空 | 400 | 「業者名を入力してください」 | 43.8 |
| 値引きの行の金額が正 | 400（行の番号つき） | 「値引きの金額は0以下で入力してください」 | 45.4 |
| 換算の一部だけ・数量が 0 以下 | 400 | 「換算は数量・単位・単価・根拠をすべて入力してください（数量は0より大きい値）」 | 45.9 |
| 参考の印が無い行の参考の理由 | 400 | 「参考の理由は参考の印を付けた行にだけ入力できます」 | 46.5 |
| 同じ案件に同じ指紋・同じ区別 | 409 `DUPLICATE_ORIGINAL` | 「同じ原本の受領見積書が既に登録されています」と既存の名前・業者名・提出日 | 48.3 |
| 同じ指紋・違う区別 | 201/200 と `sharedOriginalCount` | 同じ原本の受領見積書が他にもあることと件数 | 48.4 |
| 案件の無い受領見積書・範囲外・不在 | 404 | 10.5・10.6 の表示 | 43.13, 43.14 |
| Vision が管理者により停止 | 503 `CLAUDE_VISION_DISABLED_BY_ADMIN` | 「外部のAIでの読み取りはシステム管理者により停止されています」と端末で読み取る | 49.4 |
| 専用の権限が無い | 403 | 確認を出さず端末で読み取る | 49.6 |
| 利用者の上限の超過 | 429 `CLAUDE_VISION_USER_RATE_LIMITED` | 49.8 の文言と端末で読み取る | 49.8 |
| 送信の記録の失敗 | 500（結果を返さない） | 従来のフォールバック | 49.7 |
| 設定の変更の競合 | 409 | 再読み込みを促す | 49.5 |

### Testing Strategy

- **単体（backend）**: サービスの単体で、業者名の写しと照合（一致 1 件・0 件・複数）、金額の保持（金額あり・金額 null）、別途を除く合計、読取の確認の遷移の 3 通り、指紋の計算、二重登録（同じ組・区別違い・別の案件・論理削除済み・ファイル無し）、監査の中身に金額が現れず変更の有無が入ること、署名付き URL の `expiresIn: 900` を主張する。検証の単体で 45.4・45.9・46.5 と長さの上限を主張する。Vision の経路の単体で、停止・権限なし・上限の超過・記録・記録の失敗を主張する。所在は次のファイル
  backend/src/__tests__/unit/services/received-quotation.service.test.ts
  backend/src/__tests__/unit/routes/received-quotation.routes.test.ts
  backend/src/__tests__/unit/routes/claude-vision.routes.test.ts
  backend/src/__tests__/unit/routes/admin-settings.routes.test.ts
- **統合（backend）**: 実際の DB で、案件の配下の登録と全件の一覧、既定の一覧が見積依頼に紐づくものだけであること、案件の無い受領見積書の 404、二重登録の同時の 2 要求が 1 件だけ通ること（勧告ロック）、migration の埋め戻し（業者名・案件・区分）、権限の付与、設定の変更の監査を主張する。所在は次のファイル
  backend/src/__tests__/integration/received-quotation-status.api.integration.test.ts
  backend/src/__tests__/integration/claude-vision.api.integration.test.ts
- **単体（frontend）**: `LineItemEditor` の区分・小計・金額の直接入力・行の詳細、`ReceivedQuotationForm` の業者名・台帳の情報・409 の分け方、`OcrDataExtractor` の状態ごとの分岐（確認・停止・権限なし・閉じる・上限）、`VisionConsentDialog`、`ProjectReceivedQuotationListPage` の一覧・空・404・パンくずを主張する。既存の LineItemEditor.test.tsx・OcrDataExtractor.test.tsx・ReceivedQuotationForm.test.tsx に足す
- **E2E**: 案件の受領見積書の一覧の画面で見積依頼の無い受領見積書を登録・編集・削除する流れ（業者名の候補の選択と自由入力）、区分と別途を除く合計、台帳の情報の入力と読取の確認、同じファイルの二度目の登録の拒否と区別を変えた登録、Vision の確認の 3 つの選択（`page.route` で抽出を模擬し、要求の有無を数える）、管理者の停止の画面と停止中の OCR、権限の無い利用者（`createCustomUser`）の OCR、署名付き URL の開き直しを確かめる。被覆の印 `@requirement estimate-request/REQ-43.1` などを置く。新しいファイルは e2e/specs/estimate-requests/received-quotation-ledger.spec.ts と e2e/specs/estimate-requests/claude-vision-consent.spec.ts。既存の Vision の E2E（e2e/specs/estimate-requests/claude-vision-e2e.spec.ts・e2e/specs/estimate-requests/estimate-request-ocr-vision-e2e.spec.ts）は確認の選択を経る形へ追随させ、主張は消さない
- **E2E で確かめないもの**: 48.8（埋め戻しのスクリプト。統合で確かめる）、49.8 の上限（30 回の要求を画面で重ねない。経路の単体と統合で確かめ、画面の文言は 429 の模擬で確かめる）、50.1 の秒数（URL の期限を画面から測れない。単体で確かめる）。これらは実装のタスクで除外の台帳（e2e/requirement-exclusions.json）へ代替の検証つきで登録する
- 関門: 受入基準の逐語（「依頼なし」など）は実装に入れて `check:criterion-literals` を通す。43.15 のパンくずの書式は 29.1 と同じく書式の記述として裁定の台帳に載せる。被覆の印と除外を足したら `check:req-coverage`・`check:req-exclusions`・`check:design-measurement-freshness` を名指しで流す
- 挙動の変更（金額の保持、Vision の確認、権限）は RED → GREEN で進め、改修の前に赤になることを先に示す
- **実装の記録（タスク120.3、2026-11-08）**: 除外の台帳（e2e/requirement-exclusions.json）へ登録したのは次の 3 件である。44.9（既存の受領見積書の業者名と取引先の埋め戻し）と 45.13（既存の明細行の区分を直接工事にする）は、区分 data-integrity で、代替はタスク112.1 の統合（backend/src/__tests__/integration/received-quotation-status.api.integration.test.ts の「台帳の項目の migration の埋め戻しと権限の付与（Task 112.1）」が migration.sql の文を実際の DB で流す）と単体（backend/src/__tests__/unit/models/received-quotation-ledger.migration.test.ts）。両者の被覆の印は migration の SQL を読む単体だけにあり、本番の経路から到達しないため被覆と数えられなかった。50.1（署名付きURLの 900 秒）は、区分 integration-test で、代替はタスク113.5 のサービスの単体（backend/src/__tests__/unit/services/received-quotation.service.test.ts が `expiresIn: 900` を主張する。E2E の環境のストレージは local で秒数を使わない）
  - 48.8（指紋の埋め戻しのスクリプト）と 49.7（送信の記録）は、上の「E2E で確かめないもの」とタスク120.3 の本文が除外の候補に挙げていたが、統合テストの被覆の印（backend/src/__tests__/integration/backfill-received-quotation-file-hash.integration.test.ts と backend/src/__tests__/integration/claude-vision-controls.api.integration.test.ts）で本番に到達する被覆と既に数えられているため登録しない。被覆された受入基準を除外すると宣言が実態と食い違うためである。49.8 の上限は claude-vision-consent.spec.ts が 429 の模擬で被覆するため除外しない
  - 34.2（別途を除く合計）は received-quotation-ledger.spec.ts では観測できないため印を付けず、既存の e2e/specs/estimate-requests/net-amount-auto-fill-e2e.spec.ts が被覆する（タスク120.1）。46.10（一覧の参考の印と読取の確認の表示）は received-quotation-ledger.spec.ts の E2E が被覆するため、タスク117.5 が申し送った ReceivedQuotationList.test.tsx への被覆の印の追加は不要になった
  - 43.15 のパンくずの書式「ダッシュボード > プロジェクト一覧 > {プロジェクト名} > 受領見積書」は、29.1・29.6・29.13 と同じく区分 format-description の書式の記述として裁定の台帳（scripts/criterion-literal-adjudication.json）へ登録し、台帳の件数のラチェットを 25 から 26 へ上げた。除外の件数（131 → 134）と台帳の件数（25 → 26）の鮮度の錨は、site-survey の design.md で帰属つきで貼り直した

### Security Considerations
- 原本の指紋はサーバーが求める。送り手の申告値を信じると、別のファイルを同じ見積と偽って二重の判定を外せるためである
- 二重登録の判定は同じ案件に限り、応答に他の案件の情報を含めない（48.7）
- 外部の AI の送信は、管理者の停止・専用の権限・利用者ごとの制限・記録の 4 つを経路で強制し、画面の確認は利用者への告知として持つ（画面を経ない要求も経路で止まる）
- 監査ログに金額・明細行の中身・画像・読み取りの結果を入れない（46.11・49.7）

### Migration Strategy
1. migration を流す（列・enum・CHECK・埋め戻し・権限の付与）。本番は `MIGRATE_ON_DEPLOY=true` の配備で流れる
2. 配備の後に `npm run backfill:received-quotation-file-hash -- --dry-run` で件数を確かめ、`--dry-run` を外して流す。何度流しても同じ結果になる（指紋が null の行だけを対象にする）。流すまでの間、既存のファイルは二重登録の判定の対象にならない
3. `SystemSetting` の行は作らない（行が無いときは有効）
- 実装の記録（タスク115.1、2026-11-08）: スクリプトは指紋が null でファイルを持つ受領見積書（論理削除済みを含む）を ID 順に区切って読み、サービスと同じ指紋の関数で埋める。指紋の埋め戻しは利用者の編集ではないため、更新日時は読んだときの値のまま書き戻す（開いている編集画面の楽観的排他を崩さない）。読んでから書くまでの間にファイルが差し替えられた行へ古い指紋を書かないよう、更新は「指紋がまだ null で格納先が読んだときと同じ」行に限る。読めないファイルは飛ばして報告し、それだけなら終了コードは 0、更新の失敗や説明のつかない残りがあれば 1 とする。二重登録の拒否は行わない（同じ組が生じうる。D6 の実装の記録のとおり見積の区別を変えて解く）

## Requirement 51: 見積依頼が参照する内訳書のプロジェクト（2026-11-11 の追加）

### Overview

**Purpose**: 見積依頼が別のプロジェクトの内訳書を参照しないことを要件として明文化し、サービスの層でも守る（51.1・51.2）。2026-11-04 の是正より前に作られた不整合な見積依頼を、システム管理者がデータを変えずに確かめられるようにする（51.3）。project-management の完全削除（同 spec の 46.5）が毎回失敗する原因の一つを、運用の側で見つけられるようにするため。

**Users**: システム管理者（不整合を確かめ、直すかを決める）。

**Impact（既存前提の確認。2026-11-11 の調べもの〔読むだけ。HEAD `8a7976dc`〕）**:

1. 作成の経路 `POST /api/projects/:projectId/estimate-requests` は `requireBodyItemizedStatementProjectScope('itemizedStatementId')` を通る。経路の案件と内訳書の案件が食い違えば、範囲の内外を問わず存在しない内訳書と同じ 404 を返す（42.10、2026-11-04 の #866）。結合の試験 `estimate-request-project-scope.api.integration.test.ts` の「作成の要求が範囲内の他のプロジェクトの内訳書を指すと、存在しない内訳書と同じ 404 になり…」が主張している。所在は次のファイル
   backend/src/middleware/estimate-request-project-scope.middleware.ts
   backend/src/__tests__/integration/estimate-request-project-scope.api.integration.test.ts
2. `EstimateRequestService.create` は内訳書の `projectId` を読むが、見積依頼の `projectId` と比べない。経路の検査を経ない呼び出し（今は無い）からは不整合を作れる
3. 更新の経路（`updateEstimateRequestSchema`）は内訳書を受け付けない（9.3 は編集で内訳書を変えられると定めるが、実装は変えさせない。本章の範囲外）
4. 2026-11-04 より前に作られた見積依頼には、別のプロジェクトの内訳書・内訳書の項目を参照するものが残りうる。数える手段は無い

### Goals
- 見積依頼のプロジェクトと内訳書のプロジェクトが食い違う見積依頼が、経路を問わず作られない
- 既存の不整合な見積依頼の件数と ID を、データを変えずに確かめられる

### Non-Goals
- 既存の不整合な見積依頼の修正・削除（確かめた結果を見て利用者が決める）
- 編集で内訳書を変えられるようにすること（9.3 と実装の食い違い）

### Boundary Commitments

#### This Spec Owns
- `EstimateRequestService.create` の内訳書のプロジェクトの確認
- 不整合な見積依頼を確かめる運用の手順（スクリプト）

#### Out of Boundary
- 完全削除の失敗の扱い（project-management の 46.10〜46.14）
- 経路の閲覧範囲の判定（既存の `requireBodyItemizedStatementProjectScope` を変えない）

#### Allowed Dependencies
- 既存の `ItemizedStatementNotFoundError`（同じ 404 の応答）
- 運用の手順の起動の形は user-authentication の `reactivate-user.ts` に揃える

#### Revalidation Triggers
- 見積依頼の更新で内訳書を受け付けるようにした（51.1 の確認を更新にも入れる）
- 見積依頼が内訳書以外の他の案件のデータを参照するようになった（確かめる手順の対象を見直す）

### File Structure Plan

#### Directory Structure
```
backend/
├── package.json                                              # estimate-request:find-cross-project（変更）
└── src/
    ├── services/estimate-request.service.ts                  # create の内訳書のプロジェクトの確認（変更）
    └── scripts/find-cross-project-estimate-requests.ts       # 不整合を確かめる運用の手順（新設）
```

#### Modified Files
- `.kiro/steering/structure.md` の `scripts/` の欄に、不整合を確かめる運用の手順を足す
- 上の欄に載せる名前は `find-cross-project-estimate-requests.ts`

### Requirements Traceability

| Requirement | Summary | Components | Interfaces | Flows |
|-------------|---------|------------|------------|-------|
| 51.1, 51.2 | 別のプロジェクトの内訳書を指す作成を不在と同じ 404 で拒む（51.1 は 2026-11-14 に作成へ絞った） | EstimateRequestService, requireBodyItemizedStatementProjectScope | `POST /api/projects/:projectId/estimate-requests` | - |
| 51.3 | 既存の不整合を確かめる | FindCrossProjectEstimateRequestsScript | `npm run estimate-request:find-cross-project` | - |

### Components and Interfaces

| Component | Layer | Intent | Req Coverage |
|-----------|-------|--------|--------------|
| EstimateRequestService（変更） | Service | 作成で内訳書のプロジェクトを確かめる | 51.1, 51.2 |
| FindCrossProjectEstimateRequestsScript | Script | 不整合な見積依頼の件数と ID を出す | 51.3 |

#### EstimateRequestService（変更）

| Field | Detail |
|-------|--------|
| Intent | 内訳書の `projectId` が見積依頼の `projectId` と違えば、内訳書の不在と同じエラーにする |
| Requirements | 51.1, 51.2 |

`create` の内訳書の読み出しの直後（項目の件数の検査より前）で、`itemizedStatement.projectId !== input.projectId` なら `ItemizedStatementNotFoundError(itemizedStatementId)` を投げる。応答は不在と同じ 404・同じ符号（`ITEMIZED_STATEMENT_NOT_FOUND`）で、別のプロジェクトの内訳書の名前・項目の件数を返さない（51.2）。項目の件数の検査より前に置くのは、項目の無い他のプロジェクトの内訳書で 422 を返して存在を示さないため。

#### FindCrossProjectEstimateRequestsScript

| Field | Detail |
|-------|--------|
| Intent | 別のプロジェクトの内訳書、または別のプロジェクトの内訳書の項目を参照する見積依頼を数え、ID を出す |
| Requirements | 51.3 |

`backend/src/scripts/find-cross-project-estimate-requests.ts`。`npm run estimate-request:find-cross-project`（`user:reactivate` と同じく、ソースがあれば tsx、無ければ `dist/src/scripts/find-cross-project-estimate-requests.js` を node で動かす）。

- 対象: 論理削除の有無を問わず、(a) 見積依頼の内訳書の `projectId` が見積依頼の `projectId` と違うもの、(b) 見積依頼の項目が指す内訳書の項目の内訳書の `projectId` が見積依頼の `projectId` と違うもの。どちらも完全削除の `Restrict` の失敗の原因になるため両方を出す
- 出力: 件数と、見積依頼 ID・見積依頼のプロジェクト ID・参照先のプロジェクト ID・(a)(b) の別の行。名前・宛先・金額は出さない
- 読むだけ（`SELECT` だけ）で、書き込みの経路を持たない
- 終了コード: 0 = 確かめた（件数が 0 でも 0）、1 = 実行の失敗

### Data Models
変えない。

### 決定

**D15 サービスの層でも確かめる**: 経路の検査（42.10）が既に拒むが、データの整合はサービスの層の不変条件として持つ（経路を経ない呼び出しや、将来の経路の追加でも崩れないため）。応答は経路の検査と同じ 404 にし、どちらの層で拒んでも見分けがつかない
**D16 確かめる手順の範囲**: 内訳書と内訳書の項目の両方を見る。項目だけが食い違う見積依頼も完全削除を止めるため。直す手順は作らない（直し方は不整合の中身を見て利用者が決める）

### Error Handling
- 作成の不整合は `ItemizedStatementNotFoundError` として既存のエラーハンドラーが 404 にする。トランザクションの中で投げるため、見積依頼は作られず監査も記録されない
- 確かめる手順の DB の失敗は終了コード 1 で返す

### Testing Strategy
- **単体（backend）**: `EstimateRequestService.create` に、別のプロジェクトの内訳書（項目あり・項目なし）を渡すと `ItemizedStatementNotFoundError` になり、見積依頼の作成と監査の記録が呼ばれないことを主張する。所在は `backend/src/__tests__/unit/services/estimate-request.service.test.ts`
- **結合（backend）**: 既存の「作成の要求が範囲内の他のプロジェクトの内訳書を指すと…」の試験に 51.1・51.2 の印を付ける。確かめる手順を実際の DB で、(a)(b) の不整合と整合した見積依頼を作って実行し、件数と ID が (a)(b) だけであり、実行の前後で行が変わらないことを主張する。新設のファイルは backend/src/__tests__/integration/find-cross-project-estimate-requests.integration.test.ts
- **E2E**: 51.1・51.2 は作成の画面が同じプロジェクトの内訳書しか候補に出さないため画面から起こせず、51.3 は画面を持たない。実装のタスクで除外の台帳へ代替の検証（上の単体・結合）つきで登録する
- **実装の記録（タスク121.3、2026-11-12）**: 除外の台帳（e2e/requirement-exclusions.json）へは 51.3 だけを登録した。代替の検証は結合（backend/src/__tests__/integration/find-cross-project-estimate-requests.integration.test.ts）で、確かめる手順はサーバーの起動入口から取り込まれないため、その被覆の印は本番に到達する被覆と数えられない。51.1・51.2 は登録しない。単体（backend/src/__tests__/unit/services/estimate-request.service.test.ts）と結合（backend/src/__tests__/integration/estimate-request-project-scope.api.integration.test.ts）の被覆の印で、本番に到達する被覆と既に数えられているためである（project-management のタスク84.2 の 46.10〜46.15 と同じ扱い）
- 挙動の変更は RED → GREEN で進める

### Security Considerations
- 拒む応答は存在しない内訳書と同じにし、別のプロジェクトの内訳書の存在をうかがわせない（51.2）
- 確かめる手順はサーバー上の実行に限り、名前・宛先・金額を出さない

### Migration Strategy
- 変更は無い。導入の後に一度、確かめる手順を本番で実行し、件数が 0 でなければ利用者が扱いを決める

## Requirement 9.3・9.7・51.4: 見積依頼の宛先と内訳書を作成の後に変えないことと、論理削除された内訳書の応答（2026-11-14 の改訂）

### Overview

**Purpose**: 要件 9.3 を実装（宛先と内訳書は読み取り専用）に合わせ、編集の要求で宛先と内訳書を変えないことを 9.7 で固定する。作成の要求で同じプロジェクトの論理削除された内訳書を指定したときの応答を、存在しない内訳書の応答（経路の検査の汎用の 404）にそろえる（51.4）。

**Users**: 見積依頼を編集・作成する利用者。

**Impact（既存前提の確認。2026-11-14 の調べもの〔読むだけ。HEAD `8e857aea`〕）**:

1. 編集の画面 `EstimateRequestEditPage` は名前だけを入力でき、宛先と内訳書は「宛先は変更できません」「内訳書は変更できません」と添えた読み取り専用の表示である。内訳書のない見積依頼は内訳書の欄を出さない
2. 編集の要求の検査 `updateEstimateRequestSchema` は名前・見積依頼方法・本文への内訳の記載・`expectedUpdatedAt` だけを持ち、含まれない項目（`tradingPartnerId`・`itemizedStatementId`）は読み捨てる
3. 作成の経路は `requireBodyItemizedStatementProjectScope` を通る。解決関数は内訳書の論理削除を区別せず、同じプロジェクトの論理削除された内訳書は検査を通る。`EstimateRequestService.create` が `ItemizedStatementNotFoundError` を投げ、経路の処理が独自の本文（符号 `ITEMIZED_STATEMENT_NOT_FOUND`、本文に内訳書の ID）の 404 を返す。存在しない内訳書は判定部品の汎用の 404（`NotFoundError`、符号 `NOT_FOUND`）である
4. 画面は見積依頼の作成の 404 を、符号を問わず「プロジェクトまたは内訳書が見つかりません。存在しないか、削除されています。」と表示する（`getEstimateRequestNotFoundMessage` の `projectOrItemizedStatement`）

### Goals
- 9.3 の条文と編集の画面・要求が一致する
- 作成の要求で内訳書が使えないときの応答が、存在しない場合と論理削除された場合で同じになる

### Non-Goals
- 編集で宛先・内訳書を変えられるようにすること
- 経路の閲覧範囲の判定（`requireBodyItemizedStatementProjectScope`）の変更と、範囲外の論理削除された内訳書の記録（42.4・42.10）の変更
- 画面の表示の変更

### Boundary Commitments

#### This Spec Owns
- 作成の経路の処理が `ItemizedStatementNotFoundError` を返す応答の形

#### Out of Boundary
- 判定部品の汎用の 404 の本文（user-authentication の ProjectScopeGuard が所管）
- 内訳書の機能の経路の `ITEMIZED_STATEMENT_NOT_FOUND`（itemized-statement-generation が所管。本章は見積依頼の作成の応答だけを変える）

#### Allowed Dependencies
- 既存の `NotFoundError`（`backend/src/errors/apiError.ts`）と共通のエラーハンドラー

#### Revalidation Triggers
- 判定部品の汎用の 404 の本文を変えた（51.4 は同じ本文であることを主張する）
- 編集の要求で宛先・内訳書を受け付けるようにした（9.7 と 51.1 を見直す）

### Requirements Traceability

| Requirement | Summary | Components | Interfaces | Flows |
|-------------|---------|------------|------------|-------|
| 9.3 | 編集の画面で名前を編集でき、宛先と内訳書は読み取り専用 | EstimateRequestEditPage | `PUT /api/estimate-requests/:id` | 編集・削除 |
| 9.7 | 編集の要求に宛先・内訳書が含まれていても変えない | EstimateRequestRoutes | `PUT /api/estimate-requests/:id` | 編集・削除 |
| 51.4 | 作成の要求で論理削除された内訳書を指すと、存在しない内訳書と同じ応答 | EstimateRequestRoutes | `POST /api/projects/:projectId/estimate-requests` | - |

### Components and Interfaces

| Component | Layer | Intent | Req Coverage |
|-----------|-------|--------|--------------|
| EstimateRequestEditPage（変更なし） | Frontend/Page | 名前の編集と、宛先・内訳書の読み取り専用の表示 | 9.3 |
| EstimateRequestRoutes（変更） | Backend/Route | 作成の `ItemizedStatementNotFoundError` を汎用の 404 にする。編集の要求の検査は変えない | 9.7, 51.4 |

#### EstimateRequestRoutes（変更）

| Field | Detail |
|-------|--------|
| Intent | 作成の要求で内訳書が使えないときの応答を、判定部品の汎用の 404 と同じにする |
| Requirements | 9.7, 51.4 |

- 作成の経路の処理は、`EstimateRequestService.create` が投げた `ItemizedStatementNotFoundError` を独自の本文で返さず、`next(new NotFoundError())` で共通のエラーハンドラーへ渡す。判定部品の不在の応答と同じく `NotFoundError` の既定の文言・符号・problem type になり、本文に内訳書の ID を含めない。D15 のサービスの層の食い違いの確認も同じ応答になる
- 編集の経路は変えない。`updateEstimateRequestSchema` が `tradingPartnerId`・`itemizedStatementId` を読み捨て、サービスはこれらを更新しない（9.7）

### 決定

**D17 応答をそろえる層**: 経路の処理で `ItemizedStatementNotFoundError` を汎用の 404 に変える。判定部品の解決関数で論理削除された内訳書を不在（null）にする案は、閲覧範囲外のプロジェクトの論理削除された内訳書を指す要求の記録（42.4・42.10）が消え、論理削除されていても実在する限り実際の案件で判定して記録する 42.12 の考え方と揃わないため採らない。経路の処理で変えれば、範囲外の判定と記録は判定部品のまま変わらず、範囲内の不在だけが同じ応答になる
**D18 編集の要求の宛先・内訳書を拒まない**: 含まれていても 400 にせず、今の検査のとおり読み捨てる。画面はこれらを送らず、拒む形に変えると検査の方針（含まれない項目を読み捨てる）が経路ごとに揃わなくなるため

### Error Handling
- 作成の内訳書の不在・論理削除・プロジェクトの食い違い（D15）は、いずれも汎用の 404（符号 `NOT_FOUND`）。トランザクションの中で投げるため、見積依頼は作られず監査も記録されない（従来どおり）

### Testing Strategy
- **単体（backend）**: 作成の経路の単体の試験で、サービスが `ItemizedStatementNotFoundError` を投げたとき、応答が 404・符号 `NOT_FOUND`・本文に内訳書の ID を含まないことを主張する（従来の `ITEMIZED_STATEMENT_NOT_FOUND` の主張を改める）。所在は `backend/src/__tests__/unit/routes/estimate-requests.routes.test.ts`
- **結合（backend）**: 実際の DB で、同じプロジェクトの論理削除された内訳書を指す作成が、存在しない内訳書を指す作成と `instance` を除いて同じ本文の 404 になり、見積依頼を作らず範囲外の記録もしないことを主張する（51.4）。編集の要求に別の取引先と別の内訳書を含めても、200 で名前だけが変わり、宛先と内訳書が変わらないことを主張する（9.7）。所在は次の段落のファイル
- **結合の所在**: `backend/src/__tests__/integration/estimate-request-project-scope.api.integration.test.ts`
- **E2E の所在**: `e2e/specs/estimate-requests/estimate-request-e2e.spec.ts`
- **E2E**: 上の E2E の所在の 9.3 の試験は編集の画面へ移ることだけを確かめていた。名前の入力が編集でき、宛先と内訳書が「宛先は変更できません」「内訳書は変更できません」と添えて表示され、入力の欄を持たないことを主張する形に改める。9.7・51.4 は画面から起こせない（画面は宛先・内訳書を送らず、作成の候補に論理削除された内訳書を出さない）ため、上の結合の被覆の印で数える
- 挙動の変更は RED → GREEN で進める

### Security Considerations
- 51.4 の応答は内訳書の ID を本文に含めない（従来の `ITEMIZED_STATEMENT_NOT_FOUND` の本文は ID を含んでいた）

### Migration Strategy
- 変更は無い

## Requirements 45.14〜45.16・46.12〜46.21・48.9〜48.11: 読取の確認の経路・原本の指紋の応答・区分「端数調整」（2026-11-21 の追補）

### Overview

**Purpose**: roadmap の「2026-11-17 の決定（ArchiBench#9）」の 2〜4 を受領見積書に入れる。確認済みの受領見積書に読取の確認の経路（画面・台帳の取り込み・ArchiBench）を残して画面に出し（46.12〜46.21）、受領見積書の応答に原本の指紋 `fileSha256` を、二重登録の 409 に既存の受領見積書の ID を足し（48.9〜48.11）、明細行の区分に「端数調整」を足す（45.1・45.6 の改訂、45.14〜45.16）。claude-connector の要件の前に、受領見積書が受ける値と保存の規則を決めておくための追補である。

**Users**: 見積担当者（どこで確かめた読み取りかを画面で見分ける。端数調整の行を登録する）。後続の利用者は claude-connector（確認済みでの登録、指紋の突き合わせ、409 の既存の ID）と unit-price-ledger（取り込みの経路、端数調整の除外）。

**Impact（既存前提。2026-11-21 の調べもの〔読むだけ。HEAD `1cb01c50`〕）**:

1. 読取の確認の遷移は共有の規則 `decideReadingConfirmation` が決め、受領見積書の保存（作成・更新）と台帳の修正（unit-price-ledger の画面）が同じ関数の戻り値をそのまま保存の列へ広げている。確認済みにした時刻は関数の中の今の時刻で、呼び出し元が日時を渡す口は無い。所在は次のファイル
   backend/src/services/received-quotation-rules.ts
   backend/src/services/received-quotation.service.ts
   backend/src/services/unit-price-ledger/ledger-edit.service.ts
2. 台帳の取り込みは共有の規則を通らず、確認済みのカードの `readingStatus`・`readingConfirmedById`・`readingConfirmedAt` を自分で組み立てて書いている。所在は次のファイル
   backend/src/services/unit-price-ledger/ledger-import.service.ts
3. 受領見積書の応答の形 `ReceivedQuotationInfo` は `fileSha256` を持たない（列は 48.1 で保存済み）。409 `DUPLICATE_ORIGINAL` の `existing` は名前・業者名・提出日だけで、判定の照会も ID を読んでいない
4. 区分の一覧は backend の `LINE_ITEM_CATEGORIES` と frontend の `LINE_ITEM_CATEGORIES` の 2 か所にあり、画面の区分の選択と小計は一覧を巡回して描く。値引きの検証（45.4）は区分が値引きの行だけを見る。合計は別途だけを除く。似た単価の検索は区分を直接工事・産廃に絞り、按分の基準（直接工事・産廃）と諸経費の分子（諸経費・交通費・法定福利費）は区分を名指しで数えるため、新しい区分はどちらにも入らない。区分の全部を鍵に持つ表は、画面の表示名と台帳の Excel の書き出しの表示名の 2 つである。所在は次のファイル
   backend/src/schemas/received-quotation.schema.ts
   frontend/src/api/received-quotations.ts
   frontend/src/components/estimate-requests/LineItemEditor.tsx
   backend/src/services/unit-price-ledger/ledger-export.service.ts
5. 一覧の読取の確認の札 `ReceivedQuotationLedgerIndicators` は状態だけを出し、確認者と日時は出していない。一覧の応答は確認者（`readingConfirmedBy`）と日時（`readingConfirmedAt`）を既に持つ
6. claude-connector は brief だけで、登録の入口はまだ無い。本追補はサービスの入力までを作り、入口は claude-connector が作る

### Goals
- 確認済みの受領見積書が、どこで確かめたかを 1 つの列で持ち、未確認へ戻ると消える
- 画面の経路からは経路を画面以外にできない
- claude-connector が、型の上で経路を取り違えずに確認済みで登録できるサービスの入力を持つ
- 受領見積書の応答が `fileSha256` と経路を返し、409 が既存の受領見積書の ID を返す
- 区分「端数調整」を登録・表示・小計できる

### Non-Goals
- claude-connector の登録の入口・権限・回数制限・送られる形の検証（claude-connector）
- 似た単価の検索の対象と按分の基準から端数調整を外すことの要件化、見積カードの取り込みで「端数調整」を読むこと（unit-price-ledger の追補）
- 台帳の画面（一覧・詳細）で経路を出すこと（unit-price-ledger の追補）
- 見積書への転記での端数調整の行の扱い（estimate-creation の拡張）。本追補は転記と NET 金額の自動入力の振る舞いを変えない
- 既存の確認済みの受領見積書の経路を推し量って埋めること（46.20）

### Boundary Commitments

#### This Spec Owns
- 受領見積書の列 `readingConfirmationRoute` と enum、未確認は経路を持たない CHECK、区分の enum の値 `ROUNDING`
- 共有の規則 `decideReadingConfirmation` の経路の書き込み（確認済みにする・未確認へ戻す・送り直し）と、監査ログの台帳の項目への経路の追加
- 受領見積書の作成の入力の「登録の入口」（画面か ArchiBench か）と、ArchiBench の確認の日時の検証
- 受領見積書の応答（作成・更新・詳細・見積依頼の配下の一覧・案件の配下の一覧）の `fileSha256`・`readingConfirmationRoute`、409 `DUPLICATE_ORIGINAL` の `existing.id`
- 受領見積書の登録・編集フォームと一覧での経路の表示、区分「端数調整」の選択と小計

#### Out of Boundary
- ArchiBench から送られる形（`received-quote`）の受け取りと、接続した利用者の解決（claude-connector・user-authentication の拡張）。本追補のサービスは、解決済みの利用者の ID と確認の日時を受け取るだけである
- 台帳の取り込みが何を確認済みとみるか（unit-price-ledger）。本追補は、取り込みが確認済みで書くときの経路の値だけを足す
- 端数調整の行を似た単価・按分でどう扱うかの規則（unit-price-ledger の追補）。今の実装は区分を名指しで数えるため、端数調整は検索の対象にも按分の基準にも諸経費の分子にも入らない。本追補はこの振る舞いを変えず、主張もしない
- 台帳の画面の表示（unit-price-ledger）。共有の部品へ足す入力は省略できる形にし、渡さない呼び出し元の表示を変えない

#### Allowed Dependencies
- `ReceivedQuotationService` → `ReceivedQuotationRules`（経路の決め方・監査の項目）、Prisma
- 追補が unit-price-ledger のファイルへ入れてよい変更は次の 3 つに限る。(1) 取り込みが確認済みで書くときに経路を台帳の取り込みにする（46.14）、(2) 監査の項目の元に経路の列を読み足す（共有の関数の型が求めるとき）、(3) Excel の書き出しの区分の表示名に端数調整を足す（区分の全部を鍵に持つ表のため、足さないと型が通らない）
- 画面 → `ledger-info-form`（経路の表示名と確認の要約の文字）
- 依存の向きは「Requirements 43-50」の章のとおり（型・スキーマ → サービス → 経路 → API クライアント → 部品 → ページ）

#### Revalidation Triggers
- enum `ReceivedQuotationReadingRoute` の値の名前、応答の欄の名前 `readingConfirmationRoute`・`fileSha256`、409 の `existing.id`（claude-connector の要件と ArchiBench の写し `received-quote` が読む。変えたら ArchiBench#9 に知らせる）
- 区分の値 `ROUNDING`（unit-price-ledger の追補の検索・按分・見積カードの読み書き、estimate-creation の拡張の転記が読む）
- 作成の入力の `origin` の形（claude-connector の登録の操作が組み立てる）
- 共有の規則 `decideReadingConfirmation` の戻り値の列（台帳の修正が保存の列へ広げている）

### File Structure Plan

#### Directory Structure
```
backend/
├── prisma/
│   ├── schema.prisma                                   # readingConfirmationRoute、enum ReceivedQuotationReadingRoute、区分の ROUNDING（変更）
│   └── migrations/20261121000000_received_quotation_reading_route_and_rounding/migration.sql  # enum・列・CHECK・区分の値
├── src/
│   ├── schemas/received-quotation.schema.ts            # LINE_ITEM_CATEGORIES に ROUNDING、経路の値の一覧（変更）
│   ├── services/received-quotation-rules.ts            # 経路の決め方、監査の項目に経路（変更）
│   ├── services/received-quotation.service.ts          # 作成の origin、確認の日時の検証、応答の欄、409 の既存の ID（変更）
│   ├── errors/receivedQuotationError.ts                # ReadingConfirmedAtInvalidError、DuplicateOriginalExisting.id（変更）
│   ├── routes/received-quotation.routes.ts             # 409 の本文に existing.id、origin は画面、OpenAPI の注記（変更）
│   ├── routes/project-quotations.routes.ts             # origin は画面、OpenAPI の注記（変更）
│   ├── services/unit-price-ledger/ledger-import.service.ts   # 確認済みの取り込みの経路（変更。46.14）
│   ├── services/unit-price-ledger/ledger-edit.service.ts     # 監査の項目の元に経路を読む（変更。型が求めるとき）
│   └── services/unit-price-ledger/ledger-export.service.ts   # 区分の表示名に端数調整（変更）
frontend/src/
├── api/received-quotations.ts                          # 区分 ROUNDING、応答の fileSha256・readingConfirmationRoute、409 の existing.id（変更）
├── components/estimate-requests/ledger-info-form.ts    # 経路の表示名、確認の要約の文字（変更）
├── components/estimate-requests/LedgerInfoSection.tsx  # 確認の要約に経路（変更）
├── components/estimate-requests/ReceivedQuotationLedgerIndicators.tsx  # 確認済みの札の横に確認者・日時・経路（変更）
├── components/estimate-requests/LineItemEditor.tsx     # 区分の表示名に端数調整（変更）
├── components/estimate-requests/ReceivedQuotationForm.tsx     # 経路を台帳の情報の欄へ渡す（変更）
├── components/estimate-requests/ReceivedQuotationList.tsx     # 確認者・日時・経路を札へ渡す（変更）
├── pages/ProjectReceivedQuotationListPage.tsx          # 確認者・日時・経路を札へ渡す（変更）
└── test-support/received-quotation-fixtures.ts         # 応答の新しい欄（変更）
e2e/specs/estimate-requests/received-quotation-ledger.spec.ts   # 経路・指紋・409 の ID・端数調整の流れ（変更）
```

#### Modified Files
- 見積依頼の配下の登録の経路（backend/src/routes/estimate-requests.routes.ts か、登録を持つ既存の経路のファイル）— 作成の入力に `origin: { kind: 'screen' }` を渡す。該当のファイルは実装のタスクが呼び出し元を型の誤りから特定する（`origin` は必須の欄のため、渡していない呼び出し元は型が通らない）
- 受領見積書の応答の形を組み立てる試験の部品・Storybook の記述 — 新しい必須の欄（`fileSha256`・`readingConfirmationRoute`）を足す

### Requirements Traceability

| Requirement | Summary | Components | Interfaces | Flows |
|-------------|---------|------------|------------|-------|
| 45.1, 45.6 | 区分に端数調整を足し、小計に出す（改訂） | ReceivedQuotationSchema, ReceivedQuotationValidation, LineItemEditor | 登録・更新の経路 | - |
| 45.14 | 端数調整の金額は正・負・0 を受ける | ReceivedQuotationValidation, LineItemEditor, ReceivedQuotationForm | 登録・更新の経路 | - |
| 45.15 | 端数調整を合計に含める | ReceivedQuotationService, LineItemEditor | - | - |
| 45.16 | 一括取り込み・一括転記の行を端数調整にしない | LineItemEditor, ReceivedQuotationForm | - | - |
| 46.12 | 確認済みは経路を持ち、未確認は持たない | ReceivedQuotationSchema, ReceivedQuotationRules | migration の CHECK | 読取の確認の経路の決め方 |
| 46.13, 46.17 | 画面の確認は経路を画面にし、画面の要求で経路の指定を受け付けない | ReceivedQuotationRoutes, ProjectQuotationsRoutes, ReceivedQuotationService, ReceivedQuotationRules | 登録・更新の経路 | 読取の確認の経路の決め方 |
| 46.14 | 台帳の取り込みの確認済みは経路を台帳の取り込みにする | LedgerImportRoute | - | - |
| 46.15, 46.16 | ArchiBench の確認済みの登録と、確認の日時の検証 | ReceivedQuotationService, ReceivedQuotationRules | `create` の `origin`、400 `READING_CONFIRMED_AT_INVALID` | 読取の確認の経路の決め方 |
| 46.18 | 未確認へ戻すと経路も消す | ReceivedQuotationRules | - | 読取の確認の経路の決め方 |
| 46.19, 46.20 | フォームと一覧に経路を確認者・日時とともに出し、追補の前の確認済みは「経路の記録なし」 | LedgerInfoSection, ReceivedQuotationLedgerIndicators, ReadingRouteLabels, ReceivedQuotationForm, ReceivedQuotationList, ProjectReceivedQuotationListPage | 応答の `readingConfirmationRoute` | - |
| 46.21 | 経路の変更を監査ログの前後に含める | ReceivedQuotationRules | - | - |
| 48.9 | 応答に `fileSha256` を含める | ReceivedQuotationService | 作成・更新・詳細・一覧の応答 | - |
| 48.10 | 409 に既存の受領見積書の ID を含める | ReceivedQuotationService, ReceivedQuotationRoutes | 409 `DUPLICATE_ORIGINAL` の `existing.id` | - |
| 48.11 | 返す値を閲覧できる受領見積書に限る | ReceivedQuotationRoutes, ProjectQuotationsRoutes, ReceivedQuotationService | 既存の権限と案件の範囲の判定 | - |

### Components and Interfaces

| Component | Domain/Layer | Intent | Req Coverage | Key Dependencies | Contracts |
|---|---|---|---|---|---|
| ReceivedQuotationSchema | Data | 経路の列と enum、CHECK、区分の値 | 45.1, 46.12 | Prisma (P0) | State |
| ReceivedQuotationValidation | Backend / Schema | 区分の一覧に端数調整。端数調整に符号の検証を掛けない | 45.1, 45.14 | zod (P0) | Service |
| ReceivedQuotationRules | Backend / Service | 経路の決め方と監査の項目 | 46.12, 46.13, 46.15, 46.17, 46.18, 46.21 | - | Service |
| ReceivedQuotationService | Backend / Service | 作成の入口の区別、確認の日時の検証、応答の欄、409 の既存の ID | 45.15, 46.13, 46.15, 46.16, 46.17, 48.9, 48.10, 48.11 | ReceivedQuotationRules (P0), Prisma (P0) | Service |
| ReceivedQuotationRoutes | Backend / Route | 画面の入口として呼び、409 の本文に ID を入れる | 46.13, 46.17, 48.10, 48.11 | ReceivedQuotationService (P0) | API |
| ProjectQuotationsRoutes | Backend / Route | 画面の入口として呼ぶ | 46.13, 46.17, 48.11 | ReceivedQuotationService (P0) | API |
| LedgerImportRoute | Backend / Service（unit-price-ledger のファイル） | 確認済みの取り込みに経路を書く | 46.14 | Prisma (P0) | State |
| ReadingRouteLabels | Frontend / Util | 経路の表示名と、確認者・日時・経路の要約の文字 | 46.19, 46.20 | - | Service |
| LedgerInfoSection | Frontend / Component | 台帳の情報の欄の確認の要約に経路を出す | 46.19, 46.20 | ReadingRouteLabels (P0) | State |
| ReceivedQuotationLedgerIndicators | Frontend / Component | 一覧の確認済みの札の横に確認者・日時・経路を出す | 46.19, 46.20 | ReadingRouteLabels (P0) | State |
| ReceivedQuotationForm | Frontend / Component | 経路を台帳の情報の欄へ渡す。一括取り込み・一括転記の行の区分 | 45.14, 45.16, 46.19 | LedgerInfoSection (P0) | State |
| ReceivedQuotationList | Frontend / Component | 見積依頼の詳細の一覧で確認の要約を札へ渡す | 46.19, 46.20 | ReceivedQuotationLedgerIndicators (P0) | State |
| ProjectReceivedQuotationListPage | Frontend / Page | 案件の一覧で確認の要約を札へ渡す | 46.19, 46.20 | ReceivedQuotationLedgerIndicators (P0) | State |
| LineItemEditor | Frontend / Component | 区分の選択と小計に端数調整。金額の直接入力は従来どおり | 45.1, 45.6, 45.14, 45.15, 45.16 | - | State |

- `ReceivedQuotationRules` は backend/src/services/received-quotation-rules.ts、`LedgerImportRoute` は backend/src/services/unit-price-ledger/ledger-import.service.ts の確認済みの書き込み、`ReadingRouteLabels` は frontend/src/components/estimate-requests/ledger-info-form.ts に足す関数と表を指す（新しいファイルは作らない）

#### ReceivedQuotationRules と ReceivedQuotationService

| Field | Detail |
|---|---|
| Intent | 経路を、読取の確認の状態・確認者・日時と同じ 1 か所で決める |
| Requirements | 46.12, 46.13, 46.15, 46.16, 46.17, 46.18, 46.21, 48.9, 48.10 |

##### Service Interface
```typescript
type ReadingConfirmationRoute = 'SCREEN' | 'LEDGER_IMPORT' | 'ARCHIBENCH';

/** 読取の確認で書き込む列（変えない列は持たない） */
interface ReadingConfirmationWrite {
  readingStatus?: ReadingStatus;
  readingConfirmedById?: string | null;
  readingConfirmedAt?: Date | null;
  readingConfirmationRoute?: ReadingConfirmationRoute | null;
}

interface ReadingConfirmationOptions {
  reconfirm: 'writeStatus' | 'omit';
  /** 新しく確認済みにするときの経路と日時。省くと経路は画面、日時は今 */
  newConfirmation?: { readonly route: ReadingConfirmationRoute; readonly confirmedAt: Date };
}

/** 受領見積書の作成の入口（46.13・46.15・46.17）。経路の検証スキーマには置かず、呼び出し元のコードが決める */
type QuotationOrigin =
  | { readonly kind: 'screen' }
  | { readonly kind: 'archibench'; readonly readingConfirmedAt: Date | null };

interface CreateReceivedQuotationInput /* 既存の欄に足す */ {
  readonly origin: QuotationOrigin;
}

interface ReceivedQuotationInfo /* 既存の欄に足す */ {
  fileSha256: string | null;                               // 48.9。ファイルの無いものは null
  readingConfirmationRoute: ReadingConfirmationRoute | null; // 46.12。未確認と追補の前の確認済みは null
}

interface DuplicateOriginalExisting {
  id: string;            // 48.10
  name: string;
  vendorName: string;
  submittedAt: string;
}

/** 400 `READING_CONFIRMED_AT_INVALID`（46.16） */
class ReadingConfirmedAtInvalidError extends ApiError {}
```
- 事前条件: `origin.kind === 'archibench'` を渡す呼び出し元は、利用者（`actorId`）を OAuth のトークンから解決済みである（claude-connector）。画面の経路は常に `{ kind: 'screen' }` を渡す
- 事後条件: 保存された行は「確認済みでなければ経路は null」を満たす（規則と DB の CHECK の両方で守る）。`ReadingConfirmedAtInvalidError` ではデータもストレージも変えない
- 不変条件: `update` は入口の区別を持たない。更新で新しく確認済みにすれば経路は画面になる（更新の入口は画面だけである）

### System Flows

**読取の確認の経路の決め方（保存のたび）**

```mermaid
flowchart TD
    A[保存（作成・更新・台帳の修正）] --> B{保存前が確認済みで内容が変わる}
    B -->|はい| C[未確認・確認者と日時と経路を消す]
    B -->|いいえ| D{確認済みが送られた}
    D -->|保存前も確認済み| E[確認者・日時・経路を保つ]
    D -->|保存前は未確認| F{入口}
    F -->|画面・台帳の修正| G[確認済み・操作した利用者・今・経路は画面]
    F -->|ArchiBench| H{確認の日時があり、受け付けた時刻以前}
    H -->|はい| I[確認済み・接続した利用者・送られた日時・経路は ArchiBench]
    H -->|いいえ| J[400 READING_CONFIRMED_AT_INVALID・登録しない]
    D -->|未確認が送られた| C
    D -->|送られない| K[変えない]
```

### Data Models

#### Physical Data Model（`schema.prisma` の変更。新設の migration `20261121000000_received_quotation_reading_route_and_rounding`）

**ReceivedQuotation**

| 列 | 型 | 既定 | 備考 |
|---|---|---|---|
| readingConfirmationRoute | `ReceivedQuotationReadingRoute`? | null | `SCREEN`・`LEDGER_IMPORT`・`ARCHIBENCH`。表示は画面・台帳の取り込み・ArchiBench。列は `reading_confirmation_route`（46.12） |

- CHECK（migration の SQL）: `reading_status = 'CONFIRMED' OR reading_confirmation_route IS NULL`（未確認は経路を持たない。46.12）。確認済みで経路が null の行は許す（追補の前の確認済み。46.20）
- 埋め戻しは行わない。追補の前の確認済みの行は null のままにする（46.20）

**ReceivedQuotationLineItem**

| 列 | 型 | 既定 | 備考 |
|---|---|---|---|
| category | `ReceivedQuotationLineCategory` | `DIRECT` | 値 `ROUNDING` を足す。表示は端数調整（45.1）。既存の 7 つの値と既定は変えない |

- 区分の値は `ALTER TYPE ... ADD VALUE` で足す。足した値を同じ migration の中で使わない（PostgreSQL は、同じトランザクションの中で足した enum の値を使えない）

### 決定

**D13 経路は確認の 4 つ目の列として、共有の規則が決める**: 経路は `decideReadingConfirmation` の戻り値に入れ、状態・確認者・日時と同じ分岐で決める。未確認へ戻す分岐（内容の変化と、未確認の送信）は経路を null にする（46.18）。新しく確認済みにする分岐は `options.newConfirmation` の経路と日時を書き、省かれたら経路は画面・日時は今とする（46.13）。確認済みの送り直しは経路に触れない（追補の前の確認済みの null もそのまま保つ。46.20）。呼び出し元は戻り値を保存の列へ広げているため、受領見積書の更新も台帳の修正も、呼び出しを変えずに経路の記録と消去が入る。経路を呼び出し元ごとに書くと、未確認へ戻す 3 か所のどれかで消し忘れて CHECK に当たるため採らない

**D14 台帳の修正の画面で確認済みにしたときの経路は画面とする**: 要件の経路は画面・台帳の取り込み・ArchiBench の 3 つで、台帳の修正（unit-price-ledger の画面で人が確かめて確認済みにする）は「台帳の取り込み」（取り込みの処理がカードの記録から確認済みで登録する。46.14）に当たらない。人が画面で確かめたものとして画面にする。共有の規則の既定がそのまま当たるため、台帳の修正の側に経路の指定は置かない

**D15 作成の入口を必須の欄にする**: `CreateReceivedQuotationInput.origin` を必須にし、画面の 2 つの登録の経路（見積依頼の配下・案件の配下）は `{ kind: 'screen' }` を、claude-connector の登録は `{ kind: 'archibench', readingConfirmedAt }` を渡す。必須にするのは、後から足す入口が確認済みを黙って画面として記録しないようにするためである（渡し忘れは型が通らない）。`origin` は経路の検証スキーマ（zod）に欄を置かない。画面の要求の本文に経路や `origin` に当たる欄が入っていても、既存の検証が知らない欄を落とすため、サービスへ届かない（46.17）。試験は、画面の経路へ経路の欄を添えて確認済みを送り、保存された経路が画面であることを主張する

**D16 ArchiBench の確認の日時**: `origin.kind === 'archibench'` で確認済みが送られたとき、サービスは保存の前に `readingConfirmedAt` を確かめる。null（欠け）か、サービスが作成を受け付けた時刻（作成の処理の最初に 1 回だけ取る今の時刻）より後なら `ReadingConfirmedAtInvalidError`（400、`code: 'READING_CONFIRMED_AT_INVALID'`、文言「確認の日時が正しくありません（欠けているか、受け付けた時刻より後です）」）を投げ、二重登録の判定・レコードの作成・ファイルの送信のどれも行わない（46.16）。通れば `newConfirmation: { route: 'ARCHIBENCH', confirmedAt: origin.readingConfirmedAt }` を規則へ渡す（46.15。確認者は `actorId`）。`archibench` で確認済みが送られないときは未確認で保存し、`readingConfirmedAt` は読まない（46.12）。時計のずれの猶予は置かない（要件が「受け付けた時刻より後」を拒むと定めている。猶予が要るかは claude-connector の要件で、送る側の時刻の決め方と合わせて決める）
- 実装の記録（タスク123.2、2026-11-21）: 日時として読めない値（Invalid Date）も欠けとして拒む（比較が常に偽になって通り、書き込みで 500 になるのを防ぐ）。確認の日時の検証はファイルの形式・大きさの検証より前に置くため、ArchiBench の入口で両方が誤っている要求は 400 `READING_CONFIRMED_AT_INVALID` が先に返る。画面の 2 つの登録の経路が共用する入力の組み立ては画面の入口を固定で入れるため、claude-connector の入口はこれを使わず自分で `origin` を組み立てる

**D17 台帳の取り込みの経路**: 取り込みは共有の規則を通らずに確認の列を組み立てているため、確認済みの組み立てに `readingConfirmationRoute: 'LEDGER_IMPORT'`、未確認の組み立てに null を足す（46.14）。取り込みを共有の規則へ寄せる作り替えは行わない（取り込みの確認の日時はカードの記録か取り込みの時刻で、規則の「今」と決め方が違う。変えるのは unit-price-ledger の判断）

**D18 応答の欄**: `ReceivedQuotationInfo` に `fileSha256` と `readingConfirmationRoute` を足し、応答の形を組み立てる 1 つの関数（`toReceivedQuotationInfo` に当たる既存の変換）で入れる。作成・更新・詳細・見積依頼の配下の一覧・案件の配下の一覧（既定と `include=all` の両方）が同じ変換を通るため、どの応答にも入る（48.9）。`fileSha256` は保存済みの列の値（sha256 の 16 進の小文字 64 文字）をそのまま返し、ファイルの無いものは null とする。案件の配下の一覧が別の形（`ProjectQuotationSummary`）で組み立てている場合は、その形にも 2 つの欄を足す。返す範囲は既存の権限（`estimate_request:read`）と案件の範囲の判定のままで、範囲外は 404 になり本文に値を持たない（48.11）。新しい判定は足さない

**D19 409 の既存の ID**: 二重登録の判定の照会に `id` を読み足し、`DuplicateOriginalExisting` と 409 の本文の `existing` に `id` を入れる（48.10）。既存として示す受領見積書の選び方（同じ組のうち最も早く作られたもの）と、照会を同じ案件に限ること（48.7）は変えない。画面は ID を表示しない（従来どおり名前・業者名・提出日を出す）。frontend の `parseDuplicateExisting` は `id` を読み、文字でなければ形の壊れとして null にする

**D20 区分「端数調整」**: enum の値は `ROUNDING` とし、backend と frontend の `LINE_ITEM_CATEGORIES` の末尾（別途の後）に足す。画面の区分の選択と小計は一覧を巡回するため、表示名の表に「端数調整」を足せば選択肢と 8 つ目の小計が出る（45.1・45.6）。値引きの検証（45.4）は区分が値引きの行だけを見るため、端数調整の金額は正・負・0 のどれも通る（45.14。検証は足さず、通ることを試験で主張する）。合計は別途だけを除くため、端数調整は合計に入る（45.15。NET 金額の自動入力も同じ合計を使う）。一括取り込みと一括転記の行は既定の直接工事のまま（45.16。振る舞いは変えず、端数調整にならないことを試験で主張する）。台帳の Excel の書き出しの表示名にも「端数調整」を足す（型が求める）。見積カードの取り込みの対応表（文字 → 区分）には足さない（unit-price-ledger の追補が持つ）

**D21 画面の表示**: 経路の表示名は `READING_CONFIRMATION_ROUTE_LABELS`（画面・台帳の取り込み・ArchiBench）とし、確認の要約の文字は 1 つの関数 `formatReadingConfirmationSummary({ confirmedByName, confirmedAt, route })` が作る。フォームの台帳の情報の欄と一覧の札の両方がこの関数を使う（46.19）。
- 経路があるとき: 「確認者: {名前}　確認日時: {日時}　経路: {表示名}」
- 経路が null のとき（追補の前の確認済み）: 「確認者: {名前}　確認日時: {日時}　経路の記録なし」（46.20）
- 経路を渡さない呼び出し元（`route` が undefined。台帳の画面）: 従来どおり「確認者: {名前}　確認日時: {日時}」。台帳の画面の表示を本追補で変えないためである
- `LedgerInfoSection` は入力 `readingConfirmationRoute?: ReadingConfirmationRoute | null` を足す。保存前に確認済みへ変えたときの「保存すると確認者と日時を記録します」は変えない
- `ReceivedQuotationLedgerIndicators` は省略できる入力 `readingConfirmation?: { confirmedByName: string | null; confirmedAt: Date | null; route: ReadingConfirmationRoute | null }` を足し、読取の確認が確認済みで入力があるとき、「読取: 確認済み」の札の横に要約の文字を出す（札の文字は変えない）。未確認のとき・入力が無いときは出さない
- 名前を引けないとき（確認者の利用者が消えた）は従来どおり「—」とする
- 実装の記録（タスク124.1、2026-11-21）: 「経路の記録なし」の文字は定数 `READING_ROUTE_NOT_RECORDED_TEXT` に置く。確認済みなのに確認の日時が無い行は、一覧の札の要約では日時を「—」で出す（名前を引けないときと同じ扱い）。フォームの台帳の情報の欄は、従来どおり保存済みの確認の日時が無ければ「保存すると確認者と日時を記録します」を出すため、この場合だけ一覧とフォームの表示が違う（確認済みで日時の無い行は、保存の規則では生じない）。要約の文字は `data-testid="received-quotation-reading-confirmation"` の要素に出す

**D22 監査ログ**: `ledgerAuditFields` の項目に `readingConfirmationRoute` を足す（46.21）。作成の after、更新の before と after、論理削除の before に入る（D10 の置き方のまま）。台帳の修正の監査も同じ関数を使うため、同じ項目が入る

**採らなかった案**: 経路を確認者と日時から推し量る（列を足さない）——画面と ArchiBench を見分けられないため採らない。経路を画面の要求の欄として受けて検証で拒む——拒む検証を足すより、欄を持たないほうが取り違えの余地が無いため採らない。ArchiBench の登録用にサービスの別のメソッドを作る——保存の規則（業者名・金額・二重登録・監査）を二重に通す道ができるため採らない。追補の前の確認済みを画面で埋める——台帳の取り込みで確かめたものが混ざっていて見分けられないため採らない（要件 46.20）。端数調整を値引きに含める——正の調整を持てないため採らない（要件 45 の改訂の記録）

### Error Handling

| 失敗 | 応答 | 画面 | 根拠 |
|---|---|---|---|
| ArchiBench の確認済みの登録で確認の日時が欠ける・受け付けた時刻より後 | 400 `READING_CONFIRMED_AT_INVALID`（登録しない） | 画面からは起きない（入口は claude-connector） | 46.16 |
| 同じ案件に同じ指紋・同じ区別 | 409 `DUPLICATE_ORIGINAL`、`existing` に `id`・名前・業者名・提出日 | 従来どおり名前・業者名・提出日 | 48.3, 48.10 |
| 画面の要求に経路の欄がある | 欄を落として保存（経路は画面） | - | 46.17 |
| 未確認なのに経路を持つ書き込み（実装の誤り） | DB の CHECK で失敗（500） | - | 46.12 |

### Testing Strategy

- **単体（backend）**: 規則の単体で、経路の 5 通り（新しく確認済み＝既定は画面、`newConfirmation` の経路と日時、送り直しは経路に触れない、内容の変化で null、未確認の送信で null）と、監査の項目に経路が入ることを主張する。サービスの単体で、画面の入口の確認済みが画面になること、`archibench` の入口の確認済みが確認者＝`actorId`・日時＝送られた値・経路＝ArchiBench になること、日時の欠けと未来が `ReadingConfirmedAtInvalidError` になり何も書かないこと、`archibench` で未確認なら経路が null であること、応答の `fileSha256`（ファイルあり・無し）と `readingConfirmationRoute`、`DuplicateOriginalError` の `existing.id` を主張する。検証の単体で、区分 `ROUNDING` が通り、端数調整の行の金額が正・負・0 のどれも通ることを主張する。経路の単体で、409 の本文の `existing.id` と、画面の要求に経路の欄を添えても画面になることを主張する。台帳の取り込みの単体で、確認済みのカードの経路が台帳の取り込み、未確認のカードの経路が null であることを主張する。所在は次のファイル
  backend/src/__tests__/unit/services/received-quotation.service.test.ts
  backend/src/__tests__/unit/routes/received-quotation.routes.test.ts
- **統合（backend）**: 実際の DB で、migration の CHECK（未確認に経路を書くと失敗する、確認済みで経路 null は通る）、区分 `ROUNDING` の保存と合計、`archibench` の入口の確認済みの登録と日時の誤り（サービスを直接呼ぶ。入口の経路はまだ無い）、台帳の取り込みの経路、作成・更新・詳細・2 つの一覧の応答の `fileSha256` と経路、409 の `existing.id` が同じ案件の受領見積書であること、範囲外の利用者の要求が 404 で本文に指紋も ID も持たないこと（48.11）を主張する。所在は次のファイル
  backend/src/__tests__/integration/received-quotation-status.api.integration.test.ts
  - 実装の記録（タスク123.4、2026-11-21）: HTTP の経路の応答の `fileSha256`・409 の既存の ID・範囲外の 404（48.11）の主張は、範囲外の利用者と別の案件の備えを持つ次のファイルに置いた
  backend/src/__tests__/integration/estimate-request-project-scope.api.integration.test.ts
- **単体（frontend）**: `formatReadingConfirmationSummary` の 3 通り（経路あり・null・渡さない）、`LedgerInfoSection` と `ReceivedQuotationLedgerIndicators` の表示（確認済みで経路あり・「経路の記録なし」・未確認では出さない・入力を渡さないと従来の表示）、`LineItemEditor` の区分の選択肢と 8 つの小計・合計に端数調整が入ること・端数調整の行の正と負の金額、一括取り込みと一括転記の行が直接工事であること、`parseDuplicateExisting` の `id` を主張する。既存の LedgerInfoSection.test.tsx・LineItemEditor.test.tsx・ReceivedQuotationForm.test.tsx に足す
- **E2E**（e2e/specs/estimate-requests/received-quotation-ledger.spec.ts に足す）:
  1. 受領見積書を画面で確認済みにして保存し、フォームの台帳の情報の欄と一覧に「経路: 画面」が確認者・日時とともに出ること。明細行を変えて保存すると未確認に戻り、経路の表示が消えること（46.12・46.13・46.18・46.19）
  2. 保存の要求に経路の欄を足して送っても（`page.route` で本文へ足す）、保存後の表示が「経路: 画面」であること（46.17）
  3. DB で確認済み・経路 null にした受領見積書（e2e/fixtures/database.ts の Prisma で用意する）が、フォームと一覧で「経路の記録なし」と出ること（46.20）
  4. 監査ログの画面で、確認済みにした更新の記録の前後に経路が入っていること（46.21）
  5. ファイルを添えた登録の応答と、その後の一覧の応答の `fileSha256` が、試験が求めたファイルの sha256 と同じであること。ファイルの無い登録では null であること（48.9）
  6. 同じファイルの二度目の登録の 409 の本文の `existing.id` が、一度目の受領見積書の ID であること（48.10）
  7. 区分で端数調整を選び、正の金額の行と負の金額の行を保存でき、端数調整の小計と合計（別途を除く）に入ること。項目選択からの一括転記の行の区分が直接工事であること（45.1・45.6・45.14〜45.16）
- **E2E で確かめないもの**: 46.14（台帳の取り込みの経路。取り込んだ受領見積書は案件を持たず、本機能の画面に出ない）、46.15・46.16（ArchiBench の入口は claude-connector がまだ持たない）、48.11（範囲外の応答に値が無いこと。統合で確かめる）。統合の被覆の印が本番のコードに到達する被覆として数えられるものは除外の台帳へ登録せず、数えられないものだけを代替の検証つきで登録する（タスク120.3 の先例）。46.15・46.16 の画面からの結線は、claude-connector の要件が自分の E2E で持つ
  - 実装の記録（タスク125.2、2026-11-21）: 46.14・46.15・46.16・48.11 は 4 件とも除外の台帳（e2e/requirement-exclusions.json）へ登録していない。`check:req-coverage` が、4 件とも統合の被覆の印を本番のコードに到達する被覆として数えたためである（到達しない被覆源だけの受入基準は 0 件。除外の総数は 135 件のまま動かない）。印の所在は、46.14 が backend/src/__tests__/integration/unit-price-ledger-import.integration.test.ts の「確認済みのカードの受領見積書は経路が台帳の取り込み、未確認のカードの受領見積書は経路を持たない」、46.15 と 46.16 が backend/src/__tests__/integration/received-quotation-status.api.integration.test.ts の「ArchiBench の入口の確認済みの登録は、確認者を操作した利用者、日時を送られた値、経路を ArchiBench として保存する」と「ArchiBench の入口の確認済みの登録で、確認の日時が欠けるか受け付けた時刻より後なら、確認の日時の誤りで拒み、DB にもストレージにも何も残さない」、48.11 が backend/src/__tests__/integration/estimate-request-project-scope.api.integration.test.ts の「範囲外の利用者の取得・一覧・登録・更新は 404 になり、本文に指紋も受領見積書の ID も持たない」である。46.15・46.16 の統合はサービスを直接呼ぶ（HTTP の入口は claude-connector がまだ持たない）ため、被覆として数えられるのはサービスの規則までである。関門は、受領見積書のエラーの定義（backend/src/errors/receivedQuotationError.ts）の冒頭で、機能名を欠く `Requirements:` の見出しの下へ足されていた 46.16 の名乗りが眠る名乗りの上限（5023 件）を 1 件超えて `check:req-coverage` を赤にしていたため、その 1 行を `Requirements (estimate-request):` の見出しの下へ移して通した（上限は動かしていない）。鮮度の錨 2 件（肯定側から指す参照 2457 → 2474、自機能で解決できる見出し 612 → 622）を site-survey の design.md へ帰属つきで貼り直した。逐語の裁定の台帳（26 件）と steering（structure.md・tech.md・product.md）は、変える記述が無かった
- 関門: 受入基準の逐語（「経路の記録なし」）は実装に入れて `check:criterion-literals` を通す。被覆の印と除外を足したら `check:req-coverage`・`check:req-exclusions`・`check:design-measurement-freshness` を名指しで流す
- 挙動の変更（経路の記録、応答の欄、409 の ID、区分）は RED → GREEN で進める。前提が足りないときに試験を飛ばす作りにしない（足りなければ失敗させる）

### Security Considerations
- 経路は呼び出し元のコードだけが決め、要求の本文から受けない。画面の利用者が「ArchiBench で確かめた」と偽る道を持たせないためである（46.17）
- ArchiBench の確認者は、接続した利用者（トークンから解決した利用者）で、送られた本文の利用者を信じない（入口は claude-connector。本追補のサービスは `actorId` だけを確認者に使う）
- `fileSha256` と 409 の `existing.id` は、同じ案件を閲覧できる利用者にだけ返る。判定を同じ案件に限る 48.7 と、案件の範囲の判定の順（範囲外は 404 が先）を変えない（48.11）
- 監査ログの方針（金額・明細行の中身を入れない）は変えない。経路は社外秘の値ではない

### Migration Strategy
1. migration を流す（enum の新設、列の追加、CHECK、区分の値の追加）。既存の行は経路 null・区分は変わらない。本番は `MIGRATE_ON_DEPLOY=true` の配備で流れる
2. 埋め戻しのスクリプトは無い
3. 戻すとき: 列と CHECK は落とせる。enum の値 `ROUNDING` は PostgreSQL では落とせないため、使う行が無ければ残したままにする
4. 形（応答の欄・409 の `existing.id`・経路の値・区分の値）が develop に入ったら、ArchiBench#9 に知らせて写し（`received-quote`）の見直しを頼む（roadmap の Constraints）

**既存の不具合の是正（2026-11-21、タスク126.1）**: 受領見積書のファイルを同じファイル名で差し替えると、新旧の格納先が同じキーになり（「Requirements 43-50」の章の D3 の格納先は受領見積書の ID とファイル名だけで決まる）、更新が新しいファイルを上書きした後に「差し替え前のファイル」として同じキーを取り除くため、保存したファイルの実体が消えていた。DB の格納先・指紋・ファイル名は残っていた。是正: (1) 差し替えの格納先が今の格納先と同じになるときだけ、受領見積書の ID とファイル名の間に一意の区画（UUID）を挟んだ格納先へ送る（D3 の格納先の形はそれ以外では変えない。格納先の文字を解析する処理は無い）。(2) 差し替え前のファイルの取り除きを、トランザクションの確定の後へ移す（確定に失敗したときに差し替え前のファイルを失わない。取り除きの失敗は従来どおり記録して続ける）。新しい格納先と同じものは取り除かない

**既存の不具合の是正（2026-11-27、タスク127.1、Requirement 14.8）**: 受領見積書の作成とファイルの差し替えは、ファイルの送信をトランザクションの中で行うため、送信の後に確定が失敗すると、どの受領見積書にも結びつかないファイルが残っていた。是正: その処理で送ったファイルの格納先を覚えておき、トランザクションが確定しなかったときに取り除く（補償の処理）。差し替え前のファイルの取り除きは、タスク126.1 のとおり確定の後に行うので、確定しなければ差し替え前のファイルは残る。取り除きの失敗は記録して続け、元のエラーを返す。トランザクションの外へ送信を移す案（先に送ってから確定する形と同じく、確定の失敗で孤児が残る）と、定期の処理で孤児を探す案（ストレージの一覧と DB の突き合わせが重い）は採らなかった

**既存の不具合の是正（2026-12-01、タスク128.1、Requirement 14.8）**: 2026-11-27 の是正は、ストレージへの送信の戻り値を待ってから送った格納先を覚えていた。ストレージが書き込みの後に失敗を返すと（ローカルのストレージのメタデータの書き込みの失敗や、R2 の応答の喪失）、格納先を覚えないまま巻き戻り、書いたファイルが残っていた。是正: 格納先を決めた時点で、送信の前に覚える。書き込みの前に失敗したときの取り除きは、在らない格納先の取り除きとなり、ローカルのストレージ・R2 のどちらも誤りにしない

**既存の不具合の是正（2026-12-01、タスク128.2、Requirement 14.9）**: 受領見積書の詳細（`findById`）は受領見積書そのものの論理削除だけを見ており、論理削除された見積依頼の配下の受領見積書を返していた（一覧・二重登録の判定・claude-connector の読み取りは見積依頼の論理削除を見る）。是正: 詳細の読み出しで見積依頼の `deletedAt` だけを同じ問い合わせで取り、論理削除されていれば不在（null）とする。経路は不在を従来どおり 404（符号 `RECEIVED_QUOTATION_NOT_FOUND`）にするので、論理削除された受領見積書と同じ応答になる。見積依頼の無い受領見積書は見積依頼を持たないので返す。更新・論理削除・プレビューの経路は変えていない（利用者の判断の範囲の外。タスク128 の記録）。閲覧範囲の検査（Requirement 42）は論理削除された見積依頼からも案件を引くので、範囲外の利用者の応答と記録は変わらない

**削除した見積依頼の配下の経路の是正（2026-12-28、Requirement 14.10・14.11）**: 14.9 の是正は詳細の取得だけで、更新・論理削除・プレビュー・見積依頼ごとの一覧は見積依頼の論理削除を見ていなかった。

- 更新・論理削除・プレビュー: 受領見積書の読み出しで見積依頼の削除日時を同じ問い合わせで取り、論理削除されていれば `ReceivedQuotationNotFoundError` とする（論理削除された受領見積書と同じ応答になる）。更新と論理削除はトランザクションの中で、楽観的排他制御の比較より前に判定する（削除済みに 409 を返さない）。見積依頼の無い受領見積書は従来どおり扱う
- 一覧: `findByEstimateRequestId` は、見積依頼が無いか論理削除されていれば `EstimateRequestNotFoundError` とし、経路は汎用の `NotFoundError` に変える。存在しない見積依頼は範囲の判定部品が汎用の 404 で返すため、応答をそれにそろえる
- 範囲の判定部品は変えない。範囲外の案件への要求は、削除済みでも先に 404 と記録になる（Requirement 42）
- 採らなかった案: 範囲の判定部品で削除済みを不在にする——判定部品は受領見積書の外の経路（見積依頼の詳細など）も使い、範囲外の記録（42.12）も落ちる

