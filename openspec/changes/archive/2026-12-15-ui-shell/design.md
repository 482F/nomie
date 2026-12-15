# Design

## ユーザーが判断する点

1. **URL の細部** (Decision 1。共有した URL とブックマークに残るので、変えると古い URL が開けなくなる)。route の形は 2026-11-14 に決めたとおり。新しく決めるのは次の 3 つ:
   - `<server>` は、接続の設定のサーバの URL から scheme (`ws://`・`wss://`) を落とした文字列 (`localhost:25891`・`relay.example.com/nomie`)。`<ws>` はワークスペースの名前そのもの。
     どちらも vue-router の params として 1 つの区間に符号化する (`/` は `%2F`、空白・日本語・`?`・`#`・`%` も符号化され、元に戻る。この環境の vue-router 4 で確かめた)
   - 開いていないワークスペースの URL から開くとき、scheme が URL に無いので、開くフォームのサーバの URL は `wss://` を補って入れる (使う人が直せる)
   - サーバと名前で探すとき、サーバは scheme を落とした文字列の一致、名前は pinipi の正規化 (NFKC) を通した一致で比べる。`ws://` と `wss://` だけが違う 2 つの登録は、同じサーバと見なして選ばせる
   - 名前とサーバの区間は空にしない (vue-router は空の区間の URL を組み立てられず、例外を投げる)。開くフォームと作るフォームは、名前と scheme の後が空なら送らずに理由を出す。
     空の項目 (今は作る手段が無い) が一覧にあっても、その項目には link を置かずに描く (一覧と外す操作に届くように)
   - 勧める案: 上のとおり。比べた案は scheme も URL に入れる形 (開くフォームを補える代わりに、同じサーバを `ws` と `wss` で開く端末の間で URL が合わない。2026-11-14 に scheme を落とすと決めた理由)
2. **DOM の描画と入力を試すテストの形** (Decision 8)。backlog で「happy-dom は大域を差し替えるので、同じプロセスの本体の側を分ける形と一緒に決める」とした点。
   - 勧める案: `*.dom.spec.ts` だけを happy-dom の環境で動かし、@vue/test-utils で部品を mount する。本体の側 (端末の層・保存先・中継サーバ) は Node の `worker_threads` の Worker で動かし、
     MessagePort の向こうから画面の側をつなぐ。本体の側は今のテストと同じ Node の大域で動き、画面の側は DOM のある大域で動く (本番の「ページと本体の Worker」と同じ分け方)。
     この環境の試作で、Worker が本体の `.ts` を Node の型の除去でそのまま読み、v-model の入力 → submit → `open` → 一覧の描き直しまで通った (1 件 0.3 秒)
   - 比べた案: DOM のテストを置かず、ブラウザでの確認 (`browser-check.ts`。`check` に入らない) だけで確かめる。本番と同じ chromium で試せるが、走らせ忘れても気づかず、1 回に数十秒かかる
   - 得失: Worker の中の本体の側は vitest を通らないので、テストの中から本体の側の部品 (保存先の門など) を直接は操れない (Worker への指示のメッセージで足りる分だけ足す)
3. **足す依存** (Decision 7・8): client-web に `vue-router`、test に `happy-dom`・`@vue/test-utils`・`@vitejs/plugin-vue`、リポジトリのルートに `vue-tsc` (client-web と同じ範囲)。
   どれも npm の公式の registry から入れる。ナンさんの承認の後に入れる (試作は `/tmp` と、元に戻した作業コピーで行った)
4. **項目を外す操作を `#/` に置く** (Decision 4)。外すと、その端末にしか無い (同期していない) operation を失う。backlog の [4] の「登録を外す画面」を前に出す。
   - 勧める案: 一覧の各項目に「外す」を置き、押すと失うものを書いた確認を出し、もう一度押すと `remove` を呼ぶ。開けなかった項目 (DB が無い・形式の変化) を一覧から消す手段が、今は開発者ツールしか無いため
   - 採らない場合: 開けなかった項目が一覧に残り続け、同じワークスペースを開き直すと `AlreadyOpenError` になる
