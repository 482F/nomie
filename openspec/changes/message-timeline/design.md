# Design

## ユーザーが判断する点

戻せない判断は無い。URL に残る名前 (UI プラグインの `message`、画面の `timeline`、引数の `q`、予約語の `r`) は 2026-11-14 に決めたとおりで、保存するデータも operation の形式も変えない。
確かめていない前提に乗る判断と、backlog で決めた形から外れる点を挙げる。

1. **スクロールの振る舞いは chromium (PC) でしか確かめない** (Decision 5)。下端に合わせる・上端で読み足して位置を保つ・下端にいれば新着に追従する、はブラウザの配置に依る。
   happy-dom は配置を計算しないので、DOM のテストは要素の寸法を差し替えて判定の筋道だけを試し、実際の配置は `browser-check.ts` (headless の chromium) で確かめる。
   Firefox・Safari・スマートフォンは確かめない (backlog の鍵導出と同じく、使い始める前に実機で確かめる項目に足す)。
   振る舞いは配置について前提を置く: スクロールするのは 1 つの要素、件は上から古い順の通常の並び (`flex-direction: column-reverse` にしない)、その要素は `overflow-anchor: none`。位置は composable が保つ (追従していない間は、描き直しのたびに、見えている最上の件を同じ位置に置く)。
   ブラウザ自身の位置合わせ (scroll anchoring) に任せないのは、Safari が持たないことがあり、また上端に読み足したときに働かないことがあって、ブラウザごとに振る舞いが分かれるため (どちらも未確認で、browser-check で chromium だけ確かめる)。
   見た目を作り直すときの制約として、architecture.md と部品の先頭に書く。browser-check は `pnpm run check` に入らない (サンドボックスでは chromium が起動しない) ので、崩れを落とす仕組みは、見た目を変えたときに手で走らせる browser-check だけである。
   - 勧める案: このまま進める。代わりに、配置の前提を書き、browser-check に timeline の場面を足す
2. **投稿欄は Ctrl+Enter (macOS は Cmd+Enter) で送り、Enter は改行にする** (Decision 6。2026-12-15 にナンさんが選んだ)。変換中のキー (`isComposing`。Safari の古い形の `keyCode === 229` も見る) では送らない。
   変換中の扱いは chromium の headless で確かめられるのは合成したイベントまでで、実際の IME (macOS・Windows・スマートフォン) では確かめない。
   - 決めたこと: Ctrl/Cmd+Enter で送る (変換の確定と取り違えない)。比べた案は Enter で送る形 (Slack と同じ。短い投稿の手数は少ない)。送るキーの判定は `PostForm.vue` の 1 か所
3. **backlog で決めた形から、この change では作らないもの** (Decision 1・7)。どれも後から足せる (保存するものが無い)。
   - 「各件を type で振り分けて描く」: `getTimeline` は message だけを返し、type の混ざる一覧は [5] の検索で初めて現れる。振り分けの先が 1 つしか無い分岐を今は置かない ([5] に移す)
   - 型付きの `link()` と、使えないワークスペースでリンクを出さないこと: 画面から別の画面へのリンクがまだ無い。型付きの行き先 (`target`) だけを作り、既定の画面に使う
   - timeline の各件の編集・削除の操作: 1 件の画面 ([3] の 5。競合のマージと一緒) で作る。timeline は編集済み・競合の印だけを出す
4. **表示中の範囲を変化のたびに丸ごと読み直し、表示は 500 件までにする** (Decision 4・5)。backlog の「`changed` では表示中の範囲を読み直す」のとおり。
   範囲に上限を置かないと、読み直しが重くなるだけでなく、1 つの文に渡せる値の数 (tsutil の 32766) を超えて timeline 全体が失敗する。そこで表示は 500 件までにし、超えたら新しい側を描かない (描かない件は新着として数える)。上に読み足したときも、範囲の途中に件が届いて 500 件を超えたときも、同じく新しい側を落とす (読んでいる件と、それより古い件が消えないように)。
   下端で追従している間は最新の 50 件だけを読む。何件で遅くなるかは測っていない。
   - 勧める案: このまま進め、browser-check (chromium・sqlite-wasm・OPFS。本番と同じ形) で、1,000 件のワークスペースで最新の 50 件と 500 件の範囲を読み直す時間を測って記録する。
     遅ければ、件数を減らすか、record 単位の購読 (backlog の client-web) を考える
