# Design

## ユーザーが判断する点

戻せない判断 (保存するデータ・operation・通信の形式・ID と名前) は無い。後の画面の作りに効く判断が 2 つある。

1. **本体の端末の層が閉じたとき (web 版の引き継ぎ)、画面に「一覧に無い (外した)」を一瞬も見せない** (Decision 5)。
   本体の `close` は、すべての項目の「除いた」を知らせてから「閉じた」を知らせる (spec `terminal`)。境はそれぞれを別のメッセージで送るので、画面の側は間で描き直し、
   開いていたワークスペースが一瞬「一覧に無い」になる。閉じただけで登録は残るのに、外したのと同じ見え方になる。
   - 勧める案: 本体が同じ処理の中で続けて出した知らせを、境で 1 つのメッセージにまとめて送り、画面の側はすべて写してから event を出す。画面の部品は、描くときもリスナの中でも途中の状態を見ない
     (閉じるときに限らず、本体の 1 つの処理の途中の状態が画面に出ることを、種類ごと防ぐ)。境のメッセージの形が変わるが、保存しないので戻せる
   - 採らない場合: このままにし、`ui-shell` で「一覧に無い」に反応する箇所 (「開いていない」の画面、`#/` への移動) が、閉じた直後かを気にする (守る仕組みは無い)
2. **architecture.md の「Vue の provide/inject では、今のワークスペースの識別子だけを渡す」を、「ワークスペースごとに変わるもの (ハンドル・公開面) を provide しない」と書き直す** (Decision 1)。
   端末の層 (アプリに 1 つ) も provide するため。横断検索の結果の 1 件ごとに上書きするのは識別子だけ、という元の意図は変えない

確かめていない前提に乗る判断は無い。部品のテストは、Vue の本物の部品の仕組み (`createRenderer` に DOM の代わりの最小の木を渡す) を node の環境で動かし、
入れ子の provide/inject・ref の変化の反映・部品が外れたときの片付けが働くことを、この環境の試作 (vue 3.5.28) で確かめた。
test と client-web が同じ `vue` の実体を使うことは、tasks の 1.1 で最初に確かめる (違えば inject が効かずテストが落ちるので、気づかずに通ることは無い)。

戻せる判断 (勧める案で書いてある):

- 端末の層は、つないだ後のものをアプリに 1 回だけ渡す。つなぐ途中と失敗は外枠が持つ (Decision 1)
- 識別子の provide が無い部品と、自分で識別子を provide した部品 (呼んだ順によらない) で `useWorkspace` を呼ぶと例外 (Decision 2)
- 状態の種類と名前 (Decision 3)
- 部品のテストは DOM を使わずに node の環境で動かす (Decision 4)

いちばん自信の無い点: 端末の層を「つないだ後のもの」に限ること (Decision 1)。web 版の引き継ぎでは、前のタブが DB を閉じるまで用意が終わらず、その間は何も描けない。
`ui-shell` で「つないでいる途中」の画面を出すときに、渡す口の置き場所 (アプリか外枠の部品) を変える見込みが高い。変えるのは渡す口の 1 か所で、`useWorkspace` は変わらない。

## Context

- 画面の側の端末の層 (`client-core/src/terminal-channel/connect.ts` の `connectTerminal` の結果) は、一覧 (`list`)・識別子からハンドルを引く `get` (開けなかった項目と、一覧に無い識別子は null)・
  一覧の変化の event `changed` (`{ id, type: 'added' | 'removed' }`。出す時点で一覧は変化を反映している)・閉じた event `closed` (1 回だけ) を持つ。
  開けなかった項目の理由は `list` の項目にだけある。`addEventListener` は外す口 `abort` を返す (tsutil の `createTypedEventTarget`)