5. **`persist-client-web` から送られた 5 つのうち、この change で扱うのは表示 1 つだけ** (Non-Goals)。端末 DB の形式が変わったときは、外枠に理由と戻し方 (サイトのデータを消す。すべての登録とワークスペースのデータを失う) を出すが、
   消してやり直す口は作らない。残りの 4 つは本体の側の口が要るので backlog に残す
6. **開くときのプラグインの組は、登録ごとに端末 DB に保存される** (Decision 4)。本体の `open` は、開いたプラグインの名前を登録に書く (`client-core/src/terminal.ts` の `plugins`)。
   後でビルトインのプラグインを足しても、この画面で開いた登録はそれを読み込まない。登録にプラグインの名前を足す口は backlog の「次に作る順」の 1 にある (まだ無い)。
   - 勧める案: 今のビルトインのすべて (tag・message・user) で開く。後で足すプラグインは、登録に名前を足す口と一緒に作る (それまでは、外して開き直すと同期していない operation を失う)
   - 比べた案: 登録に名前を足す口を、この change で本体に作る。backlog の 1 の他の項目 (接続の設定を入れ直す口など) と同じ時に作る方が、本体の口の形をまとめて決められる
7. **サーバにワークスペースを作る要求の上限時間** (Decision 4)。今の `createWorkspaceOnServer` は、接続を受けて応答しないサーバに対して終わらない (本体・境のどちらにも上限が無い)。
   backlog で「画面で作る操作を作るときまでに決める」とした点。
   - 勧める案: 本体の `createWorkspaceOnServer` に上限 (30 秒) を足す。過ぎたら `ResultUnknownError` (作れたか分からない) で失敗し、その時点で確立していた接続は終える。上限の後で接続が確立したときも、その接続をすぐ終え、ログインと作る要求を送らない。
     もう一度作ると、作れていれば「既にある」と出る。画面はその失敗を出し、ボタンを押せるように戻す (Decision 10)。
     WebSocket の握手の途中で止まったサーバ (TCP は受けるが握手に答えない) の接続は、pinipi に握手を中断する口が無いので終えられず残る
     (pinipi は物理接続を URL ごとに共有するので、同じサーバへの後の作る・開くも同じ握手を待つ)。この残りは、開く側の上限と一緒に pinipi に中断の口を足すときに直す (backlog)
   - 比べた案: この change で pinipi の握手に中断の口を足す (pinipi の公開の口が変わる。開く側の `abortConnection` も同じ口で直せるが、開く側の上限は自動の再接続と一緒に決めると backlog にある)
   - 比べた案: 画面の側だけで 30 秒待ちをやめる (本体の要求と接続は残り、web 版で引き継がれたときに Worker を終えるのが遅れる。今の backlog の Risks のまま)
   - 比べた案: 決めずに backlog に残す (作るボタンが押せないまま戻らないことがある)

確かめていない前提に乗る判断:

- WebKit (Tauri の webview・Safari) と Firefox の hash history で、`%2F` を含む `<server>` が元に戻ること。node の memory history と、headless の chromium の hash history (再読み込みの後も含む) では確かめた。
  tasks の 3.3 で happy-dom の hash history、4.1 で chromium で確かめ続ける。WebKit と Firefox は、この環境に無いので確かめない (client-tauri で確かめる)。
  崩れたら、区間の符号化を vue-router に任せず、自前で 2 重に符号化する (URL の形が変わる)

戻せる判断 (勧める案で書いてある):

- `#/w/<server>/<ws>` は `replace` で既定の画面に置き換える (Decision 1)
- 名前だけで 1 つに決まったときは URL を書き換えない。選ばせたときは、選んだ項目の URL に移る (Decision 2)
- 端末の層は外枠の部品が provide する。つなぐ途中・失敗・閉じたは外枠が全体を差し替えて出す (Decision 3)
- handle の規則を `client-core/src/handle.ts` に移す (Decision 5)
- 接続の状態を外枠に出す (2026-12-14 に「表示を足さずに進める」と決めたのは `workspace-id` の範囲のこと。外枠はハンドルを持つので、ここで出す) (Decision 5)
- 画面の文言は日本語で、部品に直接書く (i18n は backlog の client-web の節)

