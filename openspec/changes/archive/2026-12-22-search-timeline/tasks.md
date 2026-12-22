# Tasks

検証はリポジトリのルートで `pnpm run check`。1 つのファイルだけなら `pnpm --filter @nomie/test exec vitest run <ファイル>`。

## 0. 前提を確かめる

- [x] 0.1 Decision 1 の区切りを `buildSearchSql` に入れ、`test/src/script/search-bench.ts` に範囲と新着の読み方を足して、node:sqlite と sqlite-wasm の両方で `--plans` を付けて回す。
      結果は design の「ユーザーが判断する点」の最後 (条件なしと type だけは索引の順に読める。最も多いタグの 3 回分は 0.13 秒ほど)
- [x] 0.2 設計の点検 (`review.md`) の指摘 7 件と、載っていない判断 2 点を反映する (タグの名前が規則に合わないとき・台の `ANALYZE`・message-note の差分・`getTimelineRange` を使う計測・使えない語だけの検索・
      受信が続く間の取り直し・文言の場所。「新しい結果 N 件」の撤回と、指せない名前のタグ)

## 1. 本体

- [x] 1.1 実行器の区切り (Decision 1)。確かめ: `test/src/client-core/search.spec.ts` に spec のシナリオと、乱数の区切りを配列の絞り込みと比べるテスト
- [x] 1.2 searchable の `record(type, id)`。確かめ: 同じファイルに spec のシナリオ
- [x] 1.3 message の `getMessages` を足し、`getTimelineRange` を消す。確かめ: `plugin/builtin/message.spec.ts`
- [x] 1.4 `watch` の読む関数に検索を渡す (Decision 2)。確かめ: `plugin-runtime.watch.spec.ts` に spec のシナリオ
- [x] 1.5 境の要求とハンドルの `search` (Decision 3)。確かめ: `terminal-channel.spec.ts` と `workspace.spec.ts` に spec のシナリオ

## 2. 画面

- [x] 2.1 `define-ui.ts` の `useWatch` と `useSearch`。確かめ: define-ui のテストと補完のテスト
- [x] 2.2 `use-timeline.ts` を検索で読む形にする (Decision 4)。確かめ: 今の `use-timeline.spec.ts` のシナリオが、`@type:messages` で変えずに通る (本文と件の引き方の書き換えだけ)。
      絞り込んだ検索での追従・読み足し・新着・`at`・タグを付けて途中に入る件・外して消える件・type の混ざる一覧を足す
- [x] 2.3 検索欄・エラーと知らせ・タグのリンク・投稿欄を出す所 (Decision 5)。確かめ: `timeline.dom.spec.ts` と `note.dom.spec.ts`
- [x] 2.4 確認用のページの `timeTimelineReads` を timeline と同じ検索の読み方に替え、message の一覧と、すべての件に付いたタグの検索の時間を、ブラウザの OPFS の上で測って design に書く
- [x] 2.5 browser-check に、検索欄で絞り込む・タグを押す・戻る・再読み込みの場面を足し、timeline と note の場面を通す

## 3. 仕上げ

- [x] 3.1 変えた client-core に変異テストを掛け、生き残りにテストを足すか理由を書く。
      関係するテストだけを走らせた (client-core の変えた行の 52 件と、`use-timeline.ts`・`anchor.ts` の変えた行の 68 件)。生き残りと理由:
  - `search.ts` の行の型の検査と throw、`plugin-runtime.ts` の `target`・`readable` の検査: 今回は字下げだけが変わった、起きないはずの状態の防御
  - `connect.ts` と `workspace.ts` の `assertOpen`: `workspace.spec.ts` の閉じた・閉じる途中のテストに検索を足した (`connect.ts` の側を外しても、本体が同じ失敗を返すので結果は変わらない)。
    `assertJsonArgs`: 失敗の位置を確かめるテストを足した
  - `await` を外す変異 (返す値が Promise のままなので結果は変わらない)
  - `use-timeline.ts` の、type で message だけを選ぶ所 (ほかの type の ID を `getMessages` に渡しても何も返らない) と、検索の後に無くなった message を除く所 (その変化で実行し直され、その結果は捨てられる)。
    削除済みの message の作成時刻を引く所 (ID の時刻との差が数ミリ秒なので、結果が変わらない)。`setFollowing` の境目の 1 件と `loadOlder` の範囲の端の選び方 (前からある条件で、今回は書き方だけが変わった)。
    `<type>/<id>` の形でない `at` と、一致する件の無い検索の `at` は、生き残りを見てテストを足した
- [x] 3.2 `document/architecture.md` (検索の実行器・変更の通知・検索の文字列・UI 側のプラグイン・ルーティング) と `document/backlog.md` の [5]、`CLAUDE.md` を直す
- [x] 3.3 `pnpm run check` と、変えたファイルの `prettier --check` と、browser-check の全体を通す
