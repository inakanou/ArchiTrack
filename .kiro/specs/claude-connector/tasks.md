# Implementation Plan

本書は claude-connector 第 1 段の実装の計画である。前提は次のとおり。

- **前提（他の spec）**：estimate-request タスク127.1（確定しなかった登録でファイルを残さない。Requirement 14.8）を先に終えて develop に入れる。1.5 と 6 はこれに依存する（同じ受領見積書のサービスのファイルを触るため、127.1 の後に始める）
- **共通の手順**：各タスクは、試験を先に書いて赤を確かめてから実装する。試験を前提の不足で黙って飛ばす形にしない（AI運用7原則 第3原則）
- **操作のタスク（4〜6）の確かめ方**：操作の実行（`execute`）を、呼び出しの文脈と実 DB で直に確かめる。操作を /mcp の操作の表へ登録し、/mcp を通して確かめるのは結合のタスク（7）が持つ
- **試験の手助けの持ち主**：統合の試験で /mcp に JSON-RPC を送る手助けは 3.2 が作り、3.x・7・9.1 が使う。4〜6 の操作のタスクは手助けを使わず、操作の実行を呼び出しの文脈で直に呼ぶ。E2E の手助けは 9.2 が作る
- **操作の定義の持ち主**：型は 1.6、型を保つ定義の関数と共通の手順への橋渡しは 2.6、/mcp への登録と書き込みの step-up の付け方は 3.2、11 件を表に入れるのは 7 が持つ
- **入力のスキーマ**：操作の群ごとのファイル（操作のファイルと対）に置き、並行のタスクが同じファイルを触らないようにする
- **E2E**：利用者から見える振る舞いの受入基準は E2E で確かめる（9.2〜9.7）。E2E で起こせない 13 件だけを、代わりの試験つきで対象外に登録する（9.8。2026-11-27 の利用者の判断）

- [x] 1. 土台：依存・データ・記録の種別・既存の部品の改修

- [x] 1.1 MCP の公式の SDK を固定の版で足し、最小のサーバーが要求ごとに作られることを確かめる
  - サーバー本体（2.4 系）、Node の変換部（2.1 系）、Express の Host・Origin の検査（2.0 系）を、範囲の指定なしの固定の版で足す
  - 依存の木で zod が 1 つにまとまること、ライセンスの検査と脆弱性の検査が通ることを確かめる
  - 固定の応答を返す試験の中だけの操作 1 つのサーバーを組み、2 つの要求が別のサーバーのインスタンスで処理されることを単体の試験で確かめた状態になる（この試験用のサーバーは製品の経路に載せない）
  - _Requirements: 1.7_

- [x] 1.2 (P) 1 回限りのアップロード先の表と状態のマイグレーションを作る
  - 設計の表（トークンの SHA-256 の一意の鍵、利用者・外部アプリ・案件・用途・ファイル名・種類・状態・大きさ・指紋・格納先・発行・期限・上げた・使用中・使用済みの日時）と状態の 6 値を足す
  - 発行の日時と、利用者と状態の組に索引を置く
  - マイグレーションを試験の DB に当てて、表と索引と一意の制約があることを統合の試験で確かめた状態になる
  - _Boundary: prisma schema（ConnectorUploadSlot）_
  - _Requirements: 9.2, 9.5_

- [x] 1.3 (P) connector の出力の種別と監査の種別を足し、監査ログの画面に表示名を出す
  - 出力の種別 9 種を足し、そのうち案件の無い 2 種（案件の一覧・似た単価）を案件なしの種別に足す
  - 出力の記録の API の本文で受ける種別の一覧から connector の種別を外す（サーバーの内部だけが使う）
  - 監査の種別「アップロード先の発行」を足し、画面の種別の一覧と表示名に足す
  - 9 種の出力の記録と発行の監査が書けること、記録の API の本文で connector の種別が拒まれること、監査ログの画面に日本語の表示名で並ぶことを単体の試験で確かめた状態になる
  - _Boundary: ExportAuditService, export-audit.schema, audit-log-actions_
  - _Requirements: 3.1, 3.3_

- [x] 1.4 (P) 権限の拒否と閲覧範囲の外の記録に、外部アプリを残せるようにする
  - 権限の確認の失敗の記録を要求に依存しない形で外へ出し、任意の外部アプリの識別子を metadata に残す
  - 閲覧範囲の外の記録の文脈に、任意の外部アプリの識別子を足して監査の metadata に残す
  - 画面の経路からの呼び出し（外部アプリなし）の記録の形が変わらないことを、既存の試験で確かめる
  - 外部アプリの識別子を渡したときだけ、2 つの記録の metadata にそれが入ることを単体の試験で確かめた状態になる
  - _Boundary: authorize.middleware, project-scope-denial.service_
  - _Requirements: 3.4_

- [x] 1.5 受領見積書のサービスに、connector が使う入口と読み取りを足す
  - ArchiBench の経路の出所に外部アプリの識別子を持たせ、作成の監査ログの metadata に出所（Claude のコネクタ）と外部アプリを残す
  - 同じ原本の指紋を持つ受領見積書の件数を、既存の受領見積書について数える読み取りを足す（二重登録の判定と同じ案件の条件）
  - 受領見積書から案件を引く関数を足す（受領見積書の案件、無ければ見積依頼の案件。どちらかが論理削除されていれば無し）
  - 原本の指紋の計算・受け付けるファイルの種類・大きさの上限を外から使えるようにする
  - 画面からの登録の監査ログと応答が変わらないこと、connector の出所の登録で metadata に外部アプリが残ること、件数と案件の解決が論理削除を除くことを単体と統合の試験で確かめた状態になる
  - 監査の出所の値と受領見積書の監査の metadata の型（audit-log.types）は 1.3 と同じファイルなので、1.3 の後に変える。画面の表示名の定義（audit-log-actions）には触れない
  - _Depends: 1.3, estimate-request 127.1_
  - _Boundary: ReceivedQuotationService, estimate-request-project-scope.middleware, audit-log.types（受領見積書の出所と metadata）_
  - _Requirements: 2.5, 3.2, 11.2, 11.4_

- [x] 1.6 connector の呼び出しの文脈と結果・エラー・操作の定義の型を作る
  - 呼び出しの文脈（主体と要求の情報）、結果とエラーの型、操作の定義と登録済みの操作の型を作る（関数の実装は 2.6）
  - 要求の情報から、既存の出力の記録と閲覧範囲の外の記録へ渡す形への変換を作る
  - 2 つの変換が、要求の ID・方法・経路・送信元・利用者の端末の情報を正しく写し、欠けた値を既定の形にすることを単体の試験で確かめた状態になる
  - _Depends: 1.1_（型が SDK の結果の型を使うため）
  - _Boundary: ConnectorContext, ToolDefinition の型_
  - _Requirements: 3.4, 3.6_

- [x] 1.7 (P) connector の設定の解決を作る
  - 外部アプリの資源の URL から公開の origin・許可するホスト名・認可サーバーを作る
  - 本番（NODE_ENV=production）で origin が https でなければ起動を止める
  - 本番で http の設定なら起動が止まり、試験の環境では http でも起動することを単体の試験で確かめた状態になる
  - _Boundary: ConnectorConfig_
  - _Requirements: 1.6, 9.3, 9.11_

- [x] 2. 共通の手順：判定・大きさ・エラー・注釈・写真

