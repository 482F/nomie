## 1. vueutil

- [x] 1.1 markdown-it を依存に足す (minimumReleaseAge で選ばれる版。`scan:deps`)
- [x] 1.2 `render-markdown.ts` (解析の設定、token → VNode、要素と属性の表、リンクと画像、`openLink`) と `UiMarkdown.vue`
- [x] 1.3 Node のテスト (書き方・HTML・リンク・画像・要素と属性の表を組み合わせで確かめる)、ブラウザのテスト (要素・スクリプトが走らない・画像を読み込まない・描き直し・openLink)、story と VRT の基準の画像

## 2. nomie

- [x] 2.1 本文の部品 `MessageBody.vue` (Tauri 版はリンクを押しても何もしない) を作り、timeline の各件と 1 件の画面の閲覧の本文にする (class `text` を残す)。編集の欄と競合のまとめは文字のまま
- [x] 2.2 DOM のテスト: timeline と note の本文の描き方 (spec のシナリオ)、リンクの属性、note の編集の欄は文字のまま
- [x] 2.3 browser-check の台本の本文の読み方を innerText にする (`<br>` の改行)
- [x] 2.4 `pnpm run check`、browser-check (ビルドしたものの CSP の違反が出ないこと・本文の確かめ。40 場面中 39。落ちた「message を読み込んでいない登録に、ビルトインのプラグインを足して開く」は期待の一覧に file が無い古い期待で、この change と無関係)
- [x] 2.5 architecture.md と backlog を直し、archive する (ユーザーの判断: 2027-01-01、4 点とも推奨どおり)

## 3. 後の作業 (この change では作らない)

- [ ] 3.1 (backlog の client-tauri へ移した) Tauri 版: opener を足し、本文のリンクを既定のブラウザで開く (Windows と Android で確かめる)。ほかの移動 (webview の外へのページ移動) も止めるかを決める
