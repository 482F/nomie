# Design

## ユーザーが判断する点

戻せない判断は無い。URL に残る名前 (UI プラグインの `message`、画面の `timeline`、引数の `q`、予約語の `r`) は 2026-11-14 に決めたとおりで、保存するデータも operation の形式も変えない。
確かめていない前提に乗る判断と、backlog で決めた形から外れる点を挙げる。

1. **スクロールの振る舞いは chromium (PC) でしか確かめない** (Decision 5)。下端に合わせる・上端で読み足して位置を保つ・下端にいれば新着に追従する、はブラウザの配置に依る。
   happy-dom は配置を計算しないので、DOM のテストは要素の寸法を差し替えて判定の筋道だけを試し、実際の配置は `browser-check.ts` (headless の chromium) で確かめる。
   Firefox・Safari・スマートフォンは確かめない (backlog の鍵導出と同じく、使い始める前に実機で確かめる項目に足す)。
   - 勧める案: このまま進める。見た目を作り直すときに、同じ確認 (`browser-check.ts` の timeline のシナリオ) を走らせれば崩れに気づける
2. **投稿欄は Enter で送り、Shift+Enter で改行する** (Decision 6)。日本語の変換を確定する Enter では送らない (`isComposing`。Safari の古い形の `keyCode === 229` も見る)。
   変換中の扱いは chromium の headless で確かめられるのは合成したイベントまでで、実際の IME (macOS・Windows・スマートフォン) では確かめない。
   - 勧める案: Enter で送る (Slack と同じ)。比べた案は Ctrl+Enter (Cmd+Enter) で送る形 (変換の確定と取り違えないが、短い投稿の多い使い方では手数が増える)
3. **backlog で決めた形から、この change では作らないもの** (Decision 1・7)。どれも後から足せる (保存するものが無い)。
   - 「各件を type で振り分けて描く」: `getTimeline` は message だけを返し、type の混ざる一覧は [5] の検索で初めて現れる。振り分けの先が 1 つしか無い分岐を今は置かない ([5] に移す)
   - 型付きの `link()` と、使えないワークスペースでリンクを出さないこと: 画面から別の画面へのリンクがまだ無い。型付きの行き先 (`target`) だけを作り、既定の画面に使う
   - timeline の各件の編集・削除の操作: 1 件の画面 ([3] の 5。競合のマージと一緒) で作る。timeline は編集済み・競合の印だけを出す
4. **表示中の範囲を変化のたびに丸ごと読み直す** (Decision 4)。backlog の「`changed` では表示中の範囲を読み直す」のとおり。読み足すほど 1 回の読み直しが大きくなり、
   下端で追従している間は新着のぶん範囲が伸び続ける (開いている間は縮めない)。何件で遅くなるかは測っていない。
   - 勧める案: このまま進め、browser-check で 1,000 件を読み足したときの読み直しの時間を測って記録する。遅ければ record 単位の購読 (backlog の client-web) か、範囲を縮める形を考える

## Context

- backlog の [3] の 4 の 3 (`message-timeline`) と、「決めた未決事項 (2026-11-14)」の `defineUi`・timeline・投稿欄・ログイン。
- 外枠 (`ui-shell`) は、URL から登録を探して識別子を `provideWorkspaceId` で渡し、画面の場所に「この画面はありません」を出している (`client-web/src/shell/WorkspacePage.vue`)。
  既定の画面 (`message/timeline?q=@type:messages`) は `client-web/src/shell/url.ts` に文字列で書いてある。
- 部品は `useWorkspace(defs)` で、識別子からハンドルを引いて `select` した状態 (`ready` なら公開面 `plugins` と `watch`) を受け取る (`client-web/src/workspace/use-workspace.ts`)。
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
  - `usePlugins()`: 宣言した組の公開面 (`operator`・`can`・`core`)
  - `useWatch(fn)` / `useWatch(source, fn)`: Decision 3
  - `useParams(screen)`: 今の URL の引数 (`{ q: string }`。computed)
  - `useCurrentUser()`: 今のワークスペースのログイン中のユーザ (`useHandleStatus` の `user`)
  - どれも、置き場所 (Decision 2) が渡した文脈を inject する。文脈が無い (UI プラグインの画面の外) か、別の UI プラグインの画面で呼ぶと例外
- `target(screen, params)`: 画面の行き先 (`ScreenTarget`。UI プラグインと画面の名前と query)。画面の名前と引数の名前を型で縛る。外枠の `url.ts` が route にする。
  既定の画面は `messageUi.target('timeline', { q: '@type:messages' })` と書く (今は url.ts に文字列で書いてある。宣言と文字列で結びつかないようにする)。
- `implement({ timeline: TimelineScreen })`: 宣言した画面ごとの部品を結びつけ (足りない・余る画面は型エラー)、外枠に登録する値にする。
  宣言のファイルは部品を import せず、部品は宣言を import する (import が循環しない。2026-11-14 に決めた理由)。
