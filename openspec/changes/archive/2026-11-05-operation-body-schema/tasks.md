# Tasks

テストの個別の実行は `pnpm --filter @nomie/test run test <ファイル>` (nomie) と `pnpm exec vitest run <ファイル>` (tsutil)。

## 1. tsutil: body のスキーマの DSL とテーブル定義の直列化

- [x] 1.1 `tsutil/src/json/schema.ts` に型の作り手 10 個と型の導出を作る (design の D1)。`schema.spec.ts` の型のテストで、
      導出した型 (`assertIsNotAny(...).is<...>()`)、`ref` の branded の型、`string<'a'>()` と `blob` の列の `ref` が型エラー (`@ts-expect-error`) になることを確かめ、
      tsutil の `pnpm run type-check` と `pnpm run test` が通る
- [x] 1.2 値の検査を作る (失敗した位置と期待した `kind` を返す)。body-schema の spec のスカラー・literal・nullable と array・object のキーの過不足・ref・lazy・失敗の位置のシナリオを
      `schema.spec.ts` に書いて通す
- [x] 1.3 スキーマの直列化を作る (D1 の形)。キーの順序が違うスキーマが同じ結果になること、literal の候補の並べ替え、`ref` が元の型として、`lazy` が `{"kind":"lazy"}` として書かれることをテストで確かめる
- [x] 1.4 `lazy` の値の列挙を作る。`object` / `array` / `nullable` の中の `lazy` を列挙し、他の値を含まないことを spec のシナリオのテストで確かめる
- [x] 1.5 `tsutil/src/sql-store/` にテーブル定義の直列化を足す (D4)。列の型・`notNull`・主キー・参照先・unique の組が名前の順に並ぶことと、
      列の順序だけが違う定義が同じ結果になることをテストで確かめる
- [x] 1.6 tsutil・pinipi・nomie のそれぞれで `pnpm run check` が通る (公開 API の追加で利用側が壊れていないこと)

## 2. definer の `.schema` と body のオブジェクト化

- [x] 2.1 `client-core/src/plugin/type.ts` の `Operation['body']` を JSON のオブジェクトの型にし、`Plugin` に `schema` を足す。
      definer に `.schema` を足し、`consumer` と `operation` の型を schema から導く (D2)。`BodyOf` と `.consumer<Consumer>` の推論を消す。
      `define()` の実行時の検査 (要素の有無、版、キーの一致) を入れる。`test/src/client-core/plugin/definer.spec.ts` を書き換え、plugin の spec の
      「プラグインの構成」「operation の生成」のシナリオ (schema より前の consumer・キーの過不足・スキーマと合わない body が型エラー、
      注釈なしで consumer の body に型が付く、name の無い定義・キーの不一致・版 `0` と `1.5` で `define()` がエラー) を通す
- [x] 2.2 テスト用のプラグイン (`test/src/helper/plugin.ts` の failing と item) を `.schema` と名前付きの body に書き換え、
      `pnpm --filter @nomie/test run test src/client-core/plugin-runtime.spec.ts` が通る
- [x] 2.3 searchable と tag を書き換える (D7)。`test/src/client-core/plugin/builtin/tag.spec.ts` の `body[0]` の比較を `body.tagId` と `body.recordId` に直して通す
- [x] 2.4 既存のテストの配列の body をオブジェクトに直す (`operation-log.spec.ts`、`operation-sync.spec.ts`、`plugin-runtime.spec.ts`)。nomie の `pnpm run check` が通る

## 3. m1 と手元の body の JSON の往復

- [x] 3.1 definer の `consume` で body を schema で検査し、合わなければ位置を含むエラーを投げる (D2)。definer.spec.ts で、
      body `{ name: 1 }` の consume がエラーになり、メッセージが `name` を含み、consumer が呼ばれないことを確かめる
- [x] 3.2 `recordLocal` が、保存した文字列を `JSON.parse` した body を返すようにする (D3)。operation-log.spec.ts で、返した body と、ログから読んだ body が等しいことを確かめる
- [x] 3.3 plugin-runtime.spec.ts で、値が `undefined` のキーと `real()` の位置の `NaN` を含む body を返す operator が reject し、ログに何も記録されず、
      `operated` が発行されないことを確かめる
- [x] 3.4 plugin-runtime.spec.ts で、スキーマに合わない body の operation を受信すると、その operation が未適用でログに残り、`consumeFailed` が発行され、
      同じ受信の後続の operation は適用されることを確かめる
- [x] 3.5 テストの helper の `loadPlugins` の `consume` も body を JSON で往復させる (D3)。nomie の `pnpm run check` が通る

