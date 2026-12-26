# Review

## 結論

直してから進める。ユーザーのプラグインの写し (端末のデータ) が 1 つ壊れているだけで、本体の用意全体が失敗し、直す画面にも届かなくなる経路が、design と spec の両方に残っている。
また、design で唯一戻せない判断にしている「端末固有の DB の形式を変える」は、design 自身の `local://` の案で要らなくなる。
「使い捨てで試してから本物に」という主な守りは、プラグインを更新するときには働かない。この点はユーザーに伝える必要がある。

## 指摘

### 写しの名前の不一致・重なりで、本体の用意全体が失敗する (design の「1 つの写しの失敗では用意を続ける」と食い違う)

- 根拠:
  - `client-core/src/terminal.ts:202-209`: 足す一覧 (`ensurePlugins`) に、開けるプラグインに無い名前があると、`createTerminal` が何も開く前に throw する (コメントは「アプリの組み立ての誤り」)。
    change の terminal の spec の差分も、この扱いをフォルダごとの足す一覧に広げている (「どちらかの足す一覧の名前が、開けるプラグインの一覧に無ければ、用意に失敗する」)。
    一方、フォルダごとの足す一覧は、写しの `source.json` (ページが書く端末のデータ) から作る (Decision 5)。
    写しの読み込みに失敗すると、その写しのプラグインは開けるプラグインに入らないが、`source.json` の選択はそのまま残る。このとき用意全体が失敗する。
    user-plugin の spec の「読み込みに失敗した写し → ほかのワークスペースは開く」と、terminal の spec の差分が食い違う
  - `client-core/src/terminal.ts:150, 191-197`: 依存先まで含めて「同じ名前の別の定義」が一覧にあると、何も開く前に reject する。
    これは次のような場合に起きる。
    - プラグイン B が別のユーザーのプラグイン A に依存している。A は共有のモジュールに無いので、B の `core.js` には A の定義の写しがまとまって入る (Decision 1 は「ほかの定義 (同じパッケージの依存先) を含んでよい」と書いている)。A と B を両方入れると、A の定義が 2 つになる
    - ユーザーのプラグインの名前が、ビルトイン (`tag` など) やほかの写しと重なる
  - `client-web/src/shell/ShellRoot.vue`: 用意に失敗すると全体を差し替え、`ConnectedShell` (と RouterView) を出さない。
    だから、`#/plugins` に置く予定のプラグインの画面から壊れた写しを消すこともできない。直すには DevTools で OPFS を消すしかない
  - ページの側でも同じことが起きる。`client-web/src/shell/ui-plugins.ts:19-35` の `registerUiPlugins` は、名前の重なりと予約語 (`r`) で throw する。
    ユーザーの UI プラグインがこれに当たると、mount の前の登録が throw する。design は「失敗した写しは登録せず」と書くが、ここで 1 つずつ外す形になっていない
- 確かさ: 確かめた (コードと spec の文面)。B が A を含む経路は、Decision 1・8 の作り方から導いた推測
- 放置した場合: 写しを 1 つ入れ間違えると、その端末ではどのワークスペースも開けなくなり、画面から戻す手段も無い。
  前は「アプリの組み立ての誤り」だった検査が、ユーザーのデータへの反応に変わったことが、不変条件として書かれていない。
  直し方: 写しから来る名前と定義は、`createTerminal` に渡す前に写しの単位で検査する。名前の重なり・足す一覧に載る名前が開けないこと・UI の名前の重なりを、その写しの失敗として落とす

### 端末固有の DB の形式を変える (ユーザーが判断する点の 1) 理由が無い: `local://` と `localOnly` の列は同じ事実を 2 か所に書いている

- 根拠: Decision 6 は、登録の表に `localOnly` の列を足し、さらにサーバの URL に `local://<フォルダの ID>` を置く。
  どちらも「つながない登録か」を表し、食い違いうる (列が真で `wss://`、列が偽で `local://`)。
  これは root の `CLAUDE.md` の「同じ定義を 2 箇所に書くことを避ける」に当たる。
  scheme から判定することにすれば、列は要らず、`internal-tables.ts` の `registrationTableDef` の形式も変わらない
