# Review

## 結論

このまま進めてよい。design が乗る前提は、作業ツリーの複製で走らせて確かめた。Decision 3 のテストは pinipi の reject が無いと落ち、Decision 1 の分岐を消しても 1.2 は通り、3.2 の形で全テストが通る。
指摘は 2 つで、どちらも記述の不足にとどまる。判断を変える必要は無い。

確かめたこと (作業ツリーの複製の上で走らせた。ポートは 489xx に移して、ほかのテストの実行と重ならないようにした):

- 3.2 の形 (打ち切りはタイムアウトだけ、外れたかの確かめは `request` の 1 か所) で、全 534 件が `test` と `test:yield` の両方で通る。`MaxListenersExceededWarning` は出ない
- 複製の pinipi で `end()` の reject を外すと、1.3・1.4・ally が離れるテストが 5 秒で落ち、1.2 は通る (指摘 2 も参照)
- pinipi の spec とコードは、design の Context のとおり。次の 3 つを確かめた:
  - `removed` は `disconnect` より前に同期的に届く (`pinipi/client/src/communicator/interface.ts:400-419`)
  - 応答待ちは、その後のマイクロタスクで `SessionEndedError` で reject される (`pinipi/server/src/communicator/session.ts:292-303,329-335`)
  - relay は、宛先のセッションが終わるとエラーで終わる (`pinipi/server/src/controller.ts:257-287`)
- 接続中だけのメンバを呼ぶ箇所は、Context に挙げた 4 か所だけ。`client-core/src`・`client-web/src`・`test/src` を grep した
- `openspec validate rely-on-session-end --strict` は通る

## 指摘

### ally が抜けたときの `syncFailed` は、中継サーバのスタックトレースの文字列になる。proposal は「pinipi のエラーの文字列に変わる」としか書いていない

- 根拠:
  - 複製で、「応答を待っている ally が離れたら」のテストに `failed` のリスナを足して走らせた。`detail.error` は Error ではなく文字列だった。中身は次のとおり:
    `"SessionEndedError: The session has ended. Whether the request reached the peer and was processed is unknown.\n    at end (.../pinipi/server/src/communicator/session.ts:301:18)\n    at processTicksAndRejections ..."`
  - この形になる経路:
    - `tsutil/src/rpc/index.ts:68-71`: サーバの受け手が `e.stack` を文字列にして返す
    - 同じファイルの 88-92: クライアントの `unwrap` が、その文字列をそのまま投げる
    - `client-core/src/workspace.ts:79-83` の `toErrorSummary`: 文字列を `{ name: 'Error', message: <スタックトレース> }` にする
  - 自身の接続が終わったときの `syncFailed` は `{ name: 'SessionEndedError', ... }` になる。ally が抜けたときは、`name` が `Error` で、message の先頭が `SessionEndedError:` になる
  - 中身は `document/backlog.md:39` と `pinipi/document/backlog.md:13,113` に書いてある。この change の proposal の Impact と design の Risks には無い
- 確かさ: 確かめた (走らせた)
- 放置した場合:
  - 画面 ([3] の 4) が `syncFailed` を使うときに、次の 3 つが起きる:
    - サーバのファイルパスがすべての端末の画面に届く
    - 自身の接続はまだ続いているのに、message は「セッションが終わった」と読める
    - ally が抜けた場合と自身が切断した場合は、`name` と message の文字列を比べないと見分けられない
  - 今は画面が無く、戻せる。ユーザーは「文言が変わる」程度の変化として承認することになる
  - 直し方: proposal の Impact と design の Risks に、中身 (サーバのスタックトレースの文字列で、先頭が `SessionEndedError:`) を書く

### tasks 3.3 の「落ちるテスト」の一覧に、落ちるテストが 1 つ足りない

- 根拠:
  - 複製の pinipi の `end()` で reject を外して、`workspace.spec.ts` と `operation-sync.spec.ts` を走らせた。落ちたのは 4 件で、tasks に挙がっていないのは次の 1 件:
    - `operation-sync.spec.ts` の「切断中に生成した operation を、再び接続したときに双方向に受け渡す」
    - このテストは `waitForAllies` の直後に `a.disconnect()` する。その時点で、取り寄せかプラグインの一覧の要求がまだ応答を待っていると、その要求は終わらず、取り寄せの列が止まる
  - 残りの 3 件は、tasks が挙げている 1.3・1.4・ally が離れるテスト。1.2 は通った
- 確かさ: 確かめた (走らせた)。落ちるかどうかは、切断した時点で要求が応答を待っているかで決まる (推測)
- 放置した場合:
  - tasks の一覧を「これだけが落ちる」と読むと、design と違う結果に見えて、実装の手が止まる
  - architecture.md の「守る仕組み」の一覧 (作業ツリーで書き足された箇所) には、このテストも pinipi の reject に乗っていることが載らない
  - 直し方: 3.3 の確認を「少なくとも 1.3・1.4・ally が離れるテストが落ちる」にし、落ちた一覧は報告に書く

## ユーザーが判断すべきなのに、design に載っていない点

無い。

## 確かめられなかったこと

- Decision 1 の「応答の後、続きの前」の隙間。Node では試したが、ブラウザでは試していない
  - 試し方: 複製に偽のサーバを書いた。偽のサーバは、ログインの応答と、続けて送るメッセージを、1 回の `socket.write` で送る。続けて送るメッセージは、サーバからの `disconnect` と形の不正なメッセージの 2 通り。応答の直後に送る段階は、サーバのログインとワークスペースのログインの 2 通り。計 4 通りで開いた
  - 結果: 4 通りとも、続きが先に進んだ。隙間には入らなかった
    - ワークスペースのログインの後に送った場合: 接続済み → 切断
    - サーバのログインの後に送った場合: 失敗 (ワークスペースのログイン)。続きがワークスペースのログインを送った後に切断が届いた
  - 解釈: ネットワークから起こせる中ではいちばん詰めた順なので、今のコードでは、Node でもこの隙間は起きない見込み。ただし、復号は `TransformStream` を通るので、決着までに多くのマイクロタスクを挟む。続きが先に進むのは、その差による。pinipi・tsutil の復号か nomie の続きの段数が変われば、結果も変わりうる
  - design への影響: 分岐を残す判断 (Decision 1) と、案 Y の「今の実害はほぼ無い」(Decision 2) は変わらない。design の前提の記述にこの結果を足せる
- ブラウザで、サーバが socket を壊したときに `close` が届くか。ブラウザで、WebSocket の message の event が 1 つずつ別のタスクで出るか。どちらも走らせていない
- review の時点で、作業ツリーにはすでに実装があった (tasks の 1〜4 に印が付いていた)。この review は HEAD (`cb78564`) の proposal・design・specs・tasks を点検の対象にした。走らせたのは作業ツリーの複製の上で、その時点の実装に対して確かめた