- 戻せる。前提: 補完が出ることを、この環境の試作で確かめた (`.plugins({...}).` で `screens`、`usePlugins().` で `message`、`useWatch((p) => p.message.core.` で core の関数だけ、`useParams('timeline').value.` で `q`、`target('` で `timeline`)。
  補完は test の型検査と同じく、client-web の宣言ファイル (`dist-types`) を通る (ルートの `type-check` の後で動く。今の `check` の順のまま)。
- 守る仕組み: 補完のテスト (`test/src/client-web/ui/define-ui.completion.spec.ts`)、型のテスト (`target` の誤った画面・引数、`implement` の足りない画面が型エラー)、実行時の例外 (文脈の外・別の UI プラグインの画面)。
- 採らなかった案: `link()` を今作る。使う画面が無く、形 (今のワークスペースの区間を route から取るか、項目から取るか) は、横断検索の結果の 1 件からのリンクと一緒に決める方がよい。

### Decision 2: 登録と画面の置き場所。ワークスペースが替わったら画面を付け直す

- `client-web/src/shell/ui-plugins.ts`: `registerUiPlugins([messageUiPlugin])` で登録の一覧を作る。名前が空・予約語 (`r`)・重なりなら例外 (module を読んだ時点で落ちる。テストで確かめる)。
  既定の画面 (`defaultScreen`) もここに置く (url.ts から移す。router が使う)。
- `client-web/src/shell/ScreenHost.vue` (WorkspacePage の中、外枠のヘッダの下):
  - URL の `ui` と `screen` で登録から部品を選ぶ。無ければ「この画面はありません」(今の NotFoundPage)
  - `useWorkspace(plugin.definition.plugins)` の状態で出し分ける: `ready` なら画面の部品を描く、`unavailable` なら「この画面は、このワークスペースでは使えません」、`failed` は外枠のヘッダが理由を出すので何も描かない
  - UI プラグインが替わると `useWorkspace` の組が替わるので、置き場所そのものを UI プラグインの名前で付け直す (WorkspacePage の `key`)
- 画面の部品は、ハンドル (識別子が同じでもハンドルが替われば) ごとに付け直す (`key`)。置き場所は、そのハンドルと公開面を画面の文脈として渡し、画面は setup の時点の値を使う。
  - 理由: backlog は「`useWatch` は部品が外れたら止め、ワークスペースが変わったら購読し直す」とした。画面の状態 (表示中の範囲・スクロール・投稿欄の本文) もワークスペースごとのものなので、
    購読だけを付け替えるより、画面ごと付け直す方が、別のワークスペースの状態を持ち越す間違いが起きない
  - 撤回で変わる範囲: 置き場所の `key` と、文脈を値で渡すこと (define-ui.ts の 1 か所)
- 戻せる。守る仕組み: DOM のテスト (別のワークスペースの URL に移ると、画面の状態が持ち越されず、前のワークスペースの購読が止まる)。

### Decision 3: `useWatch`

- `useWatch(fn)`: setup で `watch` を始め、状態 (`loading` → `ready` (値) か `error`) を浅い ref で返す。部品が外れたら止める。
- `useWatch(source, fn)`: `source` (Vue の getter) の値が変わるたびに、前の `watch` を止めて、新しい値で始め直す。始め直しの間は前の結果を残す (読み込み中に戻さない。timeline が読み足しのたびに空にならないように)。
  timeline の表示中の範囲を `source` にする。
- ワークスペースが閉じていて `watch` が例外を投げたら、`error` にする。
- 戻せる。守る仕組み: node の project のテスト (`helper/vue.ts` の最小の木で、文脈を渡した部品で呼ぶ)。

### Decision 4: 表示中の範囲を、カーソルの区間で読み直す (`getTimelineRange`)

- message の core に `getTimelineRange({ from, to? })` を足す。削除されていない message のうち、(作成時刻, ID) が `from` 以上で、`to` があれば `to` 以下のものを古い順に返す (件数の上限は無い)。
- timeline の表示中の範囲は `{ from, to }` (`to` は `'latest'` (最新まで) かカーソル)。読む関数は、
  - `from` が無ければ (開いた直後) `getTimeline({ limit: 50 })`
  - あれば `getTimelineRange({ from, to })` と、`to` がカーソルなら新着の数 (`getTimeline({ after: to, limit: 100 })` の件数)
- 理由: backlog は「`changed` では表示中の範囲を読み直す (編集と削除も反映する)」「後から同期されたオフラインの投稿は途中に入り、新着に数えない」とした。
  `getTimeline` は件数で区切るので、途中に投稿が入ると、同じ件数で読み直した範囲の端がずれる (表示していた件が押し出されるか、表示していなかった件が入る)。カーソルの区間なら端が動かない。
