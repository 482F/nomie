# Review

## 結論

直してから進める。中心の `attachByName` は、今の definer では tag の operation の関数として定義できない (design・spec・tasks のどこにもその手当てが無い)。
戻せない判断である名前の規則には穴がある (全角の `＃` が除かれない、見えない文字が通る)。受信で規則を検査しない理由は「handle と同じ」とされているが、この前提は事実と違う。

## 指摘

### `attachByName` は tag の operation の関数として定義できない (definer が拒む)

- 根拠:
  - operation の関数のキーは schema の type と過不足なく一致しなければならない。実行時は `client-core/src/plugin/definer/index.ts:578` の `assertSameTypes(name, 'operation', schema, operation(...))` が `extra: [attachByName]` で throw する。型では `client-core/src/plugin/definer/index.ts:292-300` で、schema に無いキーが `never` になる
  - operation の関数が返すのは「先頭がその type 自身の body、続きは他のプラグインの operation」の形に限られる (`client-core/src/plugin/type.ts:146-148` の `RawOperationResult`、`client-core/src/plugin-manager.ts:358-365` の `[{ plugin: name, type, body }, ...otherOperations]`)。tag が自分の `saveTag` を自分の `attach` より前に置く手段は無い。`attach` の関数に混ぜると `attach` が先に consume され、手元では `WaitingError` で reject する
  - design の Decision 3 (design.md:92)、spec の builtin-tag「名前でタグを付ける operation」(specs/builtin-tag/spec.md:71)、proposal.md:22 は、どれも `attachByName` を tag の operation の関数として書いている。definer を変えることは書いていない
- 確かさ: 確かめた (コードを読んだ)
- 放置した場合: tasks 1.1 の途中で define() が throw する。そこで「design に書いていない判断」(definer を変えるか、判断の置き場所を message の `post` に移すか) を迫られ、CLAUDE.md の「実装の途中で止める」に当たる。
  依存先面には `core` があるので (`client-core/src/plugin/type.ts:223-226`)、message の `post` が `plugins.tag.core.getTagByName` と `operation.saveTag`・`operation.attach` を組み合わせれば今の definer で書ける。ただし、その場合は「名前で付ける」判断が tag の外に出る。channel や RSS の取り込みが後で同じことをすると、判断が複数の箇所に広がる。どちらを採るかは design で決める必要がある

### 全角の `＃` が除かれず、日本語の入力で `＃仕事` が送れない (`normalizeTagName` の結果が規則に合わない)

- 根拠: design.md:82 と specs/builtin-tag/spec.md:52 の手順 (先頭の `#` を除いてから NFKC) を node 24.18.0 で実行した。`＃仕事` は `#仕事` になり、`＃todo` と `﹟todo` は `#todo` になった。どれも `isValidTagName` が false で、2 回目の変換で値が変わる (冪等でない)。
  日本語の IME の全角入力で `#` を打つと `＃` になる。design.md:88 の「`normalizeTagName` の結果が規則に合うこと」は、この入力では成り立たない
- 確かさ: 確かめた
- 放置した場合: 投稿欄に `＃仕事` と打った人は理由付きで送れなくなる (spec の message-timeline「先頭の `#` は除く」と食い違う)。
  直し方: NFKC を `#` を除く前にも掛ける (NFKC → 前後の空白と `#` を除く → 小文字 → NFKC)

### 名前の規則が見えない文字 (`\p{Cf}`) を通すので、見た目が同じ別のタグができる

- 根拠: 規則が除くのは `\s` と `\p{Cc}` だけ (design.md:83)。node で `to` + U+200B (ゼロ幅空白) + `do`、U+200C、U+2060、U+00AD (ソフトハイフン)、U+180E、U+202E (右から左への上書き)、U+061C を試した。どれも `isValidTagName` が true で、`todo` とは別の名前になった (U+FEFF だけは trim されずに残り、`\s` で弾かれた)。
  Web から貼ったテキストには U+200B や U+00AD がよく混ざる