いちばん自信の無い点: DOM のテストの Worker が本体の `.ts` を Node の型の除去で読むこと。今は通るが、本体の側に型の除去で読めない書き方
(enum・名前空間・パラメータのプロパティ、型だけの名前を `type` を付けずに import すること) が入ると、DOM のテストだけが Worker の起動で落ちる (node のテストは通る)。
nomie の `tsconfig.base.json` に `verbatimModuleSyntax` と `erasableSyntaxOnly` を足して型検査で落とす (足しても今の `pnpm run type-check` が通ることを確かめた)。
pinipi と tsutil のソースも nomie の program に入り nomie の設定で検査されるので、Worker が読む範囲はこの 2 つの設定で守られる (pinipi の `import type` から `type` を外すと `TS1484` で落ちることを点検で確かめた)。

## Context

- 画面の側の端末の層 (`connect.ts`): `list()`・`get(id)`・`open(connection, defs)`・`createWorkspaceOnServer(connection)`・`remove(id)`・`isClosed()`、event `changed` (`added`・`removed`) と `closed`。
  ハンドル: `id`・`serverUrl`・`workspaceName`・`select`・`getUser`・`getConnection`・`login(handle, displayName)`・`logout`、event `userChanged`・`connectionChanged`・`broken`・`syncFailed`・`incompatibleAlly`
- 開く (`open`) の失敗: 同じキー (サーバの URL の文字列と正規化した名前。`workspace-key.ts` の `workspaceKey`) の登録がある → `AlreadyOpenError` (項目を指さない)。定義の形式が本体と違う → `FormatMismatchError`。
  作る (`createWorkspaceOnServer`) の失敗: 同じ名前がある → `WorkspaceExistsError`、要求の途中で接続が終わった → `ResultUnknownError`、接続とログインの失敗は pinipi のエラー (表に無いので名前と message の `Error`)
- 接続の状態: `connecting`・`connected`・`failed` (段階: `connect`・`serverLogin`・`workspaceLogin`・`workspaceId`)・`disconnected`・`closed`
- ログイン (`login`): 本体で handle の規則を検査する。規則に合わないと例外 (表に無いので名前と message の `Error`)。規則は `client-core/src/current-user.ts` にあり、画面が import できる module の一覧 (`eslint.config.ts` の `uiCoreModules`) に入っていない
- `main.ts` は、`terminal.ts` の Promise を待ってから Vue のアプリを作り、`installTerminal(app, terminal)` で渡す。待つ間とつなぐ処理の失敗は何も描かず、コンソールに出す
- `browser-check.ts` の 2 つのシナリオ (「画面の側から使う」「ビルドした画面」) は、動作確認のページが出す `tagSample` のログを待つ。他のシナリオは確認用のページ (`scripts/check-page/`) を使う
- vitest は設定ファイルを持たず、node の環境で `src/**/*.spec.ts` を動かす。`.vue` は読めない
- `pnpm run type-check` は `tsc --build --force` で、`.vue` を読まない。client-web の `build` だけが `vue-tsc -b` を走らせる。
  試作: ルートで `vue-tsc --build --force` が 8 秒で通り、`.vue` のテンプレートの型の誤りを落とした (`tsc` は通した)。`tsconfig.workspace.json` の `include` に `.vue` を足すと `X.vue.d.ts` を出し、
  package.json の exports から test が型付きで import できた
- vue-router 4 の memory history で、`encodeURIComponent` した区間と、params から組み立てた URL が、`/`・空白・日本語・`?`・`#`・`%` を含めて元の文字列に戻ることを確かめた (`/tmp/vrproto`)

## Goals / Non-Goals

**Goals:**

