# 技術スタック

ArchiTrackは、建設プロジェクトの管理・積算業務を効率化するためのWebアプリケーションです。プロジェクト管理、現場調査、数量拾い出し、内訳書作成、見積依頼・見積書作成までの一連の業務フローをサポートします。Claude Codeを活用したKiro-style Spec Driven Developmentで開発されています。

_最終更新: 2026-11-07（Steering Sync: 是正計画の直接実装 D2〜D14。(1)「Dependabot 自動依存関係管理」を実体へ揃えた: 監視対象に backend・frontend の Dockerfile を加えて 7 件、全ての対象に cooldown、自動マージを開発依存のマイナー・パッチとパッチ更新に限り PR の作成者で判定、Actions をフル SHA で固定。(2)「CI/CD」に毎日の定期の監査 `.github/workflows/security-scheduled.yml`（npm audit・gitleaks・CodeQL・trivy）と、デプロイの前の環境変数の検査がダミー値で形だけを確かめることを足した）_

_最終更新: 2026-11-07（Steering Sync: `/kiro-steering`。(1) Railway の本番・staging の `TRUST_PROXY_HOPS` を実測の 3 として「送信元の識別」に足した（2026-11-07 に staging で実測。エッジが X-Forwarded-For に 2 段、frontend の nginx が 1 段を足す）。(2) CD の「デプロイ実行」が `railway up --detach` の後に新しいデプロイの `SUCCESS` を待つ形（`scripts/railway-deploy-wait.sh`）へ変わったことと、ヘルスチェックの実際の間隔（10 回・10 秒）を反映した。(3) 運用スクリプトのテストに 2FA の後始末を足した）_

_最終更新: 2026-10-14（Steering Sync: 依存バージョンの表記を実体へ揃えた。フロントエンド・バックエンド・E2E の「技術スタック」（`^` なし）は各 lock の導入版、「主要な依存関係」（`^` 付き）は各 package.json の宣言と照合し、食い違い 62 か所を直した（nodemailer 7→10、lint-staged 16→17、rollup-plugin-visualizer 6→7、sharp 0.34→0.35、@anthropic-ai/sdk 0.74/0.106→0.133、Playwright 1.40→1.62 など。同じ依存に 2 つの版が書かれていた @anthropic-ai/sdk の自己矛盾も解消）。@node-rs/argon2 はバックエンドの lock が 2.0.2 のままで正しく、2.2.2 へ上がったのはルート（E2E）側のみ。あわせて、playwright.config.ts の `failOnFlakyTests: true` と、前提操作の入力の取りこぼしを状態の不変を条件に入力し直す型を「CI環境対応の待機パターン」へ加えた）_

_最終更新: 2026-10-08（Steering Sync: project-management のタスク75.2。「フォーカス表示方針」の「既存の逸脱」が持っていた件数（2026-10-07、HEAD `041a0fc8` の実測で 49 か所）は、trading-partner-management のタスク33.1 の是正と quantity-table-generation の到達しない部品の整理で、2026-10-08（HEAD `c8036acd`）の同じ grep では 44 か所になっていた。値を書き換える形は採らず、「主要ジョブ」「監視対象エコシステム」と同じ規約 (b)（数値を落として数える手段を書く）を当て、件数のコマンドにファイルごとの内訳を読み出すコマンドを添えた）_

_最終更新: 2026-10-02（Steering Sync: cc-sdd を 3.1 の Skills モードへ揃え、v2 系の旧コマンド方式（`.claude/commands/kiro/`・`.claude/agents/kiro/`・`.kiro/settings/rules/`）を撤去したことに伴い、「Kiroスキル（スラッシュコマンド）」と「ワークフロー」の旧コマンド表記 `/kiro:*` を現行スキル（`kiro-*`）の表記へ改め、Skills モードで加わった入口・実装・統合検証のスキルを一覧へ加えた）_

_最終更新: 2026-09-29（Steering Sync: user-authentication のタスク37.2。「接続障害への耐性」の「権限の確認も同じ経路へ」が権限キャッシュの読み込み側しか述べていなかったため、無効化の側の Redis の未接続時の振る舞い（送らずに警告して TTL に任せる）と、世代の照合による古い書き戻しの防止、コミット後の処理の順序を追記した）_

_最終更新: 2026-09-28（Steering Sync: user-authentication のタスク36.8。スペック横断で効く DB 接続障害の扱い——接続の取得だけを再試行する `RetryingPool`（タスク35.2 / 35.9）、P1008 を含む接続のタイムアウトの 503（35.8）、サービスの投げ直し（35.11）、対話型トランザクションの `maxWait`（35.12）、`requirePermission` の 503 と共有の RBACService（35.13 / 36.2）、pino の `err` キー（36.8）——が steering に無かったため、「データベース・キャッシュ」節へ「接続障害への耐性」を追加した）_

_最終更新: 2026-09-09（Steering Sync: `/kiro-steering`。「CI/CD」節の二つの列挙が実体から離れていた。(1)「主要ジョブ」の 7 件の列挙に対し `.github/workflows/ci.yml` が定義するジョブは 18 件で、欠けていた 11 件のうち 9 件はスペックと steering の関門ジョブ（`requirement-coverage`・`requirement-exclusions-schema`・`criterion-literal-presence`・`e2e-assertion-guard`・`design-reference-format`・`e2e-in-page-selfjudgement`・`counterfactual-evidence`・`dead-script-env`）と `test-storybook` であった。(2)「監視対象エコシステム（5つ、計85依存関係）」の内訳 7／42／36 に対し実測は root 24・backend 77・frontend 52（計 153）、`5 actions` に対し実測 6、`2 images` に対し実測 3 である（コミット `faa54052`、2026-09-09 にリポジトリルートで実測）。いずれも値を書き換える形は採らず、タスク 115.286 が「Pre-pushフック」節へ掛けた規約 (b)（列挙・数値を落として読み出す手段を書く）を同じ形で当てた。この二箇所が陳腐化したまま残っていたのは、`npm run check:steering-dir-counts` の走査対象が `structure.md` と `product.md` の二件で、本書は誤検出 1 件を避けるため所管の外に置かれているためである（`scripts/check-steering-dir-counts.ts` 冒頭の記述）。本書を所管へ加える案は今回は採っていない——「推奨事項」として起票のみ）_

_最終更新: 2026-09-05（Steering Sync: タスク 115.288。「ES Module Validation」節が frontend 側にも同名の検証スクリプトが在るかのように書いていたが、`frontend/package.json` に `validate:esm` は無い。実測: 実際に叩くと `npm error Missing script: "validate:esm"` を出して終了コード 1 で終わり、`git log --all -S 'validate:esm' -- frontend/package.json` は空である（一度も存在したことがない）。frontend 側の記述を撤去し、併せて backend の `validate:esm` の実体——ビルドと、出力された `.js` を一つずつ `node --check` へ通すこと——へ節の散文を揃えた。同型の食い違いを機械で捕らえるため、steering の述べる検証の実行方法と実挙動の一致を見る関門 `check:steering-command-annotations` を新設し、押下前の関門と統合の両方へ算入した。見るのは `missing-script`（名指した npm スクリプトの実在）・`overclaimed-scope` と `underclaimed-scope`（全件／一部だけの主張と vitest の構成から導いた選択範囲の突き合わせ）・`divergent-executor`（同じ資材を名指す起動コマンドが一つの実行器を名乗ること）の四種である（コミット `511000a7`、2026-09-05 にリポジトリルートで実測））_

_2026-09-05（Steering Sync: タスク 115.287。`e2e/helpers/browser.ts` の起動コマンドについて、本節が `.kiro/steering/` における権威であることを明示し、実行器が `tsx` である根拠（実際に叩いた出力）を併記した。`.kiro/steering/structure.md` は同じ起動を `npx ts-node` と書き写しており（3 行）、タスク 115.199 が本書だけを `npx tsx` へ是正した 2026-08-30 以降ずっと食い違っていた。同書からは値を撤去し、本節を読み出す手段だけを残した（コミット `3e670d6a`、2026-09-05 にリポジトリルートで実測））_

_2026-09-05（Steering Sync: タスク 115.286。「Pre-pushフック」節が持っていた番号付きの列挙を撤去し、`.husky/scripts/pre-push.sh` から手順と検査を読み出す手段だけを残した（`.kiro/steering/structure.md` の「押下前の関門の書き方の規約」と同じ規約）。撤去前の列挙はDocker のテスト環境の構築を先頭（`0.`）に置いていたが実体では Format / 型 / Lint / ビルド / セキュリティ監査 / 単体テスト / Storybook より後に走り、名指していた検査は「要件カバレッジチェック」だけであった（コミット `98744b92`、2026-09-05 にリポジトリルートで実測））_

_2026-09-02（Steering Sync: タスク 115.245。タスク 115.243 が注記に留めた `test:all` の連結を決着させた。`&&` を逐次実行へ改め、既定側が落ちても統合側が走る形にした（終了コードは従来どおり、どちらかが落ちれば非零）。判断の根拠は steering 自身が `test:all` へ「両方を合わせた数を数える手段」という役目を与えている点で、既定側の失敗で統合側の数が出ない形はその役目を果たさない。実測: 是正前は既定側を落とすと統合側が一度も呼ばれず、是正後は四通り（既定のみ失敗・統合のみ失敗・両方失敗・両方成功）すべてで両方が呼ばれる。連結は `backend/src/__tests__/unit/config/test-all-script-connective.test.ts` が実行して固定する）_

_2026-09-02（Steering Sync: タスク 115.243。タスク 115.216 が統合検証を既定の実行から構成として外した結果、`npm --prefix backend run test` に付いていた註「全テスト実行」が偽になっていたため、既定の実行（統合検証を除く）・`test:integration`（統合検証のみ）・`test:all`（両方）を書き分けた。`coverage:check` の註「0%カバレッジファイル検出」も実体——直前のカバレッジ実行が残した結果を読み、低カバレッジのファイルを段階別に報告する——へ是正。frontend の `test` は全件を選ぶことを実測で確かめたうえで、その旨を註に明示した。`test:all` が `&&` 連結で前半の失敗により後半を飛ばす件は注記に留め、繋ぎ方の判断はタスク 115.245 へ送る）_

_2026-08-30（Steering Sync: タスク 115.200。テスト区分の列挙を「網羅」と「代表例」へ書き分け、網羅側だけを印（`<!-- steering:test-dirs <根> -->`）で囲んで `npm run check:steering-test-tree` の検査対象にした。`backend/src/__tests__/`（`unit/` と `integration/`）、`backend/src/__tests__/unit/`（11区分。従来は6区分しか挙げておらず `docs/`／`models/`／`schemas/`／`scripts/`／`types/` が欠落）、`frontend/src/__tests__/`（13区分。従来は2区分）を網羅へ是正。E2Eカテゴリの網羅列挙は `structure.md` の `e2e/` 節へ一本化した。テストの件数・テストファイル数は steering から撤去し、数える手段だけを残した（実測: 3文書に散った数値59個のうち38個が既に陳腐化していた））_

_2026-08-30（Steering Sync: タスク 115.199。実在検査の拡張子の絞りを撤去したことで露わになった失効を是正（`.github/workflows/e2e-tests.yml` は存在せず、E2E は `.github/workflows/ci.yml` の `Integration & E2E Tests` ジョブで走る）。散文中の `e2e/helpers/browser.js` も実体の `browser.ts` へ是正し、起動を `npx tsx` へ改めた（散文は検査の対象外であり、この一件は手で是正した））_

_2026-08-28（Steering Sync: タスク 115.169。ビューポート制御・two-layer 構成の共有先を実測へ是正（撤去済みの `ImageViewer` ではなく `AnnotationEditor`（閲覧モードは `readOnly` 描画）と `ConstructionPhotoImageViewer`）。`env-validator.test.ts` を `unit/config/env.test.ts` へ、ログアーカイブのテスト件数を実測 15 へ是正。記載ファイルの実在は `npm run check:steering-refs` が検知する）_

_2026-08-05（Steering Sync: 見積明細の編集・保存パターン（domain層の純関数への遷移ロジック分離、ツリー全体の差分適用による一括保存 `PUT /api/estimates/:id/save`、IDを維持する更新とtempIdによる親子解決、楽観ロック、Undo/Redo、未保存プレビュー）と帳票生成方針（フロントエンド生成を既定化、レイアウト計算と描画の分離、`load*ExportService.ts` による動的import分離）を追加。backend jspdf の用途から見積書を除外、Prisma client 7.9.1 / @anthropic-ai/sdk 0.106.0 / jsdom 30 / @testing-library/jest-dom 7 へ版数を是正）_

_2026-07-29（Steering Sync: 工事写真台帳（construction-photo）の技術要素を反映。jspdf/jszip の用途に工事写真台帳を追記、工事看板のサーバサイド合成パターン（構造化テキスト→SVG描画 `signboard-svg.service` → sharp composite `signboard-composite.service` によるオンデマンド看板重畳。クライアント fabric 合成とは別系統のサーバ側合成路）を追加）_

_2026-07-09（Steering Sync: レスポンシブ・ビューポート方針（ブレークポイントの単一情報源とMobileサフィックスのspread合成、入力16px/タップ44pxの下限、`vh`→`svh`二段宣言による動的ビューポート高、フィット倍率の純関数化 computeFitScale＋useElementSize による再フィット）を追加）_

_2026-06-30（Steering Sync: 注釈Canvasのビューポート制御パターン（canvasViewportController→useCanvasViewport→ZoomControlsの一方向依存、2本指ピンチ中点ズーム/パン）、スマホ写真追加の二段構え高速化（フロント送信前圧縮＋応答の署名付きURLによる即時反映）を反映）_

_2026-06-08（Steering Sync: backend entrypointの実行時`npm ci`をdev/test限定化し本番はイメージ同梱依存を信頼するパターン（Railway永続ボリュームのroot所有node_modulesでのEACCESクラッシュループ対策）、sharp自己修復の非致命化を反映）_

_2026-06-05（Steering Sync: 全Dockerfileでcorepackによるnpm版固定（packageManager `npm@11.6.2`）でnpm ci決定性を確保するパターン、backend entrypointでのsharpネイティブバイナリ自己修復パターンを反映）_

