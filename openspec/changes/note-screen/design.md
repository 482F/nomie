# Design

## ユーザーが判断する点

戻せない判断は 1 つ (1)。operation の形式と、保存するデータの形は変えない (マージの印は、3 種類のどれかが残る間は保存させない。Decision 7)。ただし、マージで保存した本文は edit として配られ、版として残る (3)。

1. **URL に残る名前** (Decision 1・2・5)。URL は端末の外 (共有したリンク、ブックマーク、ブラウザの履歴) に残るので戻しにくい。この change で URL に出る名前は次のとおり。
   - UI プラグイン `message` を `chat` に改める (`chat/timeline?q=...`)。今の `message/timeline?...` は「この画面はありません」になる
   - chat の timeline の引数 `at` (その件の位置で開く。note の「会話の中で見る」と、timeline の件を開いて戻ったときの URL に出る)
   - note の UI プラグイン `note`、画面 `view`、引数 `id` (`r/messages/<id>` は `note/view?id=<id>` に置き換わり、アドレス欄に出て共有されるのはこの形)
     `#/w/<server>/<ws>` と `r/<type>/<id>` の形は変えない。使っているのはナンさんだけ。
   - 勧める案: この名前で進める。旧い `message/...` を新しい名前に置き換える route は置かない (使っている人がいない)
   - 考え直す条件: 旧い URL を共有した相手がいるとき。[5] で timeline を検索の実行器に替えて type の混ざる一覧にするとき、その一覧を chat の下に置くか別の UI プラグインにするかは、そこで決め直しうる (URL がまた変わりうる)。共有には `r/<type>/<id>` の形を勧める形にするかは、共有の口 (コピーのボタンなど) を作るときに決める
2. **投稿の後のタグの付け外しを、この change に入れない** (Non-Goals)。2026-12-21 に「note でタグを付け外す」と伝えたが、作ろうとすると core の口の形を決めることになる。
   tag の operator は schema の type と 1 対 1 で、名前でタグを付ける組み合わせ (手元に無ければ `saveTag`・`initDisplayName` を先に出す) は core の `attachTagByName` にしかなく、message の `post` の中から呼ばれている。
   画面から既にある message に名前で付けるには、(a) 画面が `saveTag`・`initDisplayName`・`attach` を順に別の operator で出す (組み合わせの規則が core と画面の 2 か所になる)、
   (b) tag か message に新しい type を足す (形式が変わる)、(c) 1 回の operator で複数のプラグインの組み合わせを出す口を pluginRuntime に足す、のどれかが要る。
   - 勧める案: 別の change にして、口の形を決めてから作る。note の画面はタグを出すだけにする (外すのは `detach` だけで済むが、付けられずに外せるだけの画面は中途半端なので、両方を後にする)
3. **確かめていない前提: マージの案の質** (Decision 7)。行単位の 3-way マージは、同じ行を両方が変えると印で残す。改行の少ない文章では、少し直しただけでも段落ごと食い違いになる。実際の note で確かめていない。
   逆に、印の無い所でも誤りうる (例: 両方が同じ段落を別の位置に移すと、段落が重なる)。保存した本文は edit として他の端末に配られ、前の版は表に残るが、版の一覧を見る画面はまだ無い。
   そこで、まとめている間は、heads の版それぞれの本文と共通の祖先の本文を、編集欄の横に読むだけの形で出す (確かめてから保存できるように)。
   また、他の端末の途中の版がまだ届いていないと、共通の祖先が見つからず本文全体が食い違いになる (待てば消える競合)。この change では知らせを出すだけにする。
   - 勧める案: このまま行単位で作る。食い違いの多さが実際に困ったら、語や文字の単位を考える (合わせ方は `merge.ts` の 1 か所)