- 確かさ: 確かめた (規則の判定まで。実際に貼る経路は推測)
- 放置した場合: 「同じ名前は同じタグ」が、見た目の上では破れる。`#todo` と見える 2 つのタグに record が分かれ、検索で片方が漏れる。この change が防ぎたい漏れと同じ種類である。名前の規則は戻せない (design.md:20) ので、作られたタグは残る。
  ZWJ (U+200D) は絵文字の連結に要るので、`\p{Cf}` をまとめて禁じるか一部を許すかは判断が要る

### 「受信では規則を検査しない (handle と同じ)」の前提が事実と違う

- 根拠: user プラグインの allow は、受信した `register` と `rename` の body の handle を規則で検査している (`client-core/src/plugin/builtin/user/index.ts:125-128` の `isValidHandle(handle) && user === handle`。architecture.md:103「許可は本人だけ (body の handle が規則に合い…)」)。
  受信で検査しないのは operation の付帯情報の user であり (architecture.md:86)、body ではない。design.md:68、proposal.md:18、design の Context の handle の項は、これを取り違えている
- 確かさ: 確かめた
- 放置した場合: 受信した `saveTag` は、`tagId === name` でありさえすれば、どんな文字列 (空文字列・`Todo`・`#todo`・空白入り) でもタグになる。
  ally の不具合や、版の違う端末から届いたタグは、手元の `tagIdOf` では付けられず (throw)、名前で引けないまま残る。
  「Unicode の版で判定が分かれる」は NFKC と小文字の部分にしか当たらない。版に依存しない部分 (空でない・長さ・`\p{Cc}`・先頭の `#`) は allow で検査できる。ユーザーは「handle と同じ」という説明を信じて、受信で何も検査しないことを承認することになる

### タグの ID が record の ID の空間に、人が決める文字列として入る (design に無い)

- 根拠: タグは consume で searchable に record として登録される (`client-core/src/plugin/builtin/tag/index.ts:130` の `derived.searchable.put(table.tags, tagId)`)。
  architecture.md:871-872 (汎用機能は record の ID をただの文字列で持つ)、architecture.md:884 (URL の `r/<recordId>`)、architecture.md:858 (note のリンクは record の ID) は、どれも record の ID だけで record を指す。
  これまで record の ID はすべて UUID (message は v7、tag は v4) だった。この change で、タグの ID が `todo` のような短い文字列になる
- 確かさ: 事実は確かめた。衝突が実際に起きるかは推測 (user の handle は今は searchable の record ではない。UUID の形のタグ名は人がまず打たない)
- 放置した場合: 人が決める ID を持つ record がほかに増えると (handle を ID とする user を record として扱う、など)、`alice` のタグと `alice` のユーザーを、ID だけでは見分けられなくなる。tagRecords の recordId、URL の `r/`、リンクがそうなる。
  ID は戻せない判断なのに、「ユーザーが判断する点」の 1 にこの得失が書かれていない

### 既にあるワークスペースへの影響の書き方が不足していて、前提を確かめるタスクが無い

- 根拠: design.md:75 は、ランダムな ID のタグが ignored になるのは「作り直しのとき」だけだとしている。しかし、新しく参加した端末は全 operation を受信して consume する (architecture.md「新しく参加した端末には、全 operation を送る」)。その端末では、形式が変わらなくても、ランダムな ID の `saveTag` がすぐ ignored になり、そのタグへの `attach` は waiting に残る。つまり、古い端末と新しい端末で状態が分かれる。
  この前提 (ナンさんのワークスペースにランダムな ID のタグが無い) は「未確認」と書かれているのに、tasks に確かめる手順も、ワークスペースを捨てる旨の確認も無い。
  なお、`check-page.ts:147-150` の `saveTags` は browser-check の見本のワークスペースでしか呼ばれない (`client-web/scripts/browser-check.ts:218-222`)
