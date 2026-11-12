# Proposal

## Why

operation は生成・consume できるが、端末間では「`expose` のあとに参加した ally へ、送りっぱなしで配る」ことしかできず、オフライン中の操作や取り逃した operation は他の端末に届かない。
architecture.md の判断 (UUID による冪等性、Lamport による順序、actor ごとのカウンタによる追いつき) はどれも未実装で、受信側の処理も無いため、複数の端末を同じ状態にできない。
プラグインの拡充や検索など、この先の機能はすべて端末間の同期を前提にするため、最優先で実装する (backlog の「operation 同期」)。

## What Changes

- operation のログを、ワークスペース DB に保存する。各 operation に UUIDv7 の ID、Lamport タイムスタンプ、生成した端末 (actor)、(プラグイン, actor) ごとの連番 (seq) を付ける
  - actorId はワークスペース DB に持たず、外から渡す (端末固有の情報をワークスペース DB に持たない方針のため)
- 手元の operator は、ログへの保存と consume を 1 つのトランザクションで行い、失敗したら全体をロールバックして配布しない。接続していなくても使える
- 受信した operation は、ID で重複を除いてから 1 件ずつ consume する。失敗したものは未適用としてログに残し、後で Lamport 順に再試行する
- **BREAKING** (プラグインの定義): consumer は第 1 引数に operation の付帯情報 (`{ id, lamport, actor }`) を受け取る。後勝ちの判定に使う、operation の順序の比較関数を用意する
- 端末間の同期を行う composition root (operationSync) を client-core に置く。接続・再接続はアプリが行い、operationSync はイベントに反応する
  - ally を検知したら、その ally に自分の summary (プラグインと actor ごとに、欠けずに持っている最大の seq) を渡して、持っていない operation を取り寄せる (双方向)。応答は Lamport 順で、上限ごとに分けて返す
  - 手元で生成した operation を、接続中の ally のうち、そのプラグインを導入している ally にだけ送る。ally のプラグインの一覧は、検知したときに問い合わせて接続中だけ持つ
  - 受信した operation の seq に欠番があれば、接続中の ally から 1 台ずつ取り寄せる
  - 導入していないプラグインの operation は、受信しても保存しない
- **BREAKING** (c2c の RPC): `getLatestOperatedDatetime` / `getOperationsAfter(plugin, datetime)` を廃止し、`getPluginNames` / `getOperationsAfter(request)` / `operate` に置き換える
- plugin-runtime は c2c communicator に依存しなくなる。client-web とテストのハーネスを新しい配線に合わせる (client-web の `usable.ts` が依存の解決に失敗して動かない問題もあわせて直す)

## Capabilities

### New Capabilities

- `operation-log`: operation の記録 (ID・Lamport・actor・seq の付与)、重複の除外、ログからの summary と差分の取得、受信した operation の適用と未適用の再試行
- `operation-sync`: 同じワークスペースの端末間での operation の配布と追いつき (ally の検知時の取り寄せ、リアルタイムの配布、送信側・受信側でのプラグインの絞り込み、欠番の検知)

### Modified Capabilities

- `plugin`: consumer が operation の付帯情報を受け取る。operation の順序の比較。`expose` した operator の振る舞い (トランザクション、オフラインでの利用、配布を operationSync に任せる)

## backlog の未決事項の決め方

対応する backlog の項目は「operation 同期」。未決事項は次のように決めた。

- 追いつき同期のプロトコル
  - actorId の単位: ワークスペース × 端末。ワークスペース DB には持たず、アプリが端末固有の保存先に持って渡す。ワークスペース DB を新しく作ったら actorId も新しくする (ログを失った状態で同じ actorId を使うと seq が重複するため)
  - 要求と応答の形: 要求は「自分のプラグインの一覧と summary」、応答は「持っていない operation (Lamport 順、上限つき) と、続きがあるか」
  - どの ally に問い合わせるか: `added` を検知した ally に、1 台ずつ順に問い合わせる (先の応答で得た分が次の要求に入るので重複が少ない)
  - 応答が欠けたとき: その回はあきらめ、次に ally を検知したときに取り直す。受信時に欠番に気付いたら、接続中の ally から取り寄せる
- 適用の順序と遅れて届いた operation: 届いた順に適用する (取り寄せの応答と再試行は Lamport 順)。後勝ちなどの判定はプラグインが行い、そのために consumer に Lamport と ID を渡す
- consume の失敗: 手元の operator は全体をロールバックして reject する。受信した operation は未適用としてログに残し、同期は止めずに後で再試行する
- 導入していないプラグインの絞り込み: 送信側で絞る (送信量を減らし、導入していないプラグインのデータを持たないため)。ally のプラグインの一覧は、こちらから問い合わせて接続中だけ持つ (受信ハンドラは送信元を知らないため、相手からの要求では知れない)。受信側でも念のため捨てる
- 接続のライフタイム・composition root: 接続と再接続はアプリが行う。operationSync は client-core に置き、c2c の `handle` と `addEventListener` の登録が再接続をまたいで有効であることを利用してイベントに反応する
- サーバの `relayedDatetime`: 使わない (順序は Lamport と UUID で決める。サーバの時刻は因果関係と関係が無い)

範囲外として backlog に残すもの: プラグインを後から導入したときの再取得とテーブルの作り直し、接続中のプラグインの一覧の変更、自動の再接続、最後の 1 件を取り逃したときの検知、端末固有の DB そのもの。

## Impact

- client-core
  - 追加: `operation-log.ts` (operationLog)、`operation-sync.ts` (operationSync)。`operation-synchronizer.ts` (ひな形) は削除する
  - 変更: `plugin-runtime.ts` (c2c への依存を外し、ログ・トランザクション・イベントを使う)、`plugin/definer/index.ts` と `plugin/type.ts` (consumer の付帯情報)、`plugin-manager.ts` (読み込んだプラグインの名前の一覧)、`communicator/interface.ts` (c2c の RPC)、ビルトインプラグイン (consumer の引数)
- client-web: `usable.ts` と `c2c-usable.ts` を、ワークスペースごとに 1 つの DI スコープにまとめる
- test: `helper/c2c.ts` と `helper/client-core.ts` を新しい配線に合わせる。`plugin-runtime.spec.ts` の受信側の配線は不要になる
- tsutil: UUIDv7 の生成を追加する
- pinipi: 変更しない
- 前提: トランザクションは接続全体にかかる (プラグインのリポジトリが基の store を使っていても、同じトランザクションに入る)。node-sqlite は満たしている。sqlite-wasm は作り直しで満たす
