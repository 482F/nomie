# Proposal

## Why

timeline は `q` の検索で居場所を決め、投稿にタグを付けられるようになった (change `search-timeline`・`message-tags`)。
よく使う検索と、そこで投稿するときに付けるタグを毎回書き直す手間があり、絞り込んだ一覧では投稿できない。
`document/backlog.md` の「チャンネル」と、architecture.md の「チャンネルは query と投稿時のタグ」。ユーザーの依頼 (2027-01-01):「チャンネル、というか、タグ検索、投稿周りの方も進めてください」。

## What Changes

- ビルトインのプラグイン `channel` を足す。チャンネル = 名前・検索の文字列 (query)・投稿時に付けるタグ・パブリックかプライベートか
  - `create` / `update` (名前・query・タグをまとめて後勝ち) / `delete` (論理削除)。変えられるのは作った人だけ
  - プライベートなチャンネルは、作った人の画面にだけ出す (データは全端末にあり、隠すのは画面だけ。architecture.md の「プライベートなデータは画面で絞り込む」)
- message の `post` の operation の関数に、message の ID を渡す引数を足す (`post(text, tags, messageId | null)`。null なら今までどおり作る)。
  画面が投稿した件を知って、チャンネルの query に一致するかを確かめるため。body と形式は変えない
- chat の UI プラグインに画面を足す
  - `channels`: 見えるチャンネルの一覧と、新しく作るリンク
  - `channel` (引数 `id`・`at`): チャンネルの query の timeline と投稿欄。投稿欄のタグの初期値はチャンネルのタグ。
    投稿した件が query に一致しなければ、投稿欄で知らせる
  - `channelSettings` (引数 `id`・`q`): 作る (`id` が空) と変える。付けるタグの初期値は query の最初のタグ
  - timeline の画面から、今の `q` でチャンネルを作る画面に移れる
- ワークスペースの外枠の画面のリンクに、チャンネルの一覧を足す
- ユーザーのプラグインの API の `apiVersion` を 3 に上げる (`post` の型が変わる)。入れてある前の版の写しを今の規則で読めなくても、作り直した写しで置き換えられるようにする

## Capabilities

### New Capabilities

- `builtin-channel`: ビルトインの channel プラグイン (作る・変える・消す、見えるチャンネルを読む)
- `channel-screen`: chat の UI プラグインのチャンネルの画面 (一覧・チャンネルの timeline と投稿欄・設定)

### Modified Capabilities

- `builtin-message`: `post` の operation の関数が message の ID を受け取る
- `message-timeline`: timeline の画面からチャンネルを作る画面に移るリンク

## Impact

- ユーザーのプラグインの取り込み (`client-web/src/user-plugins/import.ts`。user-plugin の spec はまだ archive されていない change `user-plugins` にあるので、この change は design の Decision 10 に書く)

- `client-core/src/plugin/builtin/channel/` (新しい)、`plugin/builtin/index.ts`、`message/index.ts` (`post` の引数)、形式と収束の固定ファイル
- client-web: `ui/chat/` (画面 3 つ、投稿欄のタグの初期値と知らせ)、`shell/WorkspaceHeader.vue`
- test: channel のテスト、収束のテスト (fixture と commands)、画面のテスト、`post` を呼ぶテストの引数
- 並行の枝と重なる: タグの補完 (`claude-duet/tag-completion`) は投稿欄のタグの入力を変える
