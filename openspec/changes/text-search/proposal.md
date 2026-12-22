# Proposal

## Why

検索の文字列の語 (`会議`・`"空白を含む語"`) は、今は何にも一致せず「まだ使えません」と出る。nomie の検索を使えるものにする ([5]) には、語で本文を探せる必要がある。
語の読み方は change `query-words` (2026-12-22) で固めたので、語を使えるようにしても、残っている文字列の意味は変わらない。

対応する backlog: `document/backlog.md` の [5] の「本文の検索 (語で探す) と、その索引の提供者」。決まっていること:

- 索引は FTS5 の trigram で、3 文字に満たない語は LIKE で引く (2026-12-16 のナンさんの方針。backlog [5] に数)
- 語の数に上限を置かず、多いときは画面が警告を出す (2026-12-22 のナンさんの返事)

## What Changes

- tsutil の全文索引 (tsutil の change `full-text-index`) を使う、本文の索引の提供者 `text` を足す。レコードの本文を NFKC と小文字にそろえて持つ
- 検索の実行器の条件に、部分一致 (`contains`) を足す。全文索引のある列で 3 文字以上の語は FTS5 の `MATCH`、それ以外は `LIKE` で引く
- message は consume の中で、表示する版の本文を `text` に書く (投稿・編集で書き直し、削除で消す)。`text` を宣言するので、既存のワークスペースは開いたときに message を 1 回作り直す
- 検索の文字列の語を `text` の部分一致の条件にする (「まだ使えません」を出さなくなる)
- timeline は、3 文字に満たない語 (索引で引けず全件を読む語) が閾値 (3) 以上なら、検索に時間がかかりうることを知らせる。
  change `query-words` の「すべての語を数えて 5 以上」から数え方を変える (design のユーザーが判断する点の 2)

## Capabilities

### New Capabilities

- `builtin-text`: レコードの本文の索引の提供者と、その部分一致の条件

### Modified Capabilities

- `search-executor`: 条件の演算子に部分一致を足す
- `builtin-message`: 表示する版の本文を `text` に書く
- `query-language`: 語を `text` の条件にする
- `message-timeline`: 語が使えるようになり、語の多い検索で警告を出す

## Impact

- コード: `client-core/src/plugin/builtin/text/` (新規)、`client-core/src/search.ts`・`plugin/type.ts`、`plugin/builtin/message/index.ts`、`query-language.ts`、`client-web/src/ui/chat/TimelineScreen.vue`
- 依存: tsutil の change `full-text-index` (`setFullTextIndex`・`fullTextIndexName`・`dropTable`)
- 保存するデータ: ワークスペース DB に `text_records` と、その全文索引の仮想表・トリガーが増える (ログから作り直せる派生のデータ)。message の形式が変わり、開いたときに作り直す
- 実行環境: FTS5 の trigram が要る (node:sqlite と sqlite-wasm は確かめた。ネイティブ版の SQLite は確かめていない)
