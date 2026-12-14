# Tasks

着手するときのコミットを控えておく (6.3 の変異テストの `--since` に使う)。
Chromium を起動する確認 (1.x、4.6、4.7、6.2) と tsutil の `check:all` は、Claude Code のサンドボックスの中では走らないので、サンドボックスの外で走らせる。
design の「ユーザーが判断する点」の 1〜5 で勧める案と違う案が選ばれたら、着手の前に、design の各項の「変わるところ」と、ここの該当する項を直す。

## 1. 確かめていない前提の確認 (実装の前)

試作 (`/home/user/scratch` の `host.worker.ts`・`terminal.ts`・`App.vue`・`proto.ts`。コミットしない) を、作業ツリーの外に複製した client-web に置いて確かめる。
どれかが崩れたら、design の前提が崩れているので、回避せずに止めて報告する (`../CLAUDE.md` の「実装の途中で止める」)。

- [x] 1.1 開く経路の形式の照合を、OPFS の上の sqlite-wasm で確かめる: ワークスペースを開いて operator を呼び、再読み込みして同じ識別子の開いた項目になり core で読めること、
      タブを閉じてから、確認用のページ (Decision 10 の形) で、そのワークスペース DB の `table_formats` のプラグインの記録を書き換え、開き直すと「形式の変化」(そのプラグイン) の項目になること、
      端末 DB の登録の表の記録を書き換えて開き直すと、本体の用意が `FormatChangedError` (端末 DB の登録の表) で reject することを確かめる。
      確認: 3 つの結果を完了の報告に書く (かかった時間も)
      結果 (2026-12-14、Chromium headless shell 141): 初回は約 1.2 秒で開いて core で読めた。再読み込みで同じ識別子の開いた項目 (約 0.5 秒)。plugin 'tag' の記録の書き換えで formatChanged (plugin tag) の項目 (約 0.5 秒)。端末 DB の登録の表の記録の書き換えで用意が FormatChangedError (terminal registrations) (約 0.3 秒)
- [x] 1.2 ビルドした画面が動くことを確かめる: `pnpm --filter @nomie/client-web run build` の後に `vite preview` で開き、ワークスペースを開いて operator を呼べること (入れ子の Worker が動くこと)、
      vite の `worker.format` などの設定が要るかを確かめる。あわせて、ページで `navigator.storage.persist()` が呼べ、本体の Worker では呼べない (`persist` が無い) ことを確かめる。
      確認: 要った設定と、`persist()` の結果を完了の報告に書く
      結果: 設定の追加は要らなかった (`worker.format` も)。入れ子の Worker も動いた。`persist()` はページで false (headless)、本体の Worker では `persist` が無い
- [x] 1.3 引き継ぎと Worker の前提を確かめる (試作の `proto.ts` を広げる):
      (a) タブ B と C を待たずに続けて開くと、本体のロックを持つ本体が 1 つだけ残り、どちらの画面も止まらないこと (10 回)、
      (b) 試作の本体が、引き継がれた後に端末の層の `close` の結果を待ってから知らせを送り、すぐに `self.close()` すると、ページにその知らせが届き、B が開けること。
      `close` の中でワークスペース DB を閉じずに reject するように一時的に変えても、`self.close()` の後に B が開けること、
      (c) 本体の Worker の入口が読み込めない (存在しない module を import する) ときと、入口の一番外のコードが「起動した」の直前で投げるときに、どちらも「起動した」の前にページの Worker に `error` が届くこと (種類も記録する)、
      (d) CDP の `Page.crash` でタブ A のレンダラを落とした後に B を開くと、ふつうに開くこと、
      (e) OPFS の空の origin で、タブ B と C を待たずに続けて開くことを 10 回繰り返し、試作の「開いて、無ければ作る」で `SqliteWasmAlreadyExistsError` による用意の失敗が起きるかを記録する (design の「破れる不変条件」の 2 つ目)。
      確認: (a)〜(d) が崩れたら止めて報告する。(e) は起きた回数を完了の報告に書く (起きなくても、Decision 1 の開き方は変えない。直した後は 4.7 の「空の origin で 2 つのタブをほぼ同時に開く」で確かめる)
      結果: (a) 10 回とも持ち主は 1 つで、止まった画面 0。(b) 届き、B が開けた (close を失敗させても開けた)。(c) 読み込めない入口は message の無い `Event`、一番外のコードが投げると `ErrorEvent`。どちらも「起動した」の前に届いた。(d) ふつうに開いた。(e) 0 回

