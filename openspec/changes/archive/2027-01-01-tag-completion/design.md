# Design

## ユーザーが判断する点

戻せない判断はない (operation の形式・表・URL の意味を変えない。候補の出し方はすべて画面と core の読み方で、いつでも変えられる)。

確かめていない前提に乗る判断:

1. 候補の速さは node:sqlite と Node の sqlite-wasm (メモリ) で測る (tasks 1.1)。OPFS と moto g24 では測っていない。タグが数千を超えて遅ければ、そろえた形を派生データとして持つ形に変える (Decision 1)
2. 候補つきの入力欄は、変換中の文字も候補に使う (Decision 2)。Android のキーボードは英字も語ごとに変換中として送るので、そうしないと語を確定するまで候補が出ない見込み (実機では確かめていない)

戻せる判断 (暫定で決めたもの):

- 候補の並べ方: 名前か表示名の前方一致 → 部分一致、それぞれ付いている record の多い順 → 名前の順。最大 8 件
- そろえ方: 入力を `normalizeTagName` (大文字・小文字、全角・半角、空白は `-`) のあと本文の検索と同じ `normalizeWord` (ひらがな → カタカナ) にし、タグの名前と表示名も同じにしてから比べる
- 入力が空のとき (`#` だけ) は、よく使うタグを出す。何も打っていない入力欄には出さない
- 既定では何も選んでいない。Enter は選んでいるときだけ候補を確定し、選んでいなければ今までどおり打った文字を確定する (打った名前が既存のタグの先頭と同じでも、新しいタグを作れる)
- Tab では確定しない (フォーカスを次へ移す、今までどおり)
- 検索欄で候補を選んでも検索はしない (続けて別の条件を打てるように)。Enter で検索する
- 検索欄の `-#` (除外) の後には、まだ候補を出さない (今は読めない書き方。除外の change が意味を足すときに合わせる)
- 規則の形でない名前のタグ (他の版の端末が作ったもの) は候補に出さない (選んでも検索の条件にも名前での付け足しにも使えない)
- 付いている数は、外した組を除く `tag_records` の行の数 (削除済みの message も数える)

いちばん自信の無い点: 候補を出すたびにタグの表を全部読む (Decision 1)。タグの数が数万になると 1 回の入力ごとの読みが重くなりうる。

## Decisions

### Decision 1: 候補は tag の core で、タグの表を読んで JavaScript で比べる

tag の core に `suggestTags(input: string, excludedNames: string[], limit: number): Promise<TagSuggestion[]>` を置く (`TagSuggestion` = `Tag` と `count`)。
タグの表の行をすべて読み、規則の形の名前 (`isValidTagName`) のタグだけを、名前と表示名をそろえて比べる。一致したタグの付いている数を `tag_records` から数え
(一致が 500 個までは `tag_id IN (...) AND attached = 1` を `GROUP BY`、それより多ければ表全体を `GROUP BY`。1 つの文の値の上限 32766 を超えないように)、並べて `limit` 件を返す。
そろえた形は、元の文字列をキーにした Map に覚える (そろえ方は文字列だけで決まるので、覚えても結果は変わらない。5 万個を超えたら捨てて覚え直す)。
打鍵ごとの呼び出しは、画面の側で 1 つずつにする (Decision 4)。公開面の core は `exclusive` の中で読むので、並べると投稿と受信の適用を待たせるため。

- 比べた案 A: そろえた名前と表示名を tags の表の列に持つ (saveTag・initDisplayName・rename の consume で書く)。表の形式が変わり、今のワークスペースは開くときにログから作り直す (db-format・table-rebuild)。
  そろえ方は Unicode の版で変わりうるので、端末ごとの派生データになり、収束のテストの固定 (convergence.json) にも入る。速さの問題が出る前に形式と固定を増やすことになる
- 比べた案 B: 名前の前方一致だけ SQL で引く (`id` の範囲で主キーの索引が効く)。表示名 (rename で名前と離れうる) と、かなのそろえ方は SQL で書けない
- 測った時間 (`test/src/script/tag-suggest-bench.ts`。この開発機、Node のメモリ上の DB、2 回目以降の中央値。OPFS と実機は含まない):
  - タグ 1,000 個・付け外しの組 2 万: node:sqlite 4〜16 ms、sqlite-wasm 9〜20 ms (多く一致する 1 文字や空の入力が遅い方)
  - タグ 1 万個・組 10 万: node:sqlite 38〜127 ms、sqlite-wasm 86〜175 ms。表の読み方 (`select`) は列の変換が重いので、要る列だけを SQL で読む。残りは、一致が多いときの付いている数の数え上げ
- 前提: タグの数は record より桁違いに少ない (数百〜数千)
- 考え直す条件: 手元のタグが数千を超えて、打つと候補が遅れて見えるとき (案 A か、派生データの表。そろえた名前の前方一致を索引で引き、数は付け外しの consume で持つ)

### Decision 2: 候補つきの入力欄は vueutil の `UiComboBox`

ユーザーの決まり (汎用の画面の部品は vueutil) に従い、`src/components/combo-box/UiComboBox.vue` を足す。nomie の概念 (タグ) は持たない。

