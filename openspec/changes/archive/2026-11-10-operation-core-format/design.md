# Design

## Context

動機は proposal.md の Why を参照。この change は change `operation-body-schema` (以下 change 1) の実装の後に実装する。
change 1 の後の状態を前提にする: tsutil の DSL (`src/json/schema.ts`。関数名は change 1 の design の D1 で仮)、プラグインの `.schema` と
`Plugin['schema']`、consume の前の body の検査 (m1)、形式の固定 (m2。`test/src/helper/format-lock.ts` と `UPDATE_FORMAT=1`)。

今のコードで、この change に関わる状態:

- 付帯情報は `OperationMeta` (`id` `lamport` `actor`) と `seq` だけ (`client-core/src/plugin/type.ts`)。ログの列も同じで、`fromRow` は決まった列だけを読む
- c2c の 3 つの RPC (`client-core/src/communicator/interface.ts`) は、要求と応答をそのまま型で宣言しているだけで、受信した値を検査しない。
  `getPluginNames` の応答は名前の配列、`operate` の引数は operation の配列で、どちらも版を持てる場所が無い
- 受信した operation は `applyReceived` が 1 つのトランザクションで記録する (`client-core/src/plugin-runtime.ts`)。不正な値で SQL が失敗すると受信分の全件がロールバックされ、受け取るたびに繰り返す
- `recordReceived` は `ON CONFLICT DO NOTHING` で、`id` の重複と (`plugin`, `actor`, `seq`) の重なりを区別せずに黙って捨てる (`client-core/src/operation-log.ts`)
- `operationLogI` のインスタンスは記録の関数 (`recordLocal` `recordReceived` `markApplied`) を持ち、依存に並べればどこからでも呼べる
- `getPlugins` は同じ名前のプラグインを上書きする (`client-core/src/plugin-manager.ts`)。プラグインの名前は DI で解決した後 (`define()` の結果) にしか分からない
- c2c の受信ハンドラは送信元の ally を知らない。こちらから送った要求の応答は ally ごとに返る (`../pinipi/openspec/specs/client-communicator`)
- c2c のメッセージは `Json<Uint8Array>` を運ぶ (`@my/util/data/binary-message-codec.ts`)。受信した値には、JSON に無い `Uint8Array` が入りうる

## Goals / Non-Goals

**Goals:**

- コアの形式 (付帯情報の項目と c2c のメッセージ) を 1 つのモジュールにスキーマで書き、型・検査・固定をそこから導く
- 受信した値を型のとおりと信じない。検査してから使い、不正なものは 1 件ずつ捨てて知らせる

**Non-Goals:**

- consume の結果の 4 分類 ([2])。新しすぎる版は、区別できるエラーで consume を失敗させるところまでで、再試行の仕方は今と同じ
- upcaster、版ごとの consumer、m3、コアの版を上げるときのログの変換 (最初に版を上げるとき)
- ログイン、ユーザの一覧、端末固有の保存先 ([3]、[4])。user の値の出所は関数で受け取るだけにする
- 版の違う ally を画面でどう知らせるか (`incompatibleAlly` を出すところまで)

## Decisions

### D1. コアの形式は `client-core/src/core-format.ts` に書き、型をスキーマから導く

`core-format.ts` に、コアの形式の版 (`coreFormatVersion = 1`)、外枠のスキーマ、c2c のメッセージのスキーマ、外枠の検査の関数を置く。

- 外枠: `object({ id: string(), plugin: string(), actor: string(), seq: integer(), lamport: integer(), type: string(), version: integer(), user: nullable(string()), body: jsonObject() })`
- メッセージ: `getPluginNames` の応答 `{ version, plugins: string[] }`、`getOperationsAfter` の要求 `{ version, plugins, summary }` と応答 `{ version, operations, hasMore }`、
  `operate` の要求 `{ version, operations }`。`operate` の応答は今と同じ `null` で、固定しない (中身を運ばないため)。`getPluginNames` は引数を持たない
- `StampedOperation` の型は外枠のスキーマから導き、`plugin/type.ts` はそれを re-export する。c2c の 3 つの RPC の型もメッセージのスキーマから導く (2 度書かない)
- 外枠の検査の関数は、スキーマの検査に、DSL で書けない検査を足したもの: `id` が小文字の UUIDv7 の形、`seq` `lamport` `version` が 1 以上。
  UUIDv7 の判定と時刻の取り出しは tsutil の `src/id/uuidv7.ts` に足す (関数名は仮で `isUuidv7` / `uuidv7Timestamp`)

