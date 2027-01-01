## 1. message の post

- [ ] 1.1 `post(text, tags, messageId | null)` にし、呼ぶ所 (画面・テスト・fixture・commands・確認用のページ) を直す
- [ ] 1.2 ID を渡すシナリオと、`undefined` のときのテストを足す

## 2. channel プラグイン

- [ ] 2.1 `client-core/src/plugin/builtin/channel/` (表・operation・consume・allow・core) と `builtinPluginDefs` への追加
- [ ] 2.2 builtin-channel のシナリオのテスト
- [ ] 2.3 収束のテストの fixture と commands、形式と収束の固定ファイル

## 3. 画面

- [ ] 3.1 `TimelineView` に `at` の行き先と投稿欄の slot を渡す形にする (timeline の画面の振る舞いは変えない)
- [ ] 3.2 タグの並びの入力を `use-tag-list.ts` と `TagListField.vue` に分け、投稿欄が初期値を受け取る
- [ ] 3.3 chat の宣言に channel と画面 3 つを足す。`channels`・`channel` (一致の確かめ)・`channelSettings`
- [ ] 3.4 timeline の「この検索でチャンネルを作る」と外枠の「チャンネル」
- [ ] 3.5 画面のテスト (composable と `*.dom.spec.ts`)

## 4. 確かめと文書

- [ ] 4.1 `pnpm run check`、browser-check、client-core の変異テスト
- [ ] 4.2 architecture.md・backlog・CLAUDE.md の構成を更新し、change を archive する