- 使う人が、画面からワークスペースを開く・作る・選ぶ・外す・ログインする
- 共有した URL で、受け取った人の端末の登録から同じワークスペースが開く (サーバの URL が端末で違っても、名前で探す)
- つなぐ途中・つなぐ処理の失敗・引き継がれたことが画面に出る
- `.vue` の型の誤りと、DOM の描画と入力の誤りが `pnpm run check` で落ちる

**Non-Goals:**

- UI プラグインの画面 (`defineUi`・`useWatch`・timeline と投稿欄)。`message-timeline` で作る。それまでワークスペースの中の画面はどれも「この画面はありません」
- 1 件の画面 (`r/<type>/<id>`) と横断検索の URL ([5])。`q` の扱い (`message-timeline`)
- 接続の設定を入れ直す口・端末 DB を失ったことの検出・起動時の再試行の broken・保存の失敗の知らせ (本体の側の口が要る。backlog の「次に作る順」の 1 に残す)
- 端末 DB の形式が変わったときに消してやり直す口 (表示だけ出す)
- broken・同期の失敗・相性の合わない ally の画面での扱い (backlog の client-web の節)
- スタイルと i18n

## Decisions

### Decision 1: route の形と URL の組み立て

| route                        | 名前       | 出すもの                                                                                |
| ---------------------------- | ---------- | --------------------------------------------------------------------------------------- |
| `/`                          | `home`     | 一覧・開く・作る・外す (Decision 4)                                                     |
| `/w/:server/:ws`             | —          | `replace` で `screen` の既定 (`message` / `timeline`、`?q=@type:messages`) に置き換える |
| `/w/:server/:ws/:ui/:screen` | `screen`   | ワークスペースの外枠と画面 (Decision 2)                                                 |
| それ以外                     | `notFound` | 「この画面はありません」                                                                |

- URL の組み立ては、route の名前と params を返す純粋な関数 (`shell/url.ts`) に寄せ、文字列の符号化は vue-router に任せる。部品は文字列で URL を書かない
  (lint: `client-web/src` のうち `shell/url.ts`・`shell/router.ts` 以外で、`/w/` か `#/w/` で始まる文字列と template literal の断片を禁じる。
  `no-restricted-syntax` は同じ規則を後の設定が置き換えるので、今の `client-web/src` の設定 (動的な `import()` の禁止) の selector に並べ、url.ts・router.ts は import の規則だけの設定に分ける。
  `.vue` のテンプレートは `no-restricted-syntax` が見ないので、`vue/no-restricted-syntax` で同じ文字列を禁じ (式の中の文字列も見る)、`vue/no-restricted-static-attribute` で `RouterLink`・`router-link` の静的な `to` を禁じる)
  - `serverSegment(serverUrl)`: scheme (`^[a-z][a-z0-9+.-]*://`) を落とす。scheme が無ければそのまま
  - `workspaceLocation(entry, screen?)`: 項目の `serverUrl` と `workspaceName` から `screen` の route (画面を省くと既定の画面)
  - `findWorkspace(entries, { server, ws })`: サーバの区間と名前が合う項目 → 名前だけが合う項目、の順に探し、`{ kind: 'found', entry }`・`{ kind: 'choose', entries }`・`{ kind: 'none' }` を返す。
    名前の比べ方は `client-core/src/workspace-key.ts` に足す `isSameWorkspaceName` (pinipi の正規化を 1 か所に閉じる)
- 既定の画面 (`message/timeline?q=@type:messages`) は `shell/url.ts` の 1 か所に書く
- 理由: 2026-11-14 に決めた形。`<server>` の符号化を自前にしないのは、vue-router が params を区間ごとに符号化して戻すため (試作で確かめた)。自前で符号化すると、vue-router の符号化と 2 重になる
- 戻せない (共有した URL に残る)。前提: hash history での往復 (tasks の 3.3 で happy-dom、4.1 で chromium)。考え直す条件: 往復しない文字が見つかったとき。
  撤回で変わる範囲: `shell/url.ts` と router の定義 (部品は route の名前と params で組み立てる)。守る仕組み: テスト (`url.spec.ts` で関数と router の往復、`*.dom.spec.ts` で hash history の往復)。
  部品が文字列で URL を書かないことは lint (上)

