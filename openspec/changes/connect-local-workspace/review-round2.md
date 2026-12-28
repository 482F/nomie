# Review

## 結論

直してから進める。前の回の指摘 (`updated` で `local` を運ぶ、`startConnection` を `TerminalHandle` から外す、workspace-handle の要件を MODIFIED にする、作る要求を列の外に出す) は design・spec・tasks に入っている。
残る重い点は 2 つある。workspace-handle の MODIFIED が change `os-secret-store` の `password` の段階の文とシナリオを落とすこと (archive で黙って消える)。
もう 1 つは、作る要求を `pending` の外に出したので、作る途中に端末の層が閉じる (web 版でほかのタブを開くなど) とその名前で行き止まりになるのに、判断する点の 1 に載っていないこと。後者はユーザーに見せる文を足す必要がある。

## 指摘

### workspace-handle の「接続の状態」の MODIFIED が、`os-secret-store` の `password` の段階を消す

- 根拠: `openspec/changes/os-secret-store/specs/workspace-handle/spec.md` の同じ要件は、「保存したパスワードの無い (読めない) 設定で開くと…失敗 (段階 `password`…)」(13 行目)、接続し直さない条件の「パスワードの無い設定のとき」、互換性の行、シナリオ「保存したパスワードを読めない」「読めないあとに設定を替える」(100 行目〜) を持つ (要件のシナリオは 18 個)。
  この change の `specs/workspace-handle/spec.md` の同じ要件は `user-plugins` の写し (main の spec が元) で、どれも持たない (シナリオは 17 個。`grep -n password` で 0 件)。
  MODIFIED は要件の全体を置き換えるので、os-secret-store → user-plugins → この change の順に archive すると、実装済みの `password` の段階 (`workspace.ts` の `passwordMissing`) が spec から消える。
  `openspec validate connect-local-workspace --strict` は valid と出て、この食い違いを見ない (実行して確かめた)。proposal の archive の順は `user-plugins` などを挙げるが `os-secret-store` を挙げない
- 確かさ: 確かめた。元は `user-plugins` の写しの時点の食い違いで、この change はそれを引き継いでいる
- 放置した場合: 「保存したパスワードを読めない」の振る舞いが spec に無くなり、次にこの要件を触る change が根拠を失う。直し方: 要件の本文を os-secret-store の版に、user-plugins とこの change の「つながない」の文を足した形にし、proposal の archive の順に os-secret-store を足す (`user-plugins` の delta も同じに直す)

### 作る途中で端末の層が閉じると、その名前でつなげなくなる。判断する点の 1 に載っていない

- 根拠: design.md:52 は作る要求を `changing` と `pending` の外に置き、端末の層の `close` はそれを待たない。53 行目は、作る間に閉じた・外された場合は「どれもサーバに作ったワークスペースは残る」と書く。
  web 版の本体は、引き継がれると `terminal.close()` の後に `self.close()` で Worker を終える (`client-web/src/host.ts:281-287`)。作る要求が届いた後なら、サーバにワークスペースが残り、登録はつながないままになる。
  やり直すと `WorkspaceExistsError` で、design.md:3 の判断する点の 1 がいう行き止まりに入る。
  ところが判断する点の 1 は、入り口に「サーバに同じ名前がある」と「作れたか分からない (30 秒)」しか挙げない。「作る途中にほかのタブを開いた・アプリを閉じた・項目を外した・落ちた (design.md:61)」は、Decision 1 の中にしか無い。
  また Decision 1 は、暗号文 (`passwordColumns`) を作る時点を書いていない。`changeConnection` は書く前に作るが (`terminal.ts` の `saveConnection`)、ここで作る後に回すと、作った後の失敗の道が 1 つ増える
- 確かさ: 閉じる順と待たないことはコードで確かめた。web 版で Worker が終わる時点に作る要求がどこまで進んでいるかは推測 (作る要求はサーバのログインの後に送るので、窓は 1 往復ほど)
- 放置した場合: ユーザーは、つなぐ途中にほかのタブを開くことでも、その名前とそのサーバの組を失いうることを知らずに承認する。直し方: 判断する点の 1 の入り口にこれらを足す (`pending` に入れて最大 30 秒待つ案との得失として)。暗号文は作る前に作る、と Decision 1 に書く

