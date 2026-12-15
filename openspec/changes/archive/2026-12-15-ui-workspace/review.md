# Review

## 結論

直してから進める。Decision 2 の自己 provide の検査は「provide してから `useWorkspace`」の順しか落とさず、逆の順では外側のワークスペースの公開面を黙って返す (Vue で確かめた)。design 自身が「別のワークスペースに operation を書く (戻せない)」と書いた穴が半分残っている。
Decision 5 は「種類ごと防ぐ」と書くが、守られるのは Vue の既定の時機で読む部品だけで、`state` と `terminalClosed` を分けて送る箇所が探した範囲から漏れ、通り道ごとに溜めることを落とすテストも無い。どれも design の中で直せ、ユーザーの判断は要らない。

## 指摘

### 同じ部品で `useWorkspace` を先に、`provideWorkspaceId` を後に呼ぶと、検査をすり抜けて外側のワークスペースを使う

- 根拠: Decision 2 の守りは「`provideWorkspaceId` が呼んだ部品を `WeakSet` に覚え、`useWorkspace` が確かめる」なので、`useWorkspace` を先に呼んだ時点では集合に入っておらず、例外にならない。Vue の `inject` は呼んだ順によらず親の provide を読む。
  `/tmp/vueproto` (vue 3.5.28) で、`createRenderer` の部品の setup で design のとおりの検査 (`WeakSet` + `getCurrentInstance`) を書き、子が `useId()` → `provideId('b')` の順に呼ぶと、例外にならず親の `'a'` を返した (テストは通った。一時ファイルは消した)。
  spec の「自分で識別子を provide した部品」のシナリオも、provide → use の順しか試さない
- 確かさ: 確かめた
- 放置した場合: 横断検索の 1 件の部品が、composable の並びで `useWorkspace` を先に呼ぶ (例: `defineUi` の `usePlugins()` の後で 1 件の識別子を provide する) と、外側のワークスペースの `ready` を受け取り、operator で別のワークスペースに operation を書く (ログに残り同期される)。
  `useWorkspace` を呼んだ部品も覚え、`provideWorkspaceId` の側でも例外にし、逆の順のシナリオを足せば落とせる

### 境でまとめても、イベントのリスナには閉じる途中の状態 (「除いた」の時点で閉じていない) が見える。守られるのは Vue の既定の時機で読む部品だけ

- 根拠: Decision 5 と spec terminal の「閉じる途中の状態を見せない」は、画面の側が配列を順に写して event を出し、「項目を除いた event の後、閉じた状態になる」と書く。`connect.ts` の `removed` の処理は、除いてすぐ `changed` を出し、`isClosed()` は `terminalClosed` を写すまで false。
  したがって `useTerminal()` で得た端末の層の `changed` のリスナや、`flush: 'sync'` の watch は、「除いた」を閉じていない端末の層として受け取る。Decision 5 が「種類ごと防ぐ」根拠にしているのは「Vue は描き直しをマイクロタスクで行う」ことで、境の仕組みではない。守る仕組み (テスト) も `useWorkspace` を既定の時機の watch で見るものだけ
- 確かさ: 処理の順は確かめた (`connect.ts` と design の記述)。`ui-shell` が `changed` のリスナで `#/` へ動かすなどの書き方をするかは推測
- 放置した場合: user decision 1 の「採らない場合」に挙げた、`ui-shell` で「一覧に無い」に反応する箇所が閉じた直後かを気にする必要 (守る仕組みは無い) が、リスナで書いた箇所には残る。
  1 つのメッセージの知らせをすべて写してから event を出す順にすれば、「除いた」の event の時点で閉じた状態になり、読む時機によらず落とせる (spec のシナリオの「閉じた状態になる前に」の書き方も合わせて変わる)

### 「通り道ごとに溜める」を落とすテストが無く、1 つの列で溜める実装でも tasks の確かめを通る。そのとき後からつないだ通り道でハンドルが二重になる

- 根拠: 今の `serve.ts` の `broadcast` は知らせを 1 回テキストにして、送る時点の `ports` のすべてに送る。これをそのまま「1 つの列に溜め、マイクロタスクで `ports` に配る」に変えるのが最も近い直し方だが、溜めている間に `connect` した通り道は、`sendState` で変化を反映した後の状態を受け取り、続けて同じ変化の知らせも受け取る。
  画面の側の `addOpened` は `entries.set` で上書きするので、重なった `added` は写しのハンドルを新しいものに置き換え、前のハンドル (先に `get` で引いた側) は以後の知らせも `markClosed` も受けない。
  design は「通り道ごとに溜め」と書くが、spec のシナリオにも tasks 3.2 の変異にも、溜めている間につなぐ場合が無い