比べた案: スキーマを c2c の interface と operation-log に分けて置く。版を上げるときに見る場所が分かれ、固定の単位 (コアの版) と揃わない。

### D2. body の位置はコア専用の型 `jsonObject` で書く

DSL の型は、プラグインの body のために「任意の JSON を持たない」と決めている。外枠の body は (plugin, type, 版) で形が決まり、外枠では検査できないので、
tsutil の DSL に `jsonObject()` を足す (spec の body-schema の「コア専用の型」)。

- 検査は再帰的に JSON の値だけであることを確かめる。`Uint8Array` を入れた body を、その版を知らない端末 (新しすぎる版) が `JSON.stringify` で保存すると、
  `{"0":...}` の形に変わって中継され、端末ごとに body が食い違うため
- プラグインの `.schema` に渡す型の作り手には含めない (change 1 の補完と型の作り手のシナリオは変わらない)。
  tsutil から直接 import して body に使われた場合に備え、`define()` が body のスキーマを辿って `jsonObject` があればエラーにする

比べた案: 外枠のスキーマから body を外し、body は手書きでオブジェクトか確かめる。固定ファイルに body の位置が載らず、body の形 (オブジェクトであること) の変化を m2 で検出できない。

### D3. summary は通信では配列にし、変換は operationSync で行う

取り寄せの要求の summary を `array(object({ plugin: string(), actor: string(), seq: integer() }))` で表す (ユーザー確認済み)。
ログの API (`getSummary` と `getOperationsAfter` の map の summary) は変えず、送るときに map から配列に、受け取ったときに配列から map にする変換を operationSync に置く。
受け取った配列に同じ (`plugin`, `actor`) が複数あれば、最も小さい `seq` を使う (多めに返すだけで、受け取った側が `id` で重複を除く)。

比べた案: DSL にコア専用の map の型を足す。変換は要らないが、型・検査・直列化と、プラグインの body で使わせない検査が 1 組増える。

### D4. 版の照合は operationSync で、メッセージの最上位の `version` を最初に見る

受信したメッセージは、(1) オブジェクトで最上位の `version` が `coreFormatVersion` と等しいか、(2) メッセージの形がスキーマに合うか、の順に見る。
(1) を先に見るのは、版の違うメッセージは形が違いうるので、形の検査の失敗と区別するため。`version` の位置は版をまたいで変えない (architecture.md)。

- こちらから送った要求の応答 (`getPluginNames`、`getOperationsAfter`) の版が違えば、その ally を版の違う ally にする:
  `Ally` に印を付け、`incompatibleAlly` (`{ allyId, version }`。`version` は受け取った値のまま、無ければ undefined) を接続の間に 1 回だけ出し、
  プラグインの一覧を undefined として扱う (今の作りで、送信の列が何も送らなくなる)。取り寄せは応答の版が違えばそこで止める
- 受信ハンドラは送信元を知らないので、要求の版が違えば中身を使わずに返す: `getOperationsAfter` は `{ version: coreFormatVersion, operations: [], hasMore: false }`、
  `operate` は記録せずに `null`。失敗の応答にしないのは、相手が `failed` ではなく、応答の版の違いとして気付けるようにするため。
  相手のことは、こちらが送る `getPluginNames` の応答で知る (検知した側とされた側の両方が問い合わせるので、どちらの端末も相手を版の違う ally と知る)
- 版が一致して形が合わないメッセージは、要求なら例外を投げて失敗の応答にし、応答なら今のやりとりの失敗 (`failed`) と同じに扱う
- 取り寄せは、プラグインの一覧の応答を待たずに始める (今と同じ)。版の違う ally には、取り寄せの応答の版で気付く
- 要求と応答の形の検査では、`operations` は配列であることだけを見て、要素は runtime が 1 件ずつ検査する (D5)。固定ファイルには要素のスキーマも含めたメッセージ全体を載せる

比べた案: ally を検知したときに 1 回だけ版を照合する。受信ハンドラは送信元を知らないので、照合済みの ally からの要求かを判別できない (architecture.md)。

### D5. 受信した operation の検査は runtime の `applyReceived` で行う

`applyReceived(operations: readonly unknown[])` が、記録の前に要素を 1 件ずつ外枠の検査 (D1) にかけ、不正なものは `invalidOperation`
(`{ operation: unknown, error: string }`。event 名は仮) を出して除く。通ったものだけを、今と同じく読み込んでいないプラグインの除外・重複の除外とともに記録する。

