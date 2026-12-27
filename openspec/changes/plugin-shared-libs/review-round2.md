# Review

## 結論

直してから進める。手本は今、nomie より新しい patch の Vue (3.5.48。nomie は 3.5.47) を解決している。そのため design の比べ方 (N ≥ B) では、手本を手元でビルドした写しを nomie が断る。手本の版を nomie の版にどう揃えるかが、design にも tasks にも無い。また browser-check はこの道を通らないので、気づけない。

## 指摘

### 手本が nomie より新しい Vue を解決していて、design の比べ方では手本の写しが断られる

- 根拠:
  - `nomie-plugin-sample/pnpm-lock.yaml:1093` は `vue@3.5.48`。`node -p 'require("./node_modules/vue/package.json").version'` (手本) も `3.5.48`。nomie は `pnpm-lock.yaml:1623` で `vue@3.5.47`。手本の `package.json` は `"vue": "^3.5.47"` で、lockfile は nomie と別。どちらも `minimumReleaseAge: 10080` なので、後で `pnpm install` した側が新しい patch を取る
  - design の Decision 2 では、手本の vite の plugin が解決した版 (= 3.5.48) を `builtWith` に書く。nomie は N ≥ B で照らす (3.5.47 < 3.5.48)。だから spec の「新しい Vue でビルドした」と同じ理由で、取り込みで断る
  - 今の手本の `dist/ui.js` も 3.5.48 のコンパイラで作ったもの。readme の「vue と vue-router は nomie と同じ版にする」は、すでに破れている
  - browser-check の「ユーザーのプラグイン」は、`client-web/scripts/browser-check.ts:562` の自前の `samplePlugin` を使い、手本のリポジトリのビルドは使わない。tasks の 3.1 の確かめは「手本の check とビルドの大きさ」だけで、手本の写しを nomie に取り込む確かめが無い
- 確かさ: 確かめた (lockfile と、解決した版を読んだ)
- 放置した場合: 実装を終えてユーザーが手本 (かそれを写した自作のプラグイン) をビルドして取り込むと、理由を出して断られる。手本を写した作者のリポジトリは、nomie より後に install するたびに同じことが起きる。
  直すには、次のどちらかを design に書く。手本が `vue`・`vue-router` を nomie と同じ版に固定する (固定を何が守るかも)。または patch を比べない (`x.y` まで)。後者は、patch のコンパイラの出力が古い patch の runtime で動くかという、確かめていない前提に乗る。だからユーザーの判断が要る

### `builtWith` の名前を厳しく検査すると、名前の一覧から外した後、その名前を持つ写しが一覧から消える (戻せると書いた判断が残る)

- 根拠:
  - design の Decision 2 は、`versionedSharedModules` にない名前を manifest の誤りにする。spec の「builtWith の知らない名前」も、失敗すると書く
  - `client-core/src/user-plugin/shelf.ts:216-245` の `list` は、`parseManifest` が投げた写しを catch してコンソールに出し、一覧から外す (「manifest を読めない写しは出さない」)。プラグインの画面から消すこともできなくなる
  - 手本の vite の plugin は、ui が import するかに関わらず `vue`・`vue-router` の両方を書く (Decision 2・6)。nomie の中のビルドも、両方を nomie の版で書く
  - 冒頭の「どれも後から変えられる…ビルドし直せば戻せる」は、名前の一覧を減らす変更 (例: `vue-router` を版を持つ共有のモジュールから外す) には当てはまらない。端末にある写しは、ビルドし直す前に一覧から見えなくなる
- 確かさ: 確かめた (コードを読んだ)。実際に名前を減らす予定は無い
- 放置した場合: 名前の一覧が、端末に保存した写しを読めるかどうかの条件になる。減らすと、その名前を持つ写しが黙って消え、その写しを使う登録が開けなくなる。
  取り込みのときだけ名前を検査するか、読むときは知らない名前を無視すれば、この縛りは無くなる

### 写しの `builtWith` に書く版 (`vue` の runtime の版) と、実際にコンパイルした `@vue/compiler-sfc` の版が、どこでも結びついていない

- 根拠: `client-web/package.json:48` は `"@vue/compiler-sfc": "3.5.47"` (固定) で、`:50` は `"vue": "^3.5.47"`。`client-web/src/user-plugins/build/sfc.ts:1-6` は `@vue/compiler-sfc` を直に import する。
  Decision 2 は、写しの `builtWith` を「ページの版の表」(`vue` の `version`) で書く。2 つの版が同じであることを守るテストも型も無い。`vue` の package は `./compiler-sfc` を export する (確かめた)