### Decision 2: ワークスペースの外枠が URL から項目を探し、識別子を provide する

`screen` の route の部品 (`WorkspacePage.vue`) は、`useEntries()` (Decision 6) の一覧と route の params で `findWorkspace` を求め直し、
`found` なら項目の識別子を、そうでなければ null を `provideWorkspaceId` で渡す (この部品は `useWorkspace` を呼ばない。`ui-workspace` の規則)。

- `found`: 子の外枠 (`WorkspaceHeader.vue`: 名前・サーバ・接続の状態・ログイン中のユーザとログイン・ログアウト) と画面の場所。画面の場所は「この画面はありません」 (UI プラグインの画面は `message-timeline`)。
  開けなかった項目なら、外枠は理由を出す (`useWorkspace({})` の `failed`)
- `choose`: 「同じ名前のワークスペースが複数あります」と候補 (サーバの URL) を並べる。選ぶと、その項目の URL (同じ画面と query) に `push` する
- `none`: 「このワークスペースは開いていません」と、開くフォーム (Decision 4) にサーバ (`wss://` + 区間) と名前を入れて出す。このフォームは開けても URL を変えず、一覧の変化で同じ URL が `found` になる
  (共有した URL の画面と query を残す。サーバを直して開いても、名前だけで見つかる)
- 名前だけで 1 つに決まったとき (`found`) は URL を書き換えない (共有した URL を残す)
- 外枠の部品は `useWorkspace({})` (空の定義の組。`select({})` は常に公開面を返す) でハンドルを得る。空の組を許すことは今の `select` の振る舞い (tasks の 3.1 でテストを足す)
- 戻せる: client-web の中だけ

### Decision 3: 外枠が端末の層につなぎ、つないだ後で子の木に provide する

`main.ts` は Vue のアプリをすぐに作って mount し、`terminal.ts` の Promise を root の部品 (`ShellRoot.vue`) の props で渡す。
`ShellRoot` は Promise の状態 (つないでいる途中・失敗・つないだ) と端末の層の `closed` を見て、全体を次のどれかにする:

| 状態                                         | 出すもの                                                                                          |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| つないでいる途中                             | 「本体を用意しています」                                                                          |
| `TerminalSetupFailedError` (形式の変化)      | 形式の変わった持ち主と、戻し方 (サイトのデータを消す。すべての登録とワークスペースのデータを失う) |
| `TerminalSetupFailedError` (その他)          | 名前と message                                                                                    |
| `TerminalClosedError`・つないだ後の `closed` | 「別のタブがこの端末を使い始めました。このタブで使うには再読み込みします」と再読み込みのボタン    |
| つないだ                                     | 子の部品 (`ConnectedShell.vue`) が `provideTerminal(terminal)` してから `RouterView` を出す       |

- `installTerminal(app, terminal)` を `provideTerminal(terminal)` (部品の setup で呼ぶ) に替える。テストの helper (`mountComponent`) も、包む部品で `provideTerminal` を呼ぶ形にする。
  渡す口を 1 つにする (アプリにも部品にも渡せると、どちらが勝つかを考えることになる)
- 理由: `ui-workspace` の Decision 1 の「考え直す条件」(つなぐ途中を出すとき)。`useTerminal`・`useWorkspace` は変わらない。
  閉じたら全体を差し替えるのは、閉じた後の要求はすべて `TerminalClosedError` で失敗し、どの部品も使えないため (部品ごとに `terminalClosed` を出し分けない)
- 戻せる: client-web の中だけ。守る仕組み: lint (今のまま。`terminal.ts` を import するのは `main.ts` だけ)、テスト (`ShellRoot.dom.spec.ts`)

### Decision 4: `#/` の一覧・開く・作る・外す

- 一覧: 登録した順に、名前・サーバの URL・状態 (開いた項目は接続の状態、開けなかった項目は理由) と、開いた項目は外枠への link (`workspaceLocation`)。項目が無ければ「ワークスペースはまだありません」
- 開くフォーム: サーバの URL・サーバのパスワード・ワークスペースの名前・ワークスペースのパスワード。名前か、サーバの URL の scheme の後が空なら送らない (Decision 1)。
  `open(connection, appPluginDefs)` を呼び、`#/` では開けたらその項目の既定の画面に `push` する (開いていない画面のフォームは移らない。Decision 2)
