# Design

## Context

動機は proposal.md の Why を参照。今のコードの状態:

- `Operation['body']` は `Json[]` (`client-core/src/plugin/type.ts`)。consumer は `(meta, ...body)` で、body の型は
  `.consumer<Consumer>(consumer: Consumer)` の型引数から `BodyOf` で導く (`client-core/src/plugin/definer/index.ts`)。
  型引数を書いている引数から推論するので、書きかけの consumer には文脈の型が無く、引数に注釈を書かないと型が付かない
- 実行時の検査は無い。`recordLocal` は body を `JSON.stringify` して保存するが、consume には元のオブジェクトを渡す
  (`client-core/src/operation-log.ts`)。手元では `Date` のような値が consumer に届き、他の端末では文字列になる
- テーブルは `createTableDef` の定義から `init()` で作る (tsutil `src/sql-store/interface.ts`)。`string<T>()` で型を任意に絞れる
- ビルトインのプラグインの一覧は `client-web/src/usable.ts` と各テストに直接書かれている
- tsutil には openspec が無い。tsutil の公開 API を変えたら、pinipi と nomie でも `pnpm run check` を通す

この change の後に、付帯情報とコアの形式を扱う change (`operation-core-format`) が続き、この DSL で外枠と c2c のメッセージのスキーマを書く。

## Goals / Non-Goals

**Goals:**

- body の形を 1 か所 (`.schema`) で宣言し、型・実行時の検査 (m1)・固定 (m2) をそこから導く
- 書きかけの位置でも補完が効く定義の形にし、それを補完のテストで守る

**Non-Goals:**

- 付帯情報に版・user・時刻を足すこと、新しすぎる版を broken にすること、コアの形式の固定 (続く change)。
  この change では、版は `.schema` に宣言して m2 で使うだけで、operation には載せない
- consume の結果の 4 分類 ([2])。m1 の失敗は、今の consume の失敗と同じ扱い (手元は reject、受信は未適用) になる
- upcaster、版ごとの consumer、m3 (最初に版を上げるとき)。テーブルの作り直しと収束のテスト ([2] とその後)
- `ref` の参照先の存在の検査 ([2] の waiting)。`lazy` の参照の書式と blob の転送 (遅延読み込みの change)
- operator の引数の形 (body の版の対象外なので、tag と searchable の operator の引数は今のまま)

## Decisions

### D1. スキーマは素のデータで表し、tsutil の `src/json/schema.ts` に置く

各型の作り手は、直列化の形に近い素のオブジェクト (`{ kind: 'string' }` など) に、値の型を phantom で持たせたものを返す。
検査・直列化・`lazy` の列挙は、このオブジェクトを `kind` で辿る関数として書く。

- 直列化の形 (固定ファイルに載る):
  - `{"kind":"string"}` `{"kind":"integer"}` `{"kind":"real"}` `{"kind":"boolean"}` `{"kind":"lazy"}`
  - `{"kind":"literal","values":[...]}` (候補は JSON の文字列の順に並べる)
  - `{"kind":"nullable","of":<schema>}` `{"kind":"array","of":<schema>}`
  - `{"kind":"object","entries":{"<key>":<schema>,...}}` (キーを並べる)
  - `ref` は列の型の名前 (`integer` / `real` / `string` / `boolean`) の `kind` で書き、列の情報は直列化しない
- 検査は、失敗した位置 (キーと添字の並び) と期待した `kind` を返す。例外にするかはプラグイン側 (definer) が決める
- 作り手に型引数を持たせない。型を絞れるのは `literal` (const の型引数で候補を受ける) と `ref` (列の branded の型) だけにする
- `ref` は列の `type.name` を見て、`blob` / `json` なら型エラーにし、型を迂回しても作る時点で例外にする
- `integer` は `Number.isSafeInteger`、`real` は `Number.isFinite` で検査する (JSON で精度を失う値と、`null` に化ける値を拒む)
- 関数名 (`validate`、`serialize`、`collectLazy`、型の `Infer`) は仮。実装で決めてよい

比べた案: zod などのライブラリ。architecture.md の「operation の形式の版」で、直列化の形を自分で決め、
ライブラリの更新で固定テストが揺れないように自作すると決めている。

### D2. definer は `.schema` の前後で型を分け、consumer は型引数を取らない

- `.schema(fn)` は、型の作り手を引数で受け取る関数を取る (`createTableDef` に揃え、`({ ` で作り手が補完に出る)。
  戻り値は `{ <type>: { version, body } }` で、`body` は作り手の結果のレコードか `object(...)`。レコードなら `object` で包む