_2026-06-04（Steering Sync: frontend react-router-dom を脆弱性対応で ^7.16.0 へ更新、backend Prisma 7.8.0 / @prisma/adapter-pg 7.3.0 へバージョン整合、ルートワークスペースのみ ESLint 10 系へ追従（frontend/backend は plugin 非互換のため 9 系維持）を反映）_

## アーキテクチャ

ArchiTrackは、フロントエンドとバックエンドを分離したモノレポ構成を採用しています。Claude Codeのカスタムコマンド機能を活用し、開発ワークフローを自動化しています。

### システム構成

```
ArchiTrack/
├── frontend/     # フロントエンドアプリケーション
├── backend/      # バックエンドAPI
├── e2e/          # E2Eテスト（Playwright）
├── .claude/      # Claude Codeカスタムコマンド
└── .kiro/        # ステアリング・スペック管理
```

### 編集・保存パターン（数量表編集）

数量表編集画面はサーバー即時反映ではなく、**クライアントサイドドラフト + 明示保存モデル**を採用しています。

- 編集操作は `useReducer`（`frontend/src/pages/quantityTableEditReducer.ts`）でクライアント状態（ドラフト）に反映し、サーバーへは送らない
- 保存ボタン押下時に `saveQuantityTableDraft`（`frontend/src/api/quantity-tables.ts`）でグループ・項目の全状態を一括同期（バックエンド `PUT /api/quantity-tables/:id/save` → `saveDraft` サービス、`expectedUpdatedAt` で楽観的排他制御）
- 未保存変更の離脱ガード・未保存インジケーターバッジ・操作ヘッダー固定表示でUX担保
- インポートや現場調査からのグループ生成・グループコピーもドラフト更新として扱い、保存ボタンで確定する

他機能で用いるフィールド単位の即時保存・楽観的排他制御とは異なる明示保存方針である点に注意。

### 編集・保存パターン（見積明細編集）

見積明細編集も同じ**クライアントサイドドラフト + 明示保存モデル**を採用し、数量表よりドメインロジックの分離を進めた構成をとります。新規に編集画面を作る場合はこちらを参照実装とします。

- 編集状態の遷移は `frontend/src/domain/estimate/` の純関数に閉じる（`estimateEditReducer`＝行操作・階層移動・範囲操作、`estimateTree`＝ツリー導出と祖先金額の再計算、`estimateCalculations`＝案分・利益率・集計、`estimateKeymap`＝キー割当の単一定義）。React に依存させず、フックは遷移関数へ委譲するだけにする
- 行の挿入・削除・複写・並び替え・ドラッグ&ドロップ・階層の上げ下げ・範囲操作はサーバーへ送らない。転記・案分・利益率適用・諸経費追加・値引き追加も**未保存の変更としてドラフトへ反映**し、明細の再取得を行わない（未保存編集を失わせない）
- 保存は `PUT /api/estimates/:id/save`（backend `estimate-draft.service`）へツリー全体を送る差分適用。トランザクション前に全件検証し、既存項目は**IDを維持して更新**する（`ExecutionBudgetItem.estimateItemId` の参照を切らないため削除＋再作成はしない）。新規項目の親子関係は一時ID（`tempId`）→生成IDの対応表で解決し、子孫削除は `parentId` の `onDelete: Cascade` に委ねる
- 競合は `expectedUpdatedAt` による楽観ロックで検出し、409時は編集中の内容を保持したまま保存を中止する
- Undo/Redo は編集状態を丸ごと積むスナップショット履歴（`UndoManager`、直近10回）で提供する。履歴は「その時点のツリー」を前提とするため、保存成功時および読み込み・再同期でツリーが差し替わった時点で破棄する（古いツリーを復元して次の保存で行を消す事故を防ぐ）
- 帳票出力はドラフトを入力にフロントエンドで生成するため、未保存のままプレビューできる（保存を伴わない）

## フロントエンド

### 技術スタック

- **言語**: TypeScript 6.0.3（フロントエンドのみ。バックエンド/E2E は 5.9 系で運用）
- **フレームワーク**: React 19.2.7
- **ビルドツール**: Vite 8.1.5
- **開発サーバー**: Vite Dev Server
- **Webサーバー（本番）**: nginx
- **パッケージマネージャ**: npm

### 主要な依存関係

- `react` ^19.2.7 - UIライブラリ
- `react-dom` ^19.2.7 - React DOM操作
- `react-router-dom` ^7.16.0 - React Router v7（ルーティング、7.14.2以下のDoS脆弱性 GHSA-8x6r-g9mw-2r78 対応で7.16.0へ更新）
- `fabric` ^7.3.1 - Canvas注釈エディタ（現場調査画像編集、Group 化された矢印・タッチジェスチャー対応、2本指ピンチでの中点ズーム/パンとフィットを提供。ビューポート制御は `gestures/canvasViewportController`（純粋ロジック）→ `hooks/useCanvasViewport` → `ZoomControls`（表示専用）の一方向依存で構成し、`AnnotationEditor`（閲覧モードは `readOnly` 描画）と `ConstructionPhotoImageViewer` が共有する）
- `jspdf` ^4.0.0 - PDF帳票生成（現場調査報告書、数量表、見積書帳票＝A4横の表紙/内訳書/明細書、工事写真台帳の看板重畳）
- `xlsx` 0.20.3 - Excelファイル生成（内訳書・見積書・見積依頼エクスポート、SheetJS。npmレジストリではなくSheetJS公式CDNのtarballから取得）
- `jszip` ^3.10.1 - クライアントサイドZIP生成（現場調査画像・工事写真の一括エクスポート、型定義同梱）
- `@holiday-jp/holiday_jp` ^2.5.1 - 日本の祝日データ（工程表ガントチャート祝日表示）
- `react-pdf` ^10.4.1 - PDFビューア（受領見積書プレビュー）、pdfjs-dist同梱
- `zod` ^4.6.7 - スキーマバリデーション（自社情報フォーム。CSP の下で eval を試さないよう、画面の入口で jitless に設定する）
- `pdfjs-dist` (react-pdf依存) - PDFテキスト抽出（ハイブリッドアプローチ: テキストPDFはpdfjs-dist、画像PDFはOCR）
- `tesseract.js` ^7.0.0 - OCR文字認識（受領見積書構造化データ抽出、再実行/リトライ機能）
- `typescript` ^6.0.3 - TypeScriptコンパイラ（フロントエンドのみ TypeScript 6 系へ追従）
- `@types/react` ^19.2.17 - React型定義
- `@types/react-dom` ^19.2.3 - React DOM型定義
- `@vitejs/plugin-react` ^6.0.2 - Vite React プラグイン
- `@typescript-eslint/eslint-plugin` ^8.61.1 - TypeScript ESLintプラグイン
- `@typescript-eslint/parser` ^8.66.0 - TypeScript ESLintパーサー
- `eslint` ^9.39.1 - コード品質チェック（Flat Config形式）
- `eslint-plugin-react-hooks` ^7.1.1 - React Hooks ESLintプラグイン
- `prettier` ^3.8.1 - コードフォーマッター
- `lint-staged` ^16.4.0 - ステージングファイルへのリンター実行
- `tailwindcss` ^4.3.3 - ユーティリティファーストCSSフレームワーク
- `@tailwindcss/postcss` ^4.3.2 - Tailwind CSS PostCSSプラグイン
- `vitest` ^4.1.7 - 単体テストフレームワーク
- `@vitest/ui` ^4.1.9 - Vitest UIツール
- `@vitest/coverage-v8` ^4.1.2 - Vitestカバレッジ（V8プロバイダー）
- `@vitest/coverage-istanbul` ^4.1.10 - Vitestカバレッジ（Istanbulプロバイダー）
- `@testing-library/react` ^16.3.0 - Reactコンポーネントテスト
- `@testing-library/jest-dom` ^7.0.0 - Jest DOMマッチャー
- `@testing-library/user-event` ^14.6.1 - ユーザーイベントシミュレーション
- `jsdom` ^30.0.1 - ブラウザ環境シミュレーション
- `@sentry/react` ^10.69.0 - Sentryエラートラッキング（Frontend）
- `axe-playwright` ^2.2.2 - アクセシビリティ自動テスト
- `storybook` ^10.4.4 - コンポーネントドキュメント・開発環境（Storybook 10.x）
- `@storybook/react` ^10.4.6 - Storybook React統合（10.x系）
- `@storybook/react-vite` ^10.4.6 - Storybook React + Vite統合（10.x系）
- `@storybook/test-runner` ^0.24.2 - Storybookインタラクションテスト
- `rollup-plugin-visualizer` ^7.1.1 - バンドル分析ツール

### 設定ファイル

- `frontend/tsconfig.json` - TypeScript設定（Vite/React専用、Incremental Build有効）
- `frontend/tsconfig.node.json` - TypeScript設定（Vite設定ファイル用、composite: true）
- `frontend/src/vite-env.d.ts` - Vite環境変数型定義
- `frontend/vite.config.ts` - Vite設定（TypeScript版、ベストプラクティス）
- `frontend/vitest.config.ts` - Vitest設定（jsdom環境）
- `frontend/vitest.setup.ts` - Vitestセットアップスクリプト
- `frontend/.storybook/main.ts` - Storybook設定（React-Vite統合）
- `frontend/.storybook/preview.ts` - Storybookグローバルパラメータ
- `frontend/.storybook/test-runner.ts` - Storybook test-runner設定（外部URLモック、決定的テスト結果）
- `frontend/nginx.conf` - nginx設定（本番環境、.mjs MIMEタイプ対応、SPA routing、Gzip圧縮、セキュリティヘッダー）
- `frontend/package.json` - 依存関係管理
- `frontend/.env.example` - 環境変数テンプレート
- `frontend/eslint.config.js` - ESLint設定（Flat Config形式、vitest.config.ts, vite.config.ts除外対応）
- `frontend/.prettierrc` - Prettier設定（フロントエンド用、プロジェクトルートからコピー）
- `.prettierrc` - Prettier設定（プロジェクトルート）
- `frontend/Dockerfile` - 本番環境用Dockerイメージ
- `frontend/Dockerfile.dev` - 開発環境用Dockerイメージ
- `frontend/docker-entrypoint.sh` - Docker起動時の依存関係チェックスクリプト
- `.railway/railway.ts` - Railway デプロイ設定（IaC。backend と共用）

### 対応ブラウザ

画面が動作を保証するブラウザの全体の定め。新規画面・コンポーネントも同じ定めに従う。

- **対象**: Chrome・Firefox・Safari・Edge の各最新版
- **出典**: 利用者の判断（2026-11-01、推奨案で進める）。estimate-request の design.md の受領見積書のプレビューの縦幅の変更の節の Compatibility の記述（「サポート対象（Chrome/Firefox/Safari/Edge 最新）」）を、機能ごとの記述から全体の定めへ引き上げた。各機能の文書が Safari を対象として扱っている記述（itemized-statement-generation のクリップボードへのコピーの Safari の制約への対応、site-survey の localStorage のエラーの検出のクロスブラウザ対応）とも揃う
- **自動テストの範囲**: E2E の自動化は Chromium だけである（`playwright.config.ts` の `projects` は `chromium` の一つ）。Playwright の WebKit は Safari の利用者の操作の制約（ポップアップの遮断など）を再現しない（estimate-request の design.md の Gmail で開く操作の失敗の表示の章の「実施の記録（タスク108.1）」の WebKit の項）。そのため Safari 固有の挙動は実機の Safari で確かめる。WSL の開発環境には Safari が無く、実機の確認は利用者が行う
- **スマートフォン**: iOS の Safari・Android の Chrome の各最新版も対象に含める（利用者の判断、2026-11-02、推奨案で進める）。現場調査などを実機のスマートフォンで使う前提で、スマートフォン表示の是正を重ねてきたことによる。狭い幅の表示の規約は次の「レスポンシブ・ビューポート方針」による。E2E は Chromium の狭い幅で表示を確かめ、iOS の Safari 固有の挙動は実機で確かめる

### レスポンシブ・ビューポート方針

モバイル幅（実機スマートフォン）での表示崩れを防ぐための横断ルール。新規画面・コンポーネントも同じ方針に従う。

- **ブレークポイントの単一情報源**: `utils/responsive.ts` の `BREAKPOINTS` / `MEDIA_QUERIES` に集約する。JS 側は `useMediaQuery(MEDIA_QUERIES.isMobile)`（`max-width: 767px`）で判定し、CSS の `@media` を書く場合も同じ境界値に揃える。コンポーネント内にブレークポイント値をハードコードしない
- **モバイルスタイルの合成パターン**: 基底の `STYLES` に `...Mobile` サフィックスのオーバーライドを併置し、`{ ...styles.base, ...(isMobile ? styles.baseMobile : {}) }` の spread 合成で適用する（例: `PhotoManagementPanel`、`AnnotationToolbar`）。デスクトップの既存レイアウトは基底側を変更せずに維持する
- **モバイルの下限値**: 入力系コントロールは `fontSize: 16px` 以上（フォーカス時のモバイルブラウザ自動ズームを抑止）、操作系コントロールのタップ領域は最小 44×44 論理ピクセル（WCAG 2.2 SC 2.5.5 Target Size (Enhanced)）。タップ領域の下限の実装側の単一情報源は `utils/tap-target.ts` の `TAP_TARGET_MIN_PX` であり、コンポーネントは値を直書きせずここから取り込む（テストは実装から独立した立会人として 44 を自前で持つ）
- **動的ビューポート高**: モバイルのアドレスバー伸縮に追従させるため `svh` を基準にし、非対応ブラウザ向けに `vh` を先に宣言して `svh` で上書きする「二段宣言」でフォールバックする。React のインライン style オブジェクトは同一プロパティを二重宣言できずこのフォールバックを表現できないため、**この用途に限り** CSS ファイルを併置する（例: `pages/SiteSurveyImageViewerPage.css`）
- **画像フィット倍率**: `utils/imageFitScale` の `computeFitScale`（純関数・React 非依存）に一元化する。`allowUpscale=false`（既定）は原寸頭打ちでデスクトップの現行挙動を維持し、`allowUpscale=true` は `maxUpscale`（既定 3）までフィット拡大して小画像の過小表示を防ぐ。表示領域の実寸は `hooks/useElementSize`（ResizeObserver、非対応環境では購読せず例外も出さない）で購読し、コンテナ寸法の変化に追従して再フィットする
- **責務の分離**: 「画像→コンテナのフィット」（`computeFitScale` によるキャンバス寸法算出）と「コンテナ内のズーム/パン」（`gestures/canvasViewportController`）は別レイヤとして扱い、混在させない。`AnnotationEditor`（閲覧/編集の両モード）と `ConstructionPhotoImageViewer` はこの two-layer 構成を共有する