### 「つながない DB は識別子を持たない」を `connectLocal` が確かめない

- 根拠: Decision 1 の理由と design.md:24-25 は、つながない DB に識別子が無いことを前提にする。tasks 3.1 はこれを architecture.md に書くだけで、守る仕組みが無い。
  今は、識別子を書くのが接続の試行 (`workspace.ts` の `attempt` の `saveWorkspaceId`) だけで、つながないハンドルは試行しないので、作り方から成り立つ。
  一方で backlog は「今あるワークスペースを写して試す用を作る口」を残している (`document/backlog.md:613`)。写しで作ったつながない DB は、元の識別子を持つ
- 確かさ: 今は成り立つことは確かめた。将来に破れる道は backlog の記述から推した
- 放置した場合: その口を作った後に `connectLocal` を呼ぶと、サーバに作ってから最初のログインが `workspaceIdMismatch` になり、接続し直さない失敗のまま、その名前も使えなくなる。
  作る前に `readWorkspaceId` が null であることを確かめれば、作る前の失敗にできる (1 行の検査で、テストで破れを起こせる)

### ハンドルの「つながない」が `workspace.ts` の 3 か所にあり、つないだ後に `changeConnection` が使えることを確かめるシナリオが無い

- 根拠: `workspace.ts` は、つながないことを `const local` (467 行目。`reconnectWith` の断り (701 行目) と `runConnection` を始めるか (677 行目) が読む)、`settings === null` (479 行目)、`state.status === 'local'` の 3 つで持つ。
  Decision 2 の `startConnection` は、3 つをそろえて替えなければならない。`local` を `const` のまま残すと、つないだ後の `reconnectWith` が `LocalWorkspaceError` を投げ、`changeConnection` が失敗する。
  workspace-handle の ADDED の要件は「接続の設定を替える口を含む」と書くが、シナリオは「開いたまま接続を始める」「つながるハンドルには使えない」の 2 つだけで、つないだ後に設定を替えるものが無い。local-workspace のシナリオにも無い
- 確かさ: 3 か所はコードで確かめた。実装がそろえ損なうかは推測
- 放置した場合: 用意し直すまで、つないだ項目の接続の設定を変えられない。テストも気づかない。直し方: 1 つ (`settings === null`) から導くか、「つないだ後に `changeConnection` で設定を替えて接続し直す」シナリオを足す

## ユーザーが判断すべきなのに、design に載っていない点

- 作る途中に端末の層が閉じる・項目を外す・落ちると、その名前でそのサーバにつなげなくなること (上の 2 つ目の指摘)。`pending` に入れて引き継ぎを最大 30 秒待たせる案との得失として示す
- ユーザーのプラグインを試したつながないワークスペースをつなぐと、試した operation がほかの端末 (そのプラグインを入れた端末) に配られ、取り消せないこと。
  `user-plugins` は、つながないワークスペースを「本物のワークスペースを壊さずに試せる」場所として作った (`openspec/changes/user-plugins/design.md` の Goals)。この change で、その場所が後から本物になれる。
  判断する点の 3 は「長く使う場所にする」とだけ書き、つなぐフォームで、使っているユーザーのプラグインを出すかを決めていない

## 確かめられなかったこと

- 開いたまま接続を始めたハンドルが、最初から接続するハンドルと同じに振る舞うこと (design のいちばん自信の無い点)。c2c・operationSync・中身の同期を開くときに作ることはコードで確かめた (`workspace.ts` の DI の init、`createWorkspaceBlobs`)。動かしてはいない
- 作る要求を止めておいて項目を外すシナリオ (local-workspace の「作る間に外される」) を作れる test の道具。`startTcpRelay` の `stall` は止めるだけで、通し直す口が無い。`connectLocal` は作る要求の上限を受け取らないので、「作れたか分からない」のテストは 30 秒か、別の口が要る
- Android のバックグラウンドの同期の枝 (この作業ツリーに無い) が、`local://` の行と、つないだ後の行をどう扱うか
- Tauri の PC 版で、別の窓が `~<ID>` の画面を出したまま一覧でつないだときに、置き換え (`replace`) が画面の状態を保つか
