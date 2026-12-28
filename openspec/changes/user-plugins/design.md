# Design

## ユーザーが判断する点

2026-12-26 にユーザーが案 (共有フォルダの `nomie-patches/user-plugins-proposal.md` の 1〜5) を承認し、出かける前に「後から変更できそうな点であれば暫定で進めて、変更のコストが大きい件は待って」と言った。
この change は、端末の DB の形式も、operation と通信の形式も変えない。下の 3 (名前の規則) だけは operation に残るが、まだユーザーのプラグインが 1 つも無いので、今なら変えるコストは小さい。だから暫定で進め、戻った後に下の一覧で見てもらう。

承認済みの案から決まること (要件の言葉で):

1. **プラグインのコードはワークスペースで同期しない**。端末ごとに写しを取り込む。帰結: 同じワークスペースを使う端末どうしで写しの版が違うと、新しい版の operation を古い版の端末が受け取れない (今のビルトインで、アプリの版が端末ごとに違うときと同じ扱い。受け取れない operation は待つか壊れたものになり、版を揃えると取り込み直せる)
2. **権限の仕組みを作らない**。プラグインは本体とページの文脈で、ビルトインと同じ力で動く (architecture.md の「プラグインは信頼するコードとし…」のまま)

暫定で決めて、戻った後に見てもらう点:

3. **ユーザーのプラグインの名前は `<作者>.<名前>` にする** (どちらも英小文字で始まる `[a-z][a-z0-9-]*`。例 `f482.bookmark`。`482f` は数字で始まるので作者に使えない)。
   同じ写しの依存先の定義・索引の提供者・UI プラグインの名前も、同じ作者の `<作者>.<名前>` にする。テーブルの SQL の名前は `<作者>__` (作者の `-` は `_`) で始める。
   ビルトインの名前は `.` を含まず、ビルトインのテーブルの SQL の名前は `__` を含まない (テストで固定)。
   理由: プラグインの名前とテーブル名は operation と DB に残り、後でビルトインに同じ名前を足すと、そのビルトインがすべての登録に足され、ユーザーのプラグインの過去の operation が新しいビルトインに渡って壊れる。名前を分ければ起きない (`_` 1 つの接頭辞だと、ビルトインの `tag_aliases` や作者どうし (`a` と `a-b`) で重なる)。
   architecture.md の「テーブル名に接頭辞を付けない (案 P1)」は、「他人のプラグインを入れる想定が出たら考え直す」としていた。ユーザーのプラグインにだけ接頭辞を課す (P2 の一部) と書き直す
   - ユーザーのプラグインどうしの依存は、この change では作れない (写し B が写し A の定義を自分に入れると、別のオブジェクトになって照らし合わせで落ちる)。manifest に依存の欄を後で足す (足すだけなら今の写しは壊れない)
4. **写しは端末にプラグインの名前ごとに 1 つ**。更新した版は、使い捨てで試している間も、そのプラグインを使う本物のワークスペースで動く。
   代わりに、前の版を 3 つまで残し、「前の版に戻す」を置く。**戻るのはコードだけで、誤った版が本物のワークスペースに書いた operation は戻らず、同期した全端末に残る** (ログに消す経路は無い。版を下げると、新しい版の operation は壊れたものになる)。
   だから、本物を守るのは「使い捨てで試す」ことで、更新を試すときは別の保存場所 (web 版なら別の origin。dev サーバと `vite preview` は別の保存場所) で試す。ユーザーが心配していた「本物で試して間違えたら戻すのが面倒」は、この形では解けない (戻すには、operation を取り消すプラグインの側の操作が要る)
   比べた案: ワークスペースごとに写しの版を持つ。1 つの本体が同じ名前の定義を 2 つ持てない (`createTerminal` の重なりの検査) ので、本体の作りから変えることになる