- 確かさ: 確かめた (今は両方 3.5.47 で、食い違いは起きていない)
- 放置した場合: コンパイラだけを上げると、新しいコンパイラの出力が古い版の印で通る。Decision 2 が守るはずの不変条件 (「コンパイルした Vue の版」と照らす) が、黙って破れる。
  `vue/compiler-sfc` から import するか、2 つの `version` が等しいことを確かめるテストを置けば防げる

### Vue を抱えた印 `__v_isRef` は、Vue の reactivity の外の `@vue/shared` にもある

- 根拠: `node_modules/.pnpm/@vue+shared@3.5.47/.../shared.esm-bundler.js:539` は `return !!(val && val["__v_isRef"] === true);` (`toDisplayString` が使う `isRef`)。
  design の Decision 3 は「この名前を持つのは Vue の reactivity だけと見ている」と書くが、そうではない。
  なお、手本を Vue ごとビルドした ui.js には印が残り (`/tmp` に出して 4 個)、external にした `dist/ui.js` には 0 個だった (どちらも確かめた)
- 確かさ: 文字列があることは確かめた。`@vue/shared` だけを中に入れるライブラリが実際にあるかは推測
- 放置した場合: `@vue/shared` の `toDisplayString` などを直に使うライブラリを中に入れた写しが、Vue を 2 つ持たないのに断られる。起きる範囲は狭い。design の「守れない残り」の記述を直す程度

### 名前空間からアイコンを引いて、そのアイコンが MDI から消えたとき、ビルドは通り、アイコンが黙って描かれない

- 根拠: esbuild-wasm 0.28.2 で、design と同じ onLoad で `mdi.js` を返して試した (`/tmp/critic-scripts/mdi2.mjs`)。`import { mdiNoSuchIcon } from '@mdi/js'` は `No matching export` の誤りになる。`import * as i from '@mdi/js'; i.mdiNoSuchIcon` は誤りも警告も無くビルドが通り、値は `undefined` になる。
  名前空間からの静的な参照は tree-shaking され (`i.mdiAbacus` で 168 B)、64 KB の上限にもかからない。
  design の Risks の「消えたアイコンを使う写しは、ビルドで『無い名前』の誤りになる」は、名前付きの import だけに当てはまる
- 確かさ: 確かめた
- 放置した場合: nomie が `@mdi/js` を上げたとき、`import * as` で書いた写しは、作り直してもアイコンが空になったまま気づかない。手本で名前付きの import を示すなら、影響は小さい

### pre-release の部分を比べないので、Vue の beta の間は N ≥ B が成り立たない組を通す

- 根拠: Decision 2 は「後ろの pre-release と build の部分は許して比べない」と書く。nomie が `3.6.0-beta.1` なら、`3.6.0` でビルドした写しも x.y.z が等しいので通る (spec も同じ)
- 確かさ: 規則から確かめた。nomie が pre-release の Vue を使う予定があるかは知らない (今の `^3.5.47` は pre-release を選ばない)
- 放置した場合: beta の Vue を試す間だけ、新しいコンパイラの写しが古い beta の runtime で動きうる。小さい

## ユーザーが判断すべきなのに、design に載っていない点

- 手本 (と、それを写した自作のプラグイン) の Vue の版を nomie の版に固定するのか、比べ方を緩めて patch の違いを許すのか (1 つ目の指摘)。前者は、nomie の Vue を上げるたびに手本と自作のリポジトリも上げることになる。後者は、patch のコンパイラの出力が古い patch の runtime で動くという、確かめていない前提に乗る
- `builtWith` の名前の一覧が、端末にある写しを読めるかの条件になること (2 つ目の指摘)。design は「どれも後から変えられる」としているが、名前を減らす方向には残る

## 確かめられなかったこと

- ビルドしたアプリと dev サーバで、`@mdi/js/mdi.js?raw` の動的な import が読めること (design も未確認とする)。vite 7.3.8 は、文字列の動的な import を import の解析で解決して `safeModulePaths` に足す (`config.js:27429`)。そのため dev の `fs.allow` (`client-web/vite.config.ts:29-31`) では断られないと読んだが、実行はしていない
- Vue の次の大きな版 (3.6 の vapor を含む) でも、ref の印が `__v_isRef` のままか (ネットワークを使えない)
- pinia・VueUse などのよく使うライブラリが、`__v_isRef` を中に持つか (nomie の依存に無い。nomie の `node_modules` で見つかったのは、Vue の各パッケージと `@vue/test-utils` だけ)
- 古い minor の Vue のコンパイラの出力が、新しい minor の runtime で動くこと (Vue の互換の方針に頼っている。design も試していない)