- ハンドルの `select(defs)` は、定義の組が読み込んだプラグインと名前と形式で等しければ公開面と `watch` を、そうでなければ null を返し、閉じたハンドルでは `WorkspaceClosedError` を投げる。
  ハンドルが閉じるのは、一覧から除かれたとき (`removed` の知らせ。除く前に閉じたにして watch を止める) だけ。
  本体の端末の層の `close` は、すべての項目の `removed` を出してから `closed` を出す (同じ同期的な処理の中。`client-core/src/terminal.ts` の `close`)。
  境の本体の側は知らせを 1 つずつ別の `postMessage` で送る (`serve.ts` の `broadcast`)。境の本体の側を終えた (`terminalEnded`) ときは、項目を除かずに閉じた状態になり、
  ハンドルは閉じたにならないまま、要求が `TerminalClosedError` で失敗する (`connect.ts` の `markClosed`)
- 応答と知らせの順: `open` の応答より前に `added` の知らせが届く (`connect.ts` の `open` が頼る)
- 識別子の一生: 一覧に無い → (`added`) → 開いた項目 → (`removed`) → 一覧に無い。開けなかった項目は、外すか用意し直すまで変わらない。`open` は毎回新しい識別子を作るので、
  一度除かれた識別子が一覧に戻ることは無い (spec `terminal`)
- client-web の画面は、今は動作確認のページ (`App.vue`) だけで、モジュールの評価の時点で作られる端末の層の Promise (`terminal.ts` の `terminal`) を import して使う。
  `terminal.ts` は import した時点で本体の Worker を作るので、Node のテストでは import できない。確認用のページ (`scripts/check-page/`) も `terminal.ts` を import する (lint は別の設定)
- Vue の `inject` は、呼んだ部品自身の provide ではなく、親の provide を読む (runtime-core の `inject` は `instance.parent.provides` を引く)
- `.vue` は `client-web` の `build` (vue-tsc) でしか型検査されない。`check` に入れるのは `ui-shell` (backlog の [3] の 4 の 2)
- test のワークスペースは client-web に依存しておらず、vue も持たない。test の tsconfig は `lib` を書いておらず、既定で DOM の型を含む
- vitest の happy-dom の環境は、`EventTarget`・`CustomEvent`・`WebSocket`・`AbortController`・`MessagePort` などの大域を差し替え、同じプロセスで動くテストの本体の側 (pinipi の接続・端末の層) まで変える。
  既存の `workspace.spec.ts` を happy-dom の環境で走らせると、到達できないサーバへの接続の失敗のテストが止まる (design-critic が確かめた)
- CLAUDE.md の規約: EventTarget のリスナは `{ signal }` に頼らず明示的に外す

## Goals / Non-Goals

**Goals:**

- 画面の部品が、識別子だけを受け取り、自分の定義の組で型付きの公開面を得る
- 一覧の変化 (外した)・端末の層が閉じた・識別子の変化が、部品の状態に反映される
- 本体の 1 つの処理の途中の状態 (閉じる途中の「一覧に無い」) を、画面が描かない
- 部品が外れたら、端末の層のリスナが残らない
- client-web の composable を、通り道の向こうの端末の層と組み合わせて、本体の側を本番と同じ大域のまま Node で試せる

**Non-Goals:**

- route と URL (`ui-shell`)。識別子の出どころは、この change では動作確認のページの固定の見本
- つなぐ途中・つなぐ処理の失敗の画面 (`ui-shell`)
- `watch` を包む composable (`useWatch`) と `defineUi` (`message-timeline`)。`useWorkspace` が返す `watch` は、止めるのを呼んだ側が持つ
- `.vue` の型検査を `check` に入れること、DOM を使う部品のテスト (`ui-shell`)
- ハンドルの event (ログイン中のユーザ・接続の状態) を Vue の状態にすること (使う画面ができたとき)

## Decisions

### Decision 1: 端末の層は、つないだ後のものをアプリに 1 回だけ渡し、部品は inject で受け取る

`installTerminal(app, terminal)` で、つないだ後の端末の層 (`ConnectedTerminal`) をアプリに provide する。部品は `useTerminal()` で端末の層そのもの (一覧・`open`・`remove`) を、
`useWorkspace` で 1 つのワークスペースを得る。どちらも渡す口が無ければ例外を投げる。
`main.ts` は `terminal.ts` の Promise を待ってから Vue のアプリを作って渡す。つなぐ処理の失敗は、今の `App.vue` と同じくコンソールに出す。

