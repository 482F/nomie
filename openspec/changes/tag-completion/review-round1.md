# Review

## 結論

直してから進める。Decision 1 は、比べた案を誤った前提 (列を足すと今のワークスペースが開けなくなる) で退けている。さらに、測る予定の規模 (1 万個のタグ) では、JavaScript でそろえるだけで考え直す条件 (10 ms) を超える。
UiComboBox が使う鍵の既定の動作 (form の送信、search の欄の Esc) を止めるかどうかが、design に書かれていない。止めないと、投稿欄で候補を選ぶと投稿が送られる。

## 指摘

### 1. Decision 1 が退けた案の理由が事実と違い、採った案は測る予定の規模で閾値を超える

- 根拠:
  - design.md Decision 1 は「表示名をそろえた列や索引を足すと表の形式が変わり、今のワークスペースが開けなくなる (db-format の照合)」としている。しかし openspec/specs/db-format/spec.md:95 と :168-176 (「プラグインと索引の提供者の記録の違いは作り直す」) と openspec/specs/table-rebuild/spec.md では、プラグインの表の形式が違うと開かずに止めるのではなく、ログから作り直す。開かずに止めるのは :82-88 の場合 (古い版の operation があるのに upcaster が無い、など) だけで、列を足すのはこれに当たらない。/root/work/tc/CLAUDE.md にも「テーブルは作り直せる」とある。
  - 1 万個の名前と 1 万個の表示名を `normalizeWord(normalizeTagName(...))` にかけて比べるだけで、この開発機で 1 回あたり 約 42 ms かかった (`node /tmp/bench-tc.ts`。5 回測って 41.6〜48.2 ms。DB の読みは含まない)。tasks 1.1 が測る規模で、すでに考え直す条件の 10 ms を超える。sqlite-wasm と moto g24 では測っていないが、もっと遅くなるはず。
  - CLAUDE.md の plugin-runtime の節にあるとおり、公開面の core は 1 回の呼び出しごとに operationLog の `exclusive` の中で動く。design には、打鍵ごとの呼び出しを間引く処理も、打ち切る処理も無い (Decision 4 は、後から呼んだ分の結果を使うだけ)。速く打つと、タグの表を全部読む処理が打鍵の数だけ `exclusive` の列に並び、その間は受信した operation の適用と投稿が待たされる。
  - 入力が空 (`#` だけ) のときは、すべてのタグが一致する。そのため `tag_id IN (...)` に全タグの ID が並ぶ。tsutil/src/sql-store/interface.ts:1600 で値の数の上限は 32766 なので、それより多いタグを持つワークスペースでは例外になり、候補が空になる。design のいちばん自信の無い点に挙がっている「数万」の規模では、重くなる前に失敗する。
- 確かさ: 作り直しの仕組みと 42 ms は確かめた。sqlite-wasm と実機の時間、および `exclusive` の列が詰まることは推測。
- 放置した場合: 実装は、測ったその場で自分の閾値を破る。退けた案 (そろえた列を持つ、または派生データとして持つ) は、誤った理由で比べられないままになる。直し方: 列の案を作り直しを前提に比べ直す。または、そろえた形を記憶に持ち、タグの表が変わったときだけ作り直す案と比べる。そのうえで、sqlite-wasm (browser-check の環境) でも測る。

### 2. 候補の確定に使う鍵の既定の動作を止めるかどうかが書かれていない (投稿欄では、選ぶと投稿が送られる)

- 根拠:
  - client-web/src/ui/chat/PostForm.vue では、タグの入力欄が `<form @submit.prevent="form.submit">` の中にある。今は onTagKeydown が Enter で `preventDefault` して、form の暗黙の送信 (submit のボタンがあるときの Enter) を止めている。
  - Decision 2 は、部品が使った鍵を `keydown` で渡さないとしている。そのため、候補を選んで Enter を押すと親の `preventDefault` が走らない。部品が止めなければ form が送られ、投稿欄では `form.submit` (投稿が送られる)、SearchBox.vue では検索が走る。後者は spec の「選んでも検索はしない」に反する。
  - SearchBox の欄は `type="search"` である。Chromium では、search の欄で Esc を押すと値が消える (既定の動作)。一覧を閉じる Esc を止めないと、検索の文字列が消える。
  - ↑↓ も、止めないと caret が動くことがある (macOS など)。検索欄では caret の位置の語が替わり、候補が消える。
  - happy-dom 21.0.4 の HTMLInputElement.js は、Enter での暗黙の送信を実装していない (submit のボタンの click でだけ `requestSubmit` する。lib/nodes/html-input-element/HTMLInputElement.js:1306-1312)。DOM のテストでは、この失敗は出ない。vueutil のブラウザのテストも、form の中に置かなければ出ない。
  - Ctrl+Enter (送る鍵) を、候補を選んでいるときに部品が確定に使うのか、親へ渡すのかも書かれていない。
