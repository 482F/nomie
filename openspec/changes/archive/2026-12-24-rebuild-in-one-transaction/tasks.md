# Tasks

## 1. 先に足すテスト

- [x] 1.1 `plugin-runtime.spec.ts` の「作り直しの replay」に、途中の operation の失敗 (例外・外部キーの違反・拒否・待ち) を混ぜて作り直すテストを足す。作り直しの直後の試し直しと、作り直しを待つ間の受信のテストも足す。確かめ方: 今のコードで通る

## 2. 実装

- [x] 2.1 `operation-log.ts` の `writer.transaction` が `savepoint` を渡す
- [x] 2.2 `plugin-runtime.ts` の `apply` から、受信と作り直しで共通の `tryConsume` を分け、`rebuild` の手順 2〜4 を 1 つのトランザクションにし、`broken` を確定の後に出す。
      確かめ方: 1.1 と、作り直し・収束のテストが通る
- [x] 2.3 `setStatus` が、状態が変わらなければ行を書かないようにする。確かめ方: 待ったままの operation の `retryUnapplied` で `total_changes()` が変わらないテスト
- [x] 2.4 確定の失敗、1 件の変更を取り消せないとき、SQLite がトランザクションごと取り消したとき、確定の回数、全文索引に書いた後の失敗 (2 つのエンジン) のテストを足す。確かめ方: design の変異 8 つで落ちる

## 3. 確かめる

- [x] 3.1 `pnpm run check` を通し、`node test/src/script/mutate.ts` の代わりに (1 回 60 秒の打ち切りに全テストが収まらない)、変えた行の変異を関係する spec で回す
- [x] 3.2 client-web の browser-check を通し、「1000 件の message を持つワークスペースの作り直しの時間」の前後の数を取る

## 4. 仕上げ

- [x] 4.1 `document/architecture.md` の「テーブルは作り直す」と `document/backlog.md` の [4]・[5] を今の状態に合わせ、受信と投稿の速さ (同じ原因、測った数、WAL の結果) と、開くときの作り直しの `broken` が誰にも届かないことを backlog に足す
- 3.2 の結果 (2026-12-24): 「timeline の at」だけが時々落ちる (4 回中 3 回)。変更前の client-core でも同じ箇所で落ちる (6 回中 3 回) ので、この change によるものではない。backlog に書いた。
  ほかの場面はすべて通る。作り直しを含むつなぐ処理は 53.9 秒から 2.4 秒
