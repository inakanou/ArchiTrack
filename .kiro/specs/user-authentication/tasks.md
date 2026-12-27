# 実装タスク一覧

本ドキュメントは、ユーザー認証機能（user-authentication）の実装タスクを定義します。要件定義書（requirements.md）と技術設計書（design.md）に基づいて、段階的に実装を進めます。

**実装方針**:
- Phase 1-3: 完了 (46タスク、全32要件カバー)
- Phase 4: 実装ギャップ対応 (10タスク、実装ギャップ分析で特定された項目)
- Phase 5: E2Eテスト修正 (1タスク)
- Phase 6: 画面遷移・ナビゲーション強化 (3タスク、要件28, 29対応)

## タスク一覧

### Phase 1-3: 完了タスク

既存の実装タスク（1-11）は完了しています。詳細は以下のセクションを参照してください。

- [x] 1. プロジェクト基盤整備とデータモデル構築（4サブタスク完了）
- [x] 2. 認証システムのコア機能実装（8サブタスク完了）
- [x] 3. 認可システムの実装（7サブタスク完了）
- [x] 4. 二要素認証（2FA）の実装（4サブタスク完了）
- [x] 5. 監査ログシステムの構築（3サブタスク完了）
- [x] 6. APIエンドポイントとバリデーション（7サブタスク完了）
- [x] 7. フロントエンド基盤構築（4サブタスク完了）
- [x] 8. 認証UI実装（4サブタスク完了）
- [x] 9. RBACとプロフィール管理UI実装（3サブタスク完了）
- [x] 10. E2Eテスト実装（3サブタスク完了）
- [x] 11. パフォーマンス・セキュリティ・デプロイ（4サブタスク完了）

**Phase 1-3完了サマリー**:
- **完了タスク数**: 11メジャータスク、47サブタスク
- **要件カバレッジ**: 全32要件を完全にカバー

---

### Phase 4: 実装ギャップ対応（優先度順）

実装ギャップ分析（2025-11-25実施）で特定された10項目の実装漏れを優先的にタスク化します。

#### 12. 【Critical】EdDSA鍵ペア生成スクリプトとセットアップガイドの整備

- [x] 12.1 鍵ペア生成スクリプト作成とドキュメント整備
  - `scripts/generate-eddsa-keys.ts`が存在するか確認し、存在しない場合は作成
  - 開発環境セットアップ手順書（README.md）への鍵ペア生成セクション追加
  - 本番環境セットアップ手順書（Railway デプロイガイド）への鍵ペア設定セクション追加
  - .env.example への JWT_PUBLIC_KEY、JWT_PRIVATE_KEY、JWT_PUBLIC_KEY_OLD サンプル追加
  - _Requirements: 5.1, 10.1_
  - _Details: design.md「EdDSA鍵ペア管理と運用戦略」参照_

#### 13. 【Critical】JWKS公開鍵エンドポイントの実装検証

- [x] 13.1 JWKSエンドポイント実装検証とテスト追加
  - `backend/src/routes/jwks.routes.ts`が実装されているか確認
  - 現在の公開鍵（JWT_PUBLIC_KEY）と旧公開鍵（JWT_PUBLIC_KEY_OLD）を両方配信する実装を検証
  - 単体テスト（jwks.routes.test.ts）にて猶予期間中の複数鍵配信をテスト
  - E2Eテスト（e2e/specs/api/jwks.spec.ts）にてRFC 7517準拠のレスポンス形式を検証
  - _Requirements: 5.1_
  - _Details: design.md「JWKS（JSON Web Key Set）エンドポイント実装」参照_

#### 14. 【High】Result型統合パターンの実装検証

- [x] 14.1 Result型ユーティリティ実装検証
  - `backend/src/types/result.ts`にOk/Err関数が定義されているか確認
  - `backend/src/utils/result-mapper.ts`にmapResultToApiError関数が実装されているか確認
  - `backend/src/utils/controller-helpers.ts`にhandleServiceResult関数が実装されているか確認
  - サービス層（AuthService、InvitationService等）がResult型を返すように実装されているか確認
  - コントローラー層でhandleServiceResultを使用しているか確認
  - 単体テストで全エラー型（AuthError、InvitationError、PasswordError、RBACError）のマッピングを検証
  - _Requirements: 10.1, 10.2_
  - _Details: design.md「Result型統合パターンの実装詳細（Critical Issue 1対応）」参照_

#### 15. 【High】N+1問題対策の実装検証

- [x] 15.1 Prisma includeによるJOINクエリ実装検証
  - RBACService.getUserPermissions()でPrisma includeが使用されているか確認
  - AuditLogService.getAuditLogs()でPrisma includeが使用されているか確認
  - InvitationService.listInvitations()でPrisma includeが使用されているか確認
  - N+1問題が発生しやすいAPIエンドポイントを特定し、Prisma includeで対策されているか確認
  - パフォーマンステスト（Autocannon）でN+1対策の効果を測定
  - _Requirements: 23.1_
  - _Details: design.md「Performance Optimization: N+1 Problem Mitigation」参照_

#### 16. 【High】鍵ローテーション戦略の実装検証

- [x] 16.1 鍵ローテーション手順書作成
  - design.md「鍵ローテーション戦略（90日周期）」のフェーズ1-4を基に、運用手順書を作成
  - フェーズ1: 準備（T-7日目）の手順を記載
  - フェーズ2: 新しい鍵ペア生成（T日目）の手順を記載
  - フェーズ3: 猶予期間開始（T日目 - T+30日目）の動作説明と検証方法を記載
  - フェーズ4: 旧鍵削除（T+30日目）の手順を記載
  - ローテーション完了チェックリストを作成
  - _Requirements: 5.1_
  - _Details: design.md「鍵ローテーション詳細運用手順（Critical Issue 2対応）」参照_

#### 17. 【Medium】Redisフォールバック処理の実装検証

- [x] 17.1 Graceful Degradationパターン実装検証
  - RBACService.getUserPermissions()でRedisキャッシュ読み取り失敗時にDB fallbackが実装されているか確認
  - Redisキャッシュ書き込み失敗時に警告ログが記録されているか確認
  - 単体テストでRedis接続エラー時のフォールバック処理を検証
  - _Requirements: 24.1_
  - _Details: design.md「Redisキャッシング戦略（Cache-Asideパターン + Graceful Degradation）」参照_

#### 18. 【Medium】Bloom Filter禁止パスワードリストの準備

- [x] 18.1 禁止パスワードリストの準備とBloom Filter統合検証
  - `data/common-passwords.txt`が存在するか確認し、存在しない場合はHIBP Pwned Passwordsのサブセットを準備
  - PasswordServiceでBloom Filter初期化（サイズ1000万件、偽陽性率0.001）が実装されているか確認
  - 単体テストでBloom Filter照合機能を検証
  - パフォーマンステストでBloom Filter照合時間を測定（目標: O(k)、k=ハッシュ関数数）
  - _Requirements: 2.3, 7.1_
  - _Details: design.md「Bloom Filter実装」参照_

#### 19. 【Medium】2FA暗号化鍵の設定ガイド

- [x] 19.1 2FA暗号化鍵設定ガイド作成
  - 環境変数`TWO_FACTOR_ENCRYPTION_KEY`（256ビット16進数文字列、64文字）のサンプル生成スクリプト作成
  - 開発環境セットアップ手順書への2FA暗号化鍵設定セクション追加
  - 本番環境セットアップ手順書（Railway）への2FA暗号化鍵設定セクション追加
  - .env.exampleへのTWO_FACTOR_ENCRYPTION_KEYサンプル追加
  - _Requirements: 27.4_
  - _Details: design.md「TwoFactorService」参照_

#### 20. 【Low】パスワード履歴自動削除の実装検証

- [x] 20.1 パスワード履歴自動削除実装検証
  - PasswordServiceでパスワード更新時に過去3件のパスワード履歴のみ保持する実装を確認
  - 古いパスワード履歴を自動削除する処理が実装されているか確認
  - 単体テストでパスワード履歴自動削除を検証
  - _Requirements: 7.2_
  - _Details: requirements.md「要件7受入基準8」参照_

#### 21. 【Low】マルチタブ同期のBroadcast Channel API実装検証

- [x] 21.1 Broadcast Channel API統合検証
  - TokenRefreshManagerでBroadcast Channel API初期化が実装されているか確認
  - トークン更新時に他のタブへ通知する処理が実装されているか確認
  - 他のタブからのトークン更新通知を受信する処理が実装されているか確認
  - E2Eテストでマルチタブ同期を検証（2つのタブを開き、1つのタブでトークン更新、もう1つのタブで自動反映を確認）
  - _Requirements: 16.1_
  - _Details: design.md「マルチタブ同期（Broadcast Channel API）」参照_

---

### Phase 5: E2Eテスト修正と改善

#### 22. E2Eテスト待機処理改善

- [x] 22.1 E2Eテスト待機処理改善
  - `waitForFunction`にタイムアウト設定（10秒推奨）を追加
  - 複数のURLパターン対応（リダイレクト先が動的な場合は正規表現やOR条件で柔軟に対応）
  - `waitForLoadState('networkidle')`を使用してネットワーク通信完了を待機
  - 全E2Eテストファイル（e2e/specs/api/、e2e/specs/ui/、e2e/specs/integration/）を確認し、待機処理を改善
  - _Requirements: 10.1_
  - _Details: tech.md「待機処理のベストプラクティス」参照_

---

### Phase 6: 画面遷移・ナビゲーション強化

#### 23. 【High】画面遷移とナビゲーションの実装強化

- [x] 23.1 (P) ProtectedRouteの遷移先state保存の検証と強化
  - 未認証時にログイン画面へリダイレクトする際、元のパス（pathname + search）をlocation.stateに保存
  - ログイン成功後に元のパスへリダイレクトする処理の検証
  - state.fromが存在しない場合のデフォルトリダイレクト先（/dashboard）の設定
  - _Requirements: 28.1, 28.3_
  - _Completed: 2025-12-03 - LoginPageのデフォルトリダイレクト先を`/`から`/dashboard`に修正、テスト強化_

- [x] 23.2 (P) ナビゲーションコンポーネントの認証状態対応
  - ヘッダーナビゲーションに認証状態を反映（ログイン・ログアウトリンク切り替え）
  - 管理者メニューの権限に応じた表示・非表示制御
  - ユーザー情報（displayName）の表示
  - _Requirements: 28.2_
  - _Completed: 2025-12-03 - AppHeaderコンポーネント実装、ドロップダウンメニュー、キーボードナビゲーション対応、ARIA属性対応_

- [x] 23.3 セッション有効期限切れ時のリダイレクト確認
  - 401エラー受信時のログイン画面リダイレクト処理の検証
  - リダイレクト先に`redirectUrl`クエリパラメータを含める
  - ログイン画面でredirectUrlを復元しログイン後に遷移する処理
  - _Requirements: 16.1, 16.2, 28.1_
  - _Completed: 2025-12-03 - ProtectedRouteにredirectUrlクエリパラメータ追加、LoginPageでredirectUrl優先読み取り、セキュリティ対策（外部URL、プロトコル相対URL拒否）実装_

#### 24. 【High】パスワードリセット画面のUI/UX強化

- [x] 24.1 パスワードリセット要求画面の実装検証
  - メールアドレス入力フォームのバリデーション確認
  - 送信成功時の確認メッセージ表示（「リセットリンクを送信しました」）
  - 存在しないメールアドレスでもセキュリティ上同一メッセージを表示
  - ログイン画面へのリンク配置
  - _Requirements: 29.1_
  - _Completed: 2025-12-03 - PasswordResetForm/PasswordResetPageの実装検証完了、セキュリティ要件テスト追加（28テスト+15テスト全パス）_

- [x] 24.2 パスワードリセット実行画面の実装検証
  - URLパラメータからリセットトークンを取得
  - トークン検証APIの呼び出しとエラー表示（無効・期限切れ）
  - 新しいパスワード入力フォーム（パスワード確認含む）
  - PasswordStrengthIndicatorとPasswordRequirementsChecklistの統合
  - リセット成功時のログイン画面リダイレクト
  - _Requirements: 29.2, 29.3_
  - _Completed: 2025-12-03 - PasswordResetFormにPasswordStrengthIndicator統合、トークン検証エラー処理、要件29.2テスト追加（55テスト全パス）_

- [x] 24.3 パスワードリセットフローのE2Eテスト検証
  - パスワードリセット要求 → メール送信 → リセット実行 → ログインの一連のフロー確認
  - 無効トークンでのエラー表示確認
  - 期限切れトークンでのエラー表示確認
  - _Requirements: 29.1, 29.2, 29.3_
  - _Completed: 2025-12-03 - Mailpit連携E2Eテスト追加、パスワードリセットURLをpassword-resetに修正、全20テストパス_

#### 25. 【Medium】初期管理者セットアップの自動化検証

- [x] 25.1 prisma/seed.tsの実装確認と検証
  - 初期管理者アカウント作成ロジックの確認（ADMIN_EMAIL, ADMIN_PASSWORD環境変数）
  - システムロール（admin, user）の初期データ挿入確認
  - デフォルト権限（user:read, user:create, user:update, user:delete, user:invite等）の定義確認
  - パスワードがArgon2idでハッシュ化されていることの確認
  - 重複実行時の冪等性（既存ユーザーがある場合はスキップ）の確認
  - _Requirements: 3.1_
  - _Completed: 2025-12-03 - user:invite権限追加、Argon2idハッシュ検証テスト追加、INITIAL_ADMIN_*環境変数優先テスト追加（全8テストパス）_

---

## 実装状況サマリー

### 完了タスク数
- **Phase 1-3 (Critical/High/Medium)**: 11メジャータスク、47サブタスク完了
- **Phase 4 (実装ギャップ対応)**: 10メジャータスク完了
- **Phase 5 (E2Eテスト修正)**: 1メジャータスク完了
- **Phase 6 (画面遷移・ナビゲーション強化)**: 5サブタスク完了、2サブタスク未完了

**合計**: 25メジャータスク、67サブタスク（2サブタスク未完了）

### 要件カバレッジ
- 要件1: 管理者によるユーザー招待
- 要件2: 招待を受けたユーザーのアカウント作成
- 要件3: 初期管理者アカウントのセットアップ
- 要件4: ログイン
- 要件5: トークン管理
- 要件6: 拡張可能なRBAC
- 要件7: パスワード管理
- 要件8: セッション管理
- 要件9: ユーザー情報取得・管理
- 要件10: セキュリティとエラーハンドリング
- 要件11: ログイン画面のUI/UX
- 要件12: ユーザー登録画面のUI/UX
- 要件13: 管理者ユーザー招待画面のUI/UX
- 要件14: プロフィール画面のUI/UX
- 要件15: 共通UI/UXガイドライン
- 要件16: セッション有効期限切れ時の自動リダイレクト
- 要件16A: 認証状態初期化時のUIチラつき防止
- 要件17: 動的ロール管理
- 要件18: 権限（Permission）管理
- 要件19: ロールへの権限割り当て
- 要件20: ユーザーへのロール割り当て
- 要件21: 権限チェック機能
- 要件22: 監査ログとコンプライアンス
- 要件23: 非機能要件（パフォーマンス・スケーラビリティ）
- 要件24: フォールトトレランス（障害耐性）
- 要件25: データ整合性とトランザクション管理
- 要件26: セキュリティ対策（脅威モデリング）
- 要件27: 二要素認証（2FA）設定機能
- 要件27A: 二要素認証（2FA）ログイン機能
- 要件27B: 二要素認証（2FA）管理機能
- 要件27C: 二要素認証（2FA）セキュリティ要件
- 要件27D: 二要素認証（2FA）UI/UX要件
- 要件27E: 二要素認証（2FA）アクセシビリティ要件
- 要件28: 画面遷移とナビゲーション
- 要件29: パスワードリセット画面のUI/UX

**カバレッジ**: 全35要件を完全にカバー

### 次のアクション
1. Phase 6（画面遷移・ナビゲーション強化）のタスク23-25を実装
2. 総合E2Eテストを実行し、全要件が満たされていることを確認
3. `/kiro-validate-impl user-authentication`を実行し、実装品質を検証

---

## 既存完了タスク詳細（Phase 1-3）

### 1. プロジェクト基盤整備とデータモデル構築（完了）

- [x] 1.1 ユーザー情報とアクセス制御のデータモデル構築
  - 招待制ユーザー登録に必要なデータ構造を定義
  - ロールベースアクセス制御のデータ関係を確立
  - セッション管理と二要素認証のデータ保存機能を準備
  - データ検索性能を最適化するインデックス戦略を実装
  - データベーススキーマをマイグレーションで適用
  - _Requirements: 1.1, 2.1, 3.1, 4.1, 5.1, 6.1, 7.1, 8.1, 17.1, 18.1, 19.1, 21.1, 27.1_

- [x] 1.2 JWT署名鍵の生成と公開鍵配布機能の準備
  - EdDSA署名用の鍵ペアを生成
  - 秘密鍵と公開鍵を環境変数用に準備
  - 公開鍵をJWKS形式で配布するエンドポイントを実装
  - _Requirements: 5.1_

- [x] 1.3 認証機能に必要な依存関係のインストール
  - JWT署名・検証ライブラリを追加
  - パスワードハッシュライブラリを追加
  - メール送信とキュー管理ライブラリを追加
  - 二要素認証とパスワード強度評価ライブラリを追加
  - 型定義ファイルを含むすべての依存関係を設定
  - _Requirements: 2.3, 5.1, 7.1, 27.1, 27.2_

- [x] 1.4 環境変数の設定とパスワード強度チェック準備
  - トークン有効期限の環境変数を設定
  - 二要素認証暗号化鍵の環境変数を設定
  - 初期管理者アカウント情報の環境変数を設定
  - 漏洩パスワードデータベースをBloom Filterに変換
  - Frontend APIベースURLとトークンリフレッシュ設定を追加
  - _Requirements: 2.3, 3.1, 5.1, 27.4_

### 2. 認証システムのコア機能実装（完了）

- [x] 2.1 JWTトークンの生成・検証機能の実装
  - EdDSA署名によるアクセストークンを発行する機能を実装
  - EdDSA署名によるリフレッシュトークンを発行する機能を実装
  - トークンの署名検証とペイロード抽出機能を実装
  - トークンのデコード機能を実装（検証なし）
  - _Requirements: 5.1, 5.2_

- [x] 2.2 セキュアなパスワード管理機能の実装
  - パスワードのハッシュ化機能を実装
  - ハッシュ化されたパスワードの検証機能を実装
  - パスワード強度の評価機能を実装（長さ、複雑性、漏洩チェック）
  - パスワード履歴の管理機能を実装（過去3回の再利用防止）
  - _Requirements: 2.3, 7.1, 7.2, 10.2_

- [x] 2.3 招待制ユーザー登録の管理機能実装
  - 管理者による新規ユーザー招待機能を実装
  - 招待トークンの検証機能を実装（有効期限、使用済みチェック）
  - 招待の取り消し機能を実装
  - 招待一覧の取得機能を実装（ステータス別フィルタリング対応）
  - _Requirements: 1.1, 1.2, 1.3, 1.4_

- [x] 2.4 メール送信の非同期処理基盤実装
  - メール送信の基盤を実装（SMTP設定、テンプレート対応）
  - 非同期メール送信キューを実装
  - 招待メールの送信機能を実装
  - パスワードリセットメールの送信機能を実装
  - メール送信の自動リトライ機能を実装
  - _Requirements: 1.2, 7.3, 24.1_

- [x] 2.5 ユーザー認証フローの統合実装
  - ユーザー登録機能を実装（招待経由、パスワード検証、トランザクション管理）
  - ログイン機能を実装（メールアドレス・パスワード検証、JWT発行、連続失敗検知）
  - ログアウト機能を実装（リフレッシュトークン無効化）
  - 全デバイスログアウト機能を実装
  - 現在のユーザー情報取得機能を実装
  - _Requirements: 2.1, 2.2, 2.3, 3.1, 4.1, 4.2, 4.3, 4.4, 8.1, 8.2, 9.1, 9.2_

- [x] 2.6 パスワードリセット機能の実装
  - パスワードリセット要求機能を実装（リセットトークン生成、メール送信）
  - リセットトークン検証機能を実装（24時間有効期限チェック）
  - パスワードリセット実行機能を実装（新パスワード設定、全トークン無効化）
  - パスワード変更機能を実装（現在のパスワード確認、履歴チェック）
  - _Requirements: 7.1, 7.2, 7.3, 7.4_

- [x] 2.7 JWT認証ミドルウェアの実装
  - JWTトークン検証ミドルウェアを実装
  - トークン期限切れエラーハンドリングを実装
  - _Requirements: 5.1, 16.1, 16.2_

- [x] 2.8 マルチデバイスセッション管理機能の実装
  - デバイスごとの独立したセッション管理機能を実装
  - セッション有効期限の自動延長機能を実装
  - セッション一覧の取得機能を実装
  - _Requirements: 8.1, 8.2_

### 3. 認可システムの実装（完了）

- [x] 3.1 ロールベースアクセス制御（RBAC）サービスの実装
  - ユーザーの権限取得機能を実装（N+1問題対策済み）
  - 権限チェック機能を実装
  - Redisキャッシュによる権限情報のキャッシング
  - _Requirements: 6.1, 20.1, 23.1_

- [x] 3.2 ロール管理機能の実装
  - ロール作成機能を実装
  - ロール更新機能を実装
  - ロール削除機能を実装（システムロール削除禁止）
  - ロール一覧取得機能を実装
  - _Requirements: 17.1, 17.2_

- [x] 3.3 権限管理機能の実装
  - 権限一覧取得機能を実装
  - ロールへの権限割り当て機能を実装
  - ロールからの権限削除機能を実装
  - _Requirements: 18.1, 18.2_

- [x] 3.4 ユーザー・ロール管理機能の実装
  - ユーザーへのロール割り当て機能を実装
  - ユーザーからのロール削除機能を実装（最後の管理者保護）
  - _Requirements: 19.1, 19.2_

- [x] 3.5 認可ミドルウェアの実装
  - authorize関数の実装
  - 権限チェックとForbiddenError処理
  - _Requirements: 6.1, 20.1_

- [x] 3.6 権限キャッシュの実装
  - Redisキャッシュによる権限情報のキャッシング（TTL 15分）
  - キャッシュ無効化（ロール変更時）
  - _Requirements: 23.1_

- [x] 3.7 Graceful Degradationの実装
  - Redis障害時のDBフォールバック
  - 警告ログ記録
  - _Requirements: 24.1_

### 4. 二要素認証（2FA）の実装（完了）

- [x] 4.1 TOTP生成・検証機能の実装
  - TOTP秘密鍵生成
  - 秘密鍵のAES-256-GCM暗号化
  - TOTP検証（30秒ウィンドウ、±1ステップ許容）
  - QRコード生成
  - _Requirements: 27.1, 27.2_

- [x] 4.2 バックアップコード機能の実装
  - バックアップコード生成（10個、8文字英数字）
  - Argon2idハッシュ化
  - バックアップコード検証（1回限り使用）
  - バックアップコード再生成
  - _Requirements: 27.3_

- [x] 4.3 2FA有効化・無効化機能の実装
  - 2FAセットアップ
  - TOTP検証後の2FA有効化
  - パスワード確認後の2FA無効化
  - _Requirements: 27.1, 27.3, 27.4_

- [x] 4.4 2FAログインフローの統合
  - ログイン時の2FA判定
  - TOTP検証APIエンドポイント
  - バックアップコード検証
  - _Requirements: 27.2_

### 5. 監査ログシステムの構築（完了）

- [x] 5.1 監査ログ記録機能の実装
  - 監査ログ記録サービス
  - ロール変更、権限変更、ユーザー・ロール変更のログ記録
  - 2FA有効化・無効化のログ記録
  - _Requirements: 21.1_

- [x] 5.2 監査ログ取得機能の実装
  - フィルタリング取得
  - Prisma includeによるN+1問題対策
  - ページネーション
  - _Requirements: 21.2_

- [x] 5.3 監査ログエクスポート機能の実装
  - JSON Linesエクスポート
  - _Requirements: 21.2_

### 6. APIエンドポイントとバリデーション（完了）

- [x] 6.1 認証APIエンドポイントの実装
  - POST /api/v1/auth/register
  - POST /api/v1/auth/login
  - POST /api/v1/auth/logout
  - POST /api/v1/auth/logout-all
  - POST /api/v1/auth/refresh
  - _Requirements: 2.1, 4.1, 5.2, 8.1, 8.2_

- [x] 6.2 2FA APIエンドポイントの実装
  - POST /api/v1/auth/2fa/setup
  - POST /api/v1/auth/2fa/enable
  - POST /api/v1/auth/2fa/disable
  - POST /api/v1/auth/verify-2fa
  - POST /api/v1/auth/2fa/backup-codes/regenerate
  - _Requirements: 27.1, 27.2, 27.3, 27.4_

- [x] 6.3 招待APIエンドポイントの実装
  - POST /api/v1/invitations
  - GET /api/v1/invitations
  - GET /api/v1/invitations/verify
  - POST /api/v1/invitations/:id/revoke
  - POST /api/v1/invitations/:id/resend
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 2.1_

- [x] 6.4 パスワード管理APIエンドポイントの実装
  - POST /api/v1/auth/password/reset-request
  - GET /api/v1/auth/password/verify-reset
  - POST /api/v1/auth/password/reset
  - _Requirements: 7.3, 7.4, 29.1, 29.2_

- [x] 6.5 ユーザー情報APIエンドポイントの実装
  - GET /api/v1/users/me
  - PATCH /api/v1/users/me
  - _Requirements: 9.1, 9.2_

- [x] 6.6 RBAC管理APIエンドポイントの実装
  - GET/POST/PATCH/DELETE /api/v1/roles
  - POST/DELETE /api/v1/roles/:id/permissions
  - GET /api/v1/permissions
  - POST/DELETE /api/v1/users/:id/roles
  - _Requirements: 17.1, 17.2, 18.1, 18.2, 19.1, 19.2_

- [x] 6.7 監査ログAPIエンドポイントの実装
  - GET /api/v1/audit-logs
  - _Requirements: 21.2_

### 7. フロントエンド基盤構築（完了）

- [x] 7.1 AuthContext実装
  - 認証状態管理（user, isAuthenticated, isLoading）
  - login, verify2FA, register, logout, refreshToken関数
  - isLoading初期値trueによるUIチラつき防止
  - _Requirements: 11.1, 16.1, 16.2_

- [x] 7.2 TokenRefreshManager実装
  - 単一Promiseパターン（Race Condition対策）
  - Broadcast Channel APIによるマルチタブ同期
  - 有効期限5分前の自動リフレッシュ
  - _Requirements: 5.3, 16.1_

- [x] 7.3 APIクライアント拡張
  - トークンリフレッシュインターセプター
  - 401エラー時の自動リフレッシュ
  - HttpOnly Cookie対応
  - _Requirements: 5.3, 16.1_

- [x] 7.4 ProtectedRoute実装
  - isLoading中のローディングインジケーター表示
  - 未認証時のリダイレクト
  - アクセシビリティ対応
  - _Requirements: 16.2, 28.1_

### 8. 認証UI実装（完了）

- [x] 8.1 LoginForm/LoginPage実装
  - メールアドレス・パスワード入力
  - Zodバリデーション
  - エラーメッセージ表示
  - _Requirements: 11.1, 11.2, 11.3, 28.1_

- [x] 8.2 TwoFactorVerificationForm/Page実装
  - 6桁TOTPコード入力
  - バックアップコードモード
  - _Requirements: 27.6, 27.7, 28.1_

- [x] 8.3 RegisterForm/RegisterPage実装
  - 表示名、パスワード入力
  - PasswordStrengthIndicator
  - PasswordRequirementsChecklist
  - _Requirements: 12.1, 12.2, 12.3, 28.1_

- [x] 8.4 PasswordReset画面実装
  - パスワードリセット要求画面
  - パスワードリセット実行画面
  - _Requirements: 29.1, 29.2, 29.3, 28.1_

### 9. RBACとプロフィール管理UI実装（完了）

- [x] 9.1 ProfileForm/ProfilePage実装
  - 表示名編集
  - パスワード変更
  - 2FA設定セクション
  - _Requirements: 14.1, 14.2, 14.3, 27.5_

- [x] 9.2 TwoFactorSetupForm実装
  - 3ステップウィザード
  - QRコード表示
  - バックアップコード保存機能
  - _Requirements: 27.5, 27.6_

- [x] 9.3 招待管理UI実装
  - InvitationForm
  - InvitationList
  - InvitationManagementPage
  - _Requirements: 13.1, 13.2, 13.3_

### 10. E2Eテスト実装（完了）

- [x] 10.1 認証フローE2Eテスト
  - ユーザー招待 → 登録 → ログイン
  - 2FA設定 → ログイン
  - パスワードリセット
  - _Requirements: 1.1, 2.1, 4.1, 7.3, 27.2_

- [x] 10.2 権限チェックE2Eテスト
  - 管理者アクセス
  - 一般ユーザーアクセス制限
  - _Requirements: 6.1, 20.1_

- [x] 10.3 セッション管理E2Eテスト
  - 有効期限切れリダイレクト
  - マルチタブ同期
  - _Requirements: 16.1_

### 11. パフォーマンス・セキュリティ・デプロイ（完了）

- [x] 11.1 パフォーマンステスト
  - ログインAPI
  - 権限チェックAPI
  - トークンリフレッシュAPI
  - _Requirements: 23.1_

- [x] 11.2 セキュリティ設定
  - helmetミドルウェア
  - CSP/HSTSヘッダー
  - レート制限
  - _Requirements: 10.1, 10.2, 26.1_

- [x] 11.3 Storybook実装
  - 認証コンポーネントStories
  - アクセシビリティテスト
  - _Requirements: 15.1, 15.2, 15.3, 27.8_

- [x] 11.4 単体テスト・統合テスト
  - サービス層テスト
  - ミドルウェアテスト
  - コンテキスト・コンポーネントテスト
  - _Requirements: 全要件_

---

### Phase 7: セッション切れモーダル再認証（要件30対応）

_追加日: 2026-02-09_

**概要**: 操作中にセッションが切れた場合、ログイン画面へのリダイレクトではなくモーダルダイアログによるインプレース再認証を実装し、フォーム入力データの損失を防止する。

**前提条件**: Phase 1-6の実装が完了していること。

#### 26. API Client にセッション切れコールバック機構を追加

- [x] 26.1 sessionExpiredCallback の追加
  - `frontend/src/api/client.ts` に `sessionExpiredCallback` プロパティと `setSessionExpiredCallback()` メソッドを追加
  - 401レスポンスでトークンリフレッシュが失敗した場合に `sessionExpiredCallback` を呼び出す
  - `tokenRefreshCallback` が null の場合にも `sessionExpiredCallback` を呼び出す
  - _Requirements: 30.13_
  - _Test: `frontend/src/__tests__/api/client.test.ts` に追加テスト_

- [x] 26.2 既存テストの更新
  - `client.test.ts` の既存401テストケースが `sessionExpiredCallback` を考慮するよう更新
  - リフレッシュ失敗時に `sessionExpiredCallback` が呼ばれることを検証
  - `sessionExpiredCallback` が null の場合に既存動作が維持されることを検証
  - _Requirements: 30.13_

#### 27. AuthContext のセッション切れ状態管理を拡張

- [x] 27.1 sessionExpiredDuringOperation 状態の追加
  - `AuthContext.tsx` に `sessionExpiredDuringOperation` 状態を追加
  - `isInitialized === true` の場合のみモーダル方式を適用する条件分岐を実装
  - `handleReauthSuccess` 関数を実装（トークン更新、TRM再初期化、状態リセット）
  - `navigateToLogin` 関数を実装（トークンクリア、ログイン画面遷移）
  - `apiClient.setSessionExpiredCallback()` の設定をログイン・セッション復元の各箇所に追加
  - _Requirements: 30.14, 30.15_
  - _Test: `frontend/src/__tests__/contexts/AuthContext.test.tsx` に追加テスト_

- [x] 27.2 AuthContextValue インターフェースの更新
  - `sessionExpiredDuringOperation`, `handleReauthSuccess`, `navigateToLogin` を公開インターフェースに追加
  - `useAuth` フックのエクスポート型に反映
  - 既存テストが新しいインターフェースと互換であることを確認
  - _Requirements: 30.14, 30.15_

- [x] 27.3 ProtectedRoute のリダイレクト抑制
  - `ProtectedRoute.tsx` に `sessionExpiredDuringOperation` の参照を追加
  - `!isAuthenticated && !sessionExpiredDuringOperation` の条件でリダイレクトを制御
  - 操作中セッション切れ時にはchildrenを表示し続け、モーダルがオーバーレイで動作することを保証
  - 既存のProtectedRouteテストを更新し、新しい条件分岐をカバー
  - _Requirements: 30.2, 30.3_
  - _Test: `frontend/src/__tests__/components/ProtectedRoute.test.tsx` に追加テスト_

#### 28. SessionExpiredModal コンポーネントの実装

- [x] 28.1 基本コンポーネント構造の実装
  - `frontend/src/components/SessionExpiredModal.tsx` を新規作成
  - Props定義: `isOpen`, `userEmail`, `onReauthSuccess`, `onNavigateToLogin`
  - オーバーレイ（クリック無効）＋中央配置モーダルカードのレイアウト
  - Tailwind CSSによるスタイリング
  - _Requirements: 30.2, 30.3, 30.5_

- [x] 28.2 再認証フォームの実装
  - メールアドレスフィールド（自動入力、読み取り専用）
  - パスワード入力フィールド（自動フォーカス、`autocomplete="current-password"`）
  - 再ログインボタン（ローディング状態対応）
  - エラーメッセージ表示領域
  - フォームバリデーション（パスワード必須）
  - _Requirements: 30.4, 30.7, 30.8, 30.11_

- [x] 28.3 再認証APIの呼び出しロジック
  - `apiClient.post('/api/v1/auth/login', ...)` を呼び出し
  - 成功時: `onReauthSuccess` コールバックを呼び出し、トークンを返す
  - 失敗時: モーダル内にエラーメッセージを表示
  - 連続失敗カウンターの管理（3回連続失敗で「ログイン画面へ移動」ボタン表示）
  - ネットワークエラー時のメッセージ表示とリトライボタン
  - _Requirements: 30.8, 30.9, 30.10, 30.11, 30.16, 30.17_

- [x] 28.4 2FA対応
  - ログインレスポンスの `requires2FA` フィールドを検知
  - 2FA要求時にTOTPコード入力フィールドを追加表示（6桁入力）
  - 「バックアップコードを使用する」リンクの表示
  - 2FA検証APIの呼び出し（`/api/v1/auth/verify-2fa`、`/api/v1/auth/verify-2fa/backup`）
  - _Requirements: 30.12_

- [x] 28.5 アクセシビリティ実装
  - `role="dialog"`, `aria-modal="true"`, `aria-labelledby="session-expired-title"`
  - フォーカストラップ実装（Tab/Shift+Tab循環）
  - Escキー無効化
  - `aria-live="assertive"` でセッション切れメッセージをスクリーンリーダーに通知
  - _Requirements: 30.6, 30.18, 30.19, 30.20_

- [x] 28.6 レスポンシブ対応
  - デスクトップ: `max-w-md` 中央配置
  - モバイル（< 768px）: フルスクリーンに近いレイアウト
  - _Requirements: 30.21_

#### 29. グローバルレイアウトへの統合

- [x] 29.1 SessionExpiredModal のグローバル配置
  - `App.tsx` または認証済みレイアウトにSessionExpiredModalを配置
  - `useAuth()` から `sessionExpiredDuringOperation`, `user`, `handleReauthSuccess`, `navigateToLogin` を取得して Props に渡す
  - 全ての認証済み画面で一貫してモーダルが表示されることを保証
  - _Requirements: 30.1, 30.2, 30.3_

#### 30. 単体テスト・Storybook

- [x] 30.1 SessionExpiredModal 単体テスト
  - `frontend/src/__tests__/components/SessionExpiredModal.test.tsx` を新規作成
  - テストケース:
    - `isOpen=false` 時にモーダルが表示されないこと
    - `isOpen=true` 時にモーダルが表示されること
    - メールアドレスが自動入力されていること
    - パスワード入力 → 再ログインボタンクリック → 成功時にコールバックが呼ばれること
    - 認証失敗時にエラーメッセージが表示されること
    - 3回連続失敗後に「ログイン画面へ移動」ボタンが表示されること
    - ネットワークエラー時のメッセージとリトライボタン表示
    - 2FA要求時にTOTPフィールドが表示されること
    - Escキーでモーダルが閉じないこと
    - フォーカストラップが機能すること
    - aria属性が正しく設定されていること
    - レスポンシブレイアウトの検証
  - _Requirements: 30.1-30.21_

- [x] 30.2 Storybook ストーリー作成
  - `frontend/src/components/SessionExpiredModal.stories.tsx` を新規作成
  - ストーリー: Default, WithError, With2FA, ConsecutiveFailures, NetworkError, Mobile
  - _Requirements: 30.4, 30.12, 30.16, 30.17, 30.21_

#### 31. E2Eテスト

- [x] 31.1 セッション切れモーダルE2Eテスト
  - `e2e/specs/auth/session-expired-modal.spec.ts` を新規作成
  - テストシナリオ:
    - フォーム入力中にトークン期限切れ → モーダル表示 → 再認証 → 入力データ保持確認
    - 再認証3回連続失敗 → ログイン画面遷移ボタン表示
    - 2FAユーザーのモーダル再認証フロー
    - モーダル表示中にEscキーで閉じないことの確認
  - _Requirements: 30.1-30.21_

---

**Phase 7 サマリー**:
- **メジャータスク数**: 6（タスク26-31）
- **サブタスク数**: 15
- **新規ファイル**: 4（SessionExpiredModal.tsx, SessionExpiredModal.test.tsx, SessionExpiredModal.stories.tsx, session-expired-modal.spec.ts）
- **既存ファイル変更**: 3（client.ts, AuthContext.tsx, App.tsx）
- **要件カバレッジ**: 要件30（全21受入基準）を完全にカバー

**推奨実装順序**:
1. タスク26 → タスク27 → タスク28 → タスク29 → タスク30 → タスク31（順次依存）

**並列実行可能タスク**:
- タスク28.5（アクセシビリティ）と タスク28.6（レスポンシブ）は並列可能
- タスク30（単体テスト/Storybook）と タスク31（E2E）は並列可能

## タスク32: 公開鍵配布のキャッシュ制御（要件31）

**経緯**: site-survey の Task 115.127 段6 で、E2E の「適切なCache-Controlヘッダーが設定されていること」が観測結果で主張を包む構造により恒久的に緑になっていたことが判明した。実装は `Cache-Control` を一切設定しておらず、かつ**本仕様に JWKS の記述が無かった**ため、誰も決めていない仕様を検証している状態だった。利用者の判断（2026-08-22）により、要件へ昇格して実装することとした。

- [x] 32.1 公開鍵配布エンドポイントにキャッシュ制御を実装する
  - `backend/src/routes/jwks.routes.ts` の応答に `Cache-Control` を設定する。有効期間は300秒（5分）とする
  - 値の根拠を注釈に残すこと。**鍵の入れ替えの猶予期間（`JWT_PUBLIC_KEY_OLD` が設定されている期間）より十分に短いこと**が要件6の趣旨である。アクセストークンの既定有効期限15分より短い値を選んでいる
  - 有効期間は本番コードの定数として一元管理し、検証側が同じ定数を参照できるようにすること。**検証が本番の算出を再実行する形にしないこと**（期待値は具体値で書くこと）
  - 単体テストで、応答に `Cache-Control` が含まれ有効期間が300秒であることを確認できること
  - _Requirements: 31.4, 31.5, 31.6_
  - _Boundary: 公開鍵配布エンドポイントの応答ヘッダー_
  - **処遇（コミット `af75c660` の作業ツリー、2026-09-26 にリポジトリルートで実測）**: `backend/src/routes/jwks.routes.ts` に公開定数 `JWKS_CACHE_MAX_AGE_SECONDS = 300` を置き、成功応答の `res.json` の直前で `Cache-Control: public, max-age=300` を設定した（500 応答には付けない）。値の根拠は注釈に残した——鍵の入れ替えの猶予期間（design.md の鍵ローテーション手順 T〜T+30日）より十分に短く、アクセストークンの既定有効期限 15 分（`security.constants.ts` の `ACCESS_TOKEN_EXPIRY: '15m'`）より短い。要件・設計に `public` / `private` の指定は無く、公開鍵は秘匿情報を含まないため共有キャッシュを許す `public` とした
  - **検証**: 単体テスト `backend/src/__tests__/unit/routes/jwks.routes.test.ts` の `describe('キャッシュ制御')` に2件を追加した——応答ヘッダーが `'public, max-age=300'` と一致すること（`@requirement` 31.4 / 31.5）、定数が `300` であり 30日（`2_592_000`）と15分（`900`）より小さいこと（31.5 / 31.6）。期待値はいずれも具体値。**RED**: フラグ OFF で `expected undefined to be 'public, max-age=300'` により1件が落ち、ON で10件緑、フラグ撤去後も10件緑。独立レビューが `res.set` の削除・`max-age=3000`・定数 3000 の変異をいずれも赤で再現した。backend 単体 5740件・type-check・lint は緑
  - **関門**: `check:req-coverage` は基線から EXIT 1 のまま、本スペックの受入基準は 358→361/388（31.4 / 31.5 / 31.6 が単体の印で被覆）。`count:coverage-marks` は本スペック 461→464。`check:req-exclusions` / `check:design-code-refs` / `check:design-path-refs` / `check:design-measurement-freshness` は差分なし
  - **申し送り（32.2 で必ず扱うこと）**: (i) 実装は test 環境（tsx watch）へ即反映され、`e2e/specs/api/jwks.spec.ts` のキャッシュ制御の検証に置かれた `test.fail()` は「落ちるはずが通った」として赤になる。**本項を含むブランチの push は 32.2 の完了後に行うこと**。(ii) `e2e/requirement-exclusions.json` の REQ-31.4 / 31.5 / 31.6 は pending-implementation のまま「実装が存在しない」と述べており、本項で事実と合わなくなった。32.2 の対象要件は 31.4 / 31.5 だけで、**31.6 の除外の処遇（削除するか、代替検証を上記の単体テストへ書き換えるか）は担当が明記されていない**
  - **検証（親が承認後に新鮮な証拠で再実行）**: `npm --prefix backend run test -- jwks` 10/10、backend type-check EXIT=0

- [x] 32.2 公開鍵配布の受入検証からラチェットを外す
  - `e2e/specs/api/jwks.spec.ts` の「キャッシュ制御: 適切なCache-Controlヘッダーが設定されていること」に置かれた `test.fail()` を外す
  - 主張を要件31.5 の具体値（300秒）と突き合わせる形へ強化すること。**「定義されている」「public か private か max-age を含む」といった弱い主張のままにしないこと**
  - あわせて `@requirement user-authentication/REQ-31.4, 31.5` を付与し、被覆に計上されるようにすること
  - **変異検証**: ヘッダーの設定を外すと当該の検証が落ちることを実測すること
  - _Depends: 32.1_
  - _Requirements: 31.4, 31.5_
  - _Boundary: 公開鍵配布のE2E_
  - **処遇（コミット `4dd8f37d` の作業ツリー、2026-09-26 にリポジトリルートで実測）**: `e2e/specs/api/jwks.spec.ts` の「キャッシュ制御: 適切なCache-Controlヘッダーが設定されていること」から `test.fail()` を外し、主張をステータス 200 と `cache-control` が `'public, max-age=300'` と一致すること（具体値。本番定数は参照しない）へ強めた。旧来の `toBeDefined` / `toMatch(/public|private|max-age/)` は残していない。`@requirement user-authentication/REQ-31.4` / `REQ-31.5` を同ファイルの 31.1〜31.3 と同じ書式で付与した。被覆印とラチェットの無い除外の同居は `coverage-tag-coexistence:no-ratchet` で禁じられるため、`e2e/requirement-exclusions.json` の REQ-31.4 / 31.5 の除外を取り下げた。**REQ-31.6 は利用者の裁定（2026-09-26「(A) 実態どおりに書き換える」）により**、値の選び方への制約で E2E から観測できないため除外に残し、分類を pending-implementation → integration-test、代替検証を method: unit-test / tool: Vitest（`backend/src/__tests__/unit/routes/jwks.routes.test.ts` の定数の検証）へ改めた（同じ組み合わせの既存除外は17件）。集計は総数 157→155、pending-implementation 4→1、integration-test 38
  - **検証（独立レビューが再現）**: `npm run test:e2e -- e2e/specs/api/jwks.spec.ts` は 10/10 で緑（実装者2回・レビュー1回）。**変異**: `jwks.routes.ts` の `res.set` の一行を外すと当該の検証が `toBe` の不一致で落ちる（9/10、EXIT=1）。復元は blob `ccac2729` の一致で確かめ、再実行は 10/10。`check:req-exclusions`（155 件、同居の違反なし）/ `check:e2e-guards` / `check:e2e-selfjudge` / `count:coverage-marks`（本スペック 464→466）/ prettier / eslint は EXIT 0。`check:req-coverage` は基線から EXIT 1 のまま、method:none は 3→0
  - **取り下げで赤くなった上流所管の関門（HEAD では緑）**: `check:req-exclusions:selftest`（`promiselessEntry` が実データの method:none の除外を前提にしており、0件で中断）、`check:design-measurement-freshness`（site-survey の design.md を錨にする5宣言: 除外総数 157→155、pending 4→1、promiseless 3→0、自己検査を引く2宣言が空）、`check:design-measurement-freshness:selftest`（1/56）。いずれも site-survey の所管であり下流は書き換えていない。デバッグ調査は、境界内で関門を赤くせずに本項を実装する方法は無いと結論した（印を付けずにラチェットだけ外す案は本文の要求に反し、31.6 を method:none のまま残す案でも件数の宣言は赤くなる）。**利用者の判断（2026-09-26）で本項はローカルにコミットし、上流へ起票して待つ**。上流が解決するまで当該ブランチは push できない
  - **上流待ちの解除（2026-09-27）**: site-survey 115.334 は `b36ea8ce` で解決し、`check:req-exclusions:selftest`・`check:design-measurement-freshness`・`check:design-measurement-freshness:selftest` がいずれも EXIT=0 に戻ったことを親が確かめたため `[x]` とした。解除前の注記: site-survey スペックの Task 115.334（除外台帳の自己検査の対照を合成データへ改めることと、除外の件数を固定した5宣言の貼り直し。親が上流の tasks.md へ実際に書き込み済み）の解決待ち。変更そのものは承認・コミット済み。`[x]` は 115.334 の解決後に関門が緑へ戻ったことを確かめてから付けること

- [x] 32.3 (P) 公開鍵配布の既存の受入基準を要件へ結線する
  - 要件31.1〜31.3（JWKS形式での応答・旧公開鍵の併載・`alg`/`use`/`kid` の付与）は実装済みであり、`e2e/specs/api/jwks.spec.ts` に検証も存在する
  - 当該の検証へ `@requirement user-authentication/REQ-31.1` 等を付与し、被覆に計上されるようにすること
  - **実装が既にあることを確認したうえで付与すること。**タグだけ付けて被覆を埋める形にしないこと
  - _Requirements: 31.1, 31.2, 31.3_
  - _Boundary: 公開鍵配布のE2Eの要件タグ_
  - **処遇（コミット `8546b446` の作業ツリー、2026-09-26 にリポジトリルートで実測）**: 要件 31.1〜31.3 の実装が `backend/src/routes/jwks.routes.ts` にあることを確かめた（`{ keys }` 形式の応答、`JWT_PUBLIC_KEY_OLD` による旧鍵の併載、`ensureRfc7517Compliance` による `alg` / `use` / `kid` の付与）。被覆印は `f11f09a5` で既に付いていたため、**印を検証ごとに見直し、主張が受入基準に届いていないものを正した**。本節の前提「検証も存在する」は 31.2 については成り立っていなかった
    - **31.1**: 印は形式だけを確かめる「RFC 7517準拠: レスポンスがkeysプロパティを持つJWKS形式であること」にあり、`{keys: []}` でも緑になった（独立レビューの差し戻し1回）。主張は変えずに、鍵が1本以上あることと kty / crv / x を主張する「RFC 7517準拠: 公開鍵がEdDSA (OKP) 形式であること」にも印を付け、形式と現在の鍵の配布の両方を結線した
    - **31.2**: 印の付いた E2E は `keys.length > 0` しか主張しておらず、test 環境には `JWT_PUBLIC_KEY_OLD` が無い（応答は `current` の1本のみ）ため偽の被覆だった。**利用者の裁定（2026-09-26「(A) 印を単体テストへ移す」）**に従い、E2E から印を外してテスト名を主張どおり「鍵の配布: keys配列が空でないこと」へ改め（主張は不変）、旧鍵を設定して2本と kid の順を主張する `backend/src/__tests__/unit/routes/jwks.routes.test.ts` の「should include old public key when JWT_PUBLIC_KEY_OLD is set」へ印を付けた
    - **31.3**: 印は `kid` の検証にしか無かったため、`use`（`sig`）と `alg`（`EdDSA`）の検証にも付けた
  - **変異（独立レビューが両方を再現）**: 旧鍵を加える行を外すと単体テストで 31.2 の検証だけが `expected 1 to be 2` で赤。現在の鍵を加える行を外すと（tsx watch の再読込を `touch backend/src/index.ts` と curl の `{"keys":[]}` で確認）、E2E で EdDSA（31.1）・kid / use / alg（31.3）・「鍵の配布」の5件が赤、形式の検証は緑のまま。いずれも復元後 `git hash-object` が HEAD の blob `ccac2729` と一致し、E2E 10/10・単体 10/10 が緑
  - **関門**: `check:req-exclusions` 緑（155 件。31.1〜31.3 の除外は無い）、被覆は 2735/2890 で不変（31.1 / 31.3 は `e2e/specs/api/jwks.spec.ts`、31.2 は単体テストが被覆）、`count:coverage-marks` の総数は不変（jwks.spec.ts 5→4、jwks.routes.test.ts 3→4）。prettier / eslint 合格。`check:req-coverage` は基線から EXIT 1（要件31とは無関係の未被覆）
  - **検証（親が承認後に新鮮な証拠で再実行）**: `npm --prefix backend run test -- jwks` 10/10、`check:req-exclusions` EXIT=0

## タスク33: 除外一覧が名乗る検証道具名を実体へ揃える

**経緯**: site-survey の Task 115.213 が設計文書に滞留していた未起票の提案を台帳化し、その `### 判定の一覧` の行7「他機能スペックの除外一覧の Jest 道具名」を**後続タスクへ送る**と裁定した。site-survey の Task 115.238 が申し送りを実行して本節を起こした。**所有権は本スペックにある。** site-survey は自機能分 32 件を Task 115.121 で既に Vitest へ改めており、現場調査スペックの所管は 0 件である。

**測った事実**（いずれもコミット `9e63637`、2026-09-02 にリポジトリルートで実測）:

- **本リポジトリに Jest は存在しない。** `find . -name 'jest.config*' -not -path '*/node_modules/*' | wc -l` の出力が `0`。`package.json` / `backend/package.json` / `frontend/package.json` の依存に `jest` は無く、名前に jest を含むのは `frontend/package.json` の `@testing-library/jest-dom`（Vitest から使う照合子の集まりであって走者ではない）だけである
- **単体・統合の走者は backend / frontend とも Vitest である。** 両者の `npm test` はいずれも `vitest run` であり、`backend/vitest.config.ts` / `backend/vitest.integration.config.ts` / `frontend/vitest.config.ts` が実在する
- **利用の実測**: `grep -rlE "from ['\"]vitest['\"]" backend/src frontend/src --include=*.ts --include=*.tsx | wc -l` の出力が `757` である。**同じ走査根・同じ glob** で `grep -rlE "from ['\"]@jest/globals['\"]|\bjest\.(fn|mock|spyOn)\(" backend/src frontend/src --include=*.ts --include=*.tsx | wc -l` を測ると出力は `0` である。**総数 `757` を併記するのは、`0` だけでは「走査根を読めていない」場合と区別できないためである**——同じ式を実在しないパスへ当てても出力は同じく `0` になる（2026-09-02 に実測）
- **提案が生きていること**: `node -e "const j=require('./e2e/requirement-exclusions.json');const k=j.exclusions.filter(e=>/Jest/.test(e.alternativeVerification.tool));console.log(k.length, k.filter(e=>e.id.startsWith('site-survey/')).length)"` の出力が `64 0`（後の `0` が現場調査スペックの分）
- **機械保証は無い。断定でなく変異で示す**（115.235 の作法）: `e2e/requirement-exclusions.schema.json` は `tool` を `{ "type": "string", "minLength": 1 }` としか定めず、道具の実在を見ない。実在しない道具名 `Kaboomtest 9000 / Nonexistent Runner` へ一件を差し替える変異を当てても `npm run check:req-exclusions` は 205 件を検査して終了コード 0 のままである（2026-09-02 に実測。変異は複製からの書き戻しで復元し、blob ハッシュが `HEAD` と一致することで確かめた）

**是正すると別の関門が赤くなる。着手前に読むこと**: 上の `node -e` の出力 `64 0` は `scripts/design-measurements.json` の宣言 `jest-alternative-verification-exclusions` に固定されており、`.kiro/specs/site-survey/design.md` の台帳の再現コマンド 5 の行と双方向で突き合わされる。**一件でも道具名から Jest を落とすと `npm run check:design-measurement-freshness` が「expected=`64 0` actual=`63 0`」として終了コード 1 で落ちる**（`company-info/REQ-6.9` の道具名を実在しない `Kaboomtest 9000 / Nonexistent Runner` へ差し替える変異を実際に当てて実測。2026-09-02、コミット `9e63637` にリポジトリルートで実測。変異は事前複製からの `cp` で復元し、`git hash-object e2e/requirement-exclusions.json` が `HEAD` の blob `77d4bb8443f19bc5c2de768c866eae1943175a6d` と一致することで確かめた）。宣言の解除と台帳の追随は**現場調査スペックの Task 115.280 が所管する**。

**同じ変異を当てたまま測った他の関門の実測**（走査の範囲は日本語でなくコマンドで宣言する。2026-09-02、コミット `9e63637` にリポジトリルートで実測）: 測ったのは `npm run` に与える名で `check:req-exclusions` / `check:req-exclusions:selftest` / `check:req-coverage` / `check:trace-coverage` / `check:design-refs` / `check:design-code-refs` / `check:design-path-refs` / `check:cf-evidence` / `check:steering-refs` / `check:steering-idents` / `check:steering-test-tree` / `lint` / `type-check` / `format:check` の **14 本**である。**いずれも基線と同じ終了コードのままであった。ただし `check:req-coverage` は基線から既に終了コード 1 であり（到達被覆 2632/2684 = 98.1%、未カバー 215 件）、変異の前後で変わらない**——「14 本が緑のままであった」のではない。**終了コードが動かないことと出力が動かないことも別である**: 14 本のうち 13 本は基線と出力まで一致したが、`check:req-coverage` だけは除外一覧の監査の内訳が「リポジトリ外の代替検証: 32件 / リポジトリ内検証あり: 22件」から「33件 / 21件」へ変わる（差分はこの 2 行のみで、終了コードも被覆率も動かない）。**着手時にはこの 14 本と `check:design-measurement-freshness` を自分で測り直し、実測日とコミットハッシュを添えること**（115.212 の規約）。

**是正先**:

1. `e2e/requirement-exclusions.json` の下表の `alternativeVerification.tool`
2. 本スペックの設計文書——**ただし実測では該当が 0 件である。** `for f in .kiro/specs/*/design.md; do printf '%s %s\n' "$f" "$(grep -c Jest "$f")"; done` を走らせると、`Jest` を挙げる設計文書は 13 スペックのうち `site-survey` の 1 件（6 箇所）だけで、他の 12 スペックはいずれも `0` である（2026-09-02 に実測）。台帳の行7 は是正先に「各機能スペックの設計文書」を挙げているが、起票の時点で当たりが無い。**この `0` は着手時に測り直すこと**

**本スペックの所管は 12 件で、全件を次に挙げる**（2026-09-02 に実測。抜き取りではない）。**この 12 件は id に機能名の接頭辞を持たない。** 機能名を冠さない旧来の識別子は本スペックへ帰属する（`scripts/check-requirement-exclusions.ts` の `DEFAULT_FEATURE` が `user-authentication` であり、被覆率側の `normalizeExclusionId` と同じ規則である）。`REQ-24` / `REQ-25` は `.kiro/specs/user-authentication/requirements.md` の `### 要件24: フォールトトレランス（障害耐性）` と `### 要件25: データ整合性とトランザクション管理` に実在する（2026-09-02 に実測）:

| id | 現在の `alternativeVerification.tool` |
|---|---|
| `REQ-24.3` | `Jest / Vitest with mock` |
| `REQ-24.6` | `Jest / Toxiproxy` |
| `REQ-24.7` | `Jest with log spy` |
| `REQ-24.8` | `Jest with mock` |
| `REQ-25.6` | `Jest / Prisma` |
| `REQ-25.8` | `Jest / Concurrent requests` |
| `REQ-25.1` | `Jest / Prisma` |
| `REQ-25.2` | `Jest / Prisma` |
| `REQ-25.3` | `Jest / Prisma` |
| `REQ-25.4` | `Jest / Prisma` |
| `REQ-25.5` | `Jest / Prisma` |
| `REQ-25.7` | `Jest / Prisma` |

- [x] 33.1 除外一覧の道具名を実体へ揃える
  - 上表 12 件の `alternativeVerification.tool` から、実在しない `Jest` を取り除く
  - **先例に揃えること**: site-survey は Task 115.121 で自機能分 32 件を「道具名の先頭 `Jest` を `Vitest` へ置換し、`React Testing Library` / `Supertest` などの併記部分は据え置く」形で是正した。`.kiro/specs/site-survey/design.md` の `**あわせて是正した除外一覧の記述**` に続く項が、その形を逐語で記録している
  - **`REQ-24.3` の `Jest / Vitest with mock` は、`Jest` を落とすだけで `Vitest with mock` になる。** 先頭を置換すると重複になるため、置換ではなく除去であること
  - **`REQ-24.7` の `Jest with log spy` と `REQ-24.8` の `Jest with mock` は区切りが `/` ではない。** 先頭語だけを見る一括置換では取りこぼす
  - **`REQ-24.6` の `Toxiproxy` は併記の側も確かめること。** `toxiproxy` は npm の依存ではなく単体の実行体であるため、root / backend / frontend のいずれの `package.json` の依存にも無いこと（2026-09-02 に実測）は不在の証明にならない。**接続断を実際に模倣している手段を測ってから書くこと**
  - **`Prisma` は実在する**（`backend/package.json`。2026-09-02 に実測）ため据え置いてよい。`REQ-25.8` の `Concurrent requests` は道具名ではなく手法の記述であり、走者名との併記として残すか `description` 側へ寄せるかを判断すること
  - **道具名だけを機械的に置換して終えないこと。** 除外は受入基準を分母から丸ごと外すため、`description` が約束する代替検証が現に存在するかを一件ずつ確かめること。存在しないなら道具名の是正ではなく除外の取り下げが要る
  - **JSON の整形は `npm run format:check` では見られない。** リポジトリルートの `format:check` は `prettier --check "e2e/**/*.{js,ts}" "playwright.config.{js,ts}" "scripts/**/*.ts"` であって JSON を含まず、`lint-staged` も `*.{js,ts}` だけを対象とする（2026-09-02 に実測）。`npx prettier --check e2e/requirement-exclusions.json` を直接走らせること（現況は整形済みで終了コード 0。同日に実測）
  - **検証**: `npm run check:req-exclusions` が緑であること、および上の `node -e` の出力の第一値が本スペックの件数だけ減っていること
  - _Depends: site-survey スペックの Task 115.280（`64 0` の宣言の解除と台帳の追随）_
  - _Boundary: 本スペックが所管する除外項目の `alternativeVerification.tool`_
  - **処遇（コミット `0459f048` の作業ツリー、2026-09-26 にリポジトリルートで実測。利用者の裁定「取り下げて後続を起票」）**: 道具名を是正する前に、12 件の代替検証が実在するかを一件ずつ確かめた。**`description` の約束を満たす検証は 0 件だった**。部分的な検証にとどまるのは 3 件——24.3 は `backend/src/__tests__/unit/services/email.service.test.ts` がキュー投入・`attempts: 5`・exponential を主張するが間隔を見ず、しかも実装は Bull の `(2^n−1)×60s`（1分・3分・7分・15分）で条文の 1分・5分・15分・1時間・6時間と一致しない。25.1 は `auth.integration.test.ts` が登録の結果だけを、25.2 は `database.integration.test.ts` が Prisma 一般のロールバックだけを見る。24.7 は実装（`rbac.service.ts`）があるが検証が無い。24.6 / 24.8 / 25.3 / 25.4 / 25.5 / 25.6 / 25.7 / 25.8 は実装も無い。併記の `Toxiproxy` はリポジトリの中で一度も使われていない（親も `git grep` で確認）。確かめる対象の無い条文を分母から外すのは偽の宣言になるため、道具名は是正せず、`e2e/requirement-exclusions.json` から 12 件を取り下げて未被覆として分母へ戻した（summary: `totalExclusions` 155→143、`fault-tolerance` 14→10、`data-integrity` 27→19、`note` に経緯を追記）。実装と検証はタスク35 として起票した
  - **関門（前後の実測）**: `node -e` の出力は `48 0` → `36 0`（第一値が本スペックの 12 件だけ減り、本スペック分で `Jest` を名乗る除外は 0 件）。`check:req-exclusions` EXIT=0（155→143 件）、`npx prettier --check e2e/requirement-exclusions.json` EXIT=0。`check:req-coverage` は基線から EXIT=1 で FAILED の種類は不変——適用対象 2735→2747、到達被覆 2700/2735（98.7%）→ 2700/2747（98.3%）、本スペックの E2E 適用対象 99.4%→96.3%、未カバー受入基準 2→14 件。`count:coverage-marks` は不変。`check:design-measurement-freshness` / `:selftest` は上流 115.334 に由来して基線から EXIT=1 で、本件で実測値が動いたのは既に赤だった `requirement-exclusions-total`（actual 155→143）だけ、新しく赤になった宣言は無い（`jest-alternative-verification-exclusions` は版固定で `64 0` のまま）。`check:req-exclusions:selftest` は上流 115.334 に由来して基線から停止したまま。本スペックの設計文書の `grep -c Jest` は 0
  - **申し送り**: `requirement-exclusions-total` の現況 143 を site-survey 115.334 へ追記した。REQ-24.1 / 24.2 の道具名 `Toxiproxy` も偽りだが `Jest` を含まず本項の範囲外（別途の扱いを要する）

## タスク34: 認証のE2Eに残る返り値を使わない待機を撤去する

**経緯**: site-survey の Task 115.108 が新設した検査の洗い出しで、認証のE2E2箇所に**何も待たない待機**が残ることが判明した。同スペックは所管外として Task 115.154 を `_Blocked:_` に置いたが、**本スペックへ起票されないまま滞留していた**。site-survey の機能レベル検証がその断絶を検出し、申し送りを実行して本節を起こした。**所有権は本スペックにある。**

**実害は無い。体裁の問題である。** 2箇所とも直後に通信の傍受による本番経路の主張（`expect(...).toBe(true)`）があるため、**偽の緑ではない**。撤去しても検証の主張は一つも減らない。**起票の粒度をこれ以上大きくしないこと**——過大な起票は、実害のある起票を埋もれさせる。

**測った事実**（いずれもコミット `c3f3e9f6`、2026-09-08 にリポジトリルートで実測）:

- `e2e/specs/auth/session-expired-modal.spec.ts` の区間 `REQ-30.8: 有効な認証情報で再認証API呼び出しが行われる` に、述語が定数 `true` を返す待機が1件ある（`grep -cF 'await page.waitForFunction(() => true, {}, { timeout: getTimeout(5000) });' e2e/specs/auth/session-expired-modal.spec.ts` の出力が `1`）。註は「APIが呼び出されたことを確認」と述べるが、**述語は API の呼び出しを一切読まない**。実際に確認しているのは直後の `expect(loginApiCalled).toBe(true)` である
- `e2e/specs/auth/token-refresh.spec.ts` の区間 `アクセストークン有効期限の5分前に自動リフレッシュされる` に、本体が `return true;` で終わる待機が1件ある（入口は `grep -nF '// 注: 実際にはrouteハンドラーで検出されるため、このチェックは補助的' e2e/specs/auth/token-refresh.spec.ts`。当たりは1行）。**註自身が「補助的」と認めている**。実際に確認しているのは直後の `expect(backgroundRefreshCalled).toBe(true)` である
- **機械の関門は無い**: `npm run check:e2e-selfjudge` は「画面の中で判定を自前で書き起こす構造」を見る検査であり、**返り値を使わない待機は検出対象外である**（2026-09-08 に実行し、走査ファイル217件・画面へ送るスクリプト456件で検出0件・終了コード0。上の2件は在るまま通る）。**「画面へ送るスクリプト」の件数は他タスクのE2E編集で動く**——同日の起票作業中に 455 件から 456 件へ動いた。**動くのは母集団であって、上の2件が検出されないという性質ではない**

**着手前に測り直すこと**: `e2e/specs/**` は他のタスクが並行して編集しうる。上の2件が現存するかを取り直してから着手すること。**既に撤去されていれば本節は不要である**（site-survey の Task 115.155 と同じ形の差分零の完了になる。その場合は解消元を明記すること）。

- [x] 34.1 (P) 何も待たない2件の待機を撤去する
  - 上の2箇所を削る。**主張（`expect`）には触れないこと**——本節は無価値な一行を消すだけであり、検証の主張を増減させない
  - 待機を消したことで不安定になる場合は、**定数を返す述語で待つのではなく、実際に待ちたい条件を述語へ書くこと**。「短い待機でAPIコールの完了を待つ」型の固定時間待機へ置き換えないこと
  - **出口条件**: 上の2つの再現コマンドの出力がいずれも `0` になり、両ファイルの当該区間が緑のままであること
  - **`_Requirements:` を持たないのは意図である。** 本節は受入基準を実装せず、既存の主張を変えずに無価値な一行を消すだけである。当該区間が名乗る受入基準を挙げると偽の被覆申告になる
  - _Boundary: 認証のE2Eの待機（`session-expired-modal.spec.ts` / `token-refresh.spec.ts` の各1箇所）_
  - **処遇（コミット `d84f54cb` の作業ツリー、2026-09-26 にリポジトリルートで実測）**: 着手前に測り直すと2件とも残っていた（再現コマンド1 は `1`、token-refresh の入口 grep は 329 行目の1件）。`session-expired-modal.spec.ts` の区間「REQ-30.8: 有効な認証情報で再認証API呼び出しが行われる」から定数 `true` を返す `waitForFunction` とその註を、`token-refresh.spec.ts` の区間「アクセストークン有効期限の5分前に自動リフレッシュされる」から `return true;` で終わる `waitForFunction` とその註を削った（削除 11 行、追加 0 行、`expect` は不変）。削った待機はいずれも画面側で何も実行しておらず、判定は route ハンドラーのフラグ（`loginApiCalled` / `backgroundRefreshCalled`）に対する既存の `expect` が担う（独立レビューが HEAD の版を読んで確認）。代わりの待機は要しなかった
  - **検証**: 2つの再現コマンドの出力はいずれも `0`（親が承認後に新鮮な証拠で再実行）。`npm run test:e2e -- e2e/specs/auth/session-expired-modal.spec.ts e2e/specs/auth/token-refresh.spec.ts` は撤去前1回・撤去後2回（実装者）と1回（独立レビュー）でいずれも 31/31 緑・Flaky 0。`check:e2e-guards` / `count:coverage-marks` は前後で出力同一、`check:e2e-selfjudge` は検出0のまま（画面へ送るスクリプトが 495→493 件へ減ったのは削った2件の分）。eslint / prettier 合格
  - **範囲外の観測（起票はしていない）**: 同じ REQ-30.8 の区間に、撤去前からある固定時間の待機 `await page.waitForTimeout(1000);`（註「短い待機でAPIコールの完了を待つ」）が残る。本節が避けるべき型として名指す形であり、クリック前に仕掛けた `page.waitForRequest('**/api/v1/auth/login')` を待つ形への置き換えが後続の候補である。`token-refresh.spec.ts` が `networkidle` を同期点にしている点も同系統の弱さ（優先度はさらに低い）

_申し送り元: site-survey スペックの Task 115.154（同スペックでは所管外としてブロック）_

## タスク35: 要件24・25（障害耐性・データ整合性）を実装し検証する

**経緯**: タスク33.1 は、除外一覧の道具名 `Jest` を是正する前に、12 件（REQ-24.3 / 24.6 / 24.7 / 24.8 / 25.1〜25.8）の代替検証が実在するかを一件ずつ確かめた。`description` の約束を満たす検証は 0 件で、8 件は実装も存在しなかった。利用者の裁定「取り下げて後続を起票」（2026-09-26）に従い、12 件は除外から取り下げて未被覆として分母へ戻した。本節はその後続である。**所有権は本スペックにある。** 各項の完了条件は、**条文を直接主張する検証（Vitest の単体または統合テスト、`@requirement user-authentication/REQ-…` の被覆印付き）を置き、それが変異で現に赤くなることを実測する**ことである。

**測った事実**（コミット `0459f048`、2026-09-26 にリポジトリルートで実測）: 各項に記す。

- [x] 35.1 メール再送の間隔を条文へ合わせる
  - 条文 24.3（逐語）: 「WHEN 外部メールサービスが応答しない THEN Authentication Serviceはメール送信をキューに保存し、最大5回までリトライ（1分、5分、15分、1時間、6時間後）を実行しなければならない」
  - 実測: `backend/src/services/email.service.ts:87-93` に `RETRY_DELAYS = [1分, 5分, 15分, 1時間, 6時間]` があるが、`:178-186` 等の `emailQueue.add` は `attempts: 5, backoff: { type: 'exponential', delay: RETRY_DELAYS[0] }` を渡している。Bull 4.16.5 の exponential は `(2^n − 1) × delay`（`backend/node_modules/bull/lib/backoffs.js:12-15`）であり、実際の間隔は 1分・3分・7分・15分で、`RETRY_DELAYS[1..4]` は使われていない
  - 実測: 既存の検証 `backend/src/__tests__/unit/services/email.service.test.ts` の `:229` の検証（`:239` の `attempts: 5`）/ `:244` の検証（`:256` の `delay: expect.any(Number)`）は間隔を見ていない
  - 条文の「最大5回までリトライ」が初回を含む 5 回（`attempts: 5`）か初回＋リトライ 5 回（`attempts: 6`）かを、間隔が 5 つであることを踏まえて決めてから実装すること
  - 実装: Bull のカスタム backoff 戦略（`settings.backoffStrategies`）で `RETRY_DELAYS[attemptsMade − 1]` を返し、4 種のジョブすべてに適用する
  - 検証: 戦略関数が n = 1..5 に 60000 / 300000 / 900000 / 3600000 / 21600000 を返すこと、4 種のジョブがその戦略名で投入されることを主張する
  - _Requirements: 24.3_
  - _Boundary: EmailService のキュー投入オプションと backoff 戦略、およびその単体検証_
  - **処遇（コミット `edc68558` の作業ツリー、2026-09-26 にリポジトリルートで実測）**: 条文 24.3 の「最大5回までリトライ（1分、5分、15分、1時間、6時間後）」は間隔が 5 つ挙がっているため、初回に続くリトライを 5 回と読み、Bull の `attempts: 6` とした（design.md の EmailService 節へ「再送（要件24.3）（2026-09-26 タスク35.1 で追記）」として記録。既存の記述は残した）。組み込みの exponential（`(2^n−1)×60s` で実際は 1分・3分・7分・15分）をやめ、`backend/src/services/email.service.ts` のキュー生成時に `settings.backoffStrategies` へカスタム戦略 `email-retry-schedule` を登録した。戦略は n 回目の失敗の後に `RETRY_DELAYS[n−1]` を返し、4 種のジョブ（招待・パスワードリセット・2FA 有効化・管理者ロール変更アラート）すべてをこの戦略名と `attempts: 6` で投入する。Bull 4.16.5 の `lib/job.js`（`attemptsMade++` の後 `attemptsMade < attempts` の間だけ戦略を呼ぶ）と `lib/backoffs.js`（カスタム戦略を組み込みより優先し `(attemptsMade, err, strategyOptions)` で呼ぶ）で、戦略が n=1..5 で呼ばれることを確かめた（独立レビューが再確認）
  - **検証**: `backend/src/__tests__/unit/services/email.service.test.ts` に `@requirement user-authentication/REQ-24.3` を付け、本番の経路で Bull へ渡した戦略が n=1..5 に 60000 / 300000 / 900000 / 3600000 / 21600000 を返すこと、4 種の投入オプションが `{ attempts: 6, backoff: { type: 'email-retry-schedule' } }` であることをリテラルで主張した。**RED**: フラグ OFF で 10 件失敗、ON で 20/20、フラグ撤去後も 20/20。変異（5分→3分／1時間→30分／exponential への回帰／attempts を 5）はいずれも赤（独立レビューが再現）。全単体 5744 件・type-check・lint 緑。`check:req-coverage` は本スペックの受入基準 361→362/388（24.3 が被覆へ）
  - **独立レビューの差し戻し（1回）**: 被覆印によって上流 site-survey の宣言 `featureless-headers-resolvable-by-own-feature-after-115308` が 584→585 で新たに赤くなり、その申し送りが無かった（テストファイルが名乗る機能名が1つになり、機能名なしヘッダーが解決可能側へ移ったため）。ヘッダーに機能名を付ける回避は別の宣言を赤くするため採らず、**親が上流 115.334 へ増分を追記した**（33.1 と同じ作法）。実装とテストのコードは変えていない
  - **上流待ちの解除（2026-09-27）**: site-survey 115.334 は `b36ea8ce` で解決し、`check:req-exclusions:selftest`・`check:design-measurement-freshness`・`check:design-measurement-freshness:selftest` がいずれも EXIT=0 に戻ったことを親が確かめたため `[x]` とした。解除前の注記: site-survey スペックの Task 115.334（本項の被覆印に由来する `featureless-headers-resolvable-by-own-feature-after-115308` 584→585 の貼り直しを含む。親が上流の tasks.md へ追記済み）の解決待ち。実装そのものは承認・コミット済み。`[x]` は 115.334 の解決後に鮮度の関門で当該宣言が緑へ戻ったことを確かめてから付けること

- [x] 35.2 DB 接続タイムアウト時のリトライを実装する
  - 条文 24.6: 最大 3 回、1 秒・2 秒・4 秒のエクスポネンシャルバックオフ
  - 実測: `backend/src/db.ts`（全 45 行）にリトライの実装は無い。`grep -rlE "retr(y|ies)" backend/src --include=*.ts`（テストを除く）の当たりは `redis.ts` と `rateLimit.middleware.ts` だけ。Toxiproxy はリポジトリのどこでも使われていない
  - 実装の範囲（接続確立時のみかクエリ単位か）と 24.1（タイムアウト時 503）との関係を design.md で決めること
  - 検証: 接続失敗を模したモックで、3 回まで再試行し間隔が 1000 / 2000 / 4000ms（偽の時計で測る）、4 回目は行わず失敗を返すことを主張する
  - _Requirements: 24.6_
  - _Boundary: `backend/src/db.ts`（または新設する接続ラッパー）とその単体検証_
  - **処遇（コミット `5a485c1f` の作業ツリー、2026-09-26 にリポジトリルートで実測）**: 再試行するのは接続の確立（pg のプールからの接続の取得）だけとし、クエリ単位では再試行しないと design.md の「## Error Handling」に日付付きで記録した（取得前には SQL が送られないため書き込みの二重実行は起きない）。`backend/src/db.ts` に `RetryingPool`（`pg.Pool` の派生）を新設し、PrismaPg へ `disposeExternalPool: true` で渡した（adapter-pg 7.3.0 の外部プール受け取りと `$disconnect` 時の後始末、通常のクエリ・対話型トランザクションがいずれもプールの `connect` を通ることを独立レビューがソースで確認）。ETIMEDOUT と pg-pool の2つのタイムアウト文言のときに限り 1000 / 2000 / 4000 ms の間隔で最大 3 回再試行し、4 回目は行わず最後のエラーを返す
  - **接続タイムアウト**: 要件の環境変数表の `DATABASE_CONNECTION_TIMEOUT`（既定 5000ms）で与える（`backend/src/config/env.ts` の `parseDatabaseConnectionTimeout`。正の整数のみ、表の書き方に合わせ単位 ms を付けた表記も受け付け、`5s` のような他の単位は拒否）。既存の `backend/.env.example` の同変数がこれで初めて読まれるようになった。pg の既定 0 は無制限で、そのままでは再試行が働かない
  - **独立レビューの差し戻し（1回）**: 初回はタイムアウトを設定しておらず、本番で pg-pool のタイムアウトが起きないため再試行が実質働かない（到達しない宛先で 8 秒後も待機のまま）と差し戻された。是正の過程で、親が当初指示した新しい変数名 `DB_CONNECT_TIMEOUT_MS` が承認済み requirements.md の `DATABASE_CONNECTION_TIMEOUT` と食い違うことを実装者が指摘し、要件の変数を使う形へ改めた。承認後、要件の表が既定値を `5000ms` と書くため本番で単位付きに設定されていると起動時に落ちる危険が指摘され、ms 付き表記の受け付けを加えた
  - **検証**: `backend/src/__tests__/unit/db.test.ts`（11 件、`@requirement user-authentication/REQ-24.6`。偽の時計で回数と間隔、ETIMEDOUT、pool.query の経路、結線、タイムアウトの既定 5000・上書き 1500・5000ms・`5s` と `0` の拒否）と `env.test.ts`（9 件）。**RED**: 初回はフラグ OFF で 4 件、タイムアウトの配線前に 3 件、ms 付き表記の実装前に 2 件が赤。変異（間隔 2000→3000、再試行 4 回、再試行 2 回、素の `pg.Pool` の配線、タイムアウトの撤去、ETIMEDOUT の判定の撤去、既定値 30000）はいずれも赤。**実測**: モックなしの `getPrismaClient().user.findFirst()` を到達しない宛先 10.255.255.1:5432・タイムアウト 200ms で実行すると、1/2/4 秒の間隔で 3 回再試行した後、約 8000ms で素の `Error`（Connection terminated due to connection timeout）として失敗した（実装者・独立レビューの双方）。backend 単体 5764 件・統合 914 件・type-check・lint 緑。`check:req-coverage` は本スペックの受入基準 362→363/388（24.6 が被覆）。鮮度の関門の赤の集合は着手前と同一（新しい赤は無い）
  - **範囲外（起票済み）**: 再試行を使い切った失敗の 503 への対応づけ（24.1）は 35.8、`DATABASE_RETRY_COUNT` は 35.9 へ回した
  - **検証（親が承認後に新鮮な証拠で再実行）**: `npm --prefix backend run test -- db env` 51/51、type-check EXIT=0、鮮度の関門の赤の集合は着手前と同一

- [x] 35.3 権限キャッシュ障害時の警告ログを検証する
  - 実測: 実装は既にある。`backend/src/services/rbac.service.ts:40-54` の `getUserPermissions` は `redis.get` の失敗時に `logger.warn({ error, userId }, 'Failed to get permissions from Redis cache')` を出して DB の取得へ進む
  - 実測: 検証が無い。`backend/src/__tests__/unit/services/rbac.service.test.ts:397` / `:477` は `invalidate*` の例外が漏れないことを見るだけで、`getUserPermissions` の障害経路もログも主張していない
  - 検証: `redis.get` を reject させたとき `logger.warn` が 1 回呼ばれること（spy）と、DB から取った権限が返ることを主張する。warn の削除または debug への格下げで赤くなることを変異で実測する
  - _Requirements: 24.7_
  - _Boundary: `rbac.service.test.ts` への検証の追加（実装に欠陥が見つかった場合に限り `rbac.service.ts`）_
  - **処遇（コミット `347f5242` の作業ツリー、2026-09-26 にリポジトリルートで実測）**: 実装（`rbac.service.ts` の `getUserPermissions`）は `redis.get` が失敗すると `logger.warn({ error, userId }, 'Failed to get permissions from Redis cache')` を出して DB の取得へ進み、条文 24.7（フォールバック時の警告ログ）と 24.2（DB から直接取得）に食い違いは無いため実装は変えていない。`backend/src/__tests__/unit/services/rbac.service.test.ts` に「getUserPermissions() の権限キャッシュ障害時」を追加し、`redis.get` の reject で warn がちょうど1回、対象ユーザーと障害を添えて呼ばれること、同じ文言で debug が呼ばれないこと、DB 由来の権限が返ること、キャッシュが読めるときは warn も DB 問い合わせも起きないことを主張した（`@requirement user-authentication/REQ-24.7`。24.2 は除外中のため印を付けていない）
  - **変異（独立レビューが再現）**: warn の削除・debug への格下げのいずれも障害経路の検証が赤（1 failed / 19 passed）。復元後 `rbac.service.ts` の hash は 58940794 で一致。backend 単体 5766 件・type-check・lint 緑。`check:req-coverage` で 24.7 は未被覆から被覆へ
  - **上流への申し送り**: 機能名なしのヘッダーを持つ当該ファイルに印が入ったため、上流の鮮度宣言 `featureless-headers-resolvable-by-own-feature-after-115308` の実測値が 585→586 へ動いた（着手前から赤）。親が site-survey 115.334 へ追記した
  - **範囲外の観測（起票はしていない）**: `e2e/requirement-exclusions.json` の REQ-24.2 の除外が代替検証に挙げる chaos-engineering（Docker stop redis / Toxiproxy）はリポジトリに存在しない。本項の障害経路の検証が 24.2 を単体レベルで実際に主張しているため、除外の代替検証をこの検証へ向け直す（または除外を取り下げて印を付ける）ことが後続の候補である
  - **上流待ちの解除（2026-09-27）**: site-survey 115.334 は `b36ea8ce` で解決し、`check:req-exclusions:selftest`・`check:design-measurement-freshness`・`check:design-measurement-freshness:selftest` がいずれも EXIT=0 に戻ったことを親が確かめたため `[x]` とした。解除前の注記: site-survey スペックの Task 115.334（本項の被覆印に由来する `featureless-headers-resolvable-by-own-feature-after-115308` 585→586 を含む。親が上流の tasks.md へ追記済み）の解決待ち。検証そのものは承認・コミット済み。`[x]` は 115.334 の解決後に当該宣言が緑へ戻ったことを確かめてから付けること

- [x] 35.4 登録・招待の処理をメール送信から切り離す
  - 実測: `EmailService.sendInvitationEmail`（`email.service.ts:177`）の本番からの呼び出しは 0 件。本番から呼ばれるのは `password.service.ts:302` と `user-role.service.ts:147` / `:286` だけで、`InvitationService.createInvitation`（`invitation.service.ts:45`）はメールを送らない
  - 実測: `password.service.ts:302` は `sendPasswordResetEmail` を await しており、キュー投入（Redis）が失敗すると `catch` で `RESET_TOKEN_INVALID` を返す
  - 招待メールを結線するか（design.md で決める）と、キュー投入が失敗しても招待・登録が成功することを実装する
  - 検証: キューの `add` を reject させても招待の作成（と登録）が Ok を返し DB の状態が成立することを主張する
  - _Requirements: 24.8_
  - _Boundary: InvitationService / AuthService / EmailService の結線と、その単体・統合検証_
  - **処遇（HEAD `6638f436` の作業ツリー、2026-09-27 にリポジトリルートで実測）**: 要件1.3「WHEN 招待トークンが生成される THEN Authentication Serviceは招待メールを対象メールアドレスに送信しなければならない」と design.md の招待フロー（`Backend->>Queue: メール送信ジョブをキュー` の後に `201 Created`）は結線を求めていると判断し、`InvitationService.createInvitation` が招待レコードの作成後に `EmailService.sendInvitationEmail` へ投入するよう結線した（`createInvitationRoutes` は既定で `EmailService` を渡す）。**これにより本番で招待メールが実際に送られるようになる**。条文24.8 は、メール送信（キュー投入を含む）の成否が招待・登録の成否を左右しないことと読んだ。投入は完了を待たず（Redis 無応答で HTTP 応答が止まらないように）、失敗は `logger.warn` に `err`（pino の標準シリアライザが効くキー）と `invitationId` を添えて残す。登録は EmailService を呼ばず構造上メールに依存しない。決定は design.md の InvitationService 節に日付付きで追記した
  - **検証**: `@requirement user-authentication/REQ-24.8`（投入の単体検証には REQ-1.3）を付けた——単体（`invitation.service.test.ts`: 投入の reject で Ok と `{ err, invitationId }` の warn 1回、無応答でも1秒以内に Ok、投入が1回）、ルート（`invitation.routes.test.ts`: reject でも 201）、統合（`invitation-email-decoupling.integration.test.ts`: 実 DB で Bull の `add` を reject させ招待が pending で保存され、その招待による登録でユーザー作成・ロール付与・招待の used 化が成立。本物のロガーの err シリアライザを通した warn の引数に障害の message と stack が残る）。**RED**: フラグ OFF で単体4件・ルート1件が赤。変異5種（await して catch しない／await して catch する／warn の削除／呼び出しの削除／ログのキーを `error` に戻す）はいずれも赤（独立レビューが再現）。backend 単体 5771 件・統合（auth / invitation）・type-check・lint 緑。E2E `invitations.spec.ts` 16 件緑で、Mailpit に招待メール3通が届き登録 URL を含むことを確かめた。`check:req-coverage` は本スペックの受入基準 364→365/388、`check:req-coverage:selftest` 81/81
  - **独立レビューの差し戻し（1回）**: 当初の警告ログは `error` キーで渡しており、logger の設定が `err` キーにだけシリアライザを当てるため本番の出力が `"error":{}` になって障害の中身が失われていた。`err` キーへ改め、本物のシリアライザでの検証を加えた
  - **影響の確認（独立レビュー）**: `new EmailService()` は生成ごとに同名キュー `email-queue` と処理関数を登録するが、本番では既に3インスタンスが同じ構成で動いており、Bull は同名キューの処理関数を競合するワーカーとして扱うためジョブの二重処理は起きない（Redis 接続が約3本増える）
  - **上流への申し送り**: 被覆印で上流の鮮度宣言 `featureless-headers-resolvable-by-own-feature-after-115308` が 586→587 へ動いたため、親が site-survey 115.334 へ追記した
  - **範囲外の観測（起票はしていない）**: `e2e/specs/auth/invitations.spec.ts` は REQ-1.3 / 1.6 を名乗るがメール送信は主張していない。`requestPasswordReset` はキュー投入の失敗で `RESET_TOKEN_INVALID` を返す（条文24.8 の外。35.5 の 25.6 で扱う）。`rbac.service.ts` 等にも `{ error }` キーの warn が残る
  - **上流待ちの解除（2026-09-27）**: site-survey 115.334 は `b36ea8ce` で解決し、`check:req-exclusions:selftest`・`check:design-measurement-freshness`・`check:design-measurement-freshness:selftest` がいずれも EXIT=0 に戻ったことを親が確かめたため `[x]` とした。解除前の注記: site-survey スペックの Task 115.334（本項の被覆印に由来する `featureless-headers-resolvable-by-own-feature-after-115308` 586→587 を含む。親が上流の tasks.md へ追記済み）の解決待ち。実装そのものは承認・コミット済み。`[x]` は 115.334 の解決後に当該宣言が緑へ戻ったことを確かめてから付けること

- [x] 35.5 認証系の書き込みの原子性を実装し、失敗注入で検証する
  - 実測（25.1 / 25.2）: `auth.service.ts:130` の `$transaction` は実在する。単体の `auth.service.test.ts:147` は `$transaction` を `mockResolvedValue` で置き換えてコールバックを実行しない。統合の `auth.integration.test.ts:337` は結果だけを見て、`database.integration.test.ts:278` は Prisma 一般のロールバックを見るだけ
  - 実測（25.3）: `user-role.service.ts:382` の `addRolesToUser` は docstring で「トランザクション」と述べるが、`addRoleToUser` を 1 件ずつループしておりトランザクションは無い（`:403` の `removeRolesFromUser` も同じ）
  - 実測（25.5）: `user-role.service.ts:91` の `userRole.create` と `:104-105` の監査ログ、`role-permission.service.ts:89` の `create` と `:107-108` の監査ログ、`:204` の `delete` と `:219-220` の監査ログはいずれも別々の書き込み。`role-permission.service.ts` に `$transaction` は 0 件
  - 実測（25.6）: `password.service.ts:277-310` の `requestPasswordReset` はトークン作成（`:293`）とメール投入（`:302`）がトランザクション外で、ログの記録も無い。**外部への副作用（メール）を DB トランザクションとどう組むか（コミット後の投入か outbox か）を design.md で決めてから着手すること**
  - 実測（25.7）: ロール・権限の紐付け変更に、変更前後の整合性検証もトランザクションも無い
  - 検証: 実 DB の統合テストで、各フローの途中の書き込み（監査ログを含む）を失敗させ、全変更がロールバックされることを主張する。トランザクションを外す変異で赤くなることを実測する
  - 大きいのでフローごとに 35.5a〜e へ分割してよい
  - _Requirements: 25.1, 25.2, 25.3, 25.5, 25.6, 25.7_
  - _Boundary: AuthService / UserRoleService / RolePermissionService / PasswordService / AuditLogService の書き込み経路と、その統合検証_
  - **処遇（HEAD `cec9756a` の作業ツリー、2026-09-27 にリポジトリルートで実測）**: 25.1 / 25.2 は `AuthService.register` の `$transaction` が既に満たしており実装は変えていない。25.3 / 25.5 / 25.7 は `UserRoleService` と `RolePermissionService` の書き込みを1件・一括とも1つの `$transaction` にまとめ、変更前の検証・紐付けの書き込み・監査ログ（`AuditLogService.createLog` の任意の第2引数に tx を渡す）を同じトランザクションで行うようにした。途中で失敗すれば業務エラーを含めて全件をロールバックする（着手前は途中まで確定していた）。アラートと権限キャッシュの無効化はコミットの後に行う。**25.6 は利用者の裁定（2026-09-27「(A) コミット後に投入」）に従った**——`PasswordService.requestPasswordReset` はリセットトークンの作成と監査ログ `PASSWORD_RESET_REQUESTED`（実行者・対象とも本人）を1つの `$transaction` で記録し、コミット後にメールを投入する。投入の失敗は `err` キーの warn に残して Ok を返す（着手前は `RESET_TOKEN_INVALID` を返していた）。DB が失敗すれば `RESET_TOKEN_INVALID` を返し投入しない。未登録のアドレスは何も作らずに同じ成功を返す（ユーザー列挙の防止は不変）。キューは DB のトランザクションに参加できないため条文の「メール送信をトランザクション内で」からは逸脱し、DB の整合性を保証してメールはコミット後に高々1回とした。「ログ記録」は同じトランザクションの監査ログと読んだ。決定は design.md の RBACService 節に日付付きで追記した
  - **境界外の変更（独立レビューが正当と判定）**: 一括メソッドが本番から一度も呼ばれていなかったため、25.3 / 25.7 を本番の API から働かせるのに必要な最小限の結線として、ロール追加 API（POST /users/:id/roles）と権限追加 API を1件ずつのループから一括メソッドの1回の呼び出しへ改め、権限削除 API（DELETE /roles/:id/permissions/:permissionId）が実行者を渡すようにした（これが無いと本番の権限削除で 25.5 が空振りする。これにより権限削除の監査ログが新たに記録される）
  - **検証**: `backend/src/__tests__/integration/auth-write-atomicity.integration.test.ts`（20件、`@requirement user-authentication/REQ-25.1` / `25.2` / `25.3` / `25.5` / `25.6` / `25.7`）で、実 DB の PostgreSQL トリガー（テスト固有の ID に限定し beforeEach / afterEach / afterAll で DROP）により途中の書き込みと監査ログの保存を失敗させ、コミット時点の失敗は遅延制約トリガーで起こし、全変更のロールバックとロールバック時にメールが投入されないことを主張した。25.6 は単体3件（`password.service.test.ts`）も置いた。**RED**: 実装前は統合 (a)〜(d) が 13 failed / 1 passed（登録は既に原子的）、25.6 は単体3件・統合3件が赤。変異10種（各 `$transaction` の撤去5種、監査ログに tx を渡さない3種、投入をコミット前へ移す1種、監査ログの撤去1種）はいずれも赤（独立レビューが3種を再現）。backend 単体 5775 件、統合の全件 936 件、type-check、lint、E2E（password-reset 27件、管理系 55件、data-integrity 5件）緑。`check:req-coverage` は本スペックの受入基準 365→371/388。鮮度の関門の赤の集合は着手前と同一（新しい赤は無い）。test DB に障害注入のトリガーは残っていない
  - **検証（親が承認後に新鮮な証拠で再実行）**: `npm --prefix backend run test -- password user-role role-permission audit-log roles` 175/175、type-check EXIT=0
  - **範囲外の観測（起票はしていない）**: (i) `removeRoleFromUser` は監査ログを記録していない（要件22.3）。(ii) ロールの CRUD の監査ログはトランザクション外で書かれている。(iii) フロントの `UserManagement.tsx` は POST /users/:id/roles に `{roleId}` を送るが、ルートは `roleIds` を要求する（着手前からの食い違い）。(iv) パスワードリセットはコミット後の投入を await しており、Redis 無応答時に応答が止まりうる（35.4 の招待は待たない方式で方針がそろっていない。着手前も await）。(v) コミット後の処理が例外を投げるとコミット済みでも DATABASE_ERROR を返す（着手前と同じ）

- [x] 35.6 書き込みの ACID 特性を定め検証する
  - 条文 25.4 は「ACID特性を保証」とだけ述べる。取り下げた除外の description は「READ COMMITTED 以上」を掲げていたが条文には無い
  - 実測: 認証領域のテスト・実装に `isolationLevel` / READ COMMITTED を扱う箇所は 0 件（`git grep -nE 'isolationLevel|READ COMMITTED' -- backend/src` の当たりは `estimate-draft.service.ts:429` の注釈 1 件のみ。追跡対象外の生成コード `backend/src/generated/prisma/` には Prisma 自身の `isolationLevel` の定義がある）
  - 保証の内容（分離レベルを明示するか既定値に依拠するか）を design.md で定め、実 DB で検証する
  - _Requirements: 25.4_
  - _Boundary: 設計の決定と、それを主張する統合検証_
  - **処遇（HEAD `2ac1b697` の作業ツリー、2026-09-27 にリポジトリルートで実測）**: 条文 25.4 の「ACID特性を保証」を、PostgreSQL の ACID をアプリケーションが弱めずに使うことと定めた（design.md の RBACService 節へ「認証系の書き込みの ACID 特性（要件25.4）」として日付付きで追記）。原子性は各フローの `$transaction`（35.5）、一貫性は DB の制約と同じトランザクション内の事前の検証（並行する重複は一意制約）、分離性は既定の READ COMMITTED に依拠して分離レベルを指定しない、永続性は既定の `fsync` / `synchronous_commit` が on であることに依拠する
  - **write skew の是正（独立レビューの差し戻し1回目を受け、利用者の裁定「35.6 の中で直す」に従った）**: 最後の管理者の保護は件数を数えてから削除しており、READ COMMITTED では異なる2人の管理者からの並行する削除が双方とも通って**管理者が0人になった（実測）**。admin ロールの `roles` の行を `SELECT ... FOR NO KEY UPDATE` でロックしてから判定し直列化した（判定ごとに同じ1行を取り合い、外部キーの検査が取る `FOR KEY SHARE` とは衝突しない）。適用はロールの1件の削除・一括の削除とユーザーの削除（DELETE /api/v1/users/:id のトランザクション外での数え上げを `UserRoleService.deleteUser` へ移した）。admin を含むすべての経路で roles の行を最初に取り（一括の削除はループの前にロック）、`deleteUser` との間のデッドロックを避ける。ロールの削除（admin はシステムロールで削除不可）と admin の `*:*` 権限の削除（常に拒否）には該当しない。design.md 1715 行の担当を 35.6（直列化）と 35.7（楽観的ロック）に改めた
  - **独立レビューの差し戻し2回目**: ユーザー削除をサービスへ移した際に Prisma の例外が一律の 500 に変わっていた（実装者は「応答は不変」と誤って報告していた）。`deleteUser` は業務上の結果（`USER_NOT_FOUND` / `LAST_ADMIN_PROTECTED`）だけを `Err` で返し DB の例外は投げる形へ改め、ルートは HEAD と同じく `next(error)` へ渡すので、Prisma の例外の分類（P2025→404、P2028→500 Transaction Timeout、その他の既知→400、初期化・panic→503）と 404 / 400 の本文は HEAD と逐語一致する。ルートの分岐に検証が無かった点も補った
  - **検証**: `backend/src/__tests__/integration/auth-write-acid.integration.test.ts`（8件、`@requirement user-authentication/REQ-25.4`、並行の削除の1件は 25.7 も）で実 DB に対し、(1) アプリのクライアントの分離レベルと永続性の設定、(2) 認証系の各フローの書き込みが read committed であること（トリガーで観測）、(3) ダーティリードが無いことと一意制約による並行する重複の防止、(4) X からの admin の削除をコミット前に止めたまま Y からの一括の削除または Y のユーザーの削除を行うと後続がロックで待ち（`pg_stat_activity` で観測）、`LAST_ADMIN_PROTECTED` で失敗して管理者が1人残ること、を主張した。単体ではロックが件数・紐付けの削除より前であること、ルートの単体（`user-roles.routes.test.ts`、本物の errorHandler）では DELETE /api/v1/users/:id の 204 / 404 / 400（最後の管理者・自分自身）と P2028→500・P2025→404 を主張した
  - **RED**: フラグ OFF で (4) の2件が赤（後続が成功し管理者 0 人）。変異（分離レベルの指定／`transactionOptions` に SERIALIZABLE／`synchronous_commit=off`／一意索引の DROP／ロックの撤去／ループ前のロックの撤去／例外を包んで投げ直す／ルートの各対応づけの撤去）はいずれも赤で、すべて元へ戻しハッシュの一致を確認した（独立レビューが主要な変異を再現）
  - **結果**: 統合の全件 57 ファイル・944 件（独立レビューが実行）、backend 単体 5782 件、type-check、lint、E2E（管理系と data-integrity の36件）は緑。`check:req-coverage` は本スペックの受入基準 371→372/388。鮮度の関門と `check:design-path-refs` は前後で出力が同一。test DB に注入の残骸は無く、admin の割り当ては実行前と一致
  - **検証（親が承認後に新鮮な証拠で再実行）**: `npm --prefix backend run test -- user-role user-roles` 45/45、type-check EXIT=0

- [x] 35.7 楽観的ロックの競合処理を実装する
  - 実測: 認証領域のサービス（auth / user-role / role-permission / role / invitation / password / audit-log / rbac / session / two-factor）に楽観的ロックの実装は 0 件。先例は取引先管理の `trading-partner.service.ts`（`:409-421` の JSDoc が方式を説明し、`:456` の `expectedUpdatedAt` の比較と `:459` の `TradingPartnerConflictError` の送出が実装）
  - 対象（ユーザープロフィール更新、ロール更新など）を design.md で決める
  - 検証: 同じ版からの並行更新で片方がリトライされるか 409 を返すことを、実 DB の並行リクエストで主張する
  - _Requirements: 25.8_
  - _Boundary: 対象エンティティの更新経路と、その統合検証_
  - **処遇（HEAD `ebeb3677` の作業ツリー、2026-09-27 にリポジトリルートで実測）**: 利用者の裁定「任意・バックエンドのみ」（2026-09-27）に従い、対象を PATCH /api/v1/roles/:id と PATCH /api/v1/auth/me とした。要求に任意の `expectedUpdatedAt`（オフセット付き ISO 8601）を受け、送られたときは `updateMany({ where: { id, updatedAt } })` の条件付きの更新で版を検出し、0 件なら読み直して 404（`ROLE_NOT_FOUND` / `USER_NOT_FOUND`）か 409 Problem Details（`ROLE_CONFLICT` / `PROFILE_CONFLICT`、`expectedUpdatedAt` と `actualUpdatedAt` を添える）を返す。送られないときの経路は HEAD と同じ（応答に `updatedAt` を足したのみ。GET / PATCH の `/auth/me` は版を返すようになった）。スキーマはルートから `backend/src/schemas/auth-update.schema.ts` へ移し、既存の項目と制限は逐語一致。プロフィールの版は `users.updatedAt` を流用するため、ログイン等でも進み偽の 409 がありうる（design.md に明記）。決定は design.md の「楽観的ロックの競合（要件25.8）」に日付付きで追記した。フロントエンドの結線は 35.10 へ起票した
  - **検証**: `@requirement user-authentication/REQ-25.8` を付けた単体（`auth-update.schema.test.ts`、`auth-me-update.routes.test.ts`、`role.service.optimistic-lock.test.ts`、`auth.service.update-profile.test.ts`、`roles.routes.test.ts` に5件）と統合（`role-profile-optimistic-lock.integration.test.ts` 6件: 順次、advisory lock のトリガーと `pg_stat_activity` で揃えた並行、HTTP の往復）。**RED**: フラグ OFF で単体 11 件・統合 5 件が赤。変異8種が赤（独立レビューが「読んでから比べる」方式への置換＝並行のみ赤、プロフィールの WHERE から updatedAt を外す＝3件赤、の2種を再現しハッシュの一致を確認）。独立レビューは `updateMany` が `@updatedAt` を進めること、`+09:00` 表記・マイクロ秒表記の送り返しが一致することを実 DB で確かめた。backend 単体 5818 件、統合 950 件、E2E 31 件緑。`check:req-coverage` は本スペックの受入基準 372→373/388
  - **検証（親が承認後に新鮮な証拠で再実行）**: `npm --prefix backend run test -- auth-update.schema auth-me-update role.service auth.service roles.routes auth.routes` 211/211、統合 `role-profile-optimistic-lock` 6/6、type-check EXIT=0
  - **範囲外の観測（独立レビュー、起票はしていない）**: 版だけを送り更新項目を送らない要求は書き込まずに 200 を返す（版は進まない）。ロールの存在確認・名前の重複確認は条件付きの更新のトランザクションの外にあり、並行する名前の重複の P2002 は HEAD と同じく 500
  - **上流への申し送り**: `backend/src/__tests__/unit/routes/roles.routes.test.ts` の機能名なしのヘッダー（4行目）が、今回の被覆印で自機能で解決可能な側へ移り、上流の鮮度宣言 `featureless-headers-resolvable-by-own-feature-after-115308` が 587→588 へ動いた（独立レビューが HEAD との全ファイル比較で特定）。親が site-survey 115.334 へ追記した
  - **上流待ちの解除（2026-09-27）**: site-survey 115.334 は `b36ea8ce` で解決し、`check:req-exclusions:selftest`・`check:design-measurement-freshness`・`check:design-measurement-freshness:selftest` がいずれも EXIT=0 に戻ったことを親が確かめたため `[x]` とした。解除前の注記: site-survey スペックの Task 115.334（本項の被覆印に由来する `featureless-headers-resolvable-by-own-feature-after-115308` 587→588 を含む。親が上流の tasks.md へ追記済み）の解決待ち。実装そのものは承認・コミット済み。`[x]` は 115.334 の解決後に当該宣言が緑へ戻ったことを確かめてから付けること

- [x] 35.8 DB 接続を確立できないときに 503 を返す
  - 条文 24.1（逐語）: 「IF データベース接続がタイムアウト以内に確立できない THEN Authentication Serviceは503 Service Unavailableエラーを返さなければならない」
  - 実測（2026-09-26、タスク35.2 の `RetryingPool` に `connectionTimeoutMillis: 200` を与え到達しない宛先 10.255.255.1:5432 へ PrismaClient 経由で `findFirst`）: 1000 / 2000 / 4000ms の再試行の後、約 8000ms で失敗する。Prisma から投げられるのは素の `Error`（message「Connection terminated due to connection timeout」、code・meta 無し）で、`PrismaClientKnownRequestError` / `PrismaClientInitializationError` / `PrismaClientUnknownRequestError` のいずれでもない
  - 実測: `backend/src/middleware/errorHandler.middleware.ts` は 503 を `PrismaClientInitializationError` / `PrismaClientRustPanicError` に限って返す（:121-141）。上の素の `Error` は末尾の既定の分岐に落ちる見込み（コードの読解。HTTP での実測は本項の検証で行う）
  - 実装: 接続タイムアウトを示すエラー（`db.ts` の `isConnectionTimeoutError` と同じ判定。ETIMEDOUT はアダプタが `DriverAdapterError`（kind: SocketTimeout）で包む場合がありうるので、その形も確かめる）を errorHandler で 503「Service Unavailable」へ対応づける
  - 検証: 接続タイムアウトのエラーを投げるルートへの要求が 503 と Problem Details を返すことを主張し、対応づけを外すと赤くなることを変異で実測する
  - _Requirements: 24.1_
  - _Boundary: `backend/src/middleware/errorHandler.middleware.ts` とその単体検証_
  - **処遇（HEAD `036baf69` の作業ツリー、2026-09-27 にリポジトリルートで実測）**: `errorHandler.middleware.ts` に `isDatabaseConnectionTimeout` を足し、既知エラーの分岐より前で判定して 503「Service Unavailable」の Problem Details を返す（既存の初期化エラー・パニックの 503 と応答処理を `respondDatabaseUnavailable` に共通化し、ログ・Sentry・本文は HEAD と同じ）。対象は (a) pg-pool の素の Error「Connection terminated due to connection timeout」「timeout exceeded when trying to connect」（完全一致）、(b) `code === 'ETIMEDOUT'`、(c) `@prisma/adapter-pg` が syscall・errno を伴う ETIMEDOUT を `SocketTimeout` に包み Prisma が変換する P1008 の `PrismaClientKnownRequestError`（**着手前は 400「Database Error」だった。独立レビューが P1008 に 400 を期待する検証・契約が他に無いことを確認**）。判定は `db.ts` から `backend/src/utils/db-connection-timeout.ts` へ移し `db.ts` は再輸出する（境界外。`db.js` を丸ごとモックする単体 28 件がエラー経路で export 欠落により落ちるのを避けるため。判定は同一）
  - **利用者の裁定「限定してコミット＋後続起票」（2026-09-27）**: 独立レビューの差し戻し（1回）で、**実際の認証エンドポイントは errorHandler に届かない**ことが判明した——`auth.service.ts` などのサービス（auth / permission / role-permission / role / session / user-role）は DB 例外を `Err({ type: 'DATABASE_ERROR' })` に変え、`auth.routes.ts`（:353 / :887 / :1000 など）が自前で 500 を返す。当初の検証は実在しない `/api/auth/me` の偽ルートで `@requirement user-authentication/REQ-24.1` を名乗り被覆を過大に数えていた。裁定に従い本項は errorHandler の対応づけに限り、**要件24.1 の被覆は名乗らない**（偽ルートを `/__test__/db-timeout` へ改名し、印7件を撤去。本スペックの受入基準は 373/388 のままで 24.1 は未被覆）。実エンドポイントへの到達は 35.11、対話型トランザクションの P2028 は 35.12 へ起票した
  - **検証**: 単体 `errorHandler.test.ts` に 8 件（正例4、無関係な一般エラー・部分一致・ECONN を 500 に保つ負例3、supertest 経由1）、統合 `db-connection-timeout-503.integration.test.ts`（応答しない TCP サーバーに本物の `RetryingPool`・`PrismaPg`・`PrismaClient` と errorHandler を通し、503 と Problem Details と経過 7000ms 以上を主張、約 9 秒）。**RED**: フラグ OFF で単体 5 件・統合が赤。変異（対応づけの撤去／判定を既知エラーの分岐の後へ／P1008 判定の撤去／部分一致・ECONN への拡大）はいずれも赤（独立レビューが2種を再現しハッシュの一致を確認）。backend 単体 5826 件、統合 951 件、type-check、lint 緑。鮮度宣言 `featureless-headers-resolvable-by-own-feature-after-115308` は 588 のまま
  - **検証（親が承認後に新鮮な証拠で再実行）**: `npm --prefix backend run test -- errorHandler db env` 74/74、統合 `db-connection-timeout-503` 1/1、type-check EXIT=0
  - **範囲外の観測（独立レビュー、起票はしていない）**: `code === 'ETIMEDOUT'` は発生元を問わず 503「Database connection error」になり、DB 以外（SMTP・S3 など）のタイムアウトが素のまま届くと誤分類されうる（タスク本文の指定どおりの判定）。P1001（ECONNREFUSED・ENOTFOUND）は 400「Database Error」のまま。`e2e/requirement-exclusions.json` の REQ-24.1 の除外（:64）が代替検証に挙げる chaos-engineering / Toxiproxy はリポジトリに実体が無い

- [x] 35.9 DB 接続の再試行回数を環境変数 `DATABASE_RETRY_COUNT` で与えるかを決めて実装する
  - 要件の環境変数表（requirements.md :47、列の空白を詰めて引用）: 「| `DATABASE_RETRY_COUNT` | データベース接続リトライ回数 | `3` | 任意 | 整数値（0-10） |」
  - 実測（2026-09-26）: `backend/.env.example:44-46` に `DATABASE_RETRY_COUNT=3` があるが、コードからは読まれていない（`git grep -l DATABASE_RETRY_COUNT` の当たりは requirements.md・`.env.example`・タスク35.2 で足した design.md の注記のみ）。タスク35.2 は条文 24.6 どおり回数を 3 回に固定した（`backend/src/db.ts` の `DB_CONNECT_RETRY_DELAYS_MS = [1000, 2000, 4000]` の要素数が回数を決める）
  - 条文 24.6 は間隔を 1秒・2秒・4秒の 3 つだけ挙げる。4 回目以降（最大 10 回）の間隔を 1000 × 2^(n−1) へ延ばすか、表の上限を 3 に揃えるか、0 回（再試行なし）を許すかを design.md で決めてから実装すること
  - 実装: `backend/src/config/env.ts` に 0〜10 の整数として検証を置き（既定 3）、DB クライアントの生成時にも同じ解析関数を通して `RetryingPool` の回数と間隔列を決める
  - 検証: 未設定で 3 回（1000 / 2000 / 4000ms）、設定値 0 で再試行なし、設定値 5 で決めた間隔どおりに 5 回、範囲外（11・-1・非数値）を拒否することを偽の時計で主張し、既定値や上限の変異で赤くなることを実測する
  - _Requirements: 24.6_
  - _Boundary: `backend/src/config/env.ts`、`backend/src/db.ts` とその単体検証_
  - **処遇（HEAD `8c585a05` の作業ツリー、2026-09-27 にリポジトリルートで実測）**: 利用者の裁定「0〜10 を受け、間隔を倍々で延ばす」（2026-09-27）に従い、`backend/src/config/env.ts` に `parseDatabaseRetryCount`（`^[0-9]+$` かつ 10 以下、未設定は 3。11・-1・1.5・非数値・空文字は拒否）を置き、`validateEnv` のスキーマと `getPrismaClient` の両方が同じ関数を通す。`backend/src/db.ts` の `dbConnectRetryDelaysMs(n)` が n 回目の間隔 1000 × 2^(n−1) ms の列を返し、`RetryingPool` は設定の `retryCount`（省略時 3）から間隔を決める。0 は再試行なし。未設定時の間隔 1000 / 2000 / 4000ms と打ち切りの条件は HEAD と同じ。決定は design.md の「データベース接続タイムアウト時の再試行（要件24.6）」に日付付きで追記した（上限 10 回では待ちの総和 1023000ms に接続タイムアウト 5000ms × 11 試行が加わり、失敗が返るまで約 18 分）
  - **検証**: `@requirement user-authentication/REQ-24.6` を付けた `env.test.ts`（既定 3、0 / 5 / 10 の受理、11 / -1 / 1.5 / abc / 3回 の拒否）と `db.test.ts`（偽の時計で試行の時刻差を測り、省略・0・5・10 回と `getPrismaClient` の未設定・0・5・拒否を主張）。**RED**: フラグ OFF で 19 件が赤。変異6種（既定値・上限・上限判定・間隔の式・`retryCount` の受け渡し・コンストラクタの既定値）はいずれも赤（独立レビューが3種を再現しハッシュの一致を確認）。backend 単体 5847 件、統合 `db-connection-timeout-503`、type-check、lint、`check:design-path-refs` 緑。`check:req-coverage` は本スペック 373/388 で不変（24.6 は 35.2 で被覆済み）、鮮度宣言は 588 のまま
  - **検証（親が承認後に新鮮な証拠で再実行）**: `npm --prefix backend run test -- env db` 72/72、type-check EXIT=0
  - **範囲外の観測（独立レビュー、起票はしていない）**: `DB_CONNECT_RETRY_DELAYS_MS` はコードから参照されなくなったが、design.md :3443 が名前で引くため既定の列として残した。design.md :3446 の「3 回に固定する」は 35.2 時点の記述で、:3447 の追記と字面上は食い違う。上限 10 回（約 18 分）では Railway などの HTTP プロキシの上限が短いと 503 が届く前に切られうる。`RetryingPool` のコンストラクタは `retryCount` を検証しない（本番の経路は必ず `parseDatabaseRetryCount` を通る）。Railway のダッシュボードの `DATABASE_RETRY_COUNT` の値はリポジトリの外で確認できない（リポジトリ内の env / compose には `.env.example` の `=3` のみ）

- [x] 35.10 プロフィール更新の画面から版を送り、409 の競合を表示する
  - 起票元: タスク35.7（利用者の裁定「任意・バックエンドのみ」、2026-09-27）。バックエンドは `expectedUpdatedAt` を任意で受け、GET / PATCH の `/auth/me` の応答に `updatedAt` を返す
  - 実測（2026-09-27）: `frontend/src/api/auth.ts:85` の `apiClient.patch<UserProfile>('/api/v1/auth/me', data)` は版を送らない。ロールの更新（PATCH /api/v1/roles/:id）を呼ぶフロントエンドのコードは 0 件（`git grep -n "apiClient.patch" -- frontend/src` の当たりに roles は無い）。**訂正（2026-09-28）**: この実測は誤り。確認の grep の出力を途中で切り詰めて見落としており、`frontend/src/pages/UserManagement.tsx:184` がロールの編集で PATCH を呼んでいる。後続はタスク36.7
  - 実装: `Profile.tsx` / `ProfileForm.tsx` が取得時の `updatedAt` を保持して送り、409 `PROFILE_CONFLICT` を受けたら最新の内容の再取得を促す表示を出す。ロールの更新画面を作るかは本項の範囲外
  - 検証: E2E で、2つのページから同じ版で順に更新し、後の方が競合の表示になることと保存値が先の方であることを主張する。版を送らない変異で赤くなることを実測する
  - _Requirements: 25.8_
  - _Boundary: `frontend/src/api/auth.ts`、`frontend/src/pages/Profile.tsx`、`frontend/src/components/ProfileForm.tsx` とその単体・E2E 検証_
  - _Depends: 35.7_
  - **処遇（HEAD `e7ec0637` の作業ツリー、2026-09-27 にリポジトリルートで実測。利用者の裁定「35.10 を実装する」に従った）**: `frontend/src/api/auth.ts` に `UpdateProfileRequest`（任意の `expectedUpdatedAt`）と `isProfileConflictError`（409 かつ `code: 'PROFILE_CONFLICT'`）を足した。`frontend/src/pages/Profile.tsx` は画面を開いたときに `getCurrentUser()` で表示名と版を取得し（取得中は保存不可、編集中の入力は上書きしない、取得に失敗したら版なしで保存）、保存は `updateProfile` で版を送り、成功したら応答の表示名と `updatedAt` を採用する（連続保存が 409 にならない）。409 `PROFILE_CONFLICT` では `role="alert"` の競合の表示（ログインなどの操作でも版が進みうることを添え、他の利用者を責めない文言）と「最新の内容を読み込む」ボタンを出す。変更検知の基準は保存済みの表示名に改めた（保存後に保存ボタンが無効へ戻る）。`frontend/src/components/ProfileForm.tsx` はどのルートからも描画されない（参照は stories と単体テストのみ）ため変えていない
  - **検証**: 単体 `Profile.optimistic-lock.test.tsx`（7 件）、`auth.test.ts`（+3 件）、`Profile.2fa.test.tsx`（画面を開いたときの取得の部分モックの追加のみで主張の弱化なし、独立レビューが確認）。E2E `e2e/specs/auth/profile.spec.ts` の describe「プロフィール更新の楽観的ロック（要件25.8）」2 件（`@requirement user-authentication/REQ-25.8`）: 2 画面から同じ版で順に保存し後の方が 409 と競合の表示、DB の値が先の方、再読み込み後の保存が成功／同一画面の連続保存がどちらも 200。**RED**: フラグ OFF で単体 7 件が赤。版を送らない変異は E2E（実装者が本番ビルドを作り直して再現）と単体 3 件（独立レビューが再現しハッシュの一致を確認）で赤。frontend 単体 11868 件、type-check、lint、format:check、E2E（profile 18・two-factor 17・security-accessibility 19・navigation 17・sessions 6）緑。`check:req-coverage` は本スペック 374/388 で不変（25.8 は 35.7 で被覆済み）、鮮度宣言は 588 のまま
  - **検証（親が承認後に新鮮な証拠で再実行）**: `npm --prefix frontend run test -- Profile auth` 133/133、frontend type-check EXIT=0
  - **範囲外の観測（独立レビュー、起票はしていない）**: 保存後にヘッダーなど AuthContext の表示名は更新されない（HEAD と同じ）。画面を開いたときの取得が /auth/me を1回増やす。取得にかかる数ミリ秒の間に入力を始め、かつ context の表示名がサーバーより古いと、利用者が見ていない表示名の版で保存しうる。再読み込みの失敗の分岐には単体テストが無い
  - **前提との関係**: 前提の 35.7 は実装・コミット済みだが site-survey 115.334 の解決待ちで `[ ]` のまま。本項は鮮度宣言を動かしておらず上流の関門に依存しないため `[x]` とした

- [x] 35.11 認証系のエンドポイントで DB 接続タイムアウトを 503 として返す
  - 起票元: タスク35.8（独立レビューの差し戻しと利用者の裁定「限定してコミット＋後続起票」、2026-09-27）
  - 実測（HEAD `036baf69` と 35.8 の作業ツリー）: `git grep -ln DATABASE_ERROR -- backend/src/services` の当たりは auth / permission / role-permission / role / session / user-role の 6 サービスで、DB 例外を `Err({ type: 'DATABASE_ERROR' })` に変える。`auth.routes.ts` の :353 / :887 / :1000 などはそれを受けて自前で 500 を返し、ログインの :353-360 は Problem Details でない本文の `detail` に `error.message` をそのまま載せる。35.8 の errorHandler の対応づけ（`isDatabaseConnectionTimeout`）には届かない
  - 実装: 接続タイムアウト（`backend/src/utils/db-connection-timeout.ts` の判定と P1008）をサービス層で飲み込まずに投げ直すか、ルートで 503 の Problem Details へ変換するかを design.md で決めてから実装する
  - 検証: 実在のエンドポイント（少なくともログイン・GET /api/v1/auth/me・トークンの更新）が DB 接続タイムアウトで 503 と Problem Details を返すことを、35.8 の統合検証と同じ無応答の TCP サーバーで主張し、`@requirement user-authentication/REQ-24.1` を付ける。変異で赤くなることを実測する
  - _Requirements: 24.1_
  - _Boundary: 上記 6 サービスと認証系のルートの DATABASE_ERROR の経路、その単体・統合検証_
  - _Depends: 35.8_
  - **処遇（HEAD `727bd8b1` の作業ツリー、2026-09-27 にリポジトリルートで実測）**: サービス層で投げ直す方式を採った（ルートで変換すると DATABASE_ERROR を個別に扱うルートと汎用の 500 のルートの両方に分岐が要り、503 の応答の形が errorHandler と二重になるため）。`backend/src/utils/db-connection-timeout.ts` に判定 `isDatabaseConnectionTimeout`（pg-pool の2文言の完全一致・`ETIMEDOUT`・P1008）と `rethrowIfDatabaseConnectionTimeout` を置き、6 サービスの DATABASE_ERROR を返す catch 24 か所（auth 8・permission 3・role-permission 3・role 4・session 3・user-role 3）の先頭で呼ぶ。タイムアウト以外の DB 例外のログ・`Err`・応答は HEAD と同じ。catch はいずれも `$transaction` のコールバックの外にありロールバックの意味は変わらない。タイムアウト時はサービスの文脈付きログの代わりに errorHandler のログと Sentry に残る。errorHandler の判定は同じモジュールからの import に置き換えた（境界外。判定の中身は同一）。決定は design.md の Error Handling に日付付きで追記した
  - **被覆の範囲（独立レビューの承認の条件）**: 24.1 の被覆印は、本物のアプリを応答しない DB へ向けて実在の認証の中核 6 エンドポイント（ログイン・GET /api/v1/auth/me・トークンの更新・ログアウト・全デバイスからのログアウト・登録。いずれも `$transaction` より先に DB へ問い合わせる）が 503 と Problem Details を返すことによる。**次の経路が残る間、条文24.1 は完全には充足していない**: (a) 最初の DB 到達が対話型トランザクションの開始である書き込み（P2028 → 500、35.12）、(b) `requirePermission` を通る roles / permissions / user-roles（`authorize.middleware.ts:91-96` が DB 例外を捕まえ自前の 500 を返す、35.13）
  - **検証**: 単体 `db-connection-timeout-rethrow.test.ts`（106 件: 24 か所 × {pg-pool のタイムアウト・P1008 は投げ直し／一般 Error・P1001 は DATABASE_ERROR} と判定の正例4・負例6）、統合 `auth-db-connection-timeout-503.integration.test.ts`（6 件、`@requirement user-authentication/REQ-24.1`。`DATABASE_RETRY_COUNT=0`・`DATABASE_CONNECTION_TIMEOUT=200` で本物の app.js を動的 import）。**RED**: フラグ OFF で単体 52 件・統合 6 件が赤（login・me・refresh・register は 500、logout・logout-all は 400）。変異（getCurrentUser の投げ直しの削除／判定の P1001・部分一致・全 Error への拡大）はいずれも赤（独立レビューが2種を再現しハッシュの一致を確認）。backend 単体 5953 件、統合 957 件、type-check、lint、E2E auth 123 件緑。`check:req-coverage` は本スペックの受入基準 373→374/388、鮮度宣言は 588 のまま
  - **独立レビューの差し戻し（1回）**: 統合検証の `beforeAll` が app.js の読み込み（コールド時 約10〜11秒）を既定の hookTimeout 20000ms の中で払い、backend-test の再起動直後に「Hook timed out in 20000ms」で赤になった（レビューが再現）。`beforeAll` に 60000ms の上限を渡し、再起動直後とウォームの両方で 6/6 緑を実装者とレビューがそれぞれ確かめた
  - **検証（親が承認後に新鮮な証拠で再実行）**: `npm --prefix backend run test -- db-connection-timeout errorHandler` 129/129、統合 `auth-db-connection-timeout-503` 6/6、type-check EXIT=0
  - **後続の候補（起票はしていない）**: `e2e/requirement-exclusions.json` の REQ-24.1 の除外（:64）は代替検証に実体の無い chaos-engineering / Toxiproxy を挙げたままで、本項の統合検証へ向け直すか取り下げるかを決める必要がある。ログインの `detail: error.message` の露出はタイムアウト以外の DB 例外で残る

- [x] 35.12 対話型トランザクションの開始が DB 接続タイムアウトで打ち切られる経路を 503 にする
  - 起票元: タスク35.8（実装者の懸念と独立レビューの再現、2026-09-27）
  - 実測: 到達しない DB に対する `prisma.$transaction(async tx => ...)` は Prisma の `maxWait` 既定 2000ms が `RetryingPool` の再試行の予算（1000 / 2000 / 4000ms）より短いため、約 2.1〜2.9 秒で P2028「Unable to start a transaction in the given time.」となり、`errorHandler.middleware.ts` の P2028 の分岐（:139）で 500「Transaction Timeout」を返す。認証系の書き込みはタスク35.5 でトランザクション化済みのため、書き込みの経路では 24.1 の 503 が成り立たない
  - 制約: P2028 の 500 は estimate-creation の design.md（:4336、要件42.3）とタスク57.6 の約束であり、他スペックの振る舞いを変えないこと。認証系の `$transaction` に `maxWait` を明示するか、開始の待ちの打ち切りを接続タイムアウトとして区別するかを design.md で決め、estimate-creation への影響を確かめてから実装する
  - 検証: 認証系の書き込みのエンドポイントが DB 接続タイムアウトで 503 を返すこと、estimate-creation の P2028 の既存の検証が緑のままであることを主張する
  - _Requirements: 24.1_
  - _Boundary: 認証系のサービスのトランザクションの設定（または errorHandler の P2028 の判定）とその統合検証_
  - _Depends: 35.11_
  - **処遇（HEAD `886898f2` の作業ツリー、2026-09-27 にリポジトリルートで実測）**: 認証系の対話型トランザクションのうち最初の DB 到達が開始である 7 か所（`AuthService.register`、`RoleService.updateRole` の版つき、`RolePermissionService` の add / removePermissions、`UserRoleService` の add / removeRoles と `deleteUser`）に、`maxWait` として「接続の再試行の予算 + Prisma 既定の 2000ms」を渡す。新設 `backend/src/utils/db-connect-budget.ts` の `dbConnectBudgetMs(n, t)`（間隔の総和 + (n+1) × t）と `connectBudgetTransactionOptions()`（`parseDatabaseRetryCount` / `parseDatabaseConnectionTimeout` を呼び出しの時点で通す）が値を決め、`dbConnectRetryDelaysMs` は `db.ts` から移して再輸出した。`timeout` は既定のまま。実測（Prisma 7.9.1 + adapter-pg + 応答しない TCP）で、`maxWait` なしでは約 2.3 秒で P2028（`meta` 空）、予算を覆う `maxWait` では pg-pool の接続タイムアウトの素の Error が届き 35.11 の投げ直しで 503 になることを確かめた。P2028 は原因を持たずプールの満杯でも同じ文言で出るため区別する方式は採らず、errorHandler の P2028 の分岐・PrismaClient の既定の `transactionOptions`・estimate-creation の `ESTIMATE_SAVE_TRANSACTION_OPTIONS` は変えていない。PasswordService・TwoFactorService の対話型トランザクションは先に DB へ問い合わせるため対象外（独立レビューが確認）。決定は design.md の Error Handling に日付付きで追記した
  - **振る舞いの変化（開示）**: プールが満杯のとき、7 か所の書き込みは従来の約 2 秒の P2028 → 500 に代えて、予算の内（既定で最長 27 秒、`DATABASE_RETRY_COUNT=10` で約 18 分）待って成功するか 503 を返す。トランザクションを使わない問い合わせと同じ扱い（独立レビューは退行でないと判断）
  - **検証**: 単体 `auth-transaction-connect-budget.test.ts`（21 件: 7 か所 × 2 と予算の関数）、統合 `auth-transaction-db-connection-timeout-503.integration.test.ts`（5 件、POST / DELETE のユーザーのロール、DELETE のユーザー、POST / DELETE のロールの権限）。5 件とも `requirePermission` を通るため `RBACService.prototype.hasPermission` だけを差し替え、ルート・サービス・PrismaClient・RetryingPool・errorHandler は本物。`@requirement user-authentication/REQ-24.1` の各印に「hasPermission を差し替えた前提。35.13 の完了まで実運用では 500」と添えた（独立レビューの推奨に従い親が注記のみ追加）。**RED**: フラグ OFF で単体 17 件・統合 5 件が赤（約 2.0〜2.7 秒の P2028 で 500）。変異（`deleteUser` の options の撤去＝統合1・単体2 件赤、予算の `(n+1)` を `n` に＝単体 20 件赤）を独立レビューが再現しハッシュの一致を確認。後者は統合では検出されない（2000ms の余裕が覆う）ため、式の正しさは単体が守る。backend 単体 5974 件、統合 962 件（estimate-draft-save 36 件を含む）、コールド実行、type-check、lint 緑。`check:req-coverage` は本スペック 374/388 で不変、鮮度宣言は 588 のまま
  - **検証（親が承認後に新鮮な証拠で再実行）**: `npm --prefix backend run test -- auth-transaction-connect-budget db-connection-timeout` 127/127、統合 `auth-transaction-db-connection-timeout-503` 5/5（注記の追加後）、type-check EXIT=0、lint EXIT=0

- [x] 35.13 権限の確認が DB 接続タイムアウトを 503 として返す
  - 起票元: タスク35.11（独立レビューの承認の条件、2026-09-27）
  - 実測（HEAD `727bd8b1`）: `backend/src/middleware/authorize.middleware.ts:91-96` の `requirePermission` の catch は RBAC の DB 例外をすべて捕まえ、`logger.error({ error, ... })` の後に `res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Failed to check permissions' })` を返す。権限キャッシュに当たらないと判定が DB を引くため、roles / permissions / user-roles の実エンドポイントは DB 接続タイムアウトで 503 にならない。ログのキーが `error` のため、pino の `err` シリアライザが効かず障害の中身が失われる（35.4 と同じ問題）
  - 実装: 接続タイムアウト（`backend/src/utils/db-connection-timeout.ts` の `isDatabaseConnectionTimeout`）は `next(error)` で errorHandler の 503 へ渡し、自前の 500 はそれ以外の例外に限る。ログのキーを `err` にするかもあわせて決める
  - 検証: 権限キャッシュに当たらない状態で roles / permissions / user-roles の実エンドポイントが DB 接続タイムアウトで 503 と Problem Details を返すことを統合で主張し（35.11 の統合検証と同じ方式）、タイムアウト以外の例外が従来どおり 500 を返すことと、渡しを外す変異で赤くなることを実測する
  - _Requirements: 24.1_
  - _Boundary: `backend/src/middleware/authorize.middleware.ts` とその単体・統合検証_
  - _Depends: 35.11_
  - 追記（タスク35.12 の独立レビュー、2026-09-27）: `backend/src/__tests__/integration/auth-transaction-db-connection-timeout-503.integration.test.ts` は `RBACService.prototype.hasPermission` を差し替えて 503 を主張している。本項で authorize.middleware がタイムアウトを errorHandler へ渡すようになったら、この差し替えを外し差し替えなしで 503 を主張するよう改め、各印に添えた「35.13 の完了まで実運用では 500」の注記も除くこと
  - **処遇（HEAD `38976854` の作業ツリー、2026-09-27 にリポジトリルートで実測）**: `requirePermission` の catch は、権限の判定（RBACService の `hasPermission` → `getUserPermissions` → `prisma.user.findUnique`。DB 例外の catch は無い）が投げた例外のうち `isDatabaseConnectionTimeout` が真のものを `next(error)` で errorHandler の 503 へ渡し、それ以外は HEAD と同じ 500 `{ error: 'INTERNAL_ERROR', message: 'Failed to check permissions' }` を返す。ログのキーは同じファイルの2つの catch（`requirePermission` と `recordPermissionCheckFailure`）とも `err` に改めた（本物の pino のシリアライザで `error` キーは `{}`、`err` キーは message と stack が残ることを実測）。`requirePermission` は認証系の外の 32 のルートファイルでも使われ、それらも権限の判定の DB 接続タイムアウトで 503 を返すようになる（他スペックに authorize の DB 例外で 500 を期待する検証・記述は無いことを独立レビューが確認）。決定は design.md の Error Handling に日付付きで追記し、35.11 / 35.12 の節の「権限の確認の 500 が先に返る」の記述に 35.13 で改めた旨を添えた（独立レビューの推奨を親が反映）
  - **追記への対応**: `auth-transaction-db-connection-timeout-503.integration.test.ts` の印つきの 5 件から `hasPermission` の差し替えと注記を外し、差し替えなしで 503 を主張する。差し替えを外すと 503 は authorize の段階で返り 35.12 の `maxWait` の経路を通らなくなる（`deleteUser` の予算を外す変異でも緑のままになることを実測）ため、**親の判断で**、`hasPermission` を差し替えた印なしの describe「トランザクションの開始の経路の退行検出」を同じファイルに残した（被覆の名乗りではない）
  - **検証**: 単体 `authorize.middleware.test.ts` に 9 件（タイムアウト4種は `next(error)`、一般 Error・P1001・部分一致の文言は同じ本文の 500、2つの catch の `err` キー）。統合 `authorize-db-connection-timeout-503.integration.test.ts`（GET /api/v1/roles・/roles/:id/permissions・/permissions・/users・/users/:id/roles が差し替えなしで 503、`@requirement user-authentication/REQ-24.1`）。**RED**: フラグ OFF で単体 6 件・統合 10 件が赤。変異（渡しの撤去＝単体4・統合10 件赤、印なしの describe は緑のまま／35.12 の `addRoles`・`removePermissions`・`deleteUser` の予算の撤去＝印なしの describe の該当 1 件ずつが赤）を独立レビューが再現しハッシュの一致を確認。backend 単体 5983 件、統合 967 件、コールド実行 15/15、type-check、lint 緑。`check:req-coverage` は本スペック 374/388 で不変、ラチェット（ヘッダー 1996・名乗り 5054）は上限ちょうどで超えていない、鮮度宣言は 588 のまま
  - **検証（親が承認後に新鮮な証拠で再実行）**: `npm --prefix backend run test -- authorize` 22/22、統合 `authorize-db-connection-timeout-503 auth-transaction-db-connection-timeout-503` 15/15、type-check EXIT=0

_起票元: タスク33.1（利用者の裁定「取り下げて後続を起票」、2026-09-26）_

## タスク36: 機能検証（2026-09-28）の NO-GO の是正

_起票元: `/kiro-validate-impl user-authentication`（2026-09-28、HEAD `6393c643`）の NO-GO と、利用者の指示「1〜8をタスク36として起票して」。行番号はいずれも HEAD `6393c643` での実測_

- [x] 36.1 管理画面からのロールの追加を API の契約へ揃える
  - 実測: `frontend/src/pages/UserManagement.tsx:115` は `apiClient.post(`/api/v1/users/${userId}/roles`, { roleId })` を送るが、`backend/src/routes/user-roles.routes.ts:31` は `roleIds: z.array(z.string().min(1)).min(1, ...)` を必須にするため、`/admin/users` のセレクトからの追加は必ず 400 になり「ロール追加に失敗しました」と表示される。単体 `frontend/src/__tests__/pages/UserManagement.test.tsx` は apiClient をモックし `roleId: 'role-3'` を期待して欠陥を固定している。E2E（`e2e/specs/admin/user-role.spec.ts` ほか）は API を直接呼ぶだけで画面の操作を通していない（35.5 の範囲外の観測 (iii) で既知）
  - 実装: 画面が `{ roleIds: [roleId] }` を送る。単体の期待値を契約へ改める
  - 検証: 管理画面のセレクトからロールを追加し、成功の表示と DB の割り当てを主張する E2E を足す（`@requirement user-authentication/REQ-20.1`）。`roleId` を送る変異で赤くなることを実測する
  - _Requirements: 20.1_
  - _Boundary: `frontend/src/pages/UserManagement.tsx` とその単体・E2E 検証_
  - **処遇（2026-09-28）**: `handleAddRoleToUser` が `{ roleIds: [roleId] }` を送るよう改め、単体 `UserManagement.test.tsx` の期待値を契約へ揃えた。`e2e/specs/admin/user-role.spec.ts` に「管理者は管理画面のセレクトからユーザーにロールを追加できる」（`@requirement user-authentication/REQ-20.1`）を足し、セレクトの操作 → POST の 204（パス基準で観測）・成功の表示・失敗の表示 0 件・`userRole` の行を主張する。修正前の `{ roleId }` の送信で frontend を作り直すと E2E は 400 で赤くなることを実測した。user-role.spec.ts 9/9、frontend 単体の全体 11868 件が緑。独立レビューは APPROVED

- [x] 36.2 権限のキャッシュを本番の権限確認の経路で使う
  - 実測: `backend/src/middleware/authorize.middleware.ts:61` の `requirePermission` は `rbacService || new RBACService(client)` で Redis を渡さずに都度生成し、ルートからの注入は 0 件。`RBACService.getUserPermissions`（`rbac.service.ts:40`）を本番で呼ぶのは `hasPermission`（`:147`）だけで、それを呼ぶのは authorize だけである。Redis を渡す RBACService は `roles.routes.ts:27` / `user-roles.routes.ts:24` にあるがキャッシュの無効化にしか使われない。このため条文 21.9「権限情報を適切なキャッシュ機構に保存」・24.2「キャッシュ接続が失敗する THEN データベースから直接権限情報を取得」・24.7「キャッシュ障害時にフォールバック処理が実行される THEN 警告ログを記録」は、被覆印（35.3 ほか）があっても本番の経路では働かない（design.md の 35.12 の節も「Redis を持たない RBACService を都度生成するため権限のキャッシュに当たらず」と記す）。24.7 の警告（`rbac.service.ts:54` / `:120` ほか）はログのキーが `{ error }` で、本番の出力では障害の中身が失われる
  - 実装: `requirePermission` が Redis を持つ RBACService を使う（共有インスタンスの注入か生成の方針を design.md で決める）。キャッシュの無効化（ロール・権限の変更時）と整合させる。24.7 の警告のキーを `err` にする。35.12 / 35.13 の統合検証（応答しない DB での 503）が、キャッシュに当たる場合と当たらない場合でどう振る舞うかを確かめ直す
  - 検証: 実 Redis を使う統合検証で、2 回目の権限確認が DB を引かないこと（21.9）、Redis の障害時に DB から取得して応答が成り立つこと（24.2）と警告ログが `err` 付きで残ること（24.7）を、本物の `requirePermission` の経路で主張する。既存の 24.2 / 24.7 / 21.9 の印の妥当性を見直す
  - _Requirements: 21.9, 24.2, 24.7_
  - _Boundary: `backend/src/middleware/authorize.middleware.ts`、`backend/src/services/rbac.service.ts`、それらの生成箇所と統合検証_
  - **処遇（2026-09-28）**: 共有インスタンスの注入を採った。`getSharedRBACService()` が唯一の RBACService を生成し、`requirePermission` とキャッシュを無効化する `roles.routes.ts` / `user-roles.routes.ts` が同じインスタンスを使う。Redis のクライアントは呼び出しの時点で解決し、状態が `ready` のときだけ読み書きする。24.7 の警告のキーは `err` に改めた。HEAD のルートは `initRedis()` より前のモジュール読み込みの時点で `getClient()` を評価していたため、**ロール・権限の変更時のキャッシュの無効化は本番で何もしていなかった**（独立レビューが `backend/src/index.ts` の初期化順で確認）。本項で解消した。ユーザーの削除の後にも、そのユーザーのキャッシュを無効化する（`user-role.service.ts`、キャッシュが効くようになったため削除済みユーザーの有効なトークンが残りのキャッシュで通らないように）。ロールの削除は割り当て中なら拒否され、権限の削除の本番コードは無いため無効化は不要。API を通さない DB の直接の変更、Redis 障害中の無効化の失敗、cache-aside の競合は TTL（15 分）で上限が付く。これは design.md の「無効化の限界」に記した。E2E `admin/rbac.spec.ts` の REQ-21.9 の印はキャッシュを観測していないため外した（21.9 は統合で被覆）。決定は design.md の「キャッシング戦略」と Error Handling の 35.12 / 35.13 の項に日付付きで追記した
  - **検証**: 統合 `rbac-permission-cache.integration.test.ts`（5 件、実 Redis・実 DB・本物の `requirePermission`）。21.9 は、2 回目は DB の権限を直接消しても 200 のままで、キーを消すと 403 になることで主張する。24.2 は、Redis を切断すると DB の権限で 200 になることで主張する。24.7 は、警告がちょうど 1 回 `{ err, userId }` で残り、本物の pino のシリアライザを通した後も message と stack が残ることで主張する。35.12 / 35.13 の 503 の統合検証は、キャッシュに当たる場合と当たらない場合の両方へ改めた（当たる側に 403 の対照を置いた）。**RED**（変異はすべて元に戻して cmp で確認）: (A) Redis なしの `new RBACService(client)` と `{ error }` キー＝キャッシュの検証 5/5 が赤（独立レビューも再現）。(B) ルートを読み込み時の `getClient()` に戻す＝無効化の検証が赤（独立レビューも再現）。(C) deleteUser の無効化の撤去＝1 件が赤。(D) `ready` でないときの分岐のキーを `error` にする＝24.7 が赤。(E) deleteUser の `maxWait` の撤去＝500 で赤。backend 単体 5994 件、統合 984 件、type-check、lint が緑。`check:req-coverage` の未被覆は 142→141（REQ-24.2）。REQ-24.2 は除外にも残っており二重の状態のため、36.5 で揃える。`check:design-measurement-freshness` の `t13-anchor-references-after-115303`（expected 1415 / actual 1416）と `check:req-coverage` の赤は、HEAD でも同じであることを独立レビューが確かめた（本項の外）
  - **検証（親が承認後に新鮮な証拠で再実行）**: `npm --prefix backend run test:unit` 5994/5994、統合 `rbac-permission-cache authorize-db-connection-timeout-503 auth-transaction-db-connection-timeout-503` 27/27、type-check EXIT=0、lint EXIT=0

- [x] 36.3 パスワードと二要素認証の経路で DB 接続タイムアウトを 503 として返す
  - 実測: PasswordService の catch は DB 例外を `RESET_TOKEN_INVALID` に変える（`password.service.ts:339` / `:473` / `:539`）。`/password/change` は「Current password is incorrect」の 400、`/password/reset` は「Invalid reset token」の 400、`/password/reset-request` は 200 を返す。TwoFactorService の catch（`two-factor.service.ts:386` / `:469` / `:581` / `:650` / `:707` / `:764`）は DB 例外を `INVALID_TOTP_CODE` / `INVALID_PASSWORD` / `USER_NOT_FOUND` などに変え、400 / 404 を返す。2FA のログイン（`AuthService.verify2FA`）は検証の途中のタイムアウトを検証の失敗として扱い、失敗回数を加算する。利用者には DB 障害が「パスワード／コードが違う」と見える。design.md の 35.11 の節はこの 2 サービスを対象外としたが起票していなかった
  - 実装: 35.11 と同じく `rethrowIfDatabaseConnectionTimeout` で投げ直し、errorHandler の 503 へ届ける。2FA の失敗回数をタイムアウトで加算しない
  - 検証: 35.11 と同じ方式（応答しない TCP サーバーと本物のアプリ）で、パスワード変更・リセットの要求と確定・2FA の有効化・無効化・ログインの検証が 503 と Problem Details を返し、失敗回数が増えないことを主張する（`@requirement user-authentication/REQ-24.1`）。タイムアウト以外の DB 例外の応答は変えない
  - _Requirements: 24.1_
  - _Boundary: `backend/src/services/password.service.ts`、`backend/src/services/two-factor.service.ts`、`AuthService.verify2FA` の該当の catch と、その単体・統合検証_
  - **処遇（2026-09-28）**: PasswordService の catch 3 か所（リセットの要求・確定・パスワードの変更）と TwoFactorService の catch 7 か所（設定の開始・TOTP の検証・バックアップコードの検証・有効化・無効化・バックアップコードの状態の取得・再生成）の先頭で `rethrowIfDatabaseConnectionTimeout` を呼ぶ。`setupTwoFactor` は実測の一覧に無かったが同じく DB 例外を 404 へ変えるため含めた。2FA のログインは、検証の中のタイムアウトが外側の catch（35.11）へ直接届くため失敗回数を加算しない。`verify2FA` と兄弟の `verify2FABackupCode` の失敗回数の更新を囲む内側の catch もタイムアウトを投げ直す。先行の問い合わせの後に接続が失われるとトランザクションの開始が既定の `maxWait` で P2028 になることを実測したため、2 サービスの対話型トランザクション 6 か所に `connectBudgetTransactionOptions()` を渡した（配列形式の `$transaction` は変えない）。決定は design.md の Error Handling に日付付きで追記し、35.12 の除外の文に改めた旨を添えた。独立レビューの指摘（リセットの要求の応答の差の列挙の観点）は親が design.md に一文で記録した
  - **検証**: 単体 `password-two-factor-db-connection-timeout.test.ts`（77 件）、統合 `password-two-factor-db-connection-timeout-503.integration.test.ts`（14 件）と `password-two-factor-transaction-db-connection-timeout-503.integration.test.ts`（4 件）を追加した。実データベースへの TCP の中継 `switchable-database-relay.ts` で無応答を切り替える。**RED**: 投げ直しのフラグ OFF で単体 41 件・統合 12 件が赤（400 / 200 / 404 / 401）、HEAD では検証の途中のタイムアウトで失敗回数が 1 に増えることを確認した。maxWait のフラグ OFF で単体 6 件・統合 4 件が約 2.1〜2.4 秒の P2028 で赤。独立レビューが変異 4 つ（verify2FA の失敗回数の更新の投げ直し、changePassword・verifyTOTP の投げ直し、setupTwoFactor の maxWait の撤去）を再現し、新しい統合の 2 ファイルを 2 回実行してどちらも 18/18 だった。backend 単体 6071 件、統合 1002 件、type-check、lint が緑。`check:req-coverage` は被覆印の区間が 3017→3034 になっただけで、本スペック 375/388 とラチェットは不変。`check:design-measurement-freshness` の出力は変更前後で同じ
  - **検証（親が承認後に新鮮な証拠で再実行）**: `npm --prefix backend run test:unit` 6071/6071、統合 `password-two-factor` 18/18、type-check EXIT=0、lint EXIT=0

- [x] 36.4 ロールの作成・更新・削除と割り当ての削除を監査ログへ同じトランザクションで記録する
  - 実測: `UserRoleService.removeRoleInTransaction`（`user-role.service.ts:384`）は監査ログを記録しない。`USER_ROLE_REVOKED` は `backend/src/types/audit-log.types.ts:113` の型にあるだけで、どこでも書かれていない。ロールの監査ログは `roles.routes.ts:151` の `ROLE_CREATED` だけで、しかも書き込みのトランザクションの外にある。`ROLE_UPDATED` / `ROLE_DELETED` を記録する本番コードは 0 件。`e2e/specs/admin/audit-log.spec.ts` の `@requirement user-authentication/REQ-22.3`（「割り当て・削除時」）は割り当てしか主張していない（35.5 の範囲外の観測 (i)(ii) で既知）
  - 実装: ロールの割り当ての削除に `USER_ROLE_REVOKED`、ロールの更新・削除に監査ログを記録し、ロールの作成・更新・削除の監査ログを書き込みと同じ `$transaction` に入れる（35.5 と同じ作法。`AuditLogService.createLog` の第2引数に tx）
  - 検証: 実 DB の統合検証で、各操作の監査ログが記録されることと、監査ログの失敗で書き込みごとロールバックされることを主張する。E2E の 22.3 の検証に削除時の監査ログを加える
  - _Requirements: 22.1, 22.3, 25.5_
  - _Boundary: `backend/src/services/user-role.service.ts`、`backend/src/services/role.service.ts`、`backend/src/routes/roles.routes.ts` の監査ログの経路と、その統合・E2E 検証_
  - **処遇（2026-09-28）**: `RoleService` が監査ログのサービスを受け取り、`createRole` / `updateRole` / `deleteRole` が `ROLE_CREATED` / `ROLE_UPDATED` / `ROLE_DELETED` を書き込みと同じ `$transaction` の中で `createLog(..., tx)` により記録する。作成・版なしの更新・削除は新たにトランザクションとし `connectBudgetTransactionOptions()` を渡した（適用箇所 7→10）。版なしの更新は変更前の値を同じトランザクション内で `FOR NO KEY UPDATE` で読む。`removeRoleInTransaction` は紐付けの削除の直後に同じ tx で `USER_ROLE_REVOKED` を記録する。`roles.routes.ts` のトランザクション外の `ROLE_CREATED` は撤去し、実行者をサービスへ渡す。`user-roles.routes.ts` の DELETE も実行者を渡す（1 行。無いと本番で `USER_ROLE_REVOKED` が 1 件も記録されないことを独立レビューが E2E の赤で確認した）。実行者の無い呼び出しは記録しない（既存の `addRoleToUser` と同じ規則、design.md に記載）。決定は design.md に日付付きで追記した
  - **検証**: 統合 `role-audit-log-atomicity.integration.test.ts`（19 件、実 DB。トリガーによる監査ログの保存失敗とコミット時点の失敗（遅延制約トリガー）で書き込みごと残らないことを主張）。E2E `admin/audit-log.spec.ts` に更新（22.1）と割り当ての削除（22.3）の監査ログを追加。**RED**: サービスを HEAD に戻すと統合 12/19 が赤、tx を渡さない変異で 7/19 が赤、ルートを HEAD に戻すと単体 5 件が赤、backend を HEAD に戻すと E2E の `ROLE_UPDATED` / `USER_ROLE_REVOKED` が null で赤（独立レビューも tx の変異と actorId の撤去を再現）。backend 単体 6083 件、統合、type-check、lint、E2E 11/11 が緑。`check:req-coverage` と `check:design-measurement-freshness` の赤は HEAD と同じ（本項の外）。独立レビューの提案（`IRoleService` / `IUserRoleService` に `actorId?` を宣言していない。全呼び出し元が具象クラスのため実害なし）は見送った
  - **検証（親が承認後に新鮮な証拠で再実行）**: `npm --prefix backend run test:unit` 6083/6083、統合 `role-audit-log-atomicity auth-write-atomicity` 39/39、type-check EXIT=0、lint EXIT=0、E2E `admin/audit-log.spec.ts` 11/11

- [x] 36.5 障害耐性の除外（REQ-24.1 / 24.2）を実際の検証へ揃える
  - 実測: `e2e/requirement-exclusions.json` の REQ-24.1（:64）と REQ-24.2（:78）は、代替検証にリポジトリに実体の無い chaos-engineering / Toxiproxy を挙げたまま除外に残っている。24.1 は 35.11〜35.13 の統合検証の印で被覆にも数えられ、除外と被覆が二重になっている。24.2 の被覆は 36.2 の後に本物の経路で成り立つ。33.1 / 35.3 / 35.8 / 35.11 の記録が「後続の候補」としたまま起票していなかった
  - 実装: 24.1 の除外を取り下げるか、代替検証を実在の統合検証（`backend/src/__tests__/integration/auth-db-connection-timeout-503.integration.test.ts` ほか）へ書き直す。24.2 は 36.2 の結果に合わせる。除外の件数を錨にする site-survey の鮮度宣言（`requirement-exclusions-total` など）が動く場合は、site-survey の tasks.md へ起票して本項を `_Blocked:` にする（下流は上流の文書・宣言を書き換えない）
  - 検証: `npm run check:req-exclusions` と `:selftest`、`npm run check:req-coverage`、`npm run check:design-measurement-freshness`
  - _Requirements: 24.1, 24.2_
  - _Boundary: `e2e/requirement-exclusions.json` の REQ-24.1 / 24.2 の項目_
  - _Depends: 36.2_
  - **処遇（2026-09-28）**: 取り下げではなく、代替検証の書き直しを採った。24.1 は `integration-test` / `Vitest / Supertest` とし、`auth-db-connection-timeout-503`・`authorize-db-connection-timeout-503`（権限のキャッシュに当たる場合と当たらない場合）・`auth-transaction-db-connection-timeout-503`・`password-two-factor-db-connection-timeout-503`・`password-two-factor-transaction-db-connection-timeout-503` の統合検証を挙げた。24.2 は 36.2 の `rbac-permission-cache.integration.test.ts` の「Redis の接続が失われているとき、権限を DB から取得して応答し、err 付きの警告ログを残す」を挙げた。実体の無い chaos-engineering / Toxiproxy の記述は消した。DB の無応答や Redis の切断は E2E では作れないため、除外（E2E 範囲外）には残す。前例は 32.2 の REQ-31.6 の書き直し（`8546b446`）で、33.1 の取り下げは代替検証が実在しなかった場合にあたる。同居の禁止の検査は `e2e/specs` の印だけが対象のため、統合検証の印との同居は違反にならない（HEAD でも 29 件ある通常の形）。取り下げると site-survey の錨 `requirement-exclusions-total`（143）が 141 に動き上流への起票が要るが、書き直しでは動かない。トップレベルの `lastUpdated` は過去のコミットでも更新がまちまちで、検査の要件でもないため据え置いた
  - **検証**: `check:req-exclusions` と `:selftest`（70/70）は前後とも緑で、出力も同じ。`check:req-coverage` は前後とも HEAD の未被覆（5.6 / 11.3 ほか、36.6）で赤。差は除外の監査の「リポジトリ外の代替検証」32→30 と「リポジトリ内検証あり」29→31 の 2 行だけで、「掲げるが不在」は 82 件のまま動かない（検査器が 2 項目を実在の検証として認めた）。`check:design-measurement-freshness` は前後とも HEAD からの t13（1415 / 1416）だけで赤。独立レビューが HEAD の一時 worktree で比べ、参照先の各ファイルの `@requirement` の印と主張の中身を開いて確かめた。独立レビューは APPROVED
  - **検証（親が承認後に新鮮な証拠で再実行）**: `check:req-exclusions` EXIT=0、`:selftest` EXIT=0、`check:req-coverage` EXIT=1（監査は外 30 / 内あり 31、HEAD からの赤）、`check:design-measurement-freshness` EXIT=1（t13 の 1415 / 1416 のみ、HEAD から）

- [x] 36.6 未被覆の受入基準 5.6 と 11.3 を検証する
  - 条文 5.6（逐語）: 「WHEN トークンにユーザー情報を含める THEN Authentication ServiceはユーザーID、メールアドレス、ロール情報を含めなければならない」。条文 11.3（逐語）: 「WHEN ユーザーが入力フィールドにフォーカスする THEN Frontend UIは視覚的なフィードバック（アウトライン表示）を提供しなければならない」
  - 実測: `backend/src/services/token.service.ts:121` はペイロードに `roles` を含めるが、条文を主張する検証が無い。2 件は site-survey の 115.188（コミット `86882dd6`）で誤った名乗りが取り下げられて未被覆になり、記録は site-survey が管理する被覆印の裁定記録（115.188 の取り下げの項）にあるだけで本スペックに担当のタスクが無い。`check:req-coverage` の「E2E 適用対象 100% 未満」の要因の一つ
  - 実装・検証: 5.6 は発行したアクセストークンをデコードしユーザー ID・メールアドレス・ロールを含むことを、11.3 はログイン等の入力にフォーカスしたときアウトラインが表示されることを、それぞれ E2E で主張する（`@requirement user-authentication/REQ-5.6` / `REQ-11.3`）。実装に欠けがあれば直す。被覆印の追加が site-survey の鮮度宣言やラチェット（`MAX_FEATURELESS_COVERAGE_HEADERS` / `MAX_DORMANT_HEADER_NAMES`）を動かす場合は上流へ起票する
  - _Requirements: 5.6, 11.3_
  - _Boundary: 該当の E2E 検証（と欠けがあれば `token.service.ts` / 入力の見た目）_
  - **処遇（2026-09-28）**: 5.6 は実装に欠けが無く（`token.service.ts:121` が `userId` / `email` / `roles` を載せ、design.md の TokenPayload と一致）、検証だけを足した。11.3 は**実装が欠けていた**。`LoginForm.tsx` のメール欄・パスワード欄はインラインの `outline: 'none'` だけで、フォーカス時の代わりの表示が全体の CSS にも無く、フォーカスしても何も見えなかった。フォーカス中の欄を状態で持ち、その欄にだけ `2px solid #2563eb`（既存のフォーカス色と同じ、白地とのコントラスト約 5.2:1）のアウトラインを出すよう直した。`onFocus` / `onBlur` のためキーボードでもマウスでも出る
  - **検証**: E2E `auth/token-refresh.spec.ts`（`@requirement user-authentication/REQ-5.6`）は、ロールを 2 つ持つユーザーで画面からログインし、ログインの応答をパスで照合してアクセストークンをデコードし、ユーザー ID・メールアドレス・ロールが DB と一致することと、保存したトークンが応答と同じことを主張する。E2E `auth/login.spec.ts`（`@requirement user-authentication/REQ-11.3`）は、Tab / Shift+Tab でフォーカスした欄にだけ計算済みスタイルのアウトラインが出ることを主張する。単体 `LoginForm.test.tsx` に 1 件を足した。**RED**: 11.3 は直す前の本物のコードで E2E と単体が赤。独立レビューが `FOCUS_OUTLINE` を `'none'` にして再ビルドし E2E（`login.spec.ts:266`）と単体が赤になることを再現した。5.6 は `roles: payload.roles` を消すと E2E が赤（実装者・独立レビューとも）。いずれも元に戻して cmp で一致を確認した。frontend 単体の全体 11869 件（`npm --prefix frontend run test`。repo のルートから起動すると CSS の相対パスで 2 件が ENOENT になる）、E2E 27/27、type-check、lint、`check:e2e-guards`、`check:e2e-selfjudge` が緑。`check:req-coverage` で本スペックは 375→377/388、E2E 適用対象 100%（全体の赤は他機能の既存の未達）。`check:design-measurement-freshness` の出力は前後で同じで、site-survey の鮮度宣言・ラチェットは動かない
  - **範囲外の観測（未起票）**: (i) `RegisterForm`・`PasswordResetForm`・`TwoFactorSetupForm`・`TwoFactorVerificationForm` も `outline: 'none'` のままでフォーカス表示が無い。要件 11 は「ログイン画面」でタスクの境界の外だが、ログイン中の 2FA の確認欄は同じ流れの一部とも読める。(ii) 新しい `FOCUS_OUTLINE`（outlineOffset 1px）は既存の `FOCUS_VISIBLE_STYLES`（`frontend/src/utils/keyboard-navigation.ts`、outlineOffset 2px）を再利用していない。(iii) `login.spec.ts:200` の既存の Tab のテスト（REQ-11.11）の説明に素の文「要件11.3: フォーカス時の視覚的フィードバック」が残る。検査器は印として数えない。独立レビューは APPROVED
  - **検証（親が承認後に新鮮な証拠で再実行）**: 単体 `LoginForm.test.tsx` 17/17、E2E `auth/login.spec.ts` と `auth/token-refresh.spec.ts` 27/27、ルートと frontend の type-check EXIT=0

- [x] 36.7 ロールの編集画面から版を送り、409 の競合を表示する
  - 実測: `frontend/src/pages/UserManagement.tsx:184` の `apiClient.patch(`/api/v1/roles/${editingRole.id}`, input)` はロールの編集画面から版を送らない。35.7 のバックエンドは任意の `expectedUpdatedAt` を受け、409 `ROLE_CONFLICT` を返す。35.10 の起票の実測（「ロールの更新を呼ぶフロントエンドのコードは 0 件」）は誤りで、確認の grep の出力を途中で切り詰めて見落としていた（35.10 に訂正を追記済み）
  - 実装: ロールの一覧・取得の `updatedAt` を保持して送り、409 `ROLE_CONFLICT` で競合の表示と最新の内容の再読み込みを出す（35.10 のプロフィールと同じ作法）
  - 検証: 2 画面から同じ版で順にロールを編集し後の方が競合の表示になること、保存値が先の方であること、同一画面の連続保存が成功することを E2E で主張する（`@requirement user-authentication/REQ-25.8`）。版を送らない変異で赤くなることを実測する
  - _Requirements: 25.8_
  - _Boundary: `frontend/src/pages/UserManagement.tsx` のロールの編集とその単体・E2E 検証_
  - **保留の解除（2026-09-28）**: 利用者の指示「115.335を実施して、36.7をレビューしてコミットして」により、上流の貼り直し（site-survey の Task 115.335）を本項の直後に実施する。元の保留の記載: 追加した E2E（`e2e/specs/admin/role-management.spec.ts`）が、site-survey の鮮度宣言 `t13-anchor-references-after-115303`（リポジトリ全体の e2e の「肯定側から指す参照」の件数）を 1416 → 1423（+7）へ動かす。上流の貼り直しを site-survey の Task 115.335 へ起票した。HEAD の +1（1415→1416）は 36.1（`eeee7977`）に由来することもデバッグ調査で特定し、同じ起票に帰属させた
  - **経過（2026-09-28）**: 実装は済み、作業ツリーに未コミットで残す（`frontend/src/pages/UserManagement.tsx`、`frontend/src/__tests__/pages/UserManagement.optimistic-lock.test.tsx`（新規 8 件）、`e2e/specs/admin/role-management.spec.ts`（`@requirement user-authentication/REQ-25.8` の 2 件））。一覧の `updatedAt` を `expectedUpdatedAt` として送り、成功時は応答の新しい版を採用し、409 `ROLE_CONFLICT` ではダイアログに入力を残したまま競合の表示と「最新の内容を読み込む」を出す（`ROLE_NAME_CONFLICT` は従来の失敗の表示のまま）。実装者の報告では frontend 単体 11877 件・E2E `admin/` 58/58 が緑、版を送らない変異で E2E 2 件が赤。**独立レビューは未実施**（上流の解決後、レビューから再開する）。デバッグ調査は、名前を正規表現や testid へ書き換えて件数を避けることは錨を弱める退行で不当と判断した
  - **検証（独立レビュー）**: APPROVED。バックエンドは `expectedUpdatedAt` を `new Date(...)` にして `updatedAt` と等値比較し、ISO 文字列（ミリ秒精度）の往復で一致する（実 DB の E2E で確認）。409 は `ApiError` の `statusCode === 409` かつ `response.code === 'ROLE_CONFLICT'` のときだけ競合とし、`ROLE_NAME_CONFLICT` は従来の表示のまま。保存後の一覧の再取得は PATCH の完了後に始まるため古い版へ戻らない。入力の拒否は足していない（IME への影響なし）。レビューが版を送らない変異を再現し、単体 3 件と E2E 2 件（2 件目は serial のため単独実行）が赤、復元後に cmp で一致しバンドルのハッシュが元へ戻ることを確かめた。frontend 単体 11877 件、E2E `admin/role-management.spec.ts` 9/9・`admin/` 58/58、type-check、lint が緑
  - **範囲外の観測（未起票）**: (i) ロールの編集の保存ボタンに保存中の無効化が無く（HEAD 以前から）、連打すると同じ版の 2 つ目の PATCH が 409 になる（ダイアログは 1 つ目の成功で閉じるため利用者には見えない）。(ii) ダイアログの通知の色を文言「最新の内容を読み込みました」との比較で決めている。(iii) 既存の失敗の表示の `error?.response?.data?.message` は `ApiError` の形と合わず常に既定の文言になる（HEAD と同じ）
  - **検証（親が承認後に新鮮な証拠で再実行）**: 単体 `UserManagement` 2 ファイル 30/30、E2E `admin/role-management.spec.ts` 9/9（配信中のバンドル `index-DQ4x0VVM.js` は変更を含む版）、frontend type-check EXIT=0

- [x] 36.8 ログのキー・全体に効く変更の記載・spec.json を整える
  - 実測: 認証領域のサービスに `{ error }` キーの警告・エラーログが残る（two-factor 10・rbac 4・role 4・role-permission 3・user-role 3・permission 3・session 1 か所ほか。pino の `err` シリアライザが効かず本番の出力で中身が失われる）。全体に効く変更（35.2 / 35.9 の `RetryingPool` と接続の再試行、35.8 の P1008 の 400→503、35.12 の `maxWait`、35.13 の `requirePermission` の 503）が steering（`tech.md` / `structure.md` の utils 一覧）に記されていない。design.md :3443 は `RetryingPool` が `DB_CONNECT_RETRY_DELAYS_MS` を使うと記すが、実際は `dbConnectRetryDelaysMs(retryCount)` を使う。`spec.json` は `phase: tasks-generated`・`pending_sub_tasks: 6`・`requirements_count: 35` で実態（37 要件）と食い違う
  - 実装: 上記のログのキーを `err` に改める（36.2 で扱う rbac の分を除く）。steering の追記は `/kiro-steering` の手順で行う。design.md の該当の記述を実装へ揃える。`spec.json` の metadata を実態へ更新する
  - 検証: 本物の pino のシリアライザでキーの変更を主張する単体検証、`npm run check:steering-refs` ほか steering の関門、`check:design-path-refs` / `check:design-code-refs`
  - _Requirements: 24.7（ログ）_
  - _Boundary: 認証領域のサービスのログ呼び出し、`.kiro/steering/tech.md` / `structure.md`、本スペックの design.md と spec.json_
  - **処遇（2026-09-28）**: 認証領域のサービスで Error を `{ error }` / `{ updateError }` に載せていた 25 か所を `{ err: … }` に改めた（two-factor 10・role 4・role-permission 3・user-role 3・permission 3・session 1・auth 2。auth の 2 か所は実測の一覧に無かったが、本番の出力で `updateError: {}` になり中身が失われるため含めた。rbac は 36.2 で対応済み、password と invitation は元から `err`）。token / session の `error: error.message` は文字列を載せる形でシリアライザで失われないため対象外とした。steering は `/kiro-steering` の規則（追記のみ）に従い、`tech.md` に「接続障害への耐性（backend 全体に効く規約）」の節（`RetryingPool` と `dbConnectRetryDelaysMs()`、P1008 を含む接続のタイムアウトを Prisma の分岐より前で 503 にすること、`rethrowIfDatabaseConnectionTimeout()`、`connectBudgetTransactionOptions()` の `maxWait`、`requirePermission()` の 503 と `getSharedRBACService()`、pino の `err` キー）を、`structure.md` に utils の `db-connect-budget.ts` / `db-connection-timeout.ts` と注記を足した。design.md の `RetryingPool` の記述を `dbConnectRetryDelaysMs(retryCount)` へ揃えた。spec.json は `phase: implementation-in-progress`（前例の無い値。読むスクリプトは無い）、`total_major_tasks` 36・`total_sub_tasks` 110・`pending_sub_tasks` 1（36.7）・`requirements_count` 37 とし、数え方と `requirements_coverage` の意味（`check:req-coverage` の実測とは別の指標）を `counting_method` に記した
  - **検証**: 単体 `auth-area-log-err-key.test.ts`（27 件）は 26 か所の catch へ実際に到達させ、ログの第 1 引数を本物の pino のシリアライザ（`importActual` の `Symbol('pino.serializers')`）に通し、`err` が投げた Error であることと JSON に message / stack が残ることを主張する（1 件は `{ error }` が `{}` になる対照）。**RED**: 変更前に 26 failed / 1 passed。独立レビューが 2 か所を `{ error }` に戻す変異で該当の 2 件が赤になることを再現した。backend 単体 6110 件、type-check、lint、steering の関門 5 本、`check:design-path-refs` / `check:design-code-refs` が緑。`check:design-measurement-freshness` の赤は t13（1415 / 1423、36.7 の未コミットの E2E に由来し 115.335 へ起票済み）だけで、本項による新しい赤は無い。`check:req-coverage` の赤は着手前と同じ。@requirement の印は付けていない（条文 24.7 はキャッシュ障害時の警告で、被覆は 36.2 の統合検証が持つ）
  - **範囲外の観測（未起票）**: (i) `backend/src/routes/auth.routes.ts` の 2 か所（独立レビューの実測で :888 / :1001）に `logger.error({ error }, …)` が残る（ルートは境界の外）。(ii) `backend/src/db.ts` の `DB_CONNECT_RETRY_DELAYS_MS` は本番コードから参照されない再輸出。(iii) steering の 2 文書は HEAD の時点で既に prettier の検査に通らない。独立レビューは APPROVED
  - **検証（親が承認後に新鮮な証拠で再実行）**: `npm --prefix backend run test:unit` 6110/6110、type-check EXIT=0、lint EXIT=0、`check:steering-*` 5 本と `check:design-path-refs` / `check:design-code-refs` が EXIT=0、`check:design-measurement-freshness` は t13 の 1 件のみ。親が検証の途中で誤って `check:design-path-refs:update` を実行し `scripts/design-path-exemption-baseline.json` を書き換えたため、同ファイルを HEAD へ戻し、`design-path-candidate-recorded` の赤が消えることを確かめた

## タスク37: 機能検証（2026-09-28）の GO に残った指摘の是正

_起票元: `/kiro-validate-impl user-authentication`（2026-09-28、HEAD `a476852e`）の GO に残った指摘 1〜3 と、利用者の指示「1〜3をタスク37として起票して」。行番号はいずれも HEAD `a476852e` での実測_

- [x] 37.1 ロールの削除の使用中の確認と削除を同じトランザクションで行う
  - 実測: `RoleService.deleteRole` は使用中の確認 `this.prisma.userRole.count`（`backend/src/services/role.service.ts:335`）をトランザクションの外で行い、その後の `$transaction`（`:345`）の中で `tx.role.delete` する。`UserRole.role` は `onDelete: Cascade`（`backend/prisma/schema.prisma:132`）のため、確認から削除までの間に割り当てがコミットされると、条文 17.5 が拒否を求める「割り当てのあるロールの削除」が成立し、その割り当てはカスケードで黙って消える。消えた割り当てには `USER_ROLE_REVOKED` の監査ログ（22.3）が残らず、そのユーザーの権限キャッシュも無効化されない（21.8。design.md の「キャッシング戦略」の 36.2 の項は「ロールの削除は割り当て中なら拒否されるため無効化は不要」を前提にする）。36.4 より前から在る競合で、36.4 が削除をトランザクションにしたときに確認を中へ移していなかった（機能検証の設計と結合の観点が検出し、親がコードで確認）
  - 実装: 使用中の確認と削除を同じトランザクションの中で行い、並行する割り当てと直列化する（例: ロールの行を `FOR UPDATE` でロックしてから数える。割り当ての挿入は外部キーの検査でロールの行に `FOR KEY SHARE` を取るため、削除のトランザクションと衝突する。外部キーを `Restrict` に改める案もある）。方式と、割り当ての側が負けたときの応答は design.md に日付付きで決める。`connectBudgetTransactionOptions()` と `rethrowIfDatabaseConnectionTimeout` の作法（35.11〜35.13・36.4）は保つ
  - 検証: 実 DB の統合検証で、使用中の確認の直後・削除の前に割り当てをコミットさせる競合を再現し、削除が拒否される（または割り当ての側が失敗して割り当ても監査ログも矛盾しない）ことを主張する（`@requirement user-authentication/REQ-17.5`）。確認をトランザクションの外へ戻す変異で赤くなることを実測する
  - _Requirements: 17.5, 21.8, 22.3_
  - _Boundary: `backend/src/services/role.service.ts` の `deleteRole`（と、方式によっては `user-role.service.ts` の割り当て・`schema.prisma` の関係）とその統合検証_
  - **処遇（2026-09-29）**: `deleteRole` は一つの `$transaction` の中で、存在の確認 → システムロールの判定 → `SELECT id FROM roles WHERE id = … FOR UPDATE`（0 行なら `ROLE_NOT_FOUND`）→ `tx.userRole.count` → 削除 → 監査ログの順に行う。業務上の拒否（不在・システムロール・使用中）は新しい `RoleRollback`（`UserRoleRollback` と同じ作法）でトランザクションを打ち切り、外で `Err` に戻す（500 にしない）。割り当ての側（`assignRoleInTransaction`）は存在の確認の前に同じ行を `FOR KEY SHARE` でロックする（`lockRoleForAssignment`）。削除が先にロックを取っていれば割り当てはそのコミットまで待ち、`ROLE_NOT_FOUND`（404）で失敗して割り当ても監査ログもロールバックされる（このロックが無いと挿入の外部キーの検査が P2003 の `DATABASE_ERROR` になる）。外部キーの `Restrict` への変更はマイグレーションが要り、競合の結果が汎用の DB 例外になるため採らなかった。決定は design.md の 36.4 の節に「削除の使用中の確認の直列化」として日付付きで追記し、「キャッシング戦略」の 36.2 の項の前提（使用中のロールの削除は拒否されるので無効化は不要）が保たれる旨を記した。独立レビューがデッドロックを検討し、新しい `FOR KEY SHARE` は外部キーの検査が取っていたロックを前へ出しただけで、`lockAdminRoleForLastAdminCheck` の `FOR NO KEY UPDATE` とは衝突せず、新しい循環は生じないと確かめた
  - **検証**: 統合 `role-delete-in-use-race.integration.test.ts`（2 件、実 DB、`@requirement user-authentication/REQ-17.5`）は、PrismaClient の Proxy で `userRole.count` の直後に割り当てを差し込み `pg_stat_activity` のロック待ちを観測して進める（10 秒の期限内に成立しなければ例外で失敗）。(i) 確認の直後に始まった割り当ては `ROLE_NOT_FOUND` で失敗し割り当てが残らない、(ii) 未コミットの割り当てがあるうちに始めた削除は待ったうえで `ROLE_IN_USE` になる。**RED**: フラグ OFF（旧経路）で 2 件とも赤（削除も割り当ても成功し割り当てがカスケードで消えた）。変異は M1（`FOR UPDATE` を外す）2 件赤、M2（件数をトランザクションの外へ）2 件赤、M3（割り当ての `FOR KEY SHARE` を外す）(i) が P2003 の `DATABASE_ERROR` で赤（M2・M3 は独立レビューも再現）。競合の検証は 5 回繰り返して 5 回とも緑。backend 単体 6111 件、統合の全件 1023 件（独立レビュー）、type-check、lint、`check:design-measurement-freshness` / `check:design-path-refs` / `check:design-code-refs` が緑。独立レビューは APPROVED
  - **範囲外の観測（未起票）**: (i) テストの `countLockWaiters` は DB 全体のロック待ちを数えるため、統合をファイル並列で走らせると待機の条件が早く成立しうる（正しい実装での結果は決定的で、弱まるのは変異の検出力だけ）。(ii) 削除の `FOR UPDATE` の待ちは対話型トランザクションの本体の timeout（5 秒）に算入され、超えると P2028 の 500（35.12 の既存の方針どおり）。(iii) 並行する権限の追加（`role_permissions` の挿入）とロールの削除の競合は、外部キー違反の 500 のまま（以前から）
  - **検証（親が承認後に新鮮な証拠で再実行）**: `npm --prefix backend run test:unit` 6111/6111、統合 `role-delete-in-use-race role-audit-log-atomicity auth-write-acid auth-write-atomicity` 49/49、type-check EXIT=0、lint EXIT=0、`check:design-measurement-freshness` / `check:design-path-refs` / `check:design-code-refs` EXIT=0

- [x] 37.2 権限キャッシュの無効化を、読み込みとの競合・Redis の未接続・コミット後の処理の失敗に対して確実にする
  - 実測: (i) 読み込み側の cache-aside（`backend/src/services/rbac.service.ts:104` の DB 読み出しから `:162` の `redis.setex` まで）の間に、別の操作のコミットと無効化（`user-role.service.ts:606`、`role-permission.service.ts:435`）が入ると、無効化の後に古い権限が書き戻され TTL（15 分）の間残る。design.md の「無効化の限界」は API を通さない変更・Redis 障害中の無効化の失敗・cache-aside の競合を TTL で上限が付くとまとめるが、この書き戻しを防ぐ手立ては無い。(ii) 読み込み側は `redis.status === 'ready'`（`:79`）を確かめるが、`invalidateUserPermissionsCache`（`:278`）と `invalidateUserPermissionsCacheForRole`（`:304`）は確かめずに `del` を送る。再接続中は ioredis のオフラインキューに積まれて変更の API の応答が遅れ、`maxRetriesPerRequest: 3`（`backend/src/redis.ts:29`）を使い切って失敗すると障害前のエントリが TTL まで残る。steering（`tech.md` の「接続障害への耐性」）は読み込み側しか述べていない。(iii) `UserRoleService.afterCommit`（`user-role.service.ts:541`〜`:607`）は、admin ロールの変更で `prisma.user.findMany`（`:561`）と `emailService.sendAdminRoleChangedAlert` を待ってから無効化（`:606`）する。これは `addRoles` / `removeRoles` の try（`:241` / `:274`）の中にあるため、どちらかが投げると、コミット済みなのに `DATABASE_ERROR`（500。接続のタイムアウトなら 503）を返し、無効化も飛ばす
  - 実装: (i) 無効化の後の古い書き戻しを防ぐ方式（世代のキーを読んで書き込みの前に照合する、など）を design.md で決めて実装する。(ii) 無効化の経路の Redis の未接続時の振る舞い（待たずに警告して TTL に任せるか、オフラインキューを使わない呼び出しにするか）を決めて実装し、steering の記述を揃える。(iii) コミット後の処理は無効化を先に行い、アラートの送信の失敗は警告ログに留めて、コミット済みの変更を失敗として返さない。21.8 / 24.2 / 24.7 の既存の検証（36.2 の `rbac-permission-cache.integration.test.ts` ほか）を壊さない
  - 検証: 実 Redis・実 DB の統合検証で、(i) 読み込みの DB 読み出しと書き込みの間に無効化を挟むと、次の権限確認が新しい権限で判定されること、(ii) Redis が `ready` でないとき無効化が変更の応答を待たせず警告を残すこと、(iii) アラートの送信が投げても割り当ての変更が成功として返り、キャッシュが無効化されることを主張する（`@requirement user-authentication/REQ-21.8` ほか）。それぞれの是正を戻す変異で赤くなることを実測する
  - _Requirements: 21.8, 24.2, 24.7_
  - _Boundary: `backend/src/services/rbac.service.ts` の無効化と cache-aside、`backend/src/services/user-role.service.ts` の `afterCommit`、その統合検証、design.md の「キャッシング戦略」、`.kiro/steering/tech.md` の該当の記述_
  - **処遇（2026-09-29）**: (i) ユーザーごとの世代のキー `rbac:permissions-generation:{userId}` を設けた。無効化はキャッシュの削除・世代の INCR・EXPIRE（15 分）を 1 本の Lua（`EVAL`）で不可分に行い、ロール単位の無効化は対象ユーザーのキーの組を 1 回の `EVAL` で処理する。読み込みはキャッシュに無いとき DB の前に世代を読み、「世代が読んだときのままなら `SET … EX`」の Lua で書き込む。キャッシュのキー・値の形式・TTL は変えていない。WATCH/MULTI（共有の 1 本の接続では他の要求のコマンドと混ざる）と値に世代を埋め込む方式（既存の検証の値の形式と両立しない）を採らなかった理由は design.md に記した。(ii) 2 つの無効化の経路は Redis が `ready` でないときコマンドを送らず、`err` 付きの警告を残して続行する（ロール単位は DB の問い合わせもしない）。残るエントリは TTL の 15 分で消え、この上限を design.md と `tech.md`（追記のみ）に記した。(iii) `afterCommit` は無効化を先に行い、その後にアラート（管理者の一覧・メール・Sentry。新しいメソッド `sendAdminRoleChangedAlert` に切り出し）を送る。アラートと無効化の失敗は `err` 付きの警告に留め、コミット済みの変更を失敗として返さない。決定は design.md の「キャッシング戦略」に小項目「無効化の確かさ（要件21.8 / 24.2 / 24.7）」として日付付きで記した
  - **検証**: 統合 `rbac-permission-cache-invalidation.integration.test.ts`（7 件、実 Redis・実 DB。(i)(iii) に `@requirement user-authentication/REQ-21.8`、(ii) に `REQ-24.7`）。(i) は権限の問い合わせの結果を得た後に割り当ての削除・ロールからの権限の取り消しを割り込ませ、キャッシュが空で次の確認が 403 になること、(ii) は応答しない TCP サーバーへつないだ ioredis で 204 が 5 秒以内に返り警告がちょうど 1 回残ること、(iii) はアラートが投げても結果が Ok でキャッシュが無効化されることを主張する（アラートは `NODE_ENV=test` で抑制されるため呼び出しの間だけ `development` にし、直後と `afterEach` で戻す）。**RED**: フラグ OFF で統合 6 件が赤（1 件は割り込みの無い対照）、サービスを HEAD に戻すと単体 16 件が赤。変異は M1（世代を DB の後に読む）・M2（アラートを無効化より先に）・M3（ロール単位を DEL だけに）が赤で、独立レビューが M1・M2 に加え M4（`ready` の確認の撤去で (ii) が約 5 秒の待ちで赤）・M5（アラートの失敗の投げ直しで (iii) が赤）を再現した。36.2 の `rbac-permission-cache.integration.test.ts` は緑のまま。backend 単体 6120 件、統合、type-check、lint、steering と設計の関門、`check:design-measurement-freshness` とその自己検査が緑。独立レビューは APPROVED
  - **途中の赤の原因（独立レビューが再現で確定）**: design.md の検証の行の「ロールからの権限の削除」の「削除」が `scripts/check-design-path-references.ts` の `ABSENCE_MARKERS` に当たり、同じ行で名指した実在の新しいテストのパスが免除機構の面に +1 入って `check:design-path-refs` が exit 1 になった。同じ赤を自己検査の `checkReachReportedBySubprocess` が拾って最終行が「❌ 1/53」になり、鮮度の宣言 `design-path-refs-selftest-total-after-115305` の抽出が空になって赤になった（派生の赤で揺らぎではない）。操作は `PERMISSION_REVOKED` なので「権限の取り消し」と言い換えた（検査の案内の (a)、site-survey 115.215 の前例と同じ。基準は変えていない）
  - **範囲外の観測（未起票）**: (i) 世代のキーの ABA（確認が世代 1 を読む → 世代のキーが失効する → 別の無効化の INCR で再び 1 → 照合が一致して古い値を書く）は design.md に書かれていない。失効と再度の無効化が確認の読み出しの間に両方入る必要があり、起きても TTL の 15 分で上限が付く（世代のキーの TTL をキャッシュの TTL より長くする案がある）。(ii) 統合検証の片付けは世代のキーを消さない（テスト用の Redis に最大 15 分残るだけ）。(iii) 複数キーの `EVAL` は Redis Cluster では CROSSSLOT で失敗する（本構成は単一の Redis）
  - **検証（親が承認後に新鮮な証拠で再実行）**: `npm --prefix backend run test:unit` 6120/6120、統合 `rbac-permission-cache-invalidation rbac-permission-cache role-delete-in-use-race` 14/14、type-check EXIT=0、lint EXIT=0、`check:steering-refs` / `check:steering-idents` / `check:design-measurement-freshness` / `check:design-path-refs` / `check:design-code-refs` EXIT=0、`scripts/` は無変更

- [x] 37.3 ロールの保存・削除の失敗の表示が API の応答の内容を読むようにする
  - 実測: `frontend/src/pages/UserManagement.tsx:287` と `:338` は `error?.response?.data?.message` を表示に使うが、`ApiError.response` は応答の本文そのもの（`frontend/src/api/client.ts:6-15`）で `data` を持たない。バックエンドの本文は `{ error, code }`（ロール名の重複の 409 `ROLE_NAME_CONFLICT` は `backend/src/routes/roles.routes.ts:142-147` / `:249-254`、削除の拒否の `SYSTEM_ROLE_PROTECTED` / `ROLE_IN_USE` は `:332-345`）で、`message` も無い。このため条文 17.2 のロール名の重複も、17.5 / 17.6 の削除の拒否も、画面では常に既定の「ロールの保存に失敗しました」「ロール削除に失敗しました」になり、理由が伝わらない。36.7 の独立レビューと機能検証が検出した（36.7 の範囲外の観測 (iii)）
  - 実装: `ApiError` の `response` の `code` / `error` を読み、ロール名の重複と削除の拒否（システムロール・使用中）を利用者に分かる文言で表示する。36.7 の `ROLE_CONFLICT` の判定（`UserManagement.tsx:47-57`）と同じ読み方に揃える
  - 検証: 管理画面から既存の名前でロールを作成・更新したとき、使用中のロールとシステムロールを削除したときに、それぞれの理由の表示が出ることを E2E で主張する（`@requirement user-authentication/REQ-17.2` / `REQ-17.5` / `REQ-17.6`）。単体の期待値も揃える。`data?.message` を読む形へ戻す変異で赤くなることを実測する。名前で要素を指す E2E を足すと site-survey の宣言 `t13-anchor-references-after-115303` が動くため、`check:design-measurement-freshness` の前後の差を測り、動けば site-survey へ起票する（Implementation Notes）
  - _Requirements: 17.2, 17.5, 17.6_
  - _Boundary: `frontend/src/pages/UserManagement.tsx` のロールの保存・削除の失敗の表示とその単体・E2E 検証_
  - **保留の解除（2026-09-29）**: 利用者の指示「115.336を実施して、37.3をレビューしてコミットして」により、上流の貼り直し（site-survey の Task 115.336）を本項の直後に実施する。元の保留の記載: 追加した E2E（`e2e/specs/admin/role-management.spec.ts`）が、site-survey の鮮度宣言 `t13-anchor-references-after-115303` を 1423 → 1430（+7）へ動かす。上流の貼り直しを site-survey の Task 115.336 へ起票した（36.7 / 115.335 と同じ種類。根本原因は Implementation Notes の 36.7 の項のとおりで、新たなデバッグ調査は行っていない）
  - **経過（2026-09-29）**: 実装は済み、作業ツリーに未コミットで残す（`frontend/src/pages/UserManagement.tsx`、単体 `UserManagement.role-errors.test.tsx`（新規）・`UserManagement.test.tsx`・`UserManagement.optimistic-lock.test.tsx`、E2E `admin/role-management.spec.ts`）。`readRoleErrorBody` が `ApiError` の `statusCode` と `response` から `code` / `details` を読み、409 `ROLE_NAME_CONFLICT`・404 `ROLE_NOT_FOUND`・400 `SYSTEM_ROLE_PROTECTED`・400 `ROLE_IN_USE`（`details.userCount` があれば人数を添える）の理由を表示する（36.7 の `ROLE_CONFLICT` の分岐は先に判定するため変わらない）。画面はシステムロールの行に削除ボタンを出さず、`isSystem` は API から変えられないため、17.6 の理由の表示は単体だけで検証し、E2E はシステムロールの行に削除ボタンが無いことを主張する（応答の差し替えによる偽装はしていない）。実装者の報告では、フラグ OFF で単体 9 件・E2E 3 件が赤、`data?.message` を読む形へ戻す変異で E2E 3 件が赤、frontend 単体 11888 件・E2E `admin/` 62/62 が緑。**独立レビューは未実施**（上流の解決後、レビューから再開する）
  - **独立レビュー 1 回目（REJECTED）**: 保存の失敗（`ROLE_NAME_CONFLICT`）をダイアログを開いたままページ上部の `role="alert"` に出しており、`position: fixed; zIndex: 50` の半透明の覆いとダイアログの裏になっていた。1280×720 では理由の部分「同じ名前のロールが既に存在します」がダイアログの裏に隠れ、375×667 では文言全体が隠れた（`elementFromPoint` が覆いかダイアログを返し、`click({ trial: true })` が重なりでタイムアウト、スクリーンショットで確認）。E2E の `toBeVisible` は重なりを判定しないため緑になっていた
  - **是正（2026-09-29）**: ダイアログ専用の状態 `roleSaveError` を設け、保存の失敗をダイアログの中の赤い `role="alert"`（`aria-live="assertive"`）に出す（36.7 の競合の表示と同じ置き場所の作法）。失敗してもダイアログは開いたままにし、ページ上部には出さない（二重に出さない）。作成・編集で開くとき、閉じるとき、保存し直すときに消す。削除の失敗（17.5）はダイアログを開いていないので従来どおりページ上部に出る。E2E の補助関数 `expectSaveFailureInDialog` は、ダイアログの中の文言が 1 件だけで `role="alert"` にあり、表示の中心の `elementFromPoint` がその要素か子孫で、`click({ trial: true })` が通ることを主張する（作成・更新・375×667 の作成の 3 件）。単体は `within(screen.getByRole('dialog'))` で主張し、開き直し・保存し直しで消えることも主張する
  - **検証（独立レビュー 2 回目、APPROVED）**: 一時的な Playwright のプローブで 1280×720 と 375×667 のスクリーンショットを撮り、文言がダイアログの最前面でビューポートに収まって読めることを目で確かめた（プローブは削除済み）。レビューがページ上部へ戻す変異で E2E 3 件が赤になることを再現した。実装者は `data?.message` を読む変異と、ダイアログの白い箱の裏へ `zIndex: -1` で回す変異（`toBeVisible` は通る形）でも 3 件が赤になることを確かめた。frontend 単体 11890 件、E2E `admin/role-management.spec.ts` 14/14・`admin/` 63/63、type-check、lint、`check:e2e-guards`（自己検査 210/210）、`check:e2e-selfjudge` が緑。`check:design-measurement-freshness` の赤は t13（1423 / 1430、115.336 で貼り直す）だけ
  - **範囲外の観測（未起票）**: (i) 保存の前の入力の検証「ロール名を入力してください」は今もページ上部に出ており、ダイアログの裏になりうる（着手前から同じ。API の応答の失敗の表示ではない）。(ii) 375 幅ではアプリのヘッダーがダイアログの覆いの上端を少し覆う（既存の挙動、警告の表示には影響しない）
  - **検証（親が承認後に新鮮な証拠で再実行）**: 単体 `UserManagement` 3 ファイル 43/43、E2E `admin/role-management.spec.ts` 14/14（配信中のバンドル `index-DzJTqIYN.js` は是正を含む版）、frontend とルートの type-check EXIT=0、`--accessible-names` の肯定側 1430 件 / 相異なる名前 284 件

## タスク38: 本番のビルドでメールのテンプレートが配置されない状態を正す

**経緯**: construction-schedule の Task 18.5 のレビュー（2026-09-29）が、本番のビルドの出力にメールのテンプレートが含まれないことを実測した。利用者の判断（2026-09-29、「起票して修正」）により本スペックで起票し、直す。

**測った事実**（2026-09-29、HEAD `5dec01d9`）:

- `backend/src/services/email.service.ts` は、招待・パスワードリセット・二要素認証の有効化・管理者ロール変更の通知のメール本文を、実行時に `join(__dirname, '../templates/<name>.hbs')` を `readFileSync` で読んで組み立てる（287・316・346・371 行付近）。テンプレートは `backend/src/templates/*.hbs` の 4 本
- `backend/package.json` の `build` は `npm run prisma:generate && tsc && npm run docs:generate` で、`tsc` は `.hbs` を出力へ複製しない。`npm --prefix backend run build` の後の `dist` に `.hbs` は 0 件（レビューの実測）
- 本番の `backend/Dockerfile` の最終段は `COPY --from=build /app/dist ./dist` だけを運ぶ。**本番のイメージではテンプレートが見つからず、メールの送信が失敗すると推定される**（本番のログでの確認はしていない）
- 開発・テストの環境は `tsx` でソースを直接実行するため `src/templates` が読め、単体・統合・E2E では検出されない

- [x] 38.1 本番のビルドの出力にメールのテンプレートを含め、本番と同じ形で読めることを検証する
  - ビルドの出力（`dist`）からテンプレートが読める形にする。方法（`build` にテンプレートの複製を足す、テンプレートを TS のモジュールにする、Dockerfile で複製する等）は、本番（Docker・Railway）と開発（tsx）の両方で同じパスの解決が成り立つかを比べて決め、理由を報告に書くこと。**テンプレートの読み出しの失敗が、メールを送らないまま成功として扱われていないか**も併せて確かめること
  - 挙動の修正であるため RED → GREEN で進めること。`npm --prefix backend run build` の後の `dist` から `email.service` を読み込み、4 種のテンプレートが実際に描画できることを主張する検証（ビルドの出力を対象とする検証）を置き、現状で赤になることを先に示す。通常の `npm test` の所要時間を大きく延ばさないこと。必要ならビルドの出力を検査する専用のスクリプトを用意し、CI か pre-push のどちらで走らせるかを報告すること
  - 本番の Dockerfile でイメージを作り、コンテナの中にテンプレートがあることを実測できるなら行うこと（できなければ理由を書く）
  - _Requirements: 1.6_
  - _Boundary: backend のビルドの出力へのメールのテンプレートの配置と、その検証_

## タスク39: 共通ヘッダがモバイル幅で文書全体を水平にはみ出させる状態を正す

**経緯**: construction-photo の Task 20.8 の後の機能レベル検証（2026-10-02、HEAD `2503b7d3`）が、共通ヘッダ由来の文書全体の水平スクロールを実測した。利用者の判断（2026-10-02、「共通ヘッダを直す」）により本スペックへ起票する。共通ヘッダ `frontend/src/components/Navigation/AppHeader.tsx` は本スペックの design.md が定義する（導入はコミット `058aa97c`）

**測った事実**（同検証、test 環境の実ブラウザ）:

- admin で 375 幅の画面を開くと、文書が 400/375 になり横へ 25px 動く。320 幅では 80px 動き、400 幅以上で解消する。はみ出すのは利用者メニューである
- user ロールは 375 幅で 375/375 に収まるが、320 幅では 350/320 になる
- 下流の画面の `<main>` 自体は収まっている。construction-photo の要件 19.1 の E2E は、この理由で文書全体を主張に使えていない（同スペックの Task 19.2 の完了時の注記）

- [x] 39.1 共通ヘッダが 320 幅以上で文書全体を水平にはみ出させないようにする
  - 共通ヘッダ（`AppHeader.tsx` / `AppHeader.css`）を、admin と user の双方で、320・375 幅の文書全体（`document.documentElement` の scrollWidth と clientWidth）が一致する形にすること。方法（折り返す、項目を畳む、名前を省略表示する等）は、要件 28 の受入基準 21・22 が課すリンクとメニューの到達性を保つ範囲で選ぶ。長い表示名（区切りの無い英数字一語・長い和文）でも破れないこと
  - 挙動（表示）の修正であるため RED → GREEN で進めること。E2E で admin と user、320 幅と 375 幅について、前提（ヘッダが表示され利用者メニューを開ける）を主張したうえで文書全体の水平のはみ出しが無いこと（許容誤差 1px）と、メニューの各項目が画面幅の内側にあることを主張する。是正前に赤になることを実測すること
  - 共通ヘッダは保護された全画面に出る。デスクトップ幅（1280）の表示が変わらないことを是正の前後の実測で示し、ヘッダを操作する既存の E2E（`e2e/specs/navigation/app-header.spec.ts`・`e2e/specs/auth/navigation.spec.ts` ほか）を回すこと
  - _Requirements: 15.1, 28.21, 28.22_
  - _Boundary: 共通ヘッダ（AppHeader）のモバイル幅の表示_
  - **【完了時の注記（2026-10-02）】** `AppHeader.css` だけを変えた（TSX は不変）。原因は、モバイル幅でも各項目が固定幅で縮まなかったことである（ロゴ 36、リンク 50×4、管理メニュー 42、ユーザーメニュー 58、間隔 8、左余白 24 で、右端は admin が 400、user が 350）。既存の `@media (max-width: 768px)` の中で nav とリンクを縮められる形にし、`@media (max-width: 480px)` で左右の余白と間隔を詰めた。一行のまま全リンクと両メニューが見えて押せる形を選んだ（二段の折り返しは sticky ヘッダの高さが全画面で変わり、畳む案はリンクが隠れる）。文書全体（/dashboard、既定の表示名）は、admin の 320 幅が 400/320 から 320/320 へ、375 幅が 400/375 から 375/375 へ、user の 320 幅が 350/320 から 320/320 へ動いた。独立レビューが 320〜768 の 20 幅 × 2 ロール × 3 状態を掃引し、全件で一致、項目の重なり無し、320 幅の admin（リンク 35×38）で 4 リンクと両メニューの項目へタップで到達できることを実測した。769・1024・1280 幅は是正の前後で全要素の矩形が一致する。E2E 12 件（2 ロール × 3 通りの表示名 × 2 幅）は、是正を外す変異で 9 件が赤になる（user の 375 幅の 3 件は是正前から収まっている）。**長い表示名は /profile で測っている**——/dashboard は見出しの側がはみ出すためで（タスク40 の 40.3）、ヘッダ配下の要素は長い名前でも画面内に収まることをレビューが /dashboard で確かめている。**本項の見出しの「320 幅以上」は、是正と検証の範囲としてはモバイル幅（320〜768）である**——769〜約 808 幅の admin の長い表示名ではヘッダ自身がはみ出す（タスク40 の 40.1）。site-survey が所有する宣言 `t13-anchor-references-after-115303` が 1454 から 1461 へ動いたため、同じコミットで貼り直した
  - **追記（2026-10-03）**: 本項が足した E2E の、管理メニューの主張を `if (role.isAdmin)` の内側に置いた 1 箇所が、pre-push の関門 `check:e2e-guards` の `T1-conditional-expect` に当たっていた（完了時にこの関門を回していなかった）。construction-photo の Task 21.6 が、管理メニューのボタンの集合の件数を役割ごとの期待値で主張してから同じ本体を回す形へ改めた。主張の中身と題名は変わらず、26 件が緑である

## タスク40: タスク39 の実装と独立レビューで判明した、共通ヘッダとダッシュボードの既存の欠陥（起票は 2026-10-02、着手は利用者の判断〔2026-10-05〕による）

**経緯**: Task 39.1 の実装と独立レビュー（2026-10-02、起点 `116b4ddb`）が、同タスクの境界の外に既存の欠陥を 3 件実測した。いずれも 39.1 の是正の前後で同じ値であり、39.1 が持ち込んだものではない

- [x] 40.1 タブレット幅で共通ヘッダが崩れる状態を扱う
  - admin で長い表示名（英数字一語 60 文字）のとき、ヘッダ自身が文書を水平にはみ出させる。/profile で 769 幅が 804/769（+35px）、789 幅が +15px、809 幅以上で 0 になる。はみ出すのは `.app-header-nav` / `.app-header-user-trigger` である。既定の表示名「Admin User」での余裕は約 5px しかない。user ロールは長い表示名でも 769/769 に収まる
  - あわせて admin は 769〜約 1100 幅で、リンクの文言が縦に折り返して nav の高さがヘッダの 64px を超える（769 幅でリンクの高さ 177.5 / 155 / 87.5 / 110、nav 178px、管理メニューのボタン 66×144）
  - _Requirements: 15.1_
  - **利用者の判断（2026-10-05）**: 着手する。構成は「文言を隠す閾値を上げる」——モバイル幅と同じアイコンのみの表示を、リンクの文言が一行に収まらない幅（約 1100px 以下）まで広げ、ユーザー名は省略表示にする
  - _Boundary: 共通ヘッダ（AppHeader）のタブレット幅の表示_
  - **【完了時の注記（2026-10-05）】** `AppHeader.css` に `@media (max-width: 1199px)` を設け、リンクと管理メニューのボタンの文言を隠す規則を 768 のブロックから移した（TSX は不変）。上限は是正前の実測（/profile、文言が一行に収まるのは管理者の長い表示名で 1148px から、既定の表示名で 1100px 前後から）にフォントの差の余裕を足した値で、利用者の判断の「約 1100px」より広いのは長い表示名の実測による。値は `frontend/src/utils/responsive.ts` の `APP_HEADER_ICON_ONLY_MAX_WIDTH` に置き、CSS との一致を単体 `AppHeader.css.test.ts` が突き合わせる（CSS は TS の定数を読めない。既存の 768 / 480 も `MEDIA_QUERIES` とずれた前例がある）。769〜1199 幅のユーザー名は隠さず、既存の上限幅 120px と省略表示で出す。E2E `app-header.spec.ts` に「タブレット幅の表示」36 件（2 ロール × 3 通りの表示名 × 769・789・900・1024・1199・1200 幅）を足した。高さは同じ画面の 1280 幅の実測と比べ（フォント依存の固定値を使わない）、文書全体のはみ出し・各項目の画面内と到達性は 39.1 の主張を共有のヘルパーへ移して回す。共有の `expectReachableWithinViewport` は、省略表示で切り取られた文字をはみ出しと数えないよう、要素から下の overflow の祖先で右端を切るようにした。是正を外す変異で 21 件が赤（両ロールの 769・789・900 と管理者の 1024）。独立レビューは同じ変異で 21 件の赤を再現し、39.1 の縮めを外す変異でモバイル幅の 9 件が赤のまま（検出力が落ちていない）、切り取られない名前を作る変異で 24 件が赤になることを確かめた。1200・1280・1600 幅と 375・600・768 幅のヘッダ配下の全要素の矩形は是正の前後で一致する。frontend の単体の全件（12154 件）、型検査・lint、`check:e2e-guards` / `check:e2e-selfjudge` / `check:design-path-refs` / `check:steering-idents` / `check:steering-refs` が緑。`check:design-measurement-freshness` の赤は既知の site-survey の 1 件だけで、宣言 `t13-anchor-references-after-115303` は動いていない
  - **範囲外の観測（未起票）**: `expectHeaderSingleRow` の基準の 1280 幅の寸法は、それ自体が一行であることを主張していない（1280 でも折り返すほど広いフォントの環境では比較が素通りしうる。現状の余裕は約 130px）

- [x] 40.2 アイコンのみの表示（1199px 以下）で共通ヘッダのリンクと管理メニューのボタンがアクセシブルネームを持たない状態を扱う
  - 768px 以下では文言の span が `display: none`、SVG が `aria-hidden` のため、375 幅で `getByRole('link', { name: 'ダッシュボード' })` と `getByRole('button', { name: '管理メニュー' })` はともに 0 件である（1280 幅では各 1 件）。スクリーンリーダーの利用者はリンクの行き先を知れない。要件 15 の受入基準 4（aria-label）に当たる
  - 名前を復活させると、他スペックのモバイル幅の E2E で、名前による参照が strict 違反になりうる。着手時に全 E2E の該当箇所を測ること。39.1 の E2E はこのためにリンクを href と構造で指している
  - _Requirements: 15.4_
  - **利用者の判断（2026-10-05）**: 着手する。全 E2E の名前による参照への影響を測ったうえで是正する
  - _Boundary: 共通ヘッダ（AppHeader）のモバイル幅のアクセシブルネーム_
  - **範囲の拡大（2026-10-05、40.1 の独立レビューによる）**: 40.1 で文言を隠す上限が 1199px になったため、同じ欠落は 769〜1199 幅にも及ぶ。本項はアイコンのみの表示の全範囲（`APP_HEADER_ICON_ONLY_MAX_WIDTH` 以下）を扱う
  - **【完了時の注記（2026-10-05）】** `AppHeader.css` だけを変えた（TSX は不変）。1199px 以下のリンクと管理メニューのボタンの文言、768px 以下のロゴの文言とユーザー名を、`display: none` から見た目だけ隠す指定（position:absolute・1px・margin -1px・overflow hidden・clip・clip-path・nowrap・border 0・padding 0）に替えた。見えている文言がそのまま名前になるため、名前は全幅でデスクトップと同じになる（aria-label で文字列を二重に持たない。WCAG 2.5.3）。同じ欠陥で同じ境界にあるロゴのリンク（768px 以下で名前が空）とユーザーメニューのボタン（768px 以下で名前がイニシャルだけ）も直した。是正の前に e2e の名前による参照（link / button の getByRole 約 2350 件）をヘッダの名前に照合し、1199px 以下でページ全体から名前で指す参照が 0 件であることを測った（是正後の実行でも壊れた参照は無い）。E2E `app-header.spec.ts` に「アイコンのみの表示のアクセシブルネーム」12 件（2 ロール × 320・375・768・1024・1199・1280 幅）を足し、文言が幅どおりに隠れていることを前提に主張したうえで、ヘッダの中で各名前の link / button が 1 件ずつあることを主張する。是正を外す変異で 1199px 以下の 10 件が赤（1280 の対照 2 件は緑）。独立レビューは変異を再現し、2 ロール × 2 通りの表示名（既定・区切りの無い英数字 100 文字）× 2 画面 × 320〜1280 の 7 幅の全組で文書の水平のはみ出しが無いこと、375・1024 幅の名前がデスクトップと一致することを確かめた。ヘッダの全要素の矩形は、隠した文言の要素（0×0 → 1×1）を除いて是正の前後で一致する。宣言 `t13-anchor-references-after-115303` が 1600 から 1601 へ動いたため、同じコミットで貼り直した（増分は本項の「管理メニュー」の参照 1 件）。frontend の単体の全件（12155 件）、型検査・lint、`check:e2e-guards` / `check:e2e-selfjudge` / `check:design-path-refs` が緑。`check:design-measurement-freshness` の赤は既知の site-survey の 1 件だけ
  - **範囲外の観測（未起票）**: (i) ユーザーメニューのボタンの名前はアバターのイニシャルが前に付く（例「AU Admin User」）。見えている文言を含むため WCAG 2.5.3 には反しないが、冗長な読み上げを避けるならアバターを aria-hidden にする余地がある（TSX の変更）。(ii) Playwright は 1×1 の要素を可視と判定するため、768px 以下のユーザー名などへ `not.toBeVisible()` を向ける E2E は通らない（現状そういう参照は無い。本項の E2E は箱の大きさで判定する）

- [x] 40.3 ダッシュボードの見出しが長い表示名で文書を水平にはみ出させる状態を扱う
  - `frontend/src/pages/Dashboard.tsx` の h1「ようこそ、{displayName}さん」が、区切りの無い英数字 60 文字の表示名で、320・375・768 幅の文書を 983〜991 幅にする（admin / user とも）。長い和文では起きない。表示名は backend が最大 100 文字まで許す。construction-photo の Task 20 と同じ型（折り返しの指定が無い）である
  - _Requirements: 15.1_
  - **利用者の判断（2026-10-05）**: 着手する
  - _Boundary: ダッシュボードの見出しのモバイル幅の表示_
  - **【完了時の注記（2026-10-05）】** `Dashboard.tsx` の h1 に `overflowWrap: 'anywhere'` を与えた（construction-photo の Task 20 と同じ型）。ダッシュボードで利用者の入力を出すのは h1 だけで、他は固定文言である。E2E `e2e/specs/auth/dashboard-responsive.spec.ts`（2 ロール × 3 通りの表示名〔既定・区切りの無い英数字 100 文字・和文 100 文字〕× 320・375・768 幅の 18 件）は、前提（見出しの可視と表示名の到達、幅の設定）を主張したうえで、文書全体の水平のはみ出しが無いこと（許容誤差 1px）と見出しの箱・文字の右端が画面内にあることを主張する。是正を外す変異で英数字 100 文字の 6 件が赤（scrollWidth 1628 / 1636）、是正で 18 件が緑。単体 1 件を足した。独立レビューは変異を自ら再現し、既定の表示名で 769・1024・1280 幅のダッシュボードの全要素の矩形が是正の前後で一致することを確かめて承認した。frontend の単体の全件（12151 件）、型検査・lint、`check:e2e-guards` / `check:e2e-selfjudge` が緑。`check:design-measurement-freshness` の赤は site-survey の `nonexistent-paths-by-git-index`（16 対 18）だけで本項の前から赤であり、宣言 `t13-anchor-references-after-115303` は動いていない（見出しを名前でなく level で指すため）

## タスク41: 機能検証（2026-10-05、HEAD `e43b89c5`、NO-GO）の指摘の是正

**経緯**: 40.1〜40.3 の完了後の機能検証は、テスト・ビルド・E2E（本スペックの 23 ファイルと他スペックの狭い幅の 6 ファイル、518 件）・スモークが全件緑のまま、設計文書が共通ヘッダの全画面に効く決定を記録していないことなどを指摘して NO-GO とした。利用者の判断（2026-10-06）: 境界値は 480 だけを `MEDIA_QUERIES` に揃え、768 は現状のまま観測として記録する。宣言 `t13-anchor-references-after-115303` が動いたときは同じコミットで貼り直す運用を正とする

- [x] 41.1 共通ヘッダの最も狭い幅の境界を `MEDIA_QUERIES.isSmallMobile` に揃える
  - `AppHeader.css` の `@media (max-width: 480px)` を 479px にし、`AppHeader.css.test.ts` で `responsive.ts` の値と突き合わせる。768 と `isMobile`（767）のずれは変えず、範囲外の観測として記録する
  - _Requirements: 15.1_
  - _Boundary: 共通ヘッダ（AppHeader）の境界値_
  - **【完了時の注記（2026-10-06）】** `AppHeader.css` の最も狭い幅のブロックを `@media (max-width: 479px)` にした（39.1 が設けた 480 から）。表示が変わるのは 480 幅ちょうどだけで、左右の余白と間隔が詰まらなくなる（余白 12px → 24px、間隔 4px → 8px。両ロールとも文書のはみ出しと項目の重なりは無い）。単体 `AppHeader.css.test.ts` は最も狭い `max-width` のブロックを `MEDIA_QUERIES.isSmallMobile` の値と比べ、詰めの規則がそのブロックにあることを主張する（480 で 2 件赤。独立レビューはブロックを消す変異でも赤になり素通りしないことを確かめた）。単体 59 件、E2E `app-header.spec.ts` 74 件が緑
  - **範囲外の観測（未起票）**: (i) 768 のブロックは `MEDIA_QUERIES.isMobile`（767）と 1px ずれたまま（利用者の判断で据え置き。既存の E2E が 768 幅をモバイルとして扱う）。(ii) 単体の比較は「最も狭いブロック」を対象にするため、将来 479 より狭いブロックを足すときは比較の対象を詰めの規則を持つブロックへ改める必要がある

- [x] 41.2 共通ヘッダの応答性の設計決定を design.md に記録し、関連する記載を現況へ揃える
  - design.md「共通ヘッダーナビゲーション」に、1199px 以下のアイコンのみの表示（`APP_HEADER_ICON_ONLY_MAX_WIDTH`）、768px 以下のロゴの文字とユーザー名の非表示と高さ、479px 以下の詰め、見た目だけ隠す指定でアクセシブルネームをデスクトップの文言と同じに保つこと（WCAG 2.5.3）、769〜1199px のユーザー名の省略表示、CSS と定数の一致の検証を記す。古い TSX の下書きには実装を正とする旨を記す
  - tasks.md のタスク40 の見出しと 40.1〜40.3 の題名の「（起票のみ）」を外し、40.2 の題名を範囲（1199px 以下）に合わせる。Implementation Notes の t13 の項を「同じコミットで貼り直す」に改める。spec.json の tasks_summary を現況へ
  - `responsive.ts` と `app-header.spec.ts` の注記の「隠す」を見た目だけ隠すことが分かる文言にし、`audit-log.spec.ts` の行番号による参照を describe と題名で指す形にし、REQ-15.1 の名乗りの添え書きを検証する幅（768 を含む）に合わせる
  - _Requirements: 15.1, 15.4_
  - _Boundary: user-authentication の設計文書・タスク文書と、共通ヘッダの検証の注記_
  - **【完了時の注記（2026-10-06）】** design.md「共通ヘッダーナビゲーション」に小節「レスポンシブ表示とアクセシブルネーム」を足し、1199px 以下のアイコンのみの表示、768px 以下の非表示と高さ（768 は利用者の判断による `isMobile` からの例外）、479px 以下の詰め、見た目だけ隠す指定による名前の保持、769〜1199px のユーザー名の省略表示、検証の所在を記した。下書きの節には実装を正とする旨を記した。`responsive.ts` と `app-header.spec.ts` の注記を見た目だけ隠す現況へ揃え、`audit-log.spec.ts` の行番号による参照をテストの題名で指す形にし、REQ-15.1 の名乗りの添え書きを検証する幅へ合わせた（モバイルの側は 320・375 幅だけで既に正しく、ずれていたのはタブレットの側だった）。tasks.md のタスク40 の題名・Implementation Notes の t13 の項・spec.json の tasks_summary を現況へ揃えた。独立レビューは 1 巡目で、spec.json に追記した計数の経緯（113 の由来）が git の履歴と食い違うことを指摘し、是正後の 2 巡目で承認した。設計文書の関門（design-path-refs / design-refs / design-code-refs / design-component-reqs / trace-coverage）は緑、`check:design-measurement-freshness` の赤は既知の site-survey の 1 件だけ

## タスク42: セッション切れのモーダルの補助ボタンのフォーカスの輪が 3:1 に届かない（利用者の判断で起票、2026-10-08）

**経緯**: trading-partner-management の Task 33.4（2026-10-08、コミット `03ab8cac`）が検索フィルタの `focus:ring-gray-400`（白に対して約 2.6:1）を改めた後、同じ形の指定が本スペックの `frontend/src/components/SessionExpiredModal.tsx` に残っていることを親が確かめた。365 行の「ログイン画面へ移動」（要件30 の受入基準16）は `focus:ring-gray-400`、379 行のボタンは `focus:ring-blue-400` で、いずれも白の背景に対して steering `tech.md` の「フォーカス表示方針」（自前の輪は 2px 以上・3:1 以上）を下回るとみられる。同ファイルの入力欄と再ログインのボタンは `focus:ring-blue-500` である

- [x] 42.1 セッション切れのモーダルの各ボタンと入力欄のフォーカスの輪を 3:1 以上にする
  - モーダルの中でフォーカスを受ける要素（入力欄・再ログイン・ログイン画面へ移動・再試行など、状態により出るものを含む）を、`e2e/specs/trading-partners/trading-partner-focus-visible.spec.ts` と同じ判定（実線または影の輪が 2px 以上・背景とのコントラスト比 3:1 以上・フォーカスが離れたら消える）で網羅して測り、満たさないものを前例（project-management の Task 72.3、trading-partner-management の Task 33.4。`focus:ring-blue-500`）と揃えて直す
  - 挙動（表示）の変更であるため RED → GREEN で進め、単体（各ボタンの輪の指定）と E2E（3 回連続の失敗とネットワークエラーの状態を作り、各ボタンのフォーカス表示を主張する）で確かめる
  - _Requirements: 30_
  - _Boundary: セッション切れのモーダルのフォーカス時の表示_

## タスク43: 部品のインラインの outline の打ち消しを外し、フォーカス表示を steering の方針へ揃える（project-management の Task 75.2 からの申し送り。利用者の判断で起票、2026-10-08）

**経緯**: project-management の Task 73.5 が steering `.kiro/steering/tech.md` に「フォーカス表示方針」を記録した（全画面の既定のフォーカス表示は `frontend/src/index.css` の `@layer base` の `:focus-visible`。部品の側でインラインの `outline: 'none'` を書かない。独自の輪を描く場合は 2px 以上・コントラスト比 3:1 以上。是正は各機能のスペックの責務）。同スペックの Task 75.2（2026-10-08、HEAD `c8036acd`）の実測で、本スペックの部品・ページに、方針から外れたインラインの `outline: 'none'` が 8 か所残っている。本スペックの tasks.md には、`RegisterForm`・`PasswordResetForm`・`TwoFactorSetupForm`・`TwoFactorVerificationForm` の `outline: 'none'` が範囲外の観測（未起票）として既に記録されている（2026-09-28 の処遇の項）。本タスクはその起票に当たる。タスク42（セッション切れのモーダルのフォーカスの輪）とは対象が別である

- [x] 43.1 本スペックの部品・ページのインラインの `outline: 'none'` を外し、フォーカス表示を 2px 以上・3:1 以上にする
  - 対象（2026-10-08 の実測。着手時に `grep -rnE "outline: ?['\"]none['\"]"` で測り直すこと）:
    - `frontend/src/components/RegisterForm.tsx`（3 か所）
    - `frontend/src/components/PasswordResetForm.tsx`（3 か所）
    - `frontend/src/components/TwoFactorSetupForm.tsx`（1 か所）
    - `frontend/src/components/TwoFactorVerificationForm.tsx`（1 か所）
  - インラインの `outline: 'none'` を外し、共通の輪に一本化する（project-management の Task 73.6、trading-partner-management の Task 33.1 の前例）。自前の影の輪など、代わりの表示が 3:1 に届かないものも同じ変更で外すか強める。対象の画面のフォーカスを受ける要素を、`e2e/specs/trading-partners/trading-partner-focus-visible.spec.ts` と同じ判定（実線または影の輪が 2px 以上・背景とのコントラスト比 3:1 以上・フォーカスが離れたら消える）で網羅して測り、満たさないものをまとめて直す
  - 挙動（表示）の変更であるため RED → GREEN で進め、単体（インラインで outline を打ち消さないこと）と E2E（対象の画面の Tab の一巡）で主張する。要件にフォーカス表示を定める受入基準が無い場合、`@requirement` の印は掲げない
  - _Boundary: 本スペックの部品・ページのフォーカス時の表示_

## タスク44: セキュリティ是正の基盤（データモデル・監査の種別・設定・配信の構成・定期処理）（要件32〜45、2026-10-16 起票）

**経緯**: IPA注意喚起（2026-10-09）に基づく監査（`docs/security/ipa-alert-20261009-remediation-plan.md` §5.1）を受けて、要件32〜45 を追加し（2026-10-16）、design.md の章「Requirements 32-45: セキュリティ是正（IPA注意喚起 2026-10-09）」で設計した。タスク44〜57 はその実装である。挙動の変更は RED → GREEN で進め、各タスクの完了の時点で既存の単体・統合・E2E を緑に保つ（互換を崩す切り替えは、backend・frontend・E2E の補助を同じタスクで行う統合タスクにした）。要件の被覆の印は、利用者から観測できる振る舞いは E2E（画面または API の観測）に、利用者から観測できない内部の振る舞い（定期処理、記録の内容、閾値、キュー）は本番の入口へ到達する統合・単体テストに掲げる（`check:req-coverage` の判定）。除外の登録はタスク53.4 の 40.10・40.11 に限る。状態を変える E2E（パスワード・2FA・有効状態・ロック）は専用の利用者を使い、他の spec の E2E が使う利用者の状態を変えない。被覆の印やテストの件数は鮮度の宣言を動かすため、各タスクの完了の前に `check:design-measurement-freshness` を名指しで流し、動いた宣言の測り直しと帰属を記録する。受入基準の被覆の関門（`check:req-coverage`）は着手の時点で赤であり、pre-push と CI がこれを回すため、本ブランチの push は 57.1 の完了の後に行う。準備の段階のタスク（44.1・44.3・44.7・44.10・44.11・47.2〜47.5・52.2）は、挙げた受入基準の被覆の印を掲げない（印は振る舞いを完成させるタスクで掲げる）。是正計画の運用作業 O4 への追記（44.6・44.7・56.1）は、統合の前に Railway の変数の設定が要ることを運用の担当へ渡すためのもので、design.md の参照の改め（57.2）は `check:design-path-refs` の関門が求めるため、文書の作業だがタスクに含める

- [x] 44.1 利用者の状態と案件の索引の列を加え、招待者の記録を始める
  - 利用者に有効・無効、無効化の日時と理由、最終ログイン日時、初回のパスワード変更の要否、TOTP の最後に使った時間ステップ、再登録中の秘密鍵、招待者の列を加える。既存の利用者の最終ログイン日時は移行日時で埋める（90 日の起点を移行日にする）。使用済みの招待から利用者の招待者を埋める。案件の工事担当者と作成者に索引を加える
  - 招待経由の登録で、招待の作成者を利用者の招待者に書く（招待の作成者の削除や招待の取り消しに左右されない利用者の属性として、登録時に写す）
  - 列の追加と招待者の記録だけを行い、既存の列の意味は変えない（トークンの列の作り替えは各サービスの切り替えのタスク 45.2・50.1・50.2 で行う）
  - 移行を空の DB と移行前の形のデータを入れた DB の両方へ適用でき、招待経由の登録の統合テストで招待者が記録され、既存の単体・統合テストが緑のままの状態になる
  - _Requirements: 36.7, 36.10_

- [x] 44.2 監査ログの実行者の写しと改変の禁止を DB に設ける
  - 監査ログの実行者への外部キーを外し、実行者を空にできる形にし、実行者のメールアドレスと表示名の写しの列を加える。既存の行の写しを利用者から埋めてから、更新を常に拒否し、削除をアーカイブの許可の設定がある取引の中に限るトリガーを作る
  - 記録処理が写しを書き、一覧が外部キーの結合でなく写しを表示に使う（本タスクが記録と読み取りの両方の写しを所有する。種別の追加と実行者の無い記録は 44.3）
  - 監査ログを行単位で消すテストの後始末（backend の統合テストと `e2e/fixtures/database.ts` の個別の表の掃除）を洗い出し、TRUNCATE か、アーカイブの許可の設定を置いた取引で消す共通の補助へ置き換える（TRUNCATE は行のトリガーを発火しない）
  - 統合テストで、監査ログの更新と許可の無い削除が失敗し、実行者の利用者を消しても監査ログが写しとともに残ることを確かめ、backend の統合テストの全件と E2E の全件が緑のままの状態になり、テストの中の監査ログの行単位の削除が共通の補助を経由しないものは 0 件になる
  - _Requirements: 40.7, 40.8_

- [x] 44.3 監査の種別を加え、実行者の無い記録を受け付ける
  - 設計が定める監査の種別（ログイン・ロック・2FA・ログアウト・トークンの再利用・招待・無効化と再有効化・自動無効化・2FA の再設定・範囲外のアクセス・データ出力・運用設定の変更・アーカイブと復元）を加え、実行者の無い処理（自動無効化・アーカイブ・存在しないメールアドレスのログイン失敗）を記録できるようにする（写しの書き込みと読み取りは 44.2 が所有する）
  - 監査ログ画面の種別の表示名と絞り込みの一覧に新しい種別を加え、実行者の無い記録を「システム」として表示する
  - 単体テストで各種別と実行者の無い記録が書けること、監査ログ画面の単体テストで新しい種別の表示名と絞り込みを確かめ、監査ログ画面の既存の E2E が緑のままの状態になる（以降のタスク 45.2・47.8・49.2・49.4・50.1・52.1 などが新しい種別を書く）
  - _Depends: 44.2_
  - _Requirements: 40.1_

- [x] 44.4 既定の権限を改める
  - 一般ユーザーのロールからユーザー一覧の閲覧の権限を外し、全案件閲覧の権限と運用設定の管理の権限を新設する（システム管理者は全権限で持つ）。backend の seed、本番の既存データを改める移行、E2E の seed の写し（`e2e/fixtures/seed-helpers.ts` のロールと権限の割り当て）の三つを同じ内容で改める。一般ユーザーでユーザー一覧を前提にしていた既存の E2E・統合テストを洗い出して改める
  - 一般ユーザーで `GET /api/v1/users` が 403 になり、システム管理者が全案件閲覧の権限を持つことを単体・統合テストで確かめ、E2E の環境の一般ユーザーが `user:read` を持たないことを確かめ、E2E の全件が緑のままの状態になる
  - _Requirements: 38.4, 39.5_

- [x] 44.5 送信元 IP の識別を信頼する中継の段数に揃える
  - 中継の段数の設定を定義・検証し（全面的な信頼を拒否）、中継の信頼をその数値にする。送信元 IP を得る処理を一つにし、回数制限・監査ログ・セキュリティログで `X-Forwarded-For` や `X-Real-IP` を直接読む箇所を置き換える
  - 段数 1 の構成で `X-Forwarded-For` の先頭を偽っても送信元の識別と監査ログの IP が変わらないことを統合テストで確かめた状態になる
  - _Requirements: 35.1, 35.2_

- [x] 44.6 実行環境の判定と本番の前提の検査を一箇所に置く
  - 開発用の機能（API ドキュメント、エラー応答のスタックトレース）を、実行環境が開発または試験と明示されたときだけ有効にする判定を設け、既存の判定を置き換える。トークンの発行者・想定利用者・アーカイブの鍵の設定の検証を加える
  - 本番で監査ログのアーカイブの鍵・中継の段数（44.5 で定義）・キャッシュ基盤の接続先が欠けると起動を止める。試験と CI の compose と、CI でネイティブに走る backend の統合テストの環境（ci.yml）に固定の試験用の鍵を渡す（アーカイブの統合テストは鍵を注入して組み立てる）。デプロイのジョブが本番の設定で流す環境変数の検査（ci.yml の staging と production の `check:env`）の env に、本番で必須にした変数（アーカイブの鍵・中継の段数、必須にするならトークンの発行者と想定利用者）を `secrets.STAGING_*`・`secrets.PRODUCTION_*` から渡す。Railway の本番・staging の変数と、その GitHub secrets の登録が統合（develop へのマージ）より前に要ることを、是正計画の運用作業 O4 に追記する
  - 実行環境の指定が無い起動で `/docs` が 404 になり、本番の設定で鍵が無いと起動が失敗することを単体テストで確かめた状態になる
  - _Depends: 44.5_
  - _Requirements: 41.3, 42.9_

- [x] 44.7 画面の配信元から API を同一オリジンへ中継する構成を本番・試験・CI に入れる（統合）
  - 画面を配信する nginx が `/api/` と CSRF トークンの発行を backend へ中継し、送信元の情報を付ける。中継先の設定が無いときはコンテナの起動前の検査で失敗させる
  - 中継の設定は既存の配信を壊さない形にする：`location ^~ /api/` で静的ファイルの正規表現の location より優先させ、受け付ける本文の上限を backend が受け付ける最大の要求本文（画像 10MB × 10 ファイルの一括アップロード、Claude Vision の 50MB の JSON）以上にして上限の判定とエラー文言を backend に残し、中継のタイムアウトを既存の長い処理（OCR・出力）に合わせる
  - 試験と CI の構成（`docker-compose.test.yml`、`docker-compose.ci.yml` のビルド引数、ci.yml の `.env` の書き出し、`.env.test` の `VITE_API_URL`）で、画面の API の接続先を画面と同じオリジンの完全な URL にし（フロントの4箇所の `VITE_API_URL` の既定値 `http://localhost:3000` へ落ちないようにする）、中継先を backend のサービスにし、中継の段数を 1 にする。E2E の補助関数のうち認証の Cookie を伴う API の呼び出しを画面と同じオリジンへ寄せる
  - Railway の frontend の変数（中継先の `BACKEND_INTERNAL_URL`、同一オリジンにした `VITE_API_URL`）の設定が統合（develop へのマージ）より前に要ることを、是正計画の運用作業 O4 に追記する（未設定では staging・本番の frontend が起動前の検査で止まる）
  - 試験環境で画面から見た API の呼び出しが同一オリジンで成功し、10MB に近いアップロード・複数画像の一括アップロード（無ければ足す）・サイズ超過のエラー文言の E2E を含めて E2E の全件が緑のままであることを確かめた状態になる
  - _Depends: 44.5_
  - _Requirements: 33.8_

- [x] 44.8 メールキューの接続と後始末を改める
  - メールキューをキャッシュ基盤と同じ接続情報（認証情報を含む）で接続する。完了したジョブを消し、再試行の上限で失敗したジョブはトークンを含まない形で失敗を記録して消す。本番でキューの接続に失敗したらエラー監視へ送る
  - 統合テストで、送信の完了と最終の失敗のいずれの後も宛先とトークンを含むジョブが Redis に残らないことを確かめた状態になる
  - _Requirements: 45.1, 45.2, 45.3, 45.4_

- [x] 44.9 定期処理の実行基盤と、使用済み・期限切れのトークンの消去を設ける
  - キャッシュ基盤の繰り返しジョブで定期処理を登録・実行する基盤を置き、起動のたびに同じ識別子で登録し直す（定義を重複させない）。試験の実行環境では繰り返しジョブを登録しない（E2E の実行中に、期限切れ・使用済みの表示を確かめるための前提データを消さない）。統合テストはジョブの処理の関数を直接呼ぶ
  - 毎時の処理で、使用済み・取り消し・期限切れの招待はトークンだけを消して行を残し（状態・期限・作成者を保ち、招待一覧の状態の表示と期限切れの再送信（要件1.7・13.2・13.7）を維持する）、使用済み・期限切れのリセットのトークンと期限切れのリフレッシュトークンは行を消す
  - 統合テストで、処理の実行後に該当のトークンが消え、未使用で期限内のものが残り、対象の招待の行が状態とともに残り一覧に出ることを確かめ、単体テストで試験の実行環境では繰り返しジョブが登録されないことを確かめた状態になる
  - 招待のトークンの列はこのタスクで空を許す形にする（50.1 でハッシュの列へ作り替えるときも空を許す）。トークンの空の招待は検証でどのトークンとも一致しない
  - _Depends: 44.1, 44.6_
  - _Requirements: 37.4, 37.8_

- [x] 44.10 共有の役割のセッションを失効させる E2E を専用のログインへ移す
  - 共有の役割の利用者でログアウト・全デバイスのログアウト・パスワードの変更とリセットを行う既存の E2E と、同じ役割で二つ目のブラウザのコンテキストを開いたり複数のタブで同じセッションをリフレッシュしたりする既存の E2E を洗い出して一覧を記録し、テストの中で作る利用者（47.4 以降は専用の利用者）のセッションへ移し、共有の役割の利用者の系列を失効させない。挙動は変えない（再利用の検知（45.2）と Cookie の共有（45.4）の前提の準備であり、受入基準の印はこのタスクで掲げない）
  - 洗い出しの一覧が記録され、該当するテストが共有の役割のセッションを使わず、E2E の全件が緑のままで、その全件の所要時間が記録された状態になる
  - _Requirements: 33.6_

- [x] 44.11 E2E のアクセストークンの取得とログイン API の呼び出しを一つの補助へ集める
  - E2E の spec と補助が localStorage の `accessToken` を読んで Bearer にし API の前提データを作っている箇所（約 74 ファイル・125 か所）を、役割または利用者を受け取ってアクセストークンを返す一つの補助へ寄せる。補助の中身はこの時点では localStorage を読む形のままにし、挙動は変えない（45.4 で補助の中身だけを差し替えるための準備であり、受入基準の印はこのタスクで掲げない）
  - E2E の spec と補助がログイン API を直接呼んで応答本文のトークンを使っている箇所（約 50 ファイル・128 か所。ログインそのものを検証するテストを除く）も、同じ補助（ログインの補助）へ寄せる。2FA の検証（46.2・47.4）と本文のリフレッシュトークンの撤去（45.5）の影響を、この補助の中だけで受け止められるようにする。挙動は変えない
  - 補助の外で localStorage のトークンを読む箇所と、ログインそのものを検証するテストを除くログイン API の直接の呼び出しが、いずれも検索で 0 件で、E2E の全件が緑のままの状態になる
  - _Requirements: 33.8_

- [x] 44.12 メールキューの失敗のジョブを定期処理で掃除する
  - 定期処理の基盤（44.9）に、メールキューの失敗の集合から一定の猶予を過ぎたジョブを消す処理を足す。`handleFailedJob` の判定・記録が例外になって消されずに残った、宛先とトークンを含むジョブの安全網とする（要件45.3 の「一定期間内に削除」を例外の経路でも満たす）。猶予は通常の失敗の後始末と競合しない長さにし、試験の実行環境では繰り返しジョブを登録しない既存の規則に従う
  - 統合テストで、猶予を過ぎた失敗のジョブが処理の実行後に Redis に残らず、猶予内の失敗のジョブと待機中のジョブが残ることを確かめた状態になる
  - _Depends: 44.8, 44.9_
  - _Requirements: 45.3_

## タスク45: トークンの種別とリフレッシュトークンの取り扱い（要件33）

**経緯**: 監査で、アクセストークンとリフレッシュトークンが区別できず、リフレッシュトークンがブラウザの永続ストレージと応答本文で扱われていることが判明した。design.md の TokenService・SessionService・CsrfProtection・ApiClient・TokenRefreshManager・AuthContext の節に従う。backend の Cookie 化は、互換の期間（45.3）→ フロントと E2E の補助の切り替え（45.4）→ 互換の撤去（45.5）の順で、各コミットで全件を緑に保つ。既存の実装はリフレッシュの Cookie をすでに発行しており、旧版の画面は本文と Cookie の両方を送る。そこで 45.3 は、本文にリフレッシュトークンがある要求を旧来の経路（CSRF を課さない）で扱い、本文に無い要求だけを Cookie と CSRF・Origin の照合で扱う（45.3・45.4 のどの時点を単独で本番へ出しても、旧版の画面のリフレッシュが 403 にならない）

- [x] 45.1 トークンに種別・発行者・想定利用者を持たせて検証する
  - 発行するトークンに種別・発行者・想定利用者を載せ、検証で期待する種別と一致しないもの、発行者・想定利用者が異なるものを拒否する。認証ミドルウェアはアクセストークンだけを受け付ける
  - リフレッシュトークンを Bearer で送った保護 API が 401 になり、アクセストークンでのリフレッシュが拒否されることを単体テストで確かめた状態になる
  - _Requirements: 33.1, 33.2, 33.3_

- [x] 45.2 リフレッシュトークンをハッシュで保存し、系列で再利用を検知する
  - リフレッシュトークンの表を、ハッシュ・系列・置き換え日時を持つ形に作り直す（既存の行は消去し、全利用者が再ログインする）。ローテーションは置き換えの記録と後継の作成を一つの取引で行う。置き換え済みのトークンの再提示で系列の全てを失効させ、監査に記録する。ログアウトはそのセッションの系列を、全デバイスのログアウトとパスワードの変更・リセットは利用者の全てを失効させる
  - 再利用の検知は Web Locks（45.4）より前に有効になるが、同じセッションを複数のタブ・コンテキストでリフレッシュする既存の E2E は 44.10 で専用のログインへ移してある
  - E2E と統合テストの fixture がリフレッシュトークンの原文の列へ直接書く箇所（`e2e/fixtures/auth.fixtures.ts` など）を、原文を返してハッシュを保存する補助へ置き換える
  - 保存された値が原文と異なること、置き換え済みの再提示で後継も使えなくなり監査が残ることを単体・統合テストで確かめ、既存の E2E が緑のままの状態になる
  - _Depends: 44.3, 44.10_
  - _Requirements: 33.4, 33.5, 33.6, 33.7_

- [x] 45.3 リフレッシュとログアウトで Cookie を受け付ける互換の期間を設ける
  - リフレッシュとログアウトは、本文にリフレッシュトークンがあれば旧来の経路（CSRF を課さない）で扱い、本文に無ければ Cookie を読み、CSRF の二重送信と Origin の照合を課す（45.5 で本文の経路を外す）。Cookie の Path を認証の経路に限る。CORS の許可ヘッダーに CSRF のヘッダーを加える。CSRF の試験環境の素通りは本文の経路に限って 45.5 まで残す
  - 統合テストで、本文が無く Cookie と CSRF のヘッダーがあるリフレッシュが成功し、本文が無く Cookie だけで CSRF のヘッダーが無いリフレッシュが 403 になり、本文があり CSRF のヘッダーが無いリフレッシュが Cookie の同送の有無に関わらず成功することを確かめ、E2E の全件が緑のままの状態になる
  - _Depends: 44.7, 45.2_
  - _Requirements: 33.12_

- [x] 45.4 フロントのトークンの保持と E2E の認証の補助を同時に切り替える（統合）
  - API クライアントがアクセストークンをメモリだけに持ち、リフレッシュを本文なしで Cookie と CSRF のヘッダーで送る。タブ間のリフレッシュを Web Locks で直列化し、結果を BroadcastChannel で配る。認証の初期化を CSRF トークンの取得 → Cookie によるリフレッシュの順にし、応答の利用者で復元する。工程表の出力・担当者選択・セッション切れのモーダルの localStorage の読み書きを API クライアント経由へ置き換える
  - E2E は、全体の準備で役割ごとにログインしてリフレッシュの Cookie を保持し、各テストへ渡し、終了時にローテーション後の Cookie を回収して次のテストへ渡す補助へ移す。ログインそのものを検証するテストだけが新たにログインする。44.11 のトークンの取得の補助の中身を、画面のセッションと別の Cookie の入れ物（Playwright の独立した要求のコンテキスト）でログイン API を呼び、応答のアクセストークンを返す方式へ差し替える（画面の Cookie によるリフレッシュを共有せず、Web Locks で直列化されない二重のリフレッシュによる再利用の検知を起こさない）。localStorage の `accessToken` で画面の状態を観測していたテストは、画面の表示と認証済みの API の成否の観測へ置き換える
  - 共有の Cookie の系列を失効させうる既存の E2E は 44.10 で専用のログインへ移してある。以後に足す E2E も同じ規約に従う。持ち越した Cookie が拒否されたとき（前のテストの異常終了など）は、補助が新たにログインし直す
  - 単体テストで永続ストレージにトークンが書かれず、二つのタブの同時のリフレッシュが一回の要求にまとまり、再読み込みの初期化で利用者が復元されることを確かめ、E2E の全件が緑で、全件の所要時間が、45.4 の着手の直前に測り直した全件の所要時間から 10% を超えて伸びていず、開発環境（Vite の開発サーバーから backend を別オリジンで呼ぶ構成）でログイン・再読み込み・リフレッシュ・ログアウトが Cookie と CSRF・Origin の照合（許可するオリジンと `credentials` を含む）の下で動くことを確かめた状態になる
  - _Depends: 44.11, 45.3_
  - _Boundary: ApiClient, TokenRefreshManager, AuthContext, ExportDialog, UserSelect, SessionExpiredModal, E2E の認証の補助_
  - _Requirements: 33.8, 33.10, 33.11_

- [x] 45.5 本文によるリフレッシュトークンの受け渡しを撤去する
  - リフレッシュとログアウトの本文の経路を外し、全ての要求に CSRF と Origin の照合を課す。ログイン・登録・2FA 検証・リフレッシュの応答本文からリフレッシュトークンを外す。CSRF の試験環境の素通りを外す
  - 統合テストで、応答本文に `refreshToken` が無く、CSRF のヘッダーの無いリフレッシュが 403 になることを確かめ、応答本文の `refreshToken` を読んでいた統合テストと E2E（`e2e/specs/admin/user-role.spec.ts`・`e2e/specs/performance/page-load.spec.ts` の本文によるリフレッシュ、`e2e/specs/auth/session-expired-modal.spec.ts` のモックの応答本文の `refreshToken`）を例として、リフレッシュとログアウトを呼ぶ E2E（約 10 ファイル）を検索で洗い出して一覧を記録し、新しい契約へ改めて、backend の統合テストの全件と E2E の全件が緑の状態になる
  - _Depends: 45.4_
  - _Requirements: 33.4, 33.9, 33.12_

- [x] 45.6 トークンの取り扱いを E2E で確かめる
  - 画面と API の観測で、ログイン後に再読み込みしてもログイン画面へ戻らないこと、ブラウザの永続ストレージにトークンが無く Cookie が HttpOnly であること、ログアウトの後と置き換え済みの Cookie によるリフレッシュが 401 になること、リフレッシュトークンを Bearer にした API が 401 になること、CSRF のヘッダーの無いリフレッシュが 403 になること、全デバイスのログアウトとパスワードの変更の後にそれまでの全てのセッションのリフレッシュが 401 になることを主張する
  - ログアウトと再利用の検知で系列を失効させる検証は、テストの中でログインした専用のセッションで行い、共有の Cookie を失効させない
  - 対象の受入基準の `@requirement` の印を掲げた E2E が緑の状態になる
  - _Depends: 45.5_
  - _Requirements: 33.1, 33.4, 33.5, 33.6, 33.8, 33.9, 33.10, 33.11, 33.12_

## タスク46: 二要素認証を伴うログインの完全性（要件32）

**経緯**: 監査で、2FA の検証がメールアドレスと TOTP だけで受理されることが判明した。design.md の TwoFactorChallengeService・TwoFactorService・AuthService の節に従う

- [x] 46.1 パスワードの成功に結び付いた 2FA 待ちの資格を設け、フロントの検証を切り替える（統合）
  - 2FA 登録済みの利用者のパスワードの検証の成功で、5 分・一回限りの不透明な資格を発行し、ログインの応答から利用者 ID を外す。TOTP とバックアップコードの検証は資格を要求し、メールアドレスや JWT を資格として受理しない。成功で資格を消費し、同時の二重成功ではトークンを発行しない。資格の保存先が使えないときは 503 を返す
  - ログイン画面の 2FA の検証フォームとセッション切れのモーダルの 2FA の再認証が、ログインの応答の資格を送る（同じタスクで切り替え、2FA の E2E を緑に保つ）。E2E の全体の準備と補助のうち 2FA の役割の利用者でログインする箇所も、資格を送る形へ切り替える
  - 資格の無い・期限切れ・消費済みの検証が 401 になり、ログインの応答に `userId` が無いことを単体・統合テストで確かめ、資格なしで 2FA の検証を呼んでいた既存の統合テスト（`password-two-factor-db-connection-timeout-503.integration.test.ts`、`auth.routes.test.ts` の 2FA の検証など）を資格を取る形へ改めて、backend の統合テストの全件と 2FA の既存の E2E が緑の状態になる
  - _Requirements: 32.1, 32.2, 32.3, 32.4, 32.5, 32.6, 42.7_

- [x] 46.2 TOTP の再利用を拒否し、固定値の受理を取り除く
  - 一致した時間ステップを記録し、記録以下のステップのコードを拒否する。開発用の固定値のコード・バックアップコードの受理を全環境で取り除き、バックアップコードの照合を正規化した値で行う
  - 2FA 登録済みの試験用の利用者を既知の TOTP の秘密鍵で seed し、E2E の補助関数がコードを計算する（ルートの devDependencies に backend と同じメジャーの `otplib` を足す。lockfile が変わるため、alpine の `npx -y npm@11.6.2 ci --dry-run` で lockfile が受理されることも確かめる）。秘密鍵は暗号化して保存するため、Playwright を実行する環境（ci.yml の E2E の手順、ローカルと pre-push の実行）へ backend-test と同じ `TWO_FACTOR_ENCRYPTION_KEY` を渡す。E2E の補助は鍵が無いときに `.env.test` の値を既定値として使い（pre-push は `CI=true npx playwright test` を直接実行し `.env` を読まないため）、ci.yml の E2E の実行の env には既存の試験用のシークレット `TEST_TWO_FACTOR_ENCRYPTION_KEY` を足す。同じ利用者の連続のログインは、補助がコードを計算する前に最後に使った時間ステップを戻す（次の時間ステップを待たない）
  - 同じコードの二度目の検証が拒否されることを単体テストで確かめ、固定値を使っていた単体・統合テストを改めて backend の統合テストの全件が緑で、2FA の E2E が計算したコードで、鍵を与えない pre-push と同じ起動（`CI=true npx playwright test`）でも緑の状態になる
  - _Requirements: 32.7_

- [x] 46.3 2FA を伴うログインを E2E で確かめる
  - パスワード → コード → ダッシュボードの流れ、メールアドレスとコードだけの直接の検証の要求が 401 になること、アクセストークンを資格として送った検証が 401 になること、同じコードの二度目が拒否されること、バックアップコードでも資格が要ること、ログインの応答の本文に利用者の ID が無いことを主張する
  - バックアップコードを消費する検証は、テストの中で 2FA を登録した利用者を使い、共有の役割の利用者のバックアップコードを消費しない
  - 対象の受入基準の `@requirement` の印を掲げた E2E が緑の状態になる
  - _Requirements: 32.1, 32.2, 32.4, 32.5, 32.6, 32.7, 42.7_

## タスク47: 二要素認証の全ユーザー必須化と初回のパスワード変更（要件34・37.6・37.7）

**経緯**: 2FA を全ユーザーで必須にし（利用者の判断 2026-10-15）、初期管理者は初回のパスワード変更を先に行う（2026-10-16 の設計レビューで要件34.1〜34.3 を改訂）。design.md の「利用者の状態の照合」の節に従う。自己の無効化を先に外し（47.1）、テストの利用者を 2FA 登録済みへ移し（47.2・47.4）、状態を返す部品を拒否なしで入れてから（47.5）、API の拒否と画面の遷移の制限を一つの統合タスク（47.6）で入れる

- [x] 47.1 2FA の自己の無効化を拒否し、無効化の操作を画面から外す
  - 自己の無効化の要求を 403 で拒否し、プロフィール画面の無効化の操作を再登録への導線に替える。撤廃した要件27B.4〜27B.6 の被覆の印をテストと実装から外し、自己の無効化を実行していた既存の E2E（2FA の spec）を拒否の観測へ改める
  - 無効化の要求が 403 になり、プロフィール画面に無効化の操作が無いことを単体テストで確かめ、撤廃済みの番号を名乗る印が 0 件で、自己の無効化を使っていた backend の統合テスト（DB 接続のタイムアウトの 503 の検証など）を改めて backend の統合テストの全件と 2FA の E2E が緑の状態になる
  - _Requirements: 34.6_

- [x] 47.2 backend の統合テストのログインを、2FA の検証を含む共通のログインの補助へ移す
  - ログイン・資格の取得・TOTP の計算・2FA の検証を一つにした統合テスト用のログインの補助を置く。補助は、ログインの応答が 2FA の検証を求めるとき（2FA 登録済みの利用者）は資格と計算したコードで検証して資格を得て、求めないとき（未登録の利用者）はそのまま応答のアクセストークンを返す。ログイン API を直接呼んでアクセストークンを得ている統合テスト（46 ファイル）をこれへ置き換える。同じ利用者の 30 秒以内の再ログインがコードの再利用で拒否されないよう、補助は検証の前に最後に使った時間ステップを戻す。挙動は変えない（34.2 の強制（47.6）の前提の準備であり、受入基準の印はこのタスクで掲げない）
  - backend の統合テストの全件が緑で、ログインそのものを検証するテストを除くログイン API の直接の呼び出しが 0 件（検索で確認）で、補助が 2FA 登録済みと未登録の両方の利用者でアクセストークンを返すことを確かめた状態になる
  - _Requirements: 34.2_

- [x] 47.3 backend の統合テストの利用者の生成を、2FA 登録済みを既定とする共通の部品へ移す
  - 統合テストが利用者を直接作る全ての箇所（Prisma の利用者の作成・一括作成・upsert、約 61 ファイル）を、2FA 登録済み・有効・初回の変更を要しない状態を既定とし、状態を引数で変えられる共通の生成の部品へ置き換える。ログインは 47.2 の補助を経由するため、既定を 2FA 登録済みにしても既存の統合テストは緑のまま保てる。挙動は変えない（受入基準の印はこのタスクで掲げない）
  - backend の統合テストの全件が緑で、統合テストの中で共通の部品を経由しない利用者の直接の生成が 0 件（検索で確認）の状態になる
  - _Depends: 47.2_
  - _Requirements: 34.2_

- [x] 47.4 E2E の利用者を 2FA 登録済みにし、状態を変える検証用の専用の利用者と初期化の補助を置く
  - E2E の全ての役割の利用者を既知の秘密鍵で 2FA 登録済みにし、ログインの補助（44.11 のトークンの取得の補助を含む）を TOTP の計算に揃える（`otplib` は 46.2 で足してある）。共有の役割の利用者も、ログインの補助がコードを計算する前に最後に使った時間ステップを戻し、同じ 30 秒の中の続けてのログインが再使用として拒否されないようにする。E2E の spec と補助がテストの中で直接作る利用者（招待経由の登録を除く）を 2FA 登録済みを既定とする共通の補助へ置き換える。補助を通さず画面のフォームでログインしている spec（約 15 ファイル）を検索で洗い出して一覧を記録し、2FA のコードの入力を補助で行う形へ改める
  - 2FA 未登録の検証用、初回のパスワード変更の検証用、状態を変える検証用（無効化・ロック・2FA の再設定・削除・パスワードの変更とリセット）の専用の利用者を別に置き、各テストの開始時に状態（パスワード・初回の変更の要否・2FA と最後に使った時間ステップ・有効状態・ロック）を初期化する補助を設ける（同じテストの中の再ログインで時間ステップを待たずに済む）（34.2 の強制の前提の準備であり、受入基準の印はこのタスクで掲げない）
  - E2E の全件が全員 2FA 登録済みの利用者で緑で、E2E の中で共通の補助を経由しない利用者の直接の生成が 0 件で、初期化の補助で専用の利用者が既定の状態に戻ることを確かめた状態になる
  - _Depends: 46.2_
  - _Requirements: 34.2_

- [x] 47.5 利用者の状態を取得する部品を設け、各応答に状態を載せる（拒否はしない）
  - 利用者の状態（有効・2FA 登録・初回のパスワード変更）をキャッシュ経由で取得する部品と、状態を変える処理の後のキャッシュの無効化を設ける。試験の補助（47.3 の生成の部品、47.2 のログインの補助、47.4 の初期化の補助）が DB を直接書いた後にキャッシュを消す手段を置き、補助から呼ぶ。backend の統合テストの補助は無効化の部品を直接呼ぶ
  - E2E を実行するプロセスから backend と同じ Redis の論理 DB へ届くようにする：ルートの devDependencies に `ioredis` を足し（lockfile が変わるため、alpine の `npx -y npm@11.6.2 ci --dry-run` で lockfile が受理されることも確かめる）、`test:e2e` 系のスクリプトに `REDIS_URL`（試験環境の `redis://localhost:6380/1`）を、ci.yml の E2E の実行の env に CI の backend と同じ論理 DB（`redis://localhost:6379`）を渡す。E2E の補助は backend の無効化と同じ鍵（`auth:user-state:<userId>` と世代の鍵）に対して、同じ「消して世代を進める」処理を行う。鍵の名前は backend の定数を正とし、E2E の補助との一致を下の E2E で確かめる。E2E の Redis の補助は、`REDIS_URL` が無いときに試験環境の既定値 `redis://localhost:6380/1` を使う（`e2e/fixtures/database.ts` の DB の既定値と同じ扱い。pre-push は `CI=true npx playwright test` を直接実行し `.env` を読まないため）。接続できないときは補助が例外を投げてテストを失敗させる（飛ばさない）
  - ログイン・リフレッシュ・2FA の検証と有効化・パスワード変更の応答に利用者の状態を載せる。要求の拒否はまだ行わない
  - 単体・統合テストで、状態の取得とキャッシュの無効化、各応答の状態の項目を確かめ、初期化の補助の直後に状態の取得が新しい値を返すことを確かめ、E2E で専用の利用者の状態を一度読ませてキャッシュに載せた後に初期化の補助で戻し、直後の `/api/v1/auth/me` の応答の状態が戻した値であることを確かめ、その E2E が `REDIS_URL` を与えない pre-push と同じ起動（`CI=true npx playwright test`）でも緑で、既存の全件が緑のままの状態になる
  - _Depends: 44.1, 47.3, 47.4_
  - _Boundary: AuthenticateMiddleware, AuthService, 試験の補助, E2E の実行の構成_
  - _Requirements: 34.2_

- [x] 47.6 利用者の状態を API と画面の両方で照合して制限する（統合）
  - 認証ミドルウェアが 47.5 の部品で利用者の状態を取得し、状態ごとに許可する経路の表に従って、有効でない利用者は 401、2FA 未登録は 403、初回変更中は 403 で拒否する（本タスクは有効でない利用者を拒否するだけで、無効化の操作は 49.2 が持つ）
  - 初回の変更の一連を受け持つ：パスワード変更の完了で初回の変更の要否を解き、状態のキャッシュを無効化し、画面はログイン画面へ戻す
  - 初回の変更のための単独のパスワード変更の画面とルート `/setup/password`（`/profile` のパスワード変更の区画だけを表示し、パスワード変更とログアウト以外の API を呼ばない）を設ける。画面は、初回変更を要する利用者に `/setup/password` だけ、2FA 未登録の利用者に 2FA 設定の画面だけを開けるようにし、他の経路を同画面へ置き換える。制限中はナビゲーションを出さずログアウトだけを置く。設定の完了後は保存した遷移先へ戻す。招待経由の登録の直後も設定画面へ。API クライアントは状態による 403 を受けたら利用者の状態を更新して同画面へ遷移する
  - 招待経由の登録など、テストの中で 2FA 未登録の利用者を作る既存の E2E を、登録直後に設定画面へ進む流れへ改める
  - 単体・統合テストで、2FA 未登録の利用者で 2FA の設定とログアウト以外の API（`/api/v1/auth/me` を含む）が 403 になり、初回変更中の利用者がパスワード変更だけを行え、変更の完了で要否が解けること、各状態で他の画面の URL が設定・変更の画面へ置き換わり、設定の完了で元の遷移先へ戻ることを確かめ、backend の統合テストと E2E の全件が緑の状態になる
  - _Depends: 47.5_
  - _Boundary: AuthenticateMiddleware, PasswordService, AuthContext, ProtectedRoute, TwoFactorSetupPage, 初回のパスワード変更の画面, ApiClient, E2E の補助_
  - _Requirements: 34.1, 34.2, 34.3, 34.4, 34.5, 34.8, 36.1, 37.7_

- [x] 47.7 初期管理者のパスワードを検証し、初回の変更を要する状態で作る
  - 本番の初期管理者の seed が、管理者の不在を確かめて作成するときだけパスワードポリシーを検証してポリシーを満たさない値で止まり（既存の管理者がいる再デプロイには影響しない）、作成した初期管理者を初回の変更を要する状態にする（変更の完了で要否を解く処理は 47.6）。E2E と試験の利用者の作成は初回の変更を要しない状態で作る（初回変更の検証は 47.4 の専用の利用者で行う）
  - 弱いパスワードで seed が失敗し、作成直後の初期管理者が初回変更を要する状態であることを単体テストで確かめ、E2E の全件が緑の状態になる
  - _Depends: 47.6_
  - _Boundary: InitialAdminSeeder_
  - _Requirements: 37.6, 37.7_

- [x] 47.8 管理者による 2FA の再設定と、利用者による再登録を設ける
  - 管理者向けの利用者の操作の新しいルーター（棚卸しと 2FA の再設定の経路を置く。`/api/v1/users` にマウント済みの既存の `user-roles.routes.ts` の `/:id` 系の経路（`DELETE /:id`、`/:id/roles`）が棚卸しの経路を ID として拾わない位置にマウントする）を本タスクで作る（49.2 と 49.5 はここへ経路を足す）。管理者が他の利用者の 2FA を再設定すると、秘密鍵とバックアップコードを消し、全リフレッシュトークンを失効させ、監査に実行者と対象を記録し、コミットの後に対象者の状態のキャッシュを無効化する（47.5 の部品）。自分自身の再設定は拒否する
  - 利用者は現在のコードの確認の後に新しい秘密鍵を受け取り、新しいコードの確認で置き換え、バックアップコードを作り直す。確認までは既存の秘密鍵が有効である。再登録を監査に記録する
  - 単体・統合テストで、再設定の後の対象者が 2FA 未登録の状態になり監査が残り、自己の再設定が拒否され、再登録の確認の前後で有効な秘密鍵が切り替わり、再設定の直後の対象者の API が状態のキャッシュの TTL を待たずに 2FA 未登録として 403 になることを確かめた状態になる
  - _Depends: 47.6_
  - _Requirements: 34.7, 34.9, 34.10, 34.11_

- [x] 47.9 2FA 設定画面に再登録の手順を足す
  - 2FA 登録済みの利用者に「認証アプリを変更する」の手順（現在のコード → 新しい QR → 新しいコード → 新しいバックアップコード）を表示する
  - 単体テストで手順の各段の表示と送信を確かめた状態になる
  - _Depends: 47.8_
  - _Requirements: 34.11_

- [x] 47.10 2FA の必須化と初回のパスワード変更を E2E で確かめる
  - 2FA 未登録の利用者のログインで設定画面へ遷移し、他の画面の URL を開いても戻り、他の API が 403 になり、設定の後に元の遷移先へ進むこと、招待経由の登録の直後に設定画面へ進むこと、無効化の要求が 403 になること、初期管理者の初回ログインでパスワード変更の画面だけが開き、変更・再ログインの後に設定画面へ進むこと、再登録の流れを主張する
  - 2FA の登録・再登録・パスワードの変更で状態を変える検証は 47.4 の専用の利用者を使い、各テストの開始時に初期化の補助で状態を戻す
  - 対象の受入基準の `@requirement` の印を掲げた E2E が緑の状態になる
  - _Depends: 47.7, 47.9_
  - _Requirements: 34.1, 34.2, 34.3, 34.4, 34.5, 34.6, 34.11, 37.7_

- [x] 47.11 管理者による 2FA の再設定より前に発行されたアクセストークンを拒否する
  - _起票: 2026-10-22、要件34.7 の改訂（利用者の判断。47.8 の独立レビューの指摘「端末を奪った側が残ったアクセストークンで先に 2FA を登録できる」）_
  - 利用者に `access_token_generation`（既定 0）を加える移行を作り、アクセストークンに発行時の世代 `gen` を載せる（登録・ログイン・2FA の検証・リフレッシュの全ての発行の経路）。管理者の 2FA の再設定は同じトランザクションで世代を 1 つ進める。状態の取得の部品（47.5）は世代を返し、`authenticate` は表の照合より前に、`gen`（無いトークンは 0）が利用者の世代より小さいトークンを署名の不正なトークンと同じ 401 で拒否する
  - 単体・統合テストで、再設定より前のアクセストークンによる `/2fa/setup`・`/2fa/enable` を含む要求が状態のキャッシュの TTL を待たずに 401 になり、再設定の直後（同じ秒を含む）にログインし直したトークンは 2FA 未登録として扱われ、`gen` を持たない既存のトークンは世代 0 の利用者で通ることを確かめた状態になる
  - _Depends: 47.8_
  - _Requirements: 34.7_

## タスク48: 認証系の試行制限（要件35・7.3）

**経緯**: 監査で、2FA 検証・リセット・登録に専用の制限が無く、本番で制限を無効にできることが判明した。design.md の RateLimitPolicy の節に従う。E2E の試験環境は制限を外すため、制限の振る舞いは実 Redis の統合テストで確かめる

- [x] 48.1 認証系の専用の制限を設け、無効化の設定を本番で無視する
  - 2FA の検証、リセットの実行と検証、登録と招待の検証に送信元ごとの制限を設ける。制限の無効化は試験の明示と、開発での明示の設定に限り、本番では読まない。キャッシュ基盤の障害時はメモリの記録へ退避する（制限を外さない）。制限の組み立ては実行環境の判定を引数で受け取れるようにし、試験の実行環境の統合テストから本番の判定で組み立てられるようにする
  - 単体テストで、各制限の上限の超過で 429 になり、本番の設定で無効化の変数が効かず、キャッシュ基盤の障害で制限が続くことを確かめた状態になる
  - _Depends: 44.5, 44.6_
  - _Requirements: 35.3, 35.5, 35.6_

- [x] 48.2 パスワードリセットの要求の制限・有効期限・応答を改める
  - リセットの要求を送信元とメールアドレスの両方で制限する。メールアドレスの超過は通常の受理と同じ応答を返して送信しない。登録の有無と制限の有無に関わらず同じ応答を返す。有効期限を 1 時間の一つの定義に揃え、新しい要求で同じ利用者の未使用のトークンを失効させる
  - 単体テストで、未登録・制限超過・正常のいずれも同じ応答になり、1 時間を超えたトークンが無効になることを確かめた状態になる
  - _Requirements: 7.3, 35.4, 35.7_

- [x] 48.3 試行制限を実 Redis の統合テストで確かめる
  - 48.1 の注入で本番の実行環境の判定を与えて組み立てたアプリに対し、各制限の 429、メールアドレスごとの制限でメールが送られないこと、偽の `X-Forwarded-For` で識別が変わらないことを確かめる
  - 対象の受入基準の `@requirement` の印を掲げた統合テストが緑の状態になる
  - _Depends: 48.1, 48.2_
  - _Requirements: 35.1, 35.3, 35.4, 35.5, 35.6_

## タスク49: アカウントの無効化と棚卸し（要件36・38.5）

**経緯**: 監査で、アカウントを止める手段が削除しかなく、最終ログイン日時も記録されていないことが判明した。90 日で自動的に無効化する（利用者の判断 2026-10-15）。design.md の AccountStatusService・UserInventoryService・AdminNotificationService の節に従う

- [x] 49.1 全システム管理者への通知の手段を一般化する
  - 有効なシステム管理者の全員へメールとエラー監視で通知する手段を置き、既存の管理者ロール変更の通知をこれへ置き換える。通知の失敗は呼び出し元を失敗にしない
  - 単体テストで、無効化されたシステム管理者へ送られず、送信の失敗が呼び出し元へ伝わらないことを確かめ、既存の管理者ロール変更の通知のテストが緑のままの状態になる
  - _Requirements: 36.4, 36.9_

- [x] 49.2 無効化と再有効化を設ける
  - 管理者による無効化は、状態の記録・全リフレッシュトークンの失効・監査（実行者・対象・理由）を一つの取引で行い、後で状態のキャッシュを無効化し全システム管理者へ通知する。自分自身と最後の有効なシステム管理者の無効化を拒否する。再有効化は監査（実行者・対象・理由）を同じ取引で記録し、コミットの後に状態のキャッシュを無効化し全システム管理者へ通知して、再びログインできるようにする
  - 47.8 のルーターに `POST /api/v1/users/:id/deactivate` と `POST /api/v1/users/:id/reactivate`（権限 `user:manage`、本文 `{ reason }`、成功は 204）を足し、理由の欠落を 400、権限の不足を 403、対象の不在を 404、自分自身と最後の有効なシステム管理者の無効化を 409 にする
  - 統合テストで、経路を通して無効化の直後に対象者のリフレッシュと API が拒否され、再有効化で戻り、無効化と再有効化の両方で監査が残り通知が送られ、自分自身と最後の管理者の無効化が 409 で拒否され、一般ユーザーの要求が 403、理由の欠落が 400 になることを確かめた状態になる
  - _Depends: 47.8, 49.1_
  - _Boundary: AccountStatusService, 管理者向けの利用者の操作のルーター_
  - _Requirements: 36.1, 36.3, 36.4, 36.5_

- [x] 49.3 ログインで無効化を確かめ、最終ログイン日時を記録する
  - 無効化された利用者のログインをパスワードの正否に関わらず通常の認証エラーと同じ本文で拒否する。ログインの成功で最終ログイン日時を記録する
  - 単体テストで、無効化された利用者の正しいパスワードのログインが誤りと同じ応答になり、成功で最終ログイン日時が更新されることを確かめた状態になる
  - _Requirements: 36.2, 36.7_

- [x] 49.4 90 日の自動無効化と復旧の手段を設ける
  - 利用者に `reactivated_at` を加える移行を作り、再有効化（49.2 の `reactivate` と下記のスクリプト）で現在の日時を書く（`last_login_at` は書き換えない。要件36.8 の 2026-10-22 の改訂）
  - 日次の定期処理で、最終ログイン・作成日時・最後の再有効化のうち最も新しい日時から 90 日を過ぎた有効な利用者を無効化し、自動無効化として監査に記録し、コミットの後に対象者ごとに状態のキャッシュを無効化し、対象の一覧を一通の通知で全システム管理者へ送る。最後のシステム管理者を無効化した場合に備え、サーバー上で再有効化するスクリプトを置く（スクリプトも再有効化の後に状態のキャッシュを無効化する）
  - 統合テストで、89 日の利用者が残り 91 日の利用者が無効化され、最終ログインが 91 日前でも 1 日前に再有効化された利用者が残り、二度目の実行で重複しないこと、自動無効化の直後に対象者の API が TTL を待たずに 401 になること、スクリプトで再有効化され監査に残ることを確かめた状態になる
  - _Depends: 44.9, 49.2_
  - _Requirements: 36.8, 36.9_

- [x] 49.5 棚卸しの API を設ける
  - 全利用者の表示名・メールアドレス・ロール・状態・2FA 登録・最終ログイン・作成日時・招待者を返し、状態と経過日数で絞り込む。一般ユーザーは 403
  - 統合テストで、絞り込みの結果と一般ユーザーの 403 を確かめた状態になる
  - _Requirements: 36.10, 36.11, 36.12_

- [x] 49.6 棚卸し画面を設ける
  - 管理メニューから開く棚卸し画面に、棚卸しの列と絞り込み、無効化・再有効化（理由の入力）・2FA の再設定の操作を置く。自分自身の行の操作は無効にする
  - 単体テストで列・絞り込み・各操作の要求を確かめた状態になる
  - _Depends: 47.8, 49.2, 49.5_
  - _Requirements: 34.7, 36.10, 36.11_

- [x] 49.7 担当者候補を有効な利用者に限り、無効化された担当者の表示名を表示する
  - 担当者候補の API は有効な利用者の ID と表示名だけを返す。担当者選択の部品は、現在の値が候補に無いときも表示名に「（無効）」を添えて表示する
  - 単体テストで、候補に無効な利用者が含まれず、現在の担当者が無効でも名前が表示されることを確かめた状態になる
  - _Requirements: 36.6, 38.5_

- [x] 49.8 無効化・棚卸し・管理者による 2FA の再設定を E2E で確かめる
  - 棚卸し画面で無効化すると対象者の操作とログインが拒否され、再有効化で戻ること、案件の詳細で無効化された担当者の名前が出ること、担当者候補の API が ID と表示名だけを返すこと、棚卸し画面に最終ログイン日時が出ること、一般ユーザーが棚卸し画面を開けないこと、管理者の 2FA の再設定の後に対象者の再設定より前のアクセストークンによる 2FA の設定の要求が拒否され、再ログインで設定画面へ進み監査ログ画面に記録が出ることを主張する
  - 無効化・再有効化・2FA の再設定の対象と、無効化された担当者を持つ案件の担当者には 47.4 の専用の利用者を使い、各テストの開始時に初期化の補助で状態を戻す
  - 対象の受入基準の `@requirement` の印を掲げた E2E が緑の状態になる
  - _Depends: 47.11, 49.4, 49.6, 49.7_
  - _Requirements: 34.7, 34.8, 34.9, 34.10, 36.1, 36.2, 36.3, 36.5, 36.6, 36.7, 36.10, 36.11, 36.12, 38.5_

## タスク50: 招待・パスワードリセットのトークンの保護（要件37）

**経緯**: 監査で、招待とリセットのトークンが原文で保存・一覧に表示・アクセスログに記録されることが判明した。design.md の InvitationService・PasswordService の節と RegisterPage・PasswordResetPage・InvitationManager の要約に従う

- [x] 50.1 招待のトークンをハッシュで扱い、一覧と取り消しを改める（統合）
  - 招待のトークンの列を空を許すハッシュの列へ作り直し（原文から SHA-256 を移し、44.9 で空にした行は空のまま残す）、作成はハッシュだけを保存し、作成直後の応答だけに招待 URL を載せる。一覧からトークンと URL を外し、取り消しを招待の権限を持つ管理者なら作成者でなくても受け付ける。再送信の経路（`POST /api/v1/invitations/:id/resend`、権限 `user:invite`）を新設し、同じ行のハッシュと期限を新しいトークンのもので置き換えて再送信を監査する（トークンの空の期限切れの招待も再送信できる）。作成と再送信の応答はサーバーが組み立てた招待 URL を返す。招待の作成・取り消し・再送信と招待経由の登録を監査に記録する（登録時の招待者の記録は 44.1 で始めている）。既存の検証の経路（クエリ）はハッシュで引く形にして残す（本文への切り替えは 50.3）。44.9 の招待の掃除の対象を、原文の列からハッシュの列へ移す
  - E2E と統合テストが招待のトークンの原文の列を直接作成・参照する箇所（登録・招待・セキュリティとアクセシビリティの spec など）を、原文を返してハッシュを保存する補助へ置き換える
  - 招待画面は作成直後と再送信の直後だけ、サーバーが返した招待 URL を表示し（画面でトークンから URL を組み立てない）、再送信を取り消しと作成の組み合わせから新しい経路へ切り替え、全ての未使用の招待に取り消しを出す（トークンの列の作り替えで応答の形が変わるため、backend・画面・E2E の補助を同じタスクで切り替えて招待の E2E を緑に保つ。分けると中間のコミットで E2E が赤になる）
  - 統合テストで、一覧にトークンが無く、他の管理者の取り消しが成功し、再送信で同じ招待の行の期限が延びて古いトークンが無効になり、作成・取り消し・再送信の監査が残ることを確かめ、掃除がハッシュの列を空にして行を残し、招待の既存の E2E が緑の状態になる
  - _Depends: 44.1, 44.3, 44.9_
  - _Requirements: 37.1, 37.2, 37.5, 40.5_

- [x] 50.2 リセットのトークンをハッシュで扱う
  - リセットのトークンの列をハッシュへ作り直し、保存はハッシュだけにする。既存の検証の経路（クエリ）はハッシュで引く形にして残す。E2E と統合テストがリセットのトークンの原文を直接作成・参照する箇所を、原文を返してハッシュを保存する補助へ置き換える
  - 統合テストで保存値が原文と異なることを確かめ、リセットの既存の E2E が緑の状態になる
  - _Depends: 48.2_
  - _Requirements: 37.1_

- [x] 50.3 招待とリセットのトークンを URL のフラグメントと本文で受け渡す（統合）
  - メールのリンクと、作成・再送信の応答の招待 URL がトークンをフラグメントに置き、検証を本文で受け、クエリの検証の経路を外す。登録とリセットの画面がフラグメントからトークンを読み（移行期間はクエリも読む）、読んだ直後に URL から取り除き、本文で検証する。E2E がメールの本文からトークンを抜く処理（`password-reset?token=` などの照合）をフラグメントの形へ改める。招待の検証の回数制限が POST の経路に付いたままであることを確かめる
  - 単体テストで読み取りの後に URL からトークンが消えることを確かめ、登録とリセットの E2E が緑の状態になる
  - _Depends: 50.1, 50.2_
  - _Requirements: 37.3_

- [x] 50.4 招待とリセットのトークンの保護を E2E で確かめる
  - 招待一覧にトークン・URL が出ないこと、他の管理者の招待を取り消せること、メールのリンクから登録・リセットを完了でき、完了後の URL にトークンが残らないこと、招待の操作が監査ログ画面に出ることを主張する
  - リセットでパスワードを変える検証は 47.4 の専用の利用者を使い、開始時に初期化の補助で状態を戻す
  - 対象の受入基準の `@requirement` の印を掲げた E2E が緑の状態になる
  - _Depends: 50.3_
  - _Requirements: 37.2, 37.3, 37.5, 40.5_

## タスク51: 権限付与の上限（要件38）

**経緯**: 監査で、ユーザー更新の権限で管理者ロールを、ロール更新の権限で全権限を付与できることが判明した。design.md の PrivilegeCeilingPolicy の節に従う

- [x] 51.1 ロール割り当て・権限追加・システムロールの改名に上限を設ける
  - 実行者の保有ロールの優先度を超えるロールの割り当て、システム管理者でない実行者による全権限の追加と管理者ロールの割り当て、システムロールの改名を拒否し、権限チェックの失敗として監査に記録する
  - 単体テストで、各拒否の条件と、上限内の割り当てが成功することを確かめた状態になる
  - _Depends: 44.3, 44.4_
  - _Requirements: 38.1, 38.2, 38.3_

- [x] 51.2 権限の上限と既定の権限を E2E で確かめる
  - ロール更新の権限だけを持つ利用者が全権限を追加できないこと、ユーザー更新の権限だけを持つ利用者が管理者ロールを割り当てられないこと、一般ユーザーがユーザー一覧を取得できないことを主張する
  - 検証のために作るロールと利用者はテストの中で作り、終了時に消す
  - 対象の受入基準の `@requirement` の印を掲げた E2E が緑の状態になる
  - _Depends: 51.1_
  - _Requirements: 38.1, 38.2, 38.3, 38.4_

## タスク52: 案件の閲覧範囲（要件39）

**経緯**: 監査で、一般ユーザーが担当外を含む全案件のデータを取得できることが判明した。本 spec は判定の規則と部品を持ち、案件そのもの（`/api/projects`）へ適用する。各業務 spec への適用はそれぞれの spec が行う（是正計画 §5.2〜§5.11）。design.md の ProjectScopeService・ProjectScopeGuard の節に従う。適用（52.3）の前に、挙動を変えずに試験の前提データを整える準備（52.2）を置く

- [x] 52.1 案件の閲覧範囲の判定と、ID 指定の要求の判定部品を設ける
  - 営業担当者・工事担当者・作成者のいずれか、または全案件閲覧の権限で範囲内とし、一覧の絞り込み条件を返す。ID 指定の要求の判定部品は、範囲外と不在を同じ 404 の本文にし、範囲外のときだけ監査に記録する。判定は要求のたびに案件を読む。判定の関数は、ファイルの取得用の署名 URL の発行の側からも呼べる形で公開する（署名 URL への適用は site-survey などの所管。本タスクの 39.4 の印は判定の関数の単体テストに付け、ファイルの取得での判定は各 spec の適用で確かめる）
  - 単体テストで、各関係者の一致・無関係・全案件の権限・論理削除・担当者の変更の後の判定と、範囲外の 404 の本文が不在と同じことを確かめた状態になる
  - _Depends: 44.3, 44.4_
  - _Requirements: 39.1, 39.2, 39.4, 39.6, 39.7_

- [x] 52.2 案件を扱う試験の前提データを、閲覧範囲の下でも成り立つ形へ整える（統合）
  - 一般ユーザーで他者の案件を見る前提の既存の E2E・統合テスト（project-management と各業務機能の spec）を、判定を一時的に有効にした手元の実行で洗い出し、一覧を記録する。該当する fixture と補助を、試験の利用者を各案件の作成者または担当者にする形へ改める。挙動は変えない
  - 洗い出しの一覧が記録され、改めた後も E2E の全件と backend の統合テストが緑のままの状態になる
  - _Depends: 52.1_
  - _Requirements: 39.3_

- [x] 52.3 案件の一覧・件数・詳細・更新・状態変更に閲覧範囲を適用する
  - 案件の一覧・検索・状態ごとの件数を範囲内に絞り、詳細・詳細の集計・更新・削除・状態変更・状態の履歴に判定部品を置く
  - 統合テストで、担当外の利用者の一覧と件数に案件が出ず、詳細が 404 になることを確かめ、backend の統合テストの全件と E2E の全件が緑の状態になる
  - _Depends: 52.2_
  - _Requirements: 39.2, 39.3_

- [x] 52.4 案件の閲覧範囲を E2E で確かめる
  - 担当外の利用者の案件一覧に案件が出ず、詳細の URL を直接開くと「見つかりません」になること、担当者に設定すると見えるようになること、管理者は全件を見られること、範囲外のアクセスが監査ログ画面に記録されることを主張する
  - 検証に使う案件はテストの中で作り、担当者の設定を変えても他のテストの前提を変えない
  - 対象の受入基準の `@requirement` の印を掲げた E2E が緑の状態になる
  - _Depends: 52.3_
  - _Requirements: 39.1, 39.2, 39.3, 39.5, 39.6, 39.7_

## タスク53: 認証・アカウント操作とデータ出力の監査（要件40）

**経緯**: 監査で、ログイン・ログアウト・招待の監査が記録されず、データの出力も記録されていないことが判明した。design.md の AuditLogService・ExportAuditService・ExportAuditClient の節に従う。監査の種別の追加と実行者の無い記録は基盤のタスク44.3 で行った。53.4 は site-survey に起票した貼り直しのタスクを本ブランチで実行してから完了とする。その実行を待つ間も 53.5 と 54〜56 は進めてよい（57.1 は 53.4 の完了を待つ）

- [x] 53.1 ログイン・ロック・2FA・ログアウトを監査に記録する
  - ログインの成功と失敗（パスワード誤り・存在しないメールアドレス）を結果・メールアドレス・送信元 IP・ユーザーエージェントとともに、ロック、2FA の成功と失敗、ログアウトと全デバイスのログアウトを記録する。記録の失敗はログインの結果を変えずエラー監視へ送る
  - 統合テストで、各操作の後に該当の監査が残ることを確かめた状態になる
  - _Depends: 44.3_
  - _Requirements: 40.1, 40.2, 40.3, 40.4_

- [x] 53.2 ユーザーの削除を削除の前に監査に記録する
  - 削除の取引の先頭で実行者と削除対象を記録し、記録の失敗で削除を中止する
  - 統合テストで、記録の失敗を起こすと利用者が残ることを確かめた状態になる
  - _Requirements: 40.6_

- [x] 53.3 データ出力の記録の API と、監査ログの出力の記録を設ける
  - 実行者・種別・案件・対象・件数を記録する手段と API を置き、案件を指定した記録は閲覧範囲で判定する。監査ログの JSON 出力がこの手段で記録する
  - 統合テストで、記録が監査に残り、範囲外の案件の記録が 404 になることを確かめた状態になる
  - _Depends: 52.1_
  - _Requirements: 40.9_

- [x] 53.4 ブラウザで生成する出力の事前記録の部品を設け、除外とラチェットを置く
  - 記録の要求が成功したときだけ出力を生成し、失敗したときは生成を始めずエラーメッセージを返す包みを置く。本 spec には画面で生成する出力が無いため、40.10・40.11 を `e2e/requirement-exclusions.json` に区分 `pending-implementation` で登録し、対になる実装決定として、現場調査の調査報告書の出力が記録を先に要求することを観測する E2E を `test.fail()` のラチェットで置く（site-survey の適用で反転させ、登録を外す）
  - 除外の件数を錨にする site-survey の鮮度宣言（`requirement-exclusions-total` など）が動くため、site-survey の tasks.md へ錨と値の貼り直しのタスクを起票し、そのタスクを本ブランチで 57.1 より前に実行する（貼り直しは site-survey のタスクとして行い、本 spec のタスクは上流の文書・宣言を書き換えない。利用者の判断 2026-10-16）
  - 単体テストで記録の失敗で生成が呼ばれないことを確かめ、除外の関門が緑で、ラチェットの E2E が期待どおり失敗として通り、site-survey に起票したタスクの完了で鮮度の関門が緑の状態になる
  - _Depends: 53.3_
  - _Requirements: 40.10, 40.11_

- [x] 53.5 監査の記録を E2E で確かめる
  - ログインの失敗・成功、ロック、2FA の失敗、ログアウト、ユーザーの削除の後に監査ログ画面へ記録が出ること、実行者の利用者を消しても記録が残ること、監査ログの出力が記録されることを主張する
  - ロックと削除と実行者の削除の対象は、テストの中で作る利用者か 47.4 の専用の利用者を使い、各テストの開始時に初期化の補助でロックと状態を戻す（共有の役割の利用者をロック・削除しない）
  - 対象の受入基準の `@requirement` の印を掲げた E2E が緑の状態になる
  - _Depends: 53.1, 53.2, 53.3_
  - _Requirements: 40.1, 40.2, 40.3, 40.4, 40.6, 40.7, 40.9_

## タスク54: 監査ログのアーカイブ（要件41）

**経緯**: 監査で、アーカイブ処理がどこからも実行されず、鍵が無いと乱数の鍵で書いて復号できなくなることが判明した。design.md の AuditLogArchiveService の節に従う

- [x] 54.1 アーカイブを暗号化して保存し、照合してから消し、失敗時に通知する
  - 13 か月以上前の月ごとの監査ログを圧縮・暗号化し、件数とハッシュと署名を持つ目録とともに保存先へ書き、読み戻して照合してから、許可の設定の取引で行を消す。失敗では行を残し、監査と全システム管理者への通知を行う。成功と失敗を監査に記録する。8 年を過ぎたアーカイブを目録の期間で消す。月次の定期処理に登録する
  - 統合テストで、書き出し・照合・行の消去、保存の失敗で行が残り通知されること、8 年の消去を確かめた状態になる
  - _Depends: 44.2, 44.3, 44.6, 44.9, 49.1_
  - _Requirements: 41.1, 41.2, 41.4, 41.6_

- [x] 54.2 アーカイブの復元を設ける
  - システム管理者が期間を指定すると、該当の月のアーカイブを復号・照合して読み取り可能な形式で返し、照合の失敗を返す。復元を監査に記録する
  - 統合テストで、復元の内容が元の行と一致し、目録を改ざんすると照合の失敗になることを確かめた状態になる
  - _Depends: 54.1_
  - _Requirements: 41.4, 41.5_

## タスク55: 管理用エンドポイント・記録・異常の検知（要件42・43）

**経緯**: 監査で、ログレベルの変更が認証なしで公開され、記録やエラー監視へ機密が渡り、異常の検知が無いことが判明した。design.md の AdminLogLevelEndpoint・HttpLogger・SentryScrubber・ErrorHandler・SecurityAnomalyMonitor の節に従う

- [x] 55.1 運用設定の変更・参照をシステム管理者に限り、変更を監査する
  - ログレベルの経路を API の配下へ移し、認証と運用設定の管理の権限を課し、変更を前後の値とともに監査に記録する
  - 統合テストで、未認証が 401、一般ユーザーが 403、管理者の変更が監査に残ることを確かめた状態になる
  - _Depends: 44.3, 44.4_
  - _Requirements: 42.1, 42.2_

- [x] 55.2 アクセスログの要求識別子・伏せ字・利用者 ID を改める
  - 要求識別子をサーバーで生成して応答で返し、受信した識別子は別の項目として記録する。記録する URL のクエリの機密の値を伏せ字にし、認証済みの要求に利用者 ID を付ける
  - 単体テストで、`?token=` の値が記録に出ず、受信した識別子が要求識別子にならず、利用者 ID が付くことを確かめた状態になる
  - _Boundary: HttpLogger_（応答で識別子を返すための CORS の公開ヘッダーの変更が `backend/src/app.ts` に及ぶため、55.1 と並行させない）
  - _Requirements: 37.3, 42.3, 42.5, 42.6_

- [x] 55.3 エラー監視へ送る内容から機密を除き、認証の DB 障害を汎用の応答にする
  - エラーハンドラーが要求本文をエラー監視へ付けず、送信前の処理で要求本文・Cookie・認証ヘッダー・クエリの機密を除く。認証の DB 障害の応答から詳細を外す
  - 単体テストで、送信される事象に本文・Cookie・認証ヘッダーが無く、ログインの DB 障害の応答に詳細が無いことを確かめた状態になる
  - _Requirements: 42.4, 42.8_

- [x] 55.4 異常の検知と通知を設け、各所の観測を配線する（統合）
  - 時間窓の件数で、ログイン失敗・権限の拒否と範囲外・429 と 5xx・利用者ごとのデータ出力の急増を検知し、種類・期間・件数・主な送信元と利用者を全システム管理者へ通知する。同じ種類の通知を一定時間抑止する。閾値・時間窓・抑止の時間を環境ごとに設定できる。認証・権限の検査・閲覧範囲・回数制限・エラーハンドラー・出力の記録から観測を送る
  - 試験と CI の環境（`docker-compose.test.yml`、ci.yml の `.env` の書き出しと統合テストの env）では `SECURITY_ALERT_*` の閾値を E2E と統合テストの全件の実行で超えない値に設定し、E2E の途中で通知が流れないようにする。検知の振る舞いは統合テストの中で閾値を下げて確かめる
  - 単体・統合テストで、閾値の超過で一度だけ通知され、抑止の時間内に再送されず、設定で閾値が変わることを確かめた状態になる
  - _Depends: 49.1, 52.1, 53.3_
  - _Boundary: SecurityAnomalyMonitor, 認証・権限の検査・閲覧範囲・回数制限・エラーハンドラー・出力の記録の観測の送出_
  - _Requirements: 39.7, 43.1, 43.2, 43.3, 43.4, 43.5, 43.6, 43.7_

- [x] 55.5 管理用エンドポイントと記録の保護を E2E で確かめる
  - 未認証と一般ユーザーのログレベルの変更・参照が拒否されること、管理者の変更が監査ログ画面に出ることを主張する
  - 変更したログレベルは各テストの終了時に元の値へ戻す
  - 対象の受入基準の `@requirement` の印を掲げた E2E が緑の状態になる
  - _Depends: 55.1_
  - _Requirements: 42.1, 42.2_

## タスク56: 画面配信のセキュリティヘッダー（要件44）

**経緯**: 監査で、画面の配信に CSP・HSTS・Referrer-Policy が無く、静的ファイルに既存のヘッダーも付かず、配信元の版が表示されることが判明した。design.md の FrontendNginxConfig の節に従う

- [x] 56.1 画面と静的ファイルの全応答にセキュリティヘッダーを付ける
  - 版の表示を止め、CSP・X-Frame-Options・X-Content-Type-Options・Referrer-Policy を全ての location で付け、HSTS を本番だけ付ける。環境ごとの取得先（R2・Sentry）を環境変数で渡す。アクセスログの書式をクエリを含めない形にし、可視化の統計を配信物から外す
  - 試験と CI の compose で、CSP の画像と接続の追加の取得先（`CSP_IMG_SRC_EXTRA`・`CSP_CONNECT_SRC_EXTRA`）を試験の画像の保存先（ローカルのストレージの配信元）にし、`NGINX_HSTS_VALUE` を本番と同じ値にする（HTTP の応答の HSTS はブラウザが無視するため試験の動作に影響せず、E2E でヘッダーの値を観測できる）
  - Railway の frontend の変数（`CSP_IMG_SRC_EXTRA`・`CSP_CONNECT_SRC_EXTRA` の R2 と Sentry の取得先、`NGINX_HSTS_VALUE`）の設定が統合より前に要ることを、是正計画の運用作業 O4 に追記する
  - 試験環境で HTML・JS・画像の各応答に各ヘッダーがあり、`Server` に版が無いことを確かめ、E2E の全件が緑の状態になる
  - _Depends: 44.7_
  - _Requirements: 37.3, 44.1, 44.2, 44.3_

- [x] 56.2 セキュリティヘッダーと CSP の下での全画面の動作を E2E で確かめる
  - 各応答のヘッダー（HSTS を含む）と、主要画面（ログイン、ダッシュボード、案件、現場調査と画像の編集、数量表、見積書の出力、工事写真、OCR）でコンソールに CSP の違反が出ないことを主張する
  - 対象の受入基準の `@requirement` の印を掲げた E2E が緑の状態になる
  - _Depends: 56.1_
  - _Requirements: 44.1, 44.2, 44.3, 44.4_

## タスク57: 総合検証と文書の追随（要件32〜45）

- [x] 57.1 全ての単体・統合・E2E と関門を通す
  - backend と frontend の全単体テスト、統合テスト、E2E の全件を回す。被覆の関門（`check:req-coverage`・`check:trace-coverage`）と鮮度の関門を名指しで一本ずつ回し、要件32〜45 の受入基準の被覆が 40.10・40.11 の登録を除いて揃っていることを確かめる
  - 開発環境（`docker-compose.dev.yml` と Vite の開発サーバー）で、ログイン・再読み込み・リフレッシュ・ログアウトが Cookie と CSRF・Origin の照合の下で動くことを再確認する（初回の確認と不具合の修正は 45.4 が持つ）
  - 全てのテストと関門が緑で、開発環境の確認の結果が記録された状態になる
  - _Depends: 45.6, 46.3, 47.10, 48.3, 49.8, 50.4, 51.2, 52.4, 53.4, 53.5, 54.2, 55.2, 55.3, 55.4, 55.5, 56.2_
  - _Requirements: 33.1, 34.2, 36.1, 39.3, 40.9, 41.1, 42.9, 44.1, 45.2_

- [x] 57.2 設計文書・計画書・steering を現況へ揃える
  - design.md の章で引用符なしで書いた新設のファイルを、実在の参照へ改める（一本と書いた移行は、タスクごとに分けた実在の移行の名前へ揃える。`check:design-path-refs` を名指しで回す）。是正計画の §5.1 の各項目の完了と、steering（`tech.md` の認証・Redis・ジョブキュー、`structure.md` のディレクトリ）を現況へ揃える。spec.json の tasks_summary を測り直す
  - 設計文書の関門と鮮度の関門が緑で、計画書の §5.1 が完了の印を持つ状態になる
  - _Depends: 57.1_
  - _Requirements: 41.1, 44.1_

## タスク58: 権限付与の上限の残り（要件38.6〜38.12）

**経緯**: 51.1 の記録が残件とした抜け道（`role:update` による既存のロールの優先度の引き上げ、`role:create` による上限を超えるロールの作成、システム管理者でない利用者による持たない権限の追加、上限を超えるロールの割り当ての解除、システム管理者の優先度を超えるロールの作成）を、利用者の判断（2026-10-26）で要件38.6〜38.10 として加えた。続けて、上限より上のロールの優先度を下げてから割り当てる抜け道を塞ぐため、上限より上のロールの変更・削除の拒否（38.11）とシステムロールの優先度の変更の拒否（38.12）を同じ判断で加えた。design.md の PrivilegeCeilingPolicy の節と SecurityAnomalyMonitor の節の 43.2 の定義に従う

- [x] 58.1 ロールの作成・変更・削除・権限の追加と削除・割り当ての解除に上限を広げ、優先度の範囲とシステムロールの優先度を守る
  - 実行者の保有ロールの優先度の最大値を超える優先度へのロールの変更と、その優先度のロールの作成、システム管理者でない実行者による保有しない権限（ワイルドカードの照合で包含しない権限）の追加、上限を超えるロールの割り当ての他の利用者からの解除を 403 で拒否し、権限チェックの失敗として監査に記録し、異常の検知へ `permission_denied` を送る。上限と等しい優先度は許し、優先度を変えない更新と自分からの解除は判定しない
  - 現在の優先度が実行者の上限より高いロールの優先度の変更（上げる・下げるを問わない）、権限の追加・削除、ロールの削除を 403 で拒否する（名前と説明だけの変更は対象外）。システムロール（システム管理者・一般ユーザー）の優先度が実際に変わる変更を、名前の変更の拒否と同じ 403 の形で実行者によらず拒否する。いずれも権限チェックの失敗として監査に記録し、異常の検知へ `permission_denied` を送る
  - システム管理者ロールの優先度（固定の 100）を超える優先度の指定を、ロールの作成・変更の両方の入力の検証で 400 の検証エラーとして拒否する（権限チェックの失敗として記録しない）
  - 判定は書き込みと同じトランザクションのクライアントで行い、一括の権限の追加は 1 件でも違反があれば全体をロールバックする
  - 単体テストで各拒否の条件と上限内・上限ちょうどの対照を、ルートの単体テストで 403・400 の応答と `permission_denied` の観測の有無を、統合テストで実 DB の上の拒否と監査の記録・DB の不変を確かめた状態になる
  - _Depends: 51.1, 55.4_
  - _Boundary: PrivilegeCeilingPolicy, RoleService, RolePermissionService, UserRoleService, roles.routes.ts, user-roles.routes.ts, auth-update.schema.ts_
  - _Requirements: 38.6, 38.7, 38.8, 38.9, 38.10, 38.11, 38.12_

- [x] 58.2 権限付与の上限の残りを E2E で確かめる
  - `e2e/specs/admin/privilege-ceiling.spec.ts` と同じく API で、`role:update` だけ・`role:create` だけ・`user:update` だけのロールを持つ実行者の各拒否（status と code、DB の不変、`PERMISSION_CHECK_FAILED` の件数と metadata）、`role:update`・`role:delete` だけを持つ実行者による上限より上のロールの優先度の引き下げ・権限の追加と削除・ロールの削除の拒否、システム管理者によるシステムロールの優先度の変更の拒否（403）と範囲外の優先度の拒否（400）を主張し、各々に上限内の操作の対照を置く
  - 検証のために作るロールと利用者はテストの中で作り、終了時に消す
  - 対象の受入基準の `@requirement` の印を掲げた E2E が緑の状態になる。名前で要素を指す E2E を足した場合は `check:design-measurement-freshness` の前後の差を測る（Implementation Notes の t13 の項）
  - _Depends: 58.1_
  - _Boundary: e2e/specs/admin_
  - _Requirements: 38.6, 38.7, 38.8, 38.9, 38.10, 38.11, 38.12_

## タスク59: 監査ログ画面の招待の対象（要件40.12）

**経緯**: 招待の操作の記録は対象として招待の ID を持ち、監査ログ画面の対象の欄に ID が表示され、誰への招待かを確かめられなかった。利用者の判断（2026-10-26）で要件40.12 を加えた。design.md の AuditLogsPage の節に従う

- [x] 59.1 監査ログ画面の対象の欄に招待先のメールアドレスを表示する
  - 対象の表示を組み立てる関数を設け、招待の記録では記録の付帯情報のメールアドレスを、それ以外は従来どおり対象の名前または ID を返す。監査ログ画面と監査ログの表示部品の対象の欄で使う。既に書かれた招待の記録にも同じ表示が適用される（記録と API の応答は変えない）
  - 単体テストで、招待の作成・取り消し・再送信の記録でメールアドレスが、メールアドレスの無い記録と他の種別の記録で従来の表示が出ることを確かめた状態になる
  - _Depends: 53.1_
  - _Boundary: AuditLogsPage, frontend/src/utils/audit-log-actions.ts_
  - _Requirements: 40.12_

- [x] 59.2 監査ログ画面の招待の対象を E2E で確かめる
  - 招待を作成・再送信・取り消した後、監査ログ画面の該当の行の対象の欄に招待先のメールアドレスが表示され、招待の ID が表示されないことを主張する（`e2e/specs/admin/auth-audit-log.spec.ts` を広げるか、招待の spec に足す）
  - 対象の受入基準の `@requirement` の印を掲げた E2E が緑の状態になる。名前で要素を指す E2E を足した場合は `check:design-measurement-freshness` の前後の差を測る
  - _Depends: 59.1_
  - _Boundary: e2e/specs/admin_
  - _Requirements: 40.12_

## タスク60: 異常の通知の抑止の単位と総数の上限（要件43.6・43.8・43.9）

**経緯**: データ出力の急増は利用者ごとに数えるが、通知の抑止は種類ごとであり、ある利用者の急増を通知した後の抑止の時間内に別の利用者の急増が通知されなかった。利用者の判断（2026-10-26）で要件43.6 の抑止の単位を改め、43.8・43.9 を加えた。design.md の SecurityAnomalyMonitor の節と ScheduledJobRunner の節に従う

- [x] 60.1 データ出力の通知の抑止を利用者ごとにし、通知の総数に上限と溢れ分の通知を設ける
  - データ出力の急増の通知の抑止を種類と利用者の組ごとにし、他の種類の抑止は種類ごとのまま保つ
  - 一定時間内に送る通知の総数に上限を設け、超えた通知を送らずに溢れ分として数え、次に送る通知に件数・期間・種類ごとの内訳を添える。次の通知が無いまま上限の時間窓が明けたときは定期処理が要約を 1 通送る。上限と時間窓を環境変数で変えられるようにし、試験と CI の環境は E2E と統合テストの全件で超えない値にする
  - 単体テストで、利用者 A の通知の抑止の時間内の利用者 B の通知、上限の超過で送られないこと、次の通知への添え書きと溢れ分の消去、要約が 1 通だけ送られることを（注入した時刻で）確かめ、統合テストで実 Redis の上の同じ振る舞いと設定の反映を確かめた状態になる
  - _Depends: 55.4_
  - _Boundary: SecurityAnomalyMonitor, ScheduledJobRunner, backend/src/config/security-alert.ts_
  - _Requirements: 43.6, 43.8, 43.9_

## タスク61: 総合検証と文書の追随（要件38.6〜38.12・40.12・43.8・43.9）

- [x] 61.1 全ての単体・統合・E2E と関門を通す
  - backend と frontend の全単体テスト、統合テスト、E2E の全件を回す（58.2・59.2 で足した E2E と、振る舞いを変えた画面と API に触れる既存の E2E を含む）。関門は `:update` の変種を含めず名指しで一本ずつ回し、最後に `git status --porcelain scripts/` が空であることを確かめる
  - 全てのテストと関門が緑で、要件38.6〜38.12・40.12・43.8・43.9 の受入基準の被覆が揃っている状態になる
  - _Depends: 58.1, 58.2, 59.1, 59.2, 60.1_
  - _Boundary: 全体の検証_
  - _Requirements: 38.6, 40.12, 43.8_

- [x] 61.2 設計文書・計画書・関連 spec の記述を現況へ揃える
  - design.md の要件38・40・43 の節を実装に合わせる。`docs/security/ipa-alert-20261009-remediation-plan.md` の RBAC の上限の行を完了（要件38.1〜38.12、タスク51・58）に改め、残件の記述を外す。steering（`tech.md` の `SECURITY_ALERT_*` の環境変数）を現況へ揃える。project-management の要件23.2・23.3 の改訂（閲覧範囲内の件数）が実装と合っていることを確かめる
  - spec.json の phase を implementation-complete へ改めるのは、`/kiro-validate-impl user-authentication` が GO を出した後に行う。tasks_summary は同じ時点で測り直す
  - 設計文書の関門と鮮度の関門が緑で、計画書の RBAC の行が完了の印を持つ状態になる
  - _Depends: 61.1_
  - _Boundary: .kiro/specs/user-authentication/design.md, docs/security/ipa-alert-20261009-remediation-plan.md, .kiro/steering/tech.md_
  - _Requirements: 38.6, 40.12, 43.9_

## タスク62: 他のユーザーの管理の上限（要件38.13）

**経緯**: 58〜61 の最終検証（2026-10-26）で、ユーザーの削除（`DELETE /api/v1/users/:id`）・無効化・再有効化・2FAの再設定が対象のユーザーの優先度を見ておらず、`user:delete`・`user:manage` を持つ利用者が自分より優先度の高い利用者を消す・止める・戻す、またはその第二要素を外せることが判明した。利用者の判断（2026-10-26、ベストプラクティスに準じる）で要件38.13 を加えた。design.md の PrivilegeCeilingPolicy の節の「他のユーザーの管理（38.13）」と SecurityAnomalyMonitor の節の 43.2 の定義に従う

- [x] 62.1 ユーザーの削除・無効化・再有効化・2FAの再設定に上限を広げる
  - 対象のユーザーの保有ロールの優先度の最大値が実行者の上限より大きいとき、4 つの操作を 403 `TARGET_USER_EXCEEDS_ACTOR` で拒否し、権限チェックの失敗として監査に記録し、異常の検知へ `permission_denied` を送る。上限と等しいときと、ロールを持たない対象は許す。自分自身への操作は判定せず、既存の拒否（`CANNOT_DELETE_SELF`・`SELF_DEACTIVATION_FORBIDDEN`・`SELF_RESET_FORBIDDEN`）の形を変えない
  - 判定は書き込みと同じトランザクションのクライアントで、対象の利用者の行をロックしてから行い、最後の管理者の保護より先に判定する（design の判定の順とロックの順に従う）。拒否のときは対象の利用者・保有ロール・2FAの状態・リフレッシュトークンが変わらない
  - 単体テストで拒否の条件と上限内・上限ちょうど・ロール無しの対照を、ルートの単体テストで 403 の応答と `permission_denied` の観測の有無を、統合テストで実 DB の上の拒否と監査の記録・DB の不変を確かめた状態になる。対象のユーザーの優先度を上げる既存のテストのデータ（実行者より上位の利用者を消す・止める既存のテスト）があれば、要件の意図に合わせて実行者の優先度を改める
  - _Depends: 58.1_
  - _Boundary: PrivilegeCeilingPolicy, UserRoleService, AccountStatusService, TwoFactorService, user-roles.routes.ts, user-inventory.routes.ts_
  - _Requirements: 38.13_

- [x] 62.2 他のユーザーの管理の上限を E2E で確かめる
  - `e2e/specs/admin/privilege-ceiling.spec.ts` と同じく API で、`user:delete` だけ・`user:manage` だけのロールを持つ実行者が、自分より優先度の高いロールを持つ利用者の削除・無効化・再有効化・2FAの再設定を 403 `TARGET_USER_EXCEEDS_ACTOR` で拒否されること（DB の不変、`PERMISSION_CHECK_FAILED` の件数と metadata）を主張し、各々に上限ちょうどの利用者への操作の対照を置く
  - 検証のために作るロールと利用者はテストの中で作り、終了時に消す
  - 対象の受入基準の `@requirement` の印を掲げた E2E が緑の状態になる。名前で要素を指す E2E を足した場合は `check:design-measurement-freshness` の前後の差を測る
  - _Depends: 62.1_
  - _Boundary: e2e/specs/admin_
  - _Requirements: 38.13_

- [x] 62.3 総合検証と文書の追随
  - backend と frontend の全単体テスト、統合テスト、E2E の全件を回す（変えた API を使う既存の E2E を e2e/ 全体の grep で選んだものを含む）。関門は `:update` の変種を含めず名指しで一本ずつ回し、最後に `git status --porcelain scripts/` が空であることを確かめる
  - design.md の要件38 の節と API の説明（OpenAPI の 403）を実装に合わせ、`docs/security/ipa-alert-20261009-remediation-plan.md` の RBAC の上限の行を要件38.1〜38.13 へ改める。spec.json の phase を implementation-complete へ戻すのは `/kiro-validate-impl user-authentication` が GO を出した後に行い、tasks_summary を同じ時点で測り直す
  - 全てのテストと関門が緑で、要件38.13 の受入基準の被覆が揃っている状態になる
  - _Depends: 62.1, 62.2_
  - _Boundary: 全体の検証, .kiro/specs/user-authentication/design.md, docs/security/ipa-alert-20261009-remediation-plan.md_
  - _Requirements: 38.13_

## タスク63: 経路の案件と対象の実際の案件の食い違いの記録（要件39.8）

**経緯**: 入れ子や二重マウントの経路で経路の案件と対象の実際の案件が食い違う要求を、各業務 spec の判定部品が対象の不在として閲覧範囲を判定せずに 404 にしており、対象の実際の案件が範囲外でも記録が残らなかった（2026-10-29 の調査）。利用者の判断（2026-10-29「推奨案で進める」）で要件39.8 を加え、39.7 の読み方を明確にした（requirements.md の改訂の記録）。design.md の ProjectScopeGuard の節の「食い違いの記録」に従う。本 spec は上流の部品だけを持つ。各 spec の判定部品の切り替えと既存のテストの書き換えは、同節の「各業務 spec への起票先」の各 spec のタスクで行い、それらは 63.1 に依存する

- [x] 63.1 判定部品が食い違いを受け取り、実際の案件が範囲外のときだけ記録する
  - 解決関数の戻り値に食い違い（対象の実際の案件 ID を持つ）を加え、作り手 `projectMismatch` を公開する。判定部品は食い違いを受けたとき実際の案件を判定し、範囲外のときだけ範囲外の記録（39.7 と同じ形）を行い、判定の結果に関わらず不在と同じ汎用の 404 を返して本体へ進めない。範囲内・不在・論理削除の実際の案件では記録しない。判定の DB の失敗は既存の分岐と同じくエラーハンドラーへ渡す
  - 解決関数を通らない下流の独自の判定のために、同じ判定と記録を `recordProjectMismatchIfOutOfScope` として公開する（実体は一つにし、判定部品の分岐もこれを使う）。既存の `string | null` を返す解決関数は変えずに型が合うこと
  - 単体テスト（`backend/src/__tests__/unit/middleware/project-scope.middleware.test.ts`）で、食い違いの実際の案件が範囲外なら記録が 1 件（targetId が実際の案件、経路の ID が path に残る）で 404、範囲内・不在なら記録なしで 404、いずれも本文が不在の 404 と同じで `next()` へ進まないこと、記録の失敗でも 404 であること、判定の失敗がエラーハンドラーへ渡ること、`recordProjectMismatchIfOutOfScope` の同じ三通りを確かめた状態になる
  - _Depends: 52.1_
  - _Boundary: ProjectScopeGuard, backend/src/middleware/project-scope.middleware.ts_
  - _Requirements: 39.8_

- [x] 63.2 食い違いの記録を実 DB の上で確かめる（統合）
  - 統合テストの中で、案件の配下に子のデータを置く入れ子の経路をテスト用に組み立て（本 spec の案件の経路には入れ子が無いため）、食い違いを返す解決関数で判定部品を置く。範囲外の案件の子を範囲内の案件の経路で指すと 404 で `PROJECT_SCOPE_DENIED` が 1 件増え（targetId は子の実際の案件）、範囲内の別の案件の子を指すと 404 で記録が増えず、不在の子でも同じ 404 で記録が増えないことを、応答の本文の一致とともに主張する
  - 39.8 の受入基準の E2E の被覆は、本 spec に入れ子の経路が無いため、最初に切り替える業務 spec の E2E が担う（各 spec の起票で被覆の印を置く。それまで `check:req-coverage` は 39.8 を未被覆として数える）
  - 実 PostgreSQL の上で上の三通りが主張どおりで、`project-scope.api.integration.test.ts` の既存のテストが緑のままの状態になる
  - _Depends: 63.1_
  - _Boundary: backend/src/__tests__/integration_
  - _Requirements: 39.8_

## タスク64: クリップボードへの書き込みの記録の部品（要件40.10・40.11）

**経緯**: 内訳書の項目のクリップボードへのコピーが出力の記録を経ていなかった。利用者の判断（2026-10-29「推奨案で進める」）で記録の対象にする。Safari はクリックの処理の中で同期的に始めた書き込みしか許さないため、記録を待ってから書く `runRecordedExport` では書けない。design.md の ExportAuditService と ExportAuditClient の節の「クリップボードへの書き込みの記録」に従う。本 spec は種別と包みを持ち、画面への適用（内訳書の詳細画面のコピー）と条文の改訂は itemized-statement-generation のタスクで行い、それは 64.1 に依存する

- [x] 64.1 出力の種別にクリップボードのコピーを足し、記録してから書き込む包みを設ける
  - 種別 `itemized_statement_clipboard` を backend の `EXPORT_KINDS`、frontend の `ExportKind`、記録の API の OpenAPI の列挙（`audit-log.routes.ts` の注釈と `backend/docs/api-spec.json`）へ足す。案件の指定を必須とする（案件に属さない種別に入れない）
  - `runRecordedClipboardWrite` を `frontend/src/api/export-audit.ts` に置く。クリックの処理の中で最初の `await` より前に記録の要求を送り、記録の成功の後に中身を解決し記録の失敗で拒否する Promise を値に持つ `ClipboardItem` で書き込みを始める。`ClipboardItem` の無いブラウザでは記録の成功を待ってから文字列で書き、`navigator.clipboard` が無いときは記録せずに失敗を返す。結果と失敗の種別は `runRecordedExport` と同じにする
  - backend の単体テストと統合テストで新しい種別の記録が受け付けられ、案件の無い要求が 400 になることを、frontend の単体テストで、書き込みが記録の要求の解決より前に始まること、記録の失敗・記録の ID の無い応答で中身が拒否され `RECORD_FAILED` になること、書き込みの失敗が `GENERATION_FAILED` になることを確かめた状態になる
  - 実ブラウザ（Chromium と WebKit）の確認: 手元で包みを呼ぶ最小のページをボタンのクリックで動かし、書き込みがクリックで始まり記録の後に中身が入ること、記録の失敗で何も書かれないことを確かめ、手順と結果（ブラウザの版を含む）を本ファイルの Implementation Notes に記す。画面に適用した後の E2E は itemized-statement-generation が持つ
  - _Depends: 53.4_
  - _Boundary: ExportAuditService, ExportAuditClient, backend/src/services/export-audit.service.ts, frontend/src/api/export-audit.ts_
  - _Requirements: 40.10, 40.11_

## タスク65: 総合検証と文書の追随（要件39.8・40.10・40.11 のクリップボード）

- [x] 65.1 全ての単体・統合テストと関門を通し、文書を揃える
  - backend と frontend の全単体テストと統合テストを回し、変えた部品（判定部品・出力の記録の種別）を使う既存の E2E を e2e/ 全体の grep で選んで回す。関門は `:update` の変種を含めず名指しで一本ずつ回し、最後に `git status --porcelain scripts/` が空であることを確かめる。`check:req-coverage` の 39.8 の未被覆は各業務 spec の切り替えの E2E で解く
  - design.md の ProjectScopeGuard と ExportAuditService の節を実装に合わせ、`docs/security/ipa-alert-20261009-remediation-plan.md` の該当の行を改める。spec.json の phase を implementation-complete へ戻すのは `/kiro-validate-impl user-authentication` が GO を出した後に行い、tasks_summary を同じ時点で測り直す
  - 39.8 以外の関門とテストが緑の状態になる
  - _Depends: 63.1, 63.2, 64.1_
  - _Boundary: 全体の検証, .kiro/specs/user-authentication/design.md, docs/security/ipa-alert-20261009-remediation-plan.md_
  - _Requirements: 39.8, 40.10_

## タスク66: 対象のデータの論理削除の記録の扱い（要件39.8 の改訂）

**経緯**: 要件39.8 の「論理削除のときは記録しない」が案件そのものの論理削除とも対象のデータの論理削除とも読め、業務 spec ごとに扱いが分かれていた（契約書・工程表の解決関数と、作成の要求が指す数量表・内訳書・契約の照合は、論理削除済みの対象を範囲外の案件のものでも記録しなかった）。利用者の判断（2026-10-30「推奨案で進める」）で 39.8 に対象のデータの論理削除は記録の要否を変えないことを加えた（requirements.md の要件39 の改訂の記録）。design.md の ProjectScopeGuard の節の「対象のデータの論理削除の扱い」と、その起票先の一覧に従う。上流の部品の契約は変えず、本 spec は判定部品がこの方針で振る舞うことの確かめだけを持つ。各 spec の解決関数とサービスの照合の切り替え、既存のテストの書き換えは各 spec のタスクで行い、それらは 66.1 に依存する

- [x] 66.1 判定部品が対象のデータの論理削除を知らずに実際の案件で記録することを確かめる
  - 単体テスト（`backend/src/__tests__/unit/middleware/project-scope.middleware.test.ts`）に、解決関数が案件 ID を返す（論理削除済みの対象の行から引いた想定）ときに案件が範囲外なら記録が 1 件で汎用の 404、案件そのものが論理削除済み（判定が `not_found`）なら記録なしで同じ 404 になることを、食い違い（`projectMismatch`）と `recordProjectMismatchIfOutOfScope` でも同じく足す
  - 統合テスト（`backend/src/__tests__/integration/project-scope-mismatch.api.integration.test.ts`。63.2 のテスト用の入れ子の経路を使う）で、子の行を論理削除済みにし、論理削除を区別しない解決関数を置いて、範囲外の案件の論理削除済みの子を指すと 404 で `PROJECT_SCOPE_DENIED` が 1 件増え（targetId は子の実際の案件）、論理削除済みの案件の子では記録が増えないことを、応答の本文の一致とともに主張する
  - 判定部品の実装は変えずに上の主張が緑で、既存の 63.1・63.2 のテストが緑のままの状態になる。39.8 の改訂の E2E の被覆は各業務 spec の切り替えの E2E が担う
  - _Depends: 63.1, 63.2_
  - _Boundary: ProjectScopeGuard, backend/src/__tests__/unit/middleware, backend/src/__tests__/integration_
  - _Requirements: 39.8_

## タスク67: 見積依頼の詳細画面のコピーとメールで開く操作の出力の種別（要件40.10・40.11）

**経緯**: 見積依頼の詳細画面の見積依頼文（宛先・表題・本文）のクリップボードへのコピーが出力の記録を経ていなかった。利用者の判断（2026-10-30「推奨案で進める」）で記録の対象にする。design.md の ExportAuditService と ExportAuditClient の節の「見積依頼の詳細画面のコピーとメールで開く操作の種別」に従う。本 spec は種別の追加だけを持ち、包み `runRecordedClipboardWrite` は 64.1 のものをそのまま使う。画面への適用と条文、メールクライアントで開く操作の扱いの判断は estimate-request のタスクで行い、それは 67.1 に依存する

**改訂（2026-10-30、利用者の判断）**: estimate-request の起票の調べで、見積依頼の詳細画面のアクションの欄の選択した項目の一覧のコピーと、見積依頼文をメールクライアント・Gmail で開く操作も記録を経ていないと分かった。利用者はどちらも専用の種別で記録すると判断し（estimate-request の design.md の末尾の章「2026-10-30 の追加」の案 A）、67.1 は種別 `estimate_request_text_clipboard` の 1 つから、`estimate_request_items_clipboard` と `estimate_request_text_mail` を加えた 3 つを足す形へ改めた。要件40.10 の条文の対象の明記と改訂の記録は requirements.md の要件40 に、種別の設計は design.md の「見積依頼の詳細画面のコピーとメールで開く操作の種別」の改訂の項にある

- [x] 67.1 出力の種別に見積依頼の詳細画面のコピーとメールで開く操作の 3 種別を足す
  - 種別 `estimate_request_text_clipboard`（見積依頼文のコピー）・`estimate_request_items_clipboard`（選択した項目の一覧のコピー）・`estimate_request_text_mail`（メールクライアント・Gmail で開く操作）を backend の `EXPORT_KINDS`、frontend の `ExportKind`、記録の API の OpenAPI の列挙（`audit-log.routes.ts` の注釈と `backend/docs/api-spec.json`）へ足す。いずれも案件の指定を必須とする（`PROJECTLESS_EXPORT_KINDS` に入れない）
  - backend の単体テスト（`backend/src/__tests__/unit/routes/audit-log.routes.test.ts`）と統合テスト（`backend/src/__tests__/integration/export-audit.api.integration.test.ts`）で、3 つの新しい種別のそれぞれの記録が受け付けられ `DATA_EXPORTED` が 1 件増えること、案件の指定の無い要求が 400 で記録が増えないことを確かめた状態になる。frontend の包みの既存の単体テスト（`frontend/src/__tests__/api/export-audit.clipboard.test.ts`）と型検査が緑のままの状態になる
  - _Depends: 64.1_
  - _Boundary: ExportAuditService, ExportAuditClient, backend/src/services/export-audit.service.ts, frontend/src/api/export-audit.ts_
  - _Requirements: 40.10, 40.11_

## タスク68: 総合検証と文書の追随（要件39.8 の改訂・40.10 の見積依頼の詳細画面の 3 種別）

- [x] 68.1 全ての単体・統合テストと関門を通し、文書を揃える
  - backend と frontend の全単体テストと統合テストを回し、変えた部品（出力の記録の種別）を使う既存の E2E を e2e/ 全体の grep で選んで回す。関門は `:update` の変種を含めず名指しで一本ずつ回し、最後に `git status --porcelain scripts/` が空であることを確かめる
  - design.md の ProjectScopeGuard の節の「対象のデータの論理削除の扱いの起票先」の各行に、各業務 spec の受入基準・タスク・コミットを書き添え（各 spec の切り替えの完了の後）、ExportAuditService の節の見積依頼文の種別に実装のコミットと estimate-request の適用を書き添える。`docs/security/ipa-alert-20261009-remediation-plan.md` の該当の行を改める。spec.json の phase を implementation-complete へ戻すのは `/kiro-validate-impl user-authentication` が GO を出した後に行い、tasks_summary を同じ時点で測り直す
  - 関門とテストが緑（各業務 spec の切り替えの前に新しい受入基準が未被覆で赤になるものを除く）の状態になる
  - _Depends: 66.1, 67.1_
  - _Boundary: 全体の検証, .kiro/specs/user-authentication/design.md, docs/security/ipa-alert-20261009-remediation-plan.md_
  - _Requirements: 39.8, 40.10_

## タスク69: リフレッシュトークンの置き換えの直後の猶予（要件33.6 の改訂・33.13）

**経緯**: 画面は全ページの読み込みのたびに Cookie によるリフレッシュでセッションを復元する。復元の途中で利用者が別の画面へ移る・再読み込みすると、サーバーは置き換えを終えているのに後継の Cookie がブラウザに届かず、次の読み込みが置き換え前の Cookie を送って再利用の検知（33.6）で系列ごと失効し、正規の利用者がログアウトされていた（#898 の調査で再現）。利用者の判断（2026-11-14「防ぐよう対応してください」「短い猶予を設ける」「10秒」、要件・設計・タスクは一括で承認）で 33.6 を改め 33.13 を加えた（requirements.md の要件33 の改訂の記録）。design.md の SessionService の節の「置き換えの直後の猶予」に従う

- [x] 69.1 置き換えから 10 秒以内で後継が未使用の再提示に、系列を消さずに新しい後継を発行する
  - `RefreshToken` に `parentId`（`parent_id`、NULL 許容、外部キーなし）を足す migration を作り、`SessionService.rotate` が後継に置き換え前の行の ID を記録し、置き換え済みの行の再提示のうち `replaced_at` から 10 秒以内で後継のどれもがまだ後継を持たないものに限り、系列の未置き換えの行を置き換え済みにして新しい後継を返すようにする。それ以外の再提示は従来どおり系列の全行を消して `REUSE_DETECTED` を返す
  - 単体テスト（`backend/src/__tests__/unit/services/session.service.test.ts`）で、猶予内・境界の 10 秒ちょうど・10 秒を過ぎた再提示・後継が使われた後の再提示の分岐を確かめる。統合テスト（`backend/src/__tests__/integration/refresh-token-family.integration.test.ts`）で、実 DB の上で、直後の再提示が 200 で系列が残り届かなかった後継が置き換え済みになること、置き換えの時刻を 10 秒より前へ戻すと系列ごと失効し監査 `REFRESH_TOKEN_REUSE_DETECTED` が残ること、後継が使われた後の再提示で系列ごと失効すること、同時の二度の提示がどちらも成功し未置き換えの行が 1 行であることを主張する（改訂前の「同時に二度提示すると系列の全てが失効する」の主張は改訂の内容に合わせて改める）
  - 上の単体・統合テストが緑の状態になる
  - _Boundary: SessionService, backend/prisma, backend/src/services/session.service.ts_
  - _Requirements: 33.6, 33.13_

- [x] 69.2 ページの移動で切られたリフレッシュの後もセッションが続くことを E2E で確かめる
  - `e2e/specs/auth/token-handling.spec.ts` に、画面のリフレッシュの要求をサーバーへ届けて置き換えさせた上で応答をブラウザへ返さずに切り、次の読み込みが置き換え前の Cookie を送ってもログイン画面へ戻らず認証済みのままであることを確かめる試験を置く（専用の利用者で行う）。既存の 33.6 の試験（first → second → third の後の first の再提示で系列ごと失効する）が緑のままの状態になる
  - _Depends: 69.1_
  - _Boundary: e2e/specs/auth_
  - _Requirements: 33.13_

- [x] 69.3 全ての単体・統合テストと関門を通し、文書を揃える
  - backend の全単体・統合テストと、リフレッシュに触れる E2E を回す。関門は名指しで一本ずつ回す。`docs/security/ipa-alert-20261009-remediation-plan.md` に 33.6 の改訂の記述があれば揃える
  - _Depends: 69.1, 69.2_
  - _Boundary: 全体の検証_
  - _Requirements: 33.6, 33.13_

**タスク69の記録（2026-11-14）**:
- 69.1: `parent_id` の列（migration `20261114000000_refresh_token_parent`）と `REFRESH_REUSE_GRACE_MS = 10_000`、`SessionService.isWithinReuseGrace`。単体（猶予内・境界の 10 秒ちょうど・10 秒を過ぎた再提示・後継が使われた後・後継の行が無い・猶予内の有効期限切れ）と統合（直後の再提示・猶予を過ぎた再提示・後継が使われた後の再提示・猶予で置き換え済みにした後継の猶予後の提示・同時の二度の提示）が緑。改訂前の「同時に二度提示すると系列の全てが失効する」と「直後の再提示で失効する」の主張は、改訂の内容（33.13）に合わせて書き換えた（猶予を過ぎた再提示は置き換えの時刻を 10 秒より前へ戻して作る）
- 69.2: `token-handling.spec.ts` の 33.13 の試験は、画面のリフレッシュを別の入れ物から同じ Cookie でサーバーへ届けて置き換えさせ、応答を止めたまま次の画面へ移る。再試行なしの 5 回の繰り返しで緑。反実仮想: `REFRESH_REUSE_GRACE_MS` を 0 にすると同じ試験が 401 で赤になることを確かめた（改訂前の振る舞い）
- 69.3: backend の単体 7,650 件・統合 1,629 件、`e2e/specs/auth` と `project-access-scope.spec.ts` の 265 件が緑。上流 site-survey の鮮度宣言 `featureless-headers-resolvable-by-own-feature-after-115308` が 597→598 へ動いた（`session.service.test.ts` が user-authentication をちょうど一つ名乗るようになった）ため錨と値を貼り直した。画面の側の再送しない方針（`TokenRefreshManager`・`ApiClient`）は変えず、注記だけを猶予に合わせて改めた

## タスク70: 外部アプリの認可の未確認点の確認（要件46〜48）

- [x] 70.1 認可サーバーのライブラリを最小の構成で動かし、設計の前提をローカルで確かめる
  - リポジトリの外の検証用の構成で、版を固定したライブラリを動かす。この構成はコミットせず、固定の検証用の利用者だけを通す
  - 同意の URL を backend に置いたときに手続きの Cookie が同意の API へ届くこと、同意の後の再開で認可コードが返ること、`read write` の範囲でリフレッシュトークンが発行されることを確かめる
  - 既にセッションがある要求でも毎回ログインと同意の手続きへ戻せることを確かめる
  - `read write` の要求に `read` だけ同意しても再び同意へ戻らず再開でき、トークンの範囲が `read`、想定利用者が設定したリソースになることを確かめる
  - 使用済みの認可コードとリフレッシュトークンを、期限切れ後・PKCE の誤り・同時要求の各場面で保存アダプターから検知して Grant を失効できることを確かめる
  - 各場面の結果を tasks.md の Implementation Notes に記録した状態になる。前提が崩れた場面があれば実装へ進まず、設計の見直しを利用者に諮る
  - _Requirements: 46.1, 47.2, 47.6, 47.10, 48.5, 48.6_

- [x] 70.2 公開の検証環境で Claude を接続し、Claude 側の挙動を観測する
  - 利用者が判断する関門である。公開する先と期間の了承を得て、固定の検証用の利用者と検証用の値だけを置いた環境へ 70.1 の構成を出し、利用者が Claude にコネクタを追加する。Claude 側の挙動は公開された環境でしか観測できないため、実装の前提の確認としてここに置く
  - client secret の送信方式、認可・トークン・更新の各要求の `resource` の有無、同時のリフレッシュの有無、応答を受け取れなかったときの再試行を、トークンの値を記録せずに観測する
  - 観測した送信方式を許可するアプリの設定の既定として確定し、結果を Implementation Notes と design.md に反映した状態になる
  - 猶予なしの回転で通常の利用でも接続が切れると分かった場合は実装へ進まず、要件48.6 の見直しを利用者に諮る
  - 検証の後に検証環境と検証用の client を片付ける
  - _Depends: 70.1_
  - _Requirements: 46.1, 48.5, 48.6, 48.11_

## タスク71: 外部アプリの認可の土台（要件46・48・51）

- [x] 71.1 接続と認可サーバーの保存データのモデル、権限「外部アプリの接続」を足す
  - 設計のデータモデルどおりに 2 つのモデルを足すマイグレーションを作り、既存の環境にも権限が入るようにする
  - 新しい環境の seed でも同じ権限が入り、システム管理者はワイルドカードで持つ
  - マイグレーションを空の DB と既存のデータのある DB の両方へ適用でき、利用者とアプリの組の一意制約が効くことを統合テストで確かめた状態になる
  - _Depends: 70.2_
  - _Requirements: 46.2, 47.8, 48.7_

- [x] 71.2 (P) ライブラリの依存と、許可するアプリの設定の読み込み・起動時の検証を作る
  - 70.1 で確かめた版を固定して本番の依存に加える
  - 環境変数から許可するアプリ（70.2 で確定した client secret の送信方式を含む）と必須の鍵を読み、形が不正なら起動を止める
  - 許可するアプリが無い環境では認可の窓口を載せないと判定する
  - 開発・試験・CI の環境に試験用の `OAUTH_*` の値を足し、E2E で窓口が載るようにする
  - 本番で HTTPS でない戻り先を拒むことを単体テストで確かめた状態になる
  - _Boundary: ExternalAppClientRegistry_
  - _Depends: 70.2_
  - _Requirements: 46.4, 46.5_

- [x] 71.3 (P) 接続の出来事の監査の種別と画面の表示名を足す
  - 同意・拒否・置き換え・取り消し・失効・再利用の検知・猶予の適用の種別を足す
  - 監査ログの画面に各種別の表示名が出ることを単体テストで確かめた状態になる
  - _Boundary: AuditLogService, 監査ログの表示名_
  - _Depends: 70.2_
  - _Requirements: 51.7_

- [x] 71.4 (P) 再利用の通知の種類と信号、ログの伏せ字を足す
  - 再利用の検知を既存の重複抑止を通して管理者へ通知できるようにする
  - `state`・`code_verifier`・`refresh_token`・`client_secret` がログに現れないことを単体テストで確かめた状態になる
  - _Boundary: AdminNotificationService, SecurityAnomalyMonitor, ログの伏せ字_
  - _Depends: 70.2_
  - _Requirements: 48.8, 51.9_

**タスク71の記録（2026-11-23）**:
- 71.1: migration `20261123000000_external_app_connections` で 2 つの表と権限 `external_app:connect` を足した。`scopes` の `read` 必須は Prisma で書けないため CHECK 制約で守る。Prisma の配列の列は NULL を許し、NULL は `ANY` の比較を素通りするので、`IS NOT NULL` も条件に含めた。`oauth_store_records.grant_id` は接続より先に作られる行があるため外部キーを持たず、孤立した行の片付けは後続のタスクで確かめる。単体 8,014 件・統合 1,809 件が緑。反実仮想: 一意索引と CHECK 制約を落とすと新しい統合テストの 5 件が赤になる
- 71.2: `oidc-provider` 9.15.1 を版固定で足し、`backend/src/oauth/client-registry.ts` の検証を `validateEnv` から呼ぶ。鍵を含むため env のスキーマには載せず、エラーの文にも値を出さない。HTTP と試験用の値を許すのは `NODE_ENV` が `development`・`test` のときだけで、未設定や未知の値は本番と同じに扱う。compose と ci.yml の試験用の鍵は SHA-256 の指紋で本番では拒むので、**試験用の値を変えるときは指紋も更新する**。単体 8,111 件・統合 1,809 件が緑。E2E は未実行で、窓口の搭載はタスク73が持つ。**タスク73への申し送り**: x25519・`key_ops=[decrypt]` など署名に使えない鍵はこの検証を通り、プロバイダの構築時に例外になるので、構築の失敗で起動を止めることを保つ
- 71.3: 監査の種別は design.md の `ConnectionAuditEvent.kind` の 6 種別（`CONSENT_GRANTED`・`CONSENT_DENIED`・`CONNECTION_REPLACED`・`CONNECTION_ENDED`・`TOKEN_REUSE_DETECTED`・`REFRESH_GRACE_APPLIED`）とし、取り消しと失効は `CONNECTION_ENDED` に `ConnectionEndReason` を付けて区別する。`audit_logs.action` は文字列の列なので migration は要らない。frontend 単体 13,575 件・backend 単体 8,118 件・統合 1,809 件が緑。出来事の記録と `docs/architecture/security-design.md` の種別の分類への追記はタスク72 以降で行う
- 71.4: 信号 `external_app_token_reuse` は 1 件で通知し、抑止は利用者ごとに 30 分、利用者不明は共有の鍵で 30 分（抑止中の件数を次の通知に示す）、閾値（43.7）と総数の上限（43.9）の対象外とした（2026-11-23 の利用者の判断。要件51.9 を改訂）。送信の失敗では全信号で抑止の鍵と通知の枠を戻す。ログの伏せ字は URL・自由な文・構造化ログ・エラーの直列化・Sentry に広げ、pino-http が err のシリアライザーを置き換えて伏せ字を迂回する経路と、9MB の本文で伏せ字が例外を投げてログが失われる経路を塞いだ。単体 8,321 件・統合 1,813 件が緑。**タスク72.3 への申し送り**: `handleReuse` は接続の条件付き消去の勝者だけが `observeSecurityAnomaly({ signal: 'external_app_token_reuse', sourceIp, userId })` を呼び、各検知を監査に残す。**タスク73 への申し送り**: `ctx.oidc.params` などを丸ごとログに渡さない。`/oauth/revoke` や `id_token` を有効にするなら先に伏せ字を足す。**別件（未対応）**: `token.service.ts` の `initializeKeys` は壊れた `JWT_PRIVATE_KEY` の `JSON.parse` の文を記録するので、鍵の先頭の断片が起動時のログに出うる

## タスク72: 接続の管理（要件47〜51）

- [x] 72.1 接続の作成・置き換え・有効性の判定を作る
  - 同じ利用者とアプリの再度の同意で接続を置き換え、置き換え前のトークンの行を同じトランザクションで消し、置き換えを監査に残す
  - 未使用 30 日と同意から 90 日を過ぎた接続は、有効性の判定の中で理由つきで終了する。期限切れの終了の持ち主はこの判定である。判定は任意の送信元を受け取り、期限切れの監査に記録する
  - 利用の記録は 1 分に 1 回までとし、最終ログインは更新しない
  - 期限の境界、置き換えの結果、監査の記録を統合テストで確かめた状態になる
  - _Depends: 71.1, 71.3_
  - _Requirements: 47.8, 48.2, 48.3, 48.10, 51.7_

- [x] 72.2 本人と管理者の一覧と取り消しを作る
  - 本人の一覧、全利用者の一覧（利用者とアプリの絞り込み、ページの切り替え）を返す
  - 取り消しは接続と全トークンの行の消去と監査を同じトランザクションで処理する。トランザクションの中の行の消去は接続の管理が持ち、保存アダプターを経由しない
  - 他の利用者の接続を本人の取り消しで指定すると、存在を明かさずに拒むことを統合テストで確かめた状態になる
  - _Requirements: 49.1, 49.4, 49.5, 49.6, 49.7, 49.8, 51.7_

- [x] 72.3 利用者単位の失効と再利用の処理を作る
  - 呼び出し元のトランザクションの中で理由つきで全接続を失効し、監査を残す
  - 現在の DB の値から権限を失った利用者の接続を失効する（ワイルドカードの権限を含む）
  - 再利用の検知で接続を終了し、監査と管理者への通知を行う
  - 接続の条件付きの消去に成功した 1 件だけが監査と通知を行い、同じ Grant への同時・再度の呼び出しでは重複しないことを並行のテストで確かめ、監査に送信元 IP が残る
  - 呼び出し元のトランザクションを戻すと失効も戻ることを統合テストで確かめた状態になる
  - _Depends: 71.4_
  - _Requirements: 48.6, 50.1, 50.2, 50.3, 50.4, 51.7, 51.9_

**タスク72の記録（2026-11-23）**:
- 72.1: `ExternalAppConnectionService` の `createOrReplace`・`assertActive`・`touch`・`recordEvent` を作った。期限は到達した時刻を含めて切れとし、両方を過ぎたら `ABSOLUTE_EXPIRED`。接続の終了は private の `deleteConnectionAndGrantRows` に集約し、Grant の行を `FOR UPDATE` でロックしてから接続を条件付きで消し、消せたときだけ別の文で保存データの行を消す（READ COMMITTED が前提。1 文の削除では競合で保存されたトークンの行が 10/10 で残った）。単体 8,321 件・統合 1,845 件が緑。**申し送り**: 72.2・72.3 の終了はこの処理を通す。73.1 は Grant 自身の行に `grant_id` を必ず入れる（欠けるとロックが無言で効かない）。73.3 はトークンの行の更新でも先に Grant の行をロックする（順序が逆だとデッドロックしうる）。74.2 は `CONSENT_GRANTED`・`CONSENT_DENIED` を `recordEvent` で同じトランザクションに記録し、READ COMMITTED で呼ぶ。75.1 は Grant の行のロック待ちの期限切れの例外を 401 でなく 5xx として扱うかを決める。**利用者の判断事項**: 監査の画面は `metadata`（アプリ・範囲・理由・IP）を表示しない
- 72.2: `listOwn`・`listAll`・`revokeOwn`・`revokeByAdmin` を作った。他の利用者の接続・存在しない ID・不正な形の ID は同じ `NOT_FOUND` を返す。画面に返す `expiresAt` は実際に切れる時刻（DB の同意 + 90 日と、最終利用または同意 + 30 日の早い方）で、DB の `expires_at` は同意 + 90 日のまま。許可の一覧から外れたアプリの `appName` は client ID を返す。期限切れで未終了の接続は定期処理（76.4）まで一覧に残り、過去の期限が表示される。単体 8,321 件・統合 1,873 件が緑。**申し送り**: 77.1 は `CONNECTION_LIST_MAX_LIMIT`・`CONNECTION_LIST_MAX_OFFSET` を zod で検証して 400 にし、既定の limit 20 を経路で与える（範囲外は `listAll` が `RangeError`）。72.3 は実行者なしの処理のため `AuditActor.userId` を null 可に広げるかを決める。74・78.1 は同意画面で未使用 30 日と同意から 90 日の 2 つの期限の伝え方を確かめる（`createOrReplace` の戻り値は新しい接続で同意 + 30 日）
- 72.3: `revokeAllForUser`・`revokeForUsersWithoutPermission`・`handleReuse` を作った。失効と同時に進んだ同意の接続が残る競合を実 DB で再現し、失効の世代 `users.external_app_revocation_generation`（migration `20261124000000_external_app_revocation_generation`）と利用者単位の共有・排他の取引ロックで塞いだ（2026-11-24 の利用者の判断）。ロックの順序は users の行 → 利用者 → 利用者とアプリ → Grant の行 → 接続の行。接続の無い Grant の再利用は payload の `accountId`・`clientId` を検証して監査と通知に使う。単体 8,321 件・統合 1,928 件が緑。**申し送り**: 73.1 は Grant の payload に `accountId`・`clientId` を保つ。74.2 は世代を権限と状態の確認より前に読み、`ConnectionRevocationConflictError` を捕まえて接続のし直しを促す。76.1 はアクセストークンの世代も進める。76.3 は権限の判定を Grant の行のロックより先に行い、`'ALL'` を避けて影響する利用者を渡すか `timeout` を明示する（既定の 5 秒に約 2,700 接続で届く）。同じトランザクションで `createOrReplace` の後に失効を呼ばない（共有から排他への昇格でデッドロックしうる）

## タスク73: 認可サーバー（要件46〜48）

- [x] 73.1 値を復元できない形で保存するアダプターを作る
  - アクセストークン・リフレッシュトークン・認可コードのキーを HMAC にし、本体からトークンの値を除いて保存する
  - 読み出しで認可サーバーが必要とする形へ戻す
  - ライブラリからの Grant の失効の呼び出しは、注入された再利用の処理へ渡す。アダプターは接続のサービスを参照しない
  - DB の行にトークンの値が現れないことを統合テストで確かめた状態になる
  - _Depends: 71.1_
  - _Requirements: 48.7, 48.8_

- [x] 73.2 認可サーバーの設定を作り、Express へ載せる
  - 発行者を設定値に固定して Host と転送ヘッダーを置き換え、`provider.proxy` を有効にし、https の構成で手続きの Cookie に `Secure` が付き、偽の Host が窓口の URL に使われないことを確かめる
  - 認可と再開の要求から認可サーバーのセッションの Cookie を外し、同じブラウザで別の利用者が同意しても認可コードが返ることを確かめる
  - 許可するアプリだけを受け付け、自己登録・開発用の画面・イントロスペクション・トークンの失効の窓口を無効にする
  - PKCE S256 を必須とし、認可コード 10 分・アクセストークン 15 分・回転するリフレッシュトークンと、同意から 90 日を延ばさない期限を設定する。許可したアプリには `offline_access` なしでリフレッシュトークンを発行する
  - 既存のセッションと Grant があっても、その申し込みの同意の結果を持たない要求は必ず同意の手続きへ戻す設定を入れ、同意の後の再開では再び戻さない
  - 要求の送信元を文脈に置き、接続の管理の再利用の処理と猶予の監査の処理を保存アダプターへ注入する
  - クライアントへ 70.2 で確定した認証方式と `authorization_code`・`refresh_token` を登録する
  - リソース指定を `OAUTH_RESOURCE_URL` だけに限り、アクセストークンを不透明な形式にし、`resource` を省いた要求の扱いを 70.2 の観測に合わせて定める
  - 実在する有効な利用者だけを返すアカウントの解決を設定し、無効な利用者のトークンの発行と更新が `invalid_grant` になることを確かめる
  - 本文の解析より前に載せ、再開の経路を含む担当の経路だけを扱い、既存の API の応答を変えない
  - 不正なアプリと戻り先では遷移せず、要求の値を反映しないエラー画面を返すことを統合テストで確かめた状態になる
  - _Depends: 71.2, 72.3, 73.1_
  - _Requirements: 46.1, 46.4, 46.5, 46.6, 47.2, 47.9, 48.1, 48.4, 48.5, 48.8, 48.9_

- [x] 73.3 使用済みの値の再提示をアダプターで検知する
  - 使用済みの認可コードとリフレッシュトークンを、期限切れの判定や検証値の照合より先に再利用として扱う
  - 消費を原子的に行う。認可コードの競合に負けた側と、リフレッシュトークンの競合のうち猶予に当たらない側は再利用として接続を失効し、猶予に当たるリフレッシュトークンの競合は接続を保つ
  - Grant に属するトークンの行は、同じトランザクションで Grant の行をロックして存在を確かめたときだけ保存し、接続の失効も同じ行をロックして行う
  - リフレッシュトークンが置き換えから 30 秒以内で後継が未使用なら、接続を保って新しいトークンを発行し、未使用の後継を置き換え済みにして、その後継を指していた同じ Grant の全ての行の後継を新しいトークンへ付け替え、猶予の適用を監査に残す
  - 消費の後に新しいトークンの保存が失敗した場合に、消費を戻すか接続を失効するかを実装で定め、統合テストで確かめる
  - 応答を失った後の再試行、同じトークンの 2 回目の再試行、再試行が連鎖した場面で接続が保たれ、後継が本当に使われた場面では失効し、30 秒の後・後継の使用後・届かなかった後継の 30 秒後の提示・client secret の誤りの各場面が要件どおりになることを統合テストで確かめる
  - 認可コードの再提示（期限切れ後・検証値の誤り・同時要求）と、猶予に当たらないリフレッシュトークンの再提示で接続が終わり、`invalid_grant` が返り、実 DB の真の競合でも失効の後にトークンの行が残らないことを統合テストで確かめた状態になる
  - _Depends: 73.2_
  - _Requirements: 47.10, 48.6, 48.11, 51.7_

- [x] 73.4 公開オリジンから認可の経路へ届くようにする
  - nginx で `/oauth/` と認可サーバーのメタデータを backend へ中継する
  - 既存の `/.well-known/jwks.json` の扱いと SPA の配信を変えない
  - 試験用の nginx 経由でメタデータの発行者とエンドポイントが公開オリジンになることを確かめた状態になる
  - _Requirements: 46.1_

- [x] 73.5 認可の窓口に送信元 IP ごとの回数制限を掛ける
  - `/oauth/authorize`（再開を含む）と `/oauth/token` に、既存の回数制限の仕組みで上限を掛け、超えたら 429 と再試行までの時間を返して手続きやトークンを作らない
  - 上限と集計期間を環境変数で変更でき、本番では無効化の設定を無視する。送信元は `TRUST_PROXY_HOPS` の判定を使い、偽の転送ヘッダーで回避できない
  - 設定が無い環境では窓口と同じく何も載せず、既存の API の回数制限を変えないことを統合テストで確かめた状態になる
  - _Depends: 73.2_
  - _Requirements: 51.10_

**タスク73の記録（2026-11-24）**:
- 73.1: `backend/src/oauth/store-adapter.ts` を作った。AccessToken・RefreshToken・AuthorizationCode のキーは `種別:HMAC-SHA-256(値)` で、本体から `jti` を除いて保存する。ライブラリは再利用時に `refreshToken.destroy()` と Grant の失効を同時に呼ぶので、失効は進行中の処理を全モデルで共有し、Grant の `destroy` はその完了を待つ。`destroy` は使用済みの RefreshToken・AuthorizationCode の行を消さない（消すと再利用の処理の失敗後に再提示で失効できず、後継が使い続けられた）。単体 8,355 件・統合 1,937 件が緑。**73.2 の義務**: `OAUTH_COOKIE_KEYS` を `cookies.keys` へ渡す。認可と再開の要求から `_session` と `_session.sig` を外す。`end_session`・revocation・デバイスフローを載せない（Session の行と Interaction の `session.cookie` は Cookie の値を平文で持つが、署名の鍵が無いと有効な Cookie を作れない）。`getRequestSource` を要求の文脈から渡す。**73.3 の義務**: `consume` の暫定の例外を再利用と猶予の判定に置き換える。ライブラリは `consumed` の判定より先に期限や Grant を検証するので、`find` の時点で検知する。トークンの `upsert` を Grant の行のロックと同じトランザクションへ入れる。猶予の「置き換えの日時と後継」は `payload` に HMAC の ID で持つ。**76.4 の義務**: 期限切れの行の片付けで、接続が存続している使用済みの行を残し、接続の無い Grant の孤立した行を消す
- 73.2: `backend/src/oauth/provider.ts`・`request-context.ts` を作り、本文の解析と CORS より前に載せた。設定が無ければ何も載せず、構築の失敗で起動を止める。ライブラリは Basic と post を同じ方式として受けるので、`/oauth/token` の `Authorization` は搭載層で 401 にする。認可要求の `resource` の省略は `invalid_target`。Interaction と Session の期限は 600 秒。単体 8,388 件・統合 2,002 件が緑。**73.3 への申し送り**: ライブラリは `resource` の検証より前に認可コードを消費するので、誤った `resource` の後の正しい再試行で接続を失効させるかを決めてテストする。`onRefreshGraceApplied` を呼ぶ。**74 への申し送り**: Grant を接続の `consentedAt` より前に作る。`scope=write` だけの要求に `read` で同意すると交換が `invalid_grant` になるので、`scope` の省略と未知の範囲を含めて要求の範囲の扱いを定める。Interaction の 600 秒が 2FA を含む同意に足りるかを確かめる。**75 への申し送り**: `assertActive` で接続の期限を必ず確かめる。**運用**: 本番で `DEBUG=oidc-provider:*` を設定しない（`state` などが標準エラーへ出る）
- 73.3: 使用済みの値を `find` で期限や PKCE より先に検知する。判定はクライアント認証の後で、認証したアプリが行の持ち主のときだけ行うので、誤った secret や別のアプリでは失効も猶予も起きない。リフレッシュトークンの消費は後継の `upsert` と同じトランザクションの条件付き更新で、保存の失敗で消費も戻る。トークンの行は Grant の行のロックの中でだけ書く。誤った `resource` は消費の前に `invalid_target` で拒み、コードは未使用のまま残る。猶予は経過 30 秒ちょうどまでで、時計のずれは 5 秒まで許す（それより未来の置き換えの日時は再利用）。単体 8,392 件・統合 2,039 件が緑。**既知の動作**: 認可コードの交換の一時的な DB 障害の後に同じコードを再提示すると接続が終わる（安全側で、再度の同意で復旧する）。インスタンス間の時計のずれが 5 秒を超えると正規の再試行も再利用になるので、運用は時刻同期を前提とする。2 者が互いに 30 秒以内に更新を続ける間は再利用として検知されない（要件48.11 の再試行の連鎖の動作）
- 73.4: nginx で `/oauth/` と `/.well-known/oauth-authorization-server` だけを backend へ中継する。`/oauth/` は `$request_uri` のパスの `..` と `%` を 400 にし、本文の上限は 64k。`client_max_body_size` は共通設定から `/api/`・`/csrf-token`（120m）へ移した。`/.well-known/jwks.json` と SPA の配信は変えていない。実 nginx の E2E 15 件と見出しの 5 件が緑。**74 への申し送り**: `/oauth/interaction/:uid` の API は `pinToIssuer` を通らないので `X-Forwarded-Host` を URL の組み立てに使わない（nginx で消すことも検討する）。トークンの成功応答の `Cache-Control: no-store` を E2E で確かめる。**別件（未対応）**: 既存の `/api/` と `/csrf-token` はパスの混同があり、`/docs/../api/x` が backend の Swagger UI の HTML に届く。Swagger は `NODE_ENV` が development・test のときだけ載る。staging の実際の値は未確認
- 73.5: `backend/src/oauth/rate-limit.ts` で認可とトークンを別の枠で数える（既定は毎分 60 回・300 回）。トークンの 429 は `temporarily_unavailable` と `Retry-After` で返し、接続の破棄を促さない。既存の `RedisRateLimitStore` は `pexpire` の一度の失敗でキーが期限なしで残り、送信元が恒久的に 429 になっていたので、`INCR` と期限の設定を Lua にして、残ったキーも回復するようにした（全ての制限に効く）。単体 8,413 件・統合 2,065 件が緑。**配備時の確認**: 本番の Redis で `EVAL` が使えること（拒まれるとインスタンスごとのメモリで数える）。`TRUST_PROXY_HOPS` が実際の段数に合うこと。Claude が 429 の `temporarily_unavailable` をどう扱うか（未確認）。**別件（未対応・利用者の判断）**: Redis が接続を保ったまま応答しなくなると、認可の窓口とログインの応答が返らない（`commandTimeout` が無い）

## タスク74: 同意（要件46・47）

- [x] 74.1 2FA の検証と失敗の計数を、ログインと同意の共通部品に切り出す
  - コードの照合・失敗の計数・ロック・監査だけを切り出し、資格の消費と最終ログインの更新はログインに残す
  - 既存のログイン・2FA・ロックの試験が変更なしで通る状態になる
  - _Requirements: 47.2, 47.3_

- [x] 74.2 同意の手続きを作る
  - 同意の手続きの開始時に、権限と利用者の状態の確認**より前に**利用者の失効の世代を読んで申し込みに結び付け（後に読むと、確認の直後に権限を失っても新しい世代で一致してしまう）、確定時に `createOrReplace` の `expectedRevocationGeneration` へ渡す。世代が違えば接続を作らず、アプリから接続し直すよう促す（design.md の失効の世代。2026-11-24 の利用者の判断）
  - 申し込みの内容の取得、権限と制限中の状態の確認、同意専用の 2FA の通過の印の発行と消費、同意、拒否を扱う
  - 通過の印は申し込みと利用者に結び付け、5 分で切れ、ログインには使えない
  - 再度の同意では既存の Grant を再利用せず新しい Grant を作り、置き換えでは前の Grant とそのトークンの行だけを消す
  - 同意した範囲を Grant のリソース側へ付与し、外した範囲は拒否として記録する。`offline_access` が要求されていれば利用者の選択肢に出さず付与する
  - Grant の保存の後に接続の作成と監査を同じトランザクションで行い、失敗したら保存した Grant を消してエラーを返す。拒否も監査に残す
  - 同意でコードが返り、拒否では接続もトークンも作られず、途中の失敗で Grant が残らないことを統合テストで確かめた状態になる
  - _Depends: 72.1, 73.2_
  - _Requirements: 46.2, 46.3, 46.7, 47.1, 47.2, 47.4, 47.6, 47.7, 47.8, 51.7_

- [x] 74.3 同意の API を作る
  - 同意の URL から画面へ転送する経路（認証なし、`uid` の形を検証）と、その下の API を設ける
  - API は画面用のアクセストークンと手続きの Cookie を要し、状態を変える経路に CSRF の検証を掛け、2FA の経路に既存の試行制限を掛ける
  - 権限なし・制限中・2FA の失敗・期限切れの各応答が設計どおりであることを統合テストで確かめた状態になる
  - _Requirements: 46.2, 46.7, 47.3, 47.11_

**タスク74の記録（2026-11-24）**:
- 74.1: `SecondFactorVerifier`（`second-factor-verifier.service.ts`）と `auth-audit-recorder.ts` へ、コードの照合・失敗の計数・ロック・監査を切り出した。TOTP のステップとバックアップコードは照合と同時に使用済みになるので、ログインと同意をまたいで二度通らない。ログインの challenge の消費・`lastLoginAt`・トークン発行は AuthService に残した。同意の成功は失敗回数を 0 に戻す（ロックは解除しない。要件27A.4 の「5回連続」）。ログインは 33 場面の新旧比較で一致し、既存のテストファイルは変更していない。単体 8,443 件・統合 2,073 件が緑。**74.2 への申し送り**: 同意は `verify` だけを使う（`verifyLoadedUser` は login 専用）。`verify` の DB の例外を 503 などへ写す。2FA 未設定の利用者が `verify` に届くと失敗を数えるので、先に状態を確かめる。照合の後に同意が失敗してもコードは戻らない
- 74.2: `ConsentInteractionService`（`oauth-consent.service.ts`）を作った。失効の世代は `getInteraction` だけがサーバー側で結び付け、`verifySecondFactor` は読むだけで、無ければ `RECONNECT_REQUIRED`。通過の印は申し込みと利用者に結び付け、5 分・1 回限り。申し込みの結果は `withInteractionTransaction` で接続・監査と同じトランザクションに書くので、接続の無いコードと監査の無い拒否は出ない。`scope=write` だけと省略は `READ_SCOPE_REQUIRED` で広げず、未知の範囲は付与しない。実際の申し込みは Session の Cookie を外すので prompt `login` で届く。単体 8,443 件・統合 2,126 件が緑。**74.3 への申し送り**: `ConsentError` の 10 種を応答へ写す。**76.3 への申し送り**: 世代を進めるまで、確定時の確認の直後に権限を失う競合は塞がらない。**76.4 への申し送り**: Grant の消去も失敗した場合の孤立した Grant の行が消えることを統合テストで確かめる。**78.1 への申し送り**: 同意の送信中は二重の送信と遷移を防ぐ。Interaction の 600 秒が実際の操作に足りるかを実画面で確かめる。**配備時の確認**: 本番の Redis が 6.2 以上（`GETDEL`）であること
- 74.3: `external-app.routes.ts` に `GET /oauth/interaction/:uid`（認証なし、43 文字の uid を検証して `/connect/consent/:uid` へ相対で転送）と、details・second-factor・approve・deny の API を作った。全体の `express.json` より前に載せ、認証と CSRF の後に 1kb の上限で本文を読む。OAuth が未設定なら載せない。2FA の経路は既存の `twoFactorVerify` の試行制限を使う。`redirectTo` は発行者の設定から作る。実 nginx 経由で Cookie・CSRF・2FA の制限・同意と拒否を確かめた。単体 8,443 件・統合 2,192 件が緑。**78 への申し送り**: 2FA のロックは 403（ログインは 429）。`vite.config.ts` に `/oauth` の中継が無いので、開発サーバーでの確認では足す。HTTPS での `Secure` Cookie は staging で確かめる。**79.4 への申し送り**: `.kiro/steering/tech.md` のテストの木の列挙に `unit/oauth/` を足す（71.2 で追加したディレクトリ。`check:steering-test-tree` が pre-push と CI で落ちる）。`backend/docs/api-spec.json` を更新する。**配備時の確認**: `FRONTEND_URL` と `OAUTH_ISSUER` が同じ公開オリジンであること（違うと CSRF の Origin 検証で同意の POST がすべて 403 になる）

## タスク75: 外部アプリ用トークンの検証（要件33・48・51）

- [x] 75.1 外部アプリ用トークンの検証の入口を作る
  - トークン、想定利用者、接続、利用者の状態、権限のすべてを確かめて主体を返す
  - 要求の送信元を受け取って接続の有効性の判定へ渡し、期限を過ぎた接続には 401 を返す
  - 検証の成功で利用を記録し、記録が 1 分に 1 回に抑えられる
  - 各不成立の場面で 401 になり、画面用トークンも 401 になり、要求の中で期限切れになった接続の監査に送信元 IP が残ることを統合テストで確かめた状態になる
  - _Depends: 72.1, 73.2_
  - _Requirements: 33.3, 48.2, 48.3, 48.9, 51.1, 51.3, 51.7_

- [x] 75.2 窓口に掛ける認証・範囲の確認・回数制限を作る
  - 要求の送信元 IP とユーザーエージェントを検証へ渡す
  - 401 と 403 に設計どおりの `WWW-Authenticate` を返す
  - 利用者の全接続を合算して 1 分 120 回で 429 と再試行までの時間を返し、回数と期間は環境ごとに変更でき、本番では無効化できない
  - 業務データを返さない確認用の窓口で、読み取りだけの接続の書き込みが 403 になることを統合テストで確かめた状態になる
  - _Requirements: 33.3, 51.1, 51.2, 51.3, 51.4, 51.5, 51.6_

- [x] 75.3 画面用 API が外部アプリ用トークンを拒むことを確かめる
  - 画面用の保護された API に外部アプリ用のアクセストークンとリフレッシュトークンを提示すると 401 になることを統合テストで確かめた状態になる
  - 既存の画面用トークンの検証を変えていない
  - _Depends: 73.2_
  - _Requirements: 33.1, 33.3_

**タスク75の記録（2026-11-24）**:
- 75.1: `ExternalAppTokenVerifier.verify(bearerToken, now, source)` を作った。保存アダプター経由の `AccessToken.find` で読み、種別・期限・想定利用者（`OAUTH_RESOURCE_URL` と完全一致）・許可するアプリ・接続（`assertActive` に送信元を渡す）・利用者の有効性・制限中でないこと・`external_app:connect` を確かめる。権限は RBAC のキャッシュでなく DB の現在の値を同じ照合の規則で判定する（design.md の依存の表記も改めた）。範囲はトークンと接続の共通部分で `read` が必須。取り消しとの競合は `confirmNotEnded`（接続の行の `FOR KEY SHARE`）で待つ。不成立はすべて 401 `INVALID_TOKEN`。単体 8,443 件・統合 2,224 件が緑。**75.2 への申し送り**: DB の失敗の `ExternalAppTokenVerificationError` を 5xx に写す（401 にすると外部アプリが正常な接続を捨てる）。OAuth が未設定で検証が無い環境の扱いを決める。**79.1 への申し送り**: 接続とトークンの clientId の食い違い、再度の同意の後に古いアクセストークンが 401 になることのテストを足す
- 75.2: `external-app-auth.middleware.ts` を作った。経路は `externalAppAuth.protect('read'|'write')` で範囲を必ず明示し、主体は WeakMap に置いて `getExternalAppPrincipal(req)` でだけ読む（画面用の `req.user` とは混ざらない）。401 は `Bearer resource_metadata="…", scope="read write"`（トークンを提示したときだけ `error="invalid_token"`）、403 は `insufficient_scope`、検証の基盤の失敗は 503。利用者ごとの回数制限は `rl:external-app:user:<userId>` で全接続を合算し（既定 1 分 120 回、`EXTERNAL_APP_RATE_LIMIT_MAX`・`_WINDOW_MS`）、認証の失敗は数えない。確認用の窓口 `/oauth/resource/whoami`（read）と `/write-access`（write）は業務データを返さない。単体 8,500 件・統合 2,249 件が緑。**claude-connector への申し送り**: `resource_metadata` の `/.well-known/oauth-protected-resource/<path>` の窓口と nginx の中継を足す。POST の窓口を足すときは本文の解析の順に注意する（この経路は全体の `express.json` より前に載る）。403 の `scope` を必要な範囲だけにするかを見直す。`/oauth/resource/*` に送信元 IP ごとの緩い制限を検討する。制限の超過の観測は `req.user` を読むので userId が null になる
- 75.3: 本番のコードは変えず、統合テスト `screen-api-rejects-external-app-tokens.integration.test.ts` で、画面用の資格の読み口（Bearer の `authenticate` とリフレッシュの Cookie）の全てが外部アプリ用のトークンを 401 で拒み、何も作らず変えないことを確かめた。Cookie に置いたアクセストークンは資格として読まれず `MISSING_TOKEN`、本文の refreshToken は読まれず 400。統合 2,257 件が緑。**79.1 への申し送り**: このテストは oidc-provider の `Session` の行を後始末しないので、`afterAll` で消す

## タスク76: 利用者の状態の変化による失効の結線（要件48・50）

- [x] 76.1 パスワードの変更・リセットと全デバイスのログアウトで接続を失効する
  - 同じトランザクションで `users.access_token_generation` を進め、発行済みの画面用アクセストークンを直ちに失効する。利用者の状態のキャッシュをコミット後に無効化し、パスワードを変更した本人の画面の続け方を確かめる（design.md のアクセストークンの即失効。2026-11-24 の利用者の判断）
  - パスワードの変更・リセットの経路から送信元の情報をサービスへ渡し、既存の処理のトランザクションの中で失効する。全デバイスのログアウトは新しいトランザクションを張り、利用者のリフレッシュトークンのロックを最初に取ってから、リフレッシュトークンと接続を失効する
  - `DELETE /api/v1/auth/sessions` も全デバイスのログアウトとして同じ失効と監査の処理を通す
  - パスワードの変更・リセットと全デバイスのログアウトの 2 つの入口のすべてで接続が失効して監査に送信元 IP が残ること、1 端末のログアウトでは接続が残ることを統合テストで確かめた状態になる
  - _Depends: 72.3_
  - _Requirements: 50.1, 50.2, 50.5, 51.7_

- [x] 76.2 アカウントの無効化（自動を含む）と削除で接続を失効する
  - 利用者の削除の経路から送信元の情報をサービスへ渡し、監査を残してから接続を消す
  - 手動の無効化と削除の監査に送信元 IP が残り、要求の無い自動の無効化では IP なしで記録される
  - 手動・自動の無効化と削除の各経路で接続が使えなくなることを統合テストで確かめた状態になる
  - _Depends: 72.3_
  - _Requirements: 50.3, 51.7_

- [x] 76.3 権限の喪失で接続を失効する
  - ロールの解除とロールの権限の解除（一括の置き換えを含む）の経路から送信元の情報をサービスへ渡し、トランザクションの中で判定する
  - 別のロールやワイルドカードで権限が残る利用者の接続は残り、失った利用者の接続だけが切れて監査に送信元 IP が残ることを統合テストで確かめた状態になる
  - _Depends: 72.3_
  - _Requirements: 50.4, 51.7_

- [x] 76.5 管理者の 2FA の再設定で接続を失効する
  - 再設定のトランザクションの中で、理由 `TWO_FACTOR_RESET` で利用者の全接続を失効し、監査に実行者の管理者と送信元 IP を残す
  - 再設定と同時に進んだ同意の接続が残らないことと、トランザクションを戻すと失効も戻ることを統合テストで確かめた状態になる
  - _Depends: 72.3_
  - _Requirements: 50.7, 51.7_

- [x] 76.4 期限切れの接続と許可の一覧から外れたアプリの接続を定期処理で終了する
  - 既存の定期処理の基盤へ登録し、起動時にも許可の一覧を照合する。期限切れは接続の有効性の判定を送信元なしで呼んで終了し、監査の送信元 IP は null になる
  - 許可の一覧から外れたアプリの接続を終了して監査に残す処理は本タスクが持つ。一覧が空で窓口が載らない環境でも照合と定期処理は動き、全接続を終了する
  - 期限切れの保存データを消すときは、接続が存続している使用済みの行を残す
  - 再実行しても結果が変わらないこと、一覧が空の場合の終了、期限切れの使用済みコードが定期処理の後も再利用として検知されることを統合テストで確かめた状態になる
  - _Depends: 71.2, 72.3, 73.3_
  - _Requirements: 48.2, 48.3, 47.10, 48.6, 50.6, 51.7_

**タスク76の記録（2026-11-24）**:
- 76.1: パスワードの変更・リセット（`PASSWORD_CHANGED`）と、`POST /logout-all`・`DELETE /sessions`（`LOGOUT_ALL`）で、同じトランザクションの中で全接続を失効し、`access_token_generation` を進めて発行済みの画面用トークンを直ちに 401 にする（`backend/src/utils/access-token-generation.ts`）。ロックの順序はリフレッシュトークンの取引ロック → users の行 → 失効のロック → Grant の行 → 接続の行で、users の行を先に取るとデッドロックした。画面の `AuthContext.logout` は、失効の直後のログアウトの 401 で再認証のモーダルを出さずにログイン画面へ移る。2 つの全デバイスのログアウトの DB 障害は 500 `INTERNAL_ERROR` に揃えた（`POST /logout-all` は 400 から変更）。親の承認で既存テスト 9 件と E2E `auth-audit-log.spec.ts` の期待値を新しい動作に合わせた（主張は弱めていない）。単体 8,500 件・統合 2,280 件・frontend 13,577 件が緑。**既知の動作（2026-11-24 の利用者の判断で受け入れ）**: パスワード変更の後のログアウトは 401 で `LOGOUT` の監査が残らず、Cookie は次のリフレッシュで消える。**76.5 への申し送り**: `two-factor.service.ts` の `resetUndecryptableByOperatorScript` は users の行の後にリフレッシュトークンの取引ロックを取っていて順序が逆なので揃える
- 76.2: 手動・自動の無効化（`ACCOUNT_DEACTIVATED`）と削除（`ACCOUNT_DELETED`）で、同じトランザクションの中で全接続を失効する。削除は接続がカスケードで監査なしに消える前に、リフレッシュトークンの取引ロック → users の行の `FOR UPDATE` → `revokeAllForUser` → `tx.user.delete` の順で失効と監査を済ませる（`FOR UPDATE` は上限の判定の無い構成で同意とのデッドロックを防ぐ）。自動の無効化は実行者も送信元も null で記録する。画面用トークンの世代は進めない（既存の利用者の状態の照合で直ちに 401 になる）。親の承認で `user-roles.routes.test.ts` の期待値に送信元の引数を足した。単体 8,511 件・統合 2,300 件が緑。**後続への申し送り**: 上限の判定の無い構成では、手動の無効化が users の行の後にリフレッシュトークンの取引ロックを取るので、無効化の取引の最初で `lockUserRefreshTokens` を取るよう揃えると構成によらず順序が一致する
- 76.3: ロールの解除（1 件・一括）とロールの権限の解除（1 件・一括）で、外したロールや権限が `external_app:connect` を包含するとき（`coversExternalAppConnect`。RBAC と同じ照合）だけ、同じトランザクションの中でロックの後の DB の値から権限を失った利用者を判定し、`PERMISSION_LOST` で失効する。渡すのはその利用者かロールの保有者で、`'ALL'` は使わない。権限の解除の取引の上限は 60 秒（親の承認で `auth-transaction-connect-budget.test.ts` の 2 件の期待値に `timeout` を足した）。ロールの解除は紐付けを消す前に users の行を `FOR NO KEY UPDATE` で取る（外すと利用者の削除とデッドロックした）。一括の置き換えの API は無く、サービスの段で送信元を受ける。単体 8,524 件・統合 2,331 件が緑。**後続への申し送り**: `PermissionService.deletePermission` は使用中の確認と削除がトランザクションの外にあるので、経路を足すときは権限の行を `FOR UPDATE` で取るか喪失の判定に通す。`removePermissions` が保有者をロックなしで読むので、同時の割り当てと同意が重なる狭い場面で世代が進まないことがある（トークンは要求ごとの権限の判定で拒まれる）。硬くするなら包含する権限を外すときだけロールの行を最初に `FOR UPDATE` で取る
- 76.5: 管理者の 2FA の再設定（`resetByAdmin`）で、同じトランザクションの中で理由 `TWO_FACTOR_RESET`・実行者の管理者・送信元 IP で全接続を失効する（`ConnectionEndReason` に `TWO_FACTOR_RESET` を足した）。運用者のスクリプト（`resetUndecryptableByOperatorScript`）も、2FA を未登録へ戻す `full` のときだけ実行者・送信元なしで失効する（既存のコードがこのスクリプトを要件34.7 の再設定として扱っており、要件50 の目的に沿うため。要件50.7 の文言は「管理者が」なので、利用者に報告する）。スクリプトのロックの順序を「リフレッシュトークンの取引ロック → users の行」へ直した（逆順は全デバイスのログアウト・パスワード変更・削除と実 DB でデッドロックした）。単体 8,530 件・統合 2,347 件が緑
- 76.4: 定期処理 `external-app-maintenance`（毎時 20 分、`backend/src/jobs/external-app-maintenance.job.ts`）と起動時の照合で、許可の一覧から外れたアプリの接続を `revokeForRemovedClients`（`CLIENT_REMOVED`）で終了し、期限切れの接続を送信元なしの `assertActive` で終了し、期限切れの保存データを消す（接続が存続する Grant の行と使用済みのコード・リフレッシュトークンの行は残す）。接続の無い古い Grant も消す（発行から 1 時間を過ぎたものに限る）。一覧が空なら仕様どおり全接続を終了し、1 件以上終了したら `OAUTH_ALLOWED_CLIENTS` の確認を促す警告を出す（2026-11-24 の利用者の判断）。設定が不正なら何も終了しない。親の承認で `expired-token-cleanup.integration.test.ts` と `scheduled-job-runner.test.ts` のジョブの数の期待値を 7→8 にした。単体 8,546 件・統合 2,368 件が緑。**運用**: 本番で `OAUTH_ALLOWED_CLIENTS` を消すと次の起動で全接続が終わる。ローリング配備で古いインスタンスが毎時の照合を動かすと、足したばかりのアプリの接続を終了しうる

## タスク77: 接続の API と出力記録（要件49・51）

- [x] 77.1 接続の一覧と取り消しの API を作る
  - 本人用と管理者用の経路を設け、管理者用はロール `admin` の確認を掛け、状態を変える経路に CSRF の検証を掛ける
  - 管理者以外が管理者用の経路で 403 になることを統合テストで確かめた状態になる
  - _Depends: 72.2_
  - _Requirements: 49.1, 49.4, 49.5, 49.6, 49.8, 49.9_

- [x] 77.2 外部アプリ経由の出力の記録に外部アプリを残す
  - 記録の入力に外部アプリの欄を足し、API の本文では受け付けない
  - 欄の有無で監査の内容が設計どおりになり、本文に欄を入れた要求が拒まれることを統合テストで確かめた状態になる
  - _Requirements: 51.8_

**タスク77の記録（2026-11-25）**:
- 77.1: 本人用 `GET/DELETE /api/v1/external-app-connections[/:id]` と管理者用 `GET/DELETE /api/v1/admin/external-app-connections[/:id]` を作った。管理者の確認は `require-system-admin.middleware.ts` で DB の `user_roles` のロール `admin` を見る（`*:*` の権限だけでは 403）。拒否は `PERMISSION_CHECK_FAILED`（対象 `Role`/`admin`）で監査する。2 本の DELETE に CSRF を掛け、送信元 IP と UA を渡す。不正な形の `:id` も 404。OAuth が未設定でも載せる（既存の接続を確かめて止められるように）。制限中の利用者（要件34.2）は 4 経路とも 403。単体 8,551 件・統合 2,406 件が緑。**79.4 への申し送り**: design.md の ExternalAppRoutes の表のエラー欄に、管理者用の GET の 400 と DELETE の CSRF の 403 を足す
- 77.2: `ExportRecordInput` に任意の `externalClientId` を足し、値があるときだけ `DATA_EXPORTED` の metadata に残す（設計どおり）。`POST /api/v1/audit-logs/exports` は既存の strict な検証で本文の欄を 400 で拒み、経路も検証した 4 つの欄だけから入力を組む。異常の検知は従来どおり利用者ごとに数える。単体 8,552 件・統合 2,410 件が緑。**claude-connector への申し送り**: 外部アプリの窓口の出力で `getExternalAppPrincipal(req).clientId` を渡す統合テストを足す。範囲外の案件の拒否（`PROJECT_SCOPE_DENIED`）に client ID を残すかは利用者の判断の候補

## タスク78: 画面（要件46・47・49）

- [x] 78.1 同意の画面を作る
  - パスワード変更・2FA 登録を求められている利用者には、拒否の操作を出さず「設定を済ませてからアプリで接続し直してください」と案内する（要件34.2 に例外を作らない。2026-11-24 の利用者の判断）
  - 2FA の入力欄に「ログインで使ったコードは使えません。次のコードをお待ちください」と常に示す（ログイン直後の同じコードは再利用として拒まれ、失敗に数えられる。2026-11-24 の利用者の判断）
  - 状態を変える要求へ CSRF トークンを付け、不一致のときに一度取り直す公開の手段を API クライアントに足す
  - 外部アプリの API クライアントと経路を足し、未ログインならログインして同じ画面へ戻る
  - アプリ名・戻り先のホスト名・利用者・範囲・期限を表示し、読み取りは外せず、書き込みは既定で未選択とする
  - 2FA・同意・拒否の後に応答の URL へ全ページで遷移し、権限なしと期限切れの案内を出すことをコンポーネントテストで確かめた状態になる
  - _Depends: 74.3_
  - _Requirements: 46.3, 47.1, 47.4, 47.5, 47.11_

- [x] 78.2 連携中のアプリの画面を作る
  - プロフィールからの導線、一覧、接続が無いときの表示、確認のダイアログつきの取り消しを持ち、取り消しは 78.1 の CSRF の手段を使う
  - 取り消しの後に一覧から消えることをコンポーネントテストで確かめた状態になる
  - _Depends: 77.1, 78.1_
  - _Requirements: 49.1, 49.2, 49.3_

- [x] 78.3 接続の管理画面を作る
  - 全利用者の一覧、利用者とアプリの絞り込み、ページの切り替え、取り消しを持ち、既存の管理者ルートと同じ保護を掛け、取り消しは 78.1 の CSRF の手段を使う
  - 絞り込みと取り消しの結果をコンポーネントテストで確かめた状態になる
  - _Depends: 77.1, 78.1_
  - _Requirements: 49.6, 49.7, 49.8_

**タスク78の記録（2026-11-25）**:
- 78.1: `/connect/consent/:uid` に同意の画面（`OAuthConsentPage.tsx`）を置いた。API クライアントに公開の `apiClient.sendWithCsrf(method, path, body?)` を足した（CSRF の不一致 `CSRF_TOKEN_INVALID`・`CSRF_TOKEN_MISSING` のときだけ 1 回取り直して 1 回送り直し、5xx と通信の失敗では送り直さない）。同意・拒否の後は `window.location.assign` で `redirectTo` へ移る。制限中の利用者には `ProtectedRoute allowRestrictedUser`（この経路だけ）で理由と設定の画面への導線だけを示す（利用者の判断 2026-11-25 で要件34.3・37.7 に例外を追記）。開発サーバーにだけ `/oauth/` の中継（`OAUTH_DEV_PROXY_TARGET`）を足した。独立レビューで 1 回差し戻し（2FA の段階で拒否が失敗すると何も出なかった。拒否の経路のテストが無かった）、直して承認。frontend 13,646 件・Storybook 879 件が緑。**78.2 への申し送り**: 2FA の段階で失敗の案内が出ている間にコードを送ると、`beginAction` が `actionError` を消してフォーカスが元の案内へ移る。フォーカスを移すのを新しい案内が出たときに限るよう直す。**79.1 への申し送り**: 実際の開発環境での `/oauth/` の中継と、Interaction の 600 秒が実際の操作に足りるかを確かめる
- 78.2: `/connected-apps` に連携中のアプリの画面（`ConnectedAppsPage.tsx`）を置き、プロフィールのセキュリティ設定から導線を足した。本人の一覧の API は全件を返す（接続は利用者とアプリの組で一意）ので、ページの切り替えは付けない。期限は API の実際の終了日時を示し、30 日・90 日は説明の文だけに使う。取り消しは確認のダイアログの後に `sendWithCsrf` で送り、404 は一覧を読み直して「すでに終了していました」と知らせる。78.1 の申し送りのフォーカスの不具合も直した（新しい案内が出たときだけ移す）。frontend 13,668 件が緑。**78.3 への申し送り**（78.2 の画面にも同じ直しを入れる）: 一覧の読み直しと取り消しが並ぶと古い GET の応答で取り消した行が戻りうるので、世代の番号で古い応答を捨てる。読み直しが失敗したときに「一覧を更新しました」の知らせを残さない。取り消しの送信中と失敗の後にフォーカスが body へ落ちるので、失敗の案内（`tabIndex={-1}`）へ移す。一覧の「再試行」の後も同じ
- 78.3: `/admin/external-app-connections` に接続の管理画面（`AdminExternalAppConnectionsPage.tsx`）を置き、既存の管理者ルート（`ProtectedRoute requiredRole="admin"`）と管理メニューに足した。API が 403 を返せば画面の中で権限なしを示す。利用者の絞り込みは `GET /api/v1/users` の選択肢から選び、読めなければ UUID の入力（小文字にそろえて送る。親がレビューの提案から直した）にする。アプリの絞り込みは client ID の入力で、backend と同じ形を確かめる。URL のクエリには残さない（既存の管理画面と同じ）。78.2 の申し送り（古い応答を捨てる・読み直しの成功のときだけ知らせる・失敗の案内へフォーカス）を 2 つの画面に入れた。操作の範囲の表示は `utils/external-app-scopes.ts` で共有する。frontend 13,702 件・Storybook 879 件が緑。**残した提案**: 利用者の ID の入力に切り替わったとき、ID をどこで調べるかを案内に書く

## タスク79: 総合検証（要件33.1・33.3・46〜51）

- [x] 79.1 認可コードフロー全体を実 DB で確かめる
  - 許可されたアプリの申し込みからトークンの取得・更新・取り消しまでを通す
  - 同じブラウザの 2 回目の申し込みが 2FA と同意へ戻り、完了後は前のトークンが使えず新しいトークンが使えることを確かめる
  - 同じブラウザで別の利用者が同意すると、その利用者の接続とトークンが作られ、前の利用者の接続は残ることを確かめる
  - PKCE の不一致、再利用、期限、範囲の違いの各場面の結果を統合テストで確かめた状態になる
  - _Depends: 74.3, 75.2, 76.4, 77.1_
  - _Requirements: 46.1, 47.2, 47.6, 47.8, 47.9, 47.10, 48.1, 48.4, 48.5, 48.6, 48.9, 51.1, 51.2_

- [x] 79.2 同意の流れを E2E で確かめる
  - nginx 経由で、ログインと 2FA を通した同意、書き込みの既定の未選択、拒否、権限の無い利用者の拒否を確かめる
  - 同意画面の応答に `frame-ancestors 'none'` があることを確かめる
  - `--repeat-each=5 --retries=0` で全件が通り、E2E の追加の前後で `check:design-measurement-freshness` を比べて必要な宣言を測り直した状態になる
  - _Depends: 78.1_
  - _Requirements: 46.2, 46.3, 46.7, 47.1, 47.2, 47.4, 47.5, 47.6, 47.7, 47.11_

- [x] 79.3 一覧と取り消しを E2E で確かめる
  - 同意で作られた接続が本人の一覧に出ること、本人の取り消し、管理者の一覧・絞り込み・取り消し、管理者以外の拒否、取り消し後のトークンの 401 を確かめる
  - `--repeat-each=5 --retries=0` で全件が通り、E2E の追加の前後で `check:design-measurement-freshness` を比べて必要な宣言を測り直した状態になる
  - _Depends: 79.2, 78.2, 78.3_
  - _Requirements: 49.1, 49.2, 49.3, 49.4, 49.5, 49.6, 49.7, 49.8, 49.9, 48.9_

- [x] 79.4 全ての試験と関門を通し、文書を実装へ揃える
  - タスク70〜79 は 1 本のブランチで進める。`check:req-coverage` は本タスクまで通らないため、本タスクの完了まで push しない
  - 要件46〜51 の受入基準 55 件（50.7・51.10 を含む）と 33.1・33.3 の計 57 件の各々を E2E で被覆するか、E2E の対象外なら実在する代替検証を添えて除外に登録し、本番の入口から到達できる状態にする
  - 単体・統合・E2E の全件と、`check:req-coverage`（`--strict` を含む）を含む関門が通る
  - design.md の新設予定のパスを実在のパスへ改め、未確認の点の結果を反映した状態になる
  - _Depends: 79.1, 79.2, 79.3_
  - _Requirements: 33.1, 33.3, 46.1, 46.2, 46.3, 46.4, 46.5, 46.6, 46.7, 47.1, 47.2, 47.3, 47.4, 47.5, 47.6, 47.7, 47.8, 47.9, 47.10, 47.11, 48.1, 48.2, 48.3, 48.4, 48.5, 48.6, 48.7, 48.8, 48.9, 48.10, 48.11, 49.1, 49.2, 49.3, 49.4, 49.5, 49.6, 49.7, 49.8, 49.9, 50.1, 50.2, 50.3, 50.4, 50.5, 50.6, 50.7, 51.1, 51.2, 51.3, 51.4, 51.5, 51.6, 51.7, 51.8, 51.9, 51.10_

**タスク79の記録（2026-11-25）**:
- 79.1: `oauth-authorization-flow.integration.test.ts`（16 件）で、実際の `app.ts`・DB・Redis を使い、次の流れを 1 本で通した。認可（PKCE S256）→ ログイン → 同意の API（TOTP の 2FA）→ 再開 → `client_secret_post` の交換 → 更新 → 本人の取り消し。
  - 同じブラウザでの 2 回目の申し込み・別の利用者・PKCE・再利用（猶予の内外）・期限・範囲の各場面を確かめた。
  - 本番のコードを一時的に壊すと赤になることを確かめた。本番のコードは変えていない。
  - 75.3 の申し送りの Session の行の後始末を `screen-api-rejects-external-app-tokens` に足した。
  - 開発サーバーの `/oauth/` の中継は curl で動くことを確かめた。
  - 単体 8,552 件・統合 2,426 件が緑。
  - **79.2 への申し送り**（ブラウザでしか確かめられない点）:
    - 開発の画面から `VITE_API_URL`（localhost:3000）の同意の API へ `_interaction` の Cookie が送られるか。
    - 未ログインからのログインと次の TOTP を待つ時間を含む人の操作が、600 秒に収まるか。
  - **79.4 への申し送り**:
    - 統合の全件の後に Session の行が 43 件残る。external-app-consent.routes・external-app-auth.routes・external-app-auth-rate-limit・external-app-connection.routes・external-app-revocation-on-{account-status,permission-loss,two-factor-reset} の 7 ファイルの `afterAll` に、accountId を指定した削除を足す。
    - 新しいファイルの 600 秒の試験は、残りを 10 秒にしてから同意を通す。この残りを 30〜60 秒に広げる。
- 79.2: `e2e/specs/auth/oauth-consent.spec.ts`（6 件）と補助 `e2e/helpers/oauth-consent-flow.ts` で、nginx 経由の同意の流れを確かめた。
  - 未ログインからログインと 2FA を経て、読み取りだけの接続ができること。コードを交換してトークンを使えること（whoami 200・書き込み 403）。2 回目の申し込みで 2FA と同意へ戻ること。
  - 2FA の段階と同意の段階の拒否が `access_denied` になること。権限の無い利用者が拒否できること。
  - 要件46.7 の 2 つの状態（パスワードの変更と 2FA の登録を求められている）で、案内だけが出て API が 403 になること。
  - CSRF の無い approve を拒むこと。`frame-ancestors 'none'` と `X-Frame-Options: DENY` で、別オリジンの枠に読み込まれないこと。
  - 本番のコードは変えていない。
  - 79.1 の申し送りは、nginx 経由で確かめた。`_interaction` の Cookie は同意の API へ届く。未ログインから戻り先までは 17〜26 秒（600 秒に収まる）。開発サーバー（別オリジン）での Cookie はブラウザでは確かめていない。
  - 戻り先は試験の中の loopback の受け口（127.0.0.1:4999、workers=1 が前提）で受ける。Playwright の route は認可サーバーの 303 に効かなかった。
  - 2FA は、次の TOTP の時間ステップを実際に待つ。
  - 鮮度の宣言 `t13-anchor-references-after-115303` を、2474 から 2485 へ測り直した。
  - 独立レビューで 1 回差し戻された（46.7 のパスワードの変更の場合が無かった）。直して承認。
  - `--repeat-each=5 --retries=0` で 30 件が緑。
  - 46.7 は authenticate と同意のサービスの `checkEligibility` の二重で守られている。片方だけの退行は E2E では見つからない。
  - **79.4 への申し送り**: 鮮度の宣言 `req-coverage-selftest-total-after-115314` と `featureless-inline-id-headers-after-115308` は、79.2 より前から赤（機能名を欠くヘッダー 1982 件で、上限は 1980）。試験 DB に、73.4 の `oauth-public-origin-proxy.spec.ts` が後始末しない Interaction の行が残る。
- 79.3: `e2e/specs/auth/oauth-connections.spec.ts`（3 件）で、nginx 経由で次を確かめた。
  - 本人: 実際の同意で作った接続が、名称・範囲・同意・最終利用・期限とともに一覧に出る。確認のダイアログで取り消せる（`USER_REVOKED`）。
  - 管理者: 一覧、`<select>` の利用者と client ID での絞り込み、10 件単位のページの切り替え、取り消し（`ADMIN_REVOKED`）。もう一方の接続は使えるまま残る。
  - 管理者でない利用者: 画面にメニューが出ない。ProtectedRoute が拒む。管理者の GET と DELETE（CSRF つき）は 403 `SYSTEM_ADMIN_REQUIRED`。本人用の DELETE で他人の接続を指すと 404 `CONNECTION_NOT_FOUND`。
  - 取り消しの後は、アクセストークンが 401（`WWW-Authenticate` つき）、リフレッシュが `invalid_grant` になる（48.9）。
  - 49.7 のページの切り替えだけは、表示だけの接続の行を 10 件 DB へ直接足した。同意 11 回は 6 分を超えるため。独立レビューは「並び順とページ分けが正しくなければ通らない」として許容した。
  - `openAuthorizationAndLogin` を補助へ移した。79.2 の spec は動きを変えずにそれを呼ぶ。
  - 鮮度の宣言 `t13-anchor-references-after-115303` を、2485 から 2510 へ測り直した。
  - 本番のコードは変えていない。5 種の変異で各テストが赤になることを確かめた。
  - `--repeat-each=5 --retries=0` で、79.2 と合わせて 45 件が緑。
  - **79.4 への申し送り**: design.md の `ExternalAppConnectionView.expiresAt` に、画面の期限が「同意から 90 日と最後の利用から 30 日の早い方」（`toView` の min）であることを書く。
- 79.4: 受入基準 57 件（46.1〜51.10 と 33.1・33.3）を、条文を主張する E2E か、代替検証つきの除外 12 件で被覆した（04081d03）。
  - 新しい E2E は `oauth-tokens.spec.ts`・`oauth-connection-revocation.spec.ts`。既存の 3 本にも足した。
  - 申し送りも片付けた。
    - 統合の Session の後始末（43 行から 0 行）。
    - 600 秒の試験の余裕を 45 秒にした。
    - tech.md に `unit/oauth/` を足した。
    - design.md の実在のパス・エラー欄・`expiresAt`・確かめた結果を揃えた。
    - 73.4 の Interaction の後始末。
  - 本番の冒頭の要件の一覧は、45.1 の注に従い、印にも機能名を欠くヘッダーにも数えられない字面（`対応する要件（user-authentication）:`）にした。
  - `check:req-coverage:strict` は、分岐点 49d61284 から他スペックの除外 73 件（in-repo-unverified）で赤だった。利用者の判断（2026-11-25）で、このブランチで直した。
    - 67 件は、受入基準を主張する既存のテストへの印か、新しいテストで解消した（3c6a77f5。本番のコードは不変）。
    - estimate-request 44.9・45.13（配備の migration）と 51.3（運用の手順）は、external に区分し直した。
    - execution-budget-management 19.5・19.6 は、要件を design の API の表に合わせて改め、実在の統合テストに印を付けた。
    - 同じく 8.9 の主張を強めた。
  - **残る赤**: strict の execution-budget-management/REQ-3.7（親の行に子の合計を表示する画面が未実装）。利用者の判断で別件とする。pre-push と CI は非 strict を回し、それは緑。
  - 各段は独立レビューで承認。単体 8,557 件・統合 2,429 件・frontend 13,734 件・E2E 3,060 件が緑。
  - **残し**: cost-monthly-close.routes.ts と単体テスト 2 本の注釈に、改訂前の「CRUD操作」の文がある。

## タスク80: 判断待ちの 3 件の是正（要件35.8・40.13・42.10、2026-11-25 の利用者の判断）

- [x] 80.1 中継のパスの検査を `/api/` と `/csrf-token` に足す
  - `frontend/nginx.conf` の `/api/` と `/csrf-token` が、`.`・`..` の区切りと符号化したドット・スラッシュ・バックスラッシュを含むパス、字面が経路の名前と異なるパスを 400 で拒む
  - 通常の API の呼び出し・CSRF トークンの発行・クエリに符号化した文字を含む要求は変わらない
  - 実 nginx の E2E で拒む形と通る形を確かめる
  - _Requirements: 42.10_
- [x] 80.2 キャッシュ基盤のコマンドに期限を設ける
  - `backend/src/redis.ts` に `commandTimeout` と `connectTimeout` を設定し、環境変数で変えられる（`env.ts` で正の整数に限る）
  - 接続を受けて応答しない基盤に対し、コマンドが期限内に失敗し、回数制限がメモリへ退避することを統合試験で確かめる
  - _Requirements: 35.8_
- [x] 80.3 監査ログ画面に表示してよい付帯情報を出す
  - 一覧の応答に `ipAddress` を加え（古い記録の `ip` を含む）、画面の詳細の欄に IP・ユーザーエージェント・結果・理由・外部アプリ・範囲だけを出す
  - 単体試験と E2E で、出す項目と出さない項目（メールアドレス）を確かめる
  - _Requirements: 40.13_

**タスク80の記録（2026-11-25）**:
- 80.1: `frontend/nginx.conf` の `/api/` と `/csrf-token` に `$request_uri` の検査を足した。`/api/` はパスの先頭が字面どおり `/api/` で、`/.`・`/..` の区切りと `%2e`・`%2f`・`%5c`（大文字小文字を問わない）を含まないときだけ中継する。`/csrf-token` は字面どおりのときだけ中継する。
  - 新設 `e2e/specs/integration/api-proxy-path-normalization.spec.ts`（3 件）。直す前は `/docs/../api/...` が 200（backend の別の経路）で赤だった。
  - 通る側は、CSRF トークンの発行・クエリに符号化した文字を含む要求・経路の値の他の符号化した文字（`%E3%81%82`）を確かめた。中継の既存の E2E（73.4・44.7・44.1）と合わせて 24 件が緑。
- 80.2: `backend/src/config/redis-timeouts.ts` を新設し、`backend/src/redis.ts` に `commandTimeout`（既定 2,000 ms）と `connectTimeout`（既定 10,000 ms）を渡す。`env.ts` でも同じスキーマで検証する。`backend/.env.example` と `docs/deployment/environment-variables.md` に追記。
  - 新設 `redis-command-timeout.integration.test.ts`（6 件）は、実 Redis との間に止められる TCP の中継を置き、本番の `initRedis` で接続してから止める。直す前は戻らず試験の期限切れだった。
  - 直した後は、回数制限はメモリ、利用者の状態と権限は原本、2FA の途中は `CHALLENGE_STORE_UNAVAILABLE`、同意の途中は `SERVICE_UNAVAILABLE` で、いずれも期限 1 回分（約 300 ms）ごとに戻る。
  - 共有のクライアントでブロッキングのコマンド（BullMQ・`BRPOP`・購読）を使う箇所は無いことを確かめた（期限で切れる用途は無い）。
  - E2E は共有の Redis を止められないため、除外（infrastructure、代替検証は上の統合試験）に登録した。
- 80.3: 一覧の API（`GET /api/v1/audit-logs`）の応答に `ipAddress`（`metadata.ipAddress`、無ければ `metadata.ip`）を足した（`withAuditLogIpAddress`）。`AuditLogService.getLogs` と JSON 出力の形は変えていない。
  - 画面（`AuditLogs.tsx`）の詳細の欄は `getAuditLogDetailItems` の項目（ユーザーエージェント・結果・理由・外部アプリ・範囲）だけを出す。
  - E2E（`auth-audit-log.spec.ts` に 1 件）で、実際のログインの失敗の行と、外部アプリの接続の行（同じ形の付帯情報を前提として DB へ足す）の詳細の欄を確かめ、メールアドレスが出ないことも確かめた。
- 関門: 追跡表に 35.8・40.13・42.10 の行を足し、FrontendNginxConfig の自己申告に 42.10 を足した。
  - 除外の件数の集計を実数へ揃えた（infrastructure 51・data-integrity 22。後者は `dba5a7ca` で REQ-3.7 の除外を外したときに直し漏れていた）。
  - 鮮度の宣言 `t13-anchor-references-after-115303`（2512→2513。`dba5a7ca` の E2E による）と `featureless-headers-resolvable-by-own-feature-after-115308`（675→676。`audit-log.routes.test.ts` が印を得たことによる）を測り直した。

## Implementation Notes

- 宣言 `t13-anchor-references-after-115303` はリポジトリ全体の e2e の「肯定側から指す参照」（名前を文字列リテラルで与える `getByRole(..., { name })` / `getByLabel` など）を数える。本スペックで名前で指す E2E を足すと必ず動くため、E2E を足すタスクは `check:design-measurement-freshness` の前後の差を測り、動けば同じコミットで宣言を貼り直し、増分の帰属を記す（利用者の判断 2026-10-06。39.1・40.2 と construction-photo の 27.1 の前例に従う）。正規表現・testid への書き換えで避けるのは不当（36.7）
- 検証の変異を戻すときの frontend の作り直しは `--force-recreate` とバンドルのハッシュの変化で確かめる。frontend の単体は `npm --prefix frontend run test` で起動する（repo のルートから vitest を起動すると CSS の相対パスで ENOENT の偽の赤が出る）（36.6）
- design.md の行に「削除」「撤去」「旧」など `ABSENCE_MARKERS` の語があると、同じ行で名指した実在のパスが免除機構の面に数えられ `check:design-path-refs` が赤になり、自己検査経由で鮮度の宣言 `design-path-refs-selftest-total-after-115305` も赤になる。現存のものを指す行では操作を正確な別の語で言う（基準の `:update` で逃がさない）（37.2）
- 要件32〜45 の DB の移行は、design.md の File Structure Plan が一本（`<日時>_security_remediation_ipa_20261009/`）と書く移行の項目を、タスクごとに別の移行のディレクトリへ分けて作る（適用済みの移行は書き換えられないため。44.1 は `20261017000000_security_remediation_ipa_20261009_user_status`）。File Structure Plan の記述は 57.2 で実在の移行の名前へ揃える。新しい列は design の Physical Data Model どおり snake_case の `@map` を付け、既存の camelCase の列は変えない（44.1）
- 監査ログはトリガー `audit_logs_immutable` で更新を常に拒否し、削除は `architrack.audit_archive` を取引の中で on にしたときだけ通す。テストの後始末で監査ログを消すときは `backend/src/utils/audit-log-archive-permission.ts` の補助か TRUNCATE を使い、素の `auditLog.delete/deleteMany` を書かない。監査ログを書く新しい経路は実行者の写し（`actorEmail`・`actorDisplayName`）も書く（44.2）
- 監査の種別の表示名と絞り込みの一覧は `frontend/src/utils/audit-log-actions.ts` にまとめた（44.3。design の「追加する種別」18 件）。既存の種別の `INVITATION_CREATED`・`INVITATION_REVOKED`・`USER_DELETED`・`TWO_FACTOR_BACKUP_CODE_USED` は表示名を持たず、監査ログ画面に種別のコードがそのまま出る。招待の操作（50.x）とユーザーの削除（53.5）の記録が監査ログ画面に出ることを E2E で主張するタスクは、着手のときにこれらの表示名と絞り込みへの追加を決める（44.3 のレビューの申し送り）
- 送信元 IP は `backend/src/middleware/client-ip.ts` の `getClientIp(req)` だけから得る（ヘッダーや `req.ip` を直接読まない）。試験と CI の compose は画面が backend へ直接つながる間 `TRUST_PROXY_HOPS=0` で、44.7 の中継の導入で 1 にする。既存の監査ログは IP を `metadata.ip` に書き、design は `metadata.ipAddress` と書くため、新しい監査の経路を作るタスク（45.2・50.x など）でキーを揃えるか 57.2 で design を揃える（44.5）
- 開発用の機能の有効・無効は `backend/src/config/runtime-mode.ts` の判定だけで決める（`NODE_ENV` を直接比べない）。design どおり試験（`NODE_ENV=test`）でもエラー応答に `stack` が付くため、内部の失敗を漏らさないことを確かめるテストは `stack` を除いた本文で主張する（construction-schedule の `schedules.routes.test.ts` を改めた）。`two-factor.service.ts` の `NODE_ENV !== 'production'` による固定コードの受理は実行環境の指定が無いと有効なまま残っており、46.2 で全環境から取り除く（44.6）
- 画面の API は frontend の nginx（`frontend/nginx.conf` の `location ^~ /api/` と `= /csrf-token`、共通の設定は `frontend/nginx-proxy-params.conf`）を経て backend へ届く。中継先 `BACKEND_INTERNAL_URL` は `scheme://host[:port]` だけを受け付け、起動前の検査（`frontend/nginx-require-backend-internal-url.sh`）が他を拒む。backend は IPv6 だけの Railway のプライベートネットワークに備えて `::` で待ち受ける。E2E の補助で Cookie を伴う呼び出しは `e2e/config.ts` の `SAME_ORIGIN_API_BASE_URL` を使う。spec 本体の Bearer の直接の呼び出し（`API_BASE_URL`）の寄せは 44.11・45.x で行う。server の階層の `add_header` が API の応答で helmet と重複する件は 56.1 で整理する。新しい2ファイルの File Structure Plan への追記は 57.2（44.7）
- メールキューは `backend/src/services/email.service.ts` の `createEmailQueue()` が `REDIS_URL` で作る。最終の失敗の判定は試行の回数でなく `job.isFailed()` で行う（Bull は stall の上限超えで `attemptsMade` を増やさずに failed へ移すため）。判定や記録が例外になったジョブは消さずに失敗の集合に残るので、定期処理の基盤（44.9）で `queue.clean(<猶予>, 'failed')` の安全網を足すかを判断する。backend のソースを書き換えると試験の backend コンテナが tsx watch の再起動→autoheal で再起動し、実行中の `docker exec` が 137 で切れることがある（44.8）
- 定期処理は `backend/src/jobs/scheduled-job-runner.ts`（キュー `scheduled-jobs`、jobId はジョブ名、試験の実行環境では登録しない）に定義を足して増やす。process より先に add する順序を崩さない（逆にすると停止の競合で未処理の拒否が漏れる）。起動時に今の定義と一致しない繰り返しの定義を消すため、ジョブを足すタスク（36.8・41.1）はローリング配備で旧版が新版の定義を消しうる点を扱う。掃除の後の招待のリンクは期限切れでなく無効（INVALID_TOKEN）になる（画面の文言は同じ）。要件45.3 の残余（`handleFailedJob` の判定・記録が例外のとき、トークンを含むメールのジョブが failed に期限なく残る）は、利用者の判断（2026-10-19、案 A）でメールキューの失敗のジョブの定期の掃除をタスク 44.12 として足した（44.9）
- 44.10 の洗い出し（共有の役割は `ADMIN_USER`・`REGULAR_USER`。作った利用者は `e2e/fixtures/auth.fixtures.ts` の `createSessionUser()`（接頭辞 `e2e-session-`）で作り、`deleteSessionUsers()` を afterEach/afterAll で呼んで消す）。移したもの: M1 navigation のログアウト、M2 app-header のログアウト、M3 sessions.spec の describe 全体（個別・全デバイスのログアウト）、M4 token-refresh のマルチタブ・明示のログアウト・同じトークンの 10 回のリフレッシュ、M5 profile のパスワードの変更 2 件、M6 password-reset のリセットが成立する 4 件、M7 role-management の二つの画面、M8 company-info-conflict の二つのコンテキスト、M9 trading-partner-crud の二つのタブ、M10 site-survey-crud の二つのタブ、M11 site-survey-bulk-export の (f)（原画像の URL が関係者と管理者に限られるため、管理者の役割の新しい利用者にした）。移さなかったもの: N1 `REGULAR_USER_2` の利用（profile の再利用の拒否と二つのコンテキスト、password-reset の全セッションの無効化。45.4 で `REGULAR_USER_2` も Cookie を共有させるなら移す）、N2 estimate-edit-presence（別人の二人）、N3 `TWO_FA_USER` の 2FA の無効化、N4 localStorage・Cookie を消すだけで系列を失効させないもの、N5 変更・リセットが成立しない検証、N6 自前でログインした系列か無効なトークンでリフレッシュ API を呼ぶもの、N7 同じ役割で同時に認証されるコンテキストが一つだけの逐次の形（45.4 の補助で手動のコンテキストへ Cookie を渡すときに扱う）。E2E の全件は親の再実行（2026-10-18、一本の実行）で 2782 passed・失敗 0、所要 8325 秒（Playwright の表示 2.5h）。実装者の 34 群の実行は壁時計の和 8290 秒。既存の順序依存: token-refresh の「パフォーマンス」の describe と role-management は `cleanDatabase` の後に一部の利用者だけを作り直すため、spec を一部だけ並べて回すと後の spec が 401 などで赤になる（全件の順序では顕在化しない）
- E2E のアクセストークンの取得とログイン API の呼び出しは `e2e/helpers/auth-api.ts` に集めた（44.11）。`getAccessToken(page, user)` は今は localStorage を読み、JWT のメールが渡した利用者と一致しなければ失敗する。`loginViaApi(request, user, { baseUrl })` は 200 以外と `requires2FA` を例外にする。観測用に `readStoredAccessToken`・`waitForStoredSessionTokens` を置いた。seedProject・seedTradingPartner などの前提の補助は第2引数に利用者（`AuthUserRef`）を取る。45.4・45.5・46.2・47.4 は補助の中身を差し替える。補助の外に残るログイン API の直接の呼び出しは、ログインそのものを検証する security-measures.spec.ts の 4 か所と page-load.spec.ts の 1 か所だけ。補助の外に残る依存は次の三つで、いずれも 44.11 の条件の外にあり、45.4・45.5 で扱う: 応答本文の `refreshToken` を読む page-load.spec.ts・user-role.spec.ts、応答の `user.id`・`roles` を読む site-survey-access-control.spec.ts、localStorage の `refreshToken` を読む token-refresh・auth-initialization・password-reset・`auth-actions.ts` の `hasExistingToken`。ocr-retry の beforeEach は、45.4 で補助がログインする形になると毎回ログインが走る。E2E の全件は、親の再実行（2026-10-18、一本の実行）で 2782 passed・所要 8628 秒
- トークンの種別・発行者・想定利用者（45.1）: `TokenService` が `token_use`・`sub`・`iss`・`aud`・`jti` を載せ、アクセストークンのヘッダーの typ を `at+jwt` にする。検証は jose の issuer・audience・algorithms（とアクセスの typ）と `token_use` の照合で行い、旧形式（`token_use` 無し）は TOKEN_INVALID（配備で全利用者が再ログイン）。既定値は `backend/src/config/jwt-claims.ts` に置き、env.ts と TokenService が共有する（env.ts を丸ごとモックするテストがあるため env.ts に置かない）。被覆の印は 33.2・33.3 を単体に掲げ、33.1 は 45.6 の E2E に委ねた。本番のコードの冒頭の `Requirements:` 一覧に `REQ-` の名乗りを書くと印として数えられるので書かない。45.2 への申し送り（45.2 の文に明記が無いもの）: design の TokenService の契約のうち、`generateRefreshToken(userId, familyId)` と `fam`、リフレッシュトークンに email・roles を載せないこと、`verifyToken` が IssuedClaims を返すこと、`generateAccessToken(user)` の引数の形、TokenError から TOKEN_MALFORMED を外すことは 45.1 では入れていない。2FA の tempToken（auth.routes.ts の verify-2fa）は今もアクセストークンで、46.1 で扱う
- リフレッシュトークンの系列（45.2）: 表は `token_hash`（SHA-256）・`family_id`・`replaced_at` を持ち、移行で既存の行を消す（開発 DB には未適用。適用は利用者の判断で、適用後は全員が再ログイン）。利用者のリフレッシュトークンを変える処理（ローテーション・ログアウト・全デバイスのログアウト・パスワードの変更とリセット・2FA の無効化・利用者の削除）は、取引の最初に `backend/src/utils/refresh-token-lock.ts` の `lockUserRefreshTokens` で利用者ごとの勧告ロックを取ってから利用者の行や表に触れる（順序を逆にすると deadlock、ロックが無いと READ COMMITTED で後継が残る。統合テスト refresh-token-rotation-race で確かめる）。取引の中で全てを失効させるときは `revokeAllRefreshTokensForUser` を使う。49 以降で利用者の行を変える取引もこの順序に従う。`createSession` は新しい系列だけを作るのでロックの外に置いた。再利用の検知は監査 `REFRESH_TOKEN_REUSE_DETECTED`（metadata に familyId・ipAddress・userAgent）で、応答は 401 と Cookie の消去、本文の code は既存の INVALID_REFRESH_TOKEN のまま（design の TOKEN_INVALID との揃えは 45.5 か 57.2）。45.4 の Web Locks までは、同じセッションを複数のタブで同時にリフレッシュするとログアウトになりうる。45.1 からの申し送りのうち `generateRefreshToken(userId, familyId)`・`fam`・email と roles を載せないこと・TOKEN_MALFORMED の除去は入れた。`verifyToken` が IssuedClaims を返すことと `generateAccessToken(user)` の引数の形は 46.1 か 57.2 へ送る。design.md のセッションの件数の記載（「session 3、計 24」）は 22 が正しく、57.2 で直す。E2E 全件 2782 件緑（8534 秒）
- Cookie によるリフレッシュの互換の期間（45.3）: `auth.routes.ts` の `readRefreshTokenCredential` が、本文に `refreshToken` のキーがあれば本文の値だけを使い（CSRF なし、Cookie は読まない）、無ければ `csrfProtection`（`X-CSRF-Token` と Cookie `csrf-token` の定数時間比較、`Origin`（無ければ `Referer`）を `FRONTEND_URL` と照合、`NODE_ENV=test` の素通りなし）を通してから Cookie を読む。45.5 は本文の経路を外すだけでよい。リフレッシュトークンの Cookie は `Path=/api/v1/auth` で、発行と消去のたびに旧 `Path=/` の Cookie も消す。リフレッシュの 401 とログアウトの成功で Cookie を消す（画面の `document.cookie` からは消せないため）。Cookie の無いリフレッシュは 400、CSRF の 403 の本文は `code`（CSRF_TOKEN_MISSING・CSRF_TOKEN_INVALID・CSRF_ORIGIN_MISMATCH）を持つ。45.4 への申し送り: `docker-compose.ci.yml` の `FRONTEND_URL` は `http://localhost:5173` で、Cookie の経路へ移ると CI の E2E の画面のオリジンと一致するかが効く。`/csrf-token` は `/api` の外にあるので、nginx の同一オリジンの中継に含まれるかを確かめる。旧版の画面の本文なしのログアウトは 400 から 403 に変わる（もとから失効していなかった）。`backend/docs/api-spec.json` は再生成していない。E2E 全件 2782 件緑（8518 秒）
- メールキューの失敗のジョブの掃除（44.12）: `backend/src/jobs/failed-email-job-cleanup.job.ts` の `cleanupFailedEmailJobs` を定期処理 `failed-email-job-cleanup`（毎時 45 分、Asia/Tokyo）として登録し、`queue.clean(1 時間, 'failed')` で失敗から 1 時間を過ぎたジョブを中身ごと消す（例外の経路で残ったジョブも最長およそ 2 時間で消える。猶予の長さは実装の判断で、要件45.3 は「一定期間」だけを定める）。Bull 4.16.5 の clean は `Date.now() - grace` を finishedOn→processedOn→timestamp の順で比べ、ロック中のジョブを飛ばし、指定した集合だけに触れる。掃除は実行ごとに `createEmailQueue()` で別のインスタンスを作って閉じ（process を登録しないので EmailService の接続・受け手に影響しない）、Redis に届かない間は ioredis の再接続を待って終わらない（復旧すれば完了し、冪等）。掃除のキューの error は警告のログだけで、監視への通知は EmailService の `handleQueueError` と runner の `handleFailedJob` が担う。定期処理の定義が 2 件になり、expired-token-cleanup の統合テストの件数の主張を改めた。統合テストは Redis の論理 DB 12 を使う。design.md の定期処理の表への追記は 57.2。試験の実行環境では繰り返しジョブを登録せず E2E の振る舞いが変わらないため、このタスクでは E2E の全件を省いた（次のタスクの全件と push 前の全件で確かめる）
- 45.4: アクセストークンと CSRF トークンは `apiClient` のメモリだけに持ち、リフレッシュは CSRF の取得 → 本文なしの POST（`X-CSRF-Token`・`credentials: include`）。リフレッシュとログアウトは要求の層で送り直さず（`disableRetry`）、送り直すのは CSRF の 403（MISSING/INVALID）の取り直し一回と、TokenRefreshManager の 502・503 だけ（backend が確定した後の 502 で送り直すと系列が失効し再ログインになるが、異常時に限るので受け入れた）。初期化のリフレッシュの 400 は未認証、401 とその他の失敗はセッション切れとして扱うため、通信の一時的な失敗でもセッション切れが出うる。E2E は `e2e/helpers/shared-sessions.ts` が全体の準備で役割ごとの Cookie を保持し、`attachSharedSession` で渡す。Cookie を差し替える・消す前に必ず `about:blank` へ移り、待つ応答は渡した Cookie を載せた要求に限る（前の画面の Cookie 無しの 400 を取り違え、遅れて届いた Set-Cookie で /login が認証されてフォームが出ない競合が全件で 3 件の flaky として出た）。役割は要求の Cookie かログイン・verify-2fa・verify-2fa/backup の本文のメールアドレスで決め、応答本文を読まない。46.x で 2FA の検証の本文から `email` が外れるなら `roleOfAuthRequest` を改める。同じコンテキストに別のタブを開いたまま補助を呼ばない。全件 2782 passed（8908s、基準 8518s の +10% 以内）。開発用 DB へ 44.x・45.2 を含む未適用の移行 8 件を利用者の判断で適用し（開発の利用者は再ログインが要る）、5173→3000 の別オリジンで、ログイン（永続ストレージにトークン無し、`refreshToken` は HttpOnly・SameSite=Strict・Path=/api/v1/auth）・再読み込み（refresh 200 → /me 200）・二つのタブの同時の再読み込み（双方が認証を保つ）・ログアウト（200、Cookie が消え系列 6 行を失効）・ログアウト後の再読み込み（refresh 400、セッション切れの表示なし）を確かめた。`window.__apiClient` が本番でも露出する件は 33.10 の違反ではないと判断した（扱いは 57.2 で再確認）
- 45.5: `readRefreshTokenCredential` は常に `csrfProtection` を通してから Cookie だけを読み（本文は読まない、Cookie が無ければ 400）、`withoutRefreshToken()` で register・login・refresh・verify-2fa・verify-2fa/backup の応答本文から `refreshToken` を除く。CSRF の試験環境の素通りは本文の経路だけに残っていた（csrf.middleware.ts の NODE_ENV の分岐は 45.3 で撤去済み）。統合テストは新しい補助 `refresh-cookie-client.ts`（/csrf-token の取得 → Cookie・`X-CSRF-Token`・FRONTEND_URL の Origin）で送る。33.12 の印 11 件は数を保ったまま新しい契約の主張へ置き換えた。リフレッシュ・ログアウトを呼ぶ E2E の一覧（12 件）: 本タスクで改めた `e2e/specs/security/security-measures.spec.ts`（REQ-5.2 を Cookie と CSRF の経路へ）・`e2e/specs/auth/session-expired-modal.spec.ts`（モックの本文の refreshToken 4 か所）・`e2e/helpers/auth-api.ts`（`ApiLoginResult` の型）、45.4 で移行済みの `e2e/specs/admin/user-role.spec.ts`・`e2e/specs/performance/page-load.spec.ts`、契約に依存せず変更不要の `e2e/helpers/shared-sessions.ts`・`e2e/specs/auth/{token-refresh,auth-initialization,session-expired-modal-focus-visible,security-accessibility}.spec.ts`・`e2e/specs/estimate-requests/{session-expired-protection-extra-e2e,received-quotation-dialog-improvements-e2e}.spec.ts`。frontend の単体テストのモックの本文に残る `refreshToken` と、E2E の約 30 か所に残る効き目の無い `localStorage.removeItem('refreshToken')` は、主張を持たず誤った緑を生まないので残した（整理は 57.2）。verify-2fa/backup の応答本文に refreshToken が無いことを主張する統合テストは未整備（45.6 か 57.2 で補う）。再利用の検知の応答コードの統一は 57.2。E2E の全件 2782 passed（8766s）
- 45.6: `e2e/specs/auth/token-handling.spec.ts` に 33.1・33.4・33.5・33.6・33.8〜33.12 の印を掲げた 7 件を置いた。系列を失効させる検証は全て `createSessionUser` の専用の利用者で行い、Cookie の再提示は要求に載った値の完全一致で待つ（`waitForRefreshPresenting`）。33.5 は全デバイスのログアウトとパスワードの変更の 2 件を `for` で作り、印は 1 か所（読み手は受入基準の集合で判定するので意図どおり被覆と読む）。未検証の範囲を 57.2（または kiro-validate-impl）へ送る: 33.5 のパスワードのリセットの入口からの失効（`resetPassword` と `changePassword` は同じ `updatePasswordInTransaction` → `revokeAllRefreshTokensForUser` を通る）、33.9 の登録・2FA の検証・バックアップコードの検証の応答本文（2FA は 46.3 の E2E でも扱える）。応答本文の検査は最上位のキーだけを見るので、`JSON.stringify(body)` が Cookie の値を含まない主張への強化を 57.2 で検討する。E2E の全件 2789 件が緑（flaky 0、8605 秒）。
- 46.1: 2FA 待ちの資格は `backend/src/services/two-factor-challenge.service.ts`（32 バイトの base64url、Redis の鍵 `2fa:challenge:<SHA-256>`、TTL 300 秒、`DEL` が 1 のときだけ消費、Redis 不在は 503）。`AuthService.completeTwoFactorLogin(challengeToken, proof, deviceInfo)` が TOTP とバックアップコードの検証を一本化し、照会 → ロックの確認 → コードの検証（失敗では資格を消費しない）→ 消費 → 発行の順で、消費の失敗ではトークンを発行しない。verify-2fa の本文は `{challengeToken, code}`、backup は `{challengeToken, backupCode}`（`email`・`token`・`tempToken` は読まない。frontend と backend は同時に配備する）。資格の欠落・不在・利用者の不在は 401 `INVALID_CHALLENGE`。`e2e/helpers/shared-sessions.ts` は 2FA の検証の役割を本文の資格から決める（共有の役割が 2FA 登録済みになる 47.x から働く）。46.2 への申し送り: 同時の二重成功の統合テスト（`[200,401,401]`）は TOTP の再利用の拒否で負けた側の分岐が変わるので主張の意図を見直す。57.2 への申し送り: `SessionExpiredModal` の 2FA の再認証の成功でアクセストークンを設定していない（45.4 より前からの不備、要件30.9 とずれる。46.3 の E2E で拾ってもよい）。`completeTwoFactorLogin` の docstring の `Requirements:` に 27A.5〜27A.8 が残る（req-coverage-selftest のラチェット `MAX_DORMANT_HEADER_NAMES` のため）。E2E の全件 2789 件が緑（flaky 0、8646 秒）。
- 46.2: TOTP の再利用の拒否は `TwoFactorService.matchTOTPStep`（時刻を一度だけ読み `checkDelta` のずれを足したステップ）と `prisma.user.updateMany` の条件付きの更新（`twoFactorLastUsedStep` が null か一致したステップ未満）で行い、count が 0 なら `CODE_ALREADY_USED`（API は 401 `INVALID_2FA_CODE`）。有効化（`enableTwoFactor`）も一致したステップを `twoFactorEnabled: true` と同時に記録する（独立レビューの差し戻し 1 回: 記録しないと有効化のコードが窓の中のログインで再び通る）。固定値（123456・ABCD1234）の受理は全環境で撤去し、バックアップコードは正規化した値で照合する。E2E は `e2e/helpers/two-factor-totp.ts`（RFC 6238 の試験用の秘密鍵、暗号の鍵は環境変数 → `.env.test` → 例外、`prepareTotpCode` で計算の前に最後に使った時間ステップを戻す）、ci.yml の E2E の env に `TEST_TWO_FACTOR_ENCRYPTION_KEY`。ルートの devDependencies の `otplib` は lockfile へ otplib 系 7 エントリだけを外科的に足した（`npm install` は `@napi-rs/canvas-*`・`@node-rs/argon2-*` の `libc` の削除など無関係なドリフトを出す）。`two-factor.service.test.ts` はヘッダーが機能名を持たず、`@requirement` を掲げると site-survey の宣言 `featureless-headers-resolvable-by-own-feature-after-115308` が動くため印を掲げない（32.7 の印は `auth.service.test.ts` と統合テストに置く）。57.2 への申し送り: `verifyTOTP` の戻り値を design の `Result<void, TwoFactorError>` へ揃える、`verifyBackupCode` の使用済みの印が条件なしの update で同じバックアップコードを別々の資格へ同時に送ると二重に成功しうる、再利用の監査 `reason='replay'` は 53.1（40.3）。E2E の全件は 1 回目に `token-refresh.spec.ts` の「トークンリフレッシュが300ms以内に完了する」が flaky（10 回の計測の 1 回が 593ms、再試行は 52ms。単独の 10 回の反復は 31〜63ms で全て緑）。10 個の標本の P95 は最大値なので 1 回の外れ値で落ちる。計測の回数を増やすなどの見直しを 57.2 へ申し送る。回し直しで 2789 件が緑（flaky 0、9306 秒。上限 9370 秒に近い）。
- 46.3: `e2e/specs/auth/two-factor-login.spec.ts` に 6 件（32.1・32.2・32.4・32.5・32.6・32.7・42.7、あわせて 2FA の検証とバックアップコードの検証の応答本文の 33.9）。2FA の利用者はテストの中で `createSessionUser` に `twoFactorEnabled` と `encryptTotpSecret()` を設定して作り（47.4 の共通の補助ができたら寄せる）、拒否は本文の `code` の完全一致で主張し、全ての拒否に正しい資格なら同じコードが受理される対照を置く。32.4 は時間ステップを戻して 32.7 の拒否を外し、消費済みの資格だけで 401 になることを単離する。33.9 の登録の応答本文は引き続き 57.2。E2E の全件 2795 件が緑（flaky 0、8879 秒）。
- 47.1: `POST /api/v1/auth/2fa/disable` は `authenticate` の後に本文を検証せず 403 `TWO_FACTOR_DISABLE_NOT_ALLOWED`（Problem Details）を返し、DB とサービスに触れない（`disableTwoFactor` はサービスと interface から削除）。プロフィール画面の無効化の操作とダイアログを外し、`/profile/2fa-setup` への「認証アプリを変更する」に替えた（再登録の流れは 47.9 まで新規の設定の画面）。撤廃した 27B.4〜27B.6 の印は 0 件。機能名を持たない `Requirements:` ブロック 2 か所から「27B.4-27B.6」を外したため、`scripts/check-requirement-coverage.ts` の `MAX_DORMANT_HEADER_NAMES` を 5033 → 5031 に下げた（selftest は件数の厳密な一致を求める）。503 の統合テストから無効化の検証を外した（DB に触れずに 403 になるため。拒否は実 DB の `auth.routes.test.ts` で確かめる）。後続への申し送り: どの画面からも使われない `frontend/src/components/TwoFactorManagement.tsx` の無効化の UI と frontend の型 `DisableTwoFactorRequest` / `DisableTwoFactorResult` の撤去（47.9 か 57.2）、design.md の 503 の統合検証の説明（3497 行付近）・API 表（2202 行付近）・interface（1960 行付近）に残る無効化の記述の追随（57.2）。E2E の全件 2795 件が緑（flaky 0、8766 秒）。
- 47.2: 統合テスト用のログインの補助 `backend/src/__tests__/integration/auth-login-client.ts`（`loginForTokens` は応答の `requires2FA` を見て `twoFactorLastUsedStep` を null に戻し、本番と同じ `TwoFactorService.decryptSecret` と otplib の `authenticator.generate` で計算したコードで verify-2fa を通す。200 以外は例外。`loginForAccessToken` はアクセストークンを返す）を置き、トークンを得るためにログイン API を直接呼んでいた 45 ファイルを移した。直接の呼び出しを残したのはログインそのものの検証（auth.integration と auth.routes の login の describe、two-factor-challenge、auth-db-connection-timeout-503、refresh-cookie-csrf の Cookie と本文の検証）で、47.3 で既定の利用者を 2FA 登録済みにするときはこれらの利用者を 2FA 未登録に指定する。補助は DB を直接書くため、47.5 で状態のキャッシュの無効化をこの補助から呼ぶ。backend の `npm run lint` のグロブは sh の展開で統合テストのディレクトリを走査しない（57.2 へ申し送り）。統合テストの全件 82 ファイル・1190 件が緑（4 分割）。本番のコードは変えていないため E2E の全件は回していない。
- 47.3: 統合テストの利用者の生成の部品 `backend/src/__tests__/integration/test-user-factory.ts`（`createTestUser` / `createTestUsers`。状態は `twoFactor`（既定 true は無作為の秘密鍵、`{ secret }` は既知の秘密鍵、false は未登録）・`isActive`（既定 true）・`mustChangePassword`（既定 false）で、この 4 項目は型で `data` に書けない。秘密鍵は本番の `TwoFactorService.encryptSecret` で暗号化し、503 の検証が環境変数を書き換えてから読み込むためサービスは使う時に読み込む。バックアップコードは既定で作らない）を置き、統合テストの利用者の直接の生成 122 か所（70 ファイル）を移した。ログインそのものの検証と 2FA の設定・有効化の検証の利用者は `twoFactor: false` を明示する。本番の `seedAdminUser` を通る 0-seed.test.ts は対象外（初期管理者の状態は 47.7）。部品は DB を直接書くため、47.5 で状態のキャッシュの無効化をこの部品から呼ぶ。統合テストの全件 83 ファイル・1197 件が緑（4 分割）。本番のコードは変えていないため E2E の全件は回していない。
- 47.4: E2E の役割の利用者 4 名を `E2E_TOTP_SECRET` で 2FA 登録済みにし、専用の利用者 `DEDICATED_USERS`（`TWO_FA_NOT_ENROLLED_USER`・`PASSWORD_CHANGE_REQUIRED_USER`（admin / user）・`STATE_CHANGE_USER`。全体の準備では作らない）と初期化の補助 `resetDedicatedUser(key)`（upsert でパスワード・初回の変更の要否・2FA の各項目と最後に使った時間ステップ・有効状態・ログインのロック・ロールを戻し、履歴・リセットのトークン・リフレッシュトークン・バックアップコードを消す。削除済みなら作り直す）を `e2e/fixtures/auth.fixtures.ts` に置いた。共通の生成の部品 `createCustomUser(userData, state, prisma)` を通さない利用者の直接の生成は 0 件（`grep -rnE "\.user\.(create|createMany|upsert)\b" e2e --include=*.ts` は部品の内部の 2 件だけ）。ログインの補助は API（`completeApiLogin`）も画面（`loginAsUser`・`loginWithCredentials`・`submitLoginForm`）も時間ステップを戻してから TOTP を計算し、2FA の要否を利用者の `twoFactorEnabled` と応答で照らして食い違えば失敗する。画面のフォームで正しい資格からログインし補助で 2FA を通す形へ改めた spec は 10 本（auth の login・auth-initialization・password-reset・security-accessibility・token-refresh・two-factor-login、company-info-access-control、projects/project-navigation、trading-partners/trading-partner-additional、estimate-requests/received-quotation-dialog-improvements-e2e）。two-factor・session-expired-modal の手書きの 2FA の入力は補助へ寄せた。専用の利用者の初期化は `e2e/specs/auth/dedicated-users.spec.ts`（5 件、印なし）で確かめる。2FA 登録済みでプロフィール画面に出るようになった「バックアップコードを表示」の背景色が axe の color-contrast（3.67:1）に掛かったため `#2563eb` へ改めた（範囲外の 1 行）。site-survey の宣言 `t13-anchor-references-after-115303` が 1937 → 1939 へ動いたため、同じコミットで錨と値を貼り直した（増分は `auth-actions.ts` の button「検証」「再ログイン」（exact）の 2 件。`3b4215d9` の版へ同ファイルだけを加えて帰属を確かめた）。57.2 への申し送り: 2FA 未登録の利用者のログインがトークンを発行する分岐の応答本文（33.9）を E2E で観測しなくなったので、47.10 か 57.2 で `TWO_FA_NOT_ENROLLED_USER` のログインの応答本文の観測を足す。login.spec のロックの検証は共有の役割の利用者をロックしている（専用の利用者へ移すのは後続）。E2E の全件 2800 件が緑（flaky 0、8533 秒）。
- 47.5: `AuthenticatedUserStateService`（`getState` / `invalidate`。鍵 `auth:user-state:<userId>` と世代の鍵 `auth:user-state-generation:<userId>`、TTL 60 秒、RBAC と同じ世代の照合の Lua で書き、Redis が ready でなければ DB から読む）を置き、鍵と Lua は依存の無い `backend/src/services/authenticated-user-state-cache.ts` に置いて E2E の補助（`e2e/helpers/user-state-cache.ts`）も同じファイルを読む。`/me` は状態を `getState` から読み、2FA の有効化はコミットの後に無効化する（パスワード変更は今は `passwordHash` しか書かないため無効化しない）。ログイン・2FA の検証・リフレッシュ・登録の応答の `user` に `mustChangePassword` を足し、2FA の有効化とパスワード変更の応答に `user: AuthUserView` を足した（読めないときは警告ログを残して省く）。統合の補助は本番の `invalidate` を呼び、E2E の補助（`createCustomUser`・`resetDedicatedUser`・`deleteSessionUsers`・`prepareTotpCode`）は ioredis で同じ「消して世代を進める」処理を行う。E2E の `REDIS_URL` は既定 `redis://localhost:6380/1`（試験環境の backend は論理 DB 1）、ci.yml は `redis://localhost:6379`（CI の backend は DB 0）で、届かなければ例外。ルートの devDependencies の `ioredis` は lockfile へ 8 エントリだけを外科的に足し、alpine の `npm ci --dry-run` で確かめた。47.6 / 49.x への申し送り: 利用者の削除（`user-role.service.ts` の `tx.user.delete`）の後に無効化していないため、`getState` の null を 401 にすると削除の直後に最大 60 秒素通りする。`/2fa/enable`・`/password/change` の swagger の応答の定義に `user` が無く、ログインの応答の定義に `twoFactorEnabled` も無い（画面が `user` を使う 47.6 で揃える）。E2E の全件は 2 回とも赤（1 回目 2794 件緑・2 件失敗・1 件 flaky、8919 秒。2 回目 2795 件緑・2 件失敗、8881 秒）。失敗はどちらも数量表の取り込みの OCR の `import-e2e.spec.ts:1695`・`:2103`（抽出テキストが 45 秒以内に出ない）で、単独では 3 回とも緑。47.5 が原因かは未切り分け（HEAD で全件を流して比べる）のため、完了の印を付けずに変更をコミットした（利用者の指示 2026-10-21）。帰属の結論（2026-10-21）: 47.5 は原因でない。失敗した試行 8 回の trace は全て `cdn.jsdelivr.net`（Tesseract.js の worker）の `net::ERR_NAME_NOT_RESOLVED` で、OCR はブラウザ内で完結し backend・Redis を通らない。HEAD で `import-e2e.spec.ts` は 46/46 緑。外部 CDN への依存は既存の脆さ（直すなら Tesseract の資材の自前配信を別タスクで）。独立レビュー APPROVED（単体 6448・統合 1201・対象 E2E・関門が緑、変異 3 種で検出を確認）。
- 47.6: `authenticate` が 47.5 の `getState` で照合し、不在は 401、無効化は 401 `ACCOUNT_DISABLED`（リフレッシュもローテーション前に拒否）、初回変更中は 403 `PASSWORD_CHANGE_REQUIRED`、2FA 未登録は 403 `TWO_FACTOR_SETUP_REQUIRED`（`/me` を含む。優先順位は無効化→初回変更→2FA 未登録、経路キーは `req.baseUrl + req.path`）。状態の取得の失敗は `next(error)`（500／接続タイムアウトは 503）。パスワード変更とリセットは共通の `updatePasswordInTransaction` で `mustChangePassword` を解き、コミット後に状態キャッシュを無効化する（リセットでも解く点は design の状態遷移の図に無い）。画面は `ProtectedRoute` が `/profile/2fa-setup`・`/setup/password` だけを開き、制限中のヘッダーはログアウトだけ。2FA 設定の完了で保存した遷移先、無ければ `/dashboard` へ戻る（登録済みの利用者の変更はプロフィールへ）。登録直後は 2FA 設定画面へ進み、案内は sessionStorage `twoFactorSetupNotice` で渡す（二段のリダイレクトで route state が失われるため）。design からの逸脱: Error Handling は「403 で利用者を取り直す」とするが、制限中は `/me` も 403 のため、ApiClient のコールバックでエラーコードの示す状態を `applyUserRestriction` で反映する。47.5 の申し送り（削除の後の無効化・swagger の `AuthUserView`・2FA 未登録のログイン応答本文の E2E）は解消。47.8・49.2 への申し送り: 34.8・36.1 の E2E は管理者の再設定と無効化の操作が無いため DB の書き込みとキャッシュの無効化で状態を作っている。両タスクで実際の操作の経路へ差し替える。AuthContext を購読した画面は再描画で関数の参照が変わり検証がやり直されたため useCallback で固定した。鮮度の宣言: t13 1939→1947、featureless-headers 583→584。独立レビュー APPROVED（単体 backend 6467・frontend 12356、統合 85 ファイル、対象 E2E、関門が緑、変異 2 種で検出）。
- 47.7: `seedAdminUser` は既存の管理者の早期 return の後（作成するときだけ）に `PasswordService.validatePasswordStrength`（2.5〜2.8、メールアドレスと表示名を userInputs に渡す）で検証し、違反の種別だけを載せた例外で止め（値は載せない）、`mustChangePassword: true` で作る。PasswordService は作成時だけ動的 import し、Bull のキューが Redis へつないで seed が終わらないのを避けるため EmailService の代わりに触れると例外の Proxy を渡す（型の保証を外す二重キャスト。判定を純粋関数へ切り出すのが本来の形）。dev・test・CI の compose も entrypoint で同じ seed を回すため新規の dev DB の admin@example.com は初回変更を要するが、E2E は global-setup が利用者を作り直し（既定 false）影響しない。本番の entrypoint は seed の失敗を許して起動を続けるため、弱い値では管理者が作られずエラーログだけが残る。`backend/performance/*.perf.ts` は admin@example.com でログインするため 47.6 以降そのままでは通らない（CI 外）。独立レビュー APPROVED（単体 6474・統合の関連 19 ファイル・実 seed の exit 1/0・変異 3 種で検出）。E2E の全件 2806 件の緑は実装者の実行による。
- 47.8: 管理者の利用者の操作のルーター `backend/src/routes/user-inventory.routes.ts`（`POST /:id/2fa/reset`、`user:manage`、204／自己は 403 `SELF_RESET_FORBIDDEN`（トランザクションの前に判定）／不在は 404 `USER_NOT_FOUND`。経路ごとに `authenticate`・`requirePermission` を付け、app.ts で `userRolesRoutes` より前に `/api/v1/users` へマウント。棚卸しの経路は 49.5 が足す）。`TwoFactorService.resetByAdmin` は 1 トランザクションで利用者単位のロック・全リフレッシュトークンの失効・バックアップコードの削除・秘密鍵と再登録中の秘密鍵の消去・監査 `TWO_FACTOR_RESET_BY_ADMIN` を行い、コミット後に状態のキャッシュを無効化する（失敗は警告ログ）。再登録は `POST /api/v1/auth/2fa/reenroll/start`（現在のコードを `verifyTOTP` で確かめ、新しい秘密鍵を暗号化して `twoFactorPendingSecret` に置く）と `/confirm`（条件付き `updateMany` で本採用・バックアップコード 10 個の作り直し・監査 `TWO_FACTOR_REENROLLED`）。再登録の経路は 47.6 の許可リストに無く、2FA 未登録の利用者は 403。design からの逸脱: `TwoFactorError` の名前は design の `INVALID_CODE`・`NOT_ENABLED` でなく既存の `INVALID_TOTP_CODE`・`TWO_FACTOR_NOT_ENABLED`（57.2 で design を追随させる）。再設定は `twoFactorLastUsedStep`・失敗回数・ロックの列を消さない（design に記述なし）。再登録の失敗の監査は 53.1。後続への申し送り: (1) 開始の書き込みは無条件の `update` のため、並行の管理者の再設定の後に再登録中の秘密鍵が残りうる（`updateMany` の条件付きにするか `enableTwoFactor` で null を書く）。(2) 34.7 は失効をリフレッシュトークンだけに求め、アクセストークン（15 分）は残るため、端末を奪った側が古いトークンで `/2fa/setup`・`/2fa/enable` を先に呼べる（要件の見直しを利用者に上申）。(3) E2E 36.1（`user-state-restriction.spec.ts:253`）はセッション復元のリフレッシュ完了前に `/api/projects` を送り 401 になる flaky が既存にあり、49.2 で差し替える際に復元の完了を待つ。34.8 の E2E は実際の再設定 API へ差し替えた。独立レビュー APPROVED（単体 6490、統合の関連 14 ファイル、変異で検出）。実装者の報告では統合の全 86 ファイル・auth の E2E 255 件が緑。
- 47.9: `TwoFactorSetupPage` は開いた時点の `twoFactorEnabled` で手順を固定し（`isReenrollment`）、登録済みの利用者には `TwoFactorReenrollForm`（現在のコード→`reenroll/start`→新しい QR と手入力の秘密鍵→新しいコード→`reenroll/confirm`→新しいバックアップコード。段ごとに見出しへフォーカスを移し、`INVALID_TOTP_CODE`・`TWO_FACTOR_NOT_ENABLED`・`REENROLLMENT_NOT_STARTED`（段 1 へ戻す）で案内を分ける）を出す。バックアップコードの表示は `TwoFactorBackupCodes` へ切り出して新規の設定と共用し、釦を 44px・折り返しありにした。部品 2 つは design の変更ファイル表に無い。E2E の auth-forms-focus-visible は登録済みの利用者で再登録の段 1 を、新規の設定の段は `TWO_FA_NOT_ENROLLED_USER` で巡る形へ改めた。鮮度: t13 1947→1948（名前 398→399、同 spec の参照 1 件）。後続への申し送り（47.10・57.2）: 再登録の画面の表示中に管理者が再設定すると `/2fa/reenroll/*` は許可リストに無く 403 `TWO_FACTOR_SETUP_REQUIRED` が返り、`isReenrollment` が true のまま一般の文言だけが出る（キャンセルで再マウントすれば復帰する。`TWO_FACTOR_NOT_ENABLED` の分岐は実際には届かない）。段 4 の見出しが h2 で段 1〜3 の h3 と階層が揃わない。部品はテストより先に書かれたため RED の証跡は画面のテストのみで、レビューの変異 5 種で検出を確認した。独立レビュー APPROVED。
- 47.10: `e2e/specs/auth/two-factor-mandatory.spec.ts` の 2 件。初期管理者の通しの流れ（`PASSWORD_CHANGE_REQUIRED_USER`：37.7 のパスワード変更の画面への閉じ込め→34.1 再ログインで設定の画面→34.3 他の URL の置き換え→34.2 管理者の API・書き込み・再登録・変更済みのパスワード変更が 403（対照に `/2fa/setup` が 200）→34.4 元の遷移先へ→34.6 無効化は 403）と、再登録（`STATE_CHANGE_USER`：画面の 4 段、新しい秘密鍵は `reenroll-secret-key` の表示から読み、旧い鍵とバックアップコードはログイン API で 401）。34.5 は register.spec.ts、一般の利用者の 34.1〜34.4 は user-state-restriction.spec.ts が持ち、重複させない。鮮度: t13 1948→1969（名前 399→406、同 spec）。赤の帰属: `user-state-restriction.spec.ts:153`（34.8）は 47.8 で `getAccessToken(page,'ADMIN_USER')` と実際の再設定 API へ改めたことで導入した順序依存で、`token-refresh.spec.ts` の「トークンリフレッシュパフォーマンス」が `cleanDatabase()` の後に REGULAR_USER だけを作り戻さないため、two-factor.spec.ts（afterAll で全利用者を作り直す）を挟まない部分集合で流すと 401 になる。全件の順序では緑。修正は 47.10 の直後の fix コミットで行う。独立レビュー APPROVED（変異 M1〜M3 とレビューの変異で検出）。
- 48.1: `RuntimeMode.isRateLimitBypassAllowed()`（`NODE_ENV=test`、または development かつ `DISABLE_RATE_LIMIT==='true'` だけで真。本番と未指定では変数を読まない。backend で `DISABLE_RATE_LIMIT` を読むのは runtime-mode.ts だけ）。`createRateLimiters({ runtimeMode?, getRedisClient? })` で組み立て、専用の制限 `twoFactorVerify`（5 分 10 回）・`passwordReset`・`registration`（15 分 10 回）を `mountAuthRateLimitPolicy(app, limiters)` が httpLogger・apiLimiter の後、各ルーターの前に掛ける（`POST /verify-2fa`・`/verify-2fa/backup`・`POST /password/reset`・`GET /password/verify-reset`・`POST /register`・`GET /api/v1/invitations/verify`。`/password/reset-request` は 48.2）。既存の api・login・refresh・invitation の制限も同じ判定に揃えた。`RedisRateLimitStore` は Redis の不在・失敗で `totalHits:1` を返して制限が外れていたのを、制限ごとの `MemoryStore` への退避に改めた（Redis とメモリを短い間隔で行き来すると最大で上限の約 2 倍まで通りうる）。48.3 は `createRateLimiters({ runtimeMode: createRuntimeMode({ NODE_ENV: 'production' }), getRedisClient })` と `mountAuthRateLimitPolicy(testApp, limiters)` で組み立てる。429 ごとの `SecurityAnomalyMonitor.observe`（43.3）は未実装。`scripts/check-dead-script-env.ts` の注釈は読み手を rateLimit.middleware.ts のままにしている（57.2 で揃える）。E2E で見つかった別の欠陥: `e2e/specs/integration/same-origin-api-proxy.spec.ts:137` は 45.4 以降の `loginAsUser` が共有の Cookie で `/refresh` だけを使い `POST /login` を送らないため、Cookie が有効な順序では赤になる（48.1 を外した HEAD でも同じ）。独立レビュー APPROVED（単体 6517、統合の関連 6 ファイル、auth の E2E 54 件）。実装者の報告では統合の全件と E2E の全 228 spec を流し、429 は出ていない。
- 48.2: `POST /api/v1/auth/password/reset-request` に `passwordResetRequestByIp`（1 時間 5 回、超過は 429）と `passwordResetRequestByEmail`（1 時間 5 回、鍵は前後の空白を除き小文字にしたメールアドレスの SHA-256、`standardHeaders: false`、超過は通常と同じ 200 と本文 `PASSWORD_RESET_REQUEST_ACCEPTED_RESPONSE` を返してルーターへ渡さない。本文に文字列の email が無ければ数えず後ろの検証が 400）をこの順で掛ける。Redis の接頭辞は `rl:password-reset-request-ip:`・`rl:password-reset-request-email:`。有効期限は `SESSION_CONFIG.PASSWORD_RESET_TOKEN_EXPIRY_MS`（1 時間）だけで決め（PasswordService の 24 時間の定数を削除）、メールの本文も `expiryHours` を同じ定義から渡す（1 時間の倍数でない値にすると「0.5時間」と描くため、変えるときは分で組み立てる）。新しい要求は同じトランザクションで `deleteMany({ userId, usedAt: null })` してから作る（削除したトークンは `RESET_TOKEN_INVALID`）。応答時間はそろえていない（design に規定なし）。形式の誤った文字列の email は 5 回までは 400、6 回目からは 200 になる。独立レビューは 1 巡目で差し戻し（メールの本文の 24 時間・api-spec.json の未再生成・E2E の 24 時間の既定）、2 巡目で APPROVED。
- 48.3: `backend/src/__tests__/integration/auth-rate-limit-policy.integration.test.ts`（8 件）。試験用の express に `configureTrustProxy(testApp, 1)`・httpLogger・`mountAuthRateLimitPolicy`（`createRuntimeMode({ NODE_ENV: 'production', DISABLE_RATE_LIMIT: 'true' })` と実 Redis）・本物の authRoutes と `createInvitationRoutes` を載せ、35.1（先頭の XFF と X-Real-IP を偽っても末尾の値で数え、偽の鍵を作らない）・35.3・35.4（送信元とメールアドレス）・35.5・35.6（対照に development の明示）を Redis の鍵の件数まで主張する。beforeAll は Redis が ready であることを expect する（スキップしない）。vitest.setup.ts が httpLogger を差し替えるため試験のアプリにだけ `req.log ??= logger.child({})` を補う（本番は httpLogger が先に掛かり欠けない）。統合テストと E2E の backend は Redis の DB 1 を共有するため、送信元は TEST-NET-1 だけを使い、名指しの鍵だけを消す。見出しは一行の形 `Requirements (user-authentication): 35.1, ...` にすると freshness の `named-inline-id-headers-after-115308` が動くため、一覧の形（次の行から `- REQ-35.x: ...`）にする。後続の候補: リセットの要求の利用者の検索（`password.service.ts` の `findUnique({ where: { email } })`）は大文字小文字を区別するため、大文字で入力すると送信されない（48.x 以前からの振る舞い。登録とログインを含めたメールアドレスの正規化の方針は別に判断する）。本番の段数（design は 2）での実測は配備時の確認事項。独立レビュー APPROVED（変異 3 種とレビューの XFF の変異で検出、統合の全 87 ファイル緑）。
- 49.1: `backend/src/services/admin-notification.service.ts` の `notifyAllAdmins({ kind, subject, lines })`（種別は design の 6 つ）。宛先は `admin` ロールかつ `isActive: true` の利用者で、宛先ごとに 1 ジョブ（`EmailService.sendAdminNotificationEmail`、ジョブ名 `admin-notification-email`、テンプレート `admin-notification-email.hbs`）をキューへ入れ、Sentry へ `captureMessage('Admin notification: <kind>', 'warning', …)` を送る。宛先の取得・投入・Sentry の失敗は警告ログ（取得と投入は captureException も）に留め呼び出し元へ伝えない。有効な管理者が 0 人ならメールを送らず Sentry へは届ける。49.4 は対象の一覧を `lines` に入れて 1 回呼ぶ。UserRoleService の 4 番目の引数は通知の部品に変わり、管理者ロール変更の通知は `ADMIN_ROLE_CHANGED`（Sentry の文言は旧 `Critical: System Administrator role assigned/removed` から変わるため、既存のアラート規則があれば見直す）。旧ジョブ `admin-role-changed-alert` の処理とテンプレートは、切り替え前に積まれたジョブ（再送の待ちは最長約 7.3 時間）を処理するため残した（後続のリリースで削除するかは利用者の判断待ち）。`backend/scripts/check-dist-assets.ts` の偽のキューに `on` が無く 44.8 以降 HEAD で失敗していたのを直した（ci.yml・pre-push で走る）。email.service.ts のヘッダーに番号の行を足すと要件被覆の自己検査の上限を超えるため、番号はメソッドのコメントに書く。独立レビュー APPROVED（単体 6543、統合の関連 4 ファイル、`check:dist-assets` 緑）。
- 49.2: `backend/src/services/account-status.service.ts` の `deactivate`・`reactivate`。自己は取引の前に `SELF_DEACTIVATION_FORBIDDEN`、取引の中で admin ロールの行を `lockAdminRoleForLastAdminCheck`（user-role.service.ts から export。`FOR NO KEY UPDATE` でロールの解除・利用者の削除と直列化）でロックしてから、不在 `USER_NOT_FOUND`・同じ状態 `ALREADY_IN_STATE`・最後の有効な管理者 `LAST_ACTIVE_ADMIN_PROTECTED`（admin ロールかつ isActive の対象以外の数）を判定し、条件付き `updateMany`・`revokeAllRefreshTokensForUser`・監査 `USER_DEACTIVATED` を行う。再有効化は `deactivatedAt`・`deactivationReason` を null に戻し監査 `USER_REACTIVATED`。コミットの後に invalidate、続けて `notifyAllAdmins`（NODE_ENV=test でも抑止しない）。経路は 47.8 のルーターの `POST /:id/deactivate`・`/:id/reactivate`（`user:manage`、reason は前後の空白を除き 1〜1000 文字、204／400 `VALIDATION_ERROR`／403／404／409 は各種別名）。E2E の 36.1 は実際の無効化 API（`STATE_CHANGE_USER`）へ差し替え、`waitForAuthenticatedSession` で復元を待ってから要求して 47.8 の flaky を解消した。統合の最後の管理者の検証は他の管理者を一時的に無効にし finally で戻す（E2E と同時に流さない）。後続への申し送り: (1) `UserRoleService` のロールの解除・利用者の削除の最後の管理者の判定は無効な管理者も数えるため、有効な管理者 A と無効な管理者 B の状態で A のロールを外すか削除すると有効な管理者が 0 人になる（design は is_active の数）。(2) 再有効化は `lastLoginAt` を変えないため、90 日の自動無効化（49.4、`COALESCE(last_login_at, created_at)`）で翌日に再び無効化されうる（起点の扱いを 49.4 で利用者に確認する）。独立レビュー APPROVED（単体 6572、統合 88 ファイル、auth の E2E 257 件、変異で検出）。
- 49.2 の後続の修正: `UserRoleService` の admin ロールの解除（`removeRoleInTransaction`）と利用者の削除（`deleteUser`）の最後の管理者の判定を「対象者以外の有効な管理者の数（`userId: { not }`・`user: { isActive: true }`）が 0 なら拒否（400 `LAST_ADMIN_PROTECTED`）」へ改めた。無効化された対象者の解除・削除は有効な管理者を減らさないため判定を飛ばす。解除は対象者の isActive をロックの前に読むが、「対象者以外が 0」の形は古い値でも有効な管理者の数を増減させず安全側に倒れる。
- 49.3: `AuthService.login` は利用者の検索の直後（ロックの判定と失敗回数の加算より前）に `isActive === false` を判定し、ハッシュの照合（結果は使わない）と `addTimingAttackDelay` の後に `INVALID_CREDENTIALS` を返す（ロック中でも `ACCOUNT_LOCKED` を返さず、失敗回数も数えない。応答の状態コード・本文・見出しはパスワード誤りと一致を統合テストで実測）。`verifySecondFactor` は 2FA の段階の間に無効化された利用者を照合の前に `CHALLENGE_INVALID`（既存の 401）で拒否する。`lastLoginAt` はトークンを発行する時点だけで、失敗回数を戻す既存の update に同じ書き込みとして記録する（2FA 未登録のパスワードの段階、TOTP・バックアップコードの検証の成功。requires2FA の段階・refresh・登録直後の自動ログインでは記録しない。49.4 は `COALESCE(last_login_at, created_at)` で整合）。トークンを発行する経路は登録・login・verifySecondFactor・refresh の 4 つだけ（2FA の setup・再登録の確定・パスワードリセットの完了は発行しない）。後続の候補: `lastLoginAt` は `createSession` より前に書くため、セッションの作成が失敗すると日時だけが残りうる（影響は自動無効化の起点が延びるだけ）。36.2・36.7 の E2E は 49.8。独立レビュー APPROVED（単体 6589、統合 1233、E2E 2808、変異 6 種で検出）。
- 2026-10-22 の利用者の判断: (1) 要件34.7 を改訂し、再設定より前のアクセストークンの拒否を 47.11 として起票した（世代の番号 `access_token_generation` で比べる）。(2) 要件36.8 の起点に最後の再有効化日時を加え、49.4 に `reactivated_at` の追加を含めた。(3) 49.1 で残した旧ジョブ `admin-role-changed-alert` の処理とテンプレートは、次のデプロイの後に削除する（本番の切り替え前のジョブの処理を待つ。削除は本ブランチのデプロイの後の別のコミットで行う）。
- 47.11: 移行 `20261022000000_security_remediation_ipa_20261009_access_token_generation`（`users.access_token_generation INTEGER NOT NULL DEFAULT 0`）。`TokenService.generateAccessToken` は `accessTokenGeneration` を必須とし `gen` を載せる（発行は auth.service の登録・ログイン・2FA の検証・リフレッシュの 4 か所で、いずれも DB の利用者の値。リフレッシュは発行時に読み直す）。`resetByAdmin` は秘密鍵の消去と同じ `tx.user.update` で `{ increment: 1 }`。状態の取得は `accessTokenGeneration` を返し、世代を持たない旧い形のキャッシュは形の不一致として DB から読み直す（デプロイ直後の最大 60 秒は警告ログ `Ignored malformed user state cache entry` が出る）。`authenticate` は利用者の不在の判定の直後・状態の表の前に `(gen ?? 0) < accessTokenGeneration` を、署名の不正と共通の `respondInvalidToken`（同じ 401・本文・`WWW-Authenticate`）で拒否する。47.8 の統合テストの「再設定の直後の旧トークンは 403」は改訂後の 34.7 に合わせて 401 にし、403 と `/2fa/setup` 200 はログインし直したトークンで主張する。世代は戻さない（E2E の専用利用者もログインごとに現在の世代で発行するため支障なし）。画面の 401→リフレッシュ失敗→ログイン画面は既存の流れで、E2E の主張は 49.8。後続の候補: E2E の `projects/project-sort-extension.spec.ts:47` と `project-status-counts-and-defaults.spec.ts:36` は単独や分割の実行で projects が 0 行のため赤（世代の照合を外しても赤、他の spec のデータに依存する既存の順序依存。全件の順序での成否は未確認）。独立レビュー APPROVED（単体 6600、統合 90 ファイル、auth の E2E 257 件、変異で検出）。
- 49.4: 移行 `20261022010000_security_remediation_ipa_20261009_reactivated_at`（`users.reactivated_at`、NULL 可・埋め戻しなし）。`AccountStatusService.reactivate`（画面）とスクリプトは `reactivatedAt` を書き `lastLoginAt` を書かない。`deactivateInactiveUsers(now)` は `inactiveUserWhere`（`isActive ∧ createdAt<cutoff ∧ (lastLoginAt null ∨ <cutoff) ∧ (reactivatedAt null ∨ <cutoff)`、NULL を無視する GREATEST と同値、cutoff は now−90×86400000ms）で 100 人ずつ読み、利用者ごとの取引で同じ条件の `updateMany` を判定し直し（並行のログイン・再有効化を上書きしない）、`deactivated_at`・理由「90 日間利用が無いための自動無効化」・`revokeAllRefreshTokensForUser`・監査 `USER_AUTO_DEACTIVATED`（実行者なし、`trigger:'inactivity'`）を書く。コミットの後に対象者ごとに invalidate し、`USERS_AUTO_DEACTIVATED` を 1 通（0 人なら送らない）。最後の有効な管理者も対象で、その場合の通知は宛先 0 人で Sentry だけに届く（本文に復旧の手順）。ジョブ `inactive-user-deactivation`（毎日 03:00 Asia/Tokyo、`ScheduledJobRunner` は NODE_ENV=test で登録しないため E2E の利用者は自動無効化されない）。復旧 `npm run user:reactivate -- --email <address>`（`backend/src/scripts/reactivate-user.ts`。package.json は `sh -c` で src の有無を見て tsx と `node dist/src/scripts/reactivate-user.js` を切り替える。引数はそのまま位置引数で渡り注入は無いことをレビューが確認。監査 `USER_REACTIVATED`（`trigger:'operator_script'`、実行者なし）・invalidate・通知。既に有効は exit 0 で何もしない、不在は 1、引数の誤りは 2）。backend/package.json の変更で test コンテナの entrypoint が依存を入れ直し、npm の ETIMEDOUT で停止することがある（`docker start` で復帰）。後続の候補（独立レビューの Suggestion）: (1) 2 バッチ目以降の候補の読み出しが失敗すると、既にコミットした利用者の通知（36.9）が出ないまま投げる（ループを try/finally で囲み通知してから投げ直す）。(2) スクリプトはメールアドレスを大文字小文字そのままで引く。(3) Redis に繋がらないときスクリプトが通知の投入で終わらないことがある。独立レビュー APPROVED（単体 6631、統合 91 ファイル、E2E 全件、変異で検出）。
- 49.4 の後続の修正: `deactivateInactiveUsers` の候補の読み出しと無効化のループを `deactivateInactiveUsersInBatches` へ分け、try/finally で囲んだ。続きの読み出しが失敗しても、それまでにコミットした対象者を 1 通で通知してから失敗を投げる（コミット済みの利用者は再実行で対象から外れ、通知が失われていたため。36.9）。通知の失敗は `notifyAutoDeactivation` が握りつぶすため、元の失敗を隠さない。単体テストで修正前に通知が 0 回で赤になることを確かめた。
- 49.5: `backend/src/services/user-inventory.service.ts`（`UserInventoryService.list`・`buildUserInventoryWhere`）と user-inventory.routes.ts の `GET /inventory`（`authenticate`＋`requirePermission('user:read')`、既存の `GET /api/v1/users` と同じ。一般ユーザーは 403、未認証は 401、不正なクエリは 400 `VALIDATION_ERROR`、未知のキーは捨てる）。応答は `{ data: UserInventoryItem[], pagination: { page, limit, total, totalPages } }`（limit 既定 20・上限 100）。select は design の 9 項目に要る列だけで、秘密の値は選ばない。`inactiveDaysAtLeast=N`（0〜36500）は「最終ログインから N 日以上」（`lastLoginAt <= now−N×24h`、ログイン実績が無ければ作成日時から数える。reactivatedAt は使わない（36.11 の文言））。並びは lastLoginAt 昇順（null が先）→createdAt→id で、未ログインの新しい利用者が長くログインの無い利用者より先に並ぶ（経過日数の指標と一致させるなら `COALESCE(last_login_at, created_at)` の並びが要る。49.6 の画面と合わせて検討）。api-spec.json は `npm run docs:generate` で再生成（追加 169 行のみ、レビューが再生成して一致を確認）。後続の候補: 統合の「ページ情報」のテストは DB 全体の件数と比べるため、E2E と同時に流すと揺らぎうる。独立レビュー APPROVED（単体 6656、統合 92 ファイル、auth の E2E 257 件と admin 系 28 件、変異で検出。backend の経路の追加のため E2E の残りの全件は未実行）。
- 49.6: `frontend/src/pages/UserInventoryPage.tsx`（`/admin/user-inventory`、`ProtectedRoute requiredRole="admin"` の内側。管理メニューの「ユーザー管理」の直後に「ユーザー棚卸し」、testId `admin-menu-user-inventory`）と `frontend/src/api/user-inventory.ts`。操作の列は `usePermission` の `user:manage` のときだけ出し、自分自身の行の 2 つのボタン（無効化・再有効化の切り替え、2FA の再設定）は disabled で理由を aria-describedby で読ませる。理由は trim 後 1〜1000 を送信時に検証（入力は拒まない）、経過日数は NFKC 後 0〜36500 の整数。誤りは code で判定（SELF_DEACTIVATION_FORBIDDEN は 409、SELF_RESET_FORBIDDEN は 403）、ALREADY_IN_STATE と 404 は一覧を取り直す。並びは API のまま（経過日数の指標とずれることは画面の説明に書き、変えないと判断）。ダイアログは既存の FocusManager、変換中は Escape で閉じない。後続の候補: 絞り込みで操作した行が消えるとフォーカスが body へ落ちる。`aria-describedby` が role=dialog でなく内側の div に付く（FocusManager に口が無い）。POST の 5xx 再試行で 2FA の再設定が二重に実行されうる（`disableRetry` を検討）。375 幅の実ブラウザ確認は 49.8 の E2E で行う。独立レビュー APPROVED（単体 41 件・全件 12452、変異 7 種＋レビューの変異で検出、frontend を作り直して E2E 全件緑）。
- 49.7: `GET /api/users/assignable` の where に `isActive: true` を足し（17.3 の admin・ロック中の除外は残す）、応答を `{ id, displayName }` に詰め直した。`UserSelect` に `currentAssignee` を足し、取得に成功して候補に無いときだけ表示名に「（無効）」を添えて選択中のまま出す。取得に失敗したときは有効かどうか判定できないので注記なしで出す（レビューの差し戻しで修正）。`ProjectForm` の `currentAssignees` と `ProjectEditPage` で案件の詳細の salesPerson/constructionPerson を渡す。案件の詳細画面は以前から無効な担当者の名前を出している。本番コードの見出しに `Requirements (user-authentication):` を付けると site-survey の freshness（584→586）が動くため、地の文の注記にした。既知の事項（利用者に報告済み・未対応）: ロック中や後から admin になった担当者にも「（無効）」が付く（design の「候補（有効な利用者だけ）」と 17.3 の除外のずれ。見分けるには案件の詳細が状態を返す必要があり project-management の所管）。`validateAssignableUser` は無効な利用者を拒まない（project-management の業務規則）。独立レビュー APPROVED（第2回。単体 backend 6659・frontend 12458、E2E 全 228 本は既知の順序依存 2 本以外緑）。
- 49.8: `e2e/specs/admin/user-inventory.spec.ts`（5 件、`STATE_CHANGE_USER` を各テストの冒頭で `resetDedicatedUser`）。棚卸し画面の列と最終ログイン日時（DB の値を画面の書式で照合）、状態と経過日数 30／31 日の境界、375 幅のはみ出し、無効化で対象者の API が 401 `ACCOUNT_DISABLED`・リフレッシュ 401・正しいパスワードのログインが誤りと同一応答・担当者候補から外れ（`{id, displayName}` だけ）・案件の詳細と編集に名前（「（無効）」）、再有効化で復帰、自分自身の行の無効と API の 409／403、一般ユーザーの 403、2FA の再設定で秘密鍵等が消え旧いトークンの `/2fa/setup` が 401 `INVALID_TOKEN`・再ログインで設定画面・監査ログ画面に記録。36.5 の最後の有効な管理者の拒否は共有の管理者の状態を壊すため E2E の対象外（49.2 の統合テストが確かめる）。E2E で 375 幅に 149px のはみ出しを検出し、`UserInventoryPage` の表の横送りの枠に `position: 'relative'` を足して直した（見えない文言の絶対配置が枠の外へ出ていた）。鮮度宣言 `t13-anchor-references-after-115303` を 1969→1983（名前 406→415）へ貼り直し、spec を外すと戻ることで帰属を確かめた。後続の候補: test 1 が対象者の lastLoginAt を 30 日前へ書き換えたまま終わる（`resetDedicatedUser` は lastLoginAt・reactivatedAt を戻さない）。境界の主張は他に 30〜31 日前の利用者がいない前提に依存する。ログイン直後の再読み込みで復元のリフレッシュと `/me` が競合する flaky が 1 回出た（user-state-restriction にも潜在しうる）。独立レビュー APPROVED（変異 8 種＋レビューの 1 種で検出、E2E 全件 2813 件緑）。
- 50.1: 移行 `20261023000000_security_remediation_ipa_20261009_invitation_token_hash`（`invitations.token_hash` 空を許す一意、`encode(sha256(convert_to(token,'UTF8')),'hex')` で原文から移し、空の行は空のまま。pgcrypto 不要）。`backend/src/utils/invitation-token.ts`（`hashInvitationToken`・`buildInvitationUrl`。招待 URL の組み立てはここ 1 か所で、50.3 はここを変える）。作成（201）と新設の `POST /api/v1/invitations/:id/resend`（200、`user:invite`。同じ行のハッシュと期限 7 日を置き換え、使用済み・取り消し済みは 400、不在は 404、招待後に登録済みのメールアドレスは 409）だけが要約と `invitationUrl` を返し、一覧は `INVITATION_SUMMARY_SELECT`（トークン・ハッシュ・URL なし）。取り消しは作成者の確認を外した。`INVITATION_CREATED`・`INVITATION_REVOKED`・`INVITATION_RESENT`・`INVITATION_ACCEPTED`（register の取引の中）を操作と同じ取引で記録する。掃除は `tokenHash: null`。E2E の `createInvitation` と統合の `invitation-fixture.ts` はハッシュを保存して原文を返す。招待画面は作成・再送信の直後だけサーバーの URL を出し、行のコピーは撤去した。Feature Flag は列の作り替えで使えず、各層でテストを先に書いて赤を記録した。テストの機能名の無い見出しに要件の行を足すと `req-coverage-selftest` の眠っている名乗りの上限（5031）を超えて freshness が赤になるため、印は各試験の `@requirement` に寄せた。後続の候補: `resendInvitation` の update が状態を条件にしておらず、検査と更新の間に登録が確定すると `used` を `pending` へ戻しうる（`updateMany` に状態の条件を付けて件数で判定すると堅い）。取り消し済みの再取り消しは監査を再び書く。既存の問題（未変更）: 画面の状態の値（accepted/cancelled）と backend（used/revoked）の食い違い、invitations.spec の used/expired の主張がメールアドレスの字面に `/Used|Expired/i` が当たって空振りで成立、backend が `expired` を立てず期限切れにも取り消しが出る（50.4 か 57.2 で扱う）。新しい種別の監査ログ画面の表示名は 50.4 で決める。独立レビュー APPROVED（単体 backend 6670・frontend 12459、統合 93 ファイル 1261、E2E 全件緑、SQL と node のハッシュの一致を実測）。
- 50.2: 移行 `20261023010000_security_remediation_ipa_20261009_password_reset_token_hash`（`password_reset_tokens.token_hash` を原文から `encode(sha256(convert_to(token,'UTF8')),'hex')` で移して NOT NULL・一意にし、`token` 列と索引 2 つを削除。掃除は行ごと削除するので空の行は無く、50.1 の招待と違い必須の列）。`backend/src/utils/password-reset-token.ts` の `hashPasswordResetToken` で保存し、`resetPassword` と `GET /password/verify-reset`（クエリの経路は 50.3 まで残す）はハッシュで引く。統合の `password-reset-token-fixture.ts` と E2E の `createPasswordResetToken` はハッシュを保存して原文を返す（E2E の直接作成 14 か所を置き換え）。掃除のジョブと `resetDedicatedUser` は列を参照しないので不変。**50.3 で必ず扱う**: `auth.routes.ts` の `POST /password/reset` の成功ログが `token.substring(0, 8)` を記録している（37.3 の「記録にトークンを残さない」に当たる。50.3 のタスク文には明記が無いので漏らさない）。後続の候補: `unit/routes/auth.routes.test.ts` の仮のテスト（`expect(true)`）に旧 `token:` のモックが残る。独立レビュー APPROVED（単体 6671、統合 94 ファイル 1264、E2E 全件緑、行のある表で移行を再現し FIPS の試験ベクトルと一致）。
- 50.3: 招待 URL は `buildInvitationUrl`（`/register#token=`）、リセットのリンクは新設の `buildPasswordResetUrl`（`backend/src/utils/password-reset-token.ts`、`/password-reset#token=`）で組み立てる。検証は `POST /api/v1/invitations/verify`（zod の本文）と `POST /api/v1/auth/password/verify-reset` に改め、GET の経路は削除（404）。`mountAuthRateLimitPolicy` の registration・passwordReset を POST の経路へ付け替えた。リセット成功のログは `PasswordService.resetPassword` の `{ userId }` だけ（50.2 の申し送りを解消）。メール送信の失敗理由の伏せ字は `[?&#]token=`。画面は `frontend/src/hooks/useUrlToken.ts`（フラグメント優先・移行期間はクエリも読む。最初の描画で取り込み StrictMode でも失わない。`history.replaceState(window.history.state, …)` で履歴を増やさずトークンだけ除く。同じタブでフラグメントだけ変わる経路を `hashchange` で拾う＝design に無い追加）。57.2 で揃える対象: design.md の旧い GET と `?token=` の記載（871・1058・1073・2208・2210・4345・4524 行付近の API 表とシーケンス図。正本の 5768・5273・5617 付近は POST とフラグメント）、hashchange の追記、docs/api/authentication.md の本文のキー `resetToken`（実装は `token`）。移行期間のクエリのリンクが nginx のアクセスログと Referer に残りうる件は 56.1（アクセスログの書式・Referrer-Policy）で解消する。担当の無い残余（55.3 か 57.2 で扱う）: frontend の Sentry（`frontend/src/utils/sentry.ts`）に URL・breadcrumb の伏せ字が無く、除去前の URL が tracing・replay・navigation breadcrumb に載りうる。backend の errorHandler が想定外の 500 で `req.body` を Sentry へ送る件は 55.3。後続の候補: `unit/routes/auth.routes.test.ts` の仮のテストの `GET` の見出し、InvitationManager の stories と単体テストの `?token=` の見本 URL。独立レビュー APPROVED（単体 backend 6676・frontend 12465、統合 95 ファイル 1267、E2E 全件緑、変異で検出）。
- 50.4: 新設 `e2e/specs/auth/invitation-reset-token-protection.spec.ts`（3 件）と共用の `e2e/helpers/mailpit.ts`（`password-reset.spec.ts` から移設、`listMailpitMessageIds`・`excludeIds` を追加。固定アドレスの専用利用者は操作前のメールを除いて新着だけを読む）。監査ログ画面に `INVITATION_CREATED`「招待作成」・`INVITATION_REVOKED`「招待取り消し」の表示名と絞り込みの選択肢を追加（`INVITATION_AUDIT_ACTIONS`。`SECURITY_REMEDIATION_AUDIT_ACTIONS` は backend と揃える前提のため混ぜない）。別の管理者は `createSessionUser('ADMIN_USER')` で作り、inviter が Restrict のため招待を先に消してから `deleteSessionUsers` を呼ぶ。`Date.now()` 由来のパスワードは同じ数字の連続でポリシーに掛かるため `uniquePassword` で詰める。鮮度宣言 t13 を 1983→1991（名前 415→421、新 spec を外すと戻る）へ貼り直した。残件（判断待ち）: 監査ログ画面の「対象」は招待 ID だけでメールアドレスは metadata にだけある（要件40.5 は記録を求め表示は求めない）。既存 invitations.spec の used/expired の主張の空振りと画面の状態値の食い違い（accepted/cancelled と used/revoked）は 57.2 か状態の不一致を直すタスクで扱う。`USER_DELETED`・`TWO_FACTOR_BACKUP_CODE_USED` の表示名は 53.5 等で扱う。
- 51.1: `backend/src/services/privilege-ceiling.ts` の `PrivilegeCeilingPolicy`（`assertCanAssignRole`・`assertCanGrantPermission`・`assertCanRenameRole`）。割り当てと権限の追加は 1 件・一括の共通処理（`assignRoleInTransaction`・`assignPermissionInTransaction`）の中で同じ取引のクライアントで判定し、一括は 1 件でも違反があれば全体をロールバックする。改名は `updateRole` の存在確認の直後（版の有無の両経路、同じ名前は可）。拒否は 403 `{ error:'FORBIDDEN', message, code:<CeilingError の種別> }`、監査は既存の `PERMISSION_CHECK_FAILED`（取引の外で記録し、記録の失敗は拒否を変えない）。ポリシーはサービスへの任意の引数で、本番で組み立てる user-roles.routes.ts・roles.routes.ts の 2 か所が必ず渡す（ルートの単体テストが確かめる。招待の登録の固定の `user` ロールと seed は判定の外）。既存の 4 テストファイルへ `@requirement` を足すと `featureless-headers-resolvable-by-own-feature-after-115308` が 584→588 で赤になるため、印は新設の privilege-ceiling.test.ts と roles.routes.test.ts だけに置いた。残件（要件38 の外、利用者の判断待ち）: `role:update` で既存のロールの priority を上げられ（`user:update` も持てば 38.1 の上限を実質的に外せる）、`role:create` で高い priority のロールを作れ、`*:*` 以外の自分が持たない権限を足せ、上限を超えるロールを外せる。admin（100）が 100 を超えるロールを作ると誰も割り当てられない。画面（UserManagement.tsx）は 403 の code を出し分けない。
- 51.2: `e2e/specs/admin/privilege-ceiling.spec.ts`（5 件、本番の変更なし）。管理画面は admin にしか開かないため、admin でない実行者（`role:update` だけ・`user:update` だけのロールをテストの中で作る。接頭辞 `e2e-ceiling-`）の拒否は API で、システムロールの改名（38.3）はロール管理画面で主張する。各拒否は status と code・DB の不変・`PERMISSION_CHECK_FAILED` の件数と metadata を見て、同じ実行者の上限内の操作（`adr:read` の追加、`user` の割り当て、上限ちょうどの優先度、非システムロールの改名）を対照に置く。afterEach はシステムロールの名前を戻してから接頭辞のロールを消す。38.4 は E2E の seed の写しを見る（本番の seed と移行は default-permissions.integration.test.ts が担う）。鮮度宣言 t13 を 1991→1998（名前 421→423、新 spec を外すと戻る）へ貼り直した。
- 52.1: `backend/src/services/project-scope.service.ts`（`ProjectScopeService` の `evaluateProjectAccess`（毎回 `findUnique` で読み、不在・論理削除は `not_found`、営業・工事・作成者の一致は `allowed`、それ以外は `RBACService.hasPermission(userId,'project:read_all')`（`*:*` にも一致）で `allowed`／`out_of_scope`）・`canAccessProject`・`buildProjectScopeWhere`（OR 3 条件、権限があれば null。論理削除は呼び出し側で `deletedAt: null` と AND で結ぶ）・`hasAllProjectsAccess`、単独の関数 `canAccessProject` と `getSharedProjectScopeService()`）と `backend/src/middleware/project-scope.middleware.ts`（`requireProjectScope(resolver, opts)`・`projectIdFromParam`。null・不在・範囲外はどれも `new NotFoundError()`（`NOT_FOUND`）、範囲外のときだけ `PROJECT_SCOPE_DENIED`（targetType `Project`、metadata の requestId・method・問い合わせ文字列を含まない path・`ipAddress`・userAgent）を記録し、記録の失敗は 404 を変えない）。経路への適用は 52.3。申し送り: 52.3 は案件の 404 の本文が `PROJECT_NOT_FOUND` から `NOT_FOUND` に変わる（design どおり）ため、frontend の site-surveys.ts・quantity-table.types.ts の場合分けへの影響を洗い出し、`buildProjectScopeWhere` に `deletedAt: null` を結ぶ。57.2 は design の interface に `evaluateProjectAccess`・`ProjectAccessDecision`・`ProjectScopeGuardOptions` を追記する。`SecurityAnomalyMonitor.observe('scope_denied')` は 55.4。範囲外のときだけ監査を await するため応答の時間差が出る点は 55.4 か 57 で検討する。
- 52.2: 洗い出しは作業ツリーだけの一時の配線（一覧・件数に `buildProjectScopeWhere` を AND、`requirePermission` の後で `/api/projects/:id` 系と業務 14 種の子リソースの ID 指定を `evaluateProjectAccess` で判定し範囲外は汎用の 404。一括の経路と署名 URL は対象外）で E2E 全 2821 件と統合 95 ファイルを回して行い、報告の前に HEAD へ戻した。**A（見えることを前提にしていた。前提データを改めた）**: construction-photo-additional.spec.ts の権限の出し分け 2 件（閲覧専用の利用者を工事担当者、REGULAR_USER を営業担当者に）、contract-detail-contractor.spec.ts 3 件と contract-list-pagination.spec.ts 2 件（前提データの営業担当者・作成者を REGULAR_USER へ）、estimate-edit-presence-e2e.spec.ts 2 件（REGULAR_USER_2 を工事担当者に）、site-survey-crud.spec.ts の同時編集の競合（作った利用者を工事担当者に）、統合 contract.api の user ロールの一覧・作成 2 件、estimate-edit-session.api 5 件（利用者 B を工事担当者に）。`deleteSessionUsers` は削除の前に、セッションの利用者を工事担当者にした案件の参照だけを外す（外部キーが Restrict のため）。担当者の立場が効く本番の箇所は signed-url.service.ts だけで、権限の出し分けの主張は空振りしない。**B（404 の本文が `PROJECT_NOT_FOUND` から `NOT_FOUND` に変わるだけで落ちる。52.3 と各業務の適用の所管）**: site-survey-crud.spec.ts「存在しないプロジェクトでは現場調査を作成できない」（画面が「Not found」を出す）、統合 estimate.api・contract.api・site-survey.api・quantity-table.api の `PROJECT_NOT_FOUND` の主張。**C（範囲外の利用者の振る舞いそのものを主張。改めていない。各業務 spec の適用の前に利用者の判断が要る）**: construction-photo-additional.spec.ts「担当でない一般ユーザーが他の利用者のプロジェクトのアルバムを…」（construction-photo タスク 23.1 の利用者の判断「ロールの権限の表だけで判定」）、site-survey-access-control.spec.ts の site-survey/REQ-38.9（非関係者の画像一覧が 200 で originalUrl が null）、統合 construction-photo-access.api（8 件）・metadata.api・original-image.api・print-image.api・image.api の担当外の利用者の操作。**D**: 判定を `requirePermission` の前に置くと権限なしの 403 を主張する統合テスト約 9 ファイルが 404 で落ちる。design どおり後に置く。
- 52.3: projects.routes.ts の 9 経路のうち、一覧（`GET /`、検索を含む）と `GET /status-counts` は `getSharedProjectScopeService().buildProjectScopeWhere(userId)` を `ProjectService.getProjects`・`getStatusCounts` の第 4／第 1 引数に渡し、サービスは `deletedAt: null` と `AND: [scopeWhere]` で結ぶ（検索の OR とは暗黙の AND）。ID 指定の 6 経路（`GET /:id`・`GET /:id/detail-summary`・`PUT /:id`・`DELETE /:id`・`PATCH /:id/status`・`GET /:id/status-history`）は authenticate → requirePermission → ID の形式の検査の後（本文の検査の前）に `requireProjectScope(projectIdFromParam('id'))` を置き、範囲外と不在を汎用の 404 `NOT_FOUND` にする。`POST /` は対象外。app.ts で `/api/projects/:projectId/...` に載る子の経路は各業務 spec の所管で変えていない。判定の通過後にハンドラーが投げる `ProjectNotFoundError`（削除との競合）は従来の `PROJECT_NOT_FOUND` のまま。frontend の `withProjectNotFoundMessage`（frontend/src/api/projects.ts）が ID 指定の 6 関数の 404 を「プロジェクトが見つかりません」に揃える（状態コードと本文は保つ）。利用者の判断（2026-10-24、A）: 案件の閲覧範囲は要件39 が construction-photo タスク 23.1 の「ロールの権限の表だけで判定」に優先する。これに従い construction-photo-additional.spec.ts の「担当でない一般ユーザーが…」を、担当外は「プロジェクトが見つかりません」でアルバムの行が 0 件、工事担当者に設定すると見える、の主張へ書き直した。52.2 の区分 C の残り（site-survey-access-control.spec.ts の site-survey/REQ-38.9、統合の construction-photo-access.api ほか 4 ファイル）は各業務 spec の適用で同じ方針で改める。申し送り: project-management 要件23.2・23.3 の「DB の全プロジェクト」の件数は一般ユーザーでは範囲内だけになる（文言の整合は利用者の判断待ち）。E2E の project-trading-partner.spec.ts:706 と trading-partner-select-kana.spec.ts:460 の後始末で「Cleanup failed」の警告が出る（テストは緑、本タスクとの関係は未比較）。
- 52.4: `e2e/specs/projects/project-access-scope.spec.ts`（直列 3 件、本番の変更なし）。案件は Prisma で接頭辞 `e2e-project-scope-`、利用者は `createSessionUser`・`createCustomUser`、ロールは接頭辞 `e2e-project-scope-role-` で作り、afterEach は案件 → `deleteSessionUsers` → ロールの順に消す（営業担当者・作成者の参照が Restrict のため。管理者は営業担当者に指定できず 400 なので所有者は一般ユーザー）。詳細の URL を直接開くと detail-summary の 404 で `/404`（見出し「404 - ページが見つかりません」）へ移る。404 の本文は範囲外・存在しない UUID・論理削除の 3 つを `instance` を除いて等値で比べる。監査ログ画面は `PROJECT_SCOPE_DENIED`（表示名「案件範囲外のアクセス」は既存）で絞り込み、行数を DB と一致させる。担当から外す側は工事担当者だけを通す。既知の project-sort-extension.spec.ts:47・project-status-counts-and-defaults.spec.ts:36 の赤は 47.11 に記録済みの既存の順序依存（単独・分割の実行では global setup の後に projects が 0 行）で、52.3 とは無関係（全件の順序で残る案件の作成者は REGULAR_USER）。直すなら自前で seed する形にする（project-management の債務）。検索結果が 0 件のときの空状態の文言は「プロジェクトがありません」になる（既存の挙動、主張していない）。鮮度宣言 t13 を 1998→2002（名前 423→425、新 spec を外すと戻る）へ貼り直した。
- 53.1: 監査は `AuthService.recordAuthAudit` の一本で書く（`prisma.auditLog.create`、失敗は `logger.error` と `captureException` へ送り結果を変えない）。`login(email,password,ctx)`・`completeTwoFactorLogin(token,proof,ctx)`・`logout(userId,rt,ctx)`・`logoutAll(userId,ctx)` に `RequestContext`（ルートの `requestContext(req)` が `getClientIp` と User-Agent を渡す。セッションの端末情報は `ctx.userAgent`）。種別は `LOGIN_SUCCESS`・`LOGIN_FAILED`・`LOGIN_LOCKED`・`TWO_FACTOR_VERIFIED`・`TWO_FACTOR_FAILED`・`LOGOUT`・`LOGOUT_ALL`。metadata は `ipAddress`・`userAgent` と、`result`・`email`・`reason`（ログインは `unknown_email`（targetType `Email`、targetId は入力のメールアドレス）・`invalid_password`・`account_disabled`・`account_locked`、2FA は `invalid_code`・`replay`・`account_locked`・`account_disabled`・`user_not_found`・`challenge_consumed`・`challenge_invalid`（targetType `TwoFactorChallenge`、targetId `unknown`））・`method`（password/totp/backup）・ロックの `trigger`・`lockedUntil`。失敗とロックの実行者は null、成功とログアウトは本人。2FA 登録済みの利用者の `LOGIN_SUCCESS` は 2FA の検証の成功（トークンの発行）の時点で書く。差し戻しの是正: 入力由来の値を `boundAuditText` で切り詰める（targetId と email は 254 字で `emailTruncated`、userAgent は 512 字で `userAgentTruncated`、ipAddress は 64 字。末尾のサロゲートを分けない）。切り詰めないと長いローカル部で `audit_logs_targetId_idx` の行の上限 2704 バイトを超え、記録が残らず 40.1 を回避できた。`loginSchema` で拒否すると 400 で記録が残らないため拒否しない。申し送り: `LOGIN_SUCCESS`・`LOGIN_FAILED`・`LOGOUT` の監査ログ画面の表示名は 53.5、targetType `Email`・`TwoFactorChallenge` の design への追記は 57.2。存在しないメールアドレスの経路はハッシュを照合せずパスワード誤りより速い（既存。26.9 は遅延の挿入だけを求める）。レビューの検証で test DB に監査の行が 2 件残った（不変のトリガーで消せない、接頭辞 `rvw`）。
- 53.2: `UserRoleService.deleteUser(userId, actorId)`（ルートが `req.user.userId` を渡す）は、admin ロールのロック・対象の読み出し・不在と最後の管理者の判定の後、最初の書き込み（`invitation.deleteMany`）の前に `createLog(..., tx)` で `USER_DELETED`（targetType `User`、targetId、`before: {id, email, displayName}`、実行者の写しは 44.3 の仕組み）を同じ取引に書く。`createLog` は例外を投げるため記録の失敗で取引ごと中止され、利用者とロールの割り当てが残る（統合 user-deletion-audit.integration.test.ts。書き込みの前と行を書いた後の失敗の 2 通り）。不在・最後の管理者は Err を返して取引をコミットするため、判定より前に記録すると削除していない `USER_DELETED` が残る。そのため design の「取引の先頭」とは文字どおりには一致しない（57.2 で「削除の最初の書き込みの前」へ改める）。auditLogService を渡さないサービスは記録しない（本番の構築は user-roles.routes.ts の 1 か所で渡す）。`audit_logs.actorId`・`targetId` は外部キーを持たず削除に巻き込まれない。既存の user-role.service.test.ts に `@requirement` を足すと `featureless-headers-resolvable-by-own-feature-after-115308` が 584→585 になるため、印は新設の統合テストだけに置いた。
- 53.3: `backend/src/services/export-audit.service.ts` の `ExportAuditService.record` と `POST /api/v1/audit-logs/exports`（`authenticate` だけ、`backend/src/schemas/export-audit.schema.ts` の strict な zod。種別は design の ExportKind 14 種、`audit_log_json` 以外は案件 ID が必須で `audit_log_json` は null、targetIds は 1〜256 字を最大 10000 件、itemCount は 0 以上。201 `{ recordId }`・400・範囲外と不在と論理削除は汎用の 404・記録の失敗は 500 `EXPORT_RECORD_FAILED`）。行は `DATA_EXPORTED`（案件ありは targetType `Project`、なしは `DataExport` と種別。metadata は kind・projectId・targetIds（1000 件×128 字で切り詰め、`targetIdCount`・`targetIdsTruncated`）・itemCount・ipAddress・userAgent（512 字））。範囲は `evaluateProjectAccess` で判定し、実在して範囲外のときだけ `PROJECT_SCOPE_DENIED` を記録する。`GET /api/v1/audit-logs/export` は `getLogs` → `record(audit_log_json)` → 失敗なら 500 で本文を出さない → `serializeAuditLogExport`（従来と同じ本文）。`boundAuditText` と上限の定数は `backend/src/utils/audit-text.ts` へ移した。53.4 の包みは `ExportRecordInput` を POST し 201 のときだけ生成を始める。申し送り: `SecurityAnomalyMonitor.observe('data_export')` は 55.4。targetType `DataExport`・metadata の形・件数と長さの上限・案件の要否の規則は 57.2 で design へ追記する。POST が `audit_log_json` を受け付けるため利用者は自分の名義で「監査ログを出力した」記録を足せる（他人の名義や削除はできない。拒否するかは 55.4 か 57.2 で判断）。統合テストの後始末は `deleteAuditLogsWithArchivePermission`（許可は取引の内側だけ、範囲は本テストの利用者と案件の行）。
- 53.4: `frontend/src/api/export-audit.ts`（`ExportKind`（backend の 14 種と同じ）・`recordExport`・`runRecordedExport<T>(input, generate)`・`RecordedExportError`。記録が例外（400・404・500・通信の失敗）か `recordId` が無いときは generate を呼ばず `RECORD_FAILED` と「出力を記録できなかったため中止しました」、生成の例外は `GENERATION_FAILED` で記録を再送しない）。画面への結線はまだ無い（site-survey などの適用で結線する。req-coverage の本番の未到達は 41→42）。`e2e/requirement-exclusions.json` に user-authentication/REQ-40.10・40.11 を `pending-implementation` で登録し、e2e/specs/site-surveys/site-survey-report-export-audit.spec.ts に調査報告書の PDF の出力を観測する `test.fail()` のラチェット 2 件を置いた（包みを仮に結線して作り直すと 2 件とも「Expected to fail, but passed」に反転することを確かめた。反転しないときは前提の観測の失敗をまず疑う）。動いた site-survey の鮮度宣言 3 件（除外の総数 129→131、pending-implementation 1→3、t13 2002→2004）は site-survey の 115.347 として起票し（60fd6119）、同じブランチで実行した。申し送り: apiClient は 5xx・時間切れ・通信断で POST を最大 3 回再送するため、コミット後に応答が失われると `DATA_EXPORTED` が重複しうる（55.4 の出力の回数の数え過ぎにつながるので、55.4 か 57.2 で `disableRetry` か冪等キーを判断）。見積依頼の詳細画面の「現場調査報告書出力」も 40.10 の対象になるブラウザ生成の出力で、ラチェットの対象外（後続の業務 spec へ申し送る）。既存の調査報告書の出力のエラー表示は 5 秒で消える。
- 53.5: `e2e/specs/admin/auth-audit-log.spec.ts`（直列 4 件。対象の利用者はすべて `createSessionUser` で作り afterEach の `deleteSessionUsers` で消す。共有の ADMIN_USER は閲覧と実行者の削除の操作者だけ）。補助 `expectAuditRowsOnScreen` が画面を開き直して種別で絞り込み、実行者と対象が一致する行の数・表示名・実行者・対象を照合し、IP・UA・結果・メールアドレスは DB の metadata で見る。利用者の削除の画面は無いため API で削除する。監査ログ画面の表示名で無かったのは `USER_DELETED` だけで、`USER_DELETION_AUDIT_ACTIONS`・「ユーザー削除」を別の定数として足した（`LOGIN_SUCCESS`・`LOGIN_FAILED`・`LOGOUT` は既存、53.1 の申し送りは満たされていた）。鮮度宣言 t13 を 2004→2010（名前 425→426、新 spec を外すと戻る）へ貼り直した。申し送り: 全デバイスのログアウトの後に Sessions.tsx の `handleConfirmLogoutAll` が `logout()` も呼ぶため `LOGOUT` が 2 件記録され、E2E はこれを 2 件と固定している（重複を直すときは直後の件数で区切る形へ緩める。57.2 か Sessions の是正）。監査ログ画面は `log.ipAddress` を読むが AuditLog に IP の列は無く IP は metadata にしかないため、画面の IP 表示は全種別で以前から働いていない（53.1 起因ではない。表示の是正は 57.2 などで判断）。`TWO_FACTOR_BACKUP_CODE_USED` の表示名は未設定。
- 54.1: `AuditLogArchiveService` を作り直した（旧の ARCHIVE_PATH 依存・鍵が無いときの乱数の鍵・ファイルの作成日時による 8 年の判定は撤去）。`StorageProvider` の `audit-archives/YYYY/MM.jsonl.gz.enc`（gzip の後に AES-256-GCM。版 1 バイト・IV 12・タグ 16・暗号文、AAD に月）と `MM.manifest.json`（period は UTC の月初から月末・recordCount・plaintextSha256・hmacSha256・createdAt・keyId）。暗号化と HMAC の鍵と keyId は `ARCHIVE_ENCRYPTION_KEY` から HKDF-SHA256 で別々に導出し、目録は本文の後に書いて有無で済みを判定する。読み戻して HMAC・復号・SHA-256・件数・期間を照合した後、`withAuditArchivePermission`（backend/src/utils/audit-log-archive-permission.ts）の取引で月の行を消し、消した件数が目録と違えば取り消して `INTEGRITY_FAILED`、成功の監査 `AUDIT_ARCHIVE_CREATED` は同じ取引に書く。目録が既にある月は書き直さず、保存済みの本文と今の行が一致するときだけ消す。失敗（`KEY_MISSING`・`STORAGE_FAILED`・`INTEGRITY_FAILED`）は行を残し、`AUDIT_ARCHIVE_FAILED`（実行者なし、targetType `AuditLogArchive`、targetId は月）と `notifyAllAdmins`。`runMonthly` で鍵が無いときは監査（targetId `monthly-run`、`pendingMonths`）と通知を 1 回にまとめる。対象の月の読み出し（DB）の失敗は監査と通知の後に投げ直す（Bull の attempts 4 で最大 4 通）。8 年の消去は目録の HMAC を確かめて `period.to` で判定し、一覧の機能が無いため `ARCHIVE_EARLIEST_MONTH='2025-01'`（audit_logs の作成は移行 20251117102919）から月ごとに目録を探す。ジョブ `audit-log-archive`（cron `0 4 1 * *` Asia/Tokyo）。差し戻しの是正: cron は UTC の前月末日 19:00 に発火するため、境界 `activeRetentionBoundary` は Asia/Tokyo の現在の年月から 13 か月前の UTC の月初で決める（UTC で決めると毎回 1 か月遅れていた）。行の月の区切りは UTC のままで、定時の起動では最後の行が 13 か月に約 5 時間届かずに移る（41.1 は 13 か月以上の行を移す義務で、早く移すことは禁じていない）。結果の型に design の ArchiveError の外の `UNEXPECTED` を足した。ローリング配備で旧版が新しい繰り返しの定義を消しうる点（44.9）は未対応。
- 54.2: `AuditLogArchiveService.restore(from, to)`（期間の両端を含む UTC の月ごとに 54.1 の `readAndVerify` で HMAC・復号・SHA-256・件数・期間を照合し、全ての月を照合してから月ごとに読み直して流す。読み直しで SHA が変われば `ArchiveFailure`。本文も目録も無い月は飛ばし、本文があるのに目録が無い月は `INTEGRITY_FAILED`。行の JSON の破損や月の外の createdAt も `INTEGRITY_FAILED`。行は audit_logs へ戻さない）と `POST /api/v1/audit-logs/archives/restore`（`authenticate`・`requirePermission('audit:read')`・`backend/src/schemas/audit-log-archive-restore.schema.ts`（時差付き ISO、from ≤ to、重なる月は 120 以内、strict）。200 の `application/x-ndjson`。行を返す前に `AUDIT_ARCHIVE_RESTORED`（targetType `AuditLogArchive`、targetId `from/to`、metadata の outcome・months・recordCount または error・ip・UA）を記録し、成否とも記録、記録の失敗は 500 `ARCHIVE_RESTORE_RECORD_FAILED`。`INTEGRITY_FAILED`→500 `ARCHIVE_INTEGRITY_FAILED`（details.month）、`KEY_MISSING`→500、`STORAGE_FAILED`→503）。監査はルートで書く（design の restore に実行者が無いため）。差し戻しの是正: 改ざんの試験が件数だけを書き換えていて HMAC の照合を外しても緑だったため、件数・SHA・期間を保ったまま目録の createdAt・keyId だけを書き換える試験を単体と統合に足した（HMAC の照合を外す変異で赤）。申し送り: 定期処理が本文を書いてから目録を書くまでの間（または目録の書き込みの失敗の後）の復元は `INTEGRITY_FAILED` になる（fail-closed、行はアクティブに残り次の月次で回復）。運用の手順書で触れる。54.1 の `archiveMonth` 側の HMAC の照合にも HMAC だけを書き換える改ざんの試験が無い（後続で足す）。
- 55.1: ログレベルの経路を `/admin/log-level` から `/api/v1/admin/log-level` へ移し（app.ts の `/admin` のマウントは adminRoutes だけで、旧経路は 404。公開の別名は残さない）、GET・POST とも `authenticate` と `requirePermission('ops:manage')`。POST は 6 値（trace/debug/info/warn/error/fatal、文字列のみ）以外を 400 `INVALID_LOG_LEVEL`。変更の前に監査 `OPERATIONAL_SETTING_CHANGED`（targetType `OperationalSetting`、targetId `logLevel`、before/after `{logLevel}`、metadata の setting・ipAddress・userAgent）を書き、記録の失敗は 500 `OPERATIONAL_SETTING_RECORD_FAILED` で変えない（同じ値でも記録する）。`/api` 配下になったため `apiLimiter` が掛かる。CSRF は他の `/api/v1/*` と同じく課さない（Bearer 認証の規約）。steering の structure.md の管理 API の記述を新しい経路へ改めた。本番ファイルの冒頭に `Requirements:` の見出しを書くと `req-coverage-selftest-total-after-115314` の機能名を欠くヘッダーのラチェット（上限 1983）を超えて鮮度が赤になる（普通の注記にした）。申し送り: `requestAuditMetadata` は audit-log.routes.ts と重複（共通化は 57.2 か後続）。`logger.level` はプロセスごとの状態で、複数インスタンスでは受けた 1 台にしか効かない（既存の性質）。
- 55.2: `logger.middleware.ts` の `genReqId` は受信した識別子を使わず常に `randomUUID()` で作り、`res.setHeader('X-Request-Id', id)` で返す（CORS の `exposedHeaders` には元からある。監査の metadata.requestId の `req.id` もこの値になる）。受信した `x-request-id` は `clientRequestId`、`x-railway-request-id` は `edgeRequestId` として 128 字に切り詰めて記録する。`redactUrlQuery` が design の 10 キー（大文字小文字・%エンコード・`key[]`/`key[0]` を正規化）を `[REDACTED]` にし、フラグメントは丸ごと `#[REDACTED]`。req serializer（`req.originalUrl`）と成功のメッセージの両方を通し、`req.log` の子も同じ serializer を通る。利用者 ID は完了時の `customProps` が `req.user.userId` を読む（完了のアクセスログの行だけに付く）。vitest.setup.ts が logger.middleware を差し替えるため、実物の pino-http を通す試験は新設の http-logger.access-log.test.ts（`vi.unmock`）だけ。申し送り: errorHandler.middleware.ts の Sentry の文脈の `url: req.url`・`query: req.query`・`body` は 55.3 で伏せるか除く（design の SentryScrubber）。既存の欠陥: rateLimit.middleware.ts の `AuthenticatedRequest` が `user?.id` を読むが authenticate が設定するのは `userId` のため、回数制限の記録の userId が常に undefined で、招待の回数制限（`@requirement user-authentication/REQ-26.12`「ユーザーIDベース」）のキーが常に IP に落ちている（要件26.12 を満たしていない。利用者の判断（2026-10-25、A）で 55.4 の中で直し、利用者ごとに数えることを試験で確かめる）。
- 55.3: `backend/src/utils/sentry.ts` の `scrubSentryEvent` を `beforeSend`・`beforeSendTransaction` に付け、`request.data`・`request.cookies` を消し、`authorization`・`cookie`・`x-csrf-token` を `[Filtered]`、`request.url` と `query_string` を HttpLogger と同じ規則で伏せる（文字列でない query_string は送らない）。`sendDefaultPii: false`。`beforeBreadcrumb` で HTTP の breadcrumb の url・query・fragment も伏せる（design の `beforeSend` を越えた追加）。伏せ字の規則は `backend/src/utils/url-query-redaction.ts` へ移し、logger.middleware は再輸出する（vitest.setup.ts が logger.middleware を差し替えるため）。errorHandler の 4 か所と認証の DB 障害は `backend/src/utils/sentry-request-context.ts` の `sentryRequestContext`（route は `?`・`#` より前、method、requestId、userId だけ）を使い、本文・query・params・url・ip を付けない（utils/sentry.ts に置かないのは約 16 本の単体が部分的にモックしているため）。認証処理中の DB 障害（ログイン、2FA の TOTP とバックアップコード）は `sendAuthDatabaseError` で 500 `{ error: 'Internal server error', code: 'INTERNAL_ERROR' }` を返し、エラーログと Sentry（`errorType: 'auth_database_error'`）へ一度だけ送る（差し戻しの是正: ログインは Sentry へ送っておらず、2FA は `2FA_ERROR` だった）。接続のタイムアウトの 503 は従来どおり errorHandler の経路。申し送り: frontend の Sentry（除去前の `#token=` を含む URL が tracing・replay・navigation breadcrumb に載りうる。50.3 の申し送り）は design の 42.4 の範囲外で 57.2 の残余。roles.routes.ts（6 か所）と user-roles.routes.ts（3 か所）の 500 の `details: error` は Prisma の文言が出うる既存の欠陥（42.8 の範囲外、57.2 か別タスク）。`beforeSendTransaction` は span の data を伏せない。他の呼び出し元の `extra` は伏せ字の対象外（本文やトークンを渡す箇所は無い）。
- 55.4: `backend/src/services/security-anomaly-monitor.service.ts`（`SecurityAnomalyMonitor.observe/record/flush`、`observeSecurityAnomaly`。Redis の分単位の桶を時間窓で合計し（約 1 分の誤差、桶は時間窓＋60 秒で失効）、閾値の超過で `notifyAllAdmins` の `SECURITY_ANOMALY` を種類・期間・件数・上位 5 件の送信元 IP と利用者 ID とともに送る。抑止は種類ごとの `SET anomaly:notified:<signal> NX EX`。通知の部品は初回に動的 import。Redis が無い・失敗のときは計数を捨て、警告は 1 分に 1 回）と `backend/src/config/security-alert.ts`（`SECURITY_ALERT_*` 15 変数、正の整数以外は起動時に拒否。既定は design の 20/300・30/300・100/300・20/300・50/3600・抑止 1800。403 と範囲外の合算は `SECURITY_ALERT_PERMISSION_DENIED_*`（design に未記載、57.2 で追記））。観測の送出元は `AuthService.recordAuthAudit`（LOGIN_FAILED と TWO_FACTOR_FAILED）・`requirePermission` の 403・`recordScopeDenied`・`ExportAuditService.record`（成功と範囲外）・rateLimit の `build()` の 429・`observeServerErrorResponses`（`res.on('finish')`、app.ts の httpLogger の直後）。試験と CI（docker-compose.test.yml・docker-compose.ci.yml・ci.yml）は閾値 1000000（E2E 中の通知は 0 件を確認）。利用者の判断（A）による既存の欠陥の是正: rateLimit は `req.user?.userId` を読む（旧 `AuthenticatedRequest` を撤去）。招待の経路は `authenticate → invitationLimiter → requirePermission` の順で、同じ IP の別の利用者が巻き込まれないことを統合で確かめた（要件26.12）。apiLimiter は authenticate より前なので 429 の観測の userId は null。既存の rateLimit.test.ts は `id` と `userId` を両方設定して欠陥を隠していた。申し送り: data_export の抑止は種類ごとのため、利用者 A の通知の後 1800 秒は利用者 B の急増が通知されない（利用者ごとにするかは利用者の判断待ち、57.2 で design を確定）。POST の `audit_log_json` の拒否、apiClient の再送による重複の計数（最大 3 倍、誤検知の向き）、範囲外のときだけ監査を await する時間差（52.1）は 57.2 へ。推奨（任意）: 観測ごとの約 9 往復の pipeline 化、送信元 IP の IPv6 の正規化（`ipKeyGenerator`）、環境変数の上限（大きな COOLDOWN で EX がエラーになる）、抑止の鍵を通知の前に取る順序。ストリームの途中の失敗（54.2 の ndjson）は 5xx として数えない。
- 55.5: `e2e/specs/admin/operational-settings.spec.ts`（直列 3 件、本番の変更なし。表示名「運用設定変更」は 44.3 で既存）。beforeEach でテスト専用の管理者（`createSessionUser('ADMIN_USER')`）を作り、元のログレベルを GET で読み、開始の時刻を DB の `SELECT now()` で取る。afterEach は try/finally で元の値を無条件に POST して GET で確かめる（復元のたびに同じ値への変更の行が 1 件増えるが、主張は開始の時刻と実行者で絞る）。未認証（偽のトークンを含む）は GET・POST とも 401、旧経路は 404、一般ユーザーは 403（対照に管理者の GET は 200）で、いずれもレベルが変わらず開始以降の `OPERATIONAL_SETTING_CHANGED` は 0 件。管理者の変更は DB の行（実行者・targetType・targetId・before/after）と監査ログ画面の行（種別・実行者・対象・詳細の列の変更前と変更後）で主張する。E2E の backend の tsx watch は `sed -i` による置き換えを取りこぼすため、変異は内容を書き戻して再起動のログを確かめてから流す。鮮度宣言 t13 を 2010→2012（名前 426 のまま、新 spec を外すと戻る）へ貼り直した。
- 56.1: `frontend/nginx-security-headers.conf` を公式イメージの envsubst のテンプレートとして置き、サーバーの階層・`\.mjs$`・静的ファイルの location で取り込む（location が自前の add_header を持つと継承が切れるため 3 か所）。Dockerfile で `CSP_IMG_SRC_EXTRA`・`CSP_CONNECT_SRC_EXTRA`・`NGINX_HSTS_VALUE` を空で定義する（envsubst は未定義の変数を置き換えず、空の add_header は送られないので HSTS は値があるときだけ付く）。`server_tokens off`、`log_format architrack` は `$uri` でクエリと Referer を記録しない。中継の応答は helmet の CSP・HSTS・XFO・XCTO・Referrer-Policy を `proxy_hide_header` で外し nginx の値に一本化。stats.html は `bundle-stats/` へ出して配信物から外した。design の CSP では react-pdf の blob の URL と bulkExportService の data の URL の fetch が connect-src で拒否され E2E 7 件が赤になったため、2026-10-25 の利用者の判断で connect-src に `blob: data:` を加えた（design.md に記載）。E2E は保存先のオリジンを `API_BASE_URL` のポートから組み立てる（CI は 127.0.0.1:3000・画像の URL は localhost のため、ホスト名は取らない。レビュー 1 回目の差し戻し）。全件の E2E は CSP を緩める前に通しで回し 7 件以外が緑、緩めた後はその 7 ファイルを回し直して緑。残る懸念：SPA の経路は `/index.html` と記録される、静的ファイルの 404 や上流の失敗で error_log が要求の行をクエリごと書く、`CSP_*_EXTRA` の値の形を起動前に検査しない（いずれも 57.2 以降で判断）
- 56.2: `e2e/specs/integration/frontend-csp-screens.spec.ts`（主要画面を操作し、配信元の全応答のヘッダーと CSP の違反なしを主張。10 件）と `e2e/helpers/frontend-security-headers.ts`（56.1 の spec と期待値を共有）。違反の観測は 4 経路（文書の `securitypolicyviolation`、ページのコンソール、CDP の `Log.entryAdded`、`page.on('worker')` 直後に `worker.evaluate` で登録した worker の中の `securitypolicyviolation`）。Playwright の worker のコンソールには worker の中の CSP の表示が来ず、CDP の Log には worker の中の eval が出ないため（レビュー 1 回目の差し戻しで実測）、worker の中は専用の受け手で拾い、登録できない・読めない worker は観測できなかったとして赤にする。受け手の登録の前に worker の最上位で起きる eval の違反は取りこぼしうる（ヘッダーに限界として記載）。HSTS の観測のため CDP で HTTP キャッシュを止める（Chromium はキャッシュへ HSTS を保存しない）。初回の実行で Zod v4 の `new Function` の試行による script-src の違反が全画面で出たため、CSP に `'unsafe-eval'` を足さず `frontend/src/utils/zod-csp-config.ts`（`z.config({ jitless: true })`、`main.tsx` の最初の import）で試行を止めた（CSP の下では従来も試行が投げて通常の検証へ落ちていたので結果は変わらない。frontend で zod を使う本番のコードは company-info.validation.ts だけ）。frontend は `zod` を dependencies に持たず eslint-plugin-react-hooks の推移的な開発依存で解決している（既存。57.2 以降で明示を判断）。t13 の宣言を 2021 / 426 へ貼り直した（増分 9 件は同 spec。外すと 2012 / 426）
- 57.1: 2026-10-25 に HEAD b3bb38ea で全件を回した。backend 単体 6867（252 ファイル）・frontend 単体 12492（560 ファイル、5 分割で被覆を合算）・統合 1320（103 ファイル、3 分割）・E2E 2848（237 spec、全件前景で分割。2 群は遅さによる時間切れで、残りは単独の実行と次の群で通過）、失敗 0・skip 0・flaky 0。user-authentication の受入基準の被覆は 484/495 で、32〜45 の未被覆は 0（40.10・40.11 は除外の登録）。backend の `coverage:check` は本ブランチで作った・変えた 8 ファイル（audit-log-archive の job と許可、audit-text、invitation-token、project-scope、url-query-redaction、validate.middleware、sentry）が 80% 未満で赤だったため、振る舞いを主張する単体テストだけを足して 163/163 にした（製品コードと被覆の印は不変）。steering 系の自己検査 3 本（steering-refs・steering-idents・steering-test-tree の selftest）が roadmap.md の追加（aea2550c）で赤だったため、2026-10-25 の利用者の判断 A で steering の文書の下限を 4 から 5 にし、roadmap.md の行全体の斜体の作成日の行を普通の文にした。ci.yml と pre-push が回す check:* は全て緑（`check:req-coverage:strict` は 68 件で赤だが pre-push・CI の対象外で 32〜45 を含まない）。開発環境の確認（2026-10-25 21:14 JST、45.4 と同じ手順。frontend の entrypoint の rollup 検査を避ける override で起動、画面 5173・backend 3000 の別オリジン、admin@example.com、headless chromium）: ログインで `GET /csrf-token` 200（csrf-token は SameSite=Strict・HttpOnly なし）、`POST /api/v1/auth/login` 200 で refreshToken を Path=/api/v1/auth・HttpOnly・SameSite=Strict で発行し Path=/ の旧 Cookie を消す、storage のキー 0・`document.cookie` は csrf-token だけ。再読み込みで refresh 200（Cookie を送信・X-CSRF-Token と Origin が一致・ローテーション）、二つのタブの同時の再読み込みで refresh 200 が 2 回でともに認証を保つ。X-CSRF-Token なしの refresh は 403 CSRF_TOKEN_MISSING、Origin が別のサイトの refresh は 403 CSRF_ORIGIN_MISMATCH、別のサイトの preflight には ACAO を返さない。ログアウトで logout 200・両方の Path の refreshToken を消し系列を失効（監査は LOGOUT）、その後の再読み込みは refresh 400 で /login に留まる。開発の DB には起動時に未適用の移行 4 件（招待とパスワード再設定のトークンのハッシュ化を含む）が自動で適用された。pre-push の `security-audit --mode=strict` は新しく公開された advisory（backend の body-parser・dompurify・multer・zod、frontend の dompurify）で赤で、push の前に対応が要る
- 57.2: design.md の要件32〜45 の章の新設ファイルを実在のパスの表へ、移行を実在の 9 本へ改め、前半の招待・リセットの GET と `?token=` の記述、リセットの期限（1 時間）、2FA の無効化（403）、各サービスの契約、503 の節の計数（23）を実装へ合わせた。hashchange（useUrlToken）、evaluateProjectAccess、監査の targetType（DataExport・Email・TwoFactorChallenge）、ExportAuditService の規則と上限、SECURITY_ALERT の群ごとの環境変数、Sentry の beforeBreadcrumb、nginx の `$uri` と Zod の jitless を追記した（POST の audit_log_json の受け付けは事実と判断待ちとして書いた）。是正計画 §5.1 の 29 行に、tasks.md の _Requirements_ に当該の要件を持つタスクの番号で完了の印を付け、RBAC の行には要件38 の外の残件 4 件を判断待ちとして事実だけ書いた（レビューで番号の誤りを 2 回差し戻し）。docs/api の認証の文書を Cookie・CSRF・Origin の照合とトークンの本文からの除外へ改めた。steering の tech.md に認証・Redis・ジョブキューの節を、structure.md に新設のディレクトリを加えた。dead-script-env の注釈の DISABLE_RATE_LIMIT の読み手を runtime-mode.ts へ改めた。spec.json の tasks_summary を 57 / 191 で測り直した。tech.md の依存の版の表記は依存の更新のコミットで揃える
- 各業務 spec への要件39・40 の適用の起票（2026-10-25、機能検証の指摘、利用者の判断 A。design.md の Out of Boundary が各 spec の所管とする適用に、どの spec にもタスクが無かった）: site-survey タスク119（119.1 範囲・`GET /api/projects/:projectId/survey-images` の 403 と 404 の出し分け・`SignedUrlService` のロール名の直書き・サムネイルの署名、119.2 出力）、construction-photo タスク30（30.1 Task 23.1 の判断を要件39 へ置き換え区分 C の統合テストを改める、30.2 範囲、30.3 出力）、quantity-table-generation タスク104（104.1・104.2）、itemized-statement-generation タスク27（27.1・27.2）、estimate-request タスク103（103.1・103.2）、estimate-creation タスク62（62.1・62.2）、contract-management タスク19（19.1。出力なし）、construction-schedule タスク22（22.1・22.2）、execution-budget-management タスク17（17.1・17.2）。除外 40.10・40.11 の理由へ記録を経ない出力と起票先を列挙した
- 最終検証（/kiro-validate-impl、2026-10-26）の是正の第1巡: 判定の欠陥 4 件を直した。I-1（30.9）セッション切れモーダルの 2FA 再認証がアクセストークンを置かずセッションを立て直さなかったのを、パスワードと共通の `completeReauth` → `handleReauthSuccess(session)`（`startTokenSession`）へ揃え、実 TOTP の E2E を足した。I-2（27A.6・27A.7）バックアップコードの消費を取引内の `updateMany where usedAt null`・`count===1` だけ成功に、2FA の失敗回数を `{ increment: 1 }` に（同時 3 回の使用が 3 回とも通るのを統合テストで再現）。I-3（43.2）権限の上限の 403（割り当て・権限の追加・システムロールの改名）で `permission_denied` を観測へ送る。I-8（42.4、利用者の判断 A）画面側の Sentry の breadcrumb・事象・トレース・リプレイの URL のトークンを伏せる（`frontend/src/utils/url-query-redaction.ts` は backend の規則の写しで揃えて変える）。design.md の再認証の手順・2FA の図・Sentry の節を追随し、t13-anchor-references-after-115303 を 2021→2025 へ貼り直した（増分 4 は session-expired-modal.spec.ts の新しい検証）。レビューは設計書の追随で 1 回差し戻し、第2巡で承認
- 最終検証の是正の第2巡（2026-10-26）: 再検証で見つかった I-8 の残り（N-1）を直した。@sentry/browser v10 の browserTracingIntegration が pageload の span に `url.full`（フラグメント込み）を付け、招待・リセットの `#token=` がトランザクションの `contexts.trace.data` へ載っていたため、`scrubSentryEvent` で事象名・トレースの文脈・子 span の URL の属性と description も伏せる。test 環境の画面は VITE_SENTRY_DSN なしでビルドされ Sentry が除去されるので、検証は実際の init の設定のフックを呼ぶ単体テストに限る。design.md へ権限の上限の 403 の観測（43.2）とバックアップコードの条件付きの消費・失敗回数の原子的な加算（27A.4・27A.6・27A.7）を追記した。operational-settings.spec.ts の不安定は WSL の壁時計の巻き戻り（約 1.7 秒）で前のテストの復元の行が時刻の範囲へ入ったもので、範囲を開始時の行 ID の集合で決める形に替えた
- 2026-10-26 の利用者の判断（いずれも推奨どおり）: (1) 未ログインの状態の `POST /api/v1/auth/refresh` の 400 と、それによるブラウザのコンソールの `Failed to load resource` は設計どおりの応答であり、起動時のアプリケーションのエラーに数えない（design.md の「起動時の確認の判定」）。(2) 要件43.2 の権限チェックの失敗（403）は、RBAC の権限の不足と権限付与の上限（要件38）による拒否を指し、業務上の保護（`SYSTEM_ROLE_PROTECTED`・`LAST_ADMIN_PROTECTED`・`SELF_RESET_FORBIDDEN`・`TWO_FACTOR_DISABLE_NOT_ALLOWED`・状態による制限）による拒否は数えない（design.md の SecurityAnomalyMonitor の節）。(3) project-management の要件23.2・23.3 の件数の対象を、閲覧範囲（要件39）内の論理削除されていない全プロジェクトへ改めた（52.3 の実装に条文を揃える）。(4) 51.1 の残件を要件38.6〜38.10 として加え、上限より上のロールの優先度を下げてから割り当てる抜け道を塞ぐ 38.11（上限より上のロールの変更・削除の拒否。38.6 と併存）と、38.12（システムロールの優先度の変更の拒否。38.10 の基準の 100 を固定する）を加えた（タスク58）。(5) 監査ログ画面の招待の対象の表示を要件40.12 として加えた（タスク59）。(6) 要件43.6 の抑止の単位を改め、43.8・43.9 を加えた（タスク60）
- 58.1: `PrivilegeCeilingPolicy` に `assertCanSetRolePriority`・`assertCanModifyRole`・`assertCanChangeRolePriority`・`assertCanRevokeRole` と `permissionCovers`（要件21 と同じワイルドカードの照合）を足し、拒否の種別 `PERMISSION_NOT_HELD_BY_ACTOR`・`SYSTEM_ROLE_PRIORITY_CHANGE_FORBIDDEN` と定数 `SYSTEM_ADMIN_ROLE_PRIORITY`（seed も参照）を置いた。上限は保有ロールの優先度の最大値で等値は可、ロールの無い実行者は -Infinity。判定は書き込みと同じ取引で、ロールの削除は `FOR UPDATE`、権限の追加・削除は `FOR SHARE` でロックしてから判定する（レビューの指摘で判定と書き込みの間の割り込みを塞いだ）。拒否は取引の外で `PERMISSION_CHECK_FAILED` を記録し、ルートの `rejectByCeiling` と user-roles の DELETE で 403 と `permission_denied` を送る。38.10 は `rolePrioritySchema`（zod の max(100)）の 400 で記録も観測もしない。新しい規則で禁じた操作をしていた試験データを 2 か所直した（account-status の統合テストの実行者の優先度を 100、privilege-ceiling.spec.ts の 38.2 の実行者に adr:read）。作成の拒否の監査の targetId は要求された名前。印は 51.2 の記録に従い 3 ファイルだけに置いた
- 58.2: `e2e/specs/admin/privilege-ceiling.spec.ts` へ 38.6〜38.12 の 7 件（API で、各拒否の status・code・DB の不変・actor で絞った `PERMISSION_CHECK_FAILED` の件数と metadata、上限ちょうどの対照、38.10 は 101 で 400 かつ記録 0 件）。afterEach でシステムロールの優先度を admin 100・user 0 へ戻す。冒頭の印の一覧は既存の REQ-38.1〜38.4 の箇条へ続けて書く（空行の後に別段落で置くと req-coverage の selftest の規則4の母集団が増え、freshness の req-coverage-selftest-total-after-115314 が赤になる）。複数の記録の metadata は並び順に依らず照合する（WSL の壁時計の巻き戻りで createdAt の順が入れ替わりうる）
- 59.1: `frontend/src/utils/audit-log-actions.ts` の `getAuditLogTargetLabel`（targetType が Invitation で metadata.email が空でない文字列ならそれ、他は `targetName || targetId || '-'`）を、対象の欄を描く 2 箇所（AuditLogs.tsx・AuditLogViewer.tsx）で使う。記録・API の応答・JSON の出力は変えない。登録時の INVITATION_ACCEPTED も targetType が Invitation で metadata.email を持つため同じ表示になる（design のとおり 40.12 の対象外だが表示を揃える）
- 59.2: 招待の監査を画面で主張する E2E は `e2e/specs/auth/invitation-reset-token-protection.spec.ts` だけで、50.4 の「対象の欄が招待の ID」の主張が 59.1（cc3fede8）で古くなっていた（59.1 の検証で招待の spec を流さず、cc3fede8 の版ではこの E2E が赤）。同 spec の `expectAuditRecordOnScreen` を、種別で絞り API の応答で招待の ID と結んだうえで一意のメールアドレスのセルで行を決め、対象の欄がメールアドレス・行に ID が無いことを主張する形へ改めた（作成と登録、取り消しと再送信）。表示を変えるタスクは、その表示を主張する既存の E2E を grep で洗ってから流す
- 60.1: `SecurityAnomalyMonitor` の抑止の鍵を data_export だけ `anomaly:notified:data_export:user:<id>` にし、抑止の判定の後に固定の時間窓の上限（`anomaly:notify-budget:<窓>`、MULTI の INCR と EXPIRE）を取る。上限を超えた通知は `'capped'` で溢れ分（count・群ごとの内訳・since・last）を 1 つの MULTI で数え、次に送る通知が 1 つの MULTI で取り出して末尾に添える（重なっても二重に送らない。要約の排他の鍵は補助）。新設の `backend/src/jobs/security-anomaly-overflow-summary.job.ts`（`*/10 * * * *`、NODE_ENV=test では登録しない）が時間窓の明けた溢れ分を要約 1 通で送り、上限に数えない。上限は `SECURITY_ALERT_NOTIFICATION_LIMIT`（10）と `SECURITY_ALERT_NOTIFICATION_WINDOW_SECONDS`（3600）で、試験・CI は 1000000。レビューの任意の提案（61.2 で扱う）: 排他の鍵の照合つきの消去、送信失敗時の since・last の戻しの min/max、`notifyAllAdmins` は失敗を握りつぶすため「送信が失敗したら戻す」は notifier が投げたときだけ働く——design の書き方を現況へ揃える
- 61.1: 2026-10-26 に HEAD cd3a9e73 で全件を回した。backend 単体 6936（253 ファイル）・frontend 単体 12533（562 ファイル）・統合 1332（105 ファイル）・E2E 2856/2856（237 ファイル、flaky 0）、カバレッジの関門・/health 200・strict の監査（ブロック 0）。統合の expired-token-cleanup の「定期処理の登録」が 60.1 の 5 本目の定期処理（溢れ分の要約）を数えておらず 4 本のまま赤だったため、5 本と要約の次の実行（10 分の境界）を主張する形へ直した（60.1 の検証で同ファイルを流していなかった）。`check:*` は `:update`・`:verbose`・`:json` を除き名指しで全て緑。`check:req-coverage:strict` だけが赤だが、pre-push と CI では回しておらず、既存の除外 68 件（本番の経路へ到達する代替検証が無いもの）による
- 61.2: design.md（上限の拒否の監査の形・ロックの順・43.8 の利用者ごとの抑止・溢れ分と要約・送信失敗時に戻す範囲と既知の制約・新設のジョブのファイル）、計画書の RBAC の行を完了（要件38.1〜38.12、タスク51・58。残件 4 件は 38.6〜38.10 として取り込み 38.11・38.12 を加えた）、tech.md の `SECURITY_ALERT_NOTIFICATION_*` と定期処理 5 本、docs/deployment/environment-variables.md へ通知の上限の 2 変数と nginx の 4 変数（validate-impl の S-5）。project-management 要件23.2・23.3 の改訂に合わせ `project.service.ts` の `getStatusCounts` の JSDoc を閲覧範囲内の件数へ改めた（project-management の design.md のコードの抜粋は起票時の形のまま残す注記どおり）。レビューは計画書 §5.1 の取り込み先の誤り（38.6〜38.12 → 38.6〜38.10 と 38.11・38.12 の追加）で 1 回差し戻し、2 巡目で承認
- 利用者単位のリフレッシュトークンの取引ロック（`lockUserRefreshTokens`）と users の行のロックは「取引ロック → users の行」の順で取る。38.13 の判定（`assertCanManageUser`）がこの順で取るため、自動無効化（`deactivateInactiveUser`）も users を書き換える前に取引ロックを取るよう揃えた。利用者を書き換える新しい経路も同じ順に従う（62.1）
- 40.10・40.11 の除外は 2026-10-27 に site-survey のタスク 119.2（`1b857057`）で外した。調査報告書のラチェット 2 件が反転し、被覆の印が同じ基準を名乗って check:req-exclusions が求めたため。以後の被覆は site-survey の E2E が担い、ほかの業務 spec の出力への適用は各 spec のタスクと受入基準で追う（design.md の ExportAuditClient の節の反転の記録）
- export-record retry remediation（2026-10-29、利用者の判断「推奨案で直す」）: 記録の要求（`recordExport`）とサーバーで記録してから生成する出力の要求（`exportOrder`・`exportMonthlyProgress`・`exportSchedule`・監査ログの JSON 出力の画面の取得）を `disableRetry: true` にし、`EXPORT_RECORD_FAILED` を API クライアントの再試行しない識別子に加えた。冪等でない要求の自動再試行で出力 1 回に記録が最大 4 件重なり得たため（RFC 9110 9.2.2、40.10 の 1 回を保つ）。401 のトークン更新の後の送り直しは残した。各 spec の出力の記録の E2E の失敗側は、記録の要求（サーバー生成は出力の要求）の回数を 1 以上からちょうど 1 回へ強め、実行予算の E2E に記録の後の生成の失敗（500）でも出力の要求が 1 回の検証を足した（design.md の ExportAuditClient の節の 2026-10-29 の改訂）
- clipboard-write real-browser check（2026-10-29、タスク 64.1）: `runRecordedClipboardWrite` を実ブラウザで確かめた。手順: リポジトリの外（スクラッチパッド）に、`frontend/src/api/export-audit.ts` を esbuild で束ね、`apiClient` だけを fetch で記録の API を呼ぶ代わりに差し替えた最小のページ（ボタン「コピー」のクリックで包みを呼ぶ）を作り、リポジトリの `@playwright/test`（1.62.0）で `http://localhost:4799` に `page.route` で配った。記録の API は `page.route` で 800ms 遅らせて 201 `{ recordId }` か 500 を返した。事前にキーボードのコピーでクリップボードへ `OLD` を入れ、クリックの後に貼り付け（`ControlOrMeta+V`）で中身を読んだ。Chromium は `context.grantPermissions(['clipboard-read','clipboard-write'])` を与えた。結果（Chromium 151.0.7922.34、headless）: 記録が 201 のとき、呼ばれた順は click → 記録の要求の開始 → `navigator.clipboard.write` の開始 → 記録の応答 → 中身の作成で、貼り付けた中身は記録の後に作った `NEW\tCONTENT`、結果は `{ ok: true }`。記録が 500 のとき、順は click → 記録の要求 → 書き込みの開始 → 記録の応答（500）で中身は作られず、貼り付けは `OLD` のまま（何も書かれない）、結果は `RECORD_FAILED`、記録の要求は 1 回。WebKit は確かめられなかった: `npx playwright install webkit` でブラウザは入ったが、起動に要るホストのライブラリ（libgtk-4・libgraphene・libxslt・libevent など）が無く、sudo が使えないため入れられない。依存を含む公式の Playwright の Docker イメージ（`mcr.microsoft.com/playwright:v1.62.0-noble`）の取得も 10 分の前景の実行の中で終わらなかった。Safari の利用者の操作の制約の確認は、画面へ適用する itemized-statement-generation の E2E（WebKit の環境があるところ）か、WebKit を動かせる環境で同じ手順を流して補う必要がある。追記（2026-10-29、親が補った WebKit の確認）: 上の Docker イメージを裏の処理で取得し終え、同じスクリプトを`docker run --rm --ipc=host`（リポジトリの `@playwright/test` 1.62.0 を読み取り専用で渡す）で Chromium と WebKit の両方に流した。WebKit 26.5（headless）: 記録が 201 のとき、順は click → 記録の要求の開始 → `navigator.clipboard.write` の開始 → 記録の応答 → 中身の作成で、貼り付けた中身は `NEW\tCONTENT`、結果は `{ ok: true }`。記録が 500 のとき、中身は作られず貼り付けは `OLD` のまま、結果は `RECORD_FAILED`、記録の要求は 1 回。同じ実行で Chromium 151.0.7922.34 も前と同じ結果になった。留意: 対照の「記録を待ってから writeText する」素朴な書き方も Playwright の WebKit では成功したため、Playwright の WebKit は Safari の利用者の操作の制約（操作の猶予）を再現していない。包みが同期の部分で書き込みを始める形であることは単体テスト（呼び出しの順の主張）が担保し、実機の Safari での確認は本環境では行えない
- 70.1 の検証（2026-11-22。設計の修正 3 点は利用者の承認を得て design.md とタスク73.2・73.3・79.1 へ反映済み）: リポジトリの外の検証用の構成（oidc-provider 9.15.1・Express 5.3.0・Node 22、インメモリの保存、固定の検証用利用者）で 66 項目と https の構成の 4 項目が通った。確かめた前提: 同意の URL を backend に置くと手続きの Cookie が API へ届く、再開で認可コードが返る、`offline_access` なしでリフレッシュトークンが出る、`read` だけの同意で再び同意へ戻らない、想定利用者が設定したリソースになる、毎回の同意の強制、使用済みの認可コードとリフレッシュトークンの検知（期限切れ後・PKCE の誤り・`find` の後の真の同時要求）。各対策を外す対照はいずれも該当の項目で失敗した。レビューで見つかった設計の不足は 3 点: (1) 同時要求の勝者のトークンが失効の後に保存されて残る（Grant が存在するときだけ保存すると防げた）、(2) 同じブラウザで別の利用者が同意すると認可サーバーのセッションのためコードが返らない（認可と再開の要求から認可サーバーのセッションの Cookie を外すと防げた）、(3) `provider.proxy = true` が無いと https の構成で Cookie の Secure が欠け、エンドポイントが http になる。(1) の保存の条件は PostgreSQL の行ロックでの動作を未確認で、タスク73.3 の統合テストで確かめる。独立レビューは APPROVED。本番のテストへの申し送り: セッションの Cookie を外すと毎回の同意の方針だけを外しても検査が通るため両者を分けて確かめる。進行中の手続きを別のブラウザから読めないことと、`handleReuse` の重複防止は本番のテストで直接確かめる
- 70.2 の観測（2026-11-22。利用者の判断で 30 秒の猶予（要件48.11）を加え、要件・設計・タスクへ反映した。猶予はローカルの検証 24 項目で確かめ、Grant ごとの直列化の必要性は PostgreSQL の統合テストで確かめる）: 利用者の了承のもと、本番と別の一時的な Railway プロジェクト（メモリ保存、実データなし、IP 制限とワンタイムのパスコードつき）で Claude を接続した。観測: client secret は `client_secret_post`。認可・トークン・更新の全要求に正しい `resource` が付く。Claude は `offline_access read write` を要求する。同意が `offline_access` を付与しないと同意画面へ戻り続けた（修正前の実機のログで確認し、保存した観測の記録は修正後の起動から始まる。ローカルでは `prompt=consent` との組み合わせで再現。Claude が `prompt=consent` を送るかはログに残しておらず未確認）。読み取りだけの同意で `ping` が動く。更新 4 回で同時更新は無し（回数が少なく、起きないとは断定しない）。更新の応答を 1 回切断すると、Claude は 12 秒後に同じリフレッシュトークンで再試行し、猶予なしの回転では接続が失効して再度の同意が要った。再接続で復旧した。完了済みの再開 URL の再読み込みは 400（無害）。検証用プロジェクトは 2026-11-22 に削除の操作を行い公開の窓口は 404、Railway 上の完全な削除は 2026-11-24 の予定。検証用の client は、Claude 側のコネクタを利用者が削除し（2026-11-22 に利用者が確認）、手元の client secret とパスコードのファイルを消した。独立レビューは 3 回目で APPROVED

---

## タスク81: 本番で R2 の公開 URL の設定を拒む（要件42.11、2026-11-30 の利用者の判断）

- [x] 81.1 本番の前提の検査で `R2_PUBLIC_URL` を拒む
  - `backend/src/config/runtime-mode.ts` の `assertProductionPrerequisites` が、本番で `R2_PUBLIC_URL` に空でない値があると例外を投げる（値は例外の文に含めない）
  - 単体試験で、本番の拒否・空の指定・本番以外を確かめる。E2E は起動を止める挙動を扱えないため、除外に登録する
  - _Requirements: 42.11_


## タスク82: アプリケーションログとエラー監視の伏せ字（要件52、2026-12-25 の利用者の指示）

- [x] 82.1 文の伏せ処理に規則を足す
  - `backend/src/utils/url-query-redaction.ts` の `redactSensitiveText` が、design「Requirements 52」の 5 つの規則（文の中のクエリ、接続先のパスワード、JWT、アップロード先、認証情報のキーと値）の値だけを伏せる。`redactUrlQuery` はアップロード先の識別子も伏せる
  - 単体試験で、実測で素通りした値が伏せられること、ホスト名・経路・機密でないクエリ・UUID・エラーコード・スタックの位置が残ること、`code`・`state` の扱いが変わらないこと、上限の長さの敵対的な入力が時間内に終わることを確かめる
  - _Requirements: 52.1, 52.2, 52.3, 52.4, 52.5, 52.7, 52.8_
- [x] 82.2 ログの素通りの経路を塞ぐ
  - `loggerHooks` が、`err`・`error`・`req`・`res` 以外の付帯する項目の文字列も伏せる（`code`・`state` は伏せない）
  - `backend/src/routes/jwks.routes.ts`・`backend/src/middleware/RedisRateLimitStore.ts`・`backend/src/app.ts` の `console` の出力を共通の logger に置き換える
  - logger の実際の出力を読む単体試験で確かめる
  - _Requirements: 52.6, 52.7_
  - _Depends: 82.1_
- [x] 82.3 エラー監視の素通りの項目を塞ぐ
  - `scrubSentryEvent` と `scrubSentryBreadcrumb` が、`extra`・`contexts`・breadcrumb の `data` の文字列も伏せる
  - 単体試験で、付帯の情報に入れた値が送る事象に残らないことを確かめる
  - _Requirements: 52.6_
  - _Depends: 82.1_
- [x] 82.4 総合の確認
  - アクセスログの結合の確認で、アップロードの受け口の URL の識別子が伏せられることを確かめる
  - 要件52 の受入基準を `e2e/requirement-exclusions.json` に、代わりの確かめ方とともに登録する
  - 全体の単体・結合の試験、要件カバレッジ、設計の検査が通る。connector の伏せ方の既存の試験が変わらず通る
  - _Requirements: 52.1, 52.2, 52.3, 52.4, 52.5, 52.6, 52.7, 52.8_
  - _Depends: 82.2, 82.3_

**タスク82の記録（2026-12-25）**:
- 単体は 342 ファイル・9,491 件が成功した。結合は 180 ファイル・2,753 件を流し、1 件だけが失敗した。`connector-upload-routes.integration.test.ts` が経路の記録の確認にアップロード先の識別子を含む URL を使っていたためで、要件52.4 に合わせて伏せた経路の確認へ改めた（当該ファイル 27 件は成功）。
- 付帯する項目の伏せ処理は、`toJSON` を持つ値（Decimal・URL など）を JSON の出力の形にしてから伏せる。
- `app.ts`・`jwks.routes.ts`・`RedisRateLimitStore.ts` の `console` を logger に置き換え、対応する単体試験の監視の対象を改めた。

## タスク83: 監査ログの種別の表示名（要件53、2026-12-27 の利用者の指示）

- [x] 83.1 全種別の定義と表示名を一つにまとめる
  - `frontend/src/types/audit-log.types.ts` の型に無い 48 個を足し、`frontend/src/utils/audit-log-actions.ts` に分類ごとの並びと全種別の表示名（design「Requirements 53」の表）を置く。`AuditLogViewer.tsx` は共通の定義を読み、今の表示名は変えない
  - 単体試験で、backend の型の定義と種別の集合が同じこと、表示名が日本語で重ならないことを確かめる
  - _Requirements: 53.1, 53.3_
- [x] 83.2 監査ログ画面の表示と絞り込みを共通の定義から作る
  - `frontend/src/pages/AuditLogs.tsx` が全種別を表示名で出し、絞り込みは分類ごとの見出しで全種別を 1 回ずつ選べる。定義の無い種別は符号を出す
  - 単体試験で確かめ、Storybook とアクセシビリティの既存の確認が通る
  - _Requirements: 53.1, 53.2, 53.4_
  - _Depends: 83.1_
- [x] 83.3 総合の確認
  - E2E で、案件を作った記録が「プロジェクト作成」と表示され、その種別で絞り込めることを確かめる
  - 53.3・53.4 を `e2e/requirement-exclusions.json` に代わりの確かめ方とともに登録する
  - frontend の単体試験、型・lint、要件カバレッジ、設計の検査が通る
  - _Requirements: 53.1, 53.2, 53.3, 53.4_
  - _Depends: 83.2_
