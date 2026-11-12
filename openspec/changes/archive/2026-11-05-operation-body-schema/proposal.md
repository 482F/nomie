# Proposal

## Why

operation の body は consumer の位置引数の配列 (`Json[]`) で、実行時の検査も、形の変化を見つける仕組みも無い。
このまま body の形が変わると、古い端末は増えた要素を黙って捨てて適用済みにし、更新しても直らない食い違いになる。
また、同じ版に 2 つの形が混ざると、後で upcaster を書くときに区別できない。
message ([3]) より前に body の形を決めて検査と固定を入れておかないと、message の operation が今の形のまま溜まって手戻りになる。

## What Changes

- tsutil に、JSON の型に限った body のスキーマの DSL を作る。型の集合は `string` `integer` `real` `boolean` `literal` `nullable` `array` `object` `ref` `lazy`。
  スキーマから TypeScript の型を導き、値を実行時に検査し、直列化し、`lazy` の位置にある値を列挙できる
- **BREAKING** プラグインの定義に `.schema` を足す。type ごとに版と body のスキーマを宣言し、`.consumer` と `.operation` は `.schema` の後でしか書けない。
  consumer の引数と operation の body の型はスキーマから導く (`.consumer<Consumer>` の型引数からの推論をやめる)
- **BREAKING** body を位置の配列から名前付きのオブジェクトにする。consumer の引数は `(meta, body)` になる
- consume の前に body をスキーマで検査し (m1)、合わなければ consume を失敗させる。
  手元の operator の body も JSON で往復させてから検査して consume する (JSON で往復できない値を手元でも通さない)
- (プラグイン, type, 版) ごとの body のスキーマと、プラグインごとのテーブル定義を固定ファイルに直列化し、
  `pnpm run check` で変化を検出する (m2)。固定ファイルの更新は専用の実行 (`UPDATE_FORMAT=1 pnpm run test`) で追加とテーブルの上書きだけを書く
- ビルトインのプラグインの一覧を client-core に置き、client-web とテストと m2 がそれを使う
- tag と searchable を新しい定義の書き方に移す (振る舞いは変えない)
- 補完のテストを置く (TypeScript の LanguageService で、カーソルの位置に期待する候補が出るかを確かめる)

## backlog との対応

`document/backlog.md` の「[1] operation の形式」を 2 つの change に分ける。この change はその 1 つ目 (body のスキーマ) で、
「body スキーマの DSL (tsutil)、m1、m2」と `lazy` 型を扱う。
残りの項目 (付帯情報の user と版、新しすぎる版を broken にする検査、コアの形式の版、受信した operation の外枠の検査、
ログを書く関数の非公開と登録の検査) は、続く change (`operation-core-format`) で扱う。そちらはこの change の DSL を使う。

[1] の未決事項は explore で決め、決定と理由は起票の前に `document/architecture.md` と `document/backlog.md` に書いた。

- 付帯情報に項目を足すときに版の違う ally をどう扱うか: コアの版が完全に一致するときだけ同期する
  (architecture.md の「operation の形式の版」)。実装は続く change
- 作成時刻をどこから得るか: operation の id (UUIDv7) から導き、runtime が consumer に渡す (「operation の識別と冪等性」)。実装は続く change
- テーブルの作り直しと収束のテストをどの段で作るか: どちらも [1] に入れない。収束のテストは [2]、作り直しは [2] の後 ([4] と同時かその後)
  (「テーブルは作り直す」「収束のテスト」の状態)

あわせて、未決事項としては挙がっていなかった次のことを決めた。

- body は位置の配列でなく名前付きのオブジェクトにする (「operation の形式の版」)
- 補完のテストを [2] でなく [1] から置く (「補完が効き、同じ内容を 2 度書かない」)。`.schema` を足すこの change で API の形が決まるため

## Capabilities

### New Capabilities

- `body-schema`: operation の body のスキーマ。型の集合、値の検査、TypeScript の型の導出、直列化の形、`lazy` の値の列挙
- `format-lock`: 通信と保存に載る形式 (body のスキーマとテーブル定義) を固定ファイルに直列化し、許されない変化を検査で落とす仕組み

### Modified Capabilities

- `plugin`: 定義に `.schema` が加わり、body が名前付きのオブジェクトになり、consumer の引数が `(meta, body)` になる。
  consume の前の body の検査、手元の operator の body の JSON の往復、ビルトインのプラグインの一覧、定義と公開面の補完を足す

## Impact

- tsutil: body のスキーマの DSL を新しく作る (`src/json/` の下)。テーブル定義の直列化を `src/sql-store/` に足す。
  公開 API が増えるので、pinipi と nomie でも `pnpm run check` を通す
- client-core: `plugin/definer/index.ts` (`.schema`、型の導出、m1)、`plugin/type.ts` (`Operation['body']` の型、`Plugin` に `schema`)、
  `operation-log.ts` (`recordLocal` が JSON で往復させた body を返す)、`plugin/builtin/` (tag と searchable の書き換え、一覧、固定ファイル)
- client-web: `src/usable.ts` がビルトインの一覧を使う
- test: 既存のテストの body を配列からオブジェクトに直す。テスト用のプラグイン (`test/src/helper/plugin.ts`) を書き換える。
  m2 の検査と補完のテストを足す
- 互換性: body の形が変わるので、既存のログとは互換が無い。永続化した DB はまだ無い (client-web はメモリ上の DB) ので、移行は作らない