- 確かさ: form と happy-dom については確かめた。Esc と ↑↓ のブラウザの既定の動作は推測 (ブラウザで確かめていない)。
- 放置した場合: 候補を Enter で選ぶと、タグを付けるつもりの投稿がその場で送られる。テストはそれを見つけない。直し方: 部品が使った鍵 (修飾キーの無い Enter・↑↓・開いているときの Esc) は部品が `preventDefault` すると Decision 2 に書く。vueutil のブラウザのテストで、form の中に置いて確かめる。

### 3. `query-completion.ts` は、検索の文字列の字句の規則をもう 1 か所に書くことになる。ずれを見るテストは、ずれを落とせない

- 根拠:
  - client-core/src/query-language.ts の先頭に「規則の定義はこの 1 か所」とある。Decision 3 が「同じものを使い」と書く `dash`・`quotes`・`toHalfWidth`・`isBoundary` は、どれも export されていない (query-language.ts:95, :101, :131, :151)。
  - 規則は「空白と括弧で区切り、引用符で囲んだ中の空白は区切りにしない」だけではない。`'` は値の先頭でだけ引用符で、途中では文字になる (query-language.ts:115-117。spec の query-language では `don't` は語、`#'Foo Bar'` はタグ)。引用符は `@名前:` の後にも来る。`(` は語の途中では区切りにならない。design の書き方どおりに、どの `'` も囲みの始まりとして扱うと、`don't #to` の `#to` が引用符の中に入り、候補が出ない。
  - 「守る仕組み」の、置き換えた文字列を `parseQuery` で解くテストは、置き換えの出力しか見ない。語を見つけそこねる (候補が出ない) ずれは落ちない。
  - 閉じていない引用符の中で caret が文字列の途中にあるとき、「語の範囲」は文字列の終わりまでになる (字句の規則では残りがすべて値)。置き換えると、caret より後ろの条件が消える。範囲の終わりが design に書かれていない。
- 確かさ: 規則と export されていないことは確かめた。`don't #to` の動きは、design の文面どおりに作った場合の推測。
- 放置した場合: query-language の規則を変えても、補完は古い規則のまま動き、テストは通る (1 つの判断が 2 か所に広がる)。直し方: 語を見つける処理を query-language.ts に置き、`tokenize` と同じ読みの関数 (引用符と境の判定) を共有する。読めない途中の文字列では、caret の前までを読む口にする。

### 4. `-#` の補完は、今は必ず読めない文字列を作る。「守る仕組み」はこの場合に成り立たない

- 根拠: query-language.ts:230-232 は、条件の先頭の `-` (と `‐`〜`―`・`−`・全角の `－`) を `reserved` のエラーにする。spec の message-timeline の「検索欄の補完」は、`-` の後の `#` にも候補を出すよう求めている。選ぶと `-#todo ` になり、Enter では読めない文字列のエラーになる。Decision 3 の「置き換えた語がそのタグの条件になることをテストで確かめる」は、この場合に当てはまらない。design は `-` だけを書いており、`dash` の他の文字 (全角で打った `－` を含む) を扱うのかどうかも書かれていない。
- 確かさ: 確かめた。
- 放置した場合: 補完が、まだ意味の無い書き方を誘う。除外の change が意味を足したときに、補完の動きと合っているかを見る仕組みが無い。直し方: 除外の change まで `-` の後には候補を出さない。出すなら、その理由と、テストで何を見るかを書く。

### 5. Android では、英字も打っている間は候補が出ない見込みが高い

- 根拠: Vue の vModelText は、`compositionstart` から `compositionend` までは値を更新しない (@vue/runtime-dom 3.5.47 の runtime-dom.esm-bundler.js:1699-1754。UiTextField.vue は素の `v-model` を input に付けている)。Android の Gboard などは、英字も語ごとに変換中として送る。そのため、語を確定する (空白を打つ、変換の候補を押す) まで v-model が変わらず、`to` と打っても候補が出ない。design の Risks には「日本語は変換を確定してから」としか書かれていない。
- 確かさ: Vue のコードは確かめた。Gboard の動きは推測 (実機では確かめていない)。
- 放置した場合: 作者がふだん使う端末の 1 つで、補完がほとんど効かない。「後から変えられる」は正しいが、要件の見え方が変わるのでユーザーに示す点。