## 2. tsutil の消す API (tsutil の別の change)

- [x] 2.1 `../tsutil` で、Decision 2 の振る舞いの change を起票する (tsutil の CLAUDE.md の作業の流れ: `openspec-propose`、`design-critic`、ユーザーの確認)。
      nomie の名前や置き場所を持ち込まない (汎用の「開いていない OPFS の DB を消す」として書く)。
      確認: tsutil の change のファイルを grep して `nomie` が無いこと
      結果: proposal・design・spec と実装には無い。tasks の 3.1 (兄弟ディレクトリの利用側の名前) と review (design-critic の指摘) には `nomie` がある
- [x] 2.2 承認の後に実装し、tsutil のブラウザの検査 (消した後の `mode: 'open'` が `SqliteWasmNotFoundError`、開いている DB を既定の扱いで消すと `SqliteWasmAlreadyOpenError` で中身が残る、待つ扱いでは閉じられた後に消える、待ちを中止すると何も消えない、入れ子の DB が残る、閉じた直後に消せる、無いディレクトリは何もしない) を足す。
      確認: tsutil の `pnpm run check:all` が通り、nomie の `pnpm run check` が通る。消す処理のロックの取得を一時的に外すと、「開いている DB を消すと失敗する」の検査が落ちることを確かめてから戻す
- [x] 2.3 tsutil の change を archive し、tsutil の backlog の「DB の削除を足すときは」の項を消す (`navigator.storage.persist` の項は利用側が決めることなので、そのまま残す)。
      確認: tsutil の `document/backlog.md` に利用側の名前が入っていないことを grep で確かめる
      結果: 足した項には無い。前からある「利用側 (pinipi, nomie) は…`link:` で参照している」の 1 行だけがある (tsutil 88bf137)

## 3. client-core: 失敗の種類、閉じたことの知らせ、用意の失敗

- [x] 3.1 `client-core/src/errors.ts` に `ResultUnknownError` と `TerminalClosedError` を足して種類の表 (`resultUnknown`・`terminalClosed`。項目なし) に載せ、`TerminalSetupFailedError` (原因を持つ。表に載せない) を足す (Decision 5・7・8)。
      `terminal.ts` の閉じた後の `open`・`remove` が `TerminalClosedError` を投げるようにする。
      確認: `pnpm run type-check` が通る。境を通したテストで、`ResultUnknownError` と `TerminalClosedError` が `instanceof` で作り直されることを確かめる (表から一時的に外すと落ちることを確かめてから戻す)
- [x] 3.2 本体の端末の層の閉じたの event、境の本体の側の知らせ `terminalClosed` (閉じた後につないだ通り道にも)、画面の側の閉じた状態と閉じたの event と、閉じた後の要求を送らずに失敗させることを作る (Decision 7)。
      specs/terminal の「閉じると通り道の向こうの端末の層も閉じる」「閉じた後につないだ通り道」「閉じた後に開く」「閉じた後に本体の側で開く」のテストを `test/src/client-core/terminal.spec.ts` に置く。
      確認: `pnpm run test` と `pnpm run test:yield` が通る。画面の側が閉じた後の要求を本体に送るように一時的に変えると「閉じた後に開く」が、
      閉じたの event を項目を除く前に出すように一時的に変えると「閉じると通り道の向こうの端末の層も閉じる」が落ちることを確かめてから戻す
