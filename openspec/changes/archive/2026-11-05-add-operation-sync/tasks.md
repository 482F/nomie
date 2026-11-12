# Tasks

## 1. UUIDv7 の生成 (tsutil)

- [x] 1.1 `tsutil/src/id/uuidv7.ts` に UUIDv7 の生成を追加し、`uuidv7.spec.ts` で形式 (version 7 と variant のビット) と、異なるミリ秒に生成した値の文字列の比較が時刻の順になることを確かめる。tsutil で `pnpm run check` が通ることを確認して、tsutil に `[feat]` でコミットする

## 2. operation の付帯情報と consumer (plugin)

- [x] 2.1 `client-core/src/plugin/type.ts` に `OperationMeta` (`id` / `lamport` / `actor`) と `StampedOperation` (+ `seq`) を、`client-core/src/operation-order.ts` に `compareOperations` (lamport → id) を追加し、`test/src/client-core/operation-order.spec.ts` で、lamport の比較、lamport が等しいときの id による比較、引数を入れ替えたときに結果が反転することを確かめる
- [x] 2.2 definer で、consumer が第 1 引数に付帯情報を受け取り、`rawOperation` の body の型が consumer の引数から第 1 引数を除いたものになるようにし、`plugin.consume` が付帯情報つきの operation を受け取るようにする。`test/src/client-core/plugin/definer.spec.ts` で、consumer が `{ id, lamport, actor }` を受け取ること、body に付帯情報が入らないこと、body の型の誤りが `@ts-expect-error` で型エラーになることを確かめる
- [x] 2.3 ビルトインの tag / searchable の consumer が第 1 引数を受け取るようにし、`test/src/helper/client-core.ts` の `consume` が仮の付帯情報 (ランダムな id、増えていく lamport) を付けて consume するようにする。`pnpm run test` で既存の `tag.spec.ts` が通ることを確かめる

## 3. operation のログ (operationLog)

- [x] 3.1 `client-core/src/operation-log.ts` に operationLog を追加する (sqlStore に依存し、初期化の引数で `actorId` と差分の上限を受け取る。`operations` テーブル、処理を直列にする `exclusive`)。`test/src/client-core/operation-log.spec.ts` で、`exclusive` に渡した処理が並行に呼んでも順に実行されることを確かめる
- [x] 3.2 手元の operation に付帯情報を付けて記録する処理 (UUIDv7、ログの最大値 + 1 の lamport、(plugin, 自分) ごとの seq) を実装し、spec の「operation の付帯情報」「actorId は外から渡す」「Lamport タイムスタンプ」のシナリオをテストで確かめる
- [x] 3.3 受信した operation の記録 (id による重複の除外、読み込んでいないプラグインの除外、未適用での記録、適用済みにする処理、未適用の一覧を lamport → id の順に返す処理) を実装し、テストで確かめる
- [x] 3.4 summary (欠けずに続く seq の最大値) と差分 (相手のプラグインとの共通部分、欠けずに持っている範囲だけ、lamport → id の順、上限と続きの有無) を実装し、spec の「summary」「summary との差分」のシナリオ (欠番、差分、相手が導入していないプラグイン、上限を超える場合に summary を進めて続きを得られること) をテストで確かめる

## 4. 実行と適用 (pluginManager / pluginRuntime)

- [x] 4.1 pluginManager に、読み込んだプラグインの名前の一覧を返す処理を追加し、`getPlugins` のあとで一覧に含まれることをテストで確かめる
- [x] 4.2 pluginRuntime の依存を pluginManager と operationLog にし (c2c への依存を外す)、公開した operator が `exclusive` の中のトランザクションで記録と consume を行い、成功したら `operated` を発行するようにする。`test/src/client-core/plugin-runtime.spec.ts` で、2 つ目の consume が失敗したときにテーブルにもログにも残らず reject し `operated` が発行されないこと、接続していなくても operator が成功すること、`operated` の operation が付帯情報を持つことを確かめる (この時点で、中継サーバを使う既存のテストは 5.3 で書き直すまで一時的に外してよい)
- [x] 4.3 受信した operation の適用 (1 件ずつのトランザクション、失敗したら未適用のまま `consumeFailed` を発行、1 件以上を適用できたら未適用のものを再試行) と `retryUnapplied()` を実装し、spec の「受信した operation の適用」「未適用の operation の再試行」「重複の除外」「導入していないプラグインの operation を保存しない」のシナリオをテストで確かめる (参照先が後から届く場合は、前提のレコードが無いと失敗するテスト用のプラグインで再現する)

