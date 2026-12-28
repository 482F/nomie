# Review

## 結論

このまま進めてよい。ユーザーが判断する点に影響する誤りは見つからなかった。ただし、dev サーバでは `@mdi/js/mdi.js?raw` が文字列として読めない (今の `server.fs.allow` の下で再現した)。そのため、design の「確かめていない前提」と tasks の順を、実装の最初で直す。

## 指摘

### dev サーバでは `@mdi/js/mdi.js?raw` が `export default "<テキスト>"` にならず、元の module (名前付きの export だけ) が返る

- 根拠:
  - nomie の `client-web/vite.config.ts:29-31` は `server.fs.allow: ['.', '../../tsutil', '../../vueutil']` (root は client-web)。pnpm の依存の実体は `nomie/node_modules/.pnpm/...` にあり、client-web の外になる
  - 同じ形を `/tmp/critic3/vt` に作って試した。root の外に実体を置き、`node_modules/@mdi/js` から symlink し、`fs.allow: ['.']` にした。vite は nomie と同じ 7.3.8
    - `import('@mdi/js/mdi.js?raw')` は `/@fs/tmp/critic3/store/@mdi/js/mdi.js?raw` に書き換わる
    - 書き換えた module を読む前にその URL を取ると `403 Restricted` になる
    - 読んだ後に取ると `200 text/javascript` で、中身は `// Material Design Icons v7.4.47\nexport var mdiAbTesting = ...` (元のファイルのまま。`default` が無い)。だから `(await import(...)).default` は `undefined` になる
    - 静的な `import t from '@mdi/js/mdi.js?raw'` も同じ URL になる (動的か静的かの違いではない)
    - root の中のファイル (`/src/a.js?raw`・`/localmdi/mdi.js?raw`) は `export default "..."` になる
    - `fs.allow` に実体のフォルダ (`/tmp/critic3/store/@mdi/js`) を足すと、`export default "..."` になる
    - `vite build` では、別の chunk (`mdi-*.js`、中身は ``const C=`// Material Design Icons...``) に分かれ、問題は無い
  - `client-web/src/user-plugins/build/esbuild-browser.ts:15` に「動的な import の ?url は dev で壊れた」とある。同じ原因と見ている (推測)
  - design の「確かめていない前提」はビルドしたアプリ (CSP) だけを挙げ、dev を挙げていない。tasks では、これを確かめるのが最後の 3.2 (browser-check の「nomie の中でビルドする」)
- 確かさ: 再現は確かめた。nomie の dev サーバそのものでは試していない (`@mdi/js` を入れられないため)
- 放置した場合: dev で nomie の中のビルドが `@mdi/js` を解決すると、esbuild の onLoad に `undefined` を渡す。2.3 を終えた後、3.2 の dev のシナリオで初めて気づく。
  直し方: `vite.config.ts` の `server.fs.allow` に `@mdi/js` の実体のフォルダを足す。パスは設定ファイルの中で package.json から解決する。最初の確かめを 2.3 に入れる

### 本体の読み込み手で、版を持つ共有のモジュールをどう照らすかが決まっていない

- 根拠:
  - design の Decision 2 は、ページの版の表を `Record<VersionedSharedModule, string>` にし、本体の表を「空の表」にすると書く。空の表はその型に入らない。`createPluginLoader` が受け取る型が決まっていない
  - spec の「共有のモジュールの版の照らし合わせ」は「写しの入口が `vue`・`vue-router` を import するなら」とだけ書き、文脈を限っていない。本体には、照らす相手の N が無い
  - 既存の要件「本体で vue を import する → 評価せずに失敗する」(`openspec/changes/user-plugins/specs/user-plugin/spec.md` の「共有のモジュールへ書き換えて読み込む」) と組み合わせたときの順が無い。
    `load.ts` は今、共有に無い指定子で投げる。照らし合わせをその前に置くと、`vue` を import する core を取り込んだときの理由が「`builtWith` に書く」になる (書いても本体では読めない)
- 確かさ: 確かめた (design と spec の文面と、`client-core/src/user-plugin/load.ts`・`host-load.ts:18-20` を読んだ)
- 放置した場合: 実装者が決めることになる。理由の文が誤った方向へ案内しうる。小さい。
  直し方: 照らすのは、その読み込み手の `shared` にある版を持つモジュールだけにすると design と spec に書く

## ユーザーが判断すべきなのに、design に載っていない点

なし。

## 確かめられなかったこと

- patch の違いを比べないことの前提 (「Vue は patch で template の helper を足さない」)。手元にある `@vue/compiler-core` の 3.5.28・3.5.47・3.5.48 で、`helperNameMap` の名前の集合が同じことは確かめた。
  helper の振る舞いが同じかと、ほかの patch や minor については確かめていない
- ビルドしたアプリで、CSP (`script-src 'self' blob: 'wasm-unsafe-eval'`) の下で `mdi-*.js` の chunk を動的な import で読めること。`'self'` の chunk なので通ると読んだが、ブラウザでは試していない
- `__v_isRef` を中に持つ、よく使われるライブラリ (pinia・VueUse など) があるか。ネットワークが使えず、手元にも無い。
  なお、nomie の `@vue/compiler-sfc` 3.5.47 で、v-model と template の ref を含む script setup をコンパイルした出力には、`__v_isRef` は無かった (`isRef` を `vue` から import する)
- Vue の次の大きな版でも、ref の印が `__v_isRef` のままか
