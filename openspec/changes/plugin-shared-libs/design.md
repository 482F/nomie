## ユーザーが判断する点

1 はユーザーが決めた。ほかは暫定で決めて進める (どれも後から変えられる。写しの manifest に残るのは `builtWith` の書き方で、手本と自作のプラグインをビルドし直せば戻せる)。

1. **Vue の版は、作者でなくビルドが書く**: manifest の `builtWith` に、写しをビルドしたときの `vue`・`vue-router` の版をそのまま書く (nomie の中のビルドは nomie の版、手本の vite の設定は解決した版)。
   nomie は、自分の版がそれと 1 つ目の桁が同じで、2 つ目の桁がそれ以上なら読む (patch の違いは比べない)。ui が `vue` を import するのに `builtWith` が無い写しは断る。
   patch を比べないのは、手本と自作のリポジトリが nomie と別の lockfile を持ち、後から install した側が新しい patch を取るため (点検 2 回目の時点で、手本は 3.5.48、nomie は 3.5.47)。
   これは「Vue は patch の版で template の helper を足さない」という、Vue の互換の方針に頼る (確かめていない)
   **決定 (ユーザー、2026-12-27)**: patch は比べない。patch でも「写しのほうが新しければ断る」にすると、作者が Vue の patch を nomie 以下に保ち続ける必要があり、端末ごとに nomie の版がずれる間は片方でだけ断られるため。作者は手本の雛形で Vue を nomie と同じ minor 版にそろえる
2. **vueutil の版は書かない**: 写しは vueutil を直に import せず、`@nomie/ui-api` を通して使う。その口で守っているのは名前だけ (固定のテスト)。部品の props・emits・slot を変えても落ちるテストは無く、写しは読めたまま描画が崩れうる (backlog の「型の変化は入口の名前の固定のテストで落とせない」と同じ穴。この change でも塞がない)
3. **Vue を抱えた写しは断る**: Vue の実体にだけある文字列 (`__v_isRef`) が ui の入口にあれば、external にし忘れたとみなす
4. **nomie の中のビルドの MDI の版は nomie が決める** (今は `@mdi/js` 7.4.47)。ソースの `package.json` は読まない (npm を解決しない方針のまま)。手元の vite でビルドする写しは、作者が選んだ版を使う
5. **アイコンが 64 KB (約 200 個) を超える写しは、nomie の中のビルドで断る** (`import * as` で全部の 2.8 MB を入れたことに気づくため)
6. **`UiIcon` の名前と props (`path`・`label`・`size`) は写しとの約束になる**: `@nomie/ui-api` の名前は固定のテストに入る。後で変えるなら写しのビルドし直しか `apiVersion` を上げることが要る (今ある写しは手本と自作だけ)
7. **アプリが 2.8 MB 増える**: `@mdi/js` の chunk は、nomie の中のビルドで初めて使うときにだけ読むが、web 版の dist と、それを読む Tauri 版の配布物 (インストーラーと APK) には入る (esbuild-wasm の約 15 MB と同じ扱い)

いちばん自信の無い点: 3 の見分け方 (1 の patch を比べないことはユーザーが決めた。Vue の方針に頼る点は残る)。Vue の minify した版にも、手本を Vue ごとビルドした ui.js にも残ることは確かめたが、Vue の内部の名前なので、Vue の大きな更新で変わりうる (そのときは見分けられなくなる)。

## Context

- change `user-plugins` (Decision 2・3) で、写しの bare import のうち共有のモジュール (`@nomie/plugin-api`・`@nomie/ui-api`・`vue`・`vue-router`) は、読み込むときに nomie の実体へ書き換えられる。
  vueutil は `@nomie/ui-api` が部品を再 export する。手本の vite の設定はこれらを external にし、nomie の中のビルド (change `user-plugin-build`) も external にする