- 確かさ: 確かめた (`client-core/src/internal-tables.ts:105-122`、design の Decision 6)
- 放置した場合: backlog.md:77 にあるとおり、形式の変化で、その端末のすべてのワークスペースが「登録を読めない」になる。外すと、同期していない operation を失う。
  design は「Tauri 版は保存先の change で作り直しになる」を理由にしている。しかし `tauri-data-folder` はこのブランチの下で実装の途中にある (tasks の 3.1・4.3 は、エミュレーターに暗号化した DB を作っている)。
  この change が後から入れば、新しいデータのフォルダに作ったワークスペースも読めなくなる。順序の前提が、design のどこにも書かれていない

### 「使い捨てで試した版を本物に足す」は、プラグインの更新には働かない

- 根拠:
  - 写しは端末にプラグインの名前ごとに 1 つ (Decision 4)
  - `createTerminal` は、同じ名前の定義を 1 つしか受け付けない (`terminal.ts:191-197`)
  - だから v2 を使い捨てのワークスペースで試すには写しを v2 に取り込み直すしかない。そして再読み込みの後は、そのプラグインを足した本物のワークスペースも v2 で開く
  - ユーザーが判断する点の 5 は「だから本物に足すのは使い捨てで試した版にする」と書く。これが成り立つのは最初に入れるときだけ
- 確かさ: 確かめた (design の文面とコード)
- 放置した場合: ユーザーが元の要望で挙げた「本物のワークスペースで確かめると戻しが面倒」が、更新のたびにそのまま起きる。
  v2 の consume が誤った operation を作れば、その operation は本物のワークスペースのログに残り、ほかの端末へ配られる (戻せない)。
  別の origin (preview の番号など。OPFS が別) を試す用の端末として使えば避けられるが、design も readme の開発の流れ (Decision 8) もそれを書いていない

### 写しの読み込みの守りに、まとめてビルドした写しの重複 (同一性) が入っていない

- 根拠:
  - tsutil の `raw` は、大域でない `Symbol('isRaw')` で印を付ける (`tsutil/src/sql-store/interface.ts:229-237`)
  - `RebuildRequiredError` は、`plugin-runtime.ts:313` が `instanceof` で見分ける。プラグインが consume で投げるクラスで、message が使っている (`plugin/builtin/message/index.ts:232`)
  - Decision 8 のビルドで external にするのは、`@nomie/*`・`vue`・`@my/vue` だけ。プラグインが `@my/util/...` を直接 import すると、写しが `core.js` にまとめて入る。このとき、書き換えの「共有に無い bare import は失敗」(Decision 2) は bare import が無くなっているので働かない
  - プラグインのリポジトリのテスト (Decision 8。nomie のソースを `link:` で使う) では、同じ実体のファイルに解決されるので、このずれは出ない。テストでは通り、ビルドしたものだけが黙って違う振る舞いをする
  - Decision 3 の `@nomie/plugin-api` の一覧に、`RebuildRequiredError` と `compareOperations` (tag・message の後勝ちが使う。`operation-order.ts`) が無い。作者がこれらを使うには、写しをまとめるか、自分で書き直すしかない
- 確かさ: `raw` と `RebuildRequiredError` の同一性への依存は確かめた。ビルドで写しがまとまることは、vite の external の指定から導いた推測
- 放置した場合: `raw` が値として bind されたり、作り直すべき consume が broken になったりする (収束が崩れる)。
  入口の名前の固定のテスト (Decision 3) は、一覧に載った名前が消えたことしか見ない。プラグインに要る名前が一覧から漏れていることは見つけない。
  直し方: サンプルのビルドで `@my/util/*` も external にし、読み込みの検査で落とす (共有に載せるか、載せないかを決める)

### `@my/vue` は 1 つのモジュールとして共有できない (vueutil に root の入口が無い)

- 根拠: `vueutil/package.json` の exports は `./*.ts` と `./*.vue` だけで、root の入口が無い。client-web は `@my/vue/components/button/UiButton.vue` のように、部品ごとの subpath で import している (grep で 30 箇所以上)。
  Decision 2・3 は `@my/vue` を指定子の完全一致で書き換える前提だが、UI プラグインが書く import は subpath になる。
  vite の `external: ['@my/vue']` は完全一致なので、subpath は external にならず、写しがまとめて入る。
  root の入口 (すべての部品の再 export) を作ることが、design にも tasks にも無い
- 確かさ: 確かめた
- 放置した場合: tasks の 4.2 (サンプルを取り込む browser-check) まで分からない。気づいたときには、共有の指定子の形 (完全一致か接頭辞か) と、vueutil の公開の形を決め直すことになる。
  確かめる順として、tasks の 0 に「サンプルと同じ形 (SFC と vueutil の部品を使う) でビルドしたものを、書き換えて読み込む」を入れるべき