- 作るフォーム: 同じ入力で、`createWorkspaceOnServer` → `open` を続けて呼ぶ。作れて開けなかったときは、作れたことと開けなかった理由を出す
- 作るフォームの待ちは、本体の上限 (ユーザーが判断する点の 7) で終わる
- 失敗の出し方 (フォームの下に 1 行): `AlreadyOpenError` (一覧に既にある。入れた設定の `workspaceKey` と同じキーの項目を一覧から探し、あればその項目への link。探し方を本体の判定と揃える)、`WorkspaceExistsError` (サーバに同じ名前がある)、
  `ResultUnknownError` (作れたかどうか分からない。もう一度作ると、作れていれば「既にある」と出る)、その他は名前と message。押している間はボタンを押せない
- 外す: 項目ごとの「外す」を押すと「この端末から外します。ほかの端末が受け取っていない変更は失われます (中継サーバは変更を保存しません)」と「外す」「やめる」を出し、「外す」で `remove` を呼ぶ
- 開くときの定義の組 `appPluginDefs` は、ビルトインのプラグインのすべて (`builtinPluginDefs`) を `shell/plugins.ts` に 1 か所で書く。UI プラグインが使う定義はこの組に含まれる (`message-timeline` で使う)。
  組の名前は登録に保存される (ユーザーが判断する点の 6)
- パスワードはフォームの値として持ち、開いた後に残さない (保存は本体が端末 DB に持つ。`persist-client-web`)
- 戻せる: client-web の中だけ

### Decision 5: ログインのダイアログと、handle の規則の置き場所

外枠 (`WorkspaceHeader.vue`) に、ログイン中のユーザ (無ければ「ログインしていません」) と、「ログイン」か「ログアウト」を置く。「ログイン」は `LoginDialog.vue` (HTML の `dialog`) を開き、
handle と表示名を入れて `login(handle, displayName)` を呼ぶ。handle が規則に合わなければ送らずに規則を出す。失敗は名前と message を出す。

- handle の規則 (`handlePattern`・`isValidHandle`・`assertValidUser`) を `client-core/src/current-user.ts` から `client-core/src/handle.ts` に移し、`uiCoreModules` に足す。
  `current-user.ts` は `handle.ts` から import する (規則は 1 か所のまま)
- 接続の状態も外枠に出す (文言は段階ごと。`workspaceId` の失敗は「サーバのワークスペースが、この端末で開いたものと違います」)
- 理由: ログインは端末ごとの状態で共有する内容ではない (2026-11-14 に決めた)。画面で規則を検査するのは、本体の例外が英語の message しか持たないため
- 戻せる: client-web の中と module の置き場所だけ

### Decision 6: 一覧とハンドルの状態を Vue の状態にする composable

- `useEntries()`: 端末の層の `list()` を読み取り専用の浅い ref で返し、`changed`・`closed` で求め直す。部品が外れたらリスナを外す
- `useHandleStatus(handle)`: ハンドル (値・ref・getter。null 可) のログイン中のユーザと接続の状態を、読み取り専用の浅い ref で返す。`userChanged`・`connectionChanged` で更新し、ハンドルが替わったら付け替え、部品が外れたら外す
- 置き場所: `client-web/src/workspace/` (`use-workspace.ts` と同じく、test が import して試す)
- 戻せる: client-web の中だけ

### Decision 7: `.vue` の型検査を `check` に入れる

- ルートの `type-check` を `vue-tsc --build --force` にし、ルートの devDependencies に `vue-tsc` を足す (`tsc` の代わり。`.ts` も同じく検査する)
- client-web の `tsconfig.workspace.json` を `tsconfig.lib.json` にし、`src/workspace` と `src/shell` の `.ts` と `.vue` を含め、宣言ファイルを `dist-types` に出す。package.json の exports に
  `./src/shell/*.vue`・`./src/shell/*.ts` を足す (test が型付きで import する)。`tsconfig.app.json` は `src/shell` も除く
