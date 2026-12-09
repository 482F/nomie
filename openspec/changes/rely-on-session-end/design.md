# Design

## ユーザーが判断する点

- 戻せない判断: 無い。保存するデータの形式・端末の間の通信の形式・鍵の導出・ID は変えない。公開面の型も変えない
- 確かめていない前提に乗る判断: 1 つ (Decision 2 の規模)。2026-12-09 にユーザーが案 Y (この change では引き方を変えない) に決めた (Decision 2)。
  ほかの判断が乗る前提は pinipi の spec (client-communicator「接続の終わりで応答待ちを reject する」「ally の検知」の `removed` の順、relay「中継時刻と応答の集約」) で、
  pinipi のテストが確かめている。nomie の側でも、spec のシナリオのテストが、既定の応答の上限 (30 秒) を待たずに進むことを確かめる (vitest の既定の上限は 5 秒なので、pinipi が reject しなくなれば落ちる)。
  ブラウザで物理接続の切断が `close` として届くか (pinipi の `disconnect` の前提) は確かめていないが、今の nomie もすでに同じ前提に乗っている (この change で増えない)

## いちばん自信の無い点

守る仕組みの無い判断が 2 つ残ること。

- Decision 1 の「接続中に接続が終わったら失敗にする」`disconnect` の分岐は、守るテストが無い。spec のシナリオのテスト (1.2) は、分岐を消しても pinipi の `SessionEndedError` の経路で通る
  (design-critic が一時ディレクトリの複製で確かめた)。分岐が要るのは「応答の後、続きの前」に接続が終わる場合だけで、その順を決まって起こせず、起こりうるかも確かめていない。
  Decision 3 で消す nomie の打ち切りと見た目が同じなので、「二重だ」と考えて消されうる。コードのコメントに、要る理由とテストが無いことを書く
- Decision 2 (案 Y) で、`await` の後に communicator から接続中だけのメンバを引く書き方を、機械が見つけない。今その書き方で `TypeError` になりうるのは同じ未確認の隙間だけだが、
  タスクの境をまたいでメンバを引くコード (自動の再接続など) を書くと、型検査は通ったまま、終わった接続で `TypeError` になる。backlog の [4] の自動の再接続の項に、その前に決めることとして書く

## Context

- 動機と、backlog の記述と違った点は proposal.md の Why。要件は specs/workspace-handle と specs/operation-sync
- pinipi の client communicator は、接続が終わると (自分の切断・サーバからの切断・物理接続の切断)、同期的に、接続中だけのメンバ (`loginServer`・`createWorkspace`・`getSender` など) を communicator から消し、
  まだ `removed` を通知していない ally の `removed` を通知してから、`disconnect` を発行する。応答を待っている要求は `SessionEndedError` で reject される (`disconnect` の後のマイクロタスクで届く)。
  消す前に取り出したメンバを終わった後に呼ぶと、要求を送らずに `SessionEndedError` で reject する
- nomie で pinipi の接続中だけのメンバを呼ぶのは 4 か所 (`client-core/src`・`client-web/src`・`test/src` を grep した。client-web は呼ばない)
  1. `workspace.ts` の `openWorkspace` の中の `connect` (`loginServer`・`loginWorkspace`) と `abortConnection` (`hac`): 各 `await` の後で接続の状態が接続中でなければ進まない。`disconnect` で接続中を失敗にするので、終わった接続のメンバは引かない
  2. `workspace.ts` の `createWorkspaceOnServer` (`loginServer`・`createWorkspace`・`hac`): 段階の間の検査が無い。`await` の後に communicator から引く
  3. `operation-sync.ts` の `request` (`getSender`): `c2c.connected` を確かめた直後に、`await` を挟まずに呼ぶ。応答待ちは、ally の `removed` (AbortSignal) とタイムアウトで nomie が自分で打ち切り、`disconnect` でもすべての ally を外して打ち切る。
     呼び出し元の `fetchFrom` は、ally が外れたかを確かめてから `await` (summary を読む) を挟んで `request` を呼ぶ
  4. テストの helper `test/src/helper/c2c.ts` の `connect`・`createOnce`・`disconnect`・probe の送り手 (`loginServer`・`createWorkspace`・`loginWorkspace`・`hac`・`getSender`): 2 と同じく、`await` の後に communicator から引く
