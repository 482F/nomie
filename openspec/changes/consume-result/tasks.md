# Tasks

## 1. ログの状態

- [x] 1.1 `operation-log.ts` の `applied` 列を `status` 列 (4 値の CHECK 付き) に置き換え、部分索引を `status IN ('waiting', 'broken')` にする。
      `recordLocal` は `'applied'`、`recordReceived` は `'waiting'` で記録する。確認: `test/src/client-core/operation-log.spec.ts` に「記録した直後の状態」のテストを足して通る
- [x] 1.2 writer の `markApplied` を `setStatus(id, status)` に置き換え、`getUnapplied(statuses?)` の絞り込みと `getStatus(id)` を足す。
      確認: operation-log.spec.ts の「未適用の一覧の絞り込み」のテストが通り、`takeWriter` の後に残る読む手段の一覧のテスト (`getUnapplied` を並べている箇所) を更新して通る
- [x] 1.3 `operationLog` に現在のユーザを読む `currentUser()` を足す。確認: operation-log.spec.ts で、初期化に渡した関数の値が返るテストが通る
- [x] 1.4 `plugin-runtime.ts` の `apply` を `setStatus` に合わせる (この時点では成功を applied、例外を broken)。確認: `pnpm run test` が通る

## 2. WaitingError と、受信した operation の分類と再試行

- [x] 2.1 `plugin/definer/index.ts` に `WaitingError` (reason を持つ) を足して export する。確認: `test/src/client-core/plugin/definer.spec.ts` で `instanceof` と message のテストが通る
- [x] 2.2 テスト用の item (`test/src/helper/plugin.ts`) の `addNote` が、読む側のリポジトリで item の有無を確かめ、無ければ `WaitingError` を投げるようにする。
      外部キーの違反をそのまま投げる `addUncheckedNote` を足す。確認: helper を使う既存のテスト (`pnpm run test`) が通る
- [x] 2.3 `apply` を、例外が `WaitingError` なら waiting、他は broken にする (ロールバックの後に別のトランザクションで状態を書く)。適用の結果の状態を返す。
      確認: plugin-runtime.spec.ts に「参照先が未着」「一部の consume が失敗する (broken)」と、plugin の「外部キーの違反」「手元の operator (WaitingError で reject)」のテストを足して通る
- [x] 2.4 `retry(statuses)` を design の 6 の通りにし、受信の後は waiting だけ、`retryUnapplied` は waiting と broken を試す。
      確認: plugin-runtime.spec.ts に「broken は受信では再試行しない」「明示的な再試行」「待っている operation どうしの前後」のテストを足し、既存の「参照先が後から届く」が通る
- [x] 2.5 新しすぎる版の operation が broken になることを確かめる。確認: operation-sync.spec.ts の「新しすぎる版の中継」で、B の状態が broken であることを確かめて通る

## 3. event

- [x] 3.1 `operated` と `consumeFailed` を削除し、`applied` (`{ operations, origin }`) と `broken` (`{ operation, error }`) を足す。手元は 1 回、受信と再試行は 1 件のコミットごとに出す。
      確認: plugin-runtime.spec.ts の event の記録の helper を書き換え、「手元の operator の通知」「受信した operation の通知」「待っていた operation の通知」「拒否と失敗は通知しない」(ignored の分は 5 で足す) のテストが通る
- [x] 3.2 `operation-sync.ts` を `applied` の `origin === 'local'` で配布するようにする。確認: `test/src/client-core/operation-sync.spec.ts` が通る (受信した operation を他の ally へ配り直さないことを含む)
- [x] 3.3 client-web の `usable.ts` の購読を `broken` にする。確認: `node client-web/scripts/browser-console.ts` がページのエラー無しで終わる

## 4. allow の定義

- [x] 4.1 `plugin/type.ts` の `PluginDefinition` に `allow` を、`LoadedPlugin` に `allow(operation, user)` を足し、`consume` の戻り値を `Promise<'applied' | 'ignored'>` にする。
      `ExposedFace` に `can` を足す。確認: `pnpm run type-check` が通る
