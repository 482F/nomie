## 1. message の post

- [x] 1.1 `post(text, tags, messageId | null)` にし、呼ぶ所 (画面・テスト・fixture・commands・確認用のページ) を直す
- [x] 1.2 ID を渡すシナリオのテストを足す
- [x] 1.3 読めない前の版の写しを置き換えられるようにする (Decision 10)
- [x] 1.4 apiVersion を 3 にし、nomie-plugins の写し (music・bookmark。clock の写しはまだ無い) の manifest を 3 にして作り直す (端末に入れ直すのは、ユーザーに聞いてから)

## 2. channel プラグイン

- [x] 2.1 `client-core/src/plugin/builtin/channel/` (表・operation・consume・allow・core) と `builtinPluginDefs` への追加
- [x] 2.2 builtin-channel のシナリオのテスト
- [x] 2.3 収束のテストの fixture と commands、形式と収束の固定ファイル

## 3. 画面

- [x] 3.1 `TimelineView` に `at` の行き先を渡し、`showLatest` を expose する (投稿欄は一覧の外)。 (timeline の画面の振る舞いは変えない)
- [x] 3.2 タグの並びの入力を `use-tag-list.ts` と `TagListField.vue` に分け、投稿欄が初期値を受け取る
- [x] 3.3 chat の宣言に channel と画面 3 つを足す。`channels`・`channel` (一致の確かめ)・`channelSettings`
- [x] 3.4 timeline の「この検索でチャンネルを作る」と外枠の「チャンネル」
- [x] 3.5 画面のテスト (composable と `*.dom.spec.ts`)

## 4. 確かめと文書

- [x] 4.1 `pnpm run check`、browser-check (チャンネルの場面は足していない。DOM のテストで確かめる)、client-core の変異テスト
- [x] 4.2 architecture.md・backlog・CLAUDE.md の構成を更新し、change を archive する
