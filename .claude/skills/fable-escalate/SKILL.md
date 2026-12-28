---
name: fable-escalate
description: Opus で2回やっても解けなかった難しい問題を Fable で解く。人が /fable-escalate で呼んだときだけ動く。
disable-model-invocation: true
context: fork
agent: general-purpose
model: fable
effort: medium
background: false
---

次の問題を解いてください。この作業は元の会話の履歴を見られないので、必要なファイルは自分で読んでください。

問題: $ARGUMENTS

進め方:
1. 関係するファイルとこれまでの失敗の原因を調べる。
2. 根本の原因を一文で書く。
3. 直し方を決めて実装し、テストで確かめる。
4. 最後に「原因」「変更したファイル」「確かめた方法」「残っている不安」を短く報告する。

推測で済ませた箇所は、推測だと明記してください。
