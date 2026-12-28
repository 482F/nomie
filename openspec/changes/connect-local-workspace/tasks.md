## 1. 本体 (client-core)

- [x] 1.1 ハンドルの `startConnection` (つながないハンドルだけ。接続のループを始める。つながないかを `settings === null` から導く。`hasWorkspaceId`。どちらも `TerminalHandle` から外す) (確かめ: workspace-handle のシナリオのテスト。接続後に別の端末が operation と中身を受け取る)
- [x] 1.0 作る要求を止めてから通せるテストの道具 (`startTcpRelay` の `stall` に放す口を足すか、作る要求の口を差し替えられるようにする) (確かめ: 道具のテスト)
- [x] 1.2 端末の層の `connectLocal` (検査と暗号文 → 列の外・`pending` の中でサーバに作る → 列の中で検査し直して行を書き換える → 項目とハンドル。上限の引数) (確かめ: local-workspace のシナリオのテスト。同じ名前・作れたか分からない・外された・用意し直し)
- [x] 1.3 境 (`terminal-channel/`) に要求を足し、`AlreadyConnectedError` を失敗の表に載せ、`updated` にサーバの URL とつながないかを組で載せる (確かめ: 画面の側の端末の層を通すテスト。つないだ後の `list()` の項目)
- [ ] 1.4 `pnpm run mutate --since <着手したコミット>` を走らせ、生き残りごとにテストを足すか理由を書く (この枝には変異テストの仕組みが無い (main にある)。main に合わせるときに走らせる)

## 2. 画面 (client-web)

- [x] 2.1 `ConnectLocalForm.vue` と一覧の項目のボタン、ユーザーのプラグインの名前、作る間に外すを押せなくすること、失敗の文言 (確かめ: DOM のテスト)
- [x] 2.2 `findWorkspace` の `~` の当て方と、`WorkspacePage` の置き換え (確かめ: url のテストと DOM のテスト)
- [x] 2.3 「試す用」の表示を外し、つながない項目の外す確認の文言を変える (一覧・外枠・作るフォーム) (確かめ: DOM のテストの文言)
- [x] 2.4 browser-check のシナリオ: つながないワークスペースを作って書き、画面の URL を控え、一覧からつなぎ、控えた URL が今の URL に置き換わり、別の端末 (別のプロファイル) で同じワークスペースを開いて読める (確かめ: `browser-check.ts --only`)

## 3. 文書

- [x] 3.0 terminal の spec の「閉じる」「一覧の変化の event」の要件に `connectLocal` を加える (MODIFIED)
- [x] 3.1 backlog に「つなぐときに名前を変える」(名前がぶつかったときと、作れたか分からないまま作れていたときの行き止まり) を足す。architecture.md の「試す用のワークスペース」の行を直し、「ワークスペースの識別子」に、つながない DB が識別子を得る道はサーバに作った直後だけであることを足す
- [x] 3.2 `pnpm run check`