- 理由: composable が `terminal.ts` を import すると、Node のテストで使えず (import で Worker を作る)、テストが別の端末の層を差し込めない。
  architecture.md の「識別子だけを渡す」は、ワークスペースごとに変わるもの (ハンドル・公開面) を provide しない (横断検索の結果の 1 件ごとに、識別子だけを上書きする) という意味に書き直す
  (「ユーザーが判断する点」の 2)
- つないだ後のものに限る理由: 状態の種類から「つなぐ途中」「つなぐ処理の失敗」を除ける。この 2 つは端末の層の全体の状態で、ワークスペースごとの部品ではなく外枠が 1 か所で表示する
- 比べた案: つなぐ途中の Promise を渡し、`useWorkspace` の状態に「つなぐ途中」「失敗」を足す。どの部品も同じ 2 つの状態を扱うことになり、外枠と部品の 2 か所に判断が散る
- 守る仕組み: lint で、`client-web/src` の中で `terminal.ts` (ページの端末の層) を import するのを `main.ts` だけにする (部品が inject を通らずに端末の層を使うことを落とす。
  確認用のページ `scripts/check-page/` は今の別の設定のまま)。渡す口が無ければ例外 (テスト)
- 戻せる: client-web の中だけ。考え直す条件: `ui-shell` で「つないでいる途中」を表示するとき (外枠の部品の中で provide する形にする。`useTerminal` と `useWorkspace` は変わらない)

### Decision 2: 識別子は `provideWorkspaceId` で部品の木に渡し、近い方が勝つ。同じ部品で provide と `useWorkspace` の両方を呼ぶと、呼んだ順によらず例外

`provideWorkspaceId(id: MaybeRefOrGetter<string | null>)` を部品の setup で呼ぶ。`useWorkspace` は最も近い祖先の provide の値を読み、ref か getter なら変化に追従する。
null は「今のワークスペースが無い」(`#/` のようなワークスペースの外の画面)。

- provide が 1 つも無い部品で `useWorkspace` を呼ぶと例外: 組み立ての間違いが「ワークスペースが無い」(null) の表示に紛れないように
- `provideWorkspaceId` を呼んだ部品自身で `useWorkspace` を呼ぶと例外: Vue の `inject` は親の provide を読むので、その部品は自分で渡した識別子でなく外側の識別子の公開面を得る。
  横断検索の結果の 1 件の部品 (自分の識別子を provide する) がそう書くと、別のワークスペースに operation を書く (ログに残り同期されるので戻せない)。
  `provideWorkspaceId` を呼んだ部品と `useWorkspace` を呼んだ部品をそれぞれ覚え (`WeakSet` を 2 つ)、後から呼んだ方が、もう一方を同じ部品で呼んでいたら例外にする
  (`useWorkspace` を先に呼ぶ順も落とすため。design-critic の 1 回目と 2 回目の指摘)
- 戻せる: client-web の中だけ

### Decision 3: `useWorkspace(defs)` は状態を 1 つの ref で返す

戻り値は読み取り専用の `shallowRef` (ハンドルと公開面を Vue の proxy で包まない) で、値は次のどれか (`status` で分ける):

| status           | いつ                                            | 持つもの                                             |
| ---------------- | ----------------------------------------------- | ---------------------------------------------------- |
| `terminalClosed` | 端末の層が閉じた (他のどの状態よりも先に決まる) | —                                                    |
| `none`           | 識別子が null                                   | —                                                    |
| `notFound`       | 一覧に無い (外した、または来ていない)           | `id`                                                 |
| `failed`         | 開けなかった項目                                | `id`・`reason` (一覧の項目の理由)                    |
| `unavailable`    | 定義の組を読み込んでいない (`select` が null)   | `id`・`handle`                                       |
| `ready`          | 使える                                          | `id`・`handle`・`plugins`・`watch` (`select` の結果) |