5. **使うワークスペースに選んでも、すぐには読み込まず、本体を起動し直す (再読み込み)**。入れる・消す・取り込み直す・戻すときも同じ
6. **プラグインを足したワークスペースから、外すことはできない** (change `ensure-plugins` の判断のまま。外すと形式の照合が「持ち主が減った」で開けなくなる)
7. **同じ版のまま body の形を変えた写しは、取り込みで断り、それでも入ったら (ほかの端末で別のビルドを入れたなど) ワークスペースを開かない** (Decision 9)。ビルトインはテスト (m2) で守っているが、ユーザーのプラグインは nomie のテストの外なので、開くときに止める。版を上げるか前の版に戻せば開く
8. **Tauri 版 (ふだん使う Windows・Android) では、この change の後もユーザーのプラグインを使えない**。写しの置き場所を Rust のデータのフォルダに作るのは、保存先の change の後。Tauri 版では写しを読まず、プラグインの画面を出さない (nomie の窓は incognito で、webview の OPFS に置いても残らない)
9. **つながないワークスペースは、サーバの URL `local://<フォルダの ID>` で表し、端末固有の DB の形式を変えない** (Decision 6)。作業ディレクトリの方針 (互換性より種類ごと防ぐ案) の逆を採る判断。
   型で分ける案 (列を足す) は、端末固有の DB の形式が変わり、Windows・Android を含む今の登録がすべて読めなくなる。文字列の判定は登録の行の読み書きの 1 か所に閉じ、その先は型 (接続の設定 null、一覧のサーバの URL null) で分けるので、見忘れは型検査が見つける
10. **写しを端末から消すと、それを足したワークスペースは、その端末で開けなくなる** (「入っていないプラグイン」。写しを入れ直せば開く)
11. **CSP は、web 版 (ブラウザ) のビルドにだけ付ける** (dev サーバは Tauri の dev と同じ番号を使うので付けない)。Tauri 版は、保存先の change の後で `app.security.csp` に同じ中身を書く (Tauri の通り道を確かめてから)。本番でも `ws:` を許す (LAN と Tailscale の中継サーバ)

承認済みの案から変えた点 (どれも戻せる):

- 型だけのパッケージと `@nomie/plugin-testing` は作らず、プラグインのリポジトリから nomie のソースと test の helper を使う (作者が自分だけのうちは二重の手入れになる。公開リポジトリへの切り替えのときに考え直す)。
  作ってみて、`link:` の依存でなく、nomie の隣に置いたリポジトリの相対のパス (vite の alias と tsconfig の paths) にした (nomie の依存をそのまま使え、vue の実体を 1 つにする設定だけで済む)
- フォルダの取り込みは `<input webkitdirectory>` で写しを取り、File System Access で覚えて見張ることは後で足す (どのブラウザでも同じに動く形を先に)。フォルダを選ぶボタンは vueutil の部品 (`UiFolderPicker`) にした
- CSP を web 版だけにし、本番でも `ws:` を許す (上の 9)
- 既存のワークスペースの写しから使い捨てを作ることは、この change で作らない (DB を開いたまま写す口が保存先ごとに要る)
- `ui.css` は、manifest の `style` (ファイル名か null) として入れる (Decision 1)

戻すと、作ったプラグインの作り直しが要る判断 (今は手本が 1 つなので、変えるコストは小さい):

- manifest (`nomie-plugin.json`) の形と、入口の export の名前 (`plugins`・`uiPlugins`) (Decision 1)
- 共有のモジュールの指定子の名前 (`@nomie/plugin-api`・`@nomie/ui-api`・`vue`・`vue-router`) と、`apiVersion` の意味 (Decision 3)
- 名前の規則 (上の 3)

戻せる判断 (暫定で決めたもの): import を読み込むときに書き換えること (Decision 2)、写しの置き場所・取り込み元・残す版の数 (Decision 4)、使うワークスペースの選び方 (Decision 5)、
CSP の中身 (Decision 7)、サンプルの題材と置き場所 (Decision 8)、読み込みの待ちの上限と、写しを読まずに起動する印 (Decision 5)。

いちばん自信の無い点: 本体の Worker とページで、書き換えた blob: の module を `import()` し、そこから nomie の持つモジュールを共有できること (tasks の 0.1 で、dev サーバとビルドしたものの両方で先に確かめる)。

## Context

- core のプラグインは、本体の組み立て (`client-web/src/host-side/run-host.ts`。web 版の Worker の入口 `host.ts` と、Tauri の PC 版の `host-side/tauri-host.ts` が共に使う) が `builtinPluginDefs` を静的に import して `createTerminal` に渡す。
  登録の行の名前の一覧に、`ensurePlugins` (ビルトインの名前のすべて) を用意のときに足して開く (change `ensure-plugins`)
