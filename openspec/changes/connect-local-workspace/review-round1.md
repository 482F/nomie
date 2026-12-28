# Review

## 結論

直してから進める。境の `updated` の知らせが `local` を運ばないため、画面の側の項目はつないだ後も「つながない」のままで、Decision 3 の URL の置き換えと ui-shell のシナリオが成り立たない (design の Impact にも tasks にも無い)。
また workspace-handle の spec の差分が、change `user-plugins` の「つながないハンドルは閉じるまで『つながない』」を MODIFIED にせず ADDED だけを足しているので、archive すると spec が食い違う。どちらもユーザーの判断は要らない。

## 指摘

### 画面の側の項目の `local` が、つないだ後も true のまま残る

- 根拠: `client-core/src/terminal-channel/type.ts:215` の知らせは `{ type: 'updated'; workspace: string; serverUrl: string | null }` で `local` を持たない。
  `connect.ts:622-631` は `updated` で `entry.serverUrl` だけを書き換え、`entry.local` は `addOpened` (`connect.ts:550-556`) で入れた値のまま。
  `serve.ts:223-230` も `serverUrl` だけを送る。画面は `useEntries` (`client-web/src/workspace/use-workspace.ts:71-87`) で `terminal.list()` を読み直すだけなので、`local: true` と `serverUrl: 'wss://…'` の項目になる。
  その項目は `url.ts` の `isAddressed`・`segmentOf` (`entry.local` を先に見る) で `~<ID>` の区間のまま扱われ、`EntryItem.vue:54` と `WorkspaceHeader.vue:28` は「サーバにつながない」を出し続け、`EntryItem.vue:72` の接続の設定のボタンも `serverUrl !== null` で出る (`local` と食い違う)。
  design の Impact は `terminal-channel/` について「要求を 1 つ足す」とだけ書く。
- 確かさ: 確かめた (コードを読んだ)
- 放置した場合: ui-shell の「つなぐ」(項目にサーバの URL が出る) と「つないだ後の古い URL」(`~` で当たった項目がつながる項目なら置き換える) が、画面の側では成り立たない。本体の側のテストだけでは気づかない。
  根は、`local` と `serverUrl === null` が同じ事実を 2 つの値で持っていて、この change で初めて開いた後に変わること。`updated` に `local` を載せるか、画面の側で一方から他方を導くかのどちらかで 1 か所に寄せる

### workspace-handle の spec が、`user-plugins` の「接続の状態」の要件と食い違う

- 根拠: `openspec/changes/user-plugins/specs/workspace-handle/spec.md:6` は「接続の設定が null のハンドル (つながないワークスペース) は、開いた直後から閉じるまで『つながない』で、接続を試さず、接続し直す口と接続の設定を替える口は失敗する」。
  この change の `specs/workspace-handle/spec.md` は ADDED の要件「つながないハンドルの接続を始める」だけで、上の要件を MODIFIED にしていない。proposal は workspace-handle を Modified Capabilities に挙げている。
- 確かさ: 確かめた
- 放置した場合: archive の後、同じ spec に「閉じるまでつながない」と「接続を始めると接続中になり、`reconnectWith` を受け付ける」が並ぶ。`openspec validate --strict` はこの食い違いを見ない (実行して valid と出た)

### `startConnection` を、端末の層のハンドルの型から外すことが書かれていない

- 根拠: `client-core/src/terminal.ts:93-95` の `TerminalHandle = Omit<OpenedWorkspace, 'close' | 'reconnectWith'>` は、設定を替える口を「登録も書き換える `changeConnection` だけ」にするために `reconnectWith` を外している。
  Decision 2 は `startConnection` を `openWorkspace` のハンドルに足すが、`TerminalHandle` から外すとは書いていない。外さなければ、`terminal.open`/`openLocal` の戻り値・`get`・`list` のハンドル (境の本体の側 `serve.ts` と test の helper が持つ) から、登録の行を書き換えずに、サーバに作ったか確かめずに接続を始められる
- 確かさ: 確かめた (型を読んだ。design に記述が無いこと)
- 放置した場合: Decision 1 の「つながない登録からつながる登録に変わる道は、ここだけ」と「書き換えは作れた後にしか届かない」の守りが、`connectLocal` の中の順だけになり、型が外の呼び出しを落とさない。用意し直すとつながないまま戻るハンドルが接続済みになる、という食い違いも作れる

### 「開いた画面を閉じずにつなぐ」は、web 版の今の画面では起きない

- 根拠: 一覧 (`#/`) とワークスペースの画面は同じ `RouterView` の別の route (`client-web/src/shell/router.ts`、`ConnectedShell.vue`)。この枝にタブの UI は無い (`git log --all` にも client-web にも無い)。
  web 版は本体のロックを後から開いたタブが引き継ぐので、2 つのタブで並べることもできない。並べられるのは Tauri の PC 版の 2 つ目の画面のウィンドウ (`data_folder.rs:183-198`) だけ。
  web 版で古い URL に戻る道は「一覧に移って (画面は外れる) → つなぐ → 戻る」で、そのときは `WorkspacePage` が mount し直して `findWorkspace` を通るので、置き換えの反応性は要らない