5. **同期で後から増える古い件** (Decision 5)。新しい端末で開くと、timeline は同期の途中から描かれる。「先頭に届いた」を一度決めると戻らない形では、同期が済んでも古い件を読めない。
   この change では、表示中の最古の件より古い件があるかを変化のたびに確かめ直し、ある間は上端で読み足せるようにするだけにする。「古い件が届いた」ことを知らせる表示は作らない。
   - 勧める案: 確かめ直すだけにする (見せ方は、未読と一緒に決める)

## Context

- backlog の [3] の 4 の 3 (`message-timeline`) と、「決めた未決事項 (2026-11-14)」の `defineUi`・timeline・投稿欄・ログイン。
- 外枠 (`ui-shell`) は、URL から登録を探して識別子を `provideWorkspaceId` で渡し、画面の場所に「この画面はありません」を出している (`client-web/src/shell/WorkspacePage.vue`)。
  既定の画面 (`message/timeline?q=@type:messages`) は `client-web/src/shell/url.ts` に文字列で書いてある。
- 部品は `useWorkspace(defs)` で、識別子からハンドルを引いて `select` した状態 (`ready` なら公開面 `plugins` と `watch`) を受け取る (`client-web/src/workspace/use-workspace.ts`)。
  architecture.md の「DI と Vue」は、ワークスペースごとに変わるもの (ハンドル・公開面) を provide しない、と決めている (横断検索の結果の 1 件ごとに上書きするのは識別子だけで済むように)。
- 同期の追いつきは Lamport の順のページで届き、ページごとに `changed` が出る。`watch` は実行中に変化が来ると結果を捨てて実行し直す (`client-core/src/watch.ts`)。
- ハンドルの `watch(fn, { next, error })` は、読む関数を追跡用の面で実行し、依存に当たる `changed` で実行し直す (`client-core/src/watch.ts`)。
- message の core は `getTimeline({ limit, before?, after? })` (削除されていない message を (作成時刻, ID) の順。返す順は古い順)。表示中の範囲 (2 つのカーソルの間) を読む口は無い。
- 見た目は後からナンさんが変える (2026-12-15)。この change で作る見た目は仮のもの。

## Goals / Non-Goals

Goals:

- UI プラグインを宣言し、部品が今のワークスペースの型付きの公開面を受け取る仕組み (`defineUi`)。補完が効くこと
- 外枠が、URL の UI プラグインと画面で部品を選んで描くこと
- message の timeline の画面と投稿欄 (本文だけ)
- 振る舞い (範囲・追従・読み足し・新着・投稿) を、見た目から分けて置くこと (見た目を作り直しても振る舞いとテストが残る)

Non-Goals:

- タグ (投稿欄でのタグ・timeline でのタグの表示とまとめて引く口・タグの名前の重なり): `message-tags`
- 編集・削除・競合のマージ・1 件へのリンク: [3] の 5
- 検索 (`@type:messages` 以外の q)・type の振り分け・thumbnail・「新しい結果 N 件」: [5]
- 未読と、途中に入った投稿の印: 未読と合わせて決める (backlog)
- スタイル (色の変数・i18n・レイアウト): 後からナンさんが作る。この change の CSS は、timeline の一覧を固定の高さで内側にスクロールさせる最小のものだけ
- 画面から画面へのリンク (`link()`): 置くときに作る

## Decisions

### Decision 1: `defineUi` の形と、型付きの行き先

`client-web/src/ui/define-ui.ts`:

```ts
export const messageUi = defineUi()
  .name('message')
  .plugins({ message: messagePluginDef })
  .screens({ timeline: { params: ['q'] } })
  .define()
```

- 宣言は名前 → プラグインの組 → 画面の順の builder (補完が、書いている位置の文脈の型から出る)。画面の `params` は URL の query の名前で、値は文字列 (URL に無ければ空文字列)。
- 宣言の composable (画面の部品の setup で呼ぶ):
  - `usePlugins()`: 宣言した組の公開面 (`operator`・`can`・`core`)。`.value` を読むたびに今の状態から求める
  - `useWatch(fn)` / `useWatch(source, fn)`: Decision 3
  - `useParams(screen)`: 今の URL の引数 (`{ q: string }`。`.value` を読むたびに求める)
  - `useCurrentUser()`: 今のワークスペースのログイン中のユーザ (`useHandleStatus` の `user`)
  - `usePlugins`・`useWatch`・`useCurrentUser` は、宣言した組で `useWorkspace(definition.plugins)` を呼び、inject した識別子から引く (ハンドルと公開面を provide しない。architecture.md「DI と Vue」のとおり)。
    どれも今の状態に追従する: `usePlugins()` は読むたびに今の公開面を求める (読んだ時点で `ready` でなければ例外。Vue の computed は getter が投げた後の読み直しで例外を投げずに undefined を返すので、computed にしない)、`useWatch` はハンドルが替わると購読し直し、`ready` でなくなれば `error`、`useCurrentUser` は今のハンドルのユーザ。
    setup の時点の値で固めない (画面の中で識別子を上書きした部品の値が後から変わっても、前のワークスペースに書かないように)。識別子が無ければ setup で例外
  - `useParams(screen)` は、今の route の UI プラグインと画面が宣言と合わなければ例外 (別の画面の引数を読む間違いを防ぐ)
- `target(screen, params)`: 画面の行き先 (`ScreenTarget`。UI プラグインと画面の名前と query)。画面の名前と引数の名前を型で縛る。外枠の `url.ts` が route にする。
  既定の画面は `messageUi.target('timeline', { q: '@type:messages' })` と書く (今は url.ts に文字列で書いてある。宣言と文字列で結びつかないようにする)。
- `implement({ timeline: TimelineScreen })`: 宣言した画面ごとの部品を結びつけ (足りない・余る画面は型エラー)、外枠に登録する値にする。
  宣言のファイルは部品を import せず、部品は宣言を import する (import が循環しない。2026-11-14 に決めた理由)。
- 戻せる。前提: 補完が出ることを、この環境の試作で確かめた (`.plugins({...}).` で `screens`、`usePlugins().value.` で `message` (試作の時点は `.value` を持たず、`usePlugins().` で確かめた。補完のテストは `.value.` の位置で確かめる)、`useWatch((p) => p.message.core.` で core の関数だけ、`useParams('timeline').value.` で `q`、`target('` で `timeline`)。
  補完は test の型検査と同じく、client-web の宣言ファイル (`dist-types`) を通る (ルートの `type-check` の後で動く。今の `check` の順のまま)。
- 守る仕組み: 補完のテスト (`test/src/client-web/ui/define-ui.completion.spec.ts`)、型のテスト (`target` の誤った画面・引数、`implement` の足りない画面が型エラー)、実行時の例外 (`ready` でない・別の画面の引数)。
- 採らなかった案: `link()` を今作る。使う画面が無く、形 (今のワークスペースの区間を route から取るか、項目から取るか) は、横断検索の結果の 1 件からのリンクと一緒に決める方がよい。

### Decision 2: 登録と画面の置き場所。ワークスペースが替わったら画面を付け直す