- [x] 2.1 (P) 要求に依存しない許可の判定を作る
  - 操作と権限の対応のとおりに、毎回権限を確かめる。無ければ権限の拒否として記録し（外部アプリつき）、権限の拒否の観測を流し、「権限が無い」のエラーにする
  - 案件の閲覧範囲を確かめ、範囲外は記録して「存在しない」と同じエラーにする。一覧の操作のための閲覧範囲の絞り込みの条件も返す
  - 子（現場調査・写真・見積依頼・受領見積書）の実際の案件を解決して指定の親と比べ、食い違えば「存在しない」にする（実際の案件が範囲外のときだけ記録）。論理削除された現場調査も「存在しない」にする
  - 権限を外した直後の次の判定で拒否になること、範囲外と食い違いと論理削除の各場合の応答が「存在しない」で同じこと、記録と観測の有無が規則どおりであること、記録と観測の有無が規則どおりであることを単体の試験で確かめ、絞り込みの条件が画面の一覧と同じ案件を選ぶことを実 DB の統合の試験で確かめた状態になる
  - _Depends: 1.4, 1.5, 1.6_
  - _Boundary: ConnectorGuard_
  - _Requirements: 2.1, 2.3, 2.4, 2.5, 2.6, 2.7, 3.4_

- [x] 2.2 (P) 結果の大きさの計測と詰め方、続きの手掛かりを作る
  - 文字と画像の base64 を合わせて数え、145,000 文字の予算まで項目を順に詰める
  - 続きの手掛かりを、操作の名前・対象の鍵・offset で作り、形の誤り・別の操作や別の対象の手掛かり・一覧で 50 の倍数でない offset を拒む
  - 1 件の文字の欄を 2,000 字で切り、切った欄の名前を返す
  - 上限いっぱいの項目を並べたとき、詰めた結果が予算に収まり、続きで全件を重なりなく取れること、不正な手掛かりが拒まれることを単体の試験で確かめた状態になる
  - _Depends: 1.6_
  - _Boundary: ResultBudget_
  - _Requirements: 4.1, 4.2_

- [x] 2.3 (P) 操作のエラーの文と、例外の安全な変換を作る
  - エラーの種類ごとの日本語の文と、再試行してよいかの案内を作る（サーバーの側の失敗だけを再試行してよいとする）
  - 業務のサービスの検査のエラーを、欄と理由の一覧を持つ入力のエラーに替える
  - 予期しない例外は内部の失敗の文に替え、原因は要求の ID とともにログだけに残す
  - トークン・URL・格納先・SQL の文を含む例外を渡しても、結果の文にそれが現れないことを単体の試験で確かめた状態になる
  - _Depends: 1.6_
  - _Boundary: ToolErrors_
  - _Requirements: 3.6, 4.3, 4.5_

- [x] 2.4 (P) 保存された注釈を、種類・文字・寸法の一覧に替える
  - 文字の注釈、寸法線（値と単位）、6 種の図形、知らない種類を区別して返す
  - 注釈のすべての文字の欄を 1 欄 500 字、1 枚 50 件・合計 5,000 字で切り、切ったことと元の件数を示す
  - 8 種の注釈と知らない種類を含む注釈の JSON から、期待どおりの一覧と切り詰めが得られることを単体の試験で確かめた状態になる
  - _Boundary: AnnotationSummary_
  - _Requirements: 6.4_

- [x] 2.5 (P) 返す写真の画像を選んで縮小する
  - 注釈付きの縮小画像があればそれを、無ければ原画像を使い、どちらかを示す
  - 長辺 768px から 512px・384px の順に縮め、1 枚 60,000 文字に収まらなければ画像を外して理由を示す
  - 複数の写真を予算まで詰め、入らなかった写真の ID を返す。保存先から取り出せない写真は、画像を外して理由を示す
  - 注釈ありとなし・大きすぎる画像・取り出せない画像・予算を超える枚数の各場合に、規則どおりの結果になることを単体の試験で確かめた状態になる
  - _Boundary: PhotoRenderer_
  - _Requirements: 6.3, 6.5, 6.6, 6.7_

- [x] 2.6 すべての操作が通る共通の手順と、型を保つ操作の定義の関数を作る
  - 操作を実行し、大きさを確かめ、実際に返すデータの件数と ID で出力を記録し（外部アプリつき）、結果を組み立てる
  - 記録が範囲外で失敗したら「存在しない」に、記録自体が失敗したら内部の失敗に替えて、データを返さない
  - 操作の定義の関数を作る：型引数を消さずに登録済みの操作の形に収め、入力の検査の後に共通の手順を呼ぶ（any を使わない）
  - 試験の中だけの読み取りと書き込みの操作で、記録の件数と返した件数が一致すること、0 件でも記録されること、記録の失敗でデータが返らないこと、例外の文が結果に出ないことを単体の試験で確かめた状態になる
  - _Depends: 1.3, 1.6, 2.2, 2.3_
  - _Requirements: 3.1, 3.5, 4.1, 4.3, 4.5_

- [x] 3. 窓口：保護されたリソースの情報・/mcp・nginx

- [x] 3.1 connector の載せ方を作り、保護されたリソースの情報を認証なしで返す
  - connector の経路を載せる関数を作り、アプリの組み立てで、外部アプリの設定が有効なときだけ、全体の本文の解析より前に呼ぶ（この時点では保護されたリソースの情報だけを載せる）
  - 資源の URL・認可サーバー・使える範囲（読み取り・書き込み）・ヘッダーでのトークンの渡し方・資源の名前を返す
  - 設定が有効なときに認証なしで期待どおりの本文が返り、無効なときは経路が無いことを統合の試験で確かめた状態になる
  - NODE_ENV=production で資源の URL が http のとき、アプリの組み立て（connector の載せ方の呼び出し）が設定のエラーを投げて起動が止まることを統合の試験で確かめた状態になる（9.3・9.11 の起動の経路の確かめ）
  - app.ts のうち、このタスクは connector の載せ方の呼び出しだけを持つ（監査ログの経路の組み立ての変更は 8 が持つ）
  - _Depends: 1.7_
  - _Requirements: 1.2, 1.6_

- [x] 3.2 同じ載せ方に /mcp を足し、要求ごとのサーバーに操作を登録する入口を作る
  - Host と Origin の検査・経路だけの本文の解析・既存の認証と回数制限・認証の情報の受け渡しの順に前段を置く
  - 操作の一覧は、connector の載せ方の依存（deps）と要求ごとのサーバーの作り方に引数で渡す形にする。試験は試験の中だけの操作の一覧を渡し、本番の経路は 7 で操作の表（11 件）を渡す
  - 要求ごとに新しいサーバーを作り、渡された登録済みの操作を登録する。書き込みの操作には範囲の不足で 403 の step-up を返す設定を付け、step-up を返すときに範囲の拒否を記録する（外部アプリつき）。説明の末尾と注記で必要な範囲を示す
  - 統合の試験の手助けを作る：既存の同意の流れで外部アプリのトークンを得て、/mcp に JSON-RPC（initialize・tools/list・tools/call）を送る
  - 試験の中だけの読み取りと書き込みの操作を登録した状態で、トークンなし・無効・画面用のトークンで 401（資源の情報の場所つき）、回数の超過で 429（待つ秒数つき）、Host の不一致で 403、読み取りの接続での書き込みの操作で 403 の step-up、正しいトークンで操作が呼べることを統合の試験で確かめた状態になる
  - 429 の場合は、試験の中で回数制限を有効にして確かめる（試験の環境の無効化の設定のままで空回りの緑にしない）
  - _Depends: 1.1, 1.4, 2.6, 3.1_
  - _Requirements: 1.1, 1.3, 1.4, 1.7, 2.2, 4.4_

- [x] 3.3 公開の origin から /mcp と保護されたリソースの情報へ届くように nginx を設定する
  - /mcp（本文 4MB、公開のホスト名を backend へ渡す）と、保護されたリソースの情報の振り分けを足す
  - どちらにも既存と同じ経路の文字の検査と、JSON の 413 を置く
  - nginx の設定の検査が通り、試験の環境の公開の origin から 2 つの経路が backend に届き、既存の公開の origin の中継の E2E（oauth-public-origin-proxy）が緑のままであることを確かめた状態になる
  - _Depends: 3.2_
  - _Requirements: 1.1, 1.2_