### フォーカス表示方針

キーボード操作時のフォーカス表示（WCAG 2.1 SC 2.4.7 Focus Visible）を全画面で保つための横断ルール。新規画面・コンポーネントも同じ方針に従う。

- **共通のフォーカス表示の単一情報源**: `frontend/src/index.css` の `@layer base` に置いた `:focus-visible { outline: 2px solid #2563eb; outline-offset: 2px; }` が全画面の既定である（project-management タスク 72.3）。部品ごとにフォーカス表示を書き足さなくても、この規則で表示される
- **インラインの `outline: 'none'` を書かない**: React のインライン style は stylesheet の規則に勝つため、部品の側で `outline: 'none'` を書くとその部品では共通のフォーカス表示が出なくなる
- **独自の輪を描く場合の下限**: 部品が自前のフォーカス表示（Tailwind の `focus:ring`、`box-shadow`、`focus:outline-none` と ring の組など）を描く場合は、太さ 2px 以上、隣接色に対するコントラスト比 3:1 以上（WCAG 2.1 SC 1.4.11 Non-text Contrast）にする
- **既存の逸脱 — 件数と内訳は本書へ書かない（規約 (b)。「主要ジョブ」「監視対象エコシステム」と同型）**: テストと Storybook を除く本番の部品・ページに、インラインの `outline: 'none'` がまだ残っている。是正は各機能のスペックの責務であり、本方針の記録の範囲外とする。2026-10-08（HEAD `c8036acd`）の実測では、残る箇所に project-management の部品は無い。件数と、どの部品に残っているかは次で読み出す（いずれもリポジトリルートで実行する）

```bash
# 件数
grep -rnE "outline: ?['\"]none['\"]" frontend/src --include=*.ts --include=*.tsx \
  | grep -vE "__tests__|\.test\.|\.stories\." | wc -l

# ファイルごとの内訳（components/ の下のディレクトリ名とページ名が機能の手掛かりになる）
grep -rnE "outline: ?['\"]none['\"]" frontend/src --include=*.ts --include=*.tsx \
  | grep -vE "__tests__|\.test\.|\.stories\." | cut -d: -f1 | sort | uniq -c
```

### 帳票生成方針（フロントエンド）

新規の帳票はサーバーの出力エンドポイントを増やさず、フロントエンド生成を既定とします（未保存内容のプレビューが可能・サーバー負荷を持ち込まないため）。

- 生成コードは `services/export/` に置き、レイアウト計算（`estimateReportLayout` 等の純関数）と描画（jsPDF/SheetJS を触る Renderer/Service）を分離する。ページ組みは再帰ではなく反復で構成する（深い階層でのスタック消費を避ける）
- 生成モジュールと日本語フォント資産は重いため、`load*ExportService.ts` の動的 import 経由でのみ参照し、初期チャンクへ載せない
- 既存のサーバー生成（工程表・発注書・出来高）は現状維持。方針の混在を避けるため、同一機能内でサーバー生成とクライアント生成を併存させない

## バックエンド

### 技術スタック

- **言語**: TypeScript 5.9.3
- **ランタイム**: Node.js 26
- **開発ランタイム**: tsx 4.21.0（TypeScript実行環境）
- **フレームワーク**: Express 5.3.0
- **ORM**: Prisma 7.9.1 / @prisma/client 7.9.1（PostgreSQL用の型安全なデータアクセス、Driver Adapter Pattern）
- **データベースクライアント**: pg (PostgreSQL) 8.22.0、@prisma/client 7.9.1、@prisma/adapter-pg 7.3.0
- **キャッシュクライアント**: ioredis 5.10.1
- **セキュリティミドルウェア**: helmet 8.3.0、compression 1.8.2、cookie-parser 1.4.7、express-rate-limit 8.5.2
- **メール送信**: nodemailer 10.2.1、handlebars 4.7.10
- **JWT署名**: jose 6.1.3（EdDSA署名）
- **2FA**: otplib 12.0.1（TOTP）、qrcode 1.5.4
- **セキュリティ**: bloom-filters 3.0.4、CSRF保護（カスタム実装：cookie-based double-submit pattern）
- **パスワードハッシュ**: @node-rs/argon2 2.0.2（Rustバインディングによる高性能Argon2実装）
- **PDF生成**: jspdf ^4.1.0（工程表・発注書・出来高のサーバ生成。見積書帳票はフロントエンド生成へ移行済み）
- **バリデーション**: zod 4.6.7
- **ジョブキュー**: bull 4.16.5
- **パフォーマンス最適化**: dataloader 2.2.3（N+1問題対策）、画像メタデータキャッシング
- **画像処理**: sharp 0.35.5（圧縮・サムネイル生成）、multer 2.5.0（ファイルアップロード）。スマホ写真追加は二段構えで高速化（フロントが送信前に縮小・再エンコード `utils/image-compression` で通信量・サーバ負荷を削減 → サーバ sharp で確定圧縮・サムネイル生成）。アップロード応答に署名付きURL（originalUrl/thumbnailUrl）を含め、フロントは全件再取得せずローカル状態へ追記して即時反映する
- **工事看板のサーバサイド合成**: 工事写真台帳の工事看板（電子黒板）は構造化テキストから `services/signboard-svg.service`（SVG描画）→ `services/signboard-composite.service`（sharp composite）で写真へオンデマンド重畳する。合成は保存せずリクエスト時に生成し、印刷用画像（/print）と非合成の原本画像（/original）を配信路として分離。現場調査のクライアント fabric 合成とは別系統のサーバ側合成パス
- **AI/OCR精度向上**: @anthropic-ai/sdk 0.133.0（Claude Vision APIによる見積書OCR構造化データ抽出）
- **祝日データ**: @holiday-jp/holiday_jp ^2.5.1（日本の祝日判定、工程表エクスポート用）
- **ストレージ抽象化**: StorageProvider インターフェースによる環境別バックエンド切り替え
  - LocalStorageProvider（開発・テスト環境）
  - R2StorageProvider（本番環境、Cloudflare R2）
- **クラウドストレージ**: @aws-sdk/client-s3、@aws-sdk/s3-request-presigner（Cloudflare R2連携）
- **パッケージマネージャ**: npm
- **設定管理**: dotenv (.envファイル)

### 認証・セッション方針

- **トークンの種別**: アクセストークンとリフレッシュトークンは EdDSA の JWT で、クレーム `token_use`（`access`・`refresh`）と発行者・想定利用者（`JWT_ISSUER`・`JWT_AUDIENCE`、既定 `architrack`・`architrack-api`）で区別し、検証は期待する種別を指定して行う（`backend/src/services/token.service.ts`）。アクセストークンは発行時の利用者の世代（`gen`）を持ち、管理者の 2FA の再設定より前のトークンを認証ミドルウェアが拒否する
- **保持の場所**: アクセストークンは画面の `apiClient` のメモリだけに置き、ブラウザの永続ストレージに書かない。リフレッシュトークンは HttpOnly の Cookie `refreshToken`（SameSite=Strict、Path は /api/v1/auth、本番は Secure 属性付き）だけで受け渡し、応答本文に含めない。再読み込みの復元は Cookie によるリフレッシュで行う
- **リフレッシュ**: Cookie を読む API（/api/v1/auth/refresh と /api/v1/auth/logout）は CSRF の二重送信（Cookie `csrf-token` とヘッダー `X-CSRF-Token`）と Origin の照合を通す。保存は SHA-256 のハッシュだけで、ローテーションの系列（family）で再利用を検知し、系列ごと失効させる。複数のタブのリフレッシュは Web Locks で直列化し、結果を BroadcastChannel で配る（`frontend/src/services/TokenRefreshManager.ts`）
- **2FA**: 全利用者で必須。パスワードの検証の成功で 5 分・一回限りの 2FA 待ちの資格（Redis）を発行し、2FA の検証の API（/api/v1/auth/verify-2fa）はその資格を要する。同じ時間ステップの TOTP の再利用を拒否する。2FA 未登録・初回のパスワード変更を要する利用者は、API（`backend/src/middleware/authenticate.middleware.ts` の利用者の状態の照合）と画面（`ProtectedRoute`）の両方で設定・変更の画面だけに制限する
- **送信元の識別**: 送信元 IP は `getClientIp()`（`backend/src/middleware/client-ip.ts`）だけから得る。Express の `trust proxy` は信頼する中継の段数 `TRUST_PROXY_HOPS` で与え、`X-Forwarded-For` を直接読まない。画面の API は frontend の nginx が /api/ と /csrf-token を backend へ中継し、画面と同じオリジンで届く。段数は経路の中継の数に合わせる（試験・CI の compose は 1、Railway の本番・staging は 3＝エッジが利用者とエッジ自身の 2 段、nginx が 1 段。配備の後に監査ログの送信元 IP と自分の公開 IP の一致で確かめる）
- **招待・リセットのトークン**: メールのリンクはトークンを URL のフラグメント（`#token=…`）に置き、画面が読んで POST の本文で検証する。保存は SHA-256 のハッシュだけである
- **外部アプリの接続（OAuth 2.1）**: 外部アプリ（Claude など）の認可サーバーは `oidc-provider` を `backend/src/oauth/provider.ts` で Express の本文の解析より前に載せ、経路は `/oauth/*` と認可サーバーのメタデータ（RFC 8414 の既知の URL。frontend の nginx が中継）。事前登録の confidential client だけを受け付け（動的登録なし）、アクセストークンは不透明な値で、保存データ（PostgreSQL）を要求ごとに引いて検証する（`backend/src/services/external-app-token-verifier.service.ts`）。外部アプリ用の窓口は `createExternalAppAuth(deps)` の `protect(scope)` を掛け、主体は `getExternalAppPrincipal(req)` でだけ読む。設定は `OAUTH_*`（許可するアプリ・発行者・リソースの URL・署名鍵・Cookie の鍵・HMAC 鍵）で、鍵を含むため `config/env.ts` のスキーマに載せず `backend/src/oauth/client-registry.ts` が検証する。`OAUTH_ALLOWED_CLIENTS` が未設定なら認可の窓口を載せず、設定したときは全ての値が必要で不正なら起動を止める。回数制限は認可の窓口の送信元 IP ごと（`OAUTH_RATE_LIMIT_*`）と外部アプリ用トークンの利用者ごと（`EXTERNAL_APP_RATE_LIMIT_*`）で、本番では `DISABLE_RATE_LIMIT` で外れない（`docs/deployment/environment-variables.md`）

### 主要な依存関係

- `express` ^5.3.0 - Webフレームワーク
- `cors` ^2.8.6 - CORS ミドルウェア
- `helmet` ^8.3.0 - セキュリティヘッダー設定
- `compression` ^1.8.1 - レスポンス圧縮
- `cookie-parser` ^1.4.7 - Cookieパース
- `@anthropic-ai/sdk` ^0.133.0 - Anthropic Claude Vision API（OCR精度向上）
- `@prisma/client` ^7.9.1 - Prisma ORM クライアント（型安全なデータアクセス）
- `@prisma/adapter-pg` ^7.3.0 - Prisma Driver Adapter for PostgreSQL
- `decimal.js` ^10.6.0 - 高精度10進数計算（数量計算）
- `pg` ^8.22.0 - PostgreSQL クライアント
- `ioredis` ^5.10.1 - Redis クライアント
- `bull` ^4.16.5 - ジョブキュー（非同期処理）
- `nodemailer` ^10.2.1 - メール送信
- `handlebars` ^4.7.8 - テンプレートエンジン
- `dataloader` ^2.2.3 - データローダー（N+1問題対策）
- `jose` ^6.1.3 - JWT EdDSA署名・検証
- `oidc-provider` 9.15.1 - 外部アプリの認可サーバー（OAuth 2.1。型定義は `backend/src/types/oidc-provider.d.ts`）
- `otplib` ^12.0.1 - TOTP 2FA
- `qrcode` ^1.5.4 - QRコード生成
- `bloom-filters` ^3.0.4 - セキュリティ機能強化
- `express-rate-limit` ^8.5.2 - レート制限
- `zod` ^4.6.7 - スキーマバリデーション
- `dotenv` ^17.4.2 - 環境変数管理
- `@sentry/node` ^10.51.0 - Sentryエラートラッキング（Backend）
- `@sentry/profiling-node` ^10.69.0 - Sentryプロファイリング
- `pino` ^10.3.1 - ロガー
- `pino-http` ^11.0.0 - HTTP ロギングミドルウェア
- `pino-pretty` ^13.1.3 - ログの整形出力（開発環境）
- `swagger-jsdoc` ^6.3.0 - JSDocからOpenAPI仕様を生成
- `swagger-ui-express` ^5.0.1 - Swagger UI統合（開発環境）
- `typescript` ^5.9.3 - TypeScriptコンパイラ
- `tsx` ^4.21.0 - TypeScript実行環境
- `@types/express` ^5.0.5 - Express型定義
- `@types/cors` ^2.8.19 - CORS型定義
- `@types/node` ^24.10.1 - Node.js型定義
- `@types/pg` ^8.20.0 - PostgreSQL型定義
- `@types/swagger-jsdoc` ^6.0.4 - swagger-jsdoc型定義
- `@types/swagger-ui-express` ^4.1.8 - swagger-ui-express型定義
- `@typescript-eslint/eslint-plugin` ^8.64.0 - TypeScript ESLintプラグイン
- `@typescript-eslint/parser` ^8.64.0 - TypeScript ESLintパーサー
- `eslint` ^9.39.2 - コード品質チェック（Flat Config形式）
- `prettier` ^3.9.6 - コードフォーマッター
- `husky` ^9.0.11 - Git フックマネージャー
- `lint-staged` ^17.0.5 - ステージングファイルへのリンター実行
- `vitest` ^4.1.10 - 単体テストフレームワーク
- `@vitest/ui` ^4.0.8 - Vitest UIツール
- `@vitest/coverage-v8` ^4.1.5 - Vitestカバレッジ（V8プロバイダー）
- `supertest` ^7.1.4 - APIテストライブラリ
- `@types/supertest` ^6.0.3 - supertest型定義
- `autocannon` ^8.0.0 - 高性能負荷テストツール
- `prisma` ^7.8.0 - Prisma CLI（マイグレーション、スキーマ管理）
- `ts-node` ^10.9.2 - TypeScript実行環境（Prisma用）