4. **件のリンクを新しいタブで開くと、元のタブは使えなくなり、note の未保存の本文は確かめずに消える** (Decision 8)。本体は 1 つのタブだけが使い、後から開いたタブが引き継ぐ (`client-web/src/host.ts` の `steal`)。
   元のタブは、編集していなくても、外枠が画面全体を「別のタブがこの端末を使い始めました」に差し替える (再読み込みまで使えない)。並べて見ることはできない。今ある一覧やリンクでも同じ。
   投稿欄の書きかけも今同じように消えるが、note は長い本文を書くので失うものが大きい。
   - 勧める案: 受け入れて、下書きの保存 (2026-12-21 に後にすると決めた) と一緒に扱う。件のリンクは `<a href>` のまま (修飾キーを横取りしない) にする。複数のタブで使えるようにするかは、本体を 1 つのタブに置く判断 (`persist-client-web`) の側の話
   - 比べた案: 閉じたことを知らせる画面に、未保存の本文を写して出す (コピーできる)。外枠が画面の部品の状態を知る口が要るので、下書きと一緒に考える
5. **timeline から件を開くと、timeline の URL の `at` をその件に置き換えてから移る** (Decision 5)。戻ったときに読んでいた位置に戻すため。そのため、chat の URL にはブラウザの履歴の中で `at` が付く。
   - 勧める案: このとおりにする。比べた案は何もしない (戻ると最新の件に飛ぶ)

6. **下端を離れている間に下端まで読み進めたとき、後の件が 50 件以上あれば、追従に戻らずに 50 件ずつ読み足す** (Decision 5)。今は下端に来ると、いくつ後の件があっても最新の件の追従に戻り、50 件を超える分の間の件を飛ばす。`at` で開いた timeline ではいつもそうなるので変える。
   下端で読み足して 500 件を超えたときだけ、古い側の件を描かなくする (上端の読み足しで超えたときは、今のとおり新しい側を落とす)。
   後の件が 50 件未満なら、今のとおり追従に戻る (追従は最新の 50 件を描くので、間の件を飛ばさない)。ふだんの使い方 (少し上に戻ってから下端に戻る) は、離れている間に 50 件以上届かない限り変わらない。
   500 件の上限で落とす側は、最後に読み足した側と反対にする (範囲の途中に件が届いて超えたときも)。そのため、message の core の `getTimelineRange` に、新しい側を読む `side` を足す。
   - 勧める案: このとおりにする。比べた案は、`at` で開いたときは下へ読めない (下端で最新に飛ぶ) ことを受け入れる

いちばん自信の無い点: chat の `at` で開いたときの位置合わせ (Decision 5)。happy-dom は配置を計算しないので、件を見える位置に置くことは browser-check (chromium) でしか確かめられない。実装の初め (tasks 0.3) に chromium で試作して確かめ、思ったとおりに動かなければ止めて報告する。

戻せる判断の一覧: 離れるときとやめるときの確かめに `window.confirm` を使う (Decision 8)、`at` の前後の件数 (25)、印の行の書き方 (保存させないので編集欄の中だけ)、`target` が空の引数を落とすこと、
architecture.md の「1 件の画面は開ける type を列挙し、type ごとに既定を決める」と `?as=note` の例を、type ごとに画面 1 つの外枠の表にすること (Decision 2)、
2026-11-14 に決めた「宣言したプラグインがハンドルに無いワークスペースではリンクを出さない」を後にすること (今は chat と note が同じ組を宣言するので、リンクの先が使えないことは起きない)。

## Context

- 2026-12-22 の起点: nomie `e1a69be`。timeline は message の UI プラグイン (`client-web/src/ui/message/`) の画面で、各件は編集済み・競合の印だけを出す。検索の実行器 (`client-core/src/search.ts`) はできたが、timeline はまだ message の `getTimeline` を使う (置き換えは [5] の別の項目)。
- 部品は vueutil (`@my/vue`) の `UiButton`・`UiTextField`・`UiTextArea`・`UiChip` を使い、素の `button`・`input`・`textarea` を書かない (CLAUDE.md)。
- message の core は `getMessage` (削除済みも返す。heads と表示する版)、`getVersions` (版ごとの text・user・lamport・time・bases)、operator は `edit(messageId, bases, text)`・`delete(messageId)`。
  `edit` の operation の関数は、bases が空か、手元のその message の版でない ID を含めば reject する。同じ bases から 2 回 edit すると heads が 2 つになる (1 つの端末でも競合を作れる)。
  allow は投稿者だけに edit と delete を許す。公開面の `can` は operator と同じ引数で判定する (追跡用の面には無く、ログイン中のユーザの変化は `changed` に出ない)。