- [x] 4. 読み取りの操作（実行を実 DB で直に確かめる）

- [x] 4.1 (P) 案件の一覧と詳細の操作を作る
  - 一覧は画面と同じ検索と状態で絞り込み、閲覧範囲の中だけを 1 回 50 件で返し、続きの手掛かりを付ける。概要は一覧に入れない
  - 詳細は詳細画面と同じ基本の情報と、現場調査と受領見積書の件数を返す
  - 論理削除された案件が一覧にも詳細にも出ず、範囲外の案件の詳細が「存在しない」になり、出力の記録の内容が返されることを統合の試験で確かめた状態になる
  - _Depends: 2.1, 2.2, 2.6_
  - _Boundary: ProjectTools_
  - _Requirements: 5.1, 5.2, 5.3_

- [x] 4.2 (P) 現場調査の一覧と詳細の操作を作る
  - 一覧は現場調査ごとの名称・調査日・写真の枚数を、1 回 50 件で返す
  - 詳細は調査の情報と、写真ごとの識別子・並び順・コメント・注釈の要約を、予算まで詰めて返す（画像は返さない）。続きは手掛かりで取る
  - コメントと注釈を上限まで埋めた写真 50 枚の調査で、詳細が続きの手掛かりで全件を取れ、出力の記録の内容が返されることを統合の試験で確かめた状態になる
  - _Depends: 2.1, 2.2, 2.4, 2.6_
  - _Boundary: SiteSurveyTools_
  - _Requirements: 6.1, 6.2, 6.4_

- [x] 4.3 写真をまとめて返す操作を作る
  - 1 回に 1〜10 枚の写真の ID を受け、写真ごとの縮小画像・注釈付きかどうか・注釈の要約・コメントを予算まで詰めて返し、残りの ID を返す
  - どれかの写真が指定の現場調査に属さなければ、全体を「存在しない」にする
  - 画像を外した写真も返した件数と出力の記録に数える
  - 注釈ありとなしの写真、取り出せない写真、予算を超える枚数で規則どおりの結果になることを統合の試験で確かめた状態になる
  - 4.2 と同じ操作のファイルを触るため、4.2 の後に行う
  - _Depends: 2.1, 2.4, 2.5, 2.6, 4.2_
  - _Requirements: 6.3, 6.4, 6.5, 6.6, 6.7_

- [x] 4.4 写真の原寸の期限付き URL をまとめて発行する操作を作る
  - 1 回に最大 50 枚の写真について、閲覧範囲の中の写真にだけ 900 秒の期限付きの URL を発行する。ID を省くと調査の全写真を並び順に返す
  - 発行を出力として記録する（期限は記録の種別で決まる）
  - 発行した URL が利用者のトークンなしで画像を返し、範囲外の写真には発行されないことを統合の試験で確かめた状態になる
  - 期限の後の拒否は、R2 の保存先が 900 秒の期限で署名することを単体の試験で確かめる（ローカルの保存先は期限を持たないため）
  - 4.3 と同じ操作のファイルを触るため、4.3 の後に行う
  - _Depends: 1.3, 2.1, 2.6, 4.3_
  - _Requirements: 3.3, 7.1, 7.2, 7.3, 7.4, 7.5_

- [x] 4.5 (P) 似た過去単価の検索の操作を作る
  - 見積の編集の権限を確かめ、画面と同じ欄と上限の JSON 向けの入力で、似た単価のサービスを呼ぶ
  - 候補を予算まで詰め、入らなかった数を示す
  - 見積作成の画面の API と同じ入力で同じ候補・並び順・按分の内訳（丸める前の値を含む）・範囲外の伏せ方になり、名称が空や上限超えの入力が欄つきで拒まれることを統合の試験で確かめた状態になる
  - _Depends: 2.1, 2.2, 2.6_
  - _Boundary: SimilarPriceTools_
  - _Requirements: 8.1, 8.2, 8.3, 8.4_

- [x] 4.6 (P) 受領見積書の一覧と詳細の操作を作る
  - 一覧は見積依頼の無いものを含めて、識別子・業者名・見積日・見積の区別・合計・原本の指紋・読取の確認と経路を 1 回 50 件で返す
  - 詳細は案件の照合の後に、一覧の欄・同じ指紋の件数・明細行（予算まで詰め、続きは手掛かり）を返す
  - 論理削除された受領見積書と、論理削除された見積依頼の配下のものが出ず、明細行 300 行の受領見積書を続きの手掛かりで全件取れることを統合の試験で確かめた状態になる
  - _Depends: 1.5, 2.1, 2.2, 2.6_
  - _Boundary: ReceivedQuotationTools_
  - _Requirements: 11.1, 11.2, 11.3, 11.4_

- [x] 5. 1 回限りのアップロード先

- [x] 5.1 アップロード先の発行・使用・戻し・使用済みのサービスを作る
  - 受け付ける種類のファイルだけについて、5 分の期限・10MB の上限のアップロード先を発行する。トークンは乱数で作り、表には SHA-256 だけを残し、URL は公開の origin から作る
  - 発行を監査に残す（利用者・外部アプリ・案件・用途・期限・識別子。トークンと URL は残さない）
  - 使用は、持ち主・案件・用途・上げ済みの状態の条件つきの更新で 1 回に限り、失敗で上げ済みに戻し、成功で使用済みにして仮置きを消す（行が先に消されていても正常として扱う）
  - 受け付けない種類で発行されず、発行の監査にトークンと URL が無く、別の利用者の識別子・別の案件・別の用途・まだ上げていない・使用済みの各場合に使用が拒まれ、同時の 2 つの使用で 1 つだけが勝つことを統合の試験で確かめた状態になる
  - _Depends: 1.2, 1.3, 1.5, 1.6, 1.7_
  - _Boundary: UploadSlotService_
  - _Requirements: 3.3, 9.2, 9.3, 9.6, 9.10, 10.3_

- [x] 5.2 アップロード先の発行の操作を作る
  - 案件の閲覧範囲と見積依頼の編集の権限を確かめ、発行のサービスを呼び、トークンを応答で 1 回だけ返す
  - 範囲外と権限なしで発行されず、発行の結果に期限・上限・方法が示されることを統合の試験で確かめた状態になる
  - _Depends: 2.1, 2.6, 5.1_
  - _Boundary: UploadTools_
  - _Requirements: 9.1, 9.8_

- [x] 5.3 アップロードの受け口の経路と受け取りを作る
  - 送信元 IP ごとの回数制限（既存の Redis の部品と送信元の解決を使う）・トークン・大きさの申告・種類・状態の変更を、本文を読む前に確かめる
  - 回数制限は、既存の回数制限と同じく開発と試験の環境の無効化の設定に従う（E2E は同じ送信元から続けて送るため）。統合の試験では有効にして 429 を確かめる。本番では無効にできない
  - そのあと本文を 10MB まで読み、ArchiTrack が計算した SHA-256 と大きさを返して上げ済みにする。読み出しの経路は置かない
  - 受け口を connector の載せ方に加え、受け口が使う部品（回数制限の保存先・ファイルの保存先・アップロード先のサービス）を app.ts で connector の依存に渡す
  - エラーの応答とログと Sentry に、トークンもヘッダーの値も残さない
  - 2 度目の受け取り・期限の後・10MB 超・違う種類・トークンなし・違うトークンがそれぞれ規則どおりに拒まれ、本文を読む前に拒んだことと、送信元の IP が正しく数えられることと、ログにトークンが無いことを統合の試験で確かめた状態になる
  - _Depends: 3.2, 5.1_
  - _Boundary: UploadSlotService, UploadRoutes_
  - _Requirements: 3.6, 9.4, 9.5, 9.6, 9.7_

