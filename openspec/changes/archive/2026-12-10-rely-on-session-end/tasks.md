# Tasks

着手したときのコミット: `ce7736b` (変異テストの `--since` に渡す)

## 1. テストの helper と、接続が終わったときの振る舞いを固定するテスト

ここのテストは、今のコードでも通る (振る舞いを先に固定してから、2 と 3 で書き換える)。

- [x] 1.1 `test/src/helper/terminal.ts` に、WebSocket の握手だけを受け付け、最初のデータを受けたら socket を壊すサーバを置く (design の Decision 5。`node:http` の upgrade、0 番に bind して得たポートで URL を作る。止める関数を返す)。
      `CLAUDE.md` の test の helper の説明と、ポートの規約の項に、このサーバは OS にポートを選ばせることを書く。確認: 1.2 と 1.3 のテストがこのサーバで通る
- [x] 1.2 `test/src/client-core/workspace.spec.ts` の「接続の状態」に、spec のシナリオ「サーバのログインに応答する前にサーバが接続を切る」のテストを足す (失敗 (サーバのログイン) になる)。
      確認: `pnpm run test` と `pnpm run test:yield` で通る
- [x] 1.3 同じファイルの「サーバにワークスペースを作る」に、同じ名前のシナリオのテストを足す (reject し、`WorkspaceExistsError` ではない)。確認: 1.2 と同じ
- [x] 1.4 `test/src/client-core/operation-sync.spec.ts` の「ally の検知時の取り寄せ」に、spec のシナリオ「応答を待っている間に自身の接続が終わる」のテストを足す
      (probe は最初の `getOperationsAfter` にだけ応答しない。B は既定の応答の上限で作る)。今の 2 つのテスト (タイムアウト、ally が離れる) が spec の「応答しない ally」「応答を待っている ally が抜ける」に当たり、
      後者が既定の上限で端末を作っていることを確かめる。確認: `pnpm run test` と `pnpm run test:yield` で通る

## 2. 接続の状態のコメント (design の Decision 1)

- [x] 2.1 `workspace.ts` の `disconnect` のリスナのコメントを、Decision 1 の理由 (応答の後、次の段階に進む前に終わると、待っている要求が無く reject では知れない) と、この分岐を守るテストが無いことに直す。
      確認: 「reject しない」が `client-core/src` に残っていない (grep)

## 3. 取り寄せの応答待ち (`client-core/src/operation-sync.ts`、design の Decision 3)

- [x] 3.1 `test/src/client-core/operation-sync.spec.ts` に、spec のシナリオ「取り寄せの途中で自身が接続し直す」のテストを足す
      (テストが B の operationLog の `exclusive` を握ってから B を接続し、P からの取り寄せを summary の読み込みで止める。B を切断して再び接続してから放す。P が受けた取り寄せの要求の数を数える)。
      確認: 今のコードで落ちる (P が 2 回受ける。今は中断済みの signal で打ち切る前に要求を送っている) ことを見る
- [x] 3.2 応答待ちの打ち切りをタイムアウトだけにする (ally の AbortSignal で打ち切らない)。`disconnect` ですべての ally を外すリスナを消す。
      外れた ally に送らない確かめを、`request` の中の送る直前 (`c2c.connected` を確かめるのと同じ同期の区間) の 1 か所にし、外れていれば `failed` を出さずに止める。
      `fetchFrom` の先頭と `enqueueSend` の、外れたかの確かめを消す (版の違う ally の確かめは残す)。`Ally` の `abortController` のコメントを、外れた ally に送らないための印に直す。
      確認: `test/src/client-core/operation-sync.spec.ts` の全体 (3.1 と、タイムアウト・ally が離れる・自身の接続が終わるのテストを含む) が `pnpm run test` と `pnpm run test:yield` で通る