- [x] 3.3 `serveTerminal` が用意の promise を受け取り、用意の前から通り道をつなぎ、reject の理由に応じて閉じたか用意の失敗 (原因は開けなかった項目の理由と同じ関数で分ける) を送るようにする。
      `connectTerminal` が、状態の前の用意の失敗で `TerminalSetupFailedError`、閉じたで `TerminalClosedError` で reject し、その後の知らせを捨てるようにする (Decision 5)。
      `test/src/helper/terminal.ts` の `setupTerminal`・`setupFileTerminal` に、用意が reject した本体に通り道の向こうからつなぐ口を足す (端末 DB の記録の書き換えは `test/src/helper/db-format.ts` を使う)。
      specs/terminal の「用意の結果を通り道の向こうに知らせる」のシナリオのテストを置く。
      確認: `pnpm run test` と `pnpm run test:yield` が通る。用意の失敗を送らないように一時的に変えると「端末 DB の形式の変化」が (vitest の上限で) 落ち、
      理由で分けずに用意の失敗を送るように一時的に変えると「用意が閉じたことで終わる」が落ちることを確かめてから戻す
- [x] 3.4 境の本体の側に `end` と最後の知らせ `terminalEnded` を足し、画面の側が最後の知らせで、待っているすべての要求 (ハンドルの要求も) を `TerminalClosedError` で reject するようにする (Decision 7)。
      `test/src/helper/terminal.ts` に、境の本体の側の `end` を呼ぶ口を足す。specs/terminal の「境の本体の側を終える」のシナリオのテストを `test/src/client-core/terminal.spec.ts` に置く。
      確認: `pnpm run test` と `pnpm run test:yield` が通る。画面の側が最後の知らせで reject しないように一時的に変えると「終えた後に着いた要求」が (vitest の上限で) 落ち、
      `end` が受けた要求の応答を待たずに resolve するように一時的に変えると「終える途中の要求」が落ちることを確かめてから戻す
- [x] 3.5 境の本体の側 (`serve.ts`) で、要求の失敗が pinipi の `SessionEndedError` なら `ResultUnknownError` (cause に元の失敗) にしてから失敗の種類にする (Decision 8)。
      `test/src/client-core/workspace.spec.ts` の「サーバのログインに応答する前にサーバが接続を切る」の作る関数のテストを、失敗が `ResultUnknownError` であることを確かめるように直す (期待値を spec の変更に合わせる)。
      確認: `pnpm run test` が通る。写しを一時的に外すと、そのテストが落ちることを確かめてから戻す。「サーバのパスワードが違う」のテストの失敗が `ResultUnknownError` でないことを読んで確かめる
      (`ResultUnknownError` なら、サーバが応答の前に接続を切っているので、止めて報告する)
- [x] 3.6 client-core の `tsconfig.json` の `lib` を `ESNext` と `WebWorker` (DOM なし) にする (Decision 3)。
      確認: `pnpm run type-check` が通る。通らず、直すのに DOM だけの型が要るなら、design の前提が崩れているので止めて報告する

## 4. client-web: 本体の Worker、OPFS の保存先、引き継ぎ

- [x] 4.1 `client-web/src/host.ts` を本体の Worker の入口にする: OPFS の保存先の口 (Decision 1。置き場所の名前はこのファイルの 1 か所。端末 DB は「開く → 無ければ作る → 既にあれば開く」、ワークスペース DB の作るを除いて中止の signal を渡す。消すは 2 の tsutil の API を `ifOpen: 'wait'` と中止の signal で呼ぶ)、
      本体のロックを `steal` で取ってから端末の層を用意し、用意の promise を `serveTerminal` に渡す、引き継がれたら signal を `TerminalClosedError` で中止し、用意が resolve していれば端末の層を閉じ、
      閉じる処理が決着したら境の本体の側の `end` が決着するのを待ってから `self.close()` する (Decision 4)、ページから受け取った通り道をつなぐ。失敗の知らせをコンソールに出すリスナは今のまま。
      確認: `pnpm run type-check` が通る