- `createTerminal` は、同じ名前の別の定義があるときと、足す一覧の名前が開けるプラグインに無いときに、用意全体を失敗させる (`terminal.ts` の `collectDefinitions` と足す一覧の検査)。
  今はどちらも「アプリの組み立ての誤り」だが、ユーザーの写しを渡すと、端末のデータから起きうる。用意に失敗すると、画面は全体が差し替わり (`ShellRoot.vue`)、写しを直す画面にも届かない
- UI プラグインは `client-web/src/shell/ui-plugins.ts` の `registerUiPlugins([chatUiPlugin, noteUiPlugin])` で静的に登録する。名前が重なると throw する
- 画面の側は、名前と形式 (`plugin-format.ts`) で本体のプラグインと照合し、公開面を `select` で受け取る。UI プラグインは使う core のプラグインの定義を import して `defineUi().plugins({...})` に渡す
- vueutil (`@my/vue`) は root の入口を持たず、client-web は部品ごとの subpath (`@my/vue/components/button/UiButton.vue`) で import する
- tsutil の `raw` (大域でない Symbol) と、client-core の `WaitingError`・`RebuildRequiredError` (instanceof) は、オブジェクトの同一性に頼る。写しが自分の中に別の実体を持つと、型検査とプラグインのリポジトリのテストは通り、ビルドしたものだけが違う振る舞いをする
- Tauri 版の CSP は null (change `client-tauri-base` の Decision 6)。web 版も CSP を付けていない。Tauri 版も client-web の `dist` を読む (`tauri.conf.json` の `frontendDist`)。`host.html` は Tauri の PC 版の本体のウィンドウ
- Tauri の CLI は、`beforeBuildCommand`・`beforeDevCommand` に `TAURI_ENV_PLATFORM` を渡す (`@tauri-apps/cli` の `config.schema.json` の説明)
- 保存先の change (`tauri-data-folder`) が Tauri 版の DB を Rust のデータのフォルダに移している。nomie 自身の窓は incognito なので、Tauri 版で webview の OPFS には永続的に置けない

## Goals / Non-Goals

Goals:

- ビルド済みのユーザーのプラグイン (core と UI) を、ローカルのフォルダか https から web 版に入れて使える
- 写しの誤り (読み込めない・名前が重なる・入っていない) で、ほかのワークスペースと、写しを直す画面が使えなくならない
- 本物のワークスペースを壊さずに試せる (サーバにつながないワークスペース)
- プラグインの作者が、型の付いた API と、テストの口 (収束と形式の固定) と、手本を持てる

Non-Goals:

- nomie の上でのビルドと、GitHub のリポジトリからの取得 (後の change)
- Tauri 版の写しの置き場所と CSP (保存先の change の後)
- 権限・隔離、ワークスペースからプラグインを外すこと、起動し直さずに読み込むこと、ワークスペースごとの写しの版
- 既存のワークスペースの写しから使い捨てを作ること (DB を開いたまま写す口が保存先ごとに要る。web 版は OPFS の同期のハンドルが DB の Worker に握られている)
- サービスの窓に差し込むスクリプト (後の change。manifest に入口を足せる形にだけしておく)

## Decisions

### 1. プラグインの形