- ほかに pinipi が応答待ちを reject しないことを前提にした記述は、`CLAUDE.md`・`document/`・`openspec/specs/`・`client-core/src`・`client-web/src`・`test/src/helper/` を
  「応答待ち」「reject しない」「SessionEnded」「MaxListeners」「disconnect」で grep した範囲では、proposal に挙げたものだけ

### 破れていた不変条件と、許していた箇所

- 「接続中の状態は、接続が終わったら接続中のまま残らない」: 守られている (1 の `disconnect` の処理)。ただしコメントの理由が古く、spec にもテストにも無いので、処理を消しても気づかない
- 「サーバにワークスペースを作る関数は待ち続けない」: pinipi の変更の前は破れていた (2 に検査が無く、応答待ちが終わらなかった)。今は pinipi の reject で守られるが、spec にもテストにも無い。
  段階の間で接続が終わると、`TypeError` (`c2c.createWorkspace is not a function`) で reject する。ただし段階の間はマイクロタスクだけでつながるので、そこで接続が終わりうるのは
  Decision 1 と同じ隙間だけで、起こりうるかは確かめていない (Decision 2)
- 「1 つの判断は 1 か所に閉じる」 (作業ディレクトリの CLAUDE.md): 取り寄せの応答待ちを、ally が抜けたときと自身の接続が終わったときに打ち切る判断が、pinipi と nomie (3) の 2 か所にある

## Goals / Non-Goals

**Goals:**

- 接続が終わったときの振る舞い (接続の状態・作る関数・取り寄せ) を spec に書き、pinipi の振る舞いを通したテストで固定する
- 応答待ちの打ち切りを、pinipi の保証とタイムアウトの 2 つに整理する (同じ打ち切りを nomie で重ねない)
- 古い記述 (CLAUDE.md・architecture.md・コメント・backlog) を今の pinipi に合わせる

**Non-Goals:**

- 「結果が分からない」失敗を、種類として画面に渡すこと (Decision 4)
- 接続を切らずに応答しないサーバへの対処 (開く側の接続の段階と、作る関数の上限の時間)。backlog に書く (Risks)
- pinipi の変更

## Decisions

### Decision 1: `disconnect` で接続中を失敗にする処理は残し、理由を直す

`openWorkspace` の `disconnect` のリスナは、接続済みなら切断に、それ以外 (接続中) ならその時点の段階の失敗にする。後者を残す。

- 理由: pinipi の reject が知らせるのは、応答を待っている要求があるときだけ。応答が届いてから、`await` の続きが次の段階に進むまでの間に接続が終わると、待っている要求が無い。
  リスナが無ければ、`loginWorkspace` の応答の後に終わった場合、続きが接続済みにし、接続済みのまま残る (`disconnect` はもう発行済み)。
  リスナは同期的に失敗にするので、続きは接続中でないことを見て進まない。接続の終わりで状態を変える判断は、このリスナの 1 か所にある
- 前提: 「応答の後、続きの前」に接続が終わりうるかは確かめていない。応答の解決から `await` の続きまでのマイクロタスクの間に中断が入る必要があり、物理接続の `close` は別のタスクで届くのでそこには入らない。
  入りうるのは、同じ受信の塊の中で応答に続けて処理される、サーバからの `disconnect` か形の不正なメッセージ (コードを読んだ推測。再現していない)。
  ブラウザの WebSocket は message の event を 1 つずつ別のタスクで出すので起こらない見込みで、Node (undici) は 1 回の受信の複数のフレームを同じタスクで出しうるので、マイクロタスクの数の競争になる
  (design-critic の推測)。分岐が効くかがテストの環境と本番で違いうる。分岐を残すことは、この前提がどちらでも正しい (起こらなければ何もしないだけ)
  - Node で試した結果 (design-critic の 4 回目): ログインの応答と、続けてサーバからの `disconnect` か形の不正なメッセージを 1 回の `socket.write` で送る偽のサーバで、
    サーバのログインとワークスペースのログインの 2 段階 × 2 通りを試し、4 通りとも続きが先に進んだ (隙間に入らなかった)。
    復号が `TransformStream` を通り、決着までに多くのマイクロタスクを挟むためと見られる。pinipi・tsutil の復号か nomie の続きの段数が変われば、結果も変わりうる。ブラウザでは試していない
