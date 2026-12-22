# Design

## ユーザーが判断する点

2026-12-22 に、1〜6 はナンさんが勧めのとおりと了承した (5・6 は相談のうえ下の形に決めた)。

戻せない判断は 1 つ (1)。operation の形式と、保存するデータの形は変えない (マージの印は、3 種類のどれかが残る間は保存させない。Decision 7)。ただし、マージで保存した本文は edit として配られ、版として残る (3)。

1. **URL に残る名前** (Decision 1・2・5)。URL は端末の外 (共有したリンク、ブックマーク、ブラウザの履歴) に残るので戻しにくい。この change で URL に出る名前は次のとおり。
   - UI プラグイン `message` を `chat` に改める (`chat/timeline?q=...`)。今の `message/timeline?...` は「この画面はありません」になる
   - chat の timeline の引数 `at` と、その値の形 `messages/<id>` (読んでいる位置。5)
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
5. **読んでいる位置を URL の `at` に出し続ける** (Decision 5。2026-12-22 にナンさんが了承)。下端を離れている間は、スクロールが止まるたびに画面の上端の件を `at` (`messages/<id>`) に書き、追従している間は外す。件を開いて戻ると、移る前の位置で開く。
   削除済み・まだ届いていない件の `at` は、最新へ飛ばずに、その件があったはずの位置で開く。
6. **下端まで読んだとき、後の件が 50 件以上あれば、追従に戻らずに 50 件ずつ読み足す** (Decision 5。2026-12-22 にナンさんが了承)。50 件未満なら今のとおり追従に戻る。500 件の上限で落とす側は、最後に読み足した側と反対にし、そのために message の core の `getTimelineRange` に `side` を足す。

いちばん自信の無い点: chat の `at` で開いたときの位置合わせ (Decision 5)。happy-dom は配置を計算しないので、件を見える位置に置くことは browser-check (chromium) でしか確かめられない。実装の初め (tasks 0.3) に chromium で試作して確かめ、思ったとおりに動かなければ止めて報告する。

戻せる判断の一覧: 離れるときとやめるときの確かめに `window.confirm` を使う (Decision 8)、`at` の前後の件数 (25)、`at` を書くまでの待ち (300 ms)、印の行の書き方 (保存させないので編集欄の中だけ)、`target` が空の引数を落とすこと、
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

### Decision 5: chat の timeline の位置を `at` で表す

2026-12-22 にナンさんと決めた形: 読んでいる位置は、ページに区切らず、画面の上端の件の ID で URL の `at` に出し続ける。`at` の値は type と ID (`messages/<id>`)。

- `at` の値の解析は `client-web/src/ui/chat/anchor.ts` の 1 か所に置く (`parseAnchor`・`formatAnchor`)。type は record-types.ts の `messages` のテーブル定義の名前から作り、文字列で書かない。
- `use-timeline.ts` の読む形に `{ kind: 'around', anchor }` を足す。開くときと `at` が外から替わったときに、`at` が空でなければこの形で始める。読む関数は:
  1. `getMessage(id)`。削除されていなければ、その件のカーソルの前 25 件 (`getTimeline({ before })`) と後 25 件 (`getTimeline({ after })`) とその件を並べ、その件に印を付ける
  2. 削除済みならその件の (作成時刻, ID)、まだ届いていなければ ID (UUIDv7) の時刻と ID をカーソルにし、その前後をそれぞれ 25 件まで読む (印は付けない。「この件は timeline にありません」)。
     message の ID は post の operation の関数の中で `uuidv7()` で作り、作成時刻はその operation の時刻 (これも `uuidv7()` の時刻) なので、差は同じ記録の中の数ミリ秒の見込み (推測。`client-core/src/plugin/builtin/message/index.ts` の `post` と `operation-log.ts` を読んだ)
  3. 位置が求められない (type が違う、ID から時刻が読めない) か、前後に件が無ければ、追従の形と同じ最新の件を読む (同じ知らせ)
- 最初の結果が届いたら、件があれば描いた最初と最後の件で止めた形 (`frozen`) に移し (以後の変化は、止めた形の読み直しになる)、無ければ追従の形 (`following`) に移す。
  「無い」の知らせと印の件は結果に付けず、`at` から始めたときの状態として composable に持ち、`at` が外から替わるまで残す (形が替わると結果は読み直されるので、結果に付けるとすぐ消える)。