- 外枠: `client-web/src/shell/url.ts` (URL の組み立て。eslint がこのファイルと `router.ts` の外で `/w/` で始まる文字列と `RouterLink` の静的な `to` を禁じる)、`ui-plugins.ts` (登録・既定の画面・予約語 `r`)、`router.ts`。
- happy-dom には `window.confirm` が無い (2026-12-22 に確かめた)。

## Goals / Non-Goals

Goals:

- message を 2 つの UI プラグイン (chat と note) で見せ、行き来できること
- note の画面で、1 件の閲覧・編集・削除・競合のまとめ
- 1 件へのリンク `r/<type>/<id>` と、部品が URL を文字列で書かずにリンクを置ける口

Non-Goals:

- 投稿の後のタグの付け外し (「ユーザーが判断する点」の 2)
- 保存前の下書きの保存、Markdown の描画、note のリンクとバックリンク (2026-12-21 にナンさんが後にすると決めた)
- 1 つの type に複数の画面を選ばせる仕組み (`?as=` など)。表は type ごとに 1 つ (Decision 2)
- 使えないワークスペースでリンクを出さないこと (リンクの先の画面の置き場所が「このワークスペースでは使えません」を出す)
- chat の timeline を検索の実行器に置き換えること ([5])

## Decisions

### Decision 1: chat と note の 2 つの UI プラグイン

- `client-web/src/ui/message/` を `client-web/src/ui/chat/` に移し、宣言の名前を `chat` にする。画面は `timeline` (引数 `q`・`at`)。
- `client-web/src/ui/note/` を足す。宣言は `defineUi().name('note').plugins({ message, tag }).screens({ view: { params: ['id'] } })`。
- どちらも message と tag の core を宣言する。UI プラグインどうしの依存の仕組みは作らない。
- message の一覧の q (`@type:messages`) は、chat の宣言のファイルに 1 つの定数として置き、テーブル定義の `messages.name` から作る。timeline の判定・既定の画面・note の「会話の中で見る」がそれを使う (今は 2 か所に同じ文字列がある)。
  note の「会話の中で見る」は chat の宣言 (`chat/ui.ts`) を import して `target('timeline', { q, at })` を作る (宣言だけの import。chat の宣言を変えれば型検査が note の箇所を挙げる)。
  chat から note へは、1 件へのリンク (Decision 2) を経るので、chat は note を知らない。
- 理由: 会話の流れと、1 件を文書として読み書きすることは別の話題で、note にはこの後 Markdown・リンク・バックリンク・下書きが積み上がる (2026-12-21 にナンさんと確認)。
- 比べた案: 1 つの UI プラグイン `message` に画面 `timeline` と `note` を並べる (URL は変わらない)。音楽の詳細とプレイリストのように 1 つの話題の 2 画面ではないので採らない。
- 戻せるか: 戻しにくい (URL に残る。「ユーザーが判断する点」の 1)。守る仕組み: 型 (`implement` の画面の過不足、`target` の画面と引数の名前)、登録の重なりの検査。

### Decision 2: type ごとの画面の表と 1 件へのリンクの route

- `client-web/src/shell/ui-plugins.ts` に、type → 行き先の表を置く。type は `record-types.ts` の一覧 (Decision 3) のテーブル定義の `name` から取り (文字列で書かない)、一覧の type をちょうど覆うことを型で求める。
- `router.ts` に `/w/:server/:ws/r/:type/:id` を足し、redirect で表の行き先に置き換える。表に無い type は `notFound` の route にする。
- 理由: type と画面の結びつきを 1 か所に閉じる。UI プラグインの宣言は、自分がどの type を開くかを書かない (表に無い UI プラグインは 1 件の画面にならない)。
- 比べた案: 宣言に「開ける type」を書かせて外枠が集める (backlog の「1 件の画面は開ける type を列挙し、type ごとに既定を決める」)。既定を決めるのは結局外枠で、今は 1 つの type に 1 つの画面なので、表だけにする。2 つ目の見せ方が要るとき (考え直す条件) は、表を「type → 画面の一覧と既定」に広げる。`r/<type>/<id>` の形は変わらない。
- 戻せる (表は手元のコード)。`r/<type>/<id>` の形は 2026-11-14 に決めたまま。守る仕組み: 型 (表の行き先は `target`、表が一覧を覆うこと、`record` の引数)、テスト (redirect、表に無い type)。

