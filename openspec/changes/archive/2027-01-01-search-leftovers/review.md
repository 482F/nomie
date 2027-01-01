# Review

## 結論

直してから進める。前の点検の指摘 (合計の上限・タグと file の件・tsutil の文書・判定の 2 か所・ネイティブ・ハングル・二重の除外) は、おおむね直っている。ただ、新しく足した「同じ組は 1 回だけ数える」のせいで、Decision 4 と spec の「語彙から読む出現は合わせて 5000 まで」が、同じ短い語を並べると破れる (200 個で 1 回の文が約 0.4 秒。実測)。
また、`-(-a)` の扱いが Decision 1 の中で食い違っており、このままでは実装が design に無い判断をすることになる。検索の文字列の型 `Query` をユーザプラグインに公開していることにも、design は触れていない。

## 指摘

### 同じ (列, 値) を 1 回だけ数えるので、同じ短い語を並べると、最後の SELECT が語彙を組の数だけ読み直し、上限が効かない

- 根拠:
  - design.md の Decision 4 は「木の中の 1〜2 文字の値 (列と値の組。同じ組は 1 回) を…数える」とし、「最後の SELECT で語彙から読む出現は 5000 までになる」と書く。
    specs/search-executor/spec.md の「部分一致の条件」も「1 回の検索で語彙の表から読む出現が合わせて 5000 を超えないように」を SHALL にしている
  - ところが `buildSearchSql` (`client-core/src/search.ts` の HEAD 版の `element`・`node`) は、葉ごとに副問い合わせを書く。同じ値の葉が 200 個あれば、同じ語彙の副問い合わせも 200 個になる
  - `/tmp/crit2/dup.mjs` (node:sqlite 3.50.4、8 万行、この change の DDL。出現がちょうど 5000 の 1 文字 `Z`) で、
    `t.rowid IN (SELECT doc FROM <語彙> WHERE term >= 'Z' AND term <= …)` を AND で 1・50・200 個並べた文は、5.2 ms・106 ms・433 ms。SQLite は同じ副問い合わせをまとめない
  - 条件は 200 個まで書ける (`maxQueryTerms`)。`Z Z Z …` や `-(Z or Z …)` は、どれも 1 つの組として 5000 と数えられ、語彙で引く側に入る
- 確かさ: 確かめた (node:sqlite。sqlite-wasm と OPFS ではもっと遅いと推測)
- 放置した場合: 前の点検で直したはずの「1 回の exclusive が投稿と同期を長く止めない」(design の Goals、text-search で承認された性質) が、同じ語を並べた `q` 1 つで破れ、spec の SHALL も実装が満たせない。
  直し方: 数えるのを葉ごと (同じ組も出るたび) にするか、同じ組の副問い合わせを文の中で 1 つにする

### `-(-a)` の扱いが Decision 1 の中で食い違い、`formatQuery` の括弧の規則では往復できない

- 根拠:
  - design.md の Decision 1 は「`parseQuery` は not の子に not を作らない (`--` はエラー。括弧を挟めば `-(-a)` は書ける)」と書く。
    今の `parseOperand` (`client-core/src/query-language.ts` の HEAD 版 324〜349 行) は、括弧の中身をそのまま返し、括弧の節を作らない (`(a)` は `a`)。
    なので `-(-a)` を「書ける」ようにすると、解いた結果は not の子が not になる (「作らない」と矛盾する)。作らないなら、`-(-a)` を `a` に縮めるか、エラーにするしかないが、どちらとも書いていない
  - Decision 5 は「`-(-b)` の `b` は一致の側なので強調する」とし、not の中の not がある前提で書いている
  - Decision 1 の `formatQuery` は「子が and / or なら括弧で囲む」だけなので、not の中の not は `--a` になり、解くとエラーになる。今の `formatQuery` は作った文字列を解き直して比べ、違えば例外を投げるので、解いた結果の条件を文字列に戻せない。
    spec の「条件から文字列を作る」は、例外にしてよいのを「解いた結果に現れない形」に限っている
- 確かさ: 確かめた (文書とコードを読んだ。新しいコードは見ていない)
- 放置した場合: 実装が「縮める・エラーにする・括弧で囲む」のどれかを design に無いまま選ぶことになる (ルートの CLAUDE.md の「実装の途中で止める」の条件)。
  選び方で URL に残る文字列の意味 (`-(-a)` が書けるか) が変わる。直し方: 3 つのどれかを Decision 1 に書き、spec の「往復」か「除外の書けない形」のシナリオに `-(-a)` を入れる