- 採らなかった案: リスナの「接続中なら失敗」を消し、`SessionEndedError` の reject だけで失敗にする。上の間が起こりうるなら、接続済みのまま残る。起こらないと確かめる手段が無い
- 守る仕組み: 無い。spec のシナリオ「サーバのログインに応答する前にサーバが接続を切る」のテスト (1.2) は、分岐を消しても `SessionEndedError` の経路で通るので、この分岐を守らない。
  コードのコメントに、要る理由と、テストが無いことを書く
- 考え直す条件: 上の間が起こらないと確かめられたとき (分岐を消してよい)
- 戻せる

### Decision 2: 接続中だけのメンバの引き方は、この change では変えない (案 Y)

Context の 4 か所の、pinipi の接続中だけのメンバを communicator から引く書き方は今のままにする。2026-12-09 にユーザーが決めた (design-critic の 3 回目の指摘を受けて、design の冒頭で聞いた)。

- 分かったこと: 今の箇所で `TypeError` (`c2c.createWorkspace is not a function` など) が出る経路は、Decision 1 と同じ「応答の後、続きの前」の隙間だけで、起こりうるかを確かめていない。
  `createWorkspaceOnServer` の接続はワークスペースにログインしないので、サーバがこの接続に切断を送る経路も無い。タスクの境をまたいでメンバを引くのはテストの helper の `createOnce` の待ちだけで、その間に接続を終えるテストは無い
  (design-critic の 3 回目がコードを読んで確かめた)。直す根拠は、今ある不具合でなく、「`await` の後に communicator からメンバを引く」書き方の種類と、次にタスクの境をまたぐ書き方をしても型検査が通ること
- 理由: 今の実害はほぼ無い。案 X は名前でしか守れず、案 C が入れば消すものになる。タスクの境をまたいで接続のメンバを呼ぶコードが増えるのは自動の再接続 (backlog の [4]) で、その前に C か X を決められる
- 採らなかった案:
  - 案 X (nomie の lint で守る): 接続中だけのメンバの名前の一覧 (`satisfies` で pinipi の型と照らす) と、接続を確かめた時点でメンバを取り出す関数を新しいモジュールに置き、4 か所をそれに通す。
    `eslint.config.ts` がその一覧を import し、`no-restricted-properties` で `c2c` からの直接参照を禁じる。
    採らない理由: lint は `c2c` という名前の変数だけを見る (別の名前・`x.c2c.loginServer`・引数の分割代入・変数の添字は見つけない)。`eslint.config.ts` がソースのモジュールを import する新しい形と、`operateAs` の規則とまとめる設定が要る。C が入れば消す
  - 案 A (`workspace.ts` の中だけで取り出す): テストの helper に同じ書き方が残る
  - 案 C (種類ごと防ぐ、型で): pinipi の `connect` が接続中だけのメンバを返し、communicator のプロパティとしては持たない (終わった接続のメンバを引く書き方が、型の上で書けなくなる)。
    pinipi の公開面を変えるので、nomie の change に含めない。pinipi の `document/backlog.md` に汎用の問題として書く (この change とは別の pinipi のコミット。nomie の名前を出さない)
- 失うもの: C か X を入れるまで、同じ書き方を機械が見つけない (いちばん自信の無い点)
- 守る仕組み: 無い。nomie の backlog の [4] の自動の再接続の項に、「タスクの境をまたいで接続のメンバを呼ぶコードを書く前に、案 C か案 X を決める」と書く
- 考え直す条件: タスクの境をまたいで接続のメンバを呼ぶコードを書くとき。pinipi で C を採ったとき (nomie の 4 か所を、返されたメンバを使う形に直す)
- 戻せる

### Decision 3: 取り寄せの応答待ちの打ち切りは pinipi に任せ、nomie はタイムアウトだけを持つ

