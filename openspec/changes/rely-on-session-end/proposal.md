# Proposal

## Why

pinipi の change `session-end-cleanup` (2026-12-09) で、接続が終わると、応答を待っている c2s の要求と c2c の呼び出しが `SessionEndedError` で reject されるようになった。
中継の宛先が応答の前に抜けたときも、`relay` はエラーで終わる (pinipi の spec の client-communicator「接続の終わりで応答待ちを reject する」、relay「中継時刻と応答の集約」)。
終わったセッションの受信も物理接続から外れ、nomie のテストで出ていた `MaxListenersExceededWarning` は出なくなった。

nomie には、pinipi が応答待ちを reject しないことを前提にした記述と処理が残っている。backlog の「次に作る順」の、pinipi のセッションの後始末の段落に挙げたもの:

- `CLAUDE.md` の `MaxListenersExceededWarning` の記述
- `architecture.md` の取り寄せの応答待ちの理由 (「pinipi は切断時に応答待ちを reject しないため」)
- `client-core/src/workspace.ts` の、pinipi が応答待ちを reject しないことを前提にした処理
- `createWorkspaceOnServer` の切断の扱い

backlog の段落は「1 (永続化) の前に、次の change で直す」としている。永続化は接続の状態と失敗の扱いに乗るので、その前に前提を今の pinipi に合わせる。

調べて分かったこと (backlog の記述と違う点):

- `workspace.ts` の接続の状態の機械が `disconnect` で接続中を失敗にする処理は、pinipi が reject するようになった今も要る。
  応答が届いてから次の段階に進むまでの間に接続が終わると、待っている要求が無いので、reject では知れない (接続済みのまま残る)。古いのはコメントの理由だけ
- 同じ前提の処理が `operation-sync.ts` にもある (取り寄せの応答待ちを、ally の `removed` と自身の `disconnect` で nomie が自分で打ち切る)。pinipi の保証と二重になった
- `createWorkspaceOnServer` は、途中で接続が終わると、今は reject する (pinipi の reject による)。ただし、段階の間で終わると `TypeError` になる (起きうるのは 1 つ目の項と同じ隙間だけで、起こりうるかは確かめていない)
  (接続が終わると pinipi が接続中だけのメンバを communicator から消すので、`await` の後に communicator から引くと undefined)。どちらも spec とテストが無い。
  テストの helper (`test/src/helper/c2c.ts`) の接続も同じ書き方をしている

## What Changes

- ワークスペースのハンドルの接続の状態: 接続中に接続が終わったら、その段階の失敗になる (接続中のまま残らない) ことを spec に書き、テストで固定する。
  `disconnect` で失敗にする処理は残し、コメントの理由を直す
- サーバにワークスペースを作る関数: 途中で接続が終わったら reject する (待ち続けない) ことを spec に書き、テストで固定する。
  作る要求の応答の前に終わったときは、作られたかどうか分からないことを spec に書く
- 接続中だけのメンバを `await` の後に communicator から引く書き方 (段階の間で終わると `TypeError`) は、この change では変えない (2026-12-09 にユーザーが決めた。design の Decision 2)。
  pinipi の `document/backlog.md` に、`connect` が接続のメンバを返す形 (終わった接続のメンバを型の上で引けなくする) を汎用の問題として書き、
  nomie の backlog の自動の再接続の項に、タスクの境をまたいで接続のメンバを呼ぶコードを書く前に決めることとして書く
- 同期の取り寄せ: 応答を待っている ally が抜けたとき・自身の接続が終わったとき・応答が上限の時間内に無いときに、その ally からの取り寄せをやめて次に進むことを spec に書く。
  抜けたときと自身の接続の終わりの打ち切りは pinipi に任せ、nomie はタイムアウトだけを持つ (二重の打ち切りを消す)。
  自身の接続が終わる前に始めた取り寄せは、続きの要求を送らない (今は送ってから打ち切っている)
- テストの helper: 接続を受け付けてから、最初の要求で接続を切るサーバ (サーバが要求の途中で落ちる場合を作る)
- `CLAUDE.md` の `MaxListenersExceededWarning` の記述を消す。`architecture.md` の取り寄せの応答待ちの記述と、backlog の段落を直す

「結果が分からない」失敗を種類として画面に渡すこと (`SessionEndedError` を写す種類) は、この change では作らない。
backlog の「次に作る順」の 1 で、Worker の強制終了の検出と一緒に決める (backlog にそう書いてある)。`createWorkspaceOnServer` もそこで写す箇所に加える。

## Capabilities

### New Capabilities

(無い)

### Modified Capabilities

- `workspace-handle`: 「接続の状態」に、接続中に接続が終わった場合を足す。「サーバにワークスペースを作る」に、途中で接続が終わった場合を足す
- `operation-sync`: 「ally の検知時の取り寄せ」に、応答待ちを打ち切って次の ally に進む条件 (ally が抜けた・自身の接続が終わった・タイムアウト) を足す。自身の接続が終わる前に始めた取り寄せは、続きの要求を送らないことを足す。
  「版の違う ally」に、版の違いを知った後の欠番の検知でも取り寄せないシナリオを足す (要件は変えない。実装の変異テストで、守るテストが無いと分かった)

## Impact

- `client-core/src/workspace.ts` (コメント)、`client-core/src/operation-sync.ts` (打ち切りをタイムアウトだけにする、外れた ally の確かめを送る直前の 1 か所にする)
- `test/src/helper/terminal.ts` (最初の要求で接続を切るサーバ)、`test/src/client-core/workspace.spec.ts`、`test/src/client-core/operation-sync.spec.ts`
- `CLAUDE.md`、`document/architecture.md`、`document/backlog.md`
- pinipi の `document/backlog.md` (別のコミット)
- 公開面・通信の形式・保存する形式は変わらない。`syncFailed` の event の失敗は、ally が抜けたときに、nomie の文言 (`the ally was removed`) から、中継サーバのスタックトレースの文字列
  (名前は `Error`、message の先頭が `SessionEndedError:` で、サーバのファイルパスを含む) に変わる (design の Risks)