## 4. ビルトインのプラグインの一覧

- [x] 4.1 `client-core/src/plugin/builtin/index.ts` に一覧を置く (D5)。`test/src/client-core/plugin/builtin/index.spec.ts` で、tag と searchable があり、
      キーがそれぞれのプラグインの名前と等しいことを確かめる
- [x] 4.2 `client-web/src/usable.ts` と、tag と searchable を並べて書いているテストを一覧を使う形に直す。
      `grep -rn 'searchablePluginDef\|tagPluginDef' client-web/src test/src` で直接の列挙が残っていないこと (個別に使う箇所を除く) と、`pnpm run check` が通ることを確かめる

## 5. m2: 形式の固定

- [x] 5.1 固定ファイルとプラグインの定義を比べて違反を列挙する処理と、更新用の書き出しを `test/src/helper/format-lock.ts` に作る (D4)。
      `test/src/helper/format-lock.spec.ts` で、format-lock の spec の各違反 (固定済みの版の変更、type の消失・改名、版の低下、未固定の (type, 版)、
      テーブル定義の違い、固定ファイルの無いプラグイン、一覧に無いプラグイン) をメモリ上のデータで検出することと、
      更新の書き出しが追加とテーブルの上書きだけを行い、固定済みの版の変更・消失・版の低下を書かないことを確かめる
- [x] 5.2 `test/src/client-core/plugin/builtin/format-lock.spec.ts` を作り、`UPDATE_FORMAT=1 pnpm run test` で tag と searchable の `format.json` を作る。
      tag の固定ファイルに `saveTag` の版 1 と 4 つのテーブルがあること、その後の `pnpm run check` が通り、`git status` で固定ファイルが変わらないことを確かめる
- [x] 5.3 実際の定義で検出を確かめる: tag の `saveTag` の body に版を上げずにキーを足すと `pnpm run check` が失敗し、`UPDATE_FORMAT=1 pnpm run test` でも固定ファイルが変わらないこと。
      確かめたら元に戻す
- [x] 5.4 `pnpm exec prettier --check client-core/src/plugin/builtin/*/format.json` が通る

## 6. 補完のテスト

- [x] 6.1 `test/src/helper/completion.ts` に、LanguageService と仮想のファイルで、カーソルの印 `/*|*/` の位置の補完の候補を返す helper を作る (D6)。
      test パッケージから `typescript` を import できることを確かめる (できなければ test の devDependencies に足す)
- [x] 6.2 `test/src/client-core/plugin/definer.completion.spec.ts` に、plugin の spec の「定義と公開面の補完」の 6 つのシナリオを書いて通す
- [x] 6.3 テストが文脈の型の欠落を見つけることを確かめる: 一時的に `consumer` を型引数から推論する形 (`<C>(consumer: C)`) に戻すと、
      consumer の body のキーのシナリオが失敗すること。確かめたら元に戻す

## 7. ドキュメント

決定は起票の前に architecture.md と backlog.md に書いてある。ここでは実装した結果の「状態」だけを直す。

- [x] 7.1 `document/architecture.md` の「状態」を更新する: 「operation の形式の版」(body のスキーマ・m1・m2 は実装済み、コアの形式の版は続く change。
      「今は consumer の引数が `any[]` で」の段を消す)、「プラグインは信頼するコードとし、規約は仕組みで守る」(m1・m2 は実装済み)、
      「大きい中身は blob にしてログの外に置く」(`lazy` 型は実装済み)、「補完が効き、同じ内容を 2 度書かない」(仕組みと [1] の場所は実装済み)。
      `grep -n 'any\[\]\|operation-body-schema' document/architecture.md` で、実装前の記述と change への参照が残っていないことを確かめる
- [x] 7.2 `document/backlog.md` を更新する: [1] から DSL・m1・m2・`lazy` の項目と change の分け方の段を消し、
      [2] の「補完のテスト」を、仕組みは [1] にある前提で場所を足す項目に直す。
      [1] の残りが続く change の範囲 (付帯情報、新しすぎる版の検査、コアの形式の版、外枠の検査、ログと登録の検査) と一致することを読み比べて確かめる

## 8. 統合の確認

- [x] 8.1 tsutil・pinipi・nomie のそれぞれで `pnpm run check` が通り、変更したファイルが `pnpm exec prettier --check` を通る
- [x] 8.2 `pnpm --filter @nomie/client-web run dev` で画面を開き、2 つの端末でタグを作って互いに同期されることを確かめる

## Workflow follow-up

- ユーザーの確認の後、`openspec-archive-change` で specs に反映する
- コミットは tsutil と nomie のリポジトリで分ける (接頭辞は `[feat]` など)