- 求め直す時: 端末の層の `changed` (その識別子のものだけ)・`closed`・識別子の変化。部品が外れたら (`onScopeDispose`) 端末の層のリスナを `abort` で外す
- 端末の層が閉じたら `terminalClosed` にする (閉じた後の要求は `TerminalClosedError` で失敗するので、`ready` のまま公開面を渡さない。`terminalEnded` では項目が残るため、一覧からは分からない)
- ハンドルが閉じたまま一覧に残ることは無い (Context) ので、`select` の `WorkspaceClosedError` は捕まえない (起きたら組み立ての前提が崩れているので、そのまま投げる)
- 定義の組は呼んだ時点のもので固定する (ref を受け付けない)。部品ごとに使う定義は決まっているため
- 比べた案: 公開面だけを返し、使えないときは null。理由 (開けなかった・読み込んでいない) を画面が出し分けられない (backlog の「このワークスペースでは使えない」「開いていない」)
- 戻せる: client-web の中だけ (使う画面が増えるほど直す箇所は増えるが、型検査が列挙する)

### Decision 4: 部品のテストは、DOM を使わずに node の環境で動かす

test のワークスペースに `vue` と `@nomie/client-web` を足し、`test/src/client-web/` に client-web のパスに合わせて置く。
部品は Vue の `createRenderer` に、DOM の代わりの最小の木 (要素・テキスト・コメントを親と子の配列で持つ) を渡したアプリで mount する (helper `test/src/helper/vue.ts`)。
端末の層は `test/src/helper/terminal.ts` の `setupTerminal` (Node の MessageChannel の向こうの画面の側) を使い、`installTerminal` で渡す。
テストの部品は `.vue` でなく `defineComponent` と `h` で .ts に書く。

- 理由: provide/inject の入れ子と、部品が外れたときの片付けは、部品を mount しないと試せない。happy-dom の環境は大域を差し替え、同じプロセスで動くテストの本体の側 (pinipi の接続・端末の層) を本番と違う形で動かす (Context)。
  Vue の部品の仕組み (runtime-core) は描く先に依らないので、描く先だけを最小の木に替えれば、本体の側は今のテストと同じ node の大域のまま動く
- 比べた案: happy-dom と @vue/test-utils (backlog の候補)。DOM の描画と入力を試せるが、上の理由で本体の側が変わる。DOM を試すのは `ui-shell` で、そのときに本体の側を分ける形と一緒に決める
- lint: test から client-web の `src/terminal.ts`・`src/host.ts`・`src/main.ts` を import しない (Worker を作る・本体の Worker の入口・アプリの組み立て)
- 戻せる: テストの仕組みだけ

### Decision 5: 本体が同じ処理の中で続けて出した知らせは、境で 1 つのメッセージにまとめ、画面の側はすべて写してから event を出す

境の本体の側は、知らせをすぐには送らず、通り道ごとの列に溜め、マイクロタスクで 1 つのメッセージ (知らせの配列) にして送る。
画面の側は、1 つのメッセージの知らせをすべて写してから、それぞれの event を順に出す。
したがって、どの event のリスナが呼ばれた時点でも、写しは本体のある処理が終わった時点の状態になっている (閉じたときの「除いた」の event の時点で、すでに閉じた状態)。

- 破れた不変条件: 「画面に見える状態は、本体のある処理が終わった時点の状態」。本体の 1 つの同期的な処理 (`close` の「除いた」と「閉じた」) が、境で複数のメッセージに分かれ、その間で画面が描き直す。
  画面の側の 1 つのメッセージの処理の中でも、写す途中で event を出すと、リスナ (`flush: 'sync'` の watch や `changed` のリスナ) には途中の状態が見える