### 設定ファイル

- `backend/tsconfig.json` - TypeScript設定（Node.js専用、Incremental Build有効、performance/含む）
- `backend/prisma/schema.prisma` - Prismaスキーマ定義（データモデル、マイグレーション）
- `backend/src/types/express.d.ts` - Express Request拡張型定義（pinoログ追加）
- `backend/src/types/env.d.ts` - 環境変数型定義（型安全なprocess.env）
- `backend/src/utils/logger.ts` - Pinoロガー設定（Railway環境対応）
- `backend/src/generate-swagger.ts` - OpenAPI仕様生成スクリプト
- `backend/docs/api-spec.json` - 生成されたOpenAPI 3.0仕様
- `backend/performance/health-check.perf.ts` - ヘルスチェックAPI負荷テスト
- `backend/performance/autocannon.d.ts` - autocannon型定義ファイル
- `backend/vitest.config.ts` - Vitest設定（Node.js環境）
- `backend/vitest.setup.ts` - Vitestセットアップスクリプト
- `backend/package.json` - 依存関係管理
- `backend/.env.example` - 環境変数テンプレート
- `backend/eslint.config.js` - ESLint設定（Flat Config形式、vitest.config.ts除外対応）
- `backend/.prettierrc` - Prettier設定（バックエンド用、プロジェクトルートからコピー）
- `.prettierrc` - Prettier設定（プロジェクトルート）
- `.husky/` - Git フック設定ディレクトリ
- `backend/Dockerfile.dev` - 開発環境用Dockerイメージ
- `backend/docker-entrypoint.sh` - Docker起動時の依存関係チェックスクリプト
- `.railway/railway.ts` - Railway デプロイ設定（IaC。frontend と共用）

## データベース・キャッシュ

### PostgreSQL

- **バージョン**: PostgreSQL 15 (Alpine)
- **用途**: メインデータストア
- **接続方式**: pgクライアントライブラリ経由
- **ヘルスチェック**: `pg_isready`コマンド

### Redis

- **バージョン**: Redis 7 (Alpine)
- **用途**: 権限と利用者の状態のキャッシュ、2FA 待ちの資格、回数制限のストア、異常の検知の計数・通知の抑止・通知の総数の上限と溢れ分、ジョブキュー（メールの送信と定期処理）
- **接続方式**: ioredisクライアントライブラリ経由。キャッシュとジョブキューはどちらも `REDIS_URL`（認証情報を含む）で同じ Redis へ接続する
- **障害時**: 2FA 待ちの資格は Redis に届かなければ発行も照会もせず 503 を返す（2FA を素通りさせない）。回数制限はプロセス内のメモリのストアへ退避し、キャッシュは DB から読み、異常の検知は計数を捨てて警告ログを残す
- **ヘルスチェック**: `redis-cli ping`コマンド

### ジョブキュー（Bull）

- **メールの送信**: キュー `email-queue`（`backend/src/services/email.service.ts` の `createEmailQueue()`）。完了したジョブは中身ごと消し、再試行を使い切った失敗はトークンを含まない形で記録してから消す
- **定期処理**: キュー `scheduled-jobs`（`backend/src/jobs/scheduled-job-runner.ts`）に Bull の繰り返しジョブ（cron、Asia/Tokyo）として登録し、同じプロセスで実行する。起動のたびにジョブ名を識別子として登録し直す。試験の実行環境（NODE_ENV=test）では登録しない。定義は次の 8 つ
  - `expired-token-cleanup`（毎時 15 分）: 使用済み・期限切れの招待・リセット・リフレッシュのトークンの消去
  - `failed-email-job-cleanup`（毎時 45 分）: メールキューの失敗のジョブの掃除
  - `inactive-user-deactivation`（毎日 03:00）: 90 日使われていない利用者の自動無効化
  - `soft-deleted-project-purge`（毎日 03:30）: 論理削除から 90 日を過ぎたプロジェクトの、関連データとストレージのファイルを含む完全削除（1 回最大 20 件。監査ログに記録）。失敗したプロジェクトは次の回から後ろへ回し、5 回続けて失敗したら対象から外して全てのシステム管理者へ知らせる（外したものは `npm run project:purge-requeue -- --project-id <ID>` で対象に戻す）
  - `soft-deleted-trading-partner-erase`（毎日 03:45）: 論理削除から 90 日を過ぎた取引先の個人情報を空にする（1 件の失敗では止まらず、次の回でやり直す）
  - `audit-log-archive`（毎月 1 日 04:00）: 13 か月を過ぎた監査ログの暗号化したアーカイブと、8 年を過ぎたアーカイブの消去
  - `security-anomaly-overflow-summary`（10 分ごと）: 異常の通知の総数の上限で送らなかった通知（溢れ分）が残り、上限の時間窓が明けていれば、要約を全システム管理者へ 1 通送る
  - `external-app-maintenance`（毎時 20 分。`backend/src/jobs/external-app-maintenance.job.ts`）: 外部アプリの接続のうち未使用 30 日・同意から 90 日を過ぎたものと、許可の一覧（`OAUTH_ALLOWED_CLIENTS`）から外れたアプリのものを終了し、期限切れの認可サーバーの保存データと接続の無い Grant を消す（1 件ずつ別のトランザクション。失敗があれば全段の後に投げて Bull の再試行に任せる）。許可の一覧の照合は起動時にも `backend/src/index.ts` から 1 回行う（試験の実行環境でも行い、失敗で起動を止めない）

### 接続障害への耐性（backend 全体に効く規約）

DB 接続の障害は、層ごとに次の形で扱う。個々のサービス・ルートに独自の再試行や状態コードの変換を書かない。

- **接続の取得だけを再試行する**: `backend/src/db.ts` の `RetryingPool`（`pg.Pool` の派生）を `PrismaPg` へ渡し、接続の確立がタイムアウトしたとき（`ETIMEDOUT`・pg-pool のタイムアウト文言）に限って再試行する。間隔は `dbConnectRetryDelaysMs()`（`backend/src/utils/db-connect-budget.ts`）が 1000 × 2^(n−1) ms で求める。回数は `DATABASE_RETRY_COUNT`（既定 3、0〜10）、1 回の試行の上限は `DATABASE_CONNECTION_TIMEOUT`（既定 5000ms）で、検証は `backend/src/config/env.ts` の解析関数に一本化する。SQL の実行は再試行しない（送信前に失敗した接続だけを対象にするため、書き込みが二重にならない）
- **接続のタイムアウトは 503**: 判定は `backend/src/utils/db-connection-timeout.ts` の `isDatabaseConnectionTimeout()`（再試行を使い切った pg-pool のタイムアウトと Prisma の P1008）ひとつに置く。エラーハンドラー（`backend/src/middleware/errorHandler.middleware.ts`）は Prisma の既知のエラーの分岐より**前**でこれを判定し、503 の Problem Details を返す（P1008 を 400「Database Error」にしない）
- **サービスは接続のタイムアウトを飲み込まない**: DB 例外を `DATABASE_ERROR` などの Result へ変える catch の先頭で `rethrowIfDatabaseConnectionTimeout()` を呼び、ルートの `next(error)` からエラーハンドラーの 503 へ届ける。それ以外の DB 例外の扱いは変えない
- **対話型トランザクションは接続の予算を待つ**: 認証系のサービスの `$transaction(async (tx) => …)` には `connectBudgetTransactionOptions()` を渡す。`maxWait` を「再試行の予算 + Prisma の既定 2000ms」にし、開始の待ちが先に切れて原因を持たない P2028 になるのを避ける
- **権限の確認も同じ経路へ**: `backend/src/middleware/authorize.middleware.ts` の `requirePermission()` は、接続のタイムアウトを自前の 500 にせず `next(error)` でエラーハンドラーの 503 へ渡す。権限の取得は `getSharedRBACService()`（`backend/src/services/rbac.service.ts`）が返す共有の `RBACService` を使い、Redis の権限キャッシュとロール・権限の変更時の無効化が同じインスタンスを読み書きする。Redis が `ready` でないときはキャッシュを使わず DB から取得する。無効化の側も同じく、`ready` でないときはコマンドを送らず（ioredis のオフラインキューで変更の API の応答を待たせないため）`err` キー付きの警告ログを残して続行し、残ったエントリはキャッシュの TTL（15 分）で消える。無効化はキャッシュの削除とユーザーごとの世代の `INCR` を不可分に行い、権限の確認は DB を読む前に読んだ世代が書き込みの時点で変わっていないときだけキャッシュへ書き込む（無効化の後に古い権限を書き戻さない）。コミット後の処理では無効化をアラートの送信より先に行い、アラートの失敗はコミット済みの変更を失敗にしない（タスク37.2）
- **ログのキーは `err`**: Error をログへ載せるときは pino の `err` キーを使う（`logger.error({ err: error, … }, …)`）。`backend/src/utils/logger.ts` のシリアライザは `err` にだけ効き、`error` などの別のキーに載せた Error は本番の JSON で `{}` になり message と stack が失われる

## 単体テスト

### 技術スタック

- **テストフレームワーク**: Vitest 4.1.10
- **Backend**: supertest (APIテスト) + Vitest
- **Frontend**: React Testing Library + jsdom + Vitest
- **モック**: Vitest標準モック機能（vi.fn(), vi.mock()）
- **カバレッジ**: Vitest Coverage (v8プロバイダー)
- **UIツール**: Vitest UI

### Backend単体テスト

**主要な依存関係:**
- `vitest` ^4.0.6 - テストランナー
- `supertest` ^7.1.4 - HTTPアサーション
- `@vitest/ui` ^4.0.8 - 対話的UIツール
- `@vitest/coverage-v8` ^4.0.18 - カバレッジツール（V8プロバイダー）

**設定ファイル:**
- `backend/vitest.config.ts` - Node.js環境設定、カバレッジ閾値設定
- `backend/vitest.setup.ts` - グローバルセットアップ

**カバレッジ閾値（2025-11-11更新）:**
```typescript
coverage: {
  thresholds: {
    statements: 80,  // 現在: 89.46%
    branches: 80,    // 現在: 80.00% ✅達成
    functions: 80,   // 現在: 93.43%
    lines: 80        // 現在: 89.42%
  }
}
```

**テスト構成:**

テストは `backend/src/__tests__/` 以下に置く。**区分（ディレクトリ）の列挙は網羅**であり、
実体との一致は `npm run check:steering-test-tree` が検査する（印で囲まれていない列挙は代表例）。

<!-- steering:test-dirs backend/src/__tests__ -->
- `unit/` - 単体テスト（外部依存はモック。既定の `test:unit` が走らせる範囲）
- `integration/` - 統合テスト（PostgreSQL・Redis を実際に起動して確かめる）
<!-- /steering:test-dirs -->

<!-- steering:test-dirs backend/src/__tests__/unit -->
- `unit/config/` - 設定テスト（環境変数バリデーション、ストレージ設定、セキュリティ定数）
- `unit/connector/` - Claude 用のリモート MCP コネクタのテスト（要求ごとのサーバー、結果の予算、操作のエラー、注釈の要約、写真の縮小、各操作の単体）
- `unit/docs/` - OpenAPI 仕様生成のテスト
- `unit/errors/` - カスタムエラークラスのテスト（機能ごとのエラー型を含む）
- `unit/jobs/` - 定期処理のテスト（実行基盤、期限切れのトークンの消去、失敗したメールのジョブの掃除、利用者の自動無効化、監査ログのアーカイブ、異常の通知の溢れ分の要約）
- `unit/middleware/` - ミドルウェアのテスト（認証、認可、検証、CSRF、レート制限、ロガー、アップロード）
- `unit/models/` - Prisma のモデル・マイグレーションのテスト
- `unit/oauth/` - 外部アプリの認可サーバーのテスト（許可したアプリの一覧、認可サーバーの設定、保存データの受け口）
- `unit/routes/` - ルートのテスト（supertest で HTTP 経路を通す）
- `unit/schemas/` - Zod バリデーションスキーマのテスト
- `unit/scripts/` - 運用スクリプトのテスト（バックフィル、鍵生成、利用者の再有効化、2FA の暗号化鍵の入れ替えの後始末）
- `unit/services/` - サービス層のテスト
- `unit/types/` - 型定義まわりのテスト
- `unit/utils/` - ユーティリティのテスト
<!-- /steering:test-dirs -->

`unit/` 直下には、どの区分にも属さないテストもある。

- `unit/app.test.ts` - Express アプリケーション
- `unit/health.test.ts` - ヘルスチェック

**代表例**（網羅ではない。全件は各区分のディレクトリを見ること）:

- `unit/errors/ApiError.test.ts` - カスタムAPIエラークラス
- `unit/middleware/errorHandler.test.ts` - エラーハンドリング（Zod、Prisma、一般エラー）
- `unit/middleware/httpsRedirect.test.ts` - HTTPS強制リダイレクトとHSTSヘッダー
- `unit/middleware/validate.test.ts` - Zodバリデーション（body/query/params）
- `unit/middleware/authenticate.middleware.test.ts` - JWT認証ミドルウェア
- `unit/middleware/authorize.middleware.test.ts` - 権限チェックミドルウェア
- `unit/middleware/RedisRateLimitStore.test.ts` - Redisレート制限ストア（カバレッジ100%）
- `unit/middleware/rateLimit.test.ts` - レート制限ミドルウェア
- `unit/middleware/logger.test.ts` - HTTPロガーミドルウェア
- `unit/routes/admin.routes.test.ts` - 管理者用ルート（ログレベル動的変更）
- `unit/routes/jwks.routes.test.ts` - JWKS公開鍵配信エンドポイント（カバレッジ100%）
- `unit/services/auth.service.test.ts` - 認証統合サービス
- `unit/services/token.service.test.ts` - JWTトークン管理（EdDSA署名）
- `unit/services/session.service.test.ts` - セッション管理
- `unit/services/invitation.service.test.ts` - 招待制登録
- `unit/services/password.service.test.ts` - パスワード管理
- `unit/services/two-factor.service.test.ts` - 2FA管理（TOTP + バックアップコード）
- `unit/services/role.service.test.ts` - ロール管理
- `unit/services/permission.service.test.ts` - 権限管理
- `unit/services/role-permission.service.test.ts` - ロール権限紐付け
- `unit/services/user-role.service.test.ts` - ユーザーロール管理
- `unit/services/rbac.service.test.ts` - RBAC統合サービス
- `unit/services/audit-log.service.test.ts` - 監査ログ
- `unit/services/audit-log-archive.service.test.ts` - ログアーカイブ
- `unit/services/email.service.test.ts` - メール送信（Bull非同期キュー）
- `unit/services/project.service.test.ts` - プロジェクト管理
- `unit/services/project-status.service.test.ts` - プロジェクトステータス遷移
- `unit/utils/sentry.test.ts` - Sentryユーティリティ（カバレッジ94.11%）
- `unit/config/env.test.ts` - 環境変数バリデーション
- `backend/src/app.ts` - テスト用にindex.tsから分離したExpressアプリ

**件数について:** steering にテストの件数・ファイル数は書かない。数える手段だけを書く。件数を書くと
記録した瞬間から陳腐化し、しかも正しい数と古い数が見た目で区別できなくなる（タスク 115.200）。

backend では**数える手段が一つではない**。タスク 115.216 が統合検証を既定の実行から構成として
外したため、`npm --prefix backend run test` の出力は**既定側の数であって全部の数ではない**。
既定側は `npm --prefix backend run test`、統合検証は `npm --prefix backend run test:integration`、
両方を合わせた数は `npm --prefix backend run test:all` の出力で数える（タスク 115.243）。

**実行方法:**
```bash
# 既定の実行。src/ 配下の検証ファイルのうち統合検証を除いたものを回す
npm --prefix backend run test
# 統合検証だけを回す（実データベースと実 Redis を要する。test compose を先に起動しておく）
npm --prefix backend run test:integration
# 既定 → 統合の順に両方を回す
npm --prefix backend run test:all
npm --prefix backend run test:watch  # ウォッチモード（選ぶ範囲は既定の実行と同じ）
npm --prefix backend run test:ui     # UIモード（選ぶ範囲は既定の実行と同じ）
npm --prefix backend run test:coverage  # カバレッジレポート（閾値チェック付き。選ぶ範囲は既定の実行と同じ）
npm --prefix backend run test:integration:coverage  # 統合検証のカバレッジ
npm --prefix backend run test:unit   # src/__tests__/unit/ 配下だけを回す
npm --prefix backend run test:unit:coverage  # 同じ範囲のカバレッジ
npm --prefix backend run coverage:check  # 直前のカバレッジ実行が残した結果を読み、低カバレッジのファイルを段階別に報告する
```

`test:all` は既定側と統合側を**逐次に**回す。**既定側が落ちても統合側は走り**、どちらかが落ちれば
終了コードは非零になる（タスク 115.245）。`&&` で繋いでいた頃は既定側が落ちた時点で統合側が
一度も走らず、上で `test:all` に与えている「両方を合わせた数を数える手段」という役目を果たせなかった。
連結の実体は `backend/scripts/run-all-tests.sh` にあり、`test:all` はそれを呼ぶだけである
（`package.json` に直接書くと `$?` を受ける変数が `npm run check:dead-script-env` に
死んだ環境変数と誤判定される。理由は当該スクリプトの冒頭に記した）。
この連結は `backend/src/__tests__/unit/config/test-all-script-connective.test.ts` が実行して固定する
（`package.json` の文字列をそのまま `sh -c` へ渡し、`vitest` の代役でどちらが呼ばれたかと
終了コードを観測する。既定側だけが落ちる場合・統合側だけが落ちる場合・両方が落ちる場合・
両方が通る場合の四通りを当てる）。

**カバレッジ改善履歴:**
- 2025-11-03: Statements 79.6%→92.64%, Branches 69.5%→86.7%, Functions 76.59%→88.67%, Lines 80.47%→92.83%
- **2025-11-11: Branches 78.79%→80.00% ✅目標達成**（email.service、jwks.routes、auth.service、two-factor.service等のブランチテスト追加）

**型安全性のベストプラクティス:**
- Vitest MockとExpress型の互換性: `as unknown as Type` パターンを使用
- すべての型アサーションに説明コメントを追加
- ZodIssue型対応: `as unknown as ZodIssue` で新バージョンのZod型に対応
- NextFunction型: `vi.fn() as unknown as NextFunction` で適切に型付け
- process.env操作: テスト環境でのみ `eslint-disable` コメント付きで許可

### Frontend単体テスト

**主要な依存関係:**
- `vitest` ^4.1.0 - テストランナー
- `@testing-library/react` ^16.3.0 - Reactコンポーネントテスト
- `@testing-library/jest-dom` ^6.9.1 - DOMマッチャー
- `@testing-library/user-event` ^14.6.1 - ユーザーイベントシミュレーション
- `jsdom` ^28.0.0 - ブラウザ環境エミュレーション
- `@vitest/ui` ^4.1.0 - 対話的UIツール

**設定ファイル:**
- `frontend/vitest.config.ts` - jsdom環境、React プラグイン設定
- `frontend/vitest.setup.ts` - @testing-library/jest-dom グローバルセットアップ

**テスト構成:**

frontend のテストは二方式が併存する。`frontend/src/__tests__/` にまとめる方式と、
対象の隣へ併置する方式（`components/quantity-table/*.test.tsx` など）である。
**`frontend/src/__tests__/` 直下の区分の列挙は網羅**であり、`npm run check:steering-test-tree`
が実体との一致を検査する（併置分は対象外。印で囲まれていない列挙は代表例）。

<!-- steering:test-dirs frontend/src/__tests__ -->
- `accessibility/` - アクセシビリティテスト
- `api/` - APIクライアントテスト
- `components/` - Reactコンポーネントテスト
- `contexts/` - Context Provider のテスト
- `hooks/` - カスタムフックのテスト
- `integration/` - 画面をまたぐ結合テスト
- `pages/` - ページコンポーネントのテスト
- `performance/` - 描画性能のテスト
- `routes/` - ルーティングのテスト
- `services/` - サービス層のテスト
- `site-surveys/` - 現場調査機能のテスト
- `types/` - 型定義まわりのテスト
- `utils/` - ユーティリティのテスト
<!-- /steering:test-dirs -->

`__tests__/helpers/` はテスト補助であってテストを含まないため、上の区分には入らない。
`__tests__/` 直下には、どの区分にも属さないテストもある。

- `__tests__/App.test.tsx` - ルートコンポーネント
- `__tests__/formatters.test.ts` - 表示整形ユーティリティ

**代表例**（網羅ではない）:

- `__tests__/api/client.test.ts` - APIクライアント（fetch、エラーハンドリング）
- `__tests__/components/ErrorBoundary.test.tsx` - エラーバウンダリコンポーネント

**実行方法:**
```bash
npm --prefix frontend run test        # 全テスト実行（frontend には既定の実行から外す検証区分が無い）
npm --prefix frontend run test:watch  # ウォッチモード
npm --prefix frontend run test:ui     # UIモード
npm --prefix frontend run test:coverage  # カバレッジレポート
npm --prefix frontend run coverage:check  # 直前のカバレッジ実行が残した結果を読み、低カバレッジのファイルを段階別に報告する
```

**テストカバレッジ:**
- APIクライアントテスト（client.test.ts）
- Reactコンポーネントテスト（ErrorBoundary.test.tsx、LoginForm.test.tsx、RegisterForm.test.tsx等）
- 認証フローテスト、フォームバリデーションテスト（パスワード複雑性含む）
- 件数は `npm --prefix frontend run test` の出力で数える（steering には書かない）

**型安全性のベストプラクティス:**
- `global.fetch` → `globalThis.fetch`: ブラウザ環境の適切な名前空間を使用
- `import.meta.env.DEV`: 型を `boolean` に統一（`string | undefined` から変更）
- `useRef<T | undefined>(undefined)`: 明示的な undefined 初期値で型エラーを解消
- IntersectionObserver: entry null チェックを追加してランタイム安全性を向上
- useEffect cleanup: 明示的な `return undefined` でTypeScript型エラーを解消

### なぜVitestを選択したか

- **ES Modulesネイティブサポート**: Jest の実験的ESMサポートよりも安定
- **Viteとの統合**: フロントエンドがViteを使用しているため、一貫性のある設定
- **高速実行**: Viteのトランスフォーム機能を活用した高速テスト
- **TypeScriptファーストサポート**: 追加設定不要でTypeScript実行可能
- **統一されたテスト環境**: Backend/Frontend両方で同じツールチェーン

## E2Eテスト

### 技術スタック

- **言語**: TypeScript 5.9.3
- **テストフレームワーク**: Playwright 1.62.0
- **ブラウザ**: Chromium (Playwright管理)
- **テスト構成**: カテゴリ分け（api, ui, integration）
- **レポート**: HTML形式、タイムスタンプ付きディレクトリ管理

### 主要な依存関係

- `@playwright/test` ^1.62.0 - E2Eテストフレームワーク
- `typescript` ^5.9.3 - TypeScriptコンパイラ
- `@types/node` ^25.6.0 - Node.js型定義
- `@typescript-eslint/eslint-plugin` ^8.60.1 - TypeScript ESLintプラグイン
- `@typescript-eslint/parser` ^8.63.0 - TypeScript ESLintパーサー
- `@prisma/client` ^7.8.0 - Prisma Client（テストデータ生成、ルートpackage.json経由でbackendと共有）
- `prisma` ^7.8.0 - Prisma CLI（スキーマ管理、ルートpackage.json経由）
- `eslint` ^10.5.0 - ルートワークスペースのコード品質チェック。**注**: frontend/backend は eslint-plugin-react 系の ESLint 10 非互換のため意図的に ESLint 9 系（Flat Config）を維持しており、ルートのみ ESLint 10 系へ追従している
- `cross-env` ^10.1.0 - クロスプラットフォーム環境変数設定
- `exceljs` ^4.4.0 - E2Eでエクスポート済み.xlsxを読み取り検証（内訳書CRUD等のExcel出力アサーション用。生成側はfrontendのxlsx/SheetJS）
- Chromium - Playwright経由で自動インストール

### 設定ファイル

- `tsconfig.json` - TypeScript設定（E2Eテスト用、Incremental Build有効）
- `playwright.config.ts` - Playwright設定（WSL2最適化、タイムスタンプ機能）
- `package.json` - E2Eテスト用依存関係とスクリプト
- `.github/workflows/ci.yml` - CI/CDワークフロー（`Integration & E2E Tests` ジョブでE2Eを実行）

### テストカテゴリ

`e2e/specs/` のカテゴリ（ディレクトリ）の**網羅列挙は `.kiro/steering/structure.md` の
`e2e/` 節「テストカテゴリ」にある**。網羅の権威は根ごとに一箇所だけに置く規約であり、
二箇所に置くと互いに食い違う（`npm run check:steering-test-tree` が重複を失敗にする）。

`e2e/specs/` 直下には、どのカテゴリにも属さない機能横断のスペックも数件ある
（例: `project-execution-budget-navigation.spec.ts`）。

**テストヘルパーの代表例**（網羅ではない。全件は `e2e/helpers/` を見ること）:

- `wait-helpers.ts` - CI環境対応の待機ヘルパー（`getTimeout()`パターン）
- `auth-actions.ts` - 認証アクション（ログイン、ログアウト、2FA）
- `browser.ts` - Claude Code統合ブラウザ操作
- `test-users.ts` - テストユーザー定義
- `screenshot.ts` - スクリーンショットヘルパー
- `preconditions.ts` - 事前条件の生成（各機能の `*-preconditions.ts` が実体を持つ）

### タイムスタンプ機能

テスト実行時、結果は自動的にタイムスタンプ付きディレクトリに保存されます：

```
playwright-report/
└── YYYY-MM-DD_HH-MM-SS-MMMZ/
    └── index.html

test-results/
└── YYYY-MM-DD_HH-MM-SS-MMMZ/
    ├── screenshots/  # 失敗時のスクリーンショット
    └── videos/       # 失敗時のビデオ
```

### CI環境対応の待機パターン

E2Eテストでは、CI環境での安定性を確保するため、`e2e/helpers/wait-helpers.ts`の待機ヘルパーを使用します。

**主要パターン:**

- **`getTimeout(baseMs)`**: CI環境では自動的にタイムアウトを2倍に延長
- **`waitForPageStable(page)`**: ネットワークアイドルまで待機
- **`waitForAuthState(page)`**: 認証状態確立をリトライ付きで待機
- **`waitForElementWithRetry(page, locator)`**: 要素表示をリトライ付きで待機
- **`waitForApiResponse(page, action, urlPattern)`**: APIレスポンス待機付きアクション実行

**playwright.config.ts のCI対応:**
- タイムアウト: CI環境では2倍に延長（120秒 / 60秒）
- リトライ: CI環境では3回 / ローカルでは1回
- `failOnFlakyTests: true`: 再試行でだけ回復した実行（flaky）も総合判定を失敗にする。再試行は「緑にする」ためではなく「何回中何回落ちたか」を記録するために置く。`test.fail()` の期待された失敗は flaky に数えない
- actionTimeout: CI 30秒 / ローカル 15秒
- expectタイムアウト: CI 20秒 / ローカル 10秒

**入力の取りこぼしへの対処:** 前提操作の入力（道具の釦のタップなど）が状態に結び付かなかったときは、テスト全体の再試行に頼らず、その操作の内側で `expect(...).toPass()` を使い、**状態が変わっていないときに限って**入力し直す（例: `site-survey-annotation-mobile.spec.ts` の `tapToolUntilPressed`。押下状態が偽のときだけタップし直すため、選択済みの道具を再び押してパネルを開閉させない）。入力し直しても状態が変わらなければ失敗させ、取りこぼしを疑った根拠（失敗時の画面、製品側の経路の確認、再現の有無）をヘルパーのコメントに残す。