- 手本の ui.js は 5.58 KB。Vue を中に入れてビルドすると 52.75 KB (minify して 33.2 KB) になり、nomie の provide/inject を受け取れない (別の Vue の inject は nomie の provide を見ない)
- Vue の版は約束していない (user-plugins の Decision 3: 「プラグインの側の Vue の版は nomie と同じ版に揃える。守る仕組みは無い」)。
  template をコンパイルしたコードは、ビルドした Vue の版の helper を名前で import する。nomie の Vue の大きな更新で helper が消えると、写しは読み込みか描画の途中で壊れる
- MDI はどこも使っていない。`@mdi/js` の `mdi.js` は 2.8 MB の ES module (`export var mdiXxx = "<path>"` の並び、`sideEffects: false`)。名前付きの import なら、esbuild も vite も使うものだけを残す (esbuild で 2 つを import して 255 B を確かめた)

## Goals / Non-Goals

- Goals: ビルドした Vue と合わない nomie で写しを動かさず、理由を出す。Vue を抱えた写しに気づく。写しが使うアイコンだけを持てる (どちらのビルドでも)
- Non-Goals: MDI を nomie と共有すること (下の Decision 4)。vueutil の版の範囲 (Decision 2)。Tauri 版 (写しをまだ読まない)

## Decisions

### 1. 共有のモジュールは変えない

- Vue・vue-router・`@nomie/ui-api` (vueutil を含む) の共有は今のまま。この change は版の約束と見分けを足すだけ

### 2. manifest の `builtWith` と照らし合わせ

- 不変条件: 写しの ui がコンパイルされた Vue (と import する vue-router) の版と、それを動かす nomie の版が、大きい版で同じで、nomie の方が新しいか同じ (patch は除く。ユーザーが判断する点の 1)。
  template をコンパイルしたコードは、ビルドした Vue の helper を名前で import するので、古い nomie には無い helper を呼びうるし、大きい版が違えば helper が消えうる
- そのため、版はビルドの道具が書く。作者が手で書く値にすると、ビルドの版と結びつかず、上げ忘れで通るべきでない写しが通る (点検 1 回目の指摘)
- manifest に `builtWith` (省略できる。省略は空) を足す: 共有のモジュールの名前 → 版の文字列。manifest を読むときに確かめるのは、名前と値が文字列であることだけ。
  版の書き方 (`x.y.z`。後ろの pre-release と build の部分は許して比べない) は、照らすときに確かめる。版を持つ共有のモジュールの名前 (`vue`・`vue-router`。`versionedSharedModules`。client-core の `user-plugin/load.ts` の 1 か所) にない名前は無視する。
  manifest の誤りにしないのは、`shelf.list` が manifest を読めない写しを一覧から外すため (名前の一覧を後で減らすと、端末の写しが黙って消える。点検 2 回目の指摘)
- 誰が書くか:
  - nomie の中のビルド (`buildCopy`): ソースの manifest の `builtWith` を、nomie の版 (ページの版の表) で書き直して写しの manifest にする (ソースの値は使わない。nomie のコンパイラと vue でビルドするため)。
    コンパイラは `@vue/compiler-sfc` を別に入れずに `vue/compiler-sfc` から読む (vue の package が同じ版を持つ)。runtime の版の印とコンパイラの版が別に動かない (点検 2 回目の指摘)
  - 手本の vite の設定: manifest を `public/` からでなく、小さな vite の plugin が出す。その plugin が解決した `vue`・`vue-router` の `package.json` の版を `builtWith` に書く。新しいプラグインは手本を写して作るので、同じ仕組みを持つ
  - 作者がほかの道具でビルドするなら、自分で書く (書かなければ断られる)
- 比べ方: nomie の版を N、`builtWith` の版を B とする。B の 1 つ目の桁が 0 でなければ、1 つ目の桁が同じで、N の 2 つ目の桁が B 以上。0 なら、2 つ目の桁まで同じ (どちらも 3 つ目の桁と pre-release は比べない)。
  pre-release を比べないので、nomie が beta の Vue の間は、同じ x.y の正式版でビルドした写しも通る (今の nomie は pre-release を選ばない)
  比べは `user-plugin/version-range.ts` の 1 つの関数 (依存を足さない)