### 6. spec のシナリオ「候補を選んで確定する」が、書かれた並べ方と合わない

- 根拠: specs/message-timeline/spec.md は、`to` の候補で ↓ を 1 回押すと `ToDo` (名前 `todo`) が確定するとしている。しかし builtin-tag の要件は、付いている数が同じなら名前の順にする。付いている数が書かれておらず、`today` < `todo` なので、先頭 (↓ 1 回で選ぶ候補) は `today` になる。
- 確かさ: 確かめた (文字の比較)。
- 放置した場合: そのまま実装したテストが落ち、期待値を実装に合わせて直すことになる。直し方: `todo` の付いている数を多くする、と WHEN に書く。

### 7. 規則の形でない名前のタグも候補に出て、選ぶと失敗するか、別のタグになる

- 根拠: tag の allow は `isWellFormedTagName` だけを見る (tag/index.ts:268-270)。他の Unicode の版の端末や、不正な ally が作った `ABC` のようなタグも、手元の表に入る。
  - 検索欄: `formatQuery({ kind: 'tag', name: 'ABC' })` は、解き直すと `abc` になって一致しないので例外を投げる (query-language.ts:382-389)。
  - note: `addTagByName` → `tagIdOf` が例外を投げる (attach-by-name.ts:60。name.ts:103-106)。
  - 投稿欄: 名前を入力欄に入れて `toTagInput` で確定するので、別のタグ `abc` ができる (use-post-form.ts:32)。
- 確かさ: 確かめた (コードを読んだ。実行はしていない)。
- 放置した場合: 候補を押すと、画面で例外が起きるか、黙って別のタグを作る。直し方: 候補を `isValidTagName` に合うものに限る (その名前は検索でも引けない)。どこで限るかは design で決める。

### 8. `v-model:caret` をいつ更新するかが書かれていない

- 根拠: Decision 2 は `v-model:caret` を出すとしているが、どの出来事で caret を読み直すかを書いていない。←→・Home・End・押す、で caret が動いても、`input` の出来事は起きない。input 要素の `selectionchange` は、ブラウザと版によって対応が違う (WebKitGTK では確かめていない)。happy-dom も、それを再現するかどうか分からない。
- 確かさ: 書かれていないことは確かめた。ブラウザの対応は推測。
- 放置した場合: 検索欄で caret を別の語に動かしても、前の語の候補が残る。その状態で選ぶと、caret の位置と違う語が置き換わる。

### 9. 一覧の配置の理由と、切れないことを見る環境

- 根拠: Decision 2 は、WebKitGTK での対応を確かめていないので popover と anchor 配置を使わない、としている。しかし vueutil の UiMenu.vue はすでに `popover="auto"` と `position-area` を使い、client-web/src/ui/plugin-api.ts:24 でユーザーのプラグインに公開している。同じ前提が UiMenu では不問になっている。
  また、Tauri のタブの外枠 (shell/tabs/TabbedShell.vue:282-287 の `.tab-pane { overflow: auto }`) は、browser-check が開く web 版 (ConnectedShell.vue の tabbed でない経路) では使われない。「今の 3 つの置き場所で切れないことを browser-check で見る」は、Windows と Android の配置を見ない。
- 確かさ: コードは確かめた。切れるかどうかは推測。
- 放置した場合: 実際に使う外枠での見え方を確かめずに終わる。ただし戻せる。

## ユーザーが判断すべきなのに、design に載っていない点

- Decision 1 は、sqlite-wasm と実機の速さという、確かめていない前提に乗っている。「いちばん自信の無い点」にはあるが、「ユーザーが判断する点」には無い。測る予定の規模で閾値を超えることも、まだ示されていない (指摘 1)。
- Android では、語を確定するまで候補が出ないこと (指摘 5)。
- 検索欄で `-#` を補完するかどうか。今は、補完すると読めない文字列になる (指摘 4)。

## 確かめられなかったこと

- sqlite-wasm (OPFS) と moto g24 での `suggestTags` の時間。node:sqlite でも DB を含む時間は測っていない (JavaScript でそろえる部分だけ)。
- Chromium と WebKitGTK での、search の欄の Esc・↑↓ の既定の動作と、input 要素の `selectionchange` (ブラウザを起動していない)。
- Android の Gboard が英字を変換中として送ること (実機で見ていない)。
- WebKitGTK の CSS anchor 配置への対応。