- [x] 5.4 公開の origin からアップロードの受け口へ届くように nginx を設定する
  - 受け口の振り分け（本文 11MB、本文を貯めずに中継、経路の文字の検査、JSON の 413）を足す
  - nginx の設定の検査が通り、試験の環境の公開の origin から受け口へファイルを上げられ、11MB を超える本文が JSON の 413 になることを確かめた状態になる
  - _Depends: 3.3, 5.3_
  - _Requirements: 9.4, 9.6_

- [x] 5.5 使われなかったアップロード先の後始末を定期処理に足す
  - 発行から 1 時間を過ぎた行と仮置きのファイルを毎時 40 分に消す。登録の途中の行（使用中から 5 分の間）は次の回に回す
  - 定期処理の一覧に後始末の処理が毎時 40 分（Asia/Tokyo）で入っていることを単体の試験で確かめる
  - 時刻を進めて処理の関数を直接呼び、1 時間を過ぎたものが消え、登録の途中のものが残り、2 度呼んでも安全なことを統合の試験で確かめた状態になる
  - _Depends: 5.1_
  - _Requirements: 9.9_

- [x] 6. 受領見積書の登録の操作

- [x] 6.1 受領見積書の登録の入力のスキーマを作る
  - connector の JSON 向けの入力で、受領見積書の欄・明細行・アップロード先の識別子・確認済みと日時を受ける。読取の確認の状態そのものは入力に持たない
  - 上限の値は既存の明細行と台帳の欄の定数を使い、前処理の変換を使わない
  - 操作の一覧に出す JSON Schema へ変換でき、画面の検査と同じ上限で同じ入力が拒まれることを単体の試験で確かめた状態になる
  - 受領見積書の操作のファイルと入力のスキーマのファイルは 4.6 と同じなので、4.6 の後に行う（6.2・6.3 も同じファイルを触り、6.1 の後に続く）
  - _Depends: 4.6_
  - _Requirements: 10.1, 10.9_

- [x] 6.2 受領見積書の登録の実行（文脈・読取の確認・保存）を作る
  - 見積依頼の有無で登録の文脈を決める（見積依頼の案件の照合を含む）
  - 確認済みと日時が添えられれば、経路 ArchiBench で確認済みにし、無ければ未確認にする。日時の欠けと未来の日時を拒む
  - 二重登録を既存の識別子つきのエラーに替え、成功で識別子・指紋・読取の確認と経路・同じ指紋の件数を返す
  - 行のキーを字のまま 1000 字まで保存し、数量×単価と合わない金額と、正・負・0 の端数調整を保ち、作成の監査ログに外部アプリが残ることを統合の試験で確かめた状態になる
  - _Depends: 1.5, 2.1, 2.6, 6.1, estimate-request 127.1_
  - _Requirements: 3.2, 10.1, 10.4, 10.5, 10.6, 10.7, 10.8, 10.9, 10.10, 10.11_

- [x] 6.3 登録にアップロード先の原本を添える
  - アップロード先の識別子があれば、使用のサービスで原本を取り出して添える。登録の失敗でアップロード先を戻し、成功で使用済みにする
  - 別の案件・別の用途・まだ上げていない・使用済みのアップロード先を指定した登録が拒まれ、原本が添えられた登録の指紋がアップロードの応答の SHA-256 と一致することを統合の試験で確かめた状態になる
  - _Depends: 5.1, 6.2_
  - _Requirements: 10.2, 10.3_

- [x] 6.4 登録の途中で失敗したときに何も残らないことを確かめる
  - 検査の失敗・二重登録・保存の失敗の注入のそれぞれで、受領見積書も原本のファイルも残らず、アップロード先が上げ済みに戻ることを確かめる
  - 戻したアップロード先で、入力を直した登録が 1 時間の中なら成功することを確かめる
  - 上のすべてが統合の試験で緑になった状態になる
  - _Depends: 6.3_
  - _Requirements: 10.12_

- [x] 7. 結合：操作の表への登録と /mcp を通した確かめ
  - 11 の操作を操作の表に入れ、アプリの組み立てで connector の載せ方の依存に操作の表を渡す（登録と step-up の付け方は 3.2 の入口がそのまま使う）
  - 操作の表のうち読み取りの範囲の 9 件を一つずつ回し、それぞれが null でない出力の記録を返すことを単体の試験で確かめる（全ての読み取りの操作が出力を記録する不変条件を、本物の操作の表で守る）
  - 操作の名前の集まりが固定の 11 件と一致し、受領見積書の更新・削除・読取の確認の戻しの操作が無いことを試験で守る
  - 読み取りの操作の集まりが固定の 9 件と一致することを先に確かめてから、9 件すべてが /mcp を通して最小の結果（一覧は 0 件、詳細と写真は 1 件、原寸の URL は写真 0 枚の調査）でも出力を記録することを確かめる（空回りで緑にしない）
  - 読み取りの接続で書き込みの操作を呼ぶと 403 の step-up になり、操作の一覧に範囲が示されることを統合の試験で確かめた状態になる
  - _Depends: 3.2, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 5.2, 6.3_
  - _Requirements: 1.5, 2.2, 3.1, 10.13_

- [x] 8. 監査ログの画面に外部アプリの名称を出す
  - 監査ログの経路を、外部アプリの名称を引く関数を受け取る形にし、設定が有効なら許可の一覧から名称を引く。無効なら引かない
  - 一覧の応答で、出力の記録・受領見積書の登録・接続の出来事・権限の拒否・閲覧範囲の外・アップロード先の発行の外部アプリの識別子から名称を添える
  - 画面の詳細の「外部アプリ」の欄を 1 つにし、名称があれば「名称（識別子）」、無ければ識別子を出す
  - 上の 6 種の記録が、監査ログの画面で外部アプリの名称つきで見分けられることを単体の試験（API と画面）で確かめた状態になる
  - app.ts のうち、このタスクは監査ログの経路の組み立ての変更だけを持つ。3.1 が connector の載せ方の呼び出しを足した後に行う
  - _Depends: 1.3, 1.4, 1.5, 3.1_
  - _Requirements: 3.7_

- [x] 9. 試験と関門

- [x] 9.1 /mcp の全体を実 DB で確かめる
  - 読み取りだけの接続と書き込みの接続で、11 の操作の範囲内・範囲外・親の食い違い・権限の無い場合を /mcp を通して流す
  - すべての読み取りの操作で出力が外部アプリつきで記録され、Claude 経由の出力がデータ出力の急増の検知に数えられることを確かめる
  - サーバーの側の失敗を注入したとき、内部の失敗の文が返り、書き込みでは何も保存されないことを確かめる
  - 写真 10 枚の調査の作業が、初めの接続を除いて 7 回以内の呼び出しで済むことを確かめる
  - 上のすべてが統合の試験で緑になった状態になる
  - _Depends: 5.3, 7_
  - _Requirements: 2.1, 2.3, 2.4, 2.5, 3.1, 3.4, 3.5, 3.6, 4.5_

- [x] 9.2 E2E の手助けを作り、接続と窓口を E2E で確かめる
  - 既存の同意の流れの手助けの上に、/mcp へ JSON-RPC を送る呼び出しと、アップロードの受け口へ PUT する呼び出しを載せる
  - 保護されたリソースの情報、トークンなし・不正なトークン・画面用のトークン・連携中のアプリの画面で取り消した後のトークンの 401、操作の一覧と範囲の表示、受領見積書の更新・削除の操作が無いことを確かめる
  - 4 種の権限（案件と現場調査の閲覧、見積依頼の閲覧、見積依頼の編集、見積の編集）のそれぞれについて、外した利用者で対応する操作が拒否されることと、権限を外した直後の次の操作が拒否されることを確かめる
  - 読み取りの接続での書き込みの操作が 403 の step-up になることを確かめる
  - 各試験に要件の被覆の印を付け、5 回の繰り返しで再試行なしで緑になる状態になる
  - _Depends: 3.3, 5.4, 7_
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 2.2, 2.3, 2.6, 2.7, 10.13_

