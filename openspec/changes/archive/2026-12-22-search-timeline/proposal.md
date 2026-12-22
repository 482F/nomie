# Proposal

## Why

検索の実行器 (`search-executor`) と検索の文字列 (`query-language`) はできたが、画面からは使えない。timeline は message の `getTimeline` の仮置きで、`q` が `@type:messages` 以外なら「この検索はまだ使えません」と出す。
件に付いたタグは見えるが、押しても何も起きない。

対応する backlog: `document/backlog.md` の [5] の「結果の取り直しと見せ方、境に検索を載せること」「timeline を実行器に置き換える」「タグで絞り込むこと」。未決事項の決め方:

- 結果の取り直し: `watch` の読む関数の中で検索でき、読み込んだプラグインのどれかが変われば読み直す (design の Decision 2)
- 「新しい結果 N 件」: 新しく作らず、今の「新着 N 件」と範囲の読み直しを検索の結果にも使う。architecture.md の「検索の結果は並びを動かさず『新しい結果 N 件』を出す」を改める (design の「ユーザーが判断する点」)
- 各件を type で振り分けて描く: message 以外は「表示できない record」と出す (2026-11-14 に決定済み。thumbnail は別の change)

書き方の 5 点と、「次に timeline の置き換え、検索欄、タグを押す動きを作る」ことは 2026-12-22 にナンさんが承認した。

## What Changes

- 実行器の区切りに、新しい側へ読むこと (`after`)、範囲 (`from`・`to`)、古い側から取ること (`take`) を足す
- searchable の `query` に、1 件を指す `record(type, id)` を足す
- 画面と本体の境に検索を載せる (ハンドルの `search` と、`watch` の読む関数の中の `search`)
- message の core に、ID でまとめて読む `getMessages` を足し、timeline しか使わない `getTimelineRange` を消す
- timeline を、`q` の検索の結果で描く。読む形・追従・読み足し・`at` の振る舞いは変えない
- timeline の上に検索欄を置く。読めない文字列と、まだ使えない条件を知らせる
- 件のタグ (timeline と note) を押すと、そのタグの検索を開く

## Capabilities

### Modified Capabilities

- `search-executor`: 区切りの向きと範囲
- `builtin-searchable`: 1 件を指す検索条件
- `builtin-message`: ID でまとめて読む。範囲の読み取りを消す
- `change-notification`: 読む関数の中の検索と、その依存
- `workspace-handle`: ハンドルの検索
- `ui-plugin`: `useWatch` の読む関数の検索と、`useSearch`
- `message-note`: タグのリンク
- `message-timeline`: q の検索の結果を描く、検索欄、タグを押す、投稿欄を出す所

## Impact

- コード: `client-core/src/{search,watch,plugin-runtime,workspace}.ts`、`client-core/src/terminal-channel/`、builtin の searchable と message、`client-web/src/ui/{define-ui.ts,chat,note}`、eslint の画面に許す module の一覧
- 保存するデータと URL の形: 変えない。空の `q` の意味だけ、「まだ使えません」からすべての record の一覧になる (2026-11-14 に決定済み)