- `.schema` を呼ぶ前の Definer の型には `consumer` と `operation` を持たせない
- `consumer` の引数の型は `schema` から作る写像型にし、型引数を取らない。文脈の型がそのまま付くので、
  `(meta, body)` の注釈が要らず、分割代入と `meta.` で補完が出る。余分なキーは object literal の余剰プロパティの検査で、不足は写像型で落ちる
- `operation` は operator の引数の型を捕まえるために、関数のオブジェクトを型引数で受ける。制約
  (`{ [T in keyof S]: (...args: any[]) => Promisable<[Body<T>, ...Operation[]]> }`) が戻り値の文脈の型になる。
  型引数の推論では余剰プロパティの検査が効かないので、`schema` に無い type と、body の `schema` に無いキーは、`never` にした型と交差させて落とす。
  (type ごとの引数の型を逆写像で推論する形も試したが、戻り値の body の余分なキーを検出できなかった)
- `define()` は、`name` / `schema` / `consumer` / `operation` の有無、版が 1 以上の安全な整数であること、
  `consumer` と `operation` のキーが `schema` の type と一致することを実行時にも確かめる (型を迂回された場合の保険)
- `consume` は `schema[type].body` で body を検査し、失敗したら `invalid body of <plugin>.<type> at <位置>: expected <kind>` の形のエラーを投げる
- `Plugin` に `schema` を持たせる (m2 の直列化と、続く change 以降で `lazy` を列挙するため)
- `Operation['body']` は JSON のオブジェクトの型にする。`BodyOf` は消す

比べた案: 今の `.consumer<Consumer>` を残して `.schema` と突き合わせる。書きかけの consumer に文脈の型が無い問題が残り、2 度書くことになる。

### D3. 手元の body の JSON の往復は `recordLocal` で行う

`recordLocal` は body を 1 回だけ `JSON.stringify` して保存し、返す `StampedOperation` の body をその文字列の `JSON.parse` にする。
runtime はそれを consume し、`operated` の event で配布する。保存・consume・配布の値の出所が 1 つになる。

- 受信した operation は、c2c のメッセージから復号した値をそのまま記録して consume する (m1 が検査する)。往復は足さない
- テスト用の `loadPlugins` の `consume` (ログを介さない) も body を往復させ、プラグイン単体のテストでも同じ値を見るようにする

比べた案: runtime の `operate` で、記録の前に往復させる。文字列化が 2 回になり、保存した文字列と consume した値の出所が分かれる。

### D4. m2 は vitest のテストとして書き、固定ファイルはプラグインの名前のディレクトリに置く

- 置き場所: `client-core/src/plugin/builtin/<プラグイン名>/format.json`。プラグインの名前からディレクトリを決めるので、
  プラグインごとにパスを書かない。無ければ検査が落ちるので、置き忘れは仕組みで見つかる
- 中身: `{ "bodies": { "<type>": { "<版>": <スキーマの直列化> } }, "tables": { "<SQL のテーブル名>": <テーブル定義の直列化> } }`
- テーブル定義の直列化は tsutil の sql-store に足す (`init()` が DDL に使う項目を知っているのは sql-store なので、隣に置く)。
  列ごとに型の名前・`notNull`・主キー・参照先 (`<テーブル>.<列>`)、テーブルごとに unique の組を、名前の順に並べて書く
- テスト (`test/src/client-core/plugin/builtin/format-lock.spec.ts`) は、ビルトインの一覧からプラグインを得て、固定ファイルと JSON の値として比べる
  (空白やキーの順序では落ちない)。`builtin/*/format.json` を列挙して、一覧に無いプラグインの固定ファイルも見つける
- 更新: `UPDATE_FORMAT=1` のときだけ、追加 (未固定の (type, 版)、固定ファイルの無いプラグイン) とテーブル定義の上書きを書き、
  他の違反は書かずに落とす。書くときは prettier の API で整形し、手で直した固定ファイルと形を揃える
- 落ちたときのメッセージには、プラグイン・type・版と、直し方 (版を上げる / 更新用の実行をする / 固定ファイルを手で直す) を書く

比べた案: 固定ファイルを書く専用のスクリプト。検査と更新が別の実装になり食い違いうる。テストと同じコードを env で切り替える。

### D5. ビルトインの一覧は `client-core/src/plugin/builtin/index.ts` に置く