- 照らすのは、入口のテキストが import する指定子 (es-module-lexer で読む。評価しない) のうち版を持つ共有のモジュールごと:
  `builtWith` に無ければ「ビルドした版を `builtWith` に書く (手本の vite の設定を使う)」と断り、書き方に合わなければその値を出して断り、合わなければ、ビルドの版と nomie の版を出して断る。
  import しないモジュールは照らさない (core だけの写しは要らない)
- いつ照らすか:
  - 読み込み (`createPluginLoader` の `load`): 書き換えの前、評価の前。ページの読み込みの失敗は、今までどおりその写しの失敗としてプラグインの画面に出る
  - 取り込み (`importCopy`。nomie の中のビルドも通る): ui の入口を、ページの版で照らす (今まで ui は取り込みで読まなかった。評価はしない)
- nomie の版は、ページの共有のモジュールの表の隣 (`client-web/src/user-plugins/page-load.ts`) に置く: `vue` は `vue` の `version`、`vue-router` は `vue-router/package.json` の `version`。
  型は `Record<VersionedSharedModule, string>` にし、名前の一覧と表が食い違えば型エラーになる
- 読み込み手 (`createPluginLoader`) は、共有のモジュールの表と並べて、その文脈の版の表 (`Partial<Record<VersionedSharedModule, string>>`) を受け取る。本体 (Worker) は空 (版を持つ共有のモジュールが無い)。
  指定子ごとに、まず共有のモジュールにあるかを見て (無ければ今までどおり断る。本体で `vue` を import すればここで落ちる)、あって版の表にもあれば `builtWith` と照らす
- 読み込み手に、評価しない確かめ `check(text, builtWith)` を足す (指定子・版・Vue を抱えているか)。`load` は `check` の後で書き換えて評価する。取り込みはページの読み込み手の `check` で ui を確かめる
- `load` と `check` は `builtWith` を必須の引数で受け取る (呼ぶ箇所を型検査が列挙する)
- nomie の Vue の大きな更新の後、nomie の中でビルドした写しは読めなくなる。「GitHub から作り直す」はフォルダの木が同じなら作らないので、欄から同じ指定で「GitHub から作る」を押して作り直す (読み込みの失敗の理由に書く)
- 比べた案:
  - 作者が範囲を書く (点検の前の案): ビルドの版と結びつかない
  - `apiVersion` に含める (Vue の大きな更新で `apiVersion` を上げる): 古い nomie に新しいコンパイラの写しを入れることは見分けられない
  - 完全な一致か N ≥ B (patch まで): 手本の lockfile と nomie の lockfile が別で、patch がずれるたびに断る。手本の Vue を nomie と同じ版に固定する案は、nomie の Vue を上げるたびに全部のプラグインのリポジトリを上げることになる

### 3. Vue を抱えた ui を断る

- 照らし合わせと同じ箇所 (読み込み手の `check`) で、`vue` を共有のモジュールに持つ読み込み手 (ページ) は、入口のテキストに `__v_isRef` があれば「Vue を中に入れている。`vue` を external にする」と断る (vue を渡す文脈で別の Vue を持つことが誤り)
- 印: Vue の reactivity が ref に付ける内部の名前。minify した版 (`vue.runtime.esm-browser.prod.js`) にも、手本を Vue ごとビルドした ui.js にも残ることを確かめた。共有の Vue を使う写しは、この名前を書かない
- core は見ない (core は本体で動き、`vue` は本体の共有に無いので、import すれば読み込みで失敗する。中に入れても本体の DOM の無い文脈で困るのは作者だけ)
- 守れない残り: Vue の内部の名前が変われば見分けられなくなる。この名前は Vue の reactivity と `@vue/shared` (`toDisplayString` の ref の見分け) にある。
  `@vue/shared` だけを中に入れたライブラリを抱えた写しは、Vue を 2 つ持たないのに断られる (起きる範囲は狭いと見ている。そうなったら印を reactivity の ref の作り方に絞る)。
  vue-router を中に入れたことは見分けない: vue-router の注入の鍵は大域でない `Symbol()` なので、中の `useRoute()` は nomie の router を見つけず、ルートを使う画面が壊れる (容量だけの問題ではない)。見分ける印を決めていないので backlog に残す。
  vueutil を中に入れたことも見分けない (vueutil は `vue` を import するので注入は噛み合い、容量だけの問題)