- `src/shell` の部品は、vite だけの型 (`vite/client`・asset の import) を使わない (lib の tsconfig に入れないため)
- 守る仕組み: `check` (tasks の 2.1 で、`.vue` に型の誤りを入れると `pnpm run type-check` が落ちることを確かめる)
- 戻せる

### Decision 8: DOM のテストは happy-dom で動かし、本体の側を `worker_threads` に分ける

- test に `vitest.config.ts` を置き、project を 2 つにする: `node` (`src/**/*.spec.ts` から `*.dom.spec.ts` を除く。今のまま) と `dom` (`src/**/*.dom.spec.ts`、環境 happy-dom)。どちらも `@vitejs/plugin-vue` で `.vue` を読む
- `test/src/helper/host-worker.ts` (Worker の入口): `workerData` の port と設定 (中継サーバの番号、作る要求で接続を切るサーバ (`startDroppingServer`) を立てるか、最初に作っておく登録) を受け取り、立てたサーバの URL を親に返し、本体の端末の層 (メモリの保存先) と境の本体の側を用意して port をつなぐ。
  親からの指示 (`close`: 本体の端末の層を閉じる、`end`: 境の本体の側を終える) を受ける。本体の側の module は `helper/terminal.ts` を通して使う (今の lint の規則のまま)
- `test/src/helper/dom.ts`: Worker を起こして画面の側の端末の層をつなぐ `startHost(options)`、部品を router と端末の層ごと mount する `mountShell(...)`。
  Worker のパスは `node:url` の `fileURLToPath` で求める (happy-dom は大域の `URL` も替え、`new URL(..., import.meta.url)` を Worker が受け付けない。試作で確かめた)
- lint: `*.dom.spec.ts` の import は、許す一覧に合うものだけにする: `vitest`・`vue`・`vue-router`・`@vue/test-utils`・`@nomie/client-web/src/{workspace,shell}/*`・
  client-core の `uiCoreModules`・`helper/dom.ts`・同じディレクトリの `*.dom.spec.ts` の部品。`helper/dom.ts` はこれに `node:worker_threads`・`node:url` を足す (spec ファイルと helper で設定を分ける)。
  拒む一覧 (`webUiPatterns`) を足し合わせる形でなく許す一覧にするのは、拒む一覧が `@pinipi/server`・`node:sqlite` などを拒まず、helper を名前で禁じると並べ忘れた helper (`convergence.ts`・`db-format.ts` など) から本体の側が同じプロセスで動くため。
  同じ規則は後の設定が置き換えるので、dom 用の設定に今の test の規則も並べ直す。
  `@vue/test-utils` と `happy-dom` は `*.dom.spec.ts` と `helper/dom.ts` の外で import を禁じる
- ファイルの先頭の `// @vitest-environment happy-dom` は lint が見ないので、project `node` の setup ファイルで `globalThis.window` があれば例外を投げる (node の project のファイルが DOM の環境で動くと落ちる)
- `host-worker.ts` は `helper/terminal.ts` と、中継サーバを立てる `helper/c2c.ts` の `startRelayServer` を使う (`c2c.ts` は vitest を import するが、素の Node で `startRelayServer` が動く)。
  `helper/dom.ts` は、テストごとに起こした Worker を `afterEach` で終える (落ちたテストの Worker と中継サーバが、次のテストの番号の bind を妨げないように)
- 中継サーバは Worker の中で立てる (番号は今の規約どおり spec ファイルごと。`createWorkspaceOnServer` と接続の状態のテストに使う)
- 理由: ユーザーが判断する点の 2
- 前提: 本体の側の `.ts` が Node の型の除去で読めること (「いちばん自信の無い点」。tasks の 1.1)
- 戻せる: テストの仕組みだけ

### Decision 9: 動作確認のページを外し、ブラウザでの確認を画面の経路に替える