### Decision 3: 部品がリンクの行き先を作る口 `useLink()`

- 宣言の composable に `useLink()` を足す。今の route の `server`・`ws` から、`screen(target)` (画面の route) と `record(tableDef, id)` (`r/<type>/<id>` の route) を返す。部品は `RouterLink :to` に渡す。
- 組み立ては `url.ts` に `recordLocation(server, ws, type, id)` を足し、`useLink` はそれと `screenLocation` を呼ぶだけにする (URL の組み立ては url.ts の 1 か所のまま)。
- 1 件へのリンクにできる type の一覧 (テーブル定義だけ。今は message の `messages`) を、UI プラグインを import しない `client-web/src/shell/record-types.ts` に置く。
  `record` の引数の型はその一覧の要素に限り、外枠の表 (Decision 2) は一覧の type をちょうど覆う形の型にする (足りない・余る type は型エラー)。
  import は `define-ui.ts` → `record-types.ts` → テーブル定義、`ui-plugins.ts` → `record-types.ts` で、循環しない。
  テーブル定義の型全体 (`AnyTableDef`) にすると、表に無い type (`messageVersions` など) も通る。`{ name: string }` にすると、core のプラグインの定義なども通る
- 理由: 部品は URL を文字列で書けない (eslint)。今のワークスペースは route にあり、識別子 (inject) からサーバの区間と名前を引くより直接で、名前だけで見つかったとき (URL を書き換えない) も URL の区間のまま保てる。
- 比べた案: 識別子から項目を引いて `workspaceLocation(entry, ...)` で作る。横断検索の結果の 1 件 (識別子を上書きした部品) ではこちらが要るが、識別子を上書きする部品は今は無いので作らず、上書きした部品の中で `useLink` を使わせない検査も置かない (考え直す条件: 横断検索の画面を作るとき。そこで口の形と検査を決める)。
- 戻せる。守る仕組み: テスト (spec ui-plugin の「1 件へのリンク」)、eslint (既存)。

### Decision 4: `target` は空の引数を URL に入れない

- `target(screen, params)` は値が空文字列の引数を query から落とす。`useParams` は URL に無い引数を空文字列として読むので、読み手から見て同じ。
- 理由: 引数を足すと、既定の画面 (`chat/timeline?q=@type:messages`) に `&at=` が付く。型は今のまま (すべての引数を渡す) にして、宣言にない引数を渡せない縛りは保つ。
- 戻せる。守る仕組み: テスト (spec ui-plugin の「行き先」)。

### Decision 5: chat の timeline をその件の位置で開く (`at`)

- `use-timeline.ts` の読む形に `{ kind: 'around', at }` を足す。開くときに `at` が空でなければこの形で始める。読む関数は:
  1. `getMessage(at)`。無いか削除済みなら、追従の形と同じ最新の件を読み、結果に `missing: true` を付ける (画面が「この件は timeline にありません」を出す)
  2. あれば、その件のカーソルの前 25 件 (`getTimeline({ before })`) と後 25 件 (`getTimeline({ after })`) とその件を並べる。古い件と新着の数は止めた形と同じに求める
- 最初の結果が届いたら、件があれば描いた最初と最後の件で止めた形 (`frozen`) に移し (以後の変化は、止めた形の読み直しになる)、無ければ追従の形 (`following`) に移す。
  「無い」の知らせは結果に付けず、`at` から始めたときの状態として composable に持ち、`at` が替わるまで残す (形が替わると結果は読み直されるので、結果に付けるとすぐ消える)。
