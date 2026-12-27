# Review

## 結論

直してから進める。この change の中心である Vue の版の範囲 (`shared`) は作者が手で書く値で、写しをコンパイルした Vue の版とどこでも結びついていない。nomie の中のビルドでは nomie 自身のコンパイラで作るのに、作者の書いた範囲を照らすことになる。また spec の差分が、既存の要件と矛盾したまま ADDED になっている。

## 指摘

### 版の範囲が、写しをコンパイルした Vue と結びついていない (「機械で守る」が成り立たない)

- 根拠:
  - design の Decision 2 の「比べた案」は「`nomie と同じ版にする` を機械で守るには、作者のビルドの版を書かせるしかない」と書く。けれども範囲は `public/nomie-plugin.json` に手で書く値で、ビルドが書くのではない。手本の vite の設定 (`nomie-plugin-sample/vite.config.ts`) は `public/` をそのまま `dist` に写すだけ。ビルドした Vue の版と範囲を比べるものは、design にも tasks にも無い
  - design の例そのものがずれている。手本は `vue: ^3.5.47` でビルドする (`nomie-plugin-sample/package.json:20`) のに、design の Decision 6 では `"shared": { "vue": "^3.5.0" }` と書く。nomie が 3.5.0〜3.5.46 なら、3.5.47 のコンパイラが出したコードでも通ってしまう
  - nomie の中のビルドは、SFC を nomie の `@vue/compiler-sfc` (3.5.47 に固定。`client-web/package.json:48`、`client-web/src/user-plugins/build/sfc.ts`) でコンパイルする。そのうえで manifest はソースのものをそのまま写す (`build.ts` の `buildCopy`: `output = new Map([[manifestFileName, data]])`)。この道で照らすのは、作者が自分の手元を想って書いた範囲と nomie の版になる。実際にコンパイルした版は照らされない。ソースに `shared` が無ければ、nomie 自身がコンパイルした写しでも、取り込みで断られる
  - nomie の Vue の大きな更新の後も同じ。中でビルドした写しは、作者がソースの範囲を書き換えて commit するまで直らない。ソースを変えなければ、「GitHub から作り直す」もフォルダの木の sha が同じなので作り直さない (`client-web/src/shell/PluginsPanel.vue:150`)。nomie のコンパイラで作り直す道が無い
- 確かさ: 確かめた (コードと設定を読んだ)
- 放置した場合: 作者が範囲の更新を忘れると、断るべき写しが通り、通すべき写しが断られる。作者がこの change の後で Vue の大きな版でビルドしても、`^3.5.0` のままなら古い nomie で読み込まれて壊れる。範囲が守るのは「作者が書き忘れない」ことだけ。直し方: nomie の中のビルドでは、`shared` を nomie のコンパイラの版から nomie が書く (ソースの値で上書きする)。手本の vite の設定では、解決した `vue` の版から manifest の `shared` を出す

### spec の差分が、既存の要件と矛盾したまま ADDED にしている

- 根拠:
  - `openspec/changes/user-plugin-build/specs/user-plugin-build/spec.md` の「ビルドの import の解決」は、相対のパスと共有のモジュール (`@nomie/plugin-api`・`@nomie/ui-api`・`vue`・`vue-router`) だけを解決し、それ以外は断る、と書く。この change は「ビルドでアイコンを解決する」を ADDED で足すが、元の要件は書き換えない。archive すると、`@mdi/js` を断る要件と解決する要件が両方残る
  - `openspec/changes/user-plugins/specs/user-plugin/spec.md` の「プラグインの形」は manifest の欄を列挙する (`shared` を含まない)。こちらも書き換えずに `shared` の要件を足している
- 確かさ: 確かめた
- 放置した場合: 仕様が矛盾し、どちらの要件をテストが守るのか決まらない。直し方: 2 つとも MODIFIED にして、元の要件の文を直す

### vue-router を中に入れた写しは、容量の問題ではなく注入が噛み合わずに壊れる。見分けもしない

- 根拠: Decision 3 は「vue-router と vueutil を中に入れたことは見分けない (vueutil は vue を import するので注入は噛み合い、容量だけの問題)」と書く。けれども vue-router の注入の鍵は大域でない Symbol で作られる。`node_modules/.pnpm/vue-router@4.6.5*/.../dist/devtools-C3Hva4Qk.mjs:646` に `const routerKey = Symbol(...)`、`:653` に `routeLocationKey` があり、prod 版にも `Symbol(\`\`)` が 6 個ある。中に入れた vue-router の `useRoute()`・`useRouter()` は、nomie が provide した router を見つけない。Vue を中に入れたのと同じ種類の間違いで、design はそのうち Vue だけを扱っている
- 確かさ: 鍵が大域でない Symbol であることは確かめた。写しが実際に壊れるかは推測 (試していない)
- 放置した場合: external にし忘れた写しが、取り込みも読み込みも通り、ルートを使う画面だけが動かない。手本の設定どおりなら起きない (手元でビルドした写しだけの問題)。見分けないなら、design の「守れない残り」に、容量の問題としてでなく、壊れる問題として書く