- `client-web/src/shell/ui-plugins.ts`: `registerUiPlugins([messageUiPlugin])` で登録の一覧を作る。名前が空・予約語 (`r`)・重なりなら例外 (module を読んだ時点で落ちる。テストで確かめる)。
  既定の画面 (`defaultScreen`) もここに置く (url.ts から移す。router と、項目の link を作る部品が使う)。url.ts の `screenLocation`・`workspaceLocation` は既定の引数を持たず、呼ぶ側が行き先を渡す (url.ts が UI プラグインを import しないように。import が循環しない)。
- `client-web/src/shell/ScreenHost.vue` (WorkspacePage の中、外枠のヘッダの下):
  - URL の `ui` と `screen` で登録から部品を選ぶ。無ければ「この画面はありません」(今の NotFoundPage)
  - `useWorkspace(plugin.definition.plugins)` の状態で出し分ける: `ready` なら画面の部品を描く、`unavailable` なら「この画面は、このワークスペースでは使えません」、`failed` は外枠のヘッダが理由を出すので何も描かない
  - UI プラグインが替わると `useWorkspace` の組が替わるので、置き場所そのものを UI プラグインの名前で付け直す (WorkspacePage の `key`)
- 画面の部品は、ハンドル (識別子が同じでもハンドルが替われば) ごとに付け直す (`key`)。composable も今の状態に追従する (Decision 1) ので、付け直すのは画面の状態を持ち越さないためである。
  - 理由: backlog は「`useWatch` は部品が外れたら止め、ワークスペースが変わったら購読し直す」とした。画面の状態 (表示中の範囲・スクロール・投稿欄の本文) もワークスペースごとのものなので、
    購読だけを付け替えるより、画面ごと付け直す方が、別のワークスペースの状態を持ち越す間違いが起きない
  - 撤回で変わる範囲: 置き場所の `key` の 1 か所
- 戻せる。守る仕組み: DOM のテスト (別のワークスペースの URL に移ると、画面の状態が持ち越されず、前のワークスペースの購読が止まる)。

### Decision 3: `useWatch`

- `useWatch(fn)`: setup で `watch` を始め、状態 (`loading` → `ready` (値) か `error`) を浅い ref で返す。部品が外れたら止める。
- `useWatch(source, fn)`: `source` (Vue の getter) の値が変わるたびに、前の `watch` を止めて、新しい値で始め直す。始め直しの間は前の結果を残す (読み込み中に戻さない。timeline が読み足しのたびに空にならないように)。
  timeline の表示中の範囲を `source` にする。
- ワークスペースが閉じていて `watch` が例外を投げたら、`error` にする。ハンドルが替われば購読し直し、状態が `ready` でなくなれば止めて `error` にする。
- 戻せる。守る仕組み: DOM のテスト (Worker の本体の側につないだ部品で呼ぶ)。

### Decision 4: 表示中の範囲を、カーソルの区間で読み直す (`getTimelineRange`)

- message の core に `getTimelineRange({ from, to, limit })` を足す。削除されていない message のうち、(作成時刻, ID) が `from` 以上 `to` 以下のものから、古い側の `limit` 件を古い順に返す (表示の上限で落とすのは新しい側。読んでいる件を消さない)。
- timeline の読む関数は 2 つの形を持つ:
  - 追従している間 (下端にいる): `getTimeline({ limit: n + 1 })` で最新の n 件と、それより古い件があるか。n は 50 から始め、要素が埋まらないときだけ 50 ずつ増やす (Decision 5)。追従している形に入り直すと 50 に戻す
  - 追従していない間: 表示中の範囲 `{ from, to }` を `getTimelineRange({ from, to, limit: 501 })` で読み、501 件あれば最後の 1 件を描かず、新着は描いた最後の件 (500 件目) より後を数える (落とした件は新着に数える。`to` は動かさない)。
    古い件があるか (`getTimeline({ before: from, limit: 1 })`) と新着の数 (`getTimeline({ after: <描いた最後の件>, limit: 100 })`) も読む