- [x] 9.3 (P) 案件の操作を E2E で確かめる
  - 一覧の検索と状態の絞り込み、詳細、論理削除された案件、範囲外の案件の「存在しない」を確かめる
  - 出力の記録と、閲覧範囲の外・権限の拒否・範囲の拒否（読み取りの接続での書き込み）の記録が、監査ログの画面に外部アプリの名称つきで並ぶことを確かめる（拒否はこの試験の中で起こす）
  - 各試験に要件の被覆の印を付け、5 回の繰り返しで再試行なしで緑になる状態になる
  - _Depends: 8, 9.2_
  - _Boundary: e2e connector-projects_
  - _Requirements: 2.1, 2.4, 3.1, 3.4, 3.7, 5.1, 5.2, 5.3_

- [x] 9.4 (P) 現場調査と写真の操作を E2E で確かめる
  - 一覧、写真の多い調査の詳細の続き、注釈ありとなしの写真のまとめ取り、親の食い違いの「存在しない」、原寸の URL のまとめ取りと、トークンなしでの取り出しを確かめる
  - 原寸の URL の結果の期限が 900 秒と示されることを確かめる（ローカルの保存先では URL の期限そのものは測れないため、期限の後の拒否は対象外の 7.3）
  - 結果がどれも 15 万文字以内であることを確かめる
  - 原寸の URL の発行の記録が、監査ログの画面に発行した利用者・外部アプリの名称・期限つきで並ぶことを確かめる
  - 各試験に要件の被覆の印を付け、5 回の繰り返しで再試行なしで緑になる状態になる
  - _Depends: 8, 9.2_
  - _Boundary: e2e connector-site-surveys_
  - _Requirements: 2.5, 3.3, 4.1, 4.2, 6.1, 6.2, 6.3, 6.4, 6.5, 7.1, 7.2, 7.4, 7.5_

- [x] 9.5 (P) 似た単価と受領見積書の読み取りの操作を E2E で確かめる
  - 似た単価が見積作成の画面の API と同じ候補を返し、入力の誤りが欄つきで拒まれることを確かめる
  - 受領見積書の一覧と詳細、論理削除されたものが出ないこと、同じ指紋の件数を確かめる
  - 各試験に要件の被覆の印を付け、5 回の繰り返しで再試行なしで緑になる状態になる
  - _Depends: 9.2_
  - _Boundary: e2e connector-prices-quotations_
  - _Requirements: 4.3, 8.1, 8.2, 8.3, 8.4, 11.1, 11.2, 11.3, 11.4_

- [x] 9.6 (P) アップロード先を E2E で確かめる
  - 発行、公開の origin の受け口への PUT と SHA-256 の応答、2 度目の PUT の拒否、DB の fixture で期限を過去にしたアップロード先への PUT の拒否、違う種類と大きすぎる本文の拒否、別の利用者の識別子の拒否、範囲外と権限なしでの発行の拒否、発行の監査を確かめる
  - nginx を通した受け口で、本文を読まずに返す拒否（401・404・411・413・415）が 502 ではなくその応答のまま届くことを確かめる
  - 受け口の URL への GET と HEAD でファイルが返らない（404 か 405）ことを確かめる
  - 発行の結果に 5 分の期限・10MB の上限が示され、用途はアップロード先の行の縛りと説明文で確かめる（結果に用途の欄は置かない。2026-11-28 の利用者の判断。用途の縛りの拒否は 9.7 の登録の試験で確かめる）
  - 各試験に要件の被覆の印を付け、5 回の繰り返しで再試行なしで緑になる状態になる
  - 発行の監査は、監査ログの画面に外部アプリの名称つきで並ぶことで確かめる
  - _Depends: 5.4, 8, 9.2_
  - _Boundary: e2e connector-uploads_
  - _Requirements: 3.3, 9.1, 9.2, 9.4, 9.5, 9.6, 9.7, 9.8, 9.10_

- [x] 9.7 (P) 受領見積書の登録を E2E で確かめる
  - 確認済みと未確認の登録、確認の日時の誤りの拒否、二重登録の既存の識別子、原本の添付、行のキー・数量×単価と合わない金額・端数調整の保存を確かめる
  - 別の案件・別の用途（DB の試料で作る）・まだ上げていない・使用済みのアップロード先を添えた登録が拒まれ、受領見積書ができないことを確かめる
  - 受領見積書の画面に経路「ArchiBench」が出て、原本の指紋は画面が受け取る応答と画面が開く原本で一致し（画面は指紋を文字で出さない。2026-11-28 の利用者の判断）、作成の監査ログに外部アプリの名称が出ることを確かめる
  - 各試験に要件の被覆の印を付け、5 回の繰り返しで再試行なしで緑になる状態になる
  - _Depends: 8, 9.2_
  - _Boundary: e2e connector-registration_
  - _Requirements: 3.2, 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 10.9, 10.10, 10.11_

- [x] 9.8 要件カバレッジの対象外を登録し、全ての試験と関門を通して文書を揃える
  - E2E で起こせない 13 件を、理由と代わりの確かめ方つきで対象外に登録する
    - 1.6（設定が無効な環境）：3.1 の統合の試験
    - 1.7（要求の間で状態を持ち越さない）：1.1 の単体の試験と 3.2 の統合の試験
    - 3.5（急増の検知の数）・4.5（サーバーの側の失敗）：9.1 の統合の試験
    - 3.6（記録に値を出さない）：2.3 の単体の試験と 5.3 の統合の試験
    - 4.4（回数の超過）：3.2 の統合の試験
    - 6.6（保存先から取り出せない）・6.7（縮めても大きすぎる）：2.5 の単体の試験と 4.3 の統合の試験
    - 7.3（期限の後の拒否）：4.4 の単体の試験
    - 9.3・9.11（本番の https）：1.7 の単体の試験と 3.1 の統合の試験（起動の経路）
    - 9.9（時刻の経過の後始末）：5.5 の統合の試験
    - 10.12（登録の途中の失敗）：6.4 の統合の試験
  - 要件カバレッジが 100% になることを確かめ、対象外の形・受入基準の逐語・反実仮想の根拠などの関門と、単体・統合・E2E の全件を流す
  - 環境変数の例と運用の文書に、資源の URL が窓口とアップロード先の origin を決めること、Under Attack Mode の間は connector が使えないことを書く
  - push の前の全検査が通る状態になる
  - _Depends: 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7_
  - _Requirements: 1.6, 1.7, 3.5, 3.6, 4.4, 4.5, 6.6, 6.7, 7.3, 9.3, 9.9, 9.11, 10.12_

- [x] 9.9 公開の環境で Claude の実機の挙動を確かめる（利用者の操作が要る関門）
  - user-authentication タスク70.2 と同じ方法（検証用の一時的な環境か staging）で、利用者が Claude にコネクタを追加する
  - 確かめる点：保護されたリソースの情報の発見、Origin の許可で弾かれないこと、画像の表示と 15 万文字の数え方、書き込みの step-up、429 の扱い、普段の作業 1 回分の出力の記録の件数（急増の閾値を決めるため）
  - 観測の結果を本書の記録に残し、設計と食い違えば設計の見直しを利用者に諮った状態になる
  - 利用者の操作と公開の環境への配備が要る手動の関門。`/kiro-impl` の自律の進め方では実行せず、9.8 の後に利用者と行う
  - _Depends: 9.8_
  - _Requirements: 1.2, 2.2, 3.5, 4.1, 4.4, 6.3_

## Implementation Notes