- 同じ種類の箇所:
  - 本体の `dispatchEvent` (`client-core/src/terminal.ts`・`workspace.ts`・`plugin-runtime.ts` を探した): `close` の項目ごとの `removed` と `closed`。plugin-runtime の 1 区間の `broken` と `changed` (どちらも境の知らせになる) も同じ処理の中で続けて出る
  - 境の本体の側が自分で続けて送るもの (`serve.ts` を探した): 閉じた後につないだ通り道への `state` と `terminalClosed` (`sendState`)。今は別のメッセージなので、画面の側は `state` で `connectTerminal` を resolve した時点では閉じておらず、一覧が空に見える。
    これも 1 つのメッセージにする (`connectTerminal` が resolve した時点で閉じた状態)
  - 今後足す知らせも同じ扱いになる
- その箇所だけ直す案: 本体の `close` の順を「閉じた」を先にする。spec `terminal` の「閉じたの時点で一覧は空」を崩し、他の続けて出す知らせには効かない
- 種類ごと防ぐ案 (採る): 境でまとめる。本体の処理の境目を、マイクロタスクの区切りで近似する (本体の処理が `await` をまたいで出す知らせは別のメッセージになる。今の `close` は同期的に出す)
- 通り道ごとの列にする理由: 知らせを溜めている間につないだ通り道は、`state` で変化を反映した後の状態を受け取る。1 つの列を送る時点の通り道すべてに配ると、その通り道は同じ変化の知らせ (`added` など) を重ねて受け取り、
  画面の側は写しのハンドルを置き換えて、先に引いたハンドルが以後の知らせを受けなくなる。知らせを溜める時点でつないでいる通り道の列にだけ入れる
- 送る順:
  - 応答を送る前に、その通り道の列を先に送る (`open` の応答より前に `added` が届く順を保つ)
  - `end` は、受けた要求に応答し終えてから、すべての通り道の列に最後の知らせを足し、同期的に送ってから resolve する (`host.ts` が resolve の直後に `self.close()` を呼んでも、送り終えている)
- 送れない知らせ: 溜める時点で知らせごとに JSON の値かを検査し、値でなければその知らせだけを送らずコンソールに出す (今と同じ。配列をまとめてテキストにしてから失敗すると、同じメッセージの他の知らせまで捨ててしまうため)
- 守る仕組み: テスト
  - 本体の端末の層を閉じたとき、画面の側の一覧の変化 (`removed`) の event のリスナの中で同期的に読むと、閉じた状態である
  - `useWorkspace` の状態を `flush: 'sync'` の watch で見ると `ready` → `terminalClosed` だけ
  - 閉じた後につないだ通り道で、`connectTerminal` が resolve した時点で閉じた状態
  - 本体で開く処理の途中 (知らせを溜めている間) に 2 本目の通り道をつなぐと、2 本目に `added` が重ねて届かず、2 本目で先に引いたハンドルが後の `removed` で閉じたになる
  - `end` の resolve の時点で、すべての通り道に最後の知らせを送り終えている (送った記録を数える)
- 戻せる: 境のメッセージの形は保存しない。本体と画面は同じ組み立てなので、版の照合は要らない (architecture.md の「画面と本体を分ける」)

## Risks / Trade-offs

- [`main.ts` が端末の層を待ってから描くので、引き継ぎで前のタブを待つ間は何も描かない] → 今の動作確認のページも何も描いていない。表示は `ui-shell`
- [`useWorkspace` の `ready` が渡す `watch` を止めるのは呼んだ側] → 一覧から除かれたときはハンドルが watch を止める。部品が外れたときに止めるのは `useWatch` (`message-timeline`)
- [部品のテストは DOM を描かない] → この change の部品は何も描かない。ブラウザでは動作確認のページ (`ready` の経路) を headless の chromium で開いて確かめる (tasks の 4.1)。
  入れ子・識別子の変化・片付けは Vue の runtime-core の振る舞いで、描く先に依らない
- [境でまとめると、知らせが届くのがマイクロタスク 1 つ分遅れる] → 応答の前には先に送るので、応答と知らせの順は変わらない

## Migration Plan

保存するデータは変わらない。client-web の動作確認のページは、見本のワークスペースを開いて tag の operator を呼ぶ、今と同じことをする。
