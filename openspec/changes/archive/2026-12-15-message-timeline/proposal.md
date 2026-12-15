# Proposal

## Why

画面の土台 (backlog の [3] の 4) の 3 つ目。`ui-shell` でワークスペースの外枠と route はできたが、ワークスペースの中の画面はどれも「この画面はありません」で、
既定の画面 `#/w/<server>/<ws>/message/timeline?q=@type:messages` も描けない。message を読む・書く画面が無いので、message の縦の一本 ([3]) が使える形になっていない。

backlog の「決めた未決事項 (2026-11-14)」で、UI プラグインの宣言 (`defineUi`)、部品が今のワークスペースの公開面を受け取る composable、timeline の振る舞い、投稿欄の範囲を決めてある。この change はそれを作る。
見た目 (レイアウト・デザイン) は、後からナンさんが手を入れる (2026-12-15 のナンさんの言葉)。だから見た目は凝らず、振る舞いを composable に置き、部品は差し替えやすい薄いものにする。

## What Changes

- client-web に UI プラグインの仕組みを置く (`client-web/src/ui/define-ui.ts`):
  - `defineUi().name(...).plugins({ ... }).screens({ <画面>: { params: [...] } }).define()` で、名前・使う core のプラグインの組・画面と画面ごとの URL の引数を宣言する
  - 宣言の composable: `usePlugins()` (今のワークスペースの型付きの公開面)、`useWatch(fn)` / `useWatch(source, fn)` (ハンドルの `watch` を包み、部品が外れたら止める)、
    `useParams(screen)` (URL の引数。型付き)、`useCurrentUser()` (ログイン中のユーザ)
  - 宣言の `target(screen, params)` は、画面の行き先を型付きで作る (既定の画面もこれで書く)。`implement({ <画面>: 部品 })` で部品を結びつけ、外枠に登録する UI プラグインにする
- 外枠に UI プラグインの登録 (`client-web/src/shell/ui-plugins.ts`) と、画面の置き場所 (`ScreenHost.vue`) を置く:
  - 登録は名前の重なりと予約語 (`r`) を検査する。既定の画面は登録のファイルに移す
  - 置き場所は URL の UI プラグインと画面の名前で部品を選ぶ。無ければ「この画面はありません」、宣言したプラグインを今のワークスペースが読み込んでいなければ「この画面は、このワークスペースでは使えません」
  - 画面はワークスペース (ハンドル) が替わると付け直す (`useWatch` の購読もそこで始め直す)
- message の UI プラグイン (`client-web/src/ui/message/`) の timeline の画面:
  - q が `@type:messages` なら timeline、それ以外 (空を含む) は「この検索はまだ使えません」
  - 開いたら最新の 50 件を出して下端に合わせる。上端まで読み進めたら古い方を 50 件ずつ読み足す (位置を保つ)。下端にいれば新着に追従し、離れていれば「新着 N 件」(押すと下端へ)。表示は 500 件まで。古い件があるかは変化のたびに確かめ直す (同期で後から増えるので)。
    変化 (`changed`) では表示中の範囲を読み直す (編集・削除・途中に入った同期の投稿を反映し、途中に入ったものは新着に数えない)
  - 各件は投稿者・作成時刻・本文と、編集済み・競合の印を出す (編集・削除の操作は 1 件の画面 ([3] の 5) で作る)
  - 振る舞いは composable (`use-timeline.ts`: 範囲・追従・読み足し・新着の数、`use-timeline-scroll.ts`: 下端・上端の判定と位置の保持) に置き、部品は描くだけにする
- 投稿欄: ログインするまで出さず、その場所に「ログインして投稿」を出す。本文だけ (タグは `message-tags`)。Ctrl+Enter (macOS は Cmd+Enter) で送り、Enter は改行にする (2026-12-15 ナンさんが選んだ)。変換中のキーでは送らない。
  送ったら空にして下端へ移る。失敗したら理由を出して本文を残す
- message プラグインの core に `getTimelineRange({ from, to, limit })` を足す (表示中の範囲を、件数でなくカーソルの区間で読み直すため)
- 補完のテスト: `defineUi` の `.plugins({ ... })` の後、`.screens({ <画面>: { ` の後、`usePlugins().` の後、`useWatch` の追跡用の面、`useParams(...)` の値、`target(` の画面の名前と引数
- ブラウザでの確認 (`browser-check.ts`) に、timeline の下端合わせ・読み足しの位置・新着の表示と、2 つの端末の間の投稿の反映を足す

backlog の未決事項・決めたことのうち、この change で決めること:

- `useWatch` の「ワークスペースが変わったら購読し直す」は、画面を付け直す形で行う (Decision 2)
- 表示中の範囲の読み直しは、message の core の新しい関数 `getTimelineRange` で行う (Decision 4)
- 「各件を type で振り分けて描く」は、この change では作らない。`getTimeline` は message だけを返し、type の混ざる一覧は [5] の検索で初めて現れるため (Decision 7。backlog に戻す)
- 型付きの `link()` と、「宣言したプラグインがハンドルに無いワークスペースではリンクも出さない」は、画面から画面へのリンクを置くとき (`message-tags` か [3] の 5) に作る。
  この change は型付きの行き先 (`target`) だけを作り、既定の画面に使う (Decision 1)
- 投稿欄の送り方 (Ctrl/Cmd+Enter で送る) と、新着の数の上限 (100 件以上は「100 件以上」) (Decision 6・5)

## Capabilities

### New Capabilities

- `ui-plugin`: UI プラグインの宣言 (`defineUi`)、宣言の composable、外枠への登録と画面の置き場所
- `message-timeline`: message の UI プラグインの timeline の画面と投稿欄

### Modified Capabilities

- `builtin-message`: core に `getTimelineRange` を足す
- `ui-shell`: ワークスペースの画面の場所に、登録した UI プラグインの画面を描く。既定の画面を UI プラグインの登録で書く

## Impact

- コード: `client-web/src/ui/` (新規: `define-ui.ts`、`message/`)、`client-web/src/shell/` (`ui-plugins.ts`・`ScreenHost.vue` を新規。`WorkspacePage.vue`・`router.ts`・`url.ts` を直す)、
  `client-core/src/plugin/builtin/message/index.ts` (`getTimelineRange`)、`client-web/scripts/browser-check.ts`
- 型検査: client-web の `tsconfig.lib.json` に `src/ui` を含め、`package.json` の exports に `./src/ui/*` を足す。`tsconfig.app.json` は `src/ui` を除く
- lint: DOM のテストが import できる一覧に `client-web/src/ui` を足す
- テスト: `test/src/client-web/ui/` (新規)、`test/src/client-core/plugin/builtin/message.spec.ts` (`getTimelineRange`)、`test/src/client-web/shell/` (画面の置き場所)
- 依存: 足さない