- 受け取るもの: `options` (`{ key, label, detail? }` の配列。候補の出し入れは使う側が決める)、`placement` (`bottom` / `top`。一覧を欄の下に出すか上に出すか)、UiTextField と同じ `label`・`type`・`placeholder`・`readonly`・`disabled`、`v-model` (文字列)、`v-model:caret` (caret の位置)
- `v-model` は変換中の文字も入れる (input の出来事ごとに値を出す。Vue の v-model は変換の確定まで値を出さない)。そのため input 要素は UiTextField を使わずに部品の中に書く (見た目は UiTextField と同じ)
- `caret` は input・keyup・click・focus・select の出来事で読み直す。使う側が値を変えたら、描いた後で caret をそこへ動かす
- 出すもの: `select` (選んだ候補の `key`)、`keydown` (部品が使わなかった鍵だけ。使う側の Enter の確定と重ならないように、`keydown` を emits に宣言して、input の既定の受け渡しから外す)
- 開くのは、欄にフォーカスがあり、候補が 1 つ以上あり、Esc で閉じていないとき。文字を打つと Esc の閉じを解く。候補が替わったら選びを外す
- 鍵: ↓↑ で選びを動かす (端で回る)、修飾キーの無い Enter を選んでいるときに押すと確定、開いているときの Esc で閉じる。変換中 (`isComposing` か `keyCode` 229) の鍵は使わない。
  使った鍵は既定の動作を止める (`preventDefault`。form の中の Enter の送信、search の欄の Esc の消去、↑↓ の caret の移動を起こさない)。Ctrl+Enter などは使わずに渡す
- 押して確定する (候補の `mousedown` の既定を止めて、欄のフォーカスを保つ)
- ARIA: input に `role="combobox"`・`aria-autocomplete="list"`・`aria-expanded`・`aria-controls`・`aria-activedescendant`、一覧に `role="listbox"`、候補に `role="option"`・`aria-selected`
- 一覧は欄を包む要素に対する絶対配置 (popover は使わない。DOM のテストの happy-dom が popover を持たないため。UiMenu は popover と anchor 配置を使っており、WebKitGTK での対応はどちらも確かめていない)。
  外側の要素が `overflow` で切ると、一覧は切れるかスクロールの中に入る (Tauri のタブの `.tab-pane` は `overflow: auto`。web 版の browser-check はタブの外枠を通らない)

### Decision 3: 検索欄の `#` の語は client-core の `query-language.ts`

`findTagTokenAt(text, caret)` を `query-language.ts` に置き、字句の分け方と同じ定義 (半角にする関数・引用符・境) を使う。
caret の前までを字句の分け方と同じ読み方で進め (引用符は値の先頭でだけ囲みの始まり。`#`・`@名前:` の直後と、語の先頭)、caret を含む語が `#` (全角の `＃` も) で始まれば、語の範囲と、`#` から caret までの値 (囲みの引用符を外し、`\` の逃がしを戻したもの) を返す。
語の終わりは、囲まない値なら次の境 (空白か `)`)、閉じた囲みなら閉じの引用符の後ろ、閉じていない囲みなら caret (後ろを消さない)。`-` で始まる語には候補を出さない (今は `reserved` のエラー)。
`completeTagToken(text, token, name)` は、語を `#` + `formatQuery` の形の名前 (要るときは `"` で囲む) に置き換え、後ろが空白でなければ空白を 1 つ足し、置き換えた後の caret の位置を返す。

- 比べた案: `tokenize` そのものに途中の文字列を読ませる。`tokenize` は読めない文字列で例外を投げ、caret より後ろの読めない部分でも失敗する。補完は読めない途中の文字列でも caret の周りだけを見たいので、同じファイルに、同じ定義を使う読み方を別に書く
- 守る仕組み: 読める文字列の各位置で、`findTagTokenAt` の語の範囲が `parseQuery` の字句 (タグの条件) の範囲と一致することをテストで確かめる (`don't #to`・`#'Foo Bar'`・`@type:"a b" #x` などを含む)。置き換えた文字列を `parseQuery` で解き、置き換えた語がそのタグの条件になることも確かめる

### Decision 4: 画面

- 候補を引く composable `useTagSuggestions(suggest, input, excluded)` を `client-web/src/ui/chat/use-tag-suggestions.ts` に置く。`input` が null なら候補を空にし、そうでなければ `suggest` を呼ぶ。
  呼んでいる間に入力が変わったら、返ってから最新の入力で 1 回だけ呼び直す (並べない)。最新の入力の結果だけを使う。失敗したら候補を空にする
- 投稿欄: `input` はタグの入力欄の文字列 (空白だけなら null)、除くのは並んだタグの名前。選ぶと、入力欄をその名前にして確定する (手元の表示名で並ぶ)。一覧は欄の上に出す (投稿欄は画面の下にある)
- note: `input` はタグの入力欄、除くのは付いているタグの名前。選ぶとそのタグを付ける
- 検索欄: `input` は caret の語が `#` で始まるときのその値、それ以外は null。選ぶと語を置き換え、caret を置き換えた後ろに移す
- 候補は `#表示名` と付いている数を出す

## Risks / Trade-offs

- 候補は入力が変わったときだけ引き直す。開いている間に別の端末からタグが届いても、次に打つまで一覧は変わらない
- 変換中の文字で候補を引く。ローマ字で打っている途中 (`ta` → `た`) でも候補が入れ替わる
- 検索欄の候補は `#` の語だけ。`@type:` の補完 (backlog の「`@` の後の名前」) は作らない
- 守る仕組み: tag の `suggestTags` のテスト (一致の順・そろえ方・除く名前・上限・数)、`query-completion.spec.ts` (parseQuery で解き直す)、`UiComboBox` のブラウザのテストと story (VRT)、
  DOM のテスト (投稿欄・note・検索欄で候補を選ぶ)、browser-check に投稿欄の補完の場面を足す