- [x] 4.2 `client-web/tsconfig.host.json` (`lib` は `ESNext` と `WebWorker`、`include` は `host.ts`) を足して `tsconfig.json` の references に入れ、`tsconfig.app.json` から `host.ts` を外す (Decision 3)。
      `eslint.config.ts` の client-web の規則を Decision 3 のとおりにする (`host.ts` は相対の import をせず、どこからも import されない、本体の側を import できるのは `host.ts` だけ)。
      確認: `pnpm run type-check` と `pnpm run lint` が通る。`host.ts` で `navigator.storage.persist()` を一時的に呼ぶと型エラーに、`host.ts` から `./terminal.ts` を、`terminal.ts` から `./host.ts` を一時的に import すると lint が落ちることを確かめてから戻す。
      DOM だけの型に当たって通らなければ止めて報告する
      結果 (2026-12-14): type-check と lint が通った。`host.ts` で `navigator.storage.persist()` を呼ぶと TS2551 (`persist` が `StorageManager` に無い)、`host.ts` から `./terminal.ts` を、`terminal.ts` から `./host.ts` を import すると lint が落ちた。
      `terminal.ts` から `terminal-channel/serve.ts` を import しても落ちた。どれも戻した。DOM だけの型には当たらなかった
- [x] 4.3 `client-web/src/terminal.ts` (ページ) が Worker を作り、`navigator.storage.persist()` を呼んで結果をコンソールに出し (Decision 9)、通り道を Worker に渡して `connectTerminal` する。
      `host.ts` が一番外のコードの最後の文 (境の本体の側と listener の後) で「起動した」を知らせ、ページは「起動した」の前かつつなぐ処理の決着の前の Worker の `error` (種類によらず) で `TerminalSetupFailedError` (`WorkerLoadError`) で reject して Worker を `terminate()` し、その後の `error` はコンソールに出すだけにする (Decision 5)。
      確認: `pnpm run type-check` と `pnpm run lint` が通る
      結果: ページと本体の Worker の約束 (ページは MessagePort をそのまま渡し、本体は `'started'` を送る) は、`host.ts` と `terminal.ts` の両方の冒頭に書いた (型で共有しない。`host.ts` は相対の import をしないため)
- [x] 4.4 `App.vue` を Decision 11 のとおりにする (同じワークスペースの開いた項目があれば使い、開けなかった項目なら理由を `console.warn` に、つなぐ処理の失敗をコンソールに出す)。
      確認: `pnpm run lint` が通る
- [x] 4.5 `client-web/vite.config.ts` に `server.port: 35942` と `strictPort: true` を足し (Decision 12)、1.2 で設定が要ると分かったらそれも足す。
      確認: `pnpm --filter @nomie/client-web run build` が通る。35942 を別のプロセスで使った状態で `pnpm --filter @nomie/client-web run dev` が起動しないことを確かめる
      結果: build は通った (`worker.format` の設定は要らなかった)。35942 を別のプロセスで listen した状態で dev を起動すると、`Port 35942 is already in use` で終了コード 1 になった
- [x] 4.6 `node client-web/scripts/browser-console.ts --wait-for tagSample` を走らせる (サンドボックスの外)。
      確認: ページのエラーと `console.error` が出ず、持続化の要求の結果がコンソールに出る
      結果: 通った (`persistent storage requested: false`、`tagSample` が出た。エラー無し)。
      食い違い: スクリプトの dev サーバは `port: 0` を渡しているが、vite は 0 を指定なしとして扱い、5173 (使われていれば次の空き番号) で立った。design の Decision 10 の「毎回別の origin になる」は成り立たない。
      ただし、スクリプトは毎回新しいプロファイルのブラウザを起動するので、保存場所は毎回空で、35942 にも触れない