### CSP の meta は Tauri 版にもすぐ効くが、design は「Tauri 版は後で」としていて、確かめもしていない

- 根拠:
  - `client-tauri/src-tauri/tauri.conf.json` の `frontendDist` は `../../client-web/dist`。Tauri の画面は同じ `index.html` を読むので、meta の CSP は Tauri の webview でもそのまま効く (`app.security.csp` が null でも、ページの meta は効く)
  - `host.html` は web 版のページではない。Tauri の PC 版の見えない本体のウィンドウ (`client-web/host.html` のコメント、`src/tauri/host-page.ts`) で、ここは `invoke` (Rust の DB と中継) で動いている。
    Decision 7 は「web 版の `index.html` と `host.html`」と書いていて、取り違えている
  - Tauri 2 の IPC は、`ipc://localhost` (Linux) か `http://ipc.localhost` (Windows・Android) への fetch を使う。
    `connect-src 'self' https: wss: ws:` はこのどちらにも合わないので、違反になる (推測。Tauri は postMessage に切り替えて動き続けるはずだが、違反の console のエラーは出る)
  - 守る仕組みにしている browser-check は Tauri を通らない
- 確かさ: meta が Tauri に効くことと、`host.html` が Tauri 専用であることは確かめた。IPC が違反になることは推測 (Tauri のソースはこの環境に無い)
- 放置した場合: 保存先の change で確かめ終えた Tauri の PC 版・Android 版の振る舞いが、確かめないまま変わる (本体のウィンドウは IPC の上で DB を動かしている)

### 写しを取り込み直すときに、新旧の混ざった写しを読みうる

- 根拠: Decision 4 は、半端な写しを読まない仕組みを「`source.json` を最後に書き、無いフォルダは読まない」にしている。
  この仕組みは最初の取り込みしか守らない。取り込み直しでは古い `source.json` が既にあるので、途中で落ちると、新しい `core.js` と古い `ui.js` の組を、記録のある写しとして読む。
  「別名のフォルダに書いてから入れ替える」は rename が無いと成り立たない、と design 自身が書いている。
  その代わりに古いものを消してから書くと、消してから書き終えるまでの間、その写しを使う登録が「入っていないプラグイン」になる。
  `source.json` にはファイルごとの sha256 があるのに、読む側 (本体・ページ) がそれを照らし合わせる、とは書かれていない
- 確かさ: 確かめた (design の文面)。落ちる時機は推測
- 放置した場合: 本体は core の新版、ページは ui の旧版を読む (UI の写しの中の core の定義と、本体の形式が合わず、`select` が失敗する)。
  読む側が sha256 を照らし合わせれば、混ざった写しを失敗として落とせる

### ユーザーのプラグインに、形式の固定 (m2) が無い

- 根拠:
  - architecture.md の「プラグインは信頼するコードとし、規約は仕組みで守る」は、「body の形を変えない」「プラグイン名と type 名を変えない」を m2 (形式の固定) で守るとしている
  - `plugin/definer/index.ts:367-370` の `UnsupportedOperationError` は、「形式の検査が type の削除を許さないので、知らない type も新しい側のもの」という前提で動く
  - Decision 8 のサンプルのテストは、`setupPlugins`・`checkConvergence` だけを使う。`test/src/helper/format-lock.ts` も、収束の固定ファイルも使わない
- 確かさ: 確かめた
- 放置した場合: プラグインの operation は、サーバと他の端末のログに残る (戻せない形式)。
  版を上げずに body を変えたり type を消したりしても、開発の流れのどこでも落ちない。端末ごとに版の違う写し (Decision 2 で同期しない) で同じワークスペースを使うと、収束が崩れる。
  サンプルを手本にする以上、手本に形式の固定が無いと、以後のプラグインにも無くなる

### spec の差分の誤り: MODIFIED で既存のシナリオが消え、無い要件を MODIFIED にしている

- 根拠:
  - `openspec/specs/terminal/spec.md` の「用意のときに登録にプラグインを足す」には、シナリオが 6 つある。change の MODIFIED は 3 つしか持たない。
    「足した後も、ほかの名前はそのまま」「足したプラグインの過去の operation を受け取る」「登録の行を書けない」「足したプラグインで開けない」は、archive のときに main の spec から消える
  - 「入っていないプラグインを使う登録」は、今の terminal の spec に無い (grep で 0 件)。それなのに `## MODIFIED Requirements` の下にあるので、ADDED にすべき
  - proposal は `ui-plugin` を Modified Capabilities に挙げるが、`specs/ui-plugin/` が無い