- 確かさ: 仕組みは確かめた。実際のワークスペースにタグがあるかは確かめていない
- 放置した場合: タグがあれば、端末ごとにタグの有無が食い違ったまま残り、収束しない

### tag を汎用の試料に使っているテストと browser-check が壊れるのに、tasks と Impact に無い

- 根拠:
  - 大文字を含む名前は、新しい `saveTag` で throw する: `test/src/client-core/operation-sync.spec.ts:128,176,262,265,332,333,404,424,456` (`fromA`・`fromB`・`afterReconnect`)、同じファイルの 347 行 (`label.operator.saveLabel('fromA')` が `tag.operation.saveTag` を呼ぶ。`test/src/helper/plugin.ts:283`)、`client-web/scripts/browser-check.ts:555,593,616,644,752,796` (`beforeReload`・`beforeRemove`・`beforeRewrite`・`fromA`・`beforeRace`)
  - ランダムな `tagId` で作った受信の `saveTag` は、新しい allow で ignored になる。それを `getTagByName` で見つける前提のテストがある: `test/src/client-core/operation-sync.spec.ts:53` (`probeTagOperation`)、`test/src/client-core/workspace.spec.ts:845`、`test/src/client-core/plugin-runtime.spec.ts:1240,1330`
  - `test/src/client-core/plugin/builtin/convergence.spec.ts:66-67` は、tag の operation がすべて `applied` であることを確かめている。tasks 1.3 で偽造を ignored にすると落ちる
- 確かさ: 確かめた (該当箇所を読んだ。テストは実行していない)
- 放置した場合: 実装の途中で多数のテストが落ちる。直すのは入力 (名前と tagId) を直すことであり、「期待値を実装に合わせる」こととの区別が tasks に書かれていない。
  直し方: tasks 1.1 に、これらのファイルの入力を規則の形に直すことを足す

## ユーザーが判断すべきなのに、design に載っていない点

- 名前の規則の細部 (戻せない): 見えない文字 (`\p{Cf}`。ZWJ を許すか) を通すか。全角の `＃` を `#` として除くか。
  加えて、小文字への変換は case folding ではないので、`ΣΑΣ` は `σας`、`σασ` は `σασ` になって別のタグに分かれる (`STRASSE` と `straße` も同じ)。Decision 2 の「大文字と小文字を区別しない」はここまでは成り立たない。node と Chromium で確かめた
- 受信で規則をどこまで検査するか (戻せない状態を作る)。今の案は何も検査しない。その根拠の「handle と同じ」は事実と違う (指摘を参照)
- タグの ID が record の ID と同じ空間に人の決める文字列として入ること (戻せない)
- 既にあるワークスペースを捨てる (またはランダムな ID のタグが無いことを確かめる) という前提。Impact に「未確認」とだけ書かれ、判断する点に載っていない
- 投稿で作るタグの色を空文字列にすること。design.md:28 では「戻せる」とされている。しかし、その `saveTag` はログに残って先勝ちで効くので、色を変える operation ができるまで直せない。
  端末にまだ届いていないタグを投稿に付けると、空の色の `saveTag` が出る。それがログの順で前になれば、他の端末で色を付けて作ったタグの色が消える

## 確かめられなかったこと

- ナンさんのワークスペースに、ランダムな ID のタグがあるか
- NFKC と小文字への変換が Firefox・Safari・モバイルのブラウザでも同じ結果になるか。確かめたのは node 24.18.0 と HeadlessChrome 141 だけで、18 件の入力について同じ結果だった (tasks 0.1 と同じ範囲)
- タグの欄で Enter の既定を止めたときに、日本語の IME の確定 (`isComposing` 中の Enter) が妨げられないか (未試行)
- timeline の読み直しにタグの読み取りを足したときの時間 (browser-check の計測は実行していない)
- テストの一式 (`pnpm run check`) は実行していない