- 読んでいる位置を書く: `use-timeline-scroll.ts` が、追従していない間の scroll の知らせのたびに 300 ms の時計を始め直し、鳴ったら見えている最上の件 (`findAnchor` の最初の件) を `useTimeline` の `writeAnchor` に渡す。
  `writeAnchor` は `formatAnchor` した値を覚えてから、`useLink().screen(chatUi.target('timeline', { q, at }))` に `router.replace` する。追従に戻ったら `at` を空にして同じく `replace` する。
  route の `at` の監視は、覚えた値と同じなら何もしない (自分で書いた `at` では開き直さない)。外から替わったときだけ、その `at` で始め直し、スクロールの位置合わせも最初の描画と同じにやり直す (`use-timeline-scroll.ts` の「描いた」の印を戻す)。
  `replace` はスクロールが止まってからの 1 回にする (Safari は `replaceState` の回数を制限している)。
- 件のリンクは `RouterLink` で、押す前に `at` を書き換えない (1 つ前の案。読んでいる位置を書き続けるので要らない。戻ると、移る前に上端に見えていた件の位置で開く)。修飾キー・中ボタンはブラウザの既定 (新しいタブ)。
- 下端での読み足し (`loadNewer`。止めた形の `to` を後ろへ広げる): 下端まで読み進めたら、後の件の数 (読み直しの新着の数) が 50 件未満なら追従に戻す (`setFollowing(true)` の今の動き)。50 件以上なら、`getTimeline({ after, limit: 50 })` で読み、`to` をその最後の件にする。
  止めた形に、最後に読み足した側 (`grow: 'older' | 'newer'`。`at` から始めたときと上端で読み足したときは `older`) を持たせる。
  読み直しは、`older` なら今のとおり `getTimelineRange({ side: 'oldest', limit: 501 })` で古い側の 500 件を描いて残りを新着に数え、`newer` なら `side: 'newest'` で新しい側の 500 件を描いて、描いていない古い件があれば上端で読み足せるようにする。
  範囲の途中に件が届いて超えたときも、この側で決まる (決めるのは読み直しの 1 か所のまま。読んでいる端の件を消さない)。
- 位置合わせ (印の件を一覧の上端に置く) は、`use-timeline-scroll.ts` の 1 つの関数 (`placeItem`) に閉じる。変えるときはここだけを替える。
  上端に置くのは、書く `at` も上端に見えている件だから (上から 3 分の 1 に置く初めの案では、開き直すたびに書く件が上へずれていく)。スクロールが止まったときの上端の件は 1 px の余裕を見て選ぶ (上端に置いた件の上の件が、小数の位置の丸めで選ばれないように)。
  2026-12-22 に chromium (browser-check の場面「timeline の at」) で、置いた直後の scroll の知らせで読み足し・追従・`at` の書き換えが起きないこと、読み込み直しと戻るで同じ件が上端に来ることを確かめた。
  置いた後に一覧が埋まらない (スクロールできない) ときは、scroll の知らせが来ないので、同じ場所で、後の件が 50 件未満なら追従に戻し、50 件以上なら `loadNewer` する。
- 理由: ページ番号は新しい投稿で指す内容が変わり、ページの区切りでは読んだ位置が 50 件単位でしか残らない。上端の件の ID なら 1 件単位で残り、新しい投稿が増えてもずれない (ナンさんの「URL で位置を特定できるように」)。
  type を付けるのは、[5] で timeline に message 以外が混ざる (検索の実行器のカーソルは (createdAt, id, source)) ときに、URL の形を変えずに済むようにするため。
- 戻しにくい: `at` の値の形 (`messages/<id>`) は URL に残る (「ユーザーが判断する点」の 1)。守る仕組み: composable のテスト (node。読む件と形の移り、自分で書いた `at` で開き直さないこと、無い件の位置)、`anchor.ts` のテスト、DOM のテスト (印と「無い」の表示、URL の書き換え)、browser-check (chromium で、件が見える位置にあること)。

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
- [編集中に他の端末の edit が届いたことは、保存するまで競合にならない (知らせるだけ)] → architecture.md の「note の版」で決めたとおり。保存の後に「競合をまとめる」が出る

## Migration Plan

保存するデータは変えない (client-core は message の core の `getTimelineRange` に `side` を足すだけ。呼び手は timeline・`client-web/scripts/check-page/check-page.ts`・テスト)。URL の `message/...` は「この画面はありません」になる (ナンさんのブックマークがあれば `chat/...` に直す)。戻すときはコードを戻すだけ。