### vueutil の部品の約束を「`apiVersion` と名前の固定のテストが守る」と書くが、固定しているのは名前だけ

- 根拠: ユーザーが判断する点の 2 は「その口の約束は今までどおり `apiVersion` と名前の固定のテストが守る」と書く。けれども `test/src/client-web/user-plugins/api.spec.ts` が固定するのは `Object.keys(uiApi)` (名前) だけ。写しの template をコンパイルしたコードは、vueutil の部品の props・emits・slot の名前に頼る。そこを変えても、どのテストも落ちない。この穴は backlog (`document/backlog.md:614` 「型の変化は入口の名前の固定のテストで落とせない」) にあるが、design の判断の 2 は守られているように書いている。vueutil にはユーザーの決まりで部品を足し続ける (CLAUDE.md の「vueutil との関係」)。props が変わることは、Vue の版が変わることより起きやすい
- 確かさ: 確かめた
- 放置した場合: ユーザーが「vueutil の版は書かない」を、守りがある前提で承認する。部品の props を変えると、写しは読み込めたまま描画が崩れる

### `^0.y.z` の意味が design と spec で違う

- 根拠: design の Decision 2 は「`^0.y.z` は y が同じ」と書く。spec は「`^` は最初の 0 でない桁が同じ」(npm と同じ) と書く。`^0.0.3` を design どおりに読むと 0.0.x のどれでも通り、spec どおりに読むと 0.0.3 だけが通る
- 確かさ: 確かめた (文書の食い違い)
- 放置した場合: 今の対象 (vue 3.x・vue-router 4.x) には関係しない。テストがどちらを固定するかが実装の時に決まる

## ユーザーが判断すべきなのに、design に載っていない点

- 範囲を誰が書くか (上の 1 つ目の指摘)。作者が手で書くのか、ビルド (nomie の中のビルドと、手本の vite の設定) が書くのか。今の design のままなら、作者がビルドの Vue を上げるたびに範囲を手で直すことになる
- `UiIcon` の名前と props (`path`・`label`・`size`) が写しとの約束になる。`@nomie/ui-api` の名前は固定のテストに入るので、後で名前や props を変えると、写しのビルドし直しか `apiVersion` を上げることが要る。user-plugins の design が「戻すと作り直しが要る判断」に載せた共有のモジュールの名前と同じ種類だが、この design では戻せる判断の扱いになっている
- `@mdi/js` (約 2.8 MB) の chunk が、web 版の `dist` に入る。Tauri 版も `dist` を読む (`frontendDist`) ので、写しを読まない Tauri 版のインストーラーと APK にも入る。この change の動機は容量なので、アプリの側が増えることを一言載せる

## 確かめられなかったこと

- `@mdi/js` はまだ入っていない (ネットワークを使えない)。次の 3 つは確かめていない
  - パッケージの `exports` が `@mdi/js/mdi.js` の subpath を許すか
  - ブラウザで `mdi.js` のテキストを esbuild に渡す方法 (`?raw` か、名前空間から作り直すか)。design は方法を書いていない
  - esbuild の plugin (onLoad) が返す中身でも、design が書く「2 つで 255 B」の tree-shaking が効くか (design が確かめたのは通常のパッケージの解決と読める)
- `__v_isRef` を持つほかのライブラリ (ref を名前で見分けるもの) を中に入れた正しい写しが、誤って断られないか。nomie の `node_modules` の中では、Vue の外で見つかったのは `@vue/server-renderer` だけだった。VueUse や Pinia などは入っていないので確かめていない。design の「正しい写しを断ることは無い」は、作者が書く文字列にも依る
- 手本を Vue ごとビルドした ui.js に `__v_isRef` が残ること (design は確かめたと書く)。確かめたのは、Vue の minify した版 (`vue.runtime.esm-browser.prod.js`、8 個) と `@vue/reactivity` の bundler 版に、この名前があることまで。手本を Vue ごとビルドし直してはいない
- vueutil の部品が import する `vue` が、nomie のビルドで nomie の `vue` と同じ 1 つの実体になるか。`../vueutil/node_modules/vue` は vueutil の側の `.pnpm` を指していて、client-web の `vite.config.ts` に `resolve.dedupe` が見当たらない。この change の前からの話で、`dist` が無いので確かめていない
