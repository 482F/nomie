# Review

## 結論

直してから進める。design は「確かめていない前提に乗る判断は無い」と書いているが、happy-dom の環境ではテストの中の本体の側 (pinipi の WebSocket・EventTarget・AbortController) まで大域が差し替わり、既存のテストが実際に振る舞いを変える (確かめた)。
また、`provideWorkspaceId` と `useWorkspace` を同じ部品で呼ぶと、外側の識別子を黙って使う穴があり、守る仕組みが無い (Vue の実装で確かめた)。どちらも tasks の先頭で確かめるか、仕組みを置いてから進めるべき。

## 指摘

### 同じ部品で `provideWorkspaceId` と `useWorkspace` を呼ぶと、外側のワークスペースを黙って使う

- 根拠: Vue 3.5.28 の `inject` は、部品自身の provide でなく親の provides を読む (`node_modules/.pnpm/@vue+runtime-core@3.5.28/.../runtime-core.cjs.js:786` の `instance.parent.provides`)。
  design の Decision 2 の守りは「provide が 1 つも無いときの例外」だけで、外側に provide がある (root が route の識別子を provide する) と例外にならない。
  architecture.md の「横断検索の結果は 1 件ごとに上書き」は、1 件の部品が自分の識別子を provide する形で、その部品が自分でも `useWorkspace` を呼ぶと、この穴にそのまま当たる。spec のシナリオ「入れ子の上書き」は「b を provide した部品の子」しか試さない
- 確かさ: 確かめた (Vue のコード)。横断検索の部品がその書き方をするかは推測
- 放置した場合: 別のワークスペースの公開面が `ready` で返り、operator で別のワークスペースに operation を書く (ログに残り同期されるので戻せない)。表示も黙って違う。
  `provideWorkspaceId` を呼んだ部品で `useWorkspace` を呼んだら例外にする実行時の検査とシナリオを足せば落とせる

### happy-dom の環境では、テストの本体の側 (pinipi・端末の層) も happy-dom の大域で動き、振る舞いが変わる

- 根拠: vitest (4.0.18 の `dist/chunks/index.CyBMJtT7.js` の `populateGlobal` と KEYS) は、happy-dom の環境で `EventTarget`・`CustomEvent`・`MessageEvent`・`WebSocket`・`AbortController`・`AbortSignal`・`MessagePort`・`URL`・`fetch` などを大域ごと差し替える。
  `setupTerminal` の本体の側は同じプロセスで動くので、tsutil の `createTypedEventTarget` (大域の `EventTarget`・`CustomEvent`・`AbortController`) と、pinipi の `openConnection` (既定の `WebSocketImpl` は大域の `WebSocket`。`pinipi/client/src/communicator/websocket.ts:84`) が happy-dom のものになる。
  実行: `/tmp/vueproto` の vitest 4.1.12 (happy-dom 21.0.4) で既存の `test/src/client-core/workspace.spec.ts` を `--environment happy-dom` で走らせると、「接続を受け付けないサーバは、サーバへの接続の失敗になる」が 5 秒で timeout する (接続の失敗が出ない)。同じ vitest の node の環境では通る。他の 112 件は通った
- 確かさ: 確かめた
- 放置した場合: 画面の部品のテストが、本番 (ページの画面の側と、Worker の本体) のどちらとも違う第 3 の環境で本体を動かす。この change のシナリオは接続の状態を見ないので通りそうだが、`ui-shell` (接続の状態・ログインの表示) のテストが黙って止まるか、本番と違う結果で通る。
  design の「確かめていない前提に乗る判断も無い」は誤りで、tasks 1.1 の確かめ (部品を mount して provide/inject を読むだけ) では `setupTerminal` を通さないので見つからない

### 本体の端末の層を閉じると、状態が `ready` → `notFound` → `terminalClosed` と変わり、途中の `notFound` が画面に見える

- 根拠: 本体の `close` はすべての項目の `removed` を出してから `closed` を出し (`client-core/src/terminal.ts` の `close`)、境はそれぞれを別の postMessage で送る (`client-core/src/terminal-channel/serve.ts:155`・`:168`)。
  画面の側は `removed` ごとに項目を除いて `changed` を出す (`connect.ts` の `removed` の処理) ので、Decision 3 のとおりに求め直すと、`closed` が届くまでの間 `notFound` になる。
  web 版の引き継ぎ (`host.ts` が端末の層を閉じる) はこの経路を通る。spec のシナリオ「端末の層が閉じる」は最後の状態しか見ないので、間の状態は試されない