- `nomie-plugin.json`: `{ "name": string, "version": string, "apiVersion": 1, "core": string | null, "ui": string | null, "style": string | null }`。`name` は `<作者>.<名前>`。core と ui は同じフォルダの中のファイル名 (空でなく、`/`・`\`・`..` を含まない)。どちらか 1 つは要る
- `core.js` は名前付きの export `plugins` (プラグインの定義の配列) を持つ。本体で動く (DOM を使わない)。`plugins` の定義の名前の 1 つが manifest の `name` と等しい。ほかの定義 (同じパッケージの依存先) を含んでよい
- `ui.js` は名前付きの export `uiPlugins` (UI プラグインの配列) を持つ。ページで動く
- `style` (ファイル名か null) は CSS のファイル。ページが `<style>` の要素に中身を入れて足す (CSP の `style-src` の `unsafe-inline` で通る。blob: を許さなくて済む)
- 1 つのファイルにまとめる: blob: の URL の module どうしは相対の import ができないため。source map は埋め込めば DevTools で読める
- 比べた案: 1 つの module に core と ui を入れる。本体の Worker で Vue の部品を評価することになり、DOM の無い文脈で失敗しうる

### 2. bare import は読み込むときに書き換える

- 読み込みは、入口のテキストの静的と動的な import の指定子が、読み込む文脈の共有のモジュール (Decision 3) の名前と完全に一致すれば、そのモジュールを再 export する module の URL に書き換えてから評価する。
  一致しない指定子 (相対・ほかの bare・URL・subpath) があれば、評価せずに失敗する (1 ファイルにまとめてあるはず。共有に無いものを import したら気づける)
- 再 export の module は、共有のモジュールの名前空間を大域の表 (`Symbol.for('nomie.shared-modules')`) から引き、`Object.keys` の名前ごとに `export const` を書く。同じ名前空間のオブジェクトの値を渡すので、`instanceof` と Symbol が本体と同じものになる
- module のテキストから URL を作る関数は、呼ぶ側が渡す (`importModule(text)`)。ブラウザは blob: の URL、Node のテストは data: の URL (Node は blob: の import を持たない。点検で確かめられている)、Tauri は後で決める
- 解析は es-module-lexer の JS 版 (Node とブラウザで同じものを使う)
- 同一性の守り: 共有のモジュールに、同一性に頼るもの (`raw`・`WaitingError`・`RebuildRequiredError`・`compareOperations` など、プラグインが使うもの) をすべて入れる。サンプルのビルドは `@my/util` を external にする (import すれば共有に無いので読み込みで失敗する)。
  守れない残り: 作者がビルドの設定を変えて `@my/util` をまとめると、読み込みでは見分けられない (backlog に残す)
- 比べた案:
  - import map: Worker で使えない (本体は Worker で動く)
  - プラグインが API を引数で受け取る (`export default (api) => ...`): Vue の SFC をビルドしたものは `vue` を import するので、プラグインの側のビルドで `vue` を差し替える設定が要り、手本が長くなる。nomie の上でビルドするときも同じ差し替えが要る
  - Service Worker で `/plugins/...` を配る: 相対の import とファイルの URL を持てるが、Worker の登録・更新の扱いが増え、Tauri 版で別の作りになる

### 3. 公開する API と版

- 共有のモジュール:
  - `@nomie/plugin-api` (本体とページ): `client-core/src/plugin-api.ts`。`definePlugin`・`defineIndex`・`createIndexTableDef`・`WaitingError`・`RebuildRequiredError`・`keepAll` と、tsutil の `createTableDef`・json のスキーマ・`raw`、ビルトインの定義 (`tag`・`message`・`user` と索引の提供者) とテーブル定義
  - `@nomie/ui-api` (ページだけ): `client-web/src/ui/plugin-api.ts`。`defineUi` と、vueutil の部品と composable (部品は vueutil に置く決まりのため。vueutil は root の入口を持たないので、ここでまとめて再 export する)、検索の文字列の口 (`query-language.ts`)
  - `vue` と `vue-router` (ページだけ。どちらも注入の鍵などの同一性に頼る)。プラグインの側の Vue の版は、nomie の Vue と同じ版に揃える (template のコンパイラが呼ぶ helper のため。サンプルは nomie と同じ版を指定する。守る仕組みは無い)
- 型は、プラグインのリポジトリから nomie のソースを `link:` で参照して得る (公開リポジトリへの切り替えまでは、ほかのリポジトリと同じ)。型だけのパッケージは作らない (今は作者が自分だけで、二重の手入れになる)
- `apiVersion` が 1 でなければ読み込まない。入口から名前を消すか型を変えたら上げる。足すだけなら上げない
- 守る仕組み: 入口の export の名前の一覧を固定するテスト。型の変化 (引数の型を変えるなど) を落とす仕組みは置けない (`apiVersion` を上げ忘れうる)。backlog に残す

### 4. 写しの置き場所と取り込み

- 端末に 1 つの置き場所 (ワークスペースのフォルダの外)。web 版は OPFS の `/nomie/plugins/<名前>/`
  - `<名前>/<版のフォルダ>/` に manifest と入口のファイルを置く。版のフォルダの名前は、ファイルごとの sha256 の組から作る値
  - `<名前>/current.json` に、今の版のフォルダの名前・取り込み元・取り込んだ時刻・ファイルごとの sha256・使うワークスペースのフォルダの ID の一覧を置く。最後に書く (書き換えは 1 つのファイルの置き換え)
  - 読むときに sha256 を照らし合わせ、合わなければ読み込みの失敗にする。`current.json` の無い名前のフォルダは一覧に出さない
  - 前の版を 3 つまで残す (`current.json` に前の版の一覧を持つ)。「前の版に戻す」は `current.json` の今の版を差し替える。同じ中身を取り込み直したら、版のフォルダは同じなので、書き直さず消さない。4 つ目より古い版のフォルダは、`current.json` を書いた後に消す (消せなくても読まない)
- 取り込み元:
  - フォルダを選ぶ: `<input type="file" webkitdirectory>` (どのブラウザでも使える) で、manifest と入口のファイルを読む。File System Access のハンドルを覚えて選び直さずに読み直すことは、後で足す
  - https: manifest の URL を受け取り、入口のファイルを manifest の URL からの相対で取る。相手が CORS を許すこと (`raw.githubusercontent.com` は `*` を返すことを 2026-12-26 に curl で確かめた)
- 取り込み直すと、前の写しと sha256 が違うファイルの名前を返し、画面が出す。https を自動で取り直さない
- 取り込み直すとき、ページで新しい core と前の版の core を読み込んで形式 (`describePluginFormat`) を比べ、同じ type の版が等しいのに body のスキーマが違えば断る (Decision 9)。名前の規則 (ユーザーが判断する点の 3) に合わない写しも断る
- 写しを書くのはページ (取り込みの画面)。書いたら再読み込みを促す (本体は用意のときにだけ読む。Decision 5)
- 置き場所の口 (`PluginShelf`: 一覧・読む・書く・消す・使うワークスペースを足す) は client-core に型を置き、web 版の実装は client-web に置く。Tauri 版は後で Rust のデータのフォルダに作る

### 5. 読み込みと、使うワークスペース

- 本体: 用意の前に、写しの一覧の core を読み込み、ビルトインと照らし合わせて、読み込めた写しだけを `createTerminal` の `plugins` に渡す。
  次のどれかなら、その写しは渡さず、失敗とする: 読み込めない、manifest の `name` の定義が無い、名前の規則に合わない、ビルトインかほかの写しと同じ名前の別の定義を持つ (依存先と索引の提供者まで含めて)。
  本体は、写しごとの結果 (読めた・失敗と理由) を置き場所 (`<名前>/status.json`) に書き、プラグインの画面はそこから読む (本体とページの境に新しい知らせを足さない)。
  照らし合わせは client-core の 1 つの純粋な関数 (`admitUserPlugins`) に置き、`createTerminal` の重なりの検査と同じ集め方 (`collectDefinitions`) を使う
- 端末の層に「フォルダごとに足す名前」(フォルダの ID → 名前の一覧) を足す。名前が開けるプラグインに無ければ、用意を失敗させず、その登録を「入っていないプラグイン」の開けなかった項目にする
  (写しを消すか、写しが読み込めないと起きる。今の「登録の名前が開けるプラグインに無い」場合も、同じ理由にする)
- 使うワークスペースは、写しの `current.json` の一覧 (足してほしいフォルダ) に持つ。本体は、それをフォルダごとに足す名前にする。
  一度登録に足すと、選択から外しても名前は消えない。だから画面は、登録の名前の一覧にあれば「使用中」(外す操作は無い)、写しの一覧にあって登録に無ければ「次の起動で足す」(外せる) と出す。
  足せなかった (足した一覧で開けなかった) ワークスペースは、選択を外せば次の起動で元のとおり開く (登録の行は変わっていないため)
- ページ: mount の前に写しの一覧の ui を読み込み、ビルトインと合わせて UI プラグインを登録する。読み込めない写しと、ビルトインか先の写しと名前が重なる写しは登録せず、プラグインの画面に出す
- 写しの誤りで画面全体が使えなくならないように:
  - 1 つの写しの読み込み (`import()` の決着) を 10 秒で打ち切り、失敗にする (終わらない top-level await)
  - URL の query の `safe` (例 `?safe#/plugins`) で開くと、本体もページも写しを読まない (止まり続ける・大域を壊す写しを消すため)。本体には起動の引数 (`host-start.ts`) で渡す。本体の用意の失敗の画面に、この URL へのリンクを出す
  - Tauri 版 (`isTauri()`) では、写しの置き場所を持たず (null)、写しを読まない
  - manifest の `name` が名前の規則 (ユーザーが判断する点の 3) に合わない写しは、取り込みで断る (OPFS のフォルダの名前にもなる)
- 理由 (起動し直すこと): 開いている間に足すと、プラグインの読み込みのやり直しと、接続中の相手へ一覧の変化を知らせる口が要る (change `ensure-plugins` の Decision 1)。web 版の再読み込みは本体を引き継いで作り直すので、今の作りのまま

### 6. サーバにつながないワークスペース

- サーバの URL が `local://<フォルダの ID>` の登録を、つながない登録とする。登録の表の形式は変えない (列を足しても、別の表を足しても、端末固有の DB の照合が止まり、今の登録がすべて読めなくなる。`db-format.ts` は `create` でない経路で記録の無い内部の持ち主を止める)
- 文字列での判定は 1 か所に閉じる: 登録の行 ↔ 保存した接続の設定の変換 (`terminal.ts`) と、入口で `local://` を断る検査 (`open`・`changeConnection`・画面の `serverUrlProblem`) だけが `isLocalServerUrl` を使い、つながない登録は接続の設定を持たない型 (`connection: null`) に変える。
  `openWorkspace` は `connection: StoredConnection | null` を受け取り、null なら接続を試さず、接続の状態は「つながない」(workspace-handle の spec の delta)。接続し直す道も設定を替える道も、null の設定には型で入れない
- 端末の層に、名前と開くプラグインの名前の一覧だけを受け取る口 (`openLocal`) を足す。フォルダの ID を先に作ってから `local://<ID>` を作る。パスワードの列には「パスワードの無い印」を書く: `registration-password.ts` に、印の付いた値を作る 2 つ目の口 (`noPasswordColumns`) を足す (暗号文も平文も書かず、保管庫を使えなくても作れる)。用意で読むときは、`local://` の行のパスワードを読まない。`changeConnection` は失敗する
- 利用者が `local://` を入れることを断る: 開くフォームと接続の設定のフォームは、サーバの URL の検査 (`serverUrlProblem`) で `local://` を断る。端末の層の `open` と `changeConnection` も、`local://` の URL を断る
- 一覧の項目に `local` (boolean) を足し、つながない項目の `serverUrl` は null にする (画面の 22 か所の `serverUrl` の使い方は、今も null を扱うので、`local://` の文字列が画面に漏れない)。画面は `local` を見て「つながない」と出す
- URL: つながない項目の区間は `~<フォルダの ID>` (`~` はホスト名の先頭に来ない)。組み立てと探し方は `url.ts` の 1 か所。`~` で始まる区間はつながない項目だけを ID で当て、名前だけの探し方はつながない項目を当てない。`~` の区間で項目が無ければ、開くフォームを出さずに「見つからない」
- 作るフォームに「サーバにつながない (試す用)」を足す
- 比べた案: 登録の表に列を足し、接続の設定を持たない型にする (守りは同じく型で効き、文字列の判定が要らない)。代わりに端末固有の DB の形式が変わり、今の登録がすべて読めなくなる。保存先の change の後に Tauri 版で本物のワークスペースを作ると、それも読めなくなる

### 7. CSP

- web 版のビルド (`vite build`) の `index.html` に、vite の plugin で meta を足す。dev サーバ (Tauri の dev も同じ番号 35942 を読む) と、`TAURI_ENV_PLATFORM` があるビルド (Tauri の CLI から呼ばれたもの) には足さない:
  ```
  default-src 'self'; script-src 'self' blob: 'wasm-unsafe-eval'; worker-src 'self' blob:;
  connect-src 'self' https: wss: ws:; img-src 'self' blob: data: https:; media-src 'self' blob:; style-src 'self' 'unsafe-inline';
  object-src 'none'; base-uri 'none'; frame-src 'none'; form-action 'none'
  ```

  - `ws:` は、LAN や Tailscale の中継サーバに `ws://` でつなぐため (2026-12-25 にユーザーが、問題が起きるまで今のままと決めた)
  - `connect-src` を https: 全体にするのは、プラグインが外へ取りに行くため (RSS など)
  - `unsafe-eval` は入れない。Vue の template はビルド時にコンパイルする
  - `media-src` の blob: は、中身を Blob URL にして `<audio>`・`<video>` に渡すため (2026-12-28 に足した。無いと default-src に落ちて、音楽プレイヤーの再生が「曲を読めませんでした」になった)
- meta の CSP は、Worker (本体) には効かない (Worker の CSP は Worker のスクリプトの応答で決まる)。本体は HTML を描かないので、受け入れる
- 目的は、本文や後の Markdown の描画からの注入を止めること。プラグインは本体とページの文脈で動くので、CSP はプラグインを縛らない
- Tauri 版は、保存先の change の後で `app.security.csp` に同じ中身と Tauri の通り道を書き、各 webview で確かめる
- 守る仕組み: CSP の違反 (`securitypolicyviolation`) をページで受けて console.error に出す。browser-check のビルドしたもののシナリオはそれで失敗するが、browser-check は `check` に入らず手で走らせるので、後の change で違反を足しても、走らせるまで気づかない。meta の中身と、Tauri のビルドに入らないことは、vite の plugin のテストで固定する (`check` に入る)

### 8. サンプルとテストの口

- 別のリポジトリ `nomie-plugin-sample` (ローカル。GitHub に作るのはユーザーが決める)。題材はブックマーク: URL と題を保存 (operation `add`・`remove`)、tag に依存してタグを付ける、searchable に載る、一覧と追加の画面
- ビルドは vite の library mode を入口ごとに 1 回ずつ (2 回) 走らせ、`core.js` と `ui.js` を作る (1 回に 2 つの入口を渡すと、共通の定義が別の chunk になって相対の import が出る)。`@nomie/*`・`vue`・`vue-router`・`@my/util`・`@my/vue` を external にする。SFC の `<style>` は `ui.css` に出し、manifest の `style` に書く
- テスト: vitest で、nomie の test の helper (`setupPlugins`・`checkConvergence`・形式の固定) を `link:` で使う。形式の固定 (m2) をサンプルにも置く (body の形やテーブル定義を変えずに版を上げ忘れることを落とす)
- 開発の流れ (readme に書く): テストを書く → ビルド → 使い捨てのワークスペースで取り込んで試す → 本物に使う。更新を試すときは別の保存場所で (ユーザーが判断する点の 3)

### 9. 同じ版のまま body の形を変えたら開かない

- 取り込みで断る (Decision 4)。これが主な守り (operation を 1 件も書く前に、ログの中身によらず断れる)
- 加えて、形式の照合 (`db-format.ts` の `loaded`) は、作り直すプラグインのうち、記録と今の形式で同じ type の版が等しいのに body のスキーマが違い、ログにその type の operation があるものを、止める違い (`FormatChangedError`) にする
- 理由: 作り直しの replay で、記録の body に合わせて書かれた operation が今のスキーマに合わず壊れる (m1)。ビルトインは m2 のテストで防いでいるが、ユーザーのプラグインは nomie のテストの外にある。ビルトインにも効く (今のビルトインは m2 で起きない)
- 戻し方: 版を上げる (upcaster が無いので、古い版の operation があると今と同じく止まる) か、前の版の写しに戻す
- 守れない残り: 端末ごとに、同じ版で body の違う別のビルドを入れ、どちらもログに operation の無いうちに書くと、同期の後に互いの operation が壊れたものになる。backlog に残す

## Risks / Trade-offs

- プラグインに誤りがあると、そのプラグインを足したワークスペースは、直すまで開けない (ensure-plugins の Decision 2 と同じ)。使い捨てで試すことで減らす。写しが読み込めないだけなら、そのワークスペースだけが開けず、ほかと画面は使える
- 写しの更新でプラグインの形式が変わると、テーブルの作り直し (「テーブルは作り直す」) か、形式の変化で開けない。今の形式の照合のまま
- 共有のモジュールの入口を変えると、入れたプラグインが壊れる。`apiVersion` で読み込みを止めるが、足しただけの変化で古い nomie に新しいプラグインを入れた場合は、読み込みで失敗する
- Tauri 版では、この change の後もユーザーのプラグインを入れられない (保存先の change の後)

## 確かめていない前提

- 本体の Worker とページで、blob: の module の `import()` と、大域の表を介した共有が動くこと (tasks の 0.1。dev サーバとビルドしたもので。Chromium だけ。Firefox・Safari は確かめない)
- vitest の中で、data: の URL の module から data: の URL の module を import できること (tasks の 1.3)
- CSP の下で、今の画面と本体がすべて動くこと (sqlite-wasm の wasm、入れ子の Worker、ws:) (tasks の 0.2)
- サンプルのリポジトリから nomie の test の helper を `link:` で使ったとき、nomie のソースが 1 つの実体に解決されること (tasks の 4.1)
- Tauri の各 webview で同じ形が動くこと (後の change)