- `App.vue`・`TagSample.vue`・`sample.ts` を外す。画面から operator を呼ぶ確認は、dev では確認用のページのシナリオが続けるが、ビルドしたもの (preview) では無くなる
  (確認用のページはビルドに入らない)。web-host の spec の「画面の側から使う」「ビルドした画面」を、開くフォームから開き外枠が接続の状態を出すこと
  (ビルドした本体の Worker がワークスペース DB を開き、プラグインの表を作り、中継サーバにつなぐ) に直す。ビルドしたもので operator を呼ぶ確認は、投稿欄のある `message-timeline` で戻す
- `browser-check.ts` の「画面の側から使う」(dev) と「ビルドした画面」(preview) は、中継サーバを立て、`#/` の開くフォームから開いて外枠が接続済みになること (web-host の spec)、持続化のログ、本体の Worker を確かめる。
  新しいシナリオ「画面から開く」(dev) で、開くフォームに入れて送り、
  `#/w/<server>/<ws>/message/timeline?q=...` に移って外枠に名前が出ること、再読み込みしても同じ URL で外枠が出ること (hash history の往復と登録の永続化)、`%2F` を含む `<server>` で往復することを確かめる。
- 戻せる

### Decision 10: サーバにワークスペースを作る要求に上限時間を置く

- 本体の `createWorkspaceOnServer` (`client-core/src/workspace.ts`) は、始めてから 30 秒で終わらなければ、確立した接続を終え、`ResultUnknownError` で失敗する。
  pinipi の `connect` は握手の前に鍵の導出 (PBKDF2) をするので、上限の時点で接続がまだ確立していないことがある。そのときは `connect` の決着を待って、確立していたらすぐ終え、ログインと作る要求を送らない
  (上限の後で確立した接続が、応答しないサーバを待ち続けないように)
  (接続が途中で終わったときの今の扱いと同じ。作る要求の前でも後でも「結果が分からない」)。上限は本体の関数の引数で変えられ、既定は 30 秒。
  境 (`serveTerminal`) には上限を渡す口を足さない (上限はテストのためだけの値なので、公開の口を増やさない)。上限のテストは node の環境で関数を直接呼ぶ。
  画面の DOM のテストは、作る要求で接続を切るサーバ (`startDroppingServer`) で `ResultUnknownError` の表示を確かめる
- 握手の途中で止まったサーバの接続は終えられない (ユーザーが判断する点の 7)。spec は「確立した接続は、上限の前でも後でも終える」とする
- 開く側の接続の段階の上限は、自動の再接続と一緒に決める (backlog のまま)
- 理由: ユーザーが判断する点の 7。本体の側に置くのは、画面の側だけでやめると、本体の接続と要求が残るため
- 戻せる (値と、client-core の 1 つの関数)。守る仕組み: テスト (握手の後に応答しないサーバで、上限を短くして `ResultUnknownError` になり、接続が終わること。そのサーバは test の helper に足す)

## Risks / Trade-offs

- [DOM のテストの本体の側は Worker の中なので、テストから本体の部品を直接は操れない] → 指示のメッセージで足りる分 (閉じる・終える・最初の登録) だけ足す。本体の細部は今の node の環境のテストが試す
- [Worker は vitest の変換を通らない] → 本体の側は型の除去で読める書き方に限られる (「いちばん自信の無い点」)。変異テスト (`mutate.ts`) は DOM のテストも走らせる (複製の上で `pnpm run test` を走らせるため)。
  1 回 60 秒の上限 (`test/src/script/mutate.ts`) に収まるかを tasks の 5.1 で測る
- [ワークスペースの中の画面がどれも「この画面はありません」] → `message-timeline` までの間。動作確認は確認用のページのシナリオが続ける
- [`#/` の開くフォームは入力ごとにパスワードを求める] → 登録は端末 DB に残るので、開くのは 1 回だけ

## Migration Plan

保存するデータは変わらない。web 版の登録はそのまま一覧に出る。動作確認のページが開いていた見本のワークスペース (`sample`) は、一覧に残る (外すかは使う人が決める)。
