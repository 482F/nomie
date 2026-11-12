# Design

## Context

動機は proposal.md の Why を、要件は specs/ (operation-log / operation-sync / plugin) を参照。ここでは実装の形と、その理由を書く。

現状の制約:

- plugin-runtime は c2c communicator に依存し、`expose` の中で ally を記録して `operate` を送りっぱなしにしている。受信側の配線は client-core に無い
- pinipi の communicator は、1 インスタンスが同時に 1 本の接続を持ち、`handle` と `addEventListener` の登録は再接続をまたいで有効
- c2c の受信ハンドラの ctx は `{ relayedDateTime }` だけで、送信元の ally は分からない (`pinipi/client/src/communicator/interface.ts` の `relayed` の処理)。こちらから送った要求の応答は ally ごとに分かれて返る
- pinipi は、切断時に応答待ちの要求を reject しない (`pinipi/document/backlog.md`)
- sql-store の node-sqlite 実装は 1 本の接続で `BEGIN` / `COMMIT` するので、トランザクションは接続全体にかかる。入れ子のトランザクションはエラーになる
- プラグインのリポジトリは、生成時に受け取った基の store を使い続ける (トランザクション用の store を受け取れない)
- sqlite の外部キーの制約が有効

## Goals / Non-Goals

**Goals:**

- 同期の処理 (operationSync) とログ (operationLog) と consume (pluginRuntime) を、循環の無い一方向の依存で分ける
- どの順に operation が届いても、同じプラグインを読み込んだ端末どうしで、ログが同じ集合に収束する
- 手元の operator の失敗で、手元だけ状態がずれることを無くす

**Non-Goals:**

- プラグインを後から導入したときの再取得、接続中のプラグインの一覧の変更、自動の再接続 (backlog に残す)
- 端末固有の DB そのもの。この change では actorId を外から受け取るところまでにする
- 悪意のある ally への対策 (actor や seq の偽装)。ユーザ認証が無い現状では扱わない
- operation のグループ (1 回の operator の呼び出しで生成したもの) を受信側でまとめて適用すること。operation は 1 件ずつ独立に扱う

## Decisions

### 1. モジュールの構成と依存

```
 アプリ (Vue / test)  -- connect / loginServer / loginWorkspace / 再接続
        |
  operationSync  ------------------> c2cCommunicator (pinipi)
     |   |   \
     |   |    +--> pluginManager (読み込んだプラグインの名前)
     |   v
     |  operationLog --> sqlStore      ログの保存・付帯情報の付与・summary・差分・直列化
     v       ^
  pluginRuntime ----+                  expose / 受信した operation の適用 / 再試行 / event
     |
  pluginManager
```

- operationLog (`client-core/src/operation-log.ts`): ログのテーブル、付帯情報の付与、summary と差分の計算、DB への処理の直列化
- pluginRuntime: operator の実行 (記録 + consume のトランザクション)、受信した operation の適用と再試行。`operated` (手元で operation を作った) と `consumeFailed` の event を発行する
- operationSync (`client-core/src/operation-sync.ts`): c2c の `handle` の登録、ally の追跡、配布と取り寄せ。pluginRuntime の `operated` を受けて配布する
- 既存のひな形 `operation-synchronizer.ts` は削除する

代替案:

- operationSync を pluginRuntime の依存にする: 受信時に consume を呼ぶため循環する。event で逆向きに知らせる形にした
- 配線を client-web (Vue の composable) に置く: Vue に依存し、テストのハーネスと同じ配線を二重に書くことになる

### 2. 端末固有の情報をワークスペース DB に持たない

ワークスペース DB には、同期すれば (同じプラグインを読み込んだ) 全端末で同一になる情報だけを持つ方針とする。端末固有の情報は、別の端末固有の保存先に持つ。

- actorId は operationLog の初期化の引数で受け取る (`scope.init(initOperationLog, { actorId })`)。保存はアプリが行う
- アプリは、ワークスペース DB を新しく作ったら actorId も新しく作る。自身の `seq` はログの最大値から求めるので、ログを失ったまま同じ actorId を使うと、配布済みの operation と `seq` が重複するため
- テストのハーネスは端末ごとに `crypto.randomUUID()` を渡す。client-web はメモリ上の DB なので、読み込みのたびに新しく作る (上の規則に合う)
- 未適用の印は、ワークスペース DB のログに持つ。これは「どの端末か」の情報ではなく、そのワークスペース DB のテーブルがログをどこまで反映しているかを表す状態で、consume と同じトランザクションで更新する必要があるため。全端末ですべて適用できれば、印も同一になる

代替案: actorId をワークスペース DB の設定用テーブルに持つ。ログと寿命が一致して扱いは簡単だが、方針に反し、DB ファイルを他の端末に複製したときに actorId が重複する。