### 4. MDI は共有しない。写しが使うものだけを入れる

- nomie が全部を渡すと、使わない 2.8 MB を毎回読む。アイコンのフォントも同じ。写しが名前付きで import すれば、1 つ数百バイトで済む
- 手元の vite のビルド: 作者が `@mdi/js` を依存に入れ、名前付きで import する (手本で示す)
- nomie の中のビルド: 指定子 `@mdi/js` だけを、nomie が持つ `@mdi/js` の `mdi.js` で解決する (ほかの npm のパッケージは今までどおり断る)。
  `mdi.js` (`exports` の無いパッケージで subpath を読める) は esbuild-wasm と同じく、初めて `@mdi/js` を解決するときにだけ、`@mdi/js/mdi.js?raw` の動的な import で読む (アプリの起動で取らない。ビルドしたアプリでは別の chunk)。
  dev サーバは、実体のフォルダが `server.fs.allow` の外だと `?raw` を文字列にせず元の module を返す (点検 3 回目で、同じ置き方を試して確かめられた)。vite の設定の `fs.allow` に `@mdi/js` の実体のフォルダを足す
  esbuild の plugin の onLoad がそのテキストを返しても、使うものだけが残ることを、esbuild-wasm で確かめた (2 つで 255 B)。`buildCopy` は読み込む関数を引数で受け取る (テストは Node のファイルを渡す)
- アイコンの上限: ビルドの metafile で `@mdi/js` から出力に入ったバイト数を見て、64 KB を超えれば断る (`import * as` や名前で引く使い方で全部が入ったことに気づくため)。手元の vite のビルドの写しは見ない (作者の判断)
- 比べた案: CDN から取る (オフラインで描けない。CSP の `connect-src` は https を許すが、`img-src` の外の SVG を読ませる口が増える)

### 5. アイコンの部品

- vueutil に `UiIcon` (`components/icon/UiIcon.vue`): `path` (SVG の path の文字列、24×24 の座標) を `currentColor` で描く。`label` があれば `role="img"` と `aria-label`、無ければ `aria-hidden="true"` (飾り)。大きさは `size` (CSS の長さ、既定 `1.5em`)
- 部品は vueutil に置く決まり (CLAUDE.md の「vueutil との関係」)。MDI に依らない (path の文字列を受け取るだけ)
- `@nomie/ui-api` から再 export する (名前の一覧の固定のテストに足す。足すだけなので `apiVersion` は上げない)

### 6. 手本

- manifest を `public/nomie-plugin.json` から根の `nomie-plugin.json` に移し、vite の plugin が `builtWith` を足して `dist` に出す (nomie の中のビルドは根の manifest も読む)
- `@mdi/js` を依存に入れ、一覧の画面で `mdiBookmark` を `UiIcon` で描く。README に `builtWith` とアイコンの書き方を足す

## Risks / Trade-offs

- 今ある写しは、`builtWith` が無いと読めなくなる → 公開前で、写しは web 版の開発の端末にしか無い。ビルドし直して取り込み直せばよい
- `@mdi/js` の版は nomie の中のビルドでは選べない → アイコンが増えるだけの更新なら困らない。消えたアイコンを名前付きで import する写しは、ビルドで「無い名前」の誤りになる (esbuild が出す)。
  `import * as` から名前で引いた場合は誤りにならず、アイコンが空になる (確かめた)。手本は名前付きの import を示す
- アイコンの上限の 64 KB は、作者が本当に多くのアイコンを使うと邪魔になる → そのときは手元でビルドすれば通る (手元の写しは見ない)

## 確かめていない前提

- dev サーバとビルドしたアプリ (CSP の下) で、`mdi.js` を `?raw` の動的な import で文字列として読めること (タスク 2.3 で dev を、3.2 の browser-check でビルドしたものを確かめる)
- Tauri 版 (写しをまだ読まない)