- 下端での読み足し (`loadNewer`。止めた形の `to` を後ろへ広げる): 下端まで読み進めたら、後の件の数 (読み直しの新着の数) が 50 件未満なら追従に戻す (`setFollowing(true)` の今の動き)。50 件以上なら、`getTimeline({ after, limit: 50 })` で読み、`to` をその最後の件にする。
  止めた形に、最後に読み足した側 (`grow: 'older' | 'newer'`。`at` から始めたときと上端で読み足したときは `older`) を持たせる。
  読み直しは、`older` なら今のとおり `getTimelineRange({ side: 'oldest', limit: 501 })` で古い側の 500 件を描いて残りを新着に数え、`newer` なら `side: 'newest'` で新しい側の 500 件を描いて、描いていない古い件があれば上端で読み足せるようにする。
  範囲の途中に件が届いて超えたときも、この側で決まる (決めるのは読み直しの 1 か所のまま。読んでいる端の件を消さない)。
- 位置合わせの後に一覧が埋まらない (スクロールできない) ときは、scroll の知らせが来ないので、`use-timeline-scroll.ts` が描画の後に、後の件があれば `loadNewer`、無ければ前の件があれば `loadOlder`、どちらも無ければ追従に戻す (追従の形の `growLatest` と同じ場所)。
  上端での読み足し・「新着 N 件」は、止めた形のものがそのまま働く。
- `use-timeline-scroll.ts` は、最初の描画で、`around` の結果なら下端に合わせず、`at` の件の要素を一覧の上から 3 分の 1 の位置に置く。件には `data-highlighted` を付ける。
- `at` が route で替わったら (同じ部品のまま query が変わる。戻る・進むと URL を直したとき)、その `at` で始め直し、スクロールの位置合わせも最初の描画と同じにやり直す (`use-timeline-scroll.ts` の「描いた」の印を戻す)。
- 件のリンクは `RouterLink` の `custom` と slot の `href`・`navigate` で `<a>` を描く (`RouterLink` は `<a>` に自分の `navigate` を先に付けるので、`@click` を足しても先に push が始まる)。
  修飾キーなしの左ボタンで押したら、既定の移動を止め、先に `router.replace` で今の URL の `at` をその件にし (`useLink().screen(chatUi.target('timeline', { q, at }))`)、それから 1 件へのリンクに `push` する (「ユーザーが判断する点」の 5)。
  修飾キー・中ボタンは横取りしない (新しいタブで開ける)。`replace` で `at` が替わると timeline はその件の位置で開き直すが、すぐに離れる
- 理由: chat の「1 件を開く」は、会話の流れの中のその件 (2026-12-16 の勧め、2026-12-21 に了承)。止めた形の読み直し (範囲を位置で読み直す) をそのまま使えば、範囲の途中に届く件・削除・上限の扱いを新しく書かずに済む。
- 戻せる。守る仕組み: composable のテスト (node。読む件と形の移り)、DOM のテスト (印と「無い」の表示)、browser-check (chromium で、件が見える位置にあること)。

### Decision 6: note の画面の振る舞いは composable に置く

- `client-web/src/ui/note/use-note.ts` (DOM を知らない) と、描くだけの部品 (`NoteScreen.vue`・`NoteView.vue`)。chat と同じ分け方 (architecture.md の「UI 側のプラグインと描画用プラグイン」)。
- 読み取り: `useWatch` で `getMessage(id)` と tag の `getTagsByRecordId(id)`、heads が 2 つ以上のときだけ `getVersions(id)` (届いていない版の知らせ、マージの案、まとめている間に横に出す heads と祖先の本文に使う。競合の無い件では読まない)。
- 編集かまとめの途中で `can.edit` が偽になったら (ログインし直し)、編集欄を残して保存できなくする (操作を `can` で出し分けるのは、編集を始める操作だけ)。
- 状態: `view` / `edit { bases, initial, text }` / `merge { bases, initial, text }`。`dirty` は text が initial と違うこと。`headsChanged` は覚えた bases (並べ替えた集合) と今の heads が違うこと。
  編集は bases に始めたときの heads (競合が無いので 1 つ) を、まとめは始めたときのすべての heads を使う。保存は `edit` を 1 回出し、成功したら `view` に戻す。
