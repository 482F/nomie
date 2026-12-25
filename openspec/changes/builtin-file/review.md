# Review

## 結論

このまま進めてよい。ラウンド 2 の 4 つの指摘はすべて直っている。直し方から新しく生じた重い問題は無い。残るのは、実装のときに表の定義でつまずく食い違いと、受け取る側の上限ちょうどのテストが無いことの 2 つで、どちらも軽い。

ラウンド 2 の指摘ごとの確認:

- 前の `add` が後から届いたとき: design の Decision 1 は `RebuildRequiredError` を投げて作り直すとし、spec に「前の add が後から届く」のシナリオがある。tasks の 1.2 の確かめ方に入っている。message の `post` の consumer (`client-core/src/plugin/builtin/message/index.ts:219-235`) と同じ形であることを確かめた。作り直しは状態を書き直す (`client-core/src/plugin-runtime.ts:159-170` の `replay` が、applied と ignored を含めて状態を書く) ので、applied だった `remove` が ignored になる場合も表と状態が揃う。後の `add` は何も書かない (組も付けない) としたので、ラウンド 2 で挙げた `createdAt` と負けた `add` の組の抜けも無くなった
- 4096 文字ちょうどのシナリオ: spec の「上限ちょうどのプレビュー」で足された (operator の側だけ。下の 2 つ目の指摘)
- 消したときに空にする列: design の Decision 1 は中身の列 (`name`・`mediaType`・`size`・`blob`・`preview`・`width`・`height`) をすべて空にし、spec のシナリオも同じ列を挙げる。`getFile` は `{ id, removed: true }` だけを返す
- lamport の限界: ユーザーが判断する点の 3 に足された。ignored を試し直さないことも、点の 2 に足された

## 指摘

### 消すと空にする列が、表の定義では null 可になっていない

- 根拠: design の Decision 1 の `files` の列は、null 可を `preview`・`width`・`height` にだけ付けている。同じ節の `remove` は `name`・`mediaType`・`size`・`blob` も空 (null) にする。tag の `format.json` を見ると、表の定義は `NOT NULL` を含めて固定ファイルに書かれる (`client-core/src/plugin/builtin/tag/format.json` の `tables`)
- 確かさ: 確かめた
- 放置した場合: 書かれた列の定義のまま実装すると、`remove` の consume が `NOT NULL` の違反で落ちる (broken)。実装のときに気づいて直すことになるだけで、表は作り直しで変えられる (`format-lock.spec.ts` は `UPDATE_FORMAT=1` で表の定義を上書きできる) ので、戻せない問題ではない。直し方は自明: 4 つの列にも null 可を付ける

### 受け取った operation の側で、上限ちょうど (4096 文字) を受け入れるテストが無い

- 根拠: spec の「上限ちょうどのプレビュー」は operator で `add` を呼ぶことだけを確かめる。受け取った operation については 4097 文字を拒む (「大きすぎるプレビューを拒む」) だけ。design の Decision 3 は、形の検査を 1 つの関数にして operator と allow の両方が使うと書くが、allow がその関数を使うことを守るのはテストだけになる
- 確かさ: 確かめた (spec と design の記述)
- 放置した場合: allow の側だけ上限が下がる変更 (例えば allow が別の書き方で検査する) が、どのテストにも落とされない。上限は戻せない形式の一部 (ユーザーが判断する点の 2)。直し方は自明: 「上限ちょうどのプレビュー」に、ほかの端末から受け取った 4096 文字の `add` が applied になることを足す

## ユーザーが判断すべきなのに、design に載っていない点

無い。

## 確かめられなかったこと

- ラウンド 2 で確かめられなかった「作り直しの途中に、使われなくなった中身の印が付くか」は、コードで次のことを確かめた: 印を付ける `sweep` が読む `sizes()` と、消す前の `confirmUnused` は、どちらも `pluginRuntime.inSequence` を通り (`client-core/src/blob/blob-references.ts:36-38, 92-115`)、`inSequence` は `exclusive` に入る (`plugin-runtime.ts:648-650`)。`exclusive` は始めに作り直しを待つプラグインを作り直してから処理を行う (`plugin-runtime.ts:120-124`)。そのため、作り直しの途中の空の `blobRefs` は読まれないと思われる。テストでは確かめていない (tasks の 1.4 で確かめる予定のまま)
- 推測: `remove` が先に適用された端末で 7 日が過ぎて中身が消えた後に前の `add` が届くと、作り直しで `remove` は ignored になるが、中身はその端末から消えている。keepAll が、まだ持っているほかの端末から取り直すと思われる。前の `add` が後から届くのは UUID の衝突か、小さい lamport を付ける端末のときだけ (ユーザーが判断する点の 3 の限界と同じ場合) なので、指摘にはしない
- テストは走らせていない (指示による)。tasks の 0.1 の測定と、ほかのブラウザ・実機の webview での出力は、測り直していない

## 対応 (書いた側)

- 指摘 1: `files` の中身の 7 列を null 可にした (design の Decision 1)
- 指摘 2: 「上限ちょうどのプレビュー」に、ほかの端末から受け取った 4096 文字の `add` が applied になることを足した
