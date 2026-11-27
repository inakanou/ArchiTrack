# Requirements Document

## Project Description (Input)
**誰が困っているか**：ArchiTrack の利用者（現場調査→BIM→図面→数量→見積の作業を Claude Desktop に指示して進める担当者）と、Claude からの操作にも権限・閲覧範囲・監査を効かせたいシステム管理者。

**現状**：ArchiTrack への登録と ArchiTrack からの取り込みは、手作業のファイルの上げ下げになっている（調査写真・注釈・コメントの取り込み、過去単価の参照、業者見積の台帳への登録）。外部アプリの認可（OAuth 2.1）は user-authentication の拡張で develop に入った（#942）。運用者が許可した事前登録の client ID と secret で接続し、範囲は「読み取り」と「書き込み」、アクセストークンは 15 分。ただし、トークンで呼べる MCP の窓口と操作はまだ無い（user-authentication 要件46 の対象外）。

**何を変えるか（第 1 段）**：Claude Desktop に登録したリモート MCP コネクタから、利用者が自分の権限・閲覧範囲の中で次の操作をできるようにする。Claude 経由の操作は監査ログに「Claude 経由」として残し、出力に当たる操作は出力記録を残す。
- 読み取り：案件の一覧と詳細、現場調査と調査写真（注釈付き）・コメント、似た過去単価の検索
- 書き込み：業者見積の受領見積（台帳）への構造化した登録と原本の添付。原本の指紋（fileSha256）と見積の区別で二重登録を知らせ、409 で同じ案件の中の既存の ID を返す。読取の確認の経路 `ARCHIBENCH` で確認済みとして受ける
- 大きなデータの受け渡し：期限付き・1 回限りのアップロード先の発行と受け取り（HTTPS だけ・期限は数分・1 回だけ・上げるだけ・大きさの上限・ArchiTrack が計算した SHA-256 を返す。2026-11-17 の決定）
- 調査写真を PC 側で取得するための期限付き URL の発行

**前提と取り決め**：
- 詳しくは `.kiro/specs/claude-connector/brief.md` と roadmap の「2026-11-08」「2026-11-17」「2026-11-27」の決定を参照する
- brief の「CIMD を優先し DCR も受ける」は、user-authentication 要件46.6（許可の一覧に無いアプリの登録を拒否、事前登録の client）で置き換わった
- 数量表の行のキー（quantityRowKey）は `<分類キー>|<GlobalId>|<区別>` の形で、中身を解かず完全一致で比べ、上限は 1000 字（UTF-16）とする
- 第 2 段（提出版の取り込み、見積の反映）は submission-intake の後に行い、本段の対象外とする

## Requirements
<!-- Will be generated in /kiro-spec-requirements phase -->