**例:**
```typescript
import { getTimeout, waitForAuthState } from '../helpers/wait-helpers';

// CI環境対応のタイムアウト設定
await page.waitForURL(/\/dashboard/, { timeout: getTimeout(15000) });

// 認証状態の確立を待機（リトライ付き）
const authEstablished = await waitForAuthState(page);

// ネットワーク通信完了を待機
await page.waitForLoadState('networkidle', { timeout: getTimeout(15000) });
```

**注意:** `page.waitForTimeout()` の使用は避け、明示的な条件に基づく待機を使用してください。

### Claude Code統合

`e2e/helpers/browser.ts`により、Claude Codeから直接ブラウザ操作が可能：

```bash
# スクリーンショット撮影
npx tsx e2e/helpers/browser.ts screenshot http://localhost:5173 screenshot.png

# ページ情報取得
npx tsx e2e/helpers/browser.ts info http://localhost:5173

# APIテスト
npx tsx e2e/helpers/browser.ts api http://localhost:3000/health
```

**本節が `.kiro/steering/` における起動コマンドの権威である**（タスク 115.287）。
`.kiro/steering/structure.md` は同じ起動を書き写さず、本節を読み出す手段だけを持つ。

**実行器が `tsx` である根拠（実際に叩いて確かめた。コミット `3e670d6a`、2026-09-05 に
リポジトリルートで実測）:**

- `npx tsx e2e/helpers/browser.ts info http://localhost:5173` はヘルパーの本体まで届く
  （開発サーバが起動していない状態では `page.goto` の `ERR_CONNECTION_REFUSED` を報告して
  終了コード 0。読み込み自体は成功している）。引数を与えない起動は使い方を印字して
  終了コード 1 を返し、ブラウザは起動しない
- 同じ引数の `npx ts-node …` は**ヘルパーの本体へ入る前に落ちる**——リポジトリルートの
  `package.json` は `"type": "module"` であり、`ts-node` は ESM の変換を挟まないため
  `import { chromium, LaunchOptions, BrowserContextOptions }` の型のみの取り込みが
  構文エラー（SyntaxError） になる（終了コード 1）。使い方の一行も出ない
- `ts-node` はルートの `node_modules/.bin/` に無く、`backend/package.json` の
  devDependency にしかない。**それでも `npx` は失敗しない**——レジストリまたは `npx` の
  取得済みの控えから解決して起動してしまうため、「コマンドが見つからない」形の分かりやすい
  失敗にはならず、上の 構文エラー（SyntaxError） として現れる

## 開発環境

### Claude Code設定

`.claude/CLAUDE.md` ファイルに、プロジェクト固有のAI運用ルールを定義しています：

- **AI運用7原則**: ベストプラクティス準拠、ファイル分割読み込み、テスト単位実行、長時間待機時のコンテキスト節約、ユーザー主導、ルール厳守、チャット冒頭での原則表示
  - 第1原則: AIは必ず関連技術のベストプラクティスに準拠
  - 第2原則: AIはツールであり決定権は常にユーザーにある。指示された通りに実行
  - 第3原則: AIはテストコードを作成する場合は前提条件でテストを自動的に無効化する構成としてはならない
  - 第4原則: AIは自らテスト結果を検証する場合、要件を満たしているかを基準とする
  - 第5原則: AIはテスト実行完了まで長時間待機する場合、コンテキストの節約に努める
  - 第6原則: ルールを歪曲・解釈変更せず、最上位命令として絶対的に遵守
  - 第7原則: 全てのチャットの冒頭にこの7原則を逐語的に必ず画面出力してから対応
- **言語設定**: 日本語、UTF-8
- **対話ルール**: ベストプラクティスに則った作業計画の報告と承認プロセス

このファイルは `/CLAUDE.md`（cc-sdd管理）とは分離されており、開発プロセス設定とAI対話ルールを明確に区別しています。

### Docker開発環境パターン

ArchiTrackでは、開発環境の一貫性と再現性を確保するため、マルチファイルDocker Compose構成を採用しています。

#### Docker Composeファイル構成

```
docker-compose.yml       # 基本サービス定義（環境非依存）
docker-compose.dev.yml   # 開発環境オーバーライド
docker-compose.test.yml  # テスト環境オーバーライド（ポートオフセット、nginx本番イメージ）
docker-compose.debug.yml # デバッグオーバーライド（Node.js inspector）
docker-compose.ci.yml    # CI環境オーバーライド（nginx本番イメージ）
.env.dev                 # 開発環境変数
.env.test                # テスト環境変数
```

**環境分離パターン:**
- **ベースファイル + オーバーライド方式**: 共通設定をbase、環境固有設定をoverlay
- **ポートオフセット方式**: テスト環境は+100/+1オフセットで同時実行可能
- **tmpfs使用**: テスト環境はデータを永続化せずクリーンな状態を維持
- **Dev/prod parity**: テスト/CI環境のフロントエンドは本番Dockerfile（nginx）でビルド・配信し、本番固有の問題（MIMEタイプ、SPA routing、静的ファイル配信等）を早期検出

#### エントリポイントスクリプトパターン

各サービス（backend/frontend）は専用のエントリポイントスクリプトを持ち、起動時の依存関係を自動管理します：

**フロントエンド (`frontend/docker-entrypoint.sh`):**
- アーキテクチャ固有モジュール（`@rollup/rollup-linux-${arch}-gnu`）のチェック
- 不足している場合のみ必要なモジュールを再インストール
- 起動時間の最適化（45-60秒 → 10-15秒）

**バックエンド (`backend/docker-entrypoint.sh`):**
- **実行時の依存再インストール（ハッシュゲート付き`npm ci`）は dev/test 環境限定**（`NODE_ENV`で分岐）: dev/testはソースと`node_modules`をボリュームマウントするためホスト側`package*.json`変更の起動時取り込みが必要。本番はDockerfileで`npm ci --omit=dev`し`node_modules`を`node`ユーザー所有で焼き込み済みのため、起動時再インストールは行わずイメージ同梱依存を信頼する
  - **背景**: 本番でハッシュゲートが`npm ci`を起動すると、Railway永続ボリューム上のroot所有`node_modules`を`node`ユーザーが置換できずEACCES（unlink拒否）で失敗→`set -e`によりentrypointがexec前に終了→サーバが待受せずHealthcheck失敗のクラッシュループに陥る。依存bumpで`package-lock.json`が変わった瞬間のみ顕在化していた
- **sharpネイティブバイナリの自己修復**: 上記ハッシュゲートは`node_modules`実体の健全性までは検証しないため、永続ボリューム上の`node_modules`が陳腐化し実行プラットフォーム向けの`libvips`（musl）を欠くとsharpロードが失敗し、ストレージサービス初期化失敗→画像アップロードが503となる。そのため**全環境で**起動毎にロード可否を検証し、不可なら`npm install --no-save sharp`で現在のプラットフォーム向けに再解決して修復する（lockfileは変更しない）。**修復失敗は非致命扱い**とし、修復不能時もアプリ起動を継続する（アプリは`index.ts`でstorage/sharp初期化失敗時も起動継続する設計のため、ここでクラッシュさせるとHealthcheck失敗・クラッシュループの原因になる）

#### npm版固定パターン（ビルド決定性）

全Dockerfile（backend/frontend、build/dev）は版を固定した`corepack`を入れて（Node 25 以降は同梱されない）`corepack enable npm`で`package.json`の`packageManager`フィールドに宣言したnpmへ固定する：

- **背景**: Nodeイメージ同梱のnpmはoptional依存（`canvas`等）の解決ロジックがnpm版で異なり、別版npmで生成した`package-lock.json`を不整合（EUSAGE）として拒否し`npm ci`が失敗する
- **方針**: lockfileを生成したnpmと同一版をビルドでも使うことで`npm ci`を決定的にする（現在は`npm@11.6.2`を両プロジェクトで固定）
- **適用範囲**: ローカルDocker / CI / Railwayデプロイ全てで同一挙動を保証
- **実行段**: backendの本番イメージは`COREPACK_HOME`を共有の場所にして`corepack install`でnpmを含める。起動時にregistryから取得しない（既定の場所はrootのホームで、実行ユーザーの`node`から使えない）

#### デバッグサポート

Node.js inspectorモードによるVSCodeデバッグ統合：
- **docker-compose.debug.yml**: `npm run dev:debug`コマンドに切り替え
- **デバッガーポート**: 開発環境9229、テスト環境9230
- **VSCode設定**: `.vscode/launch.json`の"Attach to Docker Backend"設定を使用

#### 初期管理者アカウント

データベースシード時の初期管理者アカウント設定：
- 環境変数で設定可能: `INITIAL_ADMIN_EMAIL`, `INITIAL_ADMIN_PASSWORD`, `INITIAL_ADMIN_DISPLAY_NAME`
- デフォルト値あり、本番環境では必ず変更

#### ヘルスチェック設定

全サービスにヘルスチェックを実装し、依存関係の起動順序を保証：

- **PostgreSQL**: `pg_isready`コマンドで接続可能性を確認
- **Redis**: `redis-cli ping`でサービス状態を確認
- **Backend**: `curl http://localhost:3000/health`でAPIの準備状態を確認
- **Frontend**: 開発環境では`curl http://localhost:5173`でViteサーバーの起動を確認（`start_period: 45s`）、テスト/CI環境では`wget http://127.0.0.1:80`でnginxの起動を確認（`start_period: 10s`）

#### 名前付きボリュームパターン

`node_modules`は名前付きボリュームとしてマウントし、ホストとコンテナ間のパーミッション問題を回避：

```yaml
volumes:
  - ./frontend:/app
  - frontend_node_modules:/app/node_modules
```

#### ホストユーザーパターン

ファイルパーミッション問題回避のため、コンテナはホストユーザーとして実行：
```yaml
user: "${UID:-1000}:${GID:-1000}"
```

### 必須ツール

- **Node.js 26以上**: バックエンド・フロントエンドの実行環境（engines: >=26.0.0）
- **Docker & Docker Compose**: コンテナ化開発環境（コンテナ環境では::（IPv4・IPv6 のデュアルスタック）でリスンして外部アクセスを許可）
- **Git**: バージョン管理
- **Claude Code**: AI支援開発環境
- **Chromium（システム依存関係）**: E2Eテスト（Playwright）の実行に必要
- **jq**: JSONパーサー（Claude Codeのカスタムフック実行に必要）
- **テキストエディタ/IDE**: VS Code推奨

### 推奨ツール

- **GitHub CLI (gh)**: PRやイシュー管理
- **Railway CLI**: デプロイメント管理
- **PostgreSQL クライアント**: データベース管理（TablePlus、pgAdmin等）
- **Redis クライアント**: キャッシュ確認（RedisInsight等）

## よく使うコマンド

### Docker Compose による起動（推奨）

ArchiTrackでは、**開発環境**と**テスト環境**を分離した複数ファイル構成を採用しています。

#### 環境構成

| 環境 | 用途 | データベース | ポート（Backend/Frontend/PostgreSQL/Redis） |
|------|------|-------------|-------------------------------------------|
| 開発環境 | 手動テスト・画面打鍵 | architrack_dev | 3000/5173/5432/6379 |
| テスト環境 | 自動テスト（Unit/Integration/E2E） | architrack_test | 3100/5174/5433/6380 |
| CI環境 | GitHub Actions | architrack_test | 3000/5173/5432/6379 |
| デバッグ環境 | VSCodeデバッグ | architrack_dev | 3000/5173/5432/6379 + 9229 |

#### Docker Composeファイル構成

```
docker-compose.yml       # 基本サービス定義（環境非依存）
docker-compose.dev.yml   # 開発環境オーバーライド
docker-compose.test.yml  # テスト環境オーバーライド（ポートオフセット、nginx本番イメージ）
docker-compose.debug.yml # デバッグオーバーライド（Node.js inspector）
docker-compose.ci.yml    # CI環境オーバーライド（nginx本番イメージ）
.env.dev                 # 開発環境変数
.env.test                # テスト環境変数
```

#### 開発環境（画面打鍵用）

```bash
# npm scriptsを使用（推奨）
npm run dev:docker           # 起動（フォアグラウンド）
npm run dev:docker:build     # 再ビルドして起動
npm run dev:docker:down      # 停止
npm run dev:docker:logs      # ログ確認

# 直接コマンドを使用する場合（-p オプションでプロジェクト名を指定）
docker compose -p architrack-dev -f docker-compose.yml -f docker-compose.dev.yml --env-file .env.dev up
docker compose -p architrack-dev -f docker-compose.yml -f docker-compose.dev.yml --env-file .env.dev down
```

#### テスト環境（自動テスト用）

```bash
# npm scriptsを使用（推奨）
npm run test:docker          # 起動（バックグラウンド）
npm run test:docker:build    # 再ビルドして起動
npm run test:docker:down     # 停止（データ破棄）
npm run test:docker:logs     # ログ確認

# E2Eテスト実行
npm run test:e2e             # テスト実行
npm run test:e2e:headed      # ブラウザ表示モード
npm run test:e2e:ui          # UIモード

# 直接コマンドを使用する場合（-p オプションでプロジェクト名を指定）
docker compose -p architrack-test -f docker-compose.yml -f docker-compose.test.yml --env-file .env.test up -d
docker compose -p architrack-test -f docker-compose.yml -f docker-compose.test.yml --env-file .env.test down -v
```

#### 同時実行（開発＋テスト）

開発環境とテスト環境はポートが分離されているため、同時に起動できます：

```bash
# 開発環境を起動（ポート: 3000, 5173, 5432, 6379）
npm run dev:docker &

# テスト環境を起動（ポート: 3100, 5174, 5433, 6380）
npm run test:docker
```

#### 従来のコマンド（後方互換）

```bash
# 旧: docker-compose up（現在は開発環境として動作）
# 新: npm run dev:docker を推奨

# 特定のサービスのみ起動（開発環境）
docker compose -f docker-compose.yml -f docker-compose.dev.yml --env-file .env.dev up postgres redis
```