`builtinPluginDefs = { searchable: searchablePluginDef, tag: tagPluginDef }` を export する。
client-web の `usable.ts` はこれを登録して取得し、テストの helper と spec もこれを使う。
キーとプラグインの名前が等しいことは一覧のテストで確かめる (m2 は固定ファイルのディレクトリを名前で決めるので、これを前提にする)。

### D6. 補完のテストは LanguageService を 1 つ立てて仮想のファイルで確かめる

- helper (`test/src/helper/completion.ts`): test パッケージの tsconfig から LanguageService を作り、`test/src/` の下にあるものとして
  仮想のファイルを渡す (import の解決を実ファイルと同じにするため)。fixture のカーソルの印 `/*|*/` を取り除いた位置で
  `getCompletionsAtPosition` を呼び、候補の名前を返す
- 判定は「期待する候補が含まれる」。全体の一致は、グローバルやキーワードの候補が TypeScript の版で変わるので使わない
- spec を分ける (`test/src/client-core/plugin/definer.completion.spec.ts`)。起動に数秒かかるので、ファイルの中で 1 つの LanguageService を使い回す
- 確かめる場所は plugin の spec の「定義と公開面の補完」のシナリオ (6 か所)

### D7. tag と searchable は body を名前付きにするだけで、振る舞いは変えない

- searchable: `saveRecord` の版 1、body は `{ recordId: string(), type: string(), createdAt: integer() }`。
  `recordId` は他のプラグインのレコードの ID を受けるので、searchable 自身の列の `ref` にはしない ([2] で searchable の形を変える)
- tag: `saveTag` の版 1、body は `{ tagId: ref(tags.columns.id), name: string(), color: string() }`
- tag が body に `Date.now()` を入れることと、consumer から他のプラグインを呼べることは [2] で直す
- テスト用のプラグイン (`test/src/helper/plugin.ts` の failing と item) も同じ形に書き換える

### operation と同期への影響

- 冪等性: 変わらない (`id` による重複の除外)。m1 の失敗は、手元ではロールバックされて何も記録されず、受信ではログに未適用で残る
- 順序 (Lamport と tie-break): body の形は順序に関わらない。変わらない
- 競合の解決: プラグインごとの consume の書き方で決まることは変わらない
- 未導入のプラグイン: 今と同じく記録しない。m1 はスキーマを知っている (読み込んだ) プラグインの operation だけにかかる
- 版の違う端末: 版はまだ operation に載らないので、古い端末が新しい形の body を受け取ると m1 で失敗して未適用になる
  (今は増えたキーを黙って捨てて適用済みにする)。新しすぎる版としての判別は続く change で行う

## Risks / Trade-offs

- [definer の型が複雑になり、文脈の型が途切れる] → 補完のテストで 6 か所を確かめる。型のテストは出来上がった型、補完のテストは書きかけの文脈を見る
- [`operation` の逆写像の推論で戻り値の文脈の型が付かない] → `[{ ` の補完のテストで検出する。付かなければ type ごとに関数を受ける形
  (`operation.<type>(fn)` のような分割) に替える。その場合は spec の補完のシナリオは変わらない
- [往復の後に検査するので、`string()` の位置の `Date` は ISO の文字列として通る] → 型では `Date` を書けない。
  往復した値は全端末で同じなので、収束は崩れない。往復の前にも検査する案は、型の検査で防げている誤りのために検査を 2 か所に増やすので採らない
- [受信した operation の m1 の失敗は、何かを適用するたびに再試行される] → 検査は軽い。[2] で broken に分類し、起動時だけ再試行にする
- [LanguageService の起動でテストが遅くなる] → spec を分けて並列に走らせ、ファイルの中で使い回す
- [body の形が変わり、既存のログと互換が無い] → 永続化した DB はまだ無い (client-web はメモリ上の DB)。移行は作らない

## Migration Plan

1. tsutil に DSL とテーブル定義の直列化を足し、tsutil・pinipi・nomie の `pnpm run check` を通す
2. nomie の definer・runtime・ビルトイン・テストを新しい形に移し、`UPDATE_FORMAT=1 pnpm run test` で固定ファイルを作る
3. 既存のワークスペースは捨てる (メモリ上の DB なので、読み込み直せば消える)

戻すときは、各リポジトリのコミットを戻す。固定ファイルも同じコミットで消える。

## Open Questions

- tsutil の関数名とモジュールの細かい分け方 (D1 の仮の名前)。実装で決めてよい
- `lazy` の値の TypeScript の型を branded にするか。参照を作る口ができる遅延読み込みの change で決める (直列化は変わらない)
