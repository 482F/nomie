## Why

サーバ (pinipi の中継) の接続先を持たずに nomie を使い始め、使い込んだあとでサーバにつなぎたい
(2026-12-28 にユーザーが依頼。後からつなぐ形は「サーバに新しく作ってつなぐだけ」を選んだ)。
change `user-plugins` のつながないワークスペース (Decision 6) は名前だけで作れるが、接続の設定を変える口が断るので、後からつなげない。
そのため今は「試す用」と表示している。

## What Changes

- つながないワークスペースに、サーバにワークスペースを新しく作ってからつなぐ口 (`connectLocal`) を足す。
  サーバに作れたときだけ登録をつながる登録に書き換え、ハンドルは開いたまま接続を始める。サーバに同じ名前のワークスペースがあれば、つながずに失敗する (既存のワークスペースには合流しない)
- ハンドルの「つながない」は、つなぐ口を呼ぶまでの状態にする
- 一覧のつながない項目に「サーバに作ってつなぐ」フォームを置く。「試す用」の表示を外す
- つながない項目の URL (`~<フォルダの ID>`) は、つないだあとも同じ項目に当て、今の URL に置き換える

## Capabilities

### New Capabilities

なし

### Modified Capabilities

- `local-workspace` (change `user-plugins` で作る): 後からサーバに作ってつなぐ
- `workspace-handle`: 「つながない」から接続を始める口
- `ui-shell`: つなぐフォーム、「試す用」の表示、つないだ項目の古い URL
- `terminal`: 一覧の変化の event と、閉じるときに待つものに `connectLocal` を加える

## Impact

- client-core: `terminal.ts` (`connectLocal`、`TerminalHandle` から接続を始める口を外す)、`workspace.ts` (接続を始める口)、`errors.ts` (`AlreadyConnectedError` と失敗の表)、`terminal-channel/` (要求を 1 つ足す。`updated` の知らせにつながないかを載せる)
- client-web: `shell/EntryItem.vue`・新しい `shell/ConnectLocalForm.vue`・`HomePage.vue`・`WorkspaceHeader.vue`・`LocalWorkspaceForm.vue` (表示の文言)・`url.ts`・`WorkspacePage.vue`
- 端末固有の DB とワークスペース DB の形式は変えない。pinipi は変えない
- archive の順: change `os-secret-store` と `user-plugins` (と、その上の `user-plugin-build`・`plugin-shared-libs`) の後 (この change の spec の差分は、それらが作る要件を変える)。
  `user-plugins` の workspace-handle の差分が `os-secret-store` の段階 `password` を落としていたので、同じ枝で直した