- 確かさ: 重なったときの振る舞いは確かめた (`connect.ts` の `addOpened`・`removed` の処理)。1 つの列で実装されるかは推測
- 放置した場合: 実装の取り違えが、既存と追加のテストをすべて通る。多ウィンドウ (Tauri) で、開く途中に 2 つ目のウィンドウがつながると、そのウィンドウのハンドルが古いまま閉じたにならない

### `state` の後に `terminalClosed` を別のメッセージで送る箇所が、Decision 5 の「同じ種類の箇所」から漏れている

- 根拠: Decision 5 が探したのは client-core の `dispatchEvent` だけ。`serve.ts` の `sendState` は、閉じた後につないだ通り道に `state` (空の一覧) と `terminalClosed` を、`broadcast` を通さず `send` で 2 つのメッセージで送る。
  画面の側は `state` で `connectTerminal` を resolve するので、その間は「閉じていない・一覧が空」の端末の層が見える。既存のテスト (`test/src/client-core/terminal.spec.ts:859`) も `await connectAnother()` の後に `whenClosed(second)` で待っており、resolve の時点では閉じていないことを示している。
  tasks 4.1 の `main.ts` は resolve してすぐ Vue のアプリを作るので、最初の描画が `notFound` か `none` になり、`App.vue` は見本を `open` しに行く
- 確かさ: 確かめた (コードと既存のテスト)。web 版では、ページが用意の前につなぐので、この経路に入る場面は見つからない (多ウィンドウで起きる)
- 放置した場合: 「本体の 1 つの処理の途中の状態を画面が描かない」が、つなぐときには守られない。`state` に閉じたことを含めるか、同じメッセージで送れば落とせる

### `end` の最後の知らせを溜める列に入れると、`host.ts` の `self.close()` との前後がマイクロタスクの順だけで決まる

- 根拠: `host.ts` の `stepDown` は `await served.end()` の直後に `self.close()` を呼ぶ。spec terminal は「`end` は…最後の知らせを送って resolve する」。Decision 5 は `broadcast` を溜める形にするが、`end` が溜めた列を送り終えてから resolve するかを書いていない。
  `end` の中で溜めた後に resolve すると、送るマイクロタスクと `stepDown` の続きのどちらが先かは、溜め方 (いつ `queueMicrotask` するか) で決まる
- 確かさ: 推測 (Worker を `self.close()` した後に送ったメッセージが届かないかは試していない)。Node のテストは `self.close()` を通らないので見つからない
- 放置した場合: 引き継がれたタブで `terminalEnded` が届かないと、待っている要求が決着しない (`terminalClosed` で閉じた状態にはなる)。`end` は溜めた列を同期的に送ってから最後の知らせを送る、と design に書けば済む

### 知らせをまとめてテキストにすると、JSON の値でない知らせ 1 つで、同じメッセージの知らせがすべて捨てられる

- 根拠: 今の `broadcast` は知らせごとに `encodeMessage` し、失敗した知らせだけをコンソールに出して捨てる。配列を 1 つのメッセージにすると、配列のどれかが JSON の値でなければ、同じ区切りの `removed`・`terminalClosed` なども一緒に捨てられ、写しが本体とずれたまま戻らない。design はこの扱いを書いていない
- 確かさ: 今の振る舞いは確かめた。まとめたときの扱いは design に無いので推測
- 放置した場合: 相手の端末から来た値を含む知らせ (`incompatibleAlly` の `version` など) が検査に落ちたとき、無関係な一覧の変化まで画面に届かない。溜める時点で知らせごとに検査すれば落とせる

## ユーザーが判断すべきなのに、design に載っていない点

無い。戻せない判断 (保存するデータ・operation・通信の形式・ID と名前) は、この change に無いことを確かめた (境のメッセージは保存せず、ページと本体の Worker は同じビルドから読む)。

## 確かめられなかったこと

- リポジトリの vitest 4.0.18 で、test から client-web の `.ts` を import したときに、test と client-web の `vue` が 1 つの実体になるか (パッケージを足せないため。tasks 1.1 で最初に確かめる形になっている)
- Worker で `self.close()` の後のマイクロタスクで `postMessage` したメッセージが届くか (上の 5 つ目)
- `browser-check.ts` の引き継ぎのシナリオ (サンドボックスの中で chromium を起動していない)
- Node の MessageChannel で、続けて届いた 2 つのメッセージの間にマイクロタスクが走ることは確かめた (`msg 1 | micro after 1 | msg 2 | micro after 2`)。まとめる前に spec の「閉じる途中の状態を見せない」が落ちる、という tasks 2.1 の見込みはこれと合う