## 5. 端末間の同期 (operationSync)

- [x] 5.1 `client-core/src/communicator/interface.ts` の c2c の RPC を `getPluginNames` / `getOperationsAfter(request)` / `operate` に置き換え、`pnpm run type-check` で、旧メソッドの利用が残っていないことを確かめる
- [x] 5.2 `client-core/src/operation-sync.ts` に operationSync を実装する (`handle` の登録、ally ごとのプラグインの一覧の Promise、取り寄せの列 (`removed` / 自身の切断 / タイムアウトで打ち切り)、ally ごとの送信の列と絞り込み、欠番の検知)。`client-core/src/operation-synchronizer.ts` を削除する。`pnpm run type-check` と `pnpm run lint` で確かめる
- [x] 5.3 `test/src/helper/c2c.ts` の端末を、operationLog (端末ごとの actorId、小さくできる差分の上限)・pluginRuntime・operationSync を持つ配線にし、プラグインを読み込んでから接続するようにする。`plugin-runtime.spec.ts` の受信側の配線 (`joinAsReceiver`) を外して既存の配布のテストを書き直し、nomie の `CLAUDE.md` のハーネスの説明を更新する。`pnpm run test` で確かめる
- [x] 5.4 `test/src/client-core/operation-sync.spec.ts` (ポート 48701) で、spec の operation-sync のシナリオ (再接続後の同期、先に接続していた ally への配布、導入していないプラグインの operation を送らない、一覧の応答の前に生成した operation、オフライン中の operation の双方向の受け渡し、後から参加した端末、上限を超える量の取り寄せ、欠番の検知、同じ operation が複数の経路で届く) を確かめる。欠番は、同じワークスペースに参加したテスト用の c2c communicator から seq の飛んだ operation を `operate` で送って再現する。`pnpm run test` を 10 回続けて実行し、すべて通ることを確かめる

## 6. client-web の配線

- [x] 6.1 `client-web/src/usable.ts` と `c2c-usable.ts` を、sqlStore / pluginManager / operationLog / pluginRuntime / c2cCommunicator / operationSync を持つ 1 つの DI スコープにまとめ、プラグインを読み込んでから画面の操作で接続するようにする。`pnpm run type-check` と `pnpm --filter @nomie/client-web run build` が通ることを確かめ、`pnpm --filter @nomie/client-web run dev` で開いた画面のコンソールに `injection error` が出ないことを確認する (ブラウザでの確認はユーザーに依頼してよい)

## 7. ドキュメントと全体の確認

- [x] 7.1 `document/architecture.md` を更新する: 「operation ベースの CRDT」「operation の識別と冪等性」「順序」「履歴の保持と新規参加」「導入していないプラグインの operation はやりとりしない」「同期の追いつきの方針」の状態を実装済みにし、Lamport の求め方 (ログの最大値から求める)、送信側での絞り込みの方法、受信した operation の失敗時の扱い、`relayedDatetime` を使わないこと、新しい判断「端末固有の情報をワークスペース DB に持たない」(actorId を外から渡す、ワークスペース DB を作り直したら actorId も作り直す、端末固有の保存先を複製しない) を書く。`grep -n "状態" document/architecture.md` で各判断の状態が実装に合っていることを確かめる
- [x] 7.2 `document/backlog.md` を更新する: 「operation 同期」の項目を消し、範囲外とした事項 (プラグインを後から導入したときの扱い、接続中のプラグインの一覧の変更、自動の再接続、最後の 1 件の取り逃し、直らない consume の失敗の画面での扱いと再試行の間引き) を適切な節に移す。client-web の `injection error` の項目を消し、「設定管理」に端末固有の保存先 (actorId、ワークスペースの一覧、どのユーザとして読むか) を反映する。`grep -n "operation 同期" document/backlog.md` で古い記述が残っていないことを確かめる
- [x] 7.3 nomie で `pnpm run check`、tsutil で `pnpm run check` が通ること、変更したファイルに `pnpm exec prettier --check` が通ることを確かめる

## Workflow follow-up

- 実装と確認が済んだら `openspec-archive-change` で specs に反映し、nomie に `[feat]` などの接頭辞でコミットする (コミットの作者は `482F <482F.git.mail@482f.net>`)