- 確かさ: 順は確かめた (コード)。別の macrotask の間に Vue が描き直して見えることは推測
- 放置した場合: 引き継がれたタブで、開いていたワークスペースが一瞬「一覧に無い (外した)」になる。`ui-shell` が `notFound` に「開いていない」画面や `#/` への移動で反応すると、閉じただけ (登録は残る) なのに外したように振る舞う。
  Decision 3 の「`terminalClosed` は他のどの状態よりも先に決まる」は、時間の上では守られない

### 「試作で確かめた」と「test の `lib` に DOM を足す」の前提が、実際と合わない

- 根拠:
  - 試作は `/tmp/vueproto` にあり、vitest 4.1.12 (リポジトリは 4.0.18)、`p.spec.ts` は Vue だけで provide/inject と ref と片付けを試したもの。`setupTerminal` も、client-web のパッケージをまたぐ import (client-web の `vue` と test の `vue` が 1 つの実体になるか) も試していない
  - test の tsconfig は `lib` を書いておらず、既定 (`target: esnext`) で `lib.esnext.full.d.ts` と `lib.dom.d.ts`・`lib.dom.iterable.d.ts` が入っている (`pnpm exec tsc -p test/tsconfig.json --listFilesOnly` で確かめた)。
    Decision 4 と Risks の「DOM を足すと node の環境のテストで誤用が型で見つからなくなる」は今すでにそうで、`lib` を `["ESNext", "DOM"]` と書くと逆に `DOM.Iterable` などが外れる
  - design の「happy-dom と実際のブラウザの違いは…tasks の 5」の tasks 5 は無い (tasks は 1〜4)。動作確認のページ (3.1) が通るのは `ready` の経路だけで、入れ子・識別子の変化・片付けのブラウザでの確かめにはならない
- 確かさ: 確かめた
- 放置した場合: 確かめた範囲が実際より広く読まれ、ユーザーは「前提は確かめてある」として承認する。tasks 1.1 の `lib` の変更が意図しない型の変化を起こしうる

### 外枠と `App.vue` が端末の層そのもの (`list`・`open`) を得る口が、design と spec に無い

- 根拠: tasks 3.1 で `App.vue` は「見本のワークスペースを探すか開いて識別子を provide」するので、`terminal.list()` と `terminal.open()` が要る。Decision 1 の lint で `terminal.ts` を import できるのは `main.ts` だけなので、inject の鍵を export するか、端末の層を inject する composable を足すことになるが、design・spec・Impact のどれにも無い (`ui-shell` も同じ口を使う)。
  また spec の「client-web の中で terminal.ts を import するのは main.ts だけ」は、`client-web/scripts/check-page/check-page.ts:35` の `import('../../src/terminal.ts')` (tasks 1.2 は「今のまま」) と食い違う
- 確かさ: 確かめた
- 放置した場合: 実装の途中で design に無い口を足すことになる (CLAUDE.md の「実装の途中で止める」の「design に書いていない判断」)。spec の要件のとおりに lint を書くと確認用のページが落ちる

## ユーザーが判断すべきなのに、design に載っていない点

- architecture.md の確定した判断「Vue の provide/inject では、今のワークスペースの識別子だけを渡す」を、「ワークスペースごとに変わるものを provide しない」の意味に読み替えて書き直す (端末の層もアプリに provide する)。戻せる判断として一覧にあるだけで、確定した判断の文言を変えることは判断を求める点に挙がっていない
- 本体を閉じたこと (登録は残る) を、画面に「外した」と同じ `notFound` を経て見せるか (上の 3 つ目の指摘)。`ui-shell` が `notFound` に何をするかと一緒に決まる

## 確かめられなかったこと

- リポジトリの vitest 4.0.18 で、happy-dom と @vue/test-utils の上で `setupTerminal` と client-web の composable を組み合わせて動くか (どちらもリポジトリに入っておらず、入れていない。上の実行は `/tmp/vueproto` の vitest 4.1.12 による)
- test と client-web が同じ `vue` の実体を使うか (pnpm が test の `vue` を client-web と同じ版に解決するか。違えば inject が効かずにテストが落ちるので、気づかずに通ることは無い見込み)
- 引き継ぎで `notFound` が実際のブラウザで描かれるか (`browser-check.ts` はサンドボックスの中で chromium が起動しないため走らせていない)
- `ready` の値を `ref` に入れたときに、ハンドルと公開面が Vue の proxy に包まれて、同一性や型 (`DeepReadonly`) が変わるか (design は `ref` と `shallowRef` のどちらかを書いていない。試していない)
