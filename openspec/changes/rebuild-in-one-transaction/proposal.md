# Proposal

## Why

プラグインの作り直し (ログの replay) が遅く、終わるまで、その端末のどのワークスペースも使えない。
web 版の保存先 (OPFS) で、message の operation 1000 件の作り直しに 110 秒かかった (2026-12-24、開発用のコンテナ。過去の記録は 61〜62 秒で、日によって違う)。
表の定義か type の版が変わるたびに 1 回起きるので、使い始めて operation が数千件になると、更新のたびに数分待つことになる。

backlog [4] の「作り直しの速さ」に当たる。そこで「未確認」としていた原因は測って確かめた: 時間の 9 割近くは OPFS への細かい書き込みで、
1 件ずつ確定するために、同じページと journal を 1 件ごとに書き直していた (design の Context)。

## What Changes

- 作り直しの replay (手順 2〜4) を 1 つのトランザクションで行い、operation ごとに SAVEPOINT で包む。
  1000 件が 110 秒から約 3 秒になる (短い本文。長い本文では約 5 秒。試作で測った)
- 作り直しが途中で失敗したら、作り直しを始めた直後の状態に戻る (今は、途中まで consume した表と状態が残る)
- `broken` の通知は、作り直しを確定した後にまとめて出す (今は 1 件ごと)
- operation の状態が変わらないときは、ログの行を書かない (待ったままの operation を試し直すたびの書き込みを無くす)

consume の結果の分け方 (applied / ignored / waiting / broken)、作り直した結果、保存するデータの形式は変えない。

## backlog の案をどう決めたか

- 「1 つのトランザクションの中で operation ごとに SAVEPOINT を使う」: 採る
- 「作り直しを開く処理の外に出して、待っている間の読み出しを待たせる」: 採らない (design の Decision 4)
- 「実際の端末で測って決める」: 実際の端末では測っていない。遅い原因が書き込みの回数で、どの端末でも減るので、先に進める

## Capabilities

### New Capabilities

(なし)

### Modified Capabilities

- `table-rebuild`: 作り直しの手順 2〜4 を 1 つのトランザクションで行うこと、途中の失敗と `broken` の通知の時点

## Impact

- `client-core/src/operation-log.ts` (`writer.transaction` が SAVEPOINT の口を渡す、`setStatus`)、`client-core/src/plugin-runtime.ts` (`rebuild`・`apply`)
- `test/src/client-core/plugin-runtime.spec.ts`
- client-web・pinipi・tsutil・operation の形式・表の定義は変わらない