`operation-sync.ts` の応答待ちを、ally の `removed` (AbortSignal) で打ち切ることをやめ、タイムアウトだけにする。`disconnect` ですべての ally を外すリスナ (「念のため」) も消す。

- 理由: ally が抜けたときは relay がエラーで終わり、自身の接続が終わったときは `SessionEndedError` で reject され、どちらも pinipi の spec が保証する。`removed` は `disconnect` より前に必ず届く (client-communicator)。
  nomie の打ち切りは同じことを 2 度目に行うだけで、変異テストでは「消しても落ちない行」として残る
- タイムアウトは残す: 接続を保ったまま応答しない ally (ハンドラが終わらない) と、応答しないサーバは、pinipi も知らせない
- `ally.abortController` は残す: 外れた ally に、取り寄せの続きと配布の列の次の要求を送らないために使っている (応答待ちの打ち切りではない)
- 外れた ally に送らないことは、`request` の中の 1 か所で、送る直前 (`await` を挟まずに、`c2c.connected` を確かめるのと同じ同期の区間) に確かめる。
  外れていれば送らずに止める。やりとりの失敗ではないので `failed` は出さない (今の `fetchFrom` の先頭と配布の列の確かめも、黙って止めている)。
  `fetchFrom` の先頭と配布の列 (`enqueueSend`) の、外れたかの確かめは消す (版の違う ally の確かめは残す)。同じ判断を複数の箇所に置くと、片方を消してもテストが落ちないため
  - 理由: 今の `fetchFrom` は、確かめてから summary を読む `await` を挟んで送る。その間に自身が切断して接続し直すと、ally の ID は変わらない (相手のセッションは続く) ので、
    外れた古い `Ally` の要求が、新しい接続で生きている相手に届く。今も要求は送られ (`withAbort` に渡す前に送る)、中断済みの signal で応答を待たずに失敗にしている。打ち切りを消すと、相手が応答しなければタイムアウトまで取り寄せの列が止まる
    (design-critic の指摘。コードを読んで確かめた)
  - 費用: 外れた ally のための summary を 1 回余計に読むことがある (先頭の確かめを消すため)
  - 守る仕組み: spec のシナリオ「取り寄せの途中で自身が接続し直す」のテスト。テストが B の operationLog の `exclusive` を握って `fetchFrom` を summary の読み込みで止め、
    その間に B が切断して接続し直してから放す。相手が受けた取り寄せの要求の数が、接続し直した後の 1 回だけであることを確かめる (確かめが無ければ 2 回)
- 前提: pinipi の client-communicator と relay の spec。ally が抜けたときの打ち切りは中継サーバの振る舞い (宛先のセッションの終わりで relay をエラーにする) なので、
  中継サーバも `session-end-cleanup` 以降の版であること (それより前のサーバでは、ally が抜けたときの取り寄せが上限の時間まで止まる。中継サーバはまだどこにも置いていない)。自身の接続の終わりの打ち切りは、client のライブラリだけで決まる
- 採らなかった案: nomie の打ち切りを残し、理由を「pinipi も打ち切るが、念のため」に直す。同じ判断が 2 か所に残り、片方が壊れても他方で通るので、壊れたことにテストが気づかない
- 守る仕組み: spec のシナリオ「応答を待っている ally が抜ける」「応答を待っている間に自身の接続が終わる」のテスト。どちらも既定の上限 (30 秒) で端末を作るので、
  pinipi が reject しなくなれば vitest の上限 (5 秒) で落ちる。前者は今のテストにある (`operation-sync.spec.ts` の「応答を待っている ally が離れたら打ち切り…」)。後者を足す
- 考え直す条件: pinipi が、宛先の離脱や自身の切断で応答待ちを終えない形に戻すとき (上のテストが落ちる)
- 戻せる

### Decision 4: 「結果が分からない」失敗の種類は、この change では作らない

途中で接続が終わったときの `createWorkspaceOnServer` の reject は、pinipi の `SessionEndedError` のまま本体から投げ、境では種類の表に無いエラー (`other`。message だけ) として画面に渡る。
画面は、作られたかどうか分からない失敗を、ほかの失敗と見分けられない。