### 3. ログのテーブル

`operations`: `id` (UUIDv7、一意)、`actor`、`seq`、`lamport`、`plugin`、`type`、`body` (JSON の文字列)、`applied` (真偽値)。(`plugin`, `actor`, `seq`) を一意にする。

- summary は、このテーブルから (`plugin`, `actor`) ごとに「1 から欠けずに続く `seq` の最大値」を SQL で求める (`seq + 1` の行が無い最小の `seq`。`seq` 1 が無ければ 0)
- 遅くなったら、(`plugin`, `actor`) ごとの値を持つ索引用のテーブルを足す (ログから再計算できる派生の情報なので、方針 2 に反しない)

### 4. Lamport と seq の求め方

- 手元で生成する operation の `lamport` は「ログにある `lamport` の最大値 + 1」とし、1 回の呼び出しで生成した operation には、生成した順に +1 ずつ付ける
- 受信したときに別のカウンタを更新する代わりに、受信した operation がログに入ることで次の値が大きくなる。architecture.md の「受け取ったら `max(自分, 受け取った値) + 1`」と同じ順序の性質を持ち、保持する状態が増えない
- 自身の `seq` は「ログにある (`plugin`, 自分の actor) の `seq` の最大値 + 1」
- UUIDv7 の生成は tsutil に追加する (`@my/util/id/uuidv7.ts`)。tie-break に使うので、同じミリ秒の中での単調性は求めない

### 5. 直列化とトランザクション

operationLog は、ログに触る処理 (手元の operator の記録と consume、受信した operation の適用、再試行、summary と差分の計算) を 1 本の列で順に実行する (`exclusive`)。

- トランザクションは接続全体にかかるので、並行して走らせると、別の consume の書き込みが同じトランザクションに入る
- 差分の計算もこの列に入れる。トランザクションの途中の (後でロールバックされるかもしれない) operation を他の端末に返すと、その `seq` が後で別の operation に使われ、端末間で食い違うため
- 手元の operator: `exclusive` の中で、トランザクションを開き、付帯情報を付けて `applied` でログに記録し、各 operation を順に consume する。失敗したらロールバックして reject する。成功したら、コミットのあとで `operated` を発行する
- operator の関数 (operation の生成) と、プラグインの `core` による画面からの読み出しは列に入れない。読み出しがトランザクションの途中の状態を見ることはあるが、画面の表示だけなので許容する

### 6. 受信した operation の適用 (冪等性・順序・失敗)

- 冪等性: `id` が既にログにあるものは捨てる。読み込んでいないプラグインのものも捨てる
- 新しいものを、受け取った順に `applied = false` でログに記録してから、1 件ずつ「consume + `applied = true`」をトランザクションで行う。失敗したらそのトランザクションをロールバックし、`consumeFailed` を発行して次へ進む
- 受け取った順に適用し、届いたあとで並べ直さない。別々の actor の operation は Lamport の順には届かないので、プラグインは順不同に耐える必要があり、並べ直しても保証にはならない
- 再試行: 1 回の受信で 1 件以上を適用できたら、未適用のものを (`lamport`, `id`) の順に 1 回ずつ再試行する。参照先が後から届いたことによる失敗は、これで解消する。アプリは起動時などに `retryUnapplied()` で明示的に再試行できる

### 7. 競合の解決と consumer の付帯情報

- 競合の解決はプラグインが決める (architecture.md)。consumer の第 1 引数で `{ id, lamport, actor }` を受け取り、後勝ちにするなら、レコードに最後に書いた operation の (`lamport`, `id`) を持ち、比較の関数 (`compareOperations`) で新しい場合だけ上書きする
- 定義の型: `rawOperation` が返す body の型は、consumer の引数から第 1 引数を除いたもの
- ビルトインの tag / searchable は、作成のたびに新しい ID を使うので競合しない。第 1 引数を受け取るように変えるだけで、後勝ちにはしない
- 代替案: `this` で渡す。既存の consumer を変えずに済むが、見えにくく、アロー関数で使えない

### 8. c2c の RPC と流れ

```ts
getPluginNames: () => string[]
getOperationsAfter: (request: { plugins: string[]; summary: Summary }) =>
  { operations: StampedOperation[]; hasMore: boolean }
operate: (operations: StampedOperation[]) => null
// Summary = { [plugin: string]: { [actor: string]: number } }
```