- [x] 3.3 1.3・1.4 と ally が離れるテストが、pinipi の reject に乗っていることを確かめる。兄弟の作業ツリーは変えない: 一時ディレクトリに nomie と pinipi を複製し (tsutil は symlink。`test/src/script/mutate.ts` と同じ並び)、
      複製の pinipi の `server/src/communicator/session.ts` の `end()` で `pending` を reject する行を外して、複製の nomie で `workspace.spec.ts` と `operation-sync.spec.ts` を走らせる。
      確認: 少なくとも 1.3・1.4・ally が離れるテストが落ち、1.2 は通る (Decision 1 の分岐による)。落ちたテストの一覧を完了の報告に書く。`git -C ../pinipi status --short` が着手前と同じ。
      結果: 落ちたのは 1.3・1.4・ally が離れるテストと、既存の「切断中に生成した operation を、再び接続したときに双方向に受け渡す」(切断の時点で応答を待つ要求があると、取り寄せの列が止まる。順による)。1.2 は通った

## 4. 記述

- [x] 4.1 `pnpm run test` と `pnpm run test:yield` の出力に `MaxListenersExceededWarning` が出ないことを確かめてから、`CLAUDE.md` のその項を消す。確認: `pnpm run test 2>&1 | grep -c MaxListenersExceededWarning` が 0
- [x] 4.2 `document/architecture.md` の「同期の追いつきの方針」の応答待ちの項を、Decision 3 に合わせて直す (pinipi が ally の離脱と自身の切断で応答待ちを終え、nomie はタイムアウトだけを足す)。
      前提 (pinipi の spec の名前と、中継サーバも `session-end-cleanup` 以降の版であること)・考え直す条件・守る仕組み (1.4 と ally が離れるテスト) を書く。確認: 「reject しないため」が `document/` に残っていない (grep)
- [x] 4.3 `document/backlog.md` を直す: 「次に作る順」の pinipi のセッションの後始末の段落から「nomie に残ること」を消し (済んだ)、1 の Worker の強制終了の項に、`createWorkspaceOnServer` の `SessionEndedError` も同じ失敗に写すことを足す (Decision 4)。
      [4] に、接続を保ったまま応答しないサーバの項を足す (開く側の接続の段階は接続中のまま残り、`createWorkspaceOnServer` は終わらない。作る関数は再接続しないので、自動の再接続とは別の項にする。design の Risks)。
      [4] の自動の再接続の項に、「タスクの境をまたいで接続のメンバを呼ぶコードを書く前に、案 C (pinipi の backlog) か案 X (この change の design の Decision 2) を決める」を足す。確認: 差分を読む
- [x] 4.4 pinipi の `document/backlog.md` の「既知の問題」に、接続中だけのメンバを communicator のプロパティに持つ問題を書く (design の Decision 2 の案 C。
      接続が終わるとメンバが消え、`await` の後に引くと型検査を通ったまま `TypeError` になる。方針の候補: `connect` が接続のメンバを返し、communicator には持たない)。
      pinipi の別のコミットにする。nomie の名前と概念を書かない。確認: `git -C ../pinipi diff` を読み、nomie の語が無い

## 5. 検証

- [x] 5.1 `pnpm run check` が通る
- [x] 5.2 `node test/src/script/mutate.ts --since ce7736b` を走らせ、生き残った変異ごとに、spec のシナリオに当たるならテストを足し、そうでなければ理由 (届かない防御、結果の変わらない変異) を完了の報告に書く
      結果: `fetchFrom` の先頭の `ally.incompatible` の確かめを外す変異が生き残った。spec の「版の違う ally」の「取り寄せない」に当たるので、
      シナリオ「版の違いを知った後の欠番の検知」とテストを足した。残りは `withTimeout` の `clearTimeout` の 2 件 (決着の後の reject と resolve は何もしないので、結果が変わらない。タイマーが上限の時間まで残るだけ)
- [x] 5.3 変えたファイルを `pnpm exec prettier --check` で確かめる

## Workflow follow-up

- `openspec-archive-change` で specs に反映し、コミットして `git land` する