- [x] 4.2 `definer/index.ts` の `SchemaDefiner` に `.allow` を足す (キーは schema の type の部分集合、第 1 引数は `{ user }`、`repo` は読む側だけ)。
      `define()` で余分なキーを検査する。`createConsume` を、検査 → allow → consumer の順にし、偽なら consumer を呼ばずに `'ignored'` を返す。
      確認: definer.spec.ts に operation-permission の「allow を書かない type」(定義の単体)「schema に無い type」「受け取るものの型」「body の型」と、
      plugin の「allow は書き口と依存先を受け取らない」のテストを足して通る
- [x] 4.3 `plugin-manager.ts` で allow に読む側のリポジトリを渡して読み込む。確認: `test/src/client-core/plugin-manager.spec.ts` に、allow が `read` の関数を呼べるテストを足して通る
- [x] 4.4 補完のテストを足す。確認: `test/src/client-core/plugin/definer.completion.spec.ts` に「各部分が受け取るもの」の `.allow(({ `、「allow の type と付帯情報」「公開された can」を足して通る

## 5. allow の評価と can

- [x] 5.1 テスト用のプラグインに allow を足す。item は `addItem` で作った user を保存し、`addNote` の allow で item の作り手と operation の user を比べる (item が無ければ `WaitingError`)。
      failing の `fail` に、user が `'guest'` なら拒否する allow を足す (混ざった operation の拒否を試すため)。確認: helper を使う既存のテストが通る
- [x] 5.2 受信した operation が拒否されたら ignored にする。確認: plugin-runtime.spec.ts に operation-permission の「拒否された受信」「許可された受信」「判定に要る record が未着」と、
      operation-log の「拒否された operation」「拒否と失敗は通知しない」の ignored の分を足して通る
- [x] 5.3 手元の operator で拒否されたら `NotAllowedError` で reject し、ロールバックする。確認: plugin-runtime.spec.ts に「拒否された operator」「混ざった operation の拒否」のテストを足して通る
- [x] 5.4 公開面の `can` を exclusive の中で評価する (design の 8)。確認: plugin-runtime.spec.ts に「許可される操作」「拒否される操作」「混ざった operation」「判定に要る record が無い」「公開面の can」のテストと、
      「引数の型」の `@ts-expect-error` のテストを足して通り、`can` の前後でログとテーブルが変わらないことを確かめる

## 6. 文書

- [x] 6.1 `document/architecture.md` の「consume の失敗の扱い」「許可と表示の判定を分ける」「通知は consume の外で決める」「プラグインの 3 つの面」の状態を更新し、
      全体像の `operated` の記述を `applied` に直す。確認: `grep -n 'operated\|consumeFailed' document/architecture.md` が何も出さない
- [x] 6.2 `document/backlog.md` の [2] の 3 を済みにし (change `consume-result`)、client-web の項目の `consumeFailed` を `broken` に直す。
      決めた細部 (`WaitingError` のクラス、`status` 列、`applied` への統合、`can` が今の DB で評価する) を書く。確認: `grep -n consumeFailed document/backlog.md` が何も出さない
- [x] 6.3 `CLAUDE.md` の helper の説明 (item が `WaitingError` を投げる、allow を持つ) と plugin-runtime の説明 (分類と event) を更新する。確認: 記述が `test/src/helper/plugin.ts` と一致する

## 7. 全体の確認

- [x] 7.1 `pnpm run check` が通る (型の検査は `pnpm exec tsc --build --force` でも確かめる)
- [x] 7.2 変更したファイルに `pnpm exec prettier --check` が通り、`openspec validate consume-result --strict` が通る

## Workflow follow-up

- 確認の後に `openspec archive consume-result -y` で specs に反映し、新しくできた `openspec/specs/operation-permission/spec.md` に `prettier --write` をかける
- コミットする (nomie の `[feat]`、nomie.dev はサブモジュールの参照)