- どちらの形も、1 回に読むのは多くて 500 件と少し (1 つの文に渡せる値の数を超えない)。
- 理由: backlog は「`changed` では表示中の範囲を読み直す (編集と削除も反映する)」「後から同期されたオフラインの投稿は途中に入り、新着に数えない」とした。
  `getTimeline` は件数で区切るので、途中に投稿が入ると、同じ件数で読み直した範囲の端がずれる (表示していた件が押し出されるか、表示していなかった件が入る)。カーソルの区間なら端が動かない。
- 比べた案: 画面の側で、`after` に「最初の件の直前」の位置を作って件数で読む (ID の比較の規則を画面が知ることになり、件数が足りないと読み直しを繰り返す)。
- 戻せる (core の関数は形式の記録に入らない。`describePluginFormat` は type の版と body とテーブル定義だけ)。読む範囲は messages と版の表で、今の `getTimeline` と同じ (読む範囲の検査が通る)。
- 守る仕組み: builtin-message の spec のシナリオのテスト。

### Decision 5: timeline の振る舞いを composable に置き、見た目から分ける

- `client-web/src/ui/message/use-timeline.ts` (`useTimeline()`): 読む形と範囲・古い件があるか・読み足しの状態・新着の数を持ち、操作 (`loadOlder`・`setFollowing`・`showLatest`) を出す。DOM を知らない。
  - 開いたら追従している形 (最新の 50 件)
  - 古い件があるかは、読み直すたびに確かめ直す (一度「先頭に届いた」と決めて戻さない形にしない。同期で古い件が後から増えるので)
  - `setFollowing(false)` (下端を離れた): 表示中の最初と最後の件で範囲を止める。`setFollowing(true)` (下端に来た) と `showLatest()`: 追従している形 (最新の 50 件) に戻る
  - `loadOlder()`: 追従していない間だけ使う (上端は、スクロールできる要素でしか起きない)。`getTimeline({ before: from, limit: 50 })` を 1 回読んで (追跡しない) `from` をその最古の件にする (`to` は動かさない)。範囲が 500 件を超えたときに新しい側を落とすのは読み直し (501 件読んで最後を描かない) の 1 か所で決め、範囲の途中に件が届いたときと同じにする。
    読み足しの間は重ねて読まない。読む間に形が変わったら (`showLatest`・`setFollowing(true)`・ハンドルの替わり)、届いた結果を捨てる (世代の番号で見分ける)
  - `growLatest()`: 追従している間に、要素が埋まらないとき n を 50 増やす (古い件がある間だけ)
  - 新着の数: 追従していない間、`to` より後の件数 (100 件で打ち切り、「新着 100 件以上」)。途中に入った件は `to` より前なので数えない
- `client-web/src/ui/message/use-timeline-scroll.ts` (`useTimelineScroll(container, timeline)`): スクロールする要素の寸法から判定する。
  - 判定はスクロールの知らせのときだけ行う: 下端から 24px 以内なら `setFollowing(true)`、離れたら `setFollowing(false)` (どちらも形が変わるときだけ)。上端から 24px 以内で、古い件があれば `loadOlder`
  - 件の描き直しの後: 追従しているなら下端へ。追従していなければ、描き直しの前に見えていた最上の件 (消えていれば、その次に新しい件) を、要素の上端からの同じ位置に置く。
    読み足し、範囲の途中に入った件、編集で高さの変わった件、削除で消えた件、上限で新しい側を落としたこと、のどれでも、読んでいる件が動かないように
  - 初めて描いたときは下端へ。追従している間に、描いた件が要素を埋めずスクロールできなければ、`growLatest()` (古い件が無くなるか埋まるまで。追従したままなので新着は描かれる)
  - 配置の前提: スクロールするのは渡した 1 つの要素、件は通常の並び、その要素は `overflow-anchor: none`、その要素の中には件だけを置く (「ユーザーが判断する点」の 1)。部品の先頭と architecture.md に書く。
    最後の 1 つは browser-check で見つけた: 読み足し中の表示を一覧の中に置くと、出たときと消えたときにその高さの分だけ件が飛ぶ (位置を戻すのは件の描き直しのときだけなので)。読み足し中の表示は一覧の外に重ねて出す