- `NoteScreen.vue` は `id` を key にして `NoteView.vue` を描く (`id` が替われば作り直し、前の件の編集の状態を持ち越さない)。`onBeforeRouteUpdate` が、変更があれば先に確かめる。
  ワークスペースの画面はすべて 1 つの route record (`/w/:server/:ws/:ui/:screen`) にあるので、同じワークスペースの別の画面 (「会話の中で見る」)・別のワークスペース・`id` の替わりは、どれも leave でなく update のガードに来る (vue-router の `extractChangingRecords`)。
  そのため update のガードは、`id` だけでなく、route のどの変化でも、変更があれば確かめる。leave のガードは一覧 (`#/`) などの別の route への移動に効く
- 自分の保存の間 (operator が決着するまで) は `headsChanged` の知らせを出さない (読み直しが operator の決着より先に届きうる)。
- 編集かまとめの途中で message が削除されたら、編集欄を残して保存できなくする (保存しても削除済みの message の版が増えるだけで、画面にも timeline にも出ない)。
- 操作の出し分け: `can.edit(id, heads, text)` と `can.delete(id)` を、message (heads・deleted) とログイン中のユーザ (`useCurrentUser`) の変化で求め直す (vueutil の `useAsyncComputed`)。
  投稿者とログイン中のユーザを画面で比べない (allow の規則を 2 か所に書かない)。
- 削除は確かめてから `delete` を出し、そのまま `view` に残る (削除済みを描く)。
- 理由: 見た目は後からナンさんが変える。振る舞いとテストを部品から離す。
- 戻せる。守る仕組み: composable のテスト (node)、DOM のテスト。

### Decision 7: マージの案は行単位の 3-way マージを自前で書く

- `client-web/src/ui/note/merge.ts` (Vue を知らない純粋な関数):
  - `findMergeBase(versions, ours, theirs)`: `ours` は版の ID の集合 (それまでに合わせた版)、`theirs` は版の ID。bases をたどった祖先 (自分を含む) の共通部分から、ほかの共通の祖先の祖先でないものを候補にし、(lamport, id) が最も後のものを返す。無ければ null (空の本文を祖先とする)。届いていない版は、たどらずに止める。たどった版は印を付け、bases が循環した受信分 (architecture.md の「note の版」の状態) でも止まる
  - `hasMissingBases(versions, heads)`: heads の祖先のどれかが、届いていない版を bases に持つか (「まだ届いていない版があります」の知らせ)
  - `mergeLines(base, ours, theirs, labels)`: 行の差分を祖先と両方で取り (Myers の O(ND)。手数ごとの配列を残して経路をたどる素直な形。空間は O(D²) だが、D は変えた行の数で、共通の祖先が無いとき (空の祖先) は差分を探さずに全行を足したことにする)、両方が同じ範囲を変えない所は変えた方を採り、重なる所は内容が同じなら 1 つを、違えば印で囲んで残す。結果の本文と、印で残した数を返す
  - `proposeMerge(versions, heads, label)`: heads を表示する版から順に畳む。2 つ目以降の祖先は、それまでに合わせた版の集合との共通の祖先
- 理由: 依存を足さない (これまでの change の決まり)。合わせ方を 1 か所に閉じ、後で語の単位などに替えるときも、ここだけを替える。
- 比べた案: diff3 のライブラリ (`node-diff3` など) を足す。量が小さく、印の形を決めたいので自前にする。tsutil に置く案 (特定のプロジェクトに依存しない) は、使い手が 1 つのうちは nomie に置き、2 つ目の使い手ができたら移す。
- 印の行は 3 種類とも、7 つの記号・空白・ラベルの形にする: `<<<<<<< <片方の版の投稿者と作成時刻>`、`======= <もう片方の版の投稿者と作成時刻>`、`>>>>>>> <同じ>`。
  区切りを `=======` だけの行にしないのは、Markdown の見出しの下線と同じ形で、本文に元からありうるため。
