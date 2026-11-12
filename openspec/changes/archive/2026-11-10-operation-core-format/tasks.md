# Tasks

前提: change `operation-body-schema` を実装・archive してから始める (design の Migration Plan)。
テストの個別の実行は `pnpm --filter @nomie/test run test <ファイル>` (nomie) と `pnpm exec vitest run <ファイル>` (tsutil)。
決定は起票の前に architecture.md と backlog.md に書いてある。各グループでは、実装した結果の「状態」の行と backlog の項目だけを直す。

## 1. tsutil: UUIDv7 の判定と jsonObject

- [x] 1.1 `tsutil/src/id/uuidv7.ts` に、小文字の UUIDv7 の形の判定と、先頭 48 bit の時刻の取り出しを足す (design の D1。名前は仮で `isUuidv7` / `uuidv7Timestamp`)。
      `src/id/uuidv7.spec.ts` で、`uuidv7()` の値を受け入れること、version の桁が 4 の値・大文字・variant が 10 でない値・桁数の違う値を拒否すること、
      `uuidv7Timestamp(uuidv7(1234))` が 1234 になること、UUIDv7 でない値の時刻の取り出しが例外になることを確かめる
- [x] 1.2 `tsutil/src/json/schema.ts` に `jsonObject()` を足す (D2)。検査・型の導出 (`{ [key: string]: Json }`)・直列化 (`{"kind":"jsonObject"}`)・`lazy` の列挙 (中に入らない) を作り、
      `schema.spec.ts` で body-schema の spec の「jsonObject の検査」のシナリオと、`{ a: Infinity }` の拒否、直列化の結果、型 (`assertIsNotAny(...).is<...>()`) を確かめる
- [x] 1.3 tsutil・pinipi・nomie のそれぞれで `pnpm run check` が通る

## 2. コアの形式のモジュールと付帯情報

- [x] 2.1 `client-core/src/core-format.ts` に、コアの形式の版・外枠のスキーマ・c2c のメッセージのスキーマ・外枠の検査の関数を作る (D1。まだどこからも使わない)。
      `test/src/client-core/core-format.spec.ts` で、外枠の検査が、正しい operation を受け入れ、operation-log の spec の外枠の検査の各シナリオ
      (`seq` が文字列、UUIDv4 の `id`、余分な項目、`seq` 0) と、`lamport` 0、`version` 0、`user` が数、body が配列・`Uint8Array` を含む値を拒否することを確かめる
- [x] 2.2 `plugin/type.ts` の `StampedOperation` を外枠のスキーマから導いた型にし (`version` と `user` が加わる)、ログの列 (`version`、`user`) と `fromRow` を足す (D7)。
      `initOperationLog` に現在のユーザを返す関数を足し、`recordLocal` が呼び出しごとに 1 回呼んで付ける。runtime の `operate` が、記録の前にスキーマの版を引いて渡す。
      テストの helper (`test/src/helper/client-core.ts`、`c2c.ts` の `ClientOptions`) に現在のユーザの関数を渡す口を足し、受信用の operation を作るテストに `version` と `user` を足す。
      operation-log.spec.ts で、operation-log の spec の「版」「user」「user の関数を渡さない」のシナリオを確かめ、nomie の `pnpm run check` が通る
- [x] 2.3 plugin-runtime.spec.ts で、読み込んでいないプラグインの operation と、プラグインに無い type の operation を返す operator が、何も記録せずに reject することを確かめる
- [x] 2.4 `document/architecture.md` の「ユーザとログイン」の状態を直す (付帯情報の user は実装済み、ログインまではすべて null)

## 3. consumer の付帯情報と版の検査

- [x] 3.1 definer の `consume` が consumer に `{ id, lamport, actor, user, time }` を渡す (D7)。`plugin/type.ts` の `OperationMeta` を直す。
      definer.spec.ts で plugin の spec の「付帯情報の受け取り」(`time` が id の先頭 48 bit のミリ秒) を、definer.completion.spec.ts で「付帯情報」(`meta.` の候補に `user` `time`) を確かめる
- [x] 3.2 definer の `consume` で版を検査する (D8)。新しすぎることを表すエラーの型を client-core から export する。
      definer.spec.ts で plugin の spec の「存在しない type」「新しすぎる版」(エラーが `instanceof` で見分けられる)、「古い版」(見分けられない普通のエラー) を確かめ、どれも consumer が呼ばれないことを確かめる
- [x] 3.3 `define()` が body のスキーマを辿って `jsonObject` を拒否する (D2)。definer.spec.ts で body-schema の spec の「プラグインの body での使用」を確かめる
- [x] 3.4 `document/architecture.md` の状態を直す: 「operation の識別と冪等性」(時刻の導出は実装済み)、「競合の解決はプラグインごとに決める」(consumer が受け取る付帯情報を `{ id, lamport, actor, user, time }` に)。
      backlog.md の [1] から「付帯情報に user を足す」と「新しすぎる版の operation を未適用 (broken) にする検査」の項目を消す

## 4. ログを書く手段と受信した operation の検査

- [x] 4.1 ログを書く手段を `takeWriter()` で 1 回だけ取り出す形にし、runtime が `adapt` で取り出す (D6)。operation-log.spec.ts は取り出した手段で今の検査を続ける。
      operation-log の spec の「runtime の外からの取り出し」「2 回目の取り出し」をテストで確かめ、
      `grep -rn 'recordLocal\|recordReceived\|markApplied' client-core/src client-web/src` が operation-log.ts と plugin-runtime.ts だけを指すことを確かめる