- 理由: backlog の「次に作る順」の 1 が、Worker の強制終了の検出と「結果が分からない」失敗をそこで決めるとしていて、`SessionEndedError` もそこで同じ失敗に写せる。
  画面 ([3] の 4) はまだ無く、見分けて使う箇所が無い
- 採らなかった案: 今 `errors.ts` に種類を足し、`createWorkspaceOnServer` で写す。Worker の強制終了の失敗と名前や項目を揃える判断を、先取りすることになる
- この change では、backlog の 1 の項目に「`createWorkspaceOnServer` で `SessionEndedError` を写す」を足す
- 戻せる

### Decision 5: 要求の途中で接続を切るサーバは、テストの helper で `node:http` の upgrade から作る

接続 (WebSocket の握手) だけを受け付け、最初のデータ (pinipi の client は接続しても何も送らないので、サーバのログインの要求) を受けたら socket を壊すサーバを、`test/src/helper/terminal.ts` に置く。
ポートは OS に選ばせる (0 番に bind して、得たポートで URL を作る)。spec ファイルごとにポートを分ける規約の対象にしない。

- 試作で確かめた: このサーバに `createWorkspaceOnServer` を向けると、サーバのログインの要求の後に `SessionEndedError` で reject する
- 採らなかった案: 中継サーバを要求の途中で止める (止める時点が処理の速さに依る)。`ws` のサーバを使う (test に依存を足す。握手は数行で書ける)
- 戻せる

### Decision 6: `CLAUDE.md` の `MaxListenersExceededWarning` の記述を消す

backlog の段落に、pinipi の変更の後の `pnpm run check` で出なかったとある。この change でも、テストの出力に出ないことを確かめてから消す。

## Risks / Trade-offs

- [接続を切らずに応答しないサーバ] → 接続の段階 (サーバのログイン・ワークスペースのログイン) にはタイムアウトが無く、接続中のまま残る (今もそう)。
  自動の再接続 (backlog の [4]) と一緒に決める。backlog のその項目に書き足す
- [`syncFailed` の失敗の中身] → ally が抜けたときの失敗が、nomie の文言 (`the ally was removed`) から、中継サーバのスタックトレースの文字列に変わる
  (サーバの受け手が `e.stack` を文字列で返し、`getSender` のクライアントがそのまま投げる。境では名前が `Error`、message の先頭が `SessionEndedError:` で、サーバのファイルパスを含む。design-critic の 4 回目が走らせて確かめた)。
  自身の接続が終わったときは名前が `SessionEndedError` になるので、ally が抜けた場合と自身が切断した場合は、名前と message の文字列を比べないと見分けられない。
  画面はまだ使っていない。spec はこの中身を決めていない。relay の失敗の形は pinipi の backlog の「中継の途中で宛先のセッションが終わったときの失敗」にあり、画面で `syncFailed` を使うとき ([3] の 4) に扱いを決める
- [接続を保ったまま応答しないサーバ (作る関数)] → `createWorkspaceOnServer` にも上限の時間が無く、終わらない (今もそう。本体・境のどちらにも上限が無い)。
  作る関数は再接続しないので、自動の再接続とは別の項として backlog の [4] に書き、画面で作る操作を作るとき ([3] の 4) までに決める
- [古い版の中継サーバ] → `session-end-cleanup` より前の中継サーバにつなぐと、ally が抜けたときの取り寄せが上限の時間 (30 秒) まで止まる (収束は崩れない)。
  中継サーバを置くとき (backlog の [4]) に版を揃える。architecture.md の前提に書く
- [pinipi の relay の失敗の形が変わる] → pinipi の backlog は、宛先ごとの失敗を `responses` に入れる案を挙げている。その形になっても応答待ちは決着し、nomie の `request` は ally の結果が無いか失敗なら `failed` にする (今の処理)
- [段階の間の接続の終わりのテストが無い] → 応答の後・続きの前に接続が終わる順を決まって起こせないので、Decision 1 の分岐はテストで固定できない (コメントで理由を残す)。
  同じ隙間で `createWorkspaceOnServer` とテストの helper が `TypeError` で reject しうることも、テストで固定できない (Decision 2)