- 3 種類のどれかで始まる行が編集欄に残っている間は保存させない (`merge.ts` の `hasConflictMarkers` を `use-note.ts` が呼び、保存の操作を無効にする)。印は保存したデータに残らないので、印の形は戻せる。
  本文に元からその形の行がある message は、まとめても保存できない (その行を直すまで)。起きにくいので、そのままにする。
- 戻せる。守る仕組み: テスト (spec message-note の「マージの案」のシナリオと、差分・合わせ方の性質のテスト、循環した bases、`use-note.ts` の印が残っていると保存できないこと)。
  保存して配る本文を決めるのは `merge.ts` なので、`test/src/script/mutate.ts` に `merge.ts` と `use-note.ts` を渡して変異テストを走らせる (client-web のファイルで動かなければ、そう報告する)。
- 3 つ以上の heads を畳むと、前の段で残した印の行も次の段の「ours」の行になり、次の段で同じ所が食い違うと印が入れ子になる。起きるのは 3 つ以上の端末が同じ行を直したときだけなので、そのまま残す。

### Decision 8: 離れるときの確かめは `window.confirm`、削除の確かめは画面の中

- 未保存で離れる (`onBeforeRouteLeave`・`onBeforeRouteUpdate` と、ページを閉じるときの `beforeunload`) と、編集をやめる、の確かめは、`window.confirm` を呼ぶ関数を composable に渡す。
- 削除の確かめは、一覧の「外す」(`client-web/src/shell/EntryItem.vue`) と同じく、画面の中に文と操作 (`UiButton`) を出す。
  happy-dom には `window.confirm` が無いので、テストは関数を差し替える。`beforeunload` はブラウザが文言を出すので、`preventDefault` するだけにし、browser-check で `page.close({ runBeforeUnload: true })` の dialog を確かめる
  (chromium は、ページで操作が無いと確かめを出さない。browser-check は入力してから閉じる)。
- 理由: 離れるときの確かめを画面の中に出すと、ガードが Promise で答えを待つ間の表示 (どの画面の上に出すか) を外枠と決めることになる。`beforeunload` は同期の dialog しか出せない。見た目はナンさんが後で変える。
- 比べた案: 離れるときも画面の中に出す。見た目を作るときに替える (確かめを呼ぶ関数を差し替えるだけで済むように、composable は関数を受け取る)。
- 戻せる。

## Risks / Trade-offs

- [ワークスペースのハンドルが替わるか、別のタブが引き継ぐと、note の部品は外れて、未保存の本文を確かめずに失う] → 「ユーザーが判断する点」の 4。下書きの保存 (後の change) と一緒に扱う
- [`at` の位置合わせは chromium でしか確かめない] → browser-check に場面を足す。Firefox・Safari・スマートフォンは、timeline と同じく使い始める前の実機の確認に積む
- [行単位のマージは、改行の少ない文章で食い違いが大きくなる。途中の版が届いていないと全文が食い違う] → 「ユーザーが判断する点」の 3
- [長い note を大きく書き直した後のマージで、行の差分 (Myers の素直な形、O(D²) の空間) が重くなりうる] → 計っていない。重ければ `merge.ts` の差分を線形の空間の形に替える
- [件を開く前の `replace` で、timeline が一瞬その件の位置で開き直す] → すぐに離れるので見えにくい。気になれば、件の位置を URL に書くのを離れるときの route のガードに移す
- [編集中に他の端末の edit が届いたことは、保存するまで競合にならない (知らせるだけ)] → architecture.md の「note の版」で決めたとおり。保存の後に「競合をまとめる」が出る

## Migration Plan

保存するデータは変えない (client-core は message の core の `getTimelineRange` に `side` を足すだけ。呼び手は timeline・`client-web/scripts/check-page/check-page.ts`・テスト)。URL の `message/...` は「この画面はありません」になる (ナンさんのブックマークがあれば `chat/...` に直す)。戻すときはコードを戻すだけ。