### プロジェクトセットアップ（個別実行時）

```bash
# フロントエンド依存関係のインストール
cd frontend && npm install

# バックエンド依存関係のインストール
cd backend && npm install

# 環境変数ファイルの作成
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
```

### 開発サーバー起動（個別実行時）

```bash
# PostgreSQLとRedisをDocker Composeで起動
docker-compose up postgres redis

# フロントエンド開発サーバー（別ターミナル）
cd frontend && npm run dev

# バックエンド開発サーバー（別ターミナル）
cd backend && npm run dev

# バックエンド本番モード起動
cd backend && npm start
```

### ビルド・リント・フォーマット

```bash
# フロントエンドビルド
cd frontend && npm run build

# フロントエンドプレビュー
cd frontend && npm run preview

# ESLint実行（フロントエンド）
cd frontend && npm run lint

# ESLint修正（フロントエンド）
cd frontend && npm run lint:fix

# Prettier実行（フロントエンド）
cd frontend && npx prettier --write "src/**/*.{js,jsx}"

# ESLint実行（バックエンド）
cd backend && npm run lint

# ESLint修正（バックエンド）
cd backend && npm run lint:fix

# Prettier実行（バックエンド）
cd backend && npx prettier --write "src/**/*.js"
```

### 単体テスト（Vitest）

```bash
# Backend単体テスト（既定の実行。統合検証は含まれない）
npm --prefix backend run test
npm --prefix backend run test:watch  # ウォッチモード
npm --prefix backend run test:ui     # UIモード
npm --prefix backend run test:coverage  # カバレッジレポート

# Backend統合検証（実データベース・実 Redis を要する。既定の実行では選ばれない）
npm --prefix backend run test:integration
# Backend の既定＋統合を続けて回す
npm --prefix backend run test:all

# Frontend単体テスト
npm --prefix frontend run test        # 全テスト実行（frontend には既定の実行から外す検証区分が無い）
npm --prefix frontend run test:watch  # ウォッチモード
npm --prefix frontend run test:ui     # UIモード
npm --prefix frontend run test:coverage  # カバレッジレポート

# Backend の既定の実行と Frontend の全件（backend の統合検証は含まれない）
npm --prefix backend run test && npm --prefix frontend run test
```

### E2Eテスト（Playwright）

```bash
# E2Eテストセットアップ（初回のみ）
npm install
sudo npx playwright install-deps chromium  # WSL2/Linuxのみ

# E2Eテスト実行（cross-envで環境変数設定）
npm run test:e2e  # DISABLE_RATE_LIMIT=true を自動設定

# UIモードで実行（対話的）
npm run test:e2e:ui

# ヘッドフルモード（ブラウザを表示）
npm run test:e2e:headed

# デバッグモード
npm run test:e2e:debug

# レポート表示（最新）
npm run test:e2e:report

# カテゴリ別実行
npx playwright test api/           # APIテストのみ
npx playwright test ui/            # UIテストのみ
npx playwright test integration/   # 統合テストのみ

# Claude Codeからブラウザ操作
npx tsx e2e/helpers/browser.ts screenshot http://localhost:5173 screenshot.png
npx tsx e2e/helpers/browser.ts info http://localhost:5173
npx tsx e2e/helpers/browser.ts api http://localhost:3000/health
```

### フロントエンド開発ツール

```bash
# Storybook起動（ポート6006）
npm --prefix frontend run storybook

# Storybookビルド（静的サイト生成）
npm --prefix frontend run build-storybook
```

### バックエンド開発ツール

```bash
# OpenAPI仕様生成
npm --prefix backend run docs:generate

# パフォーマンステスト実行
npm --prefix backend run test:perf             # ヘルスチェック
npm --prefix backend run test:perf:login       # ログイン
npm --prefix backend run test:perf:project     # プロジェクトCRUD
npm --prefix backend run test:perf:trading-partner  # 取引先CRUD
```

### Kiroスキル（スラッシュコマンド）

```bash
# ステアリングドキュメント作成・更新
/kiro-steering

# 新規作業の入口（スペックの要否・分割の判断）
/kiro-discovery [アイデア]

# 新規仕様の初期化
/kiro-spec-init [詳細な説明]

# 要件定義の生成
/kiro-spec-requirements [feature-name]

# 技術設計の作成
/kiro-spec-design [feature-name]

# 実装タスクの生成
/kiro-spec-tasks [feature-name]

# タスクの実装
/kiro-impl [feature-name] [タスク番号]

# 仕様の進捗確認
/kiro-spec-status [feature-name]

# 設計品質レビュー
/kiro-validate-design [feature-name]

# 実装ギャップ分析
/kiro-validate-gap [feature-name]

# 実装の統合検証
/kiro-validate-impl [feature-name]
```

### TypeScript開発

```bash
# Backend型チェック
npm --prefix backend run type-check

# Frontend型チェック
npm --prefix frontend run type-check

# E2E型チェック
npm run type-check

# Backendビルド
npm --prefix backend run build

# Frontend TSビルド
npm --prefix frontend run build
```

### Prisma開発

#### Prisma 7 Driver Adapter Pattern

Prisma 7では、Driver Adapter Patternを採用し、データベース接続を直接管理します:

- **`@prisma/adapter-pg`**: PostgreSQL用のDriver Adapter
- **Prisma Client出力先**: `backend/src/generated/prisma/`
- **接続管理**: `PrismaPg`アダプター経由で`pg`クライアントを使用
- **利点**: より細かい接続制御、コネクションプーリングのカスタマイズ

**スキーマ設定（prisma/schema.prisma）:**
```prisma
generator client {
  provider = "prisma-client"
  output   = "../src/generated/prisma"
}

datasource db {
  provider = "postgresql"
}
```

**クライアント初期化（db.ts）:**
```typescript
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client.js';

const connectionString = process.env.DATABASE_URL;
const adapter = new PrismaPg({ connectionString });
const prisma = new PrismaClient({ adapter });
```

#### Database Seeding

- `backend/prisma/seed.ts` - 開発環境・本番環境用のシードデータ
- Railway デプロイ時に自動実行（`docker-entrypoint.sh`経由）
- シードパターン: デフォルト管理者ユーザー、初期ロール・権限
- 本番環境では`dist/prisma/seed.js`（コンパイル済み）を使用

```bash
# Prisma Clientを生成
npm --prefix backend run prisma:generate

# マイグレーションを作成・実行（開発環境）
npm --prefix backend run prisma:migrate

# 本番環境へマイグレーション適用
npm --prefix backend run prisma:migrate:deploy

# Prisma Studio起動（データベースGUI）
npm --prefix backend run prisma:studio

# スキーマフォーマット
npm --prefix backend run prisma:format
```

#### TypeScript Incremental Build

全てのtsconfig.json（backend、frontend、E2E）でIncremental Buildを有効化しています：

```json
{
  "compilerOptions": {
    "incremental": true,
    "tsBuildInfoFile": ".tsbuildinfo"
  }
}
```

**パフォーマンス向上:**
- Backend: 1.485s → 0.800s（46%高速化）
- Frontend: 0.895s → 0.632s（29%高速化）
- E2E: 0.847s → 0.710s（16%高速化）
- **合計: 3.227s → 2.142s（34%高速化）**

**仕組み:**
- 初回実行時に`.tsbuildinfo`ファイルを生成
- 2回目以降は変更されたファイルのみ型チェック
- `.tsbuildinfo`は`.gitignore`に追加済み（ビルドキャッシュのため）

### Git操作

```bash
# ステータス確認
git status

# Gitフックの有効化（初回のみ）
git config core.hooksPath .husky

# 変更のコミット
git add .
git commit -m "feat: commit message"
# 注1: commit-msgフックがConventional Commits形式をチェック
# 注2: pre-commitフックが自動的にPrettier + ESLint + TypeScript型チェックを実行

# リモートへプッシュ
git push origin main
# 注: pre-pushフックがTypeScript型チェックとE2Eテストを実行
```

## 環境変数

### フロントエンド環境変数

```bash
# API接続先URL
VITE_API_URL=http://localhost:3000
```

テスト・CI・本番では、画面と同じオリジン（frontend の nginx）を指定し、nginx が API を backend へ中継します。frontend のコンテナ（nginx）は次の環境変数を読みます。

```bash
# API の中継先（scheme://host[:port] だけ。未設定や形の違いは起動前の検査で止まる）
BACKEND_INTERNAL_URL=http://backend:3000
# CSP の画像・接続の追加の取得先（R2 の配信元、Sentry の取り込み先など。空白区切り）
CSP_IMG_SRC_EXTRA=
CSP_CONNECT_SRC_EXTRA=
# HSTS（本番だけ設定する。空なら付けない）
NGINX_HSTS_VALUE=
```

### バックエンド環境変数

```bash
# サーバー設定
PORT=3000
NODE_ENV=development  # または production

# データベース接続
DATABASE_URL=postgresql://postgres:dev@localhost:5432/architrack_dev

# Redis接続
REDIS_URL=redis://localhost:6379

# CORS設定
FRONTEND_URL=http://localhost:5173

# レート制限（開発・テスト環境専用）
DISABLE_RATE_LIMIT=true  # 本番環境では読まない

# 信頼する中継の段数（本番で必須。true は拒否する）
TRUST_PROXY_HOPS=0
# 監査ログのアーカイブの暗号鍵（64 桁の 16 進。本番で必須）
ARCHIVE_ENCRYPTION_KEY=
# トークンの発行者・想定利用者（既定値あり）
JWT_ISSUER=architrack
JWT_AUDIENCE=architrack-api
# 異常の検知の閾値・時間窓・抑止（群ごと。既定値あり。データ出力の計数と抑止は利用者ごと）
# SECURITY_ALERT_<GROUP>_THRESHOLD / _WINDOW_SECONDS / _COOLDOWN_SECONDS
# GROUP は LOGIN_FAILED / PERMISSION_DENIED / RATE_LIMITED / SERVER_ERROR / DATA_EXPORT
# 異常の通知の総数の上限（固定の時間窓あたりの通数。超えた分は溢れ分として次の通知に添えるか要約で送る）
SECURITY_ALERT_NOTIFICATION_LIMIT=10
SECURITY_ALERT_NOTIFICATION_WINDOW_SECONDS=3600
# 外部アプリの認可（OAuth 2.1。未設定なら認可の窓口を載せない。設定したら下の全てが必要）
# OAUTH_ALLOWED_CLIENTS=[{"clientId":"<id>","clientSecret":"<32+ chars>",...}]
# OAUTH_ISSUER=https://<your-domain>
# OAUTH_RESOURCE_URL=https://<your-domain>/mcp
# OAUTH_JWKS / OAUTH_COOKIE_KEYS / OAUTH_TOKEN_HMAC_KEY（鍵。値は backend/.env.example のプレースホルダーに倣う）
# 回数制限（既定値あり）: OAUTH_RATE_LIMIT_AUTHORIZE_MAX=60 / OAUTH_RATE_LIMIT_TOKEN_MAX=300 / OAUTH_RATE_LIMIT_WINDOW_MS=60000
# EXTERNAL_APP_RATE_LIMIT_MAX=120 / EXTERNAL_APP_RATE_LIMIT_WINDOW_MS=60000
```

本番の実行環境では `ARCHIVE_ENCRYPTION_KEY`・`TRUST_PROXY_HOPS`・`REDIS_URL` のいずれかが欠けると backend は起動を止めます（`backend/src/config/runtime-mode.ts`）。

本番環境では各サービスのRailway内部URLまたは公開URLを指定します。

## ポート設定

### 環境別ポートマップ

| サービス | 開発環境 | テスト環境 | CI環境 | 本番環境 |
|---------|---------|----------|--------|---------|
| Backend | 3000 | 3100 | 3000 | Railway |
| Frontend | 5173 | 5174 | 5173 | Railway |
| PostgreSQL | 5432 | 5433 | 5432 | Railway |
| Redis | 6379 | 6380 | 6379 | Railway |
| Mailhog SMTP | 1025 | 1026 | - | - |
| Mailhog Web | 8025 | 8026 | - | - |
| nginx（本番） | - | - | - | 80/443 |

### 同時実行対応

テスト環境はポートオフセット（+100/+1）を使用しているため、開発環境と同時に起動可能です。

Railway環境では動的に割り当てられるPORTを使用します。

## CI/CD

### GitHub Actions

`.github/workflows/ci.yml` で統合CI/CDパイプラインを定義しています（CDはCIワークフロー内に統合）。

**CIワークフロー（最適化された並列実行）:**

プッシュ・PR時に自動実行されます。

**主要ジョブ — ジョブの列挙は本書へ書かない（規約 (b)。「Pre-pushフック」節と同型）:**

権威は `.github/workflows/ci.yml` であり、次の二つで読み出す（いずれもリポジトリルートで実行する）。

```bash
# 定義されているジョブ名を、ファイル内の順序のまま
awk '/^jobs:/{f=1;next} f && /^  [a-z][a-z0-9_-]*:$/{print NR": "$0}' .github/workflows/ci.yml

# CI が起動するスペック／steering の関門
grep -oE 'check:[a-z0-9-]+' .github/workflows/ci.yml | sort -u
```

一つ目が `jobs:` 以降へ範囲を絞るのは、字下げだけでは足りないためである——`grep -nE '^  [a-z][a-z0-9_-]*:$'`
を単体で当てると `on:` の下の `push:` と `pull_request:` も同じ二字下げで掛かる（値を持つ
`concurrency:` の下の `group:` は行末の `:` で落ちる）。**限界は拾い過ぎの向きへ倒してある**——
`jobs:` 以降に同じ字下げのキーが増えれば現れる。

**ジョブの構成の型（個々の名前ではなく、変わりにくい形だけを述べる）:**
- **並列の静的検査**: lint / typecheck を backend・frontend・e2e の matrix で回す
- **スペックと steering の関門**: `scripts/check-*.ts` を独立ジョブとして並列に回す
  （`structure.md` の `scripts/` 節を見よ）
- **テスト**: 単体（backend/frontend 並列、Codecov 連携）・Storybook・
  統合／E2E（順次実行。Docker Compose でサービスを起動し、失敗時にスクリーンショットと
  ビデオを artifact へ上げる）