- [x] 4.2 `recordReceived` が重複と (`plugin`, `actor`, `seq`) の重なりを区別し、runtime が重なりを event で出す (D6)。
      operation-log の spec の「別の operation との重なり」「重複は通知しない」と、同じ受信の中で重なる 2 件の 2 件目が通知されることを、operation-log.spec.ts と plugin-runtime.spec.ts で確かめる
- [x] 4.3 `applyReceived` が要素を 1 件ずつ外枠の検査にかけ、不正なものを event で出して除く (D5)。operationSync の欠番の検知を、新しく記録した operation で行う。
      plugin-runtime.spec.ts で operation-log の spec の「不正な 1 件」を (1 件目と 3 件目が適用され、2 件目がログに無く、通知に値と理由がある)、
      operation-sync.spec.ts で、`seq` が不正な値の operation を受け取っても取り寄せが起きないことを確かめる
- [x] 4.4 テスト用のプラグインに、同じ名前で `addItem` の版だけが違う定義 (版 2) を足し、operation-log の spec の「新しすぎる版の中継」を operation-sync.spec.ts で確かめる
      (B では未適用で残り、`consumeFailed` のエラーが新しすぎることを表し、後から参加した版 2 の C が B から受け取って適用する)
- [x] 4.5 `document/architecture.md` の状態を直す: 「consume の失敗の扱い」(外枠の検査は実装済み)。backlog.md の [1] から「受信した operation の外枠の検査」の項目を消す

## 5. 同じ名前のプラグイン

- [x] 5.1 `getPlugins` が、同じ名前で別のインスタンスのプラグインを取得しようとしたら例外を投げる (D9)。plugin-manager.spec.ts で plugin の spec の
      「同じ名前の別のプラグイン」「同じ定義の再取得」を確かめ、依存を持つ tag と searchable を読み込む既存のテストが通ることを `pnpm run check` で確かめる
- [x] 5.2 `document/architecture.md` の「プラグインは信頼するコードとし、規約は仕組みで守る」の状態を直す (ログと登録の検査は実装済み)。
      backlog.md の [1] から「ログを書く関数を runtime の外に公開しない…」の項目を消す

## 6. c2c のメッセージとコアの版の照合

- [x] 6.1 `communicator/interface.ts` の 3 つの RPC の型をメッセージのスキーマから導き、送る側が `version` を載せ、summary を配列で送る (D1、D3)。
      受け取った summary の配列を map にし、同じ組は小さい `seq` を使う。既存の operation-sync.spec.ts が通ることと、
      probe で operation-sync の spec の「配布のメッセージ」(probe の `operate` が受け取るメッセージに `version` 1) と「重なった組」を確かめる
- [x] 6.2 応答の版の照合と `incompatibleAlly` を作る (D4)。operation-sync.spec.ts で probe を使い、operation-sync の spec の「版の違う ally」
      (`getPluginNames` に `version` 2 を返す probe に operator の operation が送られず、取り寄せが続かず、event が 1 回だけ出る) と「版を持たない ally」(名前の配列を返す probe) を確かめる
- [x] 6.3 受信ハンドラの版の照合を作る (D4)。probe から送り、operation-sync の spec の「版の違う配布」(記録されない) と「版の違う取り寄せの要求」
      (`{ version: 1, operations: [], hasMore: false }` が返る) を確かめる
- [x] 6.4 版が一致したメッセージの形の検査を作る (D4)。probe で、operation-sync の spec の「形の合わない配布」(probe への応答が失敗になり、何も記録されない) と
      「不正な operation を含む取り寄せの応答」(他の operation は適用される) を確かめる

## 7. コアの形式の固定

- [x] 7.1 change 1 の `test/src/helper/format-lock.ts` に、コアの固定ファイルの検査と更新を足す (D10)。`test/src/helper/format-lock.spec.ts` で、
      format-lock の spec の違反 (固定済みの版の変更、今の版が未固定、今より大きい版) をメモリ上のデータで検出することと、更新が今の版の追加だけを行うことを確かめる
- [x] 7.2 core-format.spec.ts に固定の検査を足し、`UPDATE_FORMAT=1 pnpm run test` で `client-core/src/core-format.json` を作る。
      format-lock の spec の「版 1 の固定ファイル」を確かめ、その後の `pnpm run check` が通り、`git status` で固定ファイルが変わらないことと、
      `pnpm exec prettier --check client-core/src/core-format.json` が通ることを確かめる
- [x] 7.3 実際の定義で検出を確かめる: 外枠に項目を足すと `pnpm run check` が失敗し、`UPDATE_FORMAT=1 pnpm run test` でも固定ファイルが変わらないこと。確かめたら元に戻す
- [x] 7.4 `document/architecture.md` の「operation の形式の版」の状態を直す ([1] で作るものは実装済み。upcaster、版ごとの consumer、m3、コアの版を上げるときのログの変換は、最初に版を上げるときまで後回し)。
      backlog.md の [1] を、後回しにした項目だけにする。`grep -n 'operation-core-format\|\[1\]' document/architecture.md document/backlog.md` で、実装前の記述が残っていないことを確かめる

## 8. 統合の確認

- [x] 8.1 tsutil・pinipi・nomie のそれぞれで `pnpm run check` が通り、変更したファイルが `pnpm exec prettier --check` を通る
- [x] 8.2 `pnpm --filter @nomie/client-web run dev` で画面を開き、2 つの端末でタグを作って互いに同期されることを確かめる

## Workflow follow-up

- change `operation-body-schema` を先に archive する (この change の spec の差分の body-schema・format-lock と、plugin の「定義と公開面の補完」は、それが作る spec を前提にする)
- ユーザーの確認の後、`openspec-archive-change` で specs に反映する
- コミットは tsutil と nomie のリポジトリで分ける (接頭辞は `[feat]` など)