- 検査を runtime に置くのは、取り寄せの応答と配布の 2 つの経路が `applyReceived` に集まり、plugin-runtime.spec.ts から直接試せるため
- 欠番の検知 (operationSync の `receive`) は、受け取った値ではなく `applyReceived` が返す新しく記録した operation で行う (不正な値の `seq` で取り寄せを起こさない)。
  spec の「欠番の検知」は「記録したあとで、その `seq` が…」なので、振る舞いは変わらない

### D6. ログを書く手段は `takeWriter()` で 1 回だけ取り出す

`operationLogI` のインスタンスから `recordLocal` `recordReceived` `markApplied` `transaction` を外し、`takeWriter()` (仮) が返すオブジェクトに移す。
`takeWriter()` は 2 回目に例外を投げる。plugin-runtime は `adapt` の中で取り出す。インスタンスに残るのは `actorId` `exclusive` `getSummary` `getUnapplied` `getOperationsAfter`。

- runtime と同じ scope で他の処理が先に取り出すと、runtime の用意が例外で止まるので、どちらの順でも気付ける
- operation-log.spec.ts は runtime の無い scope でログを用意しているので、テストが取り出して今の検査をそのまま続けられる
- `recordReceived` は、記録できなかった operation について、同じ `id` がログにあれば重複として黙って捨て、無ければ (`plugin`, `actor`, `seq`) の重なりとして、
  ログにある operation の `id` と組にして返す。runtime がそれを `seqConflict` (`{ operation, existingId }`。event 名は仮) として出す

比べた案:

- 書く関数を plugin-runtime.ts の中に移す (モジュールの外から見えない)。`operations` テーブルの知識が 2 つのファイルに分かれ、ログ単体のテストを runtime 経由に書き直すことになる
- 書く関数を別の injectable にして、lint で import できるファイルを限る。仕組みが lint の設定に分かれ、DI の依存に並べれば取れることは変わらない

### D7. 付帯情報の付け方

- `version`: runtime の `operate` が、記録の前に operation ごとに `pluginManager.getPluginByName(plugin)?.schema[type]?.version` を引き、`recordLocal` に渡す。
  プラグインが無ければ今と同じ `plugin '<name>' is not loaded` のエラー、type が無ければエラーにし、どちらもトランザクションの外で reject する (何も記録しない)。
  operation の生成 (`operator`) は版を付けない。生成した operation の形 (`{ plugin, type, body }`) と change 1 の spec を変えずに済み、版の出所が読み込んだスキーマの 1 つになる
- `user`: `initOperationLog` に `currentUser?: () => string | null` (名前は仮) を足す。`recordLocal` は呼び出しごとに 1 回だけ呼び、その呼び出しで記録するすべての operation に同じ値を付ける
  (1 回の operator の呼び出しが合成した operation の user が食い違わないように)
- ログの `operations` テーブルに `version INTEGER NOT NULL` と `user TEXT` (null を許す) を足し、`fromRow` で読む
- consumer の付帯情報は、definer の `consume` が `{ id, lamport, actor, user, time: uuidv7Timestamp(id) }` を作って渡す。
  `id` が UUIDv7 であることは、手元では生成で、受信では外枠の検査で保証されている

比べた案: user を runtime の setter (`setUser`) で受ける。ログインの状態を runtime にも複製することになり、端末の層 ([4]) の保存先と 2 か所になる。

### D8. 版の検査は definer の `consume` で行い、エラーの型で区別する

definer の `consume` は、m1 の前に `schema[type]` と `operation.version` を比べる。

- type が無いか、版がスキーマより大きい: 新しすぎることを表すエラー (`UnsupportedOperationError`、仮) を投げる。client-core から export し、[2] の分類 (broken) とテストが `instanceof` で見分ける。
  type が無い場合を同じエラーにするのは、m2 が type の削除を許さないので、知らない type は送った端末のプラグインが新しいことを意味するため
- 版がスキーマより小さい: 普通のエラー (`no upcaster for <plugin>.<type> version <n>`)。upcaster は最初に版を上げるときに作る
- 新しすぎる operation もログには未適用で残るので (今の `applyReceived` の作りのまま)、取り寄せの応答で他の端末に返る

### D9. 同じ名前のプラグインは `getPlugins` で検出する