- 比べた案: 画面の側で、`after` に「最初の件の直前」の位置を作って件数で読む (ID の比較の規則を画面が知ることになり、件数が足りないと読み直しを繰り返す)。
- 戻せる (core の関数は形式の記録に入らない。`describePluginFormat` は type の版と body とテーブル定義だけ)。読む範囲は messages と版の表で、今の `getTimeline` と同じ (読む範囲の検査が通る)。
- 守る仕組み: builtin-message の spec のシナリオのテスト。

### Decision 5: timeline の振る舞いを composable に置き、見た目から分ける

- `client-web/src/ui/message/use-timeline.ts` (`useTimeline()`): 表示中の範囲・追従しているか・読み足しの状態・先頭に届いたか・新着の数を持ち、操作 (`loadOlder`・`setFollowing`・`showLatest`) を出す。DOM を知らない。
  - 開いたら最新の 50 件。それが 50 件より少なければ先頭に届いた
  - `loadOlder()`: `getTimeline({ before: from, limit: 50 })` を 1 回読み (追跡しない)、`from` をその最古の件にする (範囲が変わって読み直す)。50 件より少なければ先頭に届いた。読み足しの間は重ねて読まない
  - `setFollowing(false)` (下端を離れた): `to` を今の最後の件に止める。`setFollowing(true)` (下端に来た) と `showLatest()`: `to` を `'latest'` にする
  - 新着の数: `to` がカーソルのとき、それより後の件数 (100 件で打ち切り、「新着 100 件以上」)。途中に入った件は `to` より前なので数えない
- `client-web/src/ui/message/use-timeline-scroll.ts` (`useTimelineScroll(container, timeline)`): スクロールする要素の寸法から判定する。
  - 下端から 24px 以内なら下端にいる (`setFollowing`)。上端から 24px 以内で、先頭に届いていなければ `loadOlder`
  - 件の描き直しの後: 追従しているなら下端へ。読み足しで前に件が加わったなら、下端からの距離 (`scrollHeight - scrollTop`) を保つ
  - 初めて描いたときは下端へ。描いた件が要素を埋めず、スクロールできなければ、上端にいるとして読み足す (先頭に届くか埋まるまで)
- 部品 (`TimelineScreen.vue`・`MessageItem.vue`・`PostForm.vue`) は、composable の状態を描き、操作を呼ぶだけにする。見た目を作り直すときは部品だけを書き換える。
- 戻せる。前提 (未確認): スクロールの配置はブラウザに依る (「ユーザーが判断する点」の 1)。
- 守る仕組み: DOM のテスト (要素の寸法を差し替えてスクロールの知らせを出す)、browser-check (chromium の実際の配置)。

### Decision 6: 投稿欄

- ログイン中のユーザが null なら、投稿欄の場所に「ログインして投稿」を出す (ログインのダイアログは外枠のヘッダにある。UI プラグインから外枠のダイアログを開く口は、要るまで作らない (2026-11-14 に決めた))。
- 本文だけ。空白だけの本文は送らない。送る間はボタンを押せない。`operator.post(text, [])`。
- 送れたら本文を空にし、`showLatest()` で下端へ移る (上に読み進めていても、自分の投稿を見せる)。失敗したら理由 (外枠の `errorLabel`) を出し、本文を残す。
- Enter で送り、Shift+Enter で改行。変換中 (`isComposing`、または `keyCode === 229`) の Enter では送らない (「ユーザーが判断する点」の 2)。
- 戻せる。守る仕組み: DOM のテスト (ログインの前後、送る・失敗、変換中の Enter)。

### Decision 7: 各件の描き方

- 投稿者 (handle。null なら「名前なし」)、作成時刻 (端末の地域の形式で日時)、本文 (改行を保つ)、編集済み・競合の印。削除済みは `getTimeline` と `getTimelineRange` が返さない。
- type の振り分けは置かない (「ユーザーが判断する点」の 3)。
- 戻せる。

### Decision 8: q の扱い

- `useParams('timeline').q` が `@type:messages` (前後の空白を除いて比べる) なら timeline。それ以外 (空を含む) は「この検索はまだ使えません」と q を出す (backlog のとおり)。
- 戻せる。

## Risks / Trade-offs

- 表示中の範囲を丸ごと読み直すので、読み足すほど、変化のたびの読み直しが大きくなる (「ユーザーが判断する点」の 4)。
- `messages` の表に (作成時刻, ID) の索引が無い。`getTimeline` も `getTimelineRange` も全件を並べ替える。件数が増えて遅ければ、索引を足す (テーブル定義の変更。作り直しで入る)。この change では測るだけにする。
- 下端の判定の幅 (24px) と 1 回に読む件数 (50) は仮の値。見た目を作り直すときに合わせる。
- 時計のずれた端末の投稿は作成時刻の順で前後する (message の core のとおり)。未来の時刻の投稿は、後から来た投稿より下に残る。

## Migration Plan

保存するデータと形式は変えない。既定の画面の URL も変えない (`ui-shell` と同じ `message/timeline?q=@type:messages`)。