- **セキュリティ**: npm audit（`scripts/security-audit.mjs`。本番依存は moderate 以上で失敗、許容リストのエントリは有効期限が必須）
- **定期の監査**: `.github/workflows/security-scheduled.yml` が毎日（05:23 JST）と手動で、npm audit・gitleaks（全履歴。設定は `.gitleaks.toml`）・trivy の lockfile の検査を失敗の判定に、CodeQL と trivy の設定・イメージの検査を Security タブへの報告に回す。schedule は既定のブランチ（`main`）のワークフローで動く
- **権限と固定**: `ci.yml` のトップレベルで `permissions: contents: read`。全ての `uses:` はフル SHA で固定し版をコメントに残す
- **合流点**: 全ジョブの成功を確認するゲートジョブが、後段のデプロイの前提になる

**押下前の関門と CI の関門は同一ではない。** どちらか一方だけが走らせる検査があるため、
「CI が緑＝押下前も緑」は成り立たない。差分は `structure.md` の `scripts/` 節が示す `comm` で見る。

**ワークフローの特徴:**
- **Matrix Strategy**: 並列実行による高速化
- **Concurrency設定**: 同一ワークフロー内での重複実行を自動キャンセル
- **Codecov連携**: テストカバレッジの自動アップロード・レポート
- **Fail-fast戦略**: 早期ステージでの失敗で即座に終了
- **Shift-Left原則**: 問題を早期発見し、品質を保証
- **再現可能なビルド**: `npm ci` による依存関係インストール

**CDワークフロー（Railway デプロイメント）:**

CI成功後、CIワークフロー内でデプロイジョブが実行されます（統合パイプライン構成）。

**主要ステップ:**
1. **環境変数の検査（ダミー値）**: 本物の秘密を GitHub に複製せず、実行ごとに作るダミーの値で本番の起動時の検査が求める変数の組と形を確かめる。Railway の実際の値は backend の起動時の同じ検査が確かめ、通らなければ次のデプロイの待ちが失敗する
1. **Railway CLI セットアップ**: Railway環境へのデプロイ準備（`@railway/cli` は版を固定）
2. **デプロイ実行**: staging/production環境へのデプロイ
   - `railway up --detach` は開始だけで戻るため、`scripts/railway-deploy-wait.sh` が新しいデプロイを ID で追い、Railway のヘルスチェックに合格した `SUCCESS` まで待つ（`FAILED`・`CRASHED`・置き換え・時間切れはジョブの失敗。backend・frontend を並行に待つ）。古い版に当たったヘルスチェックの合格で成功にしないため
   - Backend: Prisma Client自動生成（`npm run build`内で実行）
   - Backend: マイグレーション自動適用（Railway環境でデプロイ時に実行）
   - Backend: ::（IPv4・IPv6 のデュアルスタック）でリスンしてコンテナ環境の外部アクセスを許可（Railway の IPv6 だけのプライベートネットワークからの中継を受けるため）
3. **ヘルスチェック**: デプロイ後のサービス状態確認
   - 最大10回リトライ（10秒間隔）。公開ドメインから届くこと（ドメインの向き先のポートなど）を見る
   - /healthエンドポイントで確認（HTTPS対応）
   - Railway環境ではHTTPSリダイレクトが有効化（CORS preflight対応を改善）
4. **GitHub Environment統合**: デプロイ履歴の記録
   - 環境URL設定（シークレット警告対策済み）
5. **エラーハンドリング**: CI失敗/キャンセル時のCD自動スキップ
   - CIステータスをチェックし、失敗時はCDを実行しない
   - ciワークフロー内にデプロイジョブを統合し、ci完了後にcdを自動実行

**デプロイ環境:**
- **Backend Service**: `backend/` ディレクトリから自動ビルド・デプロイ
  - Prisma Client自動生成（ビルド時）
  - マイグレーション自動適用（デプロイ時）
  - HTTPS強制リダイレクト有効（本番環境）
- **Frontend Service**: `frontend/` ディレクトリからnginx本番イメージをビルド・デプロイ（テスト/CI環境でも同一Dockerfileを使用し、Dev/prod parityを確保）
- **PostgreSQL**: RailwayマネージドPostgreSQL 15
- **Redis**: RailwayマネージドRedis 7

各サービスの環境変数はRailway UIで管理します（`.railway/railway.ts` は環境変数を管理しません）。

### Dependabot 自動依存関係管理

`.github/dependabot.yml` と `.github/workflows/dependabot-automerge.yml` で自動依存関係更新を実装しています。

**監視対象（7つ）— 依存関係の件数は本書へ書かない（規約 (b)）:**

1. **NPM Root** - E2Eテスト（対象はリポジトリルート）
2. **NPM Backend** - バックエンドAPI（対象は `backend/`）
3. **NPM Frontend** - フロントエンドUI（対象は `frontend/`）
4. **GitHub Actions** - ワークフロー（対象はリポジトリルート。`uses:` はフル SHA で固定し、更新は SHA と版のコメントを併せて変える）
5. **Docker** - compose のイメージ（対象はリポジトリルート）
6. **Docker Backend** - ベースイメージ（対象は `backend/`）
7. **Docker Frontend** - ベースイメージ（対象は `frontend/`）

イメージは版と digest で固定する（`node:<版>-alpine<版>@sha256:...` の形）。

エコシステムの権威は `.github/dependabot.yml`、監視される件数の権威は各 `package.json` と
ワークフロー・Dockerfile である。次で読み出す（いずれもリポジトリルートで実行する）。

```bash
# エコシステムと対象ディレクトリ
grep -nE 'package-ecosystem|directory:' .github/dependabot.yml

# npm の直接依存の数（root / backend / frontend）
for d in . backend frontend; do
  node -e "const p=require('./'+process.argv[1]+'/package.json');
    console.log(process.argv[1],
      Object.keys(p.dependencies||{}).length + Object.keys(p.devDependencies||{}).length)" "$d"
done

# GitHub Actions とベースイメージ
grep -ohE 'uses: [^ ]+' .github/workflows/*.yml | sort -u
grep -rhoE '^FROM [^ ]+' */Dockerfile* | sort -u
```

**更新スケジュール:**
- 週次月曜 09:00-10:00 UTC（各エコシステムで時間差）
- 最大5件のPRまで同時作成

**公開直後の版の取り込みの抑止（cooldown）:** 全ての対象で公開から 7 日、npm のメジャーは 30 日を待つ。セキュリティ更新は cooldown の対象外。

**自動マージ戦略:**
- **自動マージ**: パッチ更新と、開発依存（`direct:development`）のマイナー更新だけ。CI 成功後にマージされる
- **手動レビュー必須**: 本番依存のマイナー更新とメジャー更新
- 判定は PR の作成者（`github.event.pull_request.user.login`）で行う（`github.actor` は PR を最後に動かした利用者になるため）

**セキュリティ統合:**
- GitHub Advisory Databaseとの連携
- セキュリティ脆弱性の優先的な更新

## 開発ガイドライン

### README.mdドキュメント

プロジェクトの包括的なドキュメントとして、以下を含むREADME.mdを整備しています：

- **プロジェクトバッジ**: CI/CD、Codecov、ライセンスバッジ
- **目次**: 全セクションへのクイックアクセス
- **アーキテクチャ図**: システム構成、データフロー、セキュリティ層の視覚化
- **テスト戦略**: テストピラミッドと各レベルのテスト説明
- **コントリビューションガイド**: 10ステップの貢献フロー、コーディング規約、PR基準

### コーディング規約

- **言語**: 思考は英語、コメントとドキュメントは日本語
- **コミットメッセージ**: 日本語で明確に記述
- **ブランチ戦略**: mainブランチベースの開発
- **コードスタイル**: Prettierによる自動フォーマット（`.prettierrc`）
  - セミコロン: あり
  - クォート: シングルクォート
  - インデント: 2スペース
  - 末尾カンマ: ES5互換
  - 行幅: 100文字
  - アロー関数の括弧: 常に使用

### コントリビューションワークフロー

10ステップの包括的な貢献フローを定義しています：

1. **Issue作成**: 機能提案・バグ報告を明確に記述
2. **フォーク**: 自分のGitHubアカウントにリポジトリをフォーク
3. **ブランチ作成**: 機能ブランチを作成（例: `feature/<機能名>`）
4. **セットアップ**: ローカル開発環境をDocker Composeで構築
5. **実装**: コーディング規約に従って実装
6. **品質チェック**: Lint、Format、Type Check、Testを実行
7. **コミット**: Conventional Commitsに従ってコミット
8. **プッシュ**: フォークしたリポジトリにプッシュ
9. **PR作成**: 変更内容を明確に説明したPRを作成
10. **レビュー対応**: フィードバックに基づいて修正

### PRレビュー基準

以下の基準を満たすPRを受け入れます：

- ✅ すべてのCI/CDチェックがパス
- ✅ テストカバレッジが80%以上を維持
- ✅ Conventional Commitsに準拠
- ✅ コードレビューで承認
- ✅ コンフリクトが解消されている
- ✅ ドキュメントが適切に更新されている

### コード品質管理

ArchiTrackでは、3段階のGit hooksにより品質を自動保証しています。

#### ES Module Validation

- `validate:esm` - backend のビルド成果物へ ES Module としての検証を掛けるスクリプト
- 実体はビルドの実行と、出力された `.js` を一つずつ Node の構文検査（`node --check`）へ通すこと
- コミット前のフックは同じ検証の入口だけ（ビルドと、出力の入口ファイルへの `node --check`）を
  走らせ、失敗時に本スクリプトを案内する（`.husky/scripts/pre-commit.sh` の Phase 3）
- **frontend には同名のスクリプトが無い。** ESM 検証は backend の手段である

```bash
# Backend ESM検証（frontend に対応するスクリプトは無い）
npm --prefix backend run validate:esm
```

#### Pre-commitフック（`.husky/pre-commit` + `scripts/pre-commit.sh`）

**ラッパー構造**: `pre-commit`（sh）→ `scripts/pre-commit.sh`（bash）の2層構造。

コミット前に自動的に以下が実行されます：

1. **lint-staged**: ステージングされたファイルのみ処理
2. **Prettier**: コードフォーマット自動適用
3. **ESLint**: コード品質チェックと自動修正
4. **TypeScript型チェック**: 型エラーがある場合はコミット中断

**実行対象:**
- Backend: `*.ts`ファイルが変更された場合
- Frontend: `*.{ts,tsx}`ファイルが変更された場合
- E2E: `*.ts`または`playwright.config.ts`が変更された場合

#### Commit-msgフック（`.husky/commit-msg`）

コミットメッセージが以下の形式に従っているかチェック：

- **Conventional Commits形式**: `type: subject`
- **許可されるtype**: feat, fix, docs, style, refactor, perf, test, build, ci, chore, revert
- **subject制約**: 小文字始まり、100文字以内、末尾にピリオド不要
- **ツール**: commitlint + @commitlint/config-conventional

**設定ファイル**: `commitlint.config.js`

#### Pre-pushフック（`.husky/pre-push` + `scripts/pre-push.sh`）

**ラッパー構造**: `pre-push`（sh）→ `scripts/pre-push.sh`（bash）の2層構造でpipefail等を使用。

**実行される検査とその順序は本書に列挙しない**（タスク 115.286。`.kiro/steering/structure.md`
の「押下前の関門の書き方の規約」と同じ規約を本書へも掛けたものである）。権威は
`.husky/scripts/pre-push.sh` であり、次の二つで読み出す（いずれもリポジトリルートで実行する）。

```bash
# 実行される手順を上から順に（スクリプトが自分で名乗る見出しだけを拾う）
grep -nE '^[[:space:]]*echo "[^ "✅❌💡🆕📝]+ [A-Z]' .husky/scripts/pre-push.sh

# 起動される検査の名前（:selftest / :verbose の接尾辞は落ちるので検査名だけが並ぶ）
grep -oE 'npm run check:[a-z0-9-]+' .husky/scripts/pre-push.sh | sort -u
```

WSL2向けの `NODE_OPTIONS` も同様に書き写さない。値は
`grep -n 'NODE_OPTIONS' .husky/scripts/pre-push.sh` で読む。

**是正の根拠**（タスク 115.286）: 是正前の本書はここに番号付きの列挙を持っていたが、二つ目の
コマンドが挙げる検査のうち名指していたのは「要件カバレッジチェック」だけであった。順序も
食い違っており、Docker のテスト環境の構築を先頭（`0.`）に置いていたが、実際には Format /
型 / Lint / ビルド / セキュリティ監査 / 単体テスト / Storybook より**後**に走る（コミット
`98744b92`、2026-09-05 にリポジトリルートで実測）。

型エラー、テスト失敗、カバレッジ不足がある場合、プッシュは中断されます。

**テスト実行順序の理由:**
- 速い検査ほど先に走らせる（fail-fast のため）。**どの検査がどの位置に来るかは書き写さず、
  上のコマンドで読む**（タスク 115.286）
- **Fail-fast戦略**: 早期ステージでの失敗で即座に中断（無駄なリソース消費を回避）
- **Shift-Left原則**: 問題を早期発見し、プッシュ前に品質を保証
- **Defense in Depth戦略**: 複数レイヤーでの品質保証

#### lint-staged設定

**フロントエンド**:
```json
"lint-staged": {
  "*.{ts,tsx}": [
    "prettier --write",
    "eslint --fix"
  ]
}
```

**バックエンド**:
```json
"lint-staged": {
  "*.{js,ts}": [
    "prettier --write",
    "eslint --fix"
  ],
  "prisma/schema.prisma": [
    "prisma format"
  ]
}
```

**E2E**:
```json
"lint-staged": {
  "*.ts": [
    "prettier --write",
    "eslint --fix"
  ]
}
```

### ワークフロー

1. スキル `kiro-steering` でプロジェクトコンテキストを最新化（起動の書式は「Kiroスキル（スラッシュコマンド）」を参照）
2. スキル `kiro-spec-init` で新機能の仕様を初期化（1スペックにすべきか迷う場合は先に `kiro-discovery`）
3. 要件 → 設計 → タスク → 実装の順に進める
4. 各フェーズで人間のレビューを実施
5. タスク完了時にステータスを更新
6. コミット時に自動的にコード品質チェックが実行される