名前は解決した後にしか分からないので、`registerPlugin` ではなく `getPlugins` で、`pluginsByName` に入れる前に、同じ名前で別のインスタンスがあれば例外を投げる。
同じインスタンスなら何もしない (依存として何度も解決されるため。DI の scope が同じ定義に同じインスタンスを返す)。

### D10. コアの固定ファイルは `client-core/src/core-format.json` に置く

`core-format.ts` の隣に置く (プラグインの固定ファイルが定義の隣にあるのと揃える)。
中身は `{ "<コアの版>": { "getPluginNames": { "response": … }, "getOperationsAfter": { "request": …, "response": … }, "operate": { "request": … } } }`。

- 検査と更新は change 1 の `test/src/helper/format-lock.ts` に足す。(type, 版) ごとの body と同じく「固定済みの版は等しいこと、今の版が固定されていること、今より大きい版が無いこと」を見る。
  更新は今の版が無いときだけ加える
- テストは `test/src/client-core/core-format.spec.ts` に、外枠の検査のテストと一緒に置く
- DSL の外の検査 (UUIDv7 の形、1 以上) は固定ファイルに載らない (Risks)

### operation と同期への影響

- 冪等性: `id` による重複の除外は変わらない。(`plugin`, `actor`, `seq`) の重なりは、捨てることは今と同じで、event を出すようになる。
  外枠の不正な operation は記録しないので summary が進まず、同じ値が再び届けば同じく捨てる (正しい端末は同じ検査をするので、不正な値を記録・中継しない)
- 順序 (Lamport と tie-break): 変わらない。`version` `user` `time` は順序に使わない。`time` は id の先頭から導くので、tie-break の `id` の比較と食い違わない
- 競合の解決: プラグインの consume が決めることは変わらない。consumer は付帯情報の `user` と `time` を使える (使うかはプラグインが決める)
- 未導入のプラグイン: 今と同じく記録しない。新しすぎる版と知らない type の operation は、読み込んだプラグインのものなので記録して未適用にし、中継する。
  未導入 (記録しない) と新しすぎる (記録して中継する) の扱いの違いは、architecture.md の「type ごとの版は保存・中継して broken にする」による
- 版の違う ally: 同期しない。その ally からしか届かない operation は届かない (architecture.md の代償)

## Risks / Trade-offs

- [DSL の外の検査 (UUIDv7 の形、1 以上) は固定ファイルに載らず、変えても m2 で検出されない] → `core-format.ts` の 1 つの関数にまとめ、条件ごとのテストを置く。条件を緩めるなら版を上げる、と関数のコメントに書く
- [`takeWriter()` は取り出す順に依存する] → runtime が `adapt` で必ず取り出すので、他が先に取れば runtime の用意が例外になり、後なら取り出した側が例外になる。どちらも起動時に分かる
- [新しすぎる operation は、何かを適用するたびに再試行されて失敗する] → [2] で broken に分類し、起動時だけ再試行にする。それまでは検査が軽いので許容する
- [`jsonObject` の再帰の検査は、受信した operation の body 全体を辿る] → body は小さい (大きい中身は blob にする)。m1 も辿るので 2 回になるが許容する
- [この change より前の端末とは同期しない] → 永続化した DB はまだ無く、試用はワークスペースを捨てる前提 (architecture.md の「使い始めと形式の変更」)
- [受信ハンドラは版の違う要求の送り主を名指せない] → 両方の端末が `getPluginNames` を問い合わせるので、それぞれが相手を `incompatibleAlly` で知らせる

## Migration Plan

1. change 1 を実装・archive する (この change の spec の差分は、change 1 が作る body-schema・format-lock の spec と、plugin の「定義と公開面の補完」を前提にする)
2. tsutil に UUIDv7 の判定と `jsonObject` を足し、tsutil・pinipi・nomie の `pnpm run check` を通す
3. nomie のコアの形式・ログ・runtime・同期・テストを移し、`UPDATE_FORMAT=1 pnpm run test` でコアの固定ファイルを作る
4. 既存のワークスペースは捨てる (client-web はメモリ上の DB なので、読み込み直せば消える)

戻すときは、各リポジトリのコミットを戻す。

## Open Questions

- event・関数・エラーの名前 (`invalidOperation`、`seqConflict`、`takeWriter`、`currentUser`、`UnsupportedOperationError`、`isUuidv7`、`uuidv7Timestamp`)。実装で決めてよい