- 部品 (`TimelineScreen.vue`・`TimelineItem.vue`・`PostForm.vue`) は、composable の状態を描き、操作を呼ぶだけにする。見た目を作り直すときは部品だけを書き換える。
- 戻せる。前提 (未確認): スクロールの配置はブラウザに依る (「ユーザーが判断する点」の 1)。
- 守る仕組み: `useTimeline` のテスト (同期で古い件が増える場合を含む)、DOM のテスト (要素の寸法を差し替えてスクロールの知らせを出す)、browser-check (chromium の実際の配置。`check` の外)。

### Decision 6: 投稿欄

- ログイン中のユーザが null なら、投稿欄の場所に「ログインして投稿」を出す (ログインのダイアログは外枠のヘッダにある。UI プラグインから外枠のダイアログを開く口は、要るまで作らない (2026-11-14 に決めた))。
- 本文だけ。空白だけの本文は送らない。送る間はボタンを押せない。`operator.post(text, [])`。
- 送れたら本文を空にし、`showLatest()` で下端へ移る (上に読み進めていても、自分の投稿を見せる)。失敗したら理由 (外枠の `errorLabel`) を出し、本文を残す。
- Ctrl+Enter か Cmd+Enter (`ctrlKey || metaKey`) で送り、Enter だけなら改行 (textarea の既定のまま)。変換中 (`isComposing`、または `keyCode === 229`) は送らない (「ユーザーが判断する点」の 2)。
- 送る手順 (空白の検査・送る間・成功と失敗) は `use-post-form.ts` (`usePostForm(send)`) に置く。失敗は、画面の上では起こせない (message の `post` に allow は無く、ワークスペースが閉じると画面ごと外れる) ので、失敗する `send` を渡したテストで確かめる。
- 戻せる。守る仕組み: `usePostForm` のテスト (送る・失敗)、DOM のテスト (ログインの前後、Ctrl/Cmd+Enter で送る、Enter だけでは送らない、変換中は送らない)。

### Decision 7: 各件の描き方

- 投稿者 (handle。null なら「名前なし」)、作成時刻 (端末の地域の形式で日時)、本文 (改行を保つ)、編集済み・競合の印。削除済みは `getTimeline` と `getTimelineRange` が返さない。
- type の振り分けは置かない (「ユーザーが判断する点」の 3)。
- 戻せる。

### Decision 8: q の扱い

- `useParams('timeline').q` が `@type:messages` (前後の空白を除いて比べる) なら timeline。それ以外 (空を含む) は「この検索はまだ使えません」と q を出す (backlog のとおり)。
- 戻せる。

## Risks / Trade-offs

- 表示中の範囲を丸ごと読み直すので、読み足すほど、変化のたびの読み直しが大きくなる (500 件まで。「ユーザーが判断する点」の 4)。
- 同期の追いつきの間はページごとに `changed` が出て、`watch` は実行中の結果を捨てて読み直す。読み直しが長いと、追いつきの間は古い表示か読み込み中のまま止まって見える (推測。browser-check の計測で見る)。
- `messages` の表に (作成時刻, ID) の索引が無い。`getTimeline` も `getTimelineRange` も全件を並べ替える。件数が増えて遅ければ、索引を足す (テーブル定義の変更。作り直しで入る)。この change では測るだけにする。
- 下端の判定の幅 (24px) と 1 回に読む件数 (50) は仮の値。見た目を作り直すときに合わせる。
- 時計のずれた端末の投稿は作成時刻の順で前後する (message の core のとおり)。未来の時刻の投稿は、後から来た投稿より下に残る。

## Migration Plan

保存するデータと形式は変えない。既定の画面の URL も変えない (`ui-shell` と同じ `message/timeline?q=@type:messages`)。