- 1.1：MCP SDK は server 2.4.0・node 2.1.2・express 2.0.2 を固定。`legacy: 'stateless'` の 2025 年代の要求には、`responseMode: 'json'` でも SSE（`text/event-stream` の `message` 1 件）で返る（`responseMode` は 2026-07-28 の要求だけに効き、legacy を JSON にするオプションは無い）。/mcp の試験の手助けは SSE を読む
- 1.1：`npm run test:unit -- <path>` は単体の全件を流す。1 ファイルは `npm --prefix backend exec -- vitest run --root backend <path>` で流す
- 1.4：`recordPermissionCheckFailure(actorId, perm, ip, ua, prismaClient?, { externalClientId })` は異常の観測（`observeSecurityAnomaly` の permission_denied）を呼ばない。ConnectorGuard（2.1）は観測を自分で呼ぶ。`recordProjectScopeDenied` は内部で scope_denied の観測を呼ぶ。ip・userAgent は string なので、null は `'unknown'` に替えて渡す
- 1.6：`ResultBudget`・`RunToolDeps` の型は `backend/src/connector/connector.types.ts` にある（依存の向き types → budget → tools のため）。2.2 の result-budget.ts と 2.6 の run-tool.ts はここから import して実装し、書き直さない。`toAuditRequestContext` は既存の RequestContext に合わせて ip と userAgent だけを写す
- 1.7：https を求めるのは NODE_ENV が development と test 以外のすべて（空・未設定を含む。client-registry の NON_PRODUCTION_ENVS と同じ）。`allowedHosts` は Host の検査用の資源のホスト名だけで、Origin の検査の一覧（claude.ai・claude.com を足す）は 3.1・3.2 が作る
- 2.2：`createResultBudget({tool, target, paging})` は 1 回の呼び出しの 1 つの操作と対象に結び付く。runTool（2.6）は `measure`（または `measureResult`）だけを使い、cursor は各操作が自分の budget で作り受ける。一覧の 3 操作は pack を使わず 50 件を取って `encodeCursor(offset + 50)`（`paging: 'list'`）。pack は全件を固定の順で渡す前提で、get_site_survey の 1 回 50 枚は操作の側で `items.slice(0, offset + 50)` と `startOffset = offset` で守る。target の配列（状態など）は並べ替えてから渡す。measure は UTF-16 の単位、2,000 字の切り詰めは符号位置で数える
- 2.3：予期しない例外は `{ err, requestId, tool, userId, errorType, errorCode? }` を既存の logger（serializeLogError・hooks）に残し、`utils/sentry.captureException` にも送る（2026-11-28 の利用者の判断、design aabb5f70）。既存の伏せる処理は署名付き URL・JWT・アップロード先の URL・トークンを伏せないので、connector の側で伏せた写しを渡す（URL は丸ごと伏せる）。格納先と SQL の文はログと Sentry には出る（結果には出さない）。service の 404・409 は INTERNAL（再試行可）になるので、各操作が必要なら替える。DuplicateOriginalError は登録の操作の側で替える
- 2.4：`summarizeAnnotations(data: unknown)` は design の `readonly AnnotationItem[]` ではなく `{items, truncated, originalCount}` を返す（切ったことと元の件数を示すため）。4.2・4.3 はこの形を使う。壊れたデータは例外を投げず空の一覧か `other` にする
- 2.5：`SurveyImageRecord {id, originalPath, annotatedThumbnailPath, comment, annotations}` を photo-renderer.ts で定めた（comment は呼ぶ側が 2,000 字で切り、annotations は `summarizeAnnotations` の結果）。4.3 は `toPhotoTextEntry`・`measurePhoto` と同じ文字の欄の形で結果を作る。注釈付きの縮小画像が取り出せないときは原画像に替えず `unavailable`
- 2.6：`runTool` と `defineTool` は backend/src/connector/run-tool.ts にある（design の 132 行の connector.types.ts ではない。循環の import を避けるため）。読み取りの操作が `export: null` を返すと INTERNAL でデータを返さない。失敗のログには userId を足す。service の 404・409 は INTERNAL のままなので、各操作（4.x〜6.x）が必要なら自分で替える
- 3.1：`mountConnector(app, mounted, deps)` は backend/src/connector/mount-connector.ts。`ConnectorDeps` は今 `{ nodeEnv }` だけで、3.2 が操作の一覧、5.3 がアップロードの部品を足す。`MountedExternalAppOAuth` に `issuer` を足した（oauth/provider.ts）。app.ts 全体の起動では client-registry が先に http を拒むので、connector の設定の誤りは mountConnector の直の呼び出しで確かめる
- 1.5：`QuotationOrigin` の archibench は `externalClientId` を持ち、作成の監査 metadata に `{source:'claude_connector', externalClientId}` を残す（本番で archibench の出所を作るのは connector だけ）。`countSharedOriginals(…)` は二重登録の判定と同じ条件（private `sharedOriginalWhere`）。`findProjectIdOfReceivedQuotation(prisma, id)` は estimate-request-project-scope.middleware.ts にあり、案件の論理削除は見ない（ConnectorGuard が `evaluateProjectAccess` で見る）。`computeOriginalFingerprint`・`ALLOWED_MIME_TYPES`・`MAX_FILE_SIZE` を export
- 2.1：ConnectorGuard（connector-guard.ts、`CONNECTOR_TOOL_PERMISSIONS` 11 件）は写真 1 枚ごとに `authorize` する（get_survey_photos は ID ごとに呼ぶ）。論理削除された見積依頼は guard では拒まない（設計どおり）。6.2 は `EstimateRequestNotFoundError` を NOT_FOUND に替える（替えないと INTERNAL・再試行可になる）
- 3.2：`ConnectorDeps` は `{ nodeEnv, tools, prisma }`（app.ts は今 `tools: []`、7 で表を渡す）。step-up の挑戦は `scope="read write"`（同意は読み取りが必須のため。判定は write の有無）。入力の検査は design 511 のとおり SDK が `inputSchema` で行い、誤りは `Input validation error: …<path>: <message>` で返るので、4〜6 の各スキーマは日本語の message を持たせる。主体は AuthInfo を鍵の WeakMap で渡す。試験の手助けは backend/src/__tests__/integration/connector-mcp-client.ts（同意の流れでトークンを得て SSE を読む）
- 4.1：作りは `createProjectTools(deps)`（backend/src/connector/tools/project-tools.ts）。スキーマは同じ所の project-tools.schemas.ts で、日本語の message と、知らない欄を伝える error map を持つ。ProjectService.buildOrderBy は、どの並びでも最後に `{id:'asc'}` を足す（2026-11-28 の利用者の判断で design 108 の例外）。一覧の操作の同点は id の昇順で決まる。判定の後に対象が消えたら、各 Service の NotFound を NOT_FOUND に替える
- 4.2：作りは `createSiteSurveyTools`（backend/src/connector/tools/site-survey-tools.ts）。4.3・4.4 はここに足す。SiteSurveyService.findByProjectId も最後に `{id:'asc'}` を足す（2026-11-28 の利用者の判断）。写真の並びは SURVEY_IMAGE_ORDER_BY で、4.4 も同じにする。出力の記録は targetIds=[surveyId, …返した写真ID]、itemCount=写真の枚数で、4.3・4.4 も同じ数え方にする。注釈は findByImageIds でまとめて読む
- 4.3：get_survey_photos は `SiteSurveyToolDeps.photoRenderer`（必須）を使うので、7 で `createPhotoRenderer({storage})` を組んで渡す。画像の塊と写真の結び付きは並び順だけで示す（説明文に記載）。ID の重なりは refine で拒む。実物の sharp では too_large を起こせないので、6.7 は 2.5 と 4.3 の単体の試験（偽の renderer）で確かめる。9.8 の対象外の登録もこの確かめ方で書く
- 4.4：get_survey_photo_original_urls は `SiteSurveyToolDeps.signedUrlService`（必須）を使うので、7 で `new SignedUrlService({prisma})` を渡す。ID を省いたときは findById の案件で siteSurvey を 1 回判定し、写真ごとの範囲は getSignedUrlWithValidation が重ねて判定する。URL は結果の data の外（記録・ログ・誤りの文）に出さない
- 4.5：search_similar_prices は `createSimilarPriceTools`（backend/src/connector/tools/similar-price-tools.ts）で、7 で `new SimilarPriceService({prisma})` を渡す。上限は画面の SIMILAR_PRICE_QUERY_LIMITS をそのまま使い、空白は .trim() で除く。constructionKind だけは空の文字を受けない（画面は指定なしとして受ける。要件には反しないので残した）
- 4.6：`createReceivedQuotationTools(deps)` は received-quotation-tools.ts にあり、7 で `{guard, receivedQuotationService}` を渡す。6.x の register_received_quotation も同じファイルに足す。一覧は Service が全件を返すので、操作の側で submittedAt desc → id asc に並べてから切る（design 485）。明細行は sortOrder → id。一覧の欄には、要件の欄に加えて name・estimateRequestId・readingConfirmedAt・total を返す
- 5.1：UploadSlotService は backend/src/connector/upload/upload-slot.service.ts。issue は Result を返し、IssuedUploadSlot に token を持つ（5.2 が 1 回だけ返す）。claim は仮置きのファイルが無ければ CLAIMED から FAILED にする（design の図に無い遷移。FAILED の行は 5.5 が普通に消す）。storage は今 Pick<get|delete> で、5.3 で upload を足す。publicOrigin は connectorConfig.publicOrigin を渡す。consume は claim が成功したときだけ呼ぶ。backend の `npm run lint` の glob は引用されておらず深いファイルを拾わないので、新しいファイルはパスを明示して lint する
- 5.2：create_upload_slot は `createUploadTools({guard, uploadSlotService})`（backend/src/connector/tools/upload-tools.ts）で、7 で `new UploadSlotService({prisma, storage, auditLogService, publicOrigin: connectorConfig.publicOrigin})` を渡す。contentType は schemas/received-quotation.schema.ts の `as const` の ALLOWED_MIME_TYPES で z.enum にした（サービスの定数と同じ値であることを単体の試験で確かめる）。トークンは data.uploadToken に 1 回だけ出す。tools/list に enum が出るかは 7 で確かめる
- 5.3：受け口は backend/src/connector/upload/upload.routes.ts の `mountUploadRoutes`。ConnectorDeps に必須の `upload: {uploadSlotService, rateLimit}` を足した（試験の手助けは connector-mcp-client.ts の `createConnectorUploadDeps`）。順は 回数制限 → beginReceive（本文を読む前）→ 経路だけの express.raw（inflate:false）→ completeReceive。本文を読み切る前の拒否と 500 は Connection: close を付けず、上限つきで読み捨ててから keep-alive で返す（5.4 で直した。close で返すと読み残しで RST になり nginx が 502 にする）。401 はトークンが無いときだけで、違うトークンや知らない識別子は同じ 404。空の本文と gzip（400）は今は受ける・拒むままで、要件の外。受け口の試験はファイルの中だけで logger を本物に戻し、pino の出力先を見る
- 3.3：frontend/nginx.conf に `location = /mcp`（4m・`Host $host`・JSON の 413）と `= /.well-known/oauth-protected-resource/mcp`（1k）を足した。nginx.conf はイメージに焼き込まれるので、試験の環境は frontend を `up -d --build --no-deps frontend` で作り直す。SSE は 1 件で閉じるので proxy_buffering は既定のまま（長く開く流れを足すなら off が要る）。E2E は e2e/specs/integration/connector-public-origin-proxy.spec.ts
- 5.4：frontend/nginx.conf に `location ~ "^/connector-uploads/[0-9a-f-]{36}$"`（proxy_request_buffering off・11m・JSON の 413）を足した。受け口の早い拒否は `discardUnreadBody`（11MB・5 秒何も来ない・全体 30 秒で destroy。nginx の lingering の既定に合わせた）で読み捨ててから返す。socket.setTimeout(0) は呼ばない（keep-alive の待ちの上限が消えるため）。body-parser の誤りは req.complete で close と読み捨てを分ける。E2E の afterAll は docker exec で仮置きのファイルを消す（docker ps --filter publish=<API のポート>）
- 5.5：後始末は upload-slot.service.ts の `purgeExpiredUploadSlots`（UploadSlotService.purgeExpired）と upload-cleanup.job.ts（`connector-upload-cleanup`、毎時 40 分）。消す前に条件つきで FAILED にしてから消す（claim・受け取りの完了との競合を防ぐ）。保存先が無ければ実行のはじめに投げる（Bull の再試行の後に Sentry）。1 行ずつファイルを消せなければ行を残して成功を返す。統合の試験は表の全体が対象なので 2020 年の時刻で行を作る
- 6.1：`registerReceivedQuotationInputSchema` は received-quotation-tools.schemas.ts。変換をしないので、6.2 は同じファイルの 6.1 の節の冒頭の一覧の変換（空の文字の null 化・換算の組など）を行う。勧めは、検査を通った各行を画面の lineItemSchema.parse に通して変換を借りること。quantityRowKey などの文字の上限は文字の数（符号位置）で数える（2026-11-28 の利用者の判断。requirements 17・214 を直した）。ID は画面と同じ版 1〜5 の UUID。uploadSlotId は大文字も受けるが、SLOT_ID_PATTERN は小文字だけなので、6.3 で見つからない扱いになる（発行は小文字なので実害は無い）
- 6.2：register_received_quotation は received-quotation-tools.ts。変換は画面の lineItemsArraySchema・receivedQuotationLedgerFieldsSchema の safeParse を借りる（画面との比べは register-received-quotation.screen-parity.test.ts）。uploadSlotId は今は VALIDATION_FAILED で拒む塊があり、6.3 でこれを claim／release／consume に置き換える。二重登録の統合の試験は create に Buffer を添える包みを使うので、本当の経路は 6.3・6.4 で確かめる。未来の日時はサービスの acceptedAt と比べる
- 6.3：register_received_quotation は 変換 → claim（purpose は `RECEIVED_QUOTATION_UPLOAD_PURPOSE`）→ create に file を添える → 失敗で release／成功で consume の順。release・consume の失敗は logger.error だけに残し、元の結果を保つ。ReceivedQuotationToolDeps に必須の uploadSlotService を足した。7 では app.ts の受け口の deps の UploadSlotService を引き上げ、同じインスタンス（同じ prisma と保存先）を create_upload_slot・受け口・この操作に渡す
- 6.4：登録の途中の失敗の網羅は connector-register-received-quotation-failure.integration.test.ts（網羅の表は冒頭の注記）。claim は expiresAt を見ないので、やり直しは後始末の 1 時間まで通る（design どおり）。estimate-request の受領見積書のサービスは、格納先が書いた後に投げると uploaded.filePath が控えられずファイルが残りうる（estimate-request 14.8 の課題として申し送り）
- 7：操作の表は backend/src/connector/tools/connector-tools.ts の `createConnectorTools(deps)`（design の TOOL_DEFINITIONS を、依存を受ける関数にした。読み取り 9 件・書き込み 2 件の順）。app.ts で組み、UploadSlotService は 1 つのインスタンスを tools と upload に渡す。ReceivedQuotationService は `createLazyReceivedQuotationService` で呼ぶたびに保存先を解決する。ConnectorGuard は起動時に `getSharedConnectorGuard()` で 1 回作る（要求ごとの状態は持たない）
- 8：監査ログの経路は `createAuditLogRoutes({resolveExternalAppName})`（audit-log.routes.ts）。一覧（GET /）だけで metadata.externalAppName を添え、/export には添えない。識別子は externalClientId、無ければ clientId。frontend の AuditLogAction には RECEIVED_QUOTATION_* など業務の種別の表示名が無く、画面の種別の欄はコードのまま出る（既存の欠け。別の課題として申し送り）
- 9.1：/mcp の全体の統合の試験は connector-mcp-full-flow.integration.test.ts（11 の操作 × 4 つの場合 × 2 つの接続、急増の検知、失敗の注入、要求の数）。試験のデータと clientId は流すたびの RUN の印を持つ（同じファイルを並行して流すと、固定の clientId では先に終わった方の後片付けがもう一方のトークンを 401 にした）。急増の検知は setSharedSecurityAnomalyMonitor で閾値と通知の受け手だけを差し替える
- 9.2：E2E の手助けは e2e/helpers/connector-mcp.ts（postMcp・mcpListTools・mcpCallTool(Raw)・toolResultJson・putConnectorUpload・createUploadSlotFixture・removeStagedUploadFiles。トークンは oauth-consent-flow の connectViaConsent）。9.3〜9.7 はこれを使う。権限と閲覧範囲の変更は画面の API（ロールの権限の付け外し・PUT /api/projects/:id）で行い、キャッシュはその API が消す。管理者は担当者に指定できない。期限切れのトークンは OAuthStoreRecord の expires_at と本文の exp の両方を過去にする。3.3 の spec の手元の send はまだ手助けにまとめていない
- 9.3：get_project は estimate_request:read が無ければ counts から receivedQuotations を省く（2026-11-28 の利用者の判断。ConnectorGuard.hasPermission は記録も観測もしない）。詳細画面の件数は GET /api/projects/:id/detail-summary（project:read で読める。related-counts は削除の確認用で project:delete が要る）。監査ログの画面は PERMISSION_CHECK_FAILED で絞れないので、新しい順の 20 件から実行者と対象で行を引く。タスク 8 の画面を見る E2E の前に、試験の環境の frontend を作り直す
- 9.4：監査ログの画面は connector_original_image_urls の記録に「期限: 900 秒」を出す（frontend の audit-log-actions.ts の定数。backend の ORIGINAL_URL_EXPIRES_IN_SECONDS とのずれは E2E が結果の expiresInSeconds と画面の値を突き合わせて見張る）。ローカルの保存先はファイルごとに <key>.meta.json を書くので、E2E の後片付けは本体と .meta.json を消し、作った調査のディレクトリを rmdir する（annotated-thumbnails は共有なので自分のキーだけ）
- 9.5：入力の誤りは SDK の `Input validation error: Invalid arguments for tool <名>: <欄>: <理由>` の文で返り、E2E はこれを丸ごと比べる（SDK を上げて文が変わると赤になる）。画面の GET /api/quotations/:id は削除された見積依頼の配下も 200 で返す（estimate-request の欠け。申し送り）ので、その場合だけ画面と比べない。画面の似た単価 API は知らない欄を読み捨てる
- 9.6：発行の結果に用途の欄は置かない（tasks の 9.6 の文を直した）。監査ログの画面は CONNECTOR_UPLOAD_ISSUED の記録に metadata.expiresAt を ja-JP の日時で「期限」として出す（E2E のブラウザは timezoneId を Asia/Tokyo に固定して比べる）。9.10 は受け口の PUT では起こせない（PUT は利用者を見ない）ので、同僚の登録で確かめる。R2_PUBLIC_URL を設定すると仮置きのキーが公開の URL で読める恐れがあり、本番の起動時の検査は未実装（申し送り）
- 9.7：受領見積書の画面は原本の指紋を文字で出さない（frontend に fileSha256 の表示が無い）。要件 10.7・10.8 は画面の表示を求めていないので、E2E は一覧の画面が受け取った応答の fileSha256 と、編集のフォームが開く原本の SHA-256 で確かめる。design 904 行と tasks 9.7 の「画面に指紋が出る」の文は 9.8 で揃えるかを利用者に諮る
- 9.8：関門の見出しの上限（機能名を欠く 1980 件）を超えないよう、connector の試験とコードの見出しは `Requirements (claude-connector):` の形で書く。pre-push の backend の coverage:check（≤30% で失敗）に合わせ、connector の部品は単体の試験でも 80% 以上にする（2026-11-29 の利用者の判断。vitest の除外に足さない）。実測の記録で「N 行」と書くと check:design-code-refs が行番号と読むので「N 件」と書く。spec が増えたら MINIMUM_DESIGN_DOCUMENTS と design-documents-scanned を同じ差分で上げる。https を求める条件は NODE_ENV が development・test 以外（未設定を含む）で、注釈・誤りの文言・design を揃えた（2026-11-29 の利用者の判断）
- 9.9：2026-11-29 に staging（develop の 9aa963dc）で利用者が Claude にコネクタを追加して確かめた。staging の Backend-Staging に `OAUTH_*` の 6 つを足して窓口を載せ、9.9 の後も残す（利用者の判断）。戻り先は `https://claude.ai/api/mcp/auth_callback`、送り方は `client_secret_post`。接続には利用者のロールに `external_app:connect` が要り、一般の `user` ロールへはユーザー管理の画面の「権限」タブで足した（メニューの「ロール管理」は仮の画面）。結果は次のとおり
  - 発見：Claude は `POST /mcp` の 401 の後に `/.well-known/oauth-protected-resource/mcp` を読み、認可・2FA・同意を経て接続した
  - Origin：`/mcp` は 200（通知は 202）で通り、403 は無かった。要求は UA `Claude-User`、送信元は 160.79.106.x
  - 画像：調査写真は image の塊で Claude に届き、Claude が中身を読み、画面にも写真として出た
  - 15 万文字：写真 6 枚を 1 回で頼むと、画像も数える上限で 3 枚に詰めて続きを返し、Claude は 2 回目で残りを取った。エラーとして扱わなかった
  - step-up：読み取りだけの接続で create_upload_slot を呼ぶと HTTP 403 を返し、「権限チェック失敗（scope:write）」が残った。Claude は同意の画面を自動で開かず、コネクタの設定からつなぎ直すよう利用者に案内した。つなぎ直しは「接続の置き換え（REPLACED）」と `read write` の同意で残り、その後の発行は成功した
  - 429：`EXTERNAL_APP_RATE_LIMIT_MAX` を一時的に 3 にした。同時の 5 件はすべて 429 になり、Claude は約 1 分待ってから 1 件ずつ取り直して答えを返し、上限に当たったことを利用者に伝えた。確かめの後に変数を消して再配備し、既定の 120 に戻した（変数を消すだけでは再配備が始まらない）
  - 出力の記録：普段の作業 1 回分（案件の一覧、写真のある調査を探す、写真 2 枚、写真 6 枚）で 8 件（案件の一覧 1、現場調査の一覧 3、現場調査の詳細 1、調査写真 3）。約 6 分の間で、同じ秒に最も多くて 3 件（Claude が並べて呼ぶ）。急増の閾値の既定は 1 時間に 50 件
  - 長い要求：`POST /mcp` に 142 秒前後のものが 2 件、17〜21 秒のものが 3 件あった。どれも 200 で、出力の記録とエラーのログが無い。SDK は `subscriptions/listen` の要求を SSE の流れとして要求の signal が切れるまで開いておくので、Claude が開いた通知の流れが Claude の側で閉じられるまで続いたものと見る（ログに JSON-RPC の method が無く、断定はしていない）。操作の結果の遅れではない
  - 利用者の判断（2026-11-29）：step-up の実測の挙動は design に書き足す。急増の閾値は既定の 50 件のまま。長い要求は記録だけで閉じる