```
 A が X を検知 (added)
   (a) A --> X: getPluginNames()         --> allies[X].plugins (Promise) に保持
   (b) 取り寄せの列に X を入れる:
       A --> X: getOperationsAfter({ plugins: A の一覧, summary: A の summary })
       A <-- X: { operations, hasMore }  --> 適用。hasMore なら summary を計算し直して繰り返す
   X も A を検知して、同じことを行う (双方向)

 A で operator を呼ぶ --> 記録 + consume --> operated
   接続中の各 ally について: plugins の Promise を待つ --> そのプラグインの分だけ抜き出す
   --> ally ごとの送信の列で operate(operations)

 X が operate を受け取る --> 適用 --> 欠番があれば、接続中の全 ally を取り寄せの列に入れる
```

- 差分の応答は、応答する側が欠けずに持っている範囲だけから、(`lamport`, `id`) の順に上限まで返す。ある actor の operation は `seq` の順に `lamport` も大きくなるので、各ページの先頭は要求した側の summary の続きになり、繰り返すたびに summary が必ず進む (無限に繰り返さない)
- 上限は operationLog の初期化の引数で変えられるようにする (既定 500。テストでは小さくする)
- 送信の失敗は記録するだけで、再送しない (取り逃しは、欠番の検知か次の接続で取り戻す)

### 9. 送信側での絞り込みと、取りこぼしが無いこと

ally のプラグインの一覧は、こちらから問い合わせる (`getPluginNames`)。応答は ally ごとに返るので、送信元が分からない受信ハンドラの制約に当たらない。

- 一覧は `added` で問い合わせを始めて Promise として持ち、`removed` で捨てる。operator ごとに問い合わせる案は、配布のたびに往復が 1 回増えるので採らない (接続中は一覧が変わらない前提)
- 取りこぼしが無いこと: X の取り寄せの要求は、A が X の `added` を受け取ったあとに届く (同じ WebSocket で、サーバは先に `updateClients` を送る)。A の operation は、要求の処理 (直列の列の中) より前にコミットされていれば差分の応答に入り、後なら `added` のあとなので配布の対象になる
- ally ごとの送信は列にして順に送る。並行して送ると届く順が入れ替わり、偽の欠番による取り寄せが起きるため
- 受信側でも、読み込んでいないプラグインの operation は捨てる (決定 6)

### 10. 取り寄せの列と打ち切り

- 取り寄せは 1 本の列で 1 台ずつ行う。先の取り寄せで得たものは次の要求の summary に入るので、新しい端末が全員から全履歴を受け取ることを避けられる。列に同じ ally が既にあれば重ねない
- 応答待ちは、その ally の `removed`、自身の接続の終了 (`hac` の中断)、タイムアウトのいずれかで打ち切る。pinipi は切断時に応答待ちを reject しないので、打ち切らないと列が止まる
- 欠番の検知: `operate` で受け取った operation の `seq` が、記録後の summary の値より大きければ欠番とみなし、接続中の全 ally を列に入れる。取り寄せの途中で届いた operation による偽の欠番もありうるが、余分な取り寄せが起きるだけで、結果は変わらない

### 11. client-web の配線

`usable.ts` と `c2c-usable.ts` が別々に作っている DI スコープを、ワークスペースごとに 1 つにまとめる。スコープは sqlStore / pluginManager / operationLog / pluginRuntime / c2cCommunicator / operationSync を持ち、プラグインを読み込んでから、画面の操作で接続する。画面は動作確認用のままとし、見た目は変えない。

## Risks / Trade-offs

- [summary の計算が、ログの件数に比例して遅くなる] → 索引を張り、必要になったら索引用のテーブルを足す (決定 3)
- [新しい端末への全履歴の送信が大きい] → 上限ごとに分け、1 台ずつ取り寄せる。量そのものは architecture.md で許容済み
- [最後の 1 件を取り逃すと、次の接続まで気付けない] → 送信の失敗時の再送や、定期的な取り寄せは backlog に残す
- [直らない consume の失敗は、受信のたびに再試行され、`consumeFailed` が繰り返し発行される] → 再試行は 1 件以上を適用できたときだけに限る。画面での扱いと、再試行の間引きは backlog に残す
- [端末固有の保存先を他の端末に複製すると actorId が重複し、seq が食い違う] → actorId は複製しない前提とし、architecture.md に書く
- [受信側では、1 回の operator の呼び出しで生成した operation の一部だけを持つことがある (絞り込みやページの区切り)] → operation は独立に扱う設計なので許容する。前提が欠ける場合は未適用と再試行で扱う
- [トランザクションが接続全体にかかることに依存している] → sqlite-wasm の作り直しの要件として tsutil の backlog に書く

## Migration Plan

保存されたデータは無い (テストと client-web はメモリ上の DB) ので、移行は不要。c2c の RPC の形が変わるが、公開された端末は無い。
元に戻すときは、この change のコミットを revert する。

## Open Questions

- 差分の応答の上限 (既定 500) と、応答待ちのタイムアウトの値。実装時に決め、テストで小さい値を使えるようにしておく