### 検索の文字列の型 `Query` と `parseQuery`・`formatQuery`・`toSearchTree` はユーザプラグインの口に出ているのに、design が not の追加の影響に触れていない

- 根拠:
  - `client-web/src/ui/plugin-api.ts:37-46` は `formatQuery`・`isSameQuery`・`parseQuery`・`toSearchTree` と型 `Query`・`QueryTerm` を再 export する (ユーザプラグインが読む共有のモジュール)
  - Decision 1 は `Query` に `{ not: Query }` を足す。今の `Query` は「`'connection' in q` でなければ `QueryTerm` (`kind` を持つ)」の 2 択で、この形で条件をたどるプラグインは、not の節を `kind` の無い語として扱う
  - architecture.md の「ユーザのプラグイン」の守る仕組みは、入口の名前の固定のテストだけで (`test/src/client-web/user-plugins/api.spec.ts`)、型の形の変化は見ない。design の Non-Goals は強調の部品を口に出さないことにしか触れていない
- 確かさ: 口に出ていることは確かめた。既存のユーザプラグイン (482f/nomie-plugins の music など) が `Query` をたどるかは確かめていない (そのリポジトリが手元に無い)
- 放置した場合: 条件をたどるプラグインが `-` を含む `q` で誤るか落ちても、どの検査も知らせない。apiVersion を上げるかの判断 (01-01 に 3 に上げたばかり) が、ユーザーに見えないまま決まる

### 強調の関数は `Intl.Segmenter` を使うが、Android の本体 (QuickJS) には `Intl` が無く、client-core に置くのに本体で呼ばないことを守る仕組みが無い

- 根拠: nixpkgs の quickjs (2026-06-04) で `typeof Intl` は `undefined`。design の Decision 5 は `findHighlightRanges` を client-core の `text-highlight.ts` に置き (「画面の側も使う」)、書記素のかたまりを `Intl.Segmenter` で求める。
  client-core の試験は Node で走り、Node には `Intl.Segmenter` があるので、本体の側で呼ぶコードを足しても試験は通る
- 確かさ: QuickJS に `Intl` が無いことは確かめた (rquickjs 0.15 の同梱の実装と同じかは確かめていない)。今の design が本体の側で呼ばないことは読んだ。将来呼ばれるかは推測
- 放置した場合: 後で本体の側 (検索の結果の抜き出しなど) から呼ぶと、Android だけで落ちる。直し方: design に「画面の側だけで呼ぶ」ことと、守る仕組みが無いこと (または lint で本体の側の import を拒むこと) を書く

## ユーザーが判断すべきなのに、design に載っていない点

- `-(-a)` を書けるか、書けるなら何を意味するか (URL に残る文字列の意味。上の 2 つ目の指摘)
- ユーザプラグインの口の `Query` に not が足されることを、apiVersion を上げる変化とするか (上の 3 つ目の指摘)

## 確かめられなかったこと

- Android の裏での定期の実行 (`data_folder::run_once` は上限の時間を受け取る) の中で、開くときの作り直しが終わらない場合の振る舞い。作り直しは途中で止まると次に始めからやり直すので、遅い実機で上限を超え続けると、裏の実行のたびにやり直す可能性がある (推測。moto g24 の計測の提案 (tasks 4.3) で分かる)
- 並行して進んでいる別の change (Markdown の描画・送り手の画面・チャンネル) が、同じ message-timeline の「timeline の各件」を MODIFIED で書き換えるか (この作業ディレクトリに無い。同じ要件を別々に全文で書き換えると、後から archive した方が前の変更を消す。推測)
- ユーザプラグインに、`text` を宣言するものや自分の表に全文索引を持つものが music のほかにあるか
- sqlite-wasm (OPFS) と SQLCipher での、数える時間と語彙で引く時間 (上限 5000 の妥当さ)
- 確かめたこと: `SQL_RUST=1` (SQLCipher 3.46.1) で `text-search.spec.ts`・`search.spec.ts` が 67 件とも通った (tsutil の新しい DDL で)。
  SQLCipher 3.46.1 で、削除と書き換えの後も語彙の表の範囲の結果が `instr` と一致した (`/tmp/crit2/rust2.ts`)。
  除外のシナリオの期待値 (`-#a` で m3 とタグ `a`・`b`) は、searchable に登録するのが message・tag・file だけであることと合う (`client-core/src/plugin/builtin/*/index.ts`)