- 確かさ: 確かめた (画面の構成)。Tauri の 2 つのウィンドウで同じフォルダの一覧と画面を出せることは推測
- 放置した場合: Goals の「開いた画面を閉じずにつなげる」と ui-shell のシナリオ「画面は閉じずに、URL が…置き換わる」が、DOM のテスト (`mountShell` は 1 つの router) でも browser-check の 2.4 でも、そのままでは再現できない。
  シナリオを「戻る/保存したリンクで古い URL を開く」に書き直すか、2 つの画面を mount するテストにするかを決めておく

### つないだ後に、一覧のつながない項目向けの「外す」の確認と、web 版の保存場所の追い出しが変わらない

- 根拠: `EntryItem.vue:96-99` の確認は「ほかの端末が受け取っていない変更は失われます」で、つながない項目にも同じ文言 (つながない項目では、すべてが失われる)。
  web 版は `navigator.storage.persist()` の結果をコンソールに出すだけ (`client-web/src/terminal.ts:25-29`) で、許されなければ OPFS はブラウザに追い出されうる。
  この change は「試す用」を外し、「使い込んだあとでつなぐ」使い方 (proposal の Why) を勧める
- 確かさ: 文言とコードは確かめた。追い出しが実際に起きるかは推測
- 放置した場合: ほかに写しの無いデータを長く置く使い方を勧めながら、外す確認と保存の持続の扱いは「使い捨て」の前提のまま残る。下の「ユーザーが判断すべき点」にも挙げる

### `createWorkspaceOnServer` を端末全体の `changing` の列の中で待つ

- 根拠: Decision 1 は `connectLocal` を `changeConnection` と同じ列 (`terminal.ts` の `changing`) に載せ、その中で作る要求 (上限 `createWorkspaceTimeoutMs` = 30 秒、`workspace.ts`) を待つ。`trackPending` されるので、端末の層の `close` も決着を待つ (`terminal.ts` の `close` は `pending` をすべて待つ)。
  今のサーバに作る口 (端末の層の `createWorkspaceOnServer`) は `pending` に入らない
- 確かさ: 列と `close` の待ちは確かめた。web 版の引き継ぎ (新しいタブ) が実際に最大 30 秒待たされるかは推測 (`host.ts` が閉じ終わりを待ってから Worker を終える順は CLAUDE.md の記述どおりと見た)
- 放置した場合: 応答の遅いサーバにつなぐ間、ほかの項目の接続の設定の変更と、本体の引き継ぎが最大 30 秒止まる。列に載せるのは行の書き換え (4・5) だけで足りるかを、design に理由と一緒に書く

### 「つながない項目でなければ `LocalWorkspaceError`」は、エラーの意味が逆

- 根拠: `client-core/src/errors.ts:102-105` の `LocalWorkspaceError` は「つながないワークスペースに接続の設定を渡したか、`local://` の URL で登録しようとした」。Decision 1 の 1 は、つながる項目に `connectLocal` を呼んだときにも同じエラーを投げる。
  画面の `errorLabel` (`labels.ts:52-71`) は名前と message をそのまま出す
- 確かさ: 確かめた
- 放置した場合: 同じ項目で 2 回続けて送る (1 回目でつながった後に 2 回目が列で待っていた) と、「つながないワークスペース」についての文言の失敗が出る。小さい

## ユーザーが判断すべきなのに、design に載っていない点

- **「試す用」を外して、つながないワークスペースを長く使う場所にすること。** 今の「外す」の確認と web 版の保存の持続 (`persist()` が許されなければ追い出されうる) は、使い捨ての前提のまま。ほかに写しの無いデータを置くと分かったうえで外すか、外す確認の文言と保存の持続の扱いを一緒に変えるか
- **名前がぶつかったとき (と、作れたか分からないまま実は作れていたとき) の戻り道が、nomie の中に無いこと。** design は「サーバの側でワークスペースを消す」を挙げるが、nomie は pinipi の `deleteWorkspace` を使う口を持たない (`grep -rn deleteWorkspace client-core/src client-web/src` で 0 件)。
  戻り道はサーバの SQLite を手で触るか、名前を変える口 (backlog に置く) を待つかで、その間そのデータはそのサーバに載せられない。判断の 1 は「名前を変えられない」としているが、作れたか分からないとき (遅い回線の 30 秒の上限) にも同じ行き止まりになることを、要件の言葉で示したほうがよい
- **つないだら、つながない状態に戻せないこと** (Non-Goals にある)。つないだ後の名前はサーバのワークスペースの名前に固定され、作業ディレクトリの方針でいう戻せない判断 (ID と名前) に当たる

## 確かめられなかったこと

- 開いたまま接続を始めたハンドルが、最初から接続するハンドルと同じに振る舞うこと (design のいちばん自信の無い点)。c2c・operationSync・中身の同期が開くときに作られ、`allowSync()` まで何もしないことはコードで確かめた (`workspace.ts` の DI の init、`operation-sync.ts:103-106`、`blob/blob-sync.ts:759-763`)。実際に動かしてはいない
- Tauri の PC 版で、同じデータのフォルダの一覧と画面を 2 つのウィンドウに出して、上の「閉じずに」の形を再現できるか
- Android のバックグラウンドの同期の枝が `local://` の行をどう扱うか (design も未確認と書いている)
- ユーザーのプラグインを足したつながないワークスペースをつないだとき、そのプラグインを読まない端末 (今の Tauri 版はユーザーのプラグインを読まない) で何が見えるか。「導入していないプラグインの operation はやりとりしない」なので、そのデータが届かないだけと見ているが、確かめていない
