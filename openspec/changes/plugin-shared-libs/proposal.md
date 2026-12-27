## Why

ユーザー (2026-12-27): プラグインの UI について、Vue や Material Design Icons などのライブラリは nomie が提供するものを使い、各プラグインのビルドに含めないようにしたい (容量のため)。
話し合いの結果、Vue と vueutil は nomie と共有し、MDI はプラグインが使うアイコンだけを入れる、という分け方に決まった。

調べると、Vue・vue-router・vueutil (`@nomie/ui-api` が再 export) は、change `user-plugins` で既に共有のモジュールになっている
(手本の vite の設定も、nomie の中のビルドも external にしている)。残っているのは次の 3 つ。

- プラグインが前提にする Vue の版を書く場所が無く、合わない版の nomie でも読み込んで、template の helper や注入が噛み合わずに壊れる (user-plugins の design の Decision 3 に「守る仕組みは無い」とある)
- 作者が external にし忘れて Vue を写しに入れても、読み込みでは気づけない (写しが約 10 倍になり、nomie の注入を受け取れない)
- nomie の中のビルドは npm のパッケージを解決しないので、写しがアイコンを使えない

## What Changes

- manifest に `builtWith` (写しをビルドした `vue`・`vue-router` の版) を足し、ビルド (nomie の中のビルドと手本の vite の設定) が書く。ui がそのモジュールを import するなら必須にし、取り込みと読み込みで、評価の前に nomie の版と照らす (大きい版が同じで nomie が新しいか同じ)。合わなければ理由を出して断る
- ui の入口が Vue の実体を抱えていれば、取り込みと読み込みで断る
- nomie の中のビルドで `@mdi/js` を解決する (nomie が持つ写しから、使うアイコンだけを入れる)。アイコンが多すぎれば断る
- vueutil にアイコンの部品 `UiIcon` を足し、`@nomie/ui-api` から再 export する
- 手本 `nomie-plugin-sample` のビルドが `builtWith` を書くようにし、アイコンを 1 つ使う

## Capabilities

### New Capabilities

(なし)

### Modified Capabilities

- `user-plugin`: manifest の `builtWith`、共有のモジュールの版の照らし合わせ、Vue を抱えた ui を断る
- `user-plugin-build`: `@mdi/js` の解決、写しの manifest に `builtWith` を書く

## Impact

- client-core: `user-plugin/manifest.ts` (`builtWith`)、`user-plugin/load.ts` (評価の前の照らし合わせ)、`user-plugin/version-range.ts` (新)
- client-web: `user-plugins/page-load.ts` (ページの版)、`user-plugins/import.ts` (取り込みで ui を照らす)、`user-plugins/build/` (`@mdi/js`)、`ui/plugin-api.ts` (`UiIcon`)
- 依存: `@mdi/js` を client-web に足す (nomie の中のビルドだけが、初めて使うときに読む。約 2.8 MB)
- vueutil: `UiIcon` (story・テスト・VRT)
- 今までの写し (manifest に `builtWith` の無い、vue を import する ui) は読めなくなる。取り込み直しが要る (公開前で、写しは web 版の開発の端末にしか無い)
