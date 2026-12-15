# Proposal

## Why

画面の土台 (backlog の [3] の 4) の 1 つ目。route の解決 (`ui-shell`)・`defineUi` に渡す公開面の出どころと `watch` を包む composable (`message-timeline`) は、
どれも「今のワークスペースの識別子から、画面の側のハンドルと型付きの公開面を得る」ことの上に乗る。
これが無いまま画面を作ると、その 3 か所が各自で端末の層の一覧を引き、後で作り直すことになる (backlog の [3] の 4 の前置き)。

architecture.md の「DI と Vue」で決めた形 (provide/inject では今のワークスペースの識別子だけを渡し、inject した先で識別子から画面の側のハンドルを引いて `select` する) を作る。
backlog の「次に作る順」の 4 (画面の change) の最初で、1〜3 は済んだ。

## What Changes

- client-web に、端末の層 (画面の側。つないだ後のもの) を Vue のアプリに渡す口と、今のワークスペースの識別子を部品の木に渡す口 (`provideWorkspaceId`。近い方が勝つ) を置く。
- composable `useWorkspace(defs)`: inject した識別子から端末の層の一覧を引き、定義の組で `select` した結果を、状態 (識別子が無い・一覧に無い・開けなかった (理由)・この定義の組を読み込んでいない・使える (ハンドル・公開面・`watch`)・端末の層が閉じた) として返す。
  一覧の変化・端末の層が閉じたこと・識別子の変化で状態を求め直し、部品が外れたらリスナを外す。
- 部品の端末の層そのもの (一覧・`open`・`remove`) を得る口 `useTerminal()` を置く (外枠と動作確認のページが使う)。
- 境の本体の側は、本体が同じ処理の中で続けて出した知らせを 1 つのメッセージにまとめて送り、画面の側はすべて写してから event を出す。本体の端末の層を閉じる途中の「一覧に無い」を、画面が描くときもリスナの中でも見ないため。
- 画面の部品のテストの仕組み: test のワークスペースで、Vue の部品を DOM を使わずに (DOM の代わりの最小の木に描いて) node の環境で mount し、client-web の composable を、
  通り道の向こうの端末の層 (`setupTerminal`) と組み合わせて試す (backlog では `ui-shell` に置いていたものの一部を前に出す。DOM のテストは `ui-shell` に残す)。
- client-web の動作確認のページ (`App.vue`) を、見本のワークスペースの識別子を provide して `useWorkspace` で使う形にする。

backlog の未決事項のうち、この change で決めたこと:

- 端末の層は、識別子とは別に、アプリに 1 回だけ渡す (inject する)。architecture.md の「識別子だけを渡す」は、ワークスペースごとに変わるもの (ハンドル・公開面) を provide しない、の意味とする
  (端末の層はアプリに 1 つで、横断検索の結果の 1 件ごとに上書きするものではない)。
- 端末の層は、つないだ後のものを渡す。つなぐ途中・つなぐ処理の失敗の扱いは、それを表示する外枠 (`ui-shell`) が持つ。この change では、つないでから Vue のアプリを作る。

## Capabilities

### New Capabilities

- `ui-workspace`: 画面の部品が、今のワークスペースの識別子から、画面の側のハンドルと型付きの公開面を得る口 (provide/inject と composable)

### Modified Capabilities

- `terminal`: 「通り道の向こうから使う」に、本体が同じ処理の中で続けて出した知らせを 1 つのメッセージで届け、画面の側が 1 回で写すことと、応答の前に溜めた知らせを送ることを加える

## Impact

- コード: `client-web/src/workspace/` (新規。provide/inject の鍵と composable)、`client-web/src/main.ts`・`App.vue` (動作確認のページ)、
  `client-core/src/terminal-channel/serve.ts`・`connect.ts`・`type.ts` (知らせをまとめる)
- 依存: test のワークスペースに `vue` と `@nomie/client-web` を足す
- テスト: `test/src/helper/vue.ts` (DOM を使わずに部品を mount する)、`test/src/client-web/`
- 型検査: `.vue` の型検査は今のまま `client-web` の `build` だけ (`ui-shell` で `check` に入れる)
- lint: test から client-web を import する規則 (下の design の Decision 4)
- 保存するデータ・operation・端末の間の通信の形式: 変わらない。画面と本体の境のメッセージの形は変わる (保存しない)
- 文書: `document/architecture.md` の「DI と Vue」、`document/backlog.md` の [3] の 4、`CLAUDE.md` の構成とテストの節