- [x] 4.7 ブラウザでの確認のスクリプトを `client-web/scripts/` に置き (Decision 10。`browser-console.ts` と共通の部分 (dev サーバ、ブラウザの起動、コンソールの書き出し) は 1 か所にまとめる)、
      specs/web-host のシナリオをすべて確かめる。2 つのタブの競合は、空の origin とそうでない origin でそれぞれ 10 回繰り返す。
      形式の記録の書き換えは確認用のページ (`client-web/scripts/` の下の HTML) で行い、その module に sql-store を import してよい eslint の例外を置く。
      ビルドした画面のシナリオは `vite preview` で開く。
      確認: サンドボックスの外で全シナリオが通る。`host.ts` の引き継がれたときの `close` を一時的に外すと「後から開いたタブが引き継ぐ」が、
      端末 DB の「既にあれば開く」を一時的に外すと「空の origin で 2 つのタブをほぼ同時に開く」が (10 回のうちどれかで) 落ちることを確かめてから戻す
      (落ちなければ、競合を起こせていないので、その旨と回数を完了の報告に書く)。`pnpm run lint` が通る
      結果 (2026-12-14): `client-web/scripts/browser-check.ts` (共通の部分は `browser.ts`、確認用のページは `scripts/check-page/`) で、web-host の全シナリオが通った (競合は空の origin とそうでない origin で各 10 回。全体で約 35 秒)。
      引き継がれたときの `close` を外すと「後から開いたタブが引き継ぐ」が落ちた (A のハンドルが閉じたにならない)。
      端末 DB の「既にあれば開く」を外しても、「空の origin で 2 つのタブをほぼ同時に開く」は 30 回とも通った (競合を起こせていない。試作の 10 回と同じ)。どちらも戻した。
      確認用のページの eslint の例外は、sql-store に加えて、DB を store にする `workspace.ts` と形式の記録の表の `internal-tables.ts` も許した (形式の記録の表の名前と型を、確認用のページに 2 か所目として書かないため)。
      確認用のページは、本体を通さずに DB を書き換えるので、`connect` を呼ぶまで本体の Worker を作らない

## 5. ドキュメント

- [x] 5.1 `document/architecture.md` を更新する: 「画面と本体を分ける」(web 版の本体は専用の Worker、1 つのタブだけが使い後から開いたタブが引き継ぐ、引き継がれた本体は閉じてから Worker を終える、
      用意の失敗をつなぐ処理の失敗にする、閉じたことの知らせ、状態の後の本体の喪失は扱わないこと、状態)、
      「端末固有の情報をワークスペース DB に持たない」と「ワークスペースを開く関数とハンドル」の状態 (client-web は OPFS。置き場所の名前と origin、口の形が OPFS に合うことを確かめたこと)、
      「サーバは中継のみ」か `createWorkspaceOnServer` の記述に `SessionEndedError` の写し。足す判断には、前提・考え直す条件・守る仕組み (無ければ無いと) を書く。
      確認: 書いた内容が design の Decision 1・3〜9・12 と食い違わないことを読み比べる
      結果: Decision 1・3〜9・12 と読み比べ、食い違いは無い。`SessionEndedError` の写しは「画面と本体を分ける」の失敗の項に書いた。
      ついでに、「端末固有の情報…」の状態のパスワードの記述 (「ブラウザの永続化の change で決める」) と、「テーブルの作り直し」の状態の client-web はメモリの記述を直した。
      直していない古い記述: 51 行目付近の「ログイン中のユーザの永続化は未実装 ([4])」(`persist-terminal` で済んでいる。この change の範囲の外なので報告に書く)
- [x] 5.2 `CLAUDE.md` の構成 (client-web の `host.ts` が本体の Worker の入口であること、`terminal.ts`、`tsconfig.host.json`、ブラウザでの確認のスクリプトと確認用のページ、`errors.ts` の種類、test の helper の用意の失敗の口) と
      規約 (client-web の import の境界、本体の Worker の型の境界、client-core の `lib`) と、開発環境と検証 (ブラウザでの確認のスクリプトの走らせ方。サンドボックスの外。web 版の登録は dev サーバの `localhost:35942` に置くこと) を直す。
      確認: eslint の規則と tsconfig と CLAUDE.md の記述を読み比べる
      結果: eslint の規則 (`host.ts` の相対 import の禁止、どこからも import しないこと、確認用のページの例外) と、tsconfig の `lib` (client-core と `tsconfig.host.json` は `ESNext`・`WebWorker`) と読み比べ、食い違いは無い