- 確かさ: 確かめた (`openspec validate` は、nix の環境の用意が時間内に終わらず、走らせられなかった)
- 放置した場合: 実装済みの振る舞いの要件が、spec から黙って消える

### つながないワークスペースの URL が、名前だけの探し方で別のワークスペースに当たる

- 根拠: `client-web/src/shell/url.ts` の `findWorkspace` は、サーバの区間が合う項目が無ければ、名前だけで探す。
  本物のワークスペースと同じ名前のつながないワークスペースがあり、その本物を登録していない端末で共有の URL を開くと、つながないワークスペースが「見つかった」になる。
  また、外したつながないワークスペースの URL を開くと、開くフォームの初期値が `wss://<フォルダの ID>` になる (`serverUrlOfSegment`)
- 確かさ: 確かめた (コードの論理)。起きる頻度は低い
- 放置した場合: 試す用のワークスペースに、本物のつもりで書き込む

### 使うワークスペースの選択が、`source.json` と登録の行の 2 か所にある

- 根拠: Decision 5 は、選択を `source.json` に持つ。しかし、一度開いた後は、登録の行の名前の一覧が実際に使うかどうかを決め、選択を外しても名前は消えない。
  画面に「選択を外す」が出ると、外しても実際には使い続ける
- 確かさ: 確かめた (design の文面)
- 放置した場合: ユーザーが、外したつもりの本物のワークスペースで、更新した写しを読み続ける (上の「更新には働かない」と重なる)

## ユーザーが判断すべきなのに、design に載っていない点

- **プラグインを更新するときの試し方**。写しは端末に 1 つなので、更新した版は、試すときから本物のワークスペースでも動く。受け入れるか、試す用の端末 (別の origin) を手順にするか
- **同期しないことの帰結**。端末ごとに写しの版が違うと、同じワークスペースで operation が broken になったり、収束が崩れたりする。ユーザーが判断する点の 2 は「同期しない」とだけ書き、この帰結を要件の言葉で書いていない
- **この change と `tauri-data-folder` の順序**。端末固有の DB の形式を変えるなら、Tauri の新しいデータのフォルダに本物のワークスペースを作る前に入れる必要がある。形式を変えないなら、この点は消える
- **CSP が Tauri 版にも今すぐ入ること** (design は「後で」としている)
- **プラグインのリポジトリに残る形式**: manifest の形、共有のモジュールの指定子の名前、`apiVersion` の意味。design は「端末の外に出る形式を作らない」と書くが、これらは外部のリポジトリと https に置く、ビルド済みのファイルに残る。今は手本 1 つなので変えるコストは小さい。それでも、戻せる判断の一覧ではなく、戻すと既存のプラグインの作り直しが要る判断として示すべき

## 確かめられなかったこと

- Chromium の Worker とページで、blob: の module の `import()` と大域の表を介した共有が動くこと (design の tasks の 0.1 のまま)
  - Node での data: URL の連鎖 (書き換えた module から、再 export の data: の module を import する) は、`node --input-type=module` で動き、同じクラスが得られることを確かめた
  - Node が blob: の import を `ERR_UNSUPPORTED_ESM_URL_SCHEME` で断ることも確かめた
  - vitest (vite 7.3.8 の module runner) は、data: の URL をそのまま Node の import に渡す (`module-runner.js` の `getModuleInformation`)。テストで data: を使う前提は成り立つ見込み
- Tauri の IPC が CSP の `connect-src` で違反になり、postMessage に切り替わるかどうか (Tauri のソースが無く、Tauri を起動していない)
- browser-check が、CSP の違反の報告 (Chromium の Log の項目) を console の error として拾うか (Playwright がそう扱う見込みだが、走らせていない)
- `openspec validate user-plugins --strict` (nix の devShell の用意が終わらなかった)
- サンプルのリポジトリから `@nomie/test` の helper を `link:` で使うとき、nomie のソースが 1 つの実体のモジュールに解決されるか
- `raw.githubusercontent.com` が `Access-Control-Allow-Origin: *` を返すこと (外へ問い合わせていない)