- [x] 5.3 `document/backlog.md` を更新する: 「次に作る順」の 1 の B の済んだ項目を消し、画面と一緒に作る change に送った項目 (入れ直す口とプラグインを足す口、端末 DB を失ったことの検出、起動時の broken の知らせ、保存の失敗の知らせ、
      端末 DB の形式が変わったときにやり直す口) と、パスワードの暗号化は別の PoC であることを残す。[4] の永続化と常駐の端末の項 (`navigator.storage.persist()` は起動時に求めると決めた) を直す。
      状態の後の本体の喪失の検出 (考え直す条件: 画面が生きていて本体の Worker だけが失われる場面が実際に見つかったとき)、前のタブを待つことの扱い、
      DB の Worker だけが失われたときの検出 (Non-Goals)、テストの実行環境と本番の SQLite の差 (今の項を残し、operationLog の直列化はブラウザでの確認で並べた operator を通したことを足す) を書く。
      確認: 書いた内容を design の「ユーザーが判断する点」と Non-Goals と Risks と読み比べる
      結果: 「ユーザーが判断する点」(置き場所・平文・判断 1〜5) と Non-Goals と Risks と読み比べた。Risks の「引き継がれた本体の `end` が `createWorkspaceOnServer` の応答を待つ」と
      「本体のロックの名前を変えるとき」も、[4] の該当する項に足した。client-web の節に、用意の失敗と引き継がれたことの画面での扱いを足した

## 6. 仕上げ

- [x] 6.1 `pnpm run check` と `pnpm run test:yield` を走らせる。変更したファイルに `pnpm exec prettier --check` を走らせる。
      確認: すべて通る
      結果: check (test 607) と test:yield (607) が通る。この change で変えたファイル (4af3dd2 からの差分) に prettier の検査が通る
- [x] 6.2 サンドボックスの外で、`node client-web/scripts/browser-console.ts --wait-for tagSample` と 4.7 のブラウザでの確認のスクリプト (dev サーバとビルドしたもの) を走らせる。
      確認: すべて通り、結果を完了の報告に書く
      結果: `browser-console.ts --wait-for tagSample` は通り、`persistent storage requested: false` と tagSample を出した (port 0 のため 5173 で配った。4.6)。
      `browser-check.ts` は全 29 件が通った (dev サーバの 9 シナリオ、2 つの競合は各 10 回、ビルドしたもの 1 件)
- [x] 6.3 `node test/src/script/mutate.ts --since <着手したときのコミット>` を走らせる。
      確認: 生き残った変異ごとに、spec のシナリオか architecture.md の判断に当たる振る舞いならテストを足し、そうでなければ理由 (届かない防御、結果の変わらない変異) を完了の報告に書く
      結果: 66 件の変異のうち生き残りは 5 件。
      (1)(2) connect.ts の閉じた状態の再入の防止 (`if (closed)`) と serve.ts の終えた後の要求を受けない (`if (ending)`): 引き継がれた本体の順 (閉じてから終える) で、
      閉じたの event が 1 回だけ出ることと、終え始めた後に本体が受けた要求が最後の知らせで決着することを確かめるテストを足し、両方の変異で落ちることを確かめた
      (既存の「終えた後に…operator」のテストは、本体が要求を受ける前に `operate` の呼び出しを見るので、変異を見逃していた)
      (3) connect.ts の最後の知らせでの `pending.clear()`: 結果の変わらない変異。閉じた後は要求を送らず、最後の知らせの後に本体は応答しないので、残った項目は使われない
      (4) connect.ts の失敗の後のメッセージを読まない (`if (failed)`): 結果の変わらない変異。失敗の後に届きうるのは最後の知らせだけで、つなぐ処理をもう一度 reject するだけ (状態の前は要求を送れない)
      (5) serve.ts の加えたの知らせのハンドルの有無 (`if (!handle)`): 届かない防御。加えたの event は一覧に開いた項目を入れた直後に同期的に出る (この change の前からある行で、関数の移動で差分に入った)。
      変異テストは client-core だけを見る。`client-web/src/host.ts` と `terminal.ts` は 4.7 のブラウザでの確認と、そこで入れた変異 (引き継ぎの閉じる処理) で確かめた

## Workflow follow-up

- ユーザーに見せる前に `design-critic` に読ませる (`../CLAUDE.md` の「設計の点検」)
- 承認の後、`openspec-archive-change` で specs に反映してコミットする
