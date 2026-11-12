# Proposal

## Why

今は tag がタグを作るたびに searchable の operation (`saveRecord`) を出し、その body に `Date.now()` を入れている。
searchable への登録は tag の operation から計算し直せる派生データなのに、operation が倍になってログに残り、
作成時刻が端末の時計で決まり (consume した結果ではなく生成した時点の値)、tag を入れていない端末にも表示できない行が入る。
architecture.md の「他のプラグインの実データは operation で変え、派生データは手元で作る」の通り、派生データは元のプラグインの consume の中で、
派生データの書き口を通して手元に作る。consume の結果の 4 分類と allow (change 3) が数える operation の集合を先に確定させるため、この change を先に作る。

backlog の [2]「プラグインの面と派生データの書き口」の 2 つ目の change にあたる (1 つ目の `plugin-faces` は作成済み)。

## What Changes

- 索引の提供者 (`defineIndex()`) を足す。name、table、書き口の関数 (`writer`)、query だけを持ち、operation と consume を持たない。
  プラグインの一覧と同期 (プラグインの名前の一覧、seq、summary) に現れない
- プラグインは `.indexes({ searchable: searchableIndexDef })` で使う索引の提供者を宣言し、consumer が書き口を `derived` で受け取る
  (`derived.searchable.put(table.tags, tagId)`)。operation / core / query は `derived` を受け取らない
- 書き口の関数は提供者が定義する (`.writer(({ store, source, meta }) => ({ put, remove }))`)。汎用の saveAll の口は公開しない
  - 提供者のテーブルは `createIndexTableDef` で作り、`source` 列と主キー (`source`, `id`) を自動で持つ。
    書き口に渡す store が、元のプラグインの名前を行の `source` 列に付け、削除をその名前の行に限る
  - 書き口は、元のプラグインの consume の間だけ書ける
- tsutil のテーブル定義に複合主キーの指定 (`setPrimaryKey`) を足す。既定は今の通り `id` だけ
- **BREAKING** searchable をプラグインから索引の提供者にする。operation の type `saveRecord` を無くし、`searchableRecords` に `source` 列を足す。
  書き口は `put(tableDef, recordId, opt?)` と `remove(recordId)`。`type` は `tableDef` (元のプラグインの `.table` の定義) から導き、
  `createdAt` の既定は consume した operation の作成時刻 (`meta.time`。`opt.createdAt` で上書きできる)
- **BREAKING** tag の `saveTag` は tag の operation だけを返し、consume で searchable の書き口に登録する
- **BREAKING** 持ち主をまたぐ `references` (自分の `.table` に無いテーブルの列への参照) を禁止し、`define()` で検査する。
  tag の `tagRecords.recordId` はただの文字列の ID にする
- **BREAKING** ビルトインの一覧を、プラグインの一覧と索引の提供者の一覧に分ける。
  format-lock は索引の提供者のテーブル定義も固定する。searchable の固定ファイルは、body の履歴を消してテーブルだけの固定に作り直す

### 未決事項の決め方

backlog の [2] の 2 に書いた方針は、2026-11-10 の explore で決めたものをそのまま採る。この change の起票時に次を決めた (2026-11-12、ユーザーと確認)。

- searchable の固定ファイル: テーブルだけの固定に作り直し、`saveRecord` の body の履歴を消す。
  試用中でワークスペースを捨てる前提 (architecture.md の「使い始めと形式の変更」) なので、ログに残った古い `saveRecord` は扱わない
- 索引の提供者の宣言: `.dependencies` に混ぜず、別のメソッド `.indexes({...})` にする。依存先面 (`plugins`) と書き口 (`derived`) の出どころを定義の上でも分ける
- searchable の `type` はテーブル定義の名前 (`'tag'` → `'tags'`)、書き口の関数は consume ごとに `writer` を呼んで作る、`getIndexByName` を足す (design の通り)
- 他のプラグインの行を守る方法: 提供者のテーブルの主キーを (`source`, `id`) にし、書き込みの前の読み取りによる検査はしない。
  そのために tsutil のテーブル定義に複合主キーの指定 (`setPrimaryKey`) を足す (既定の振る舞いは変えない)
- `source` 列: 提供者に書かせず、`createIndexTableDef` が列と主キーを足す (tsutil は変えずに包む)
- `put` の第 1 引数は実行時だけ検査する。自分の別のテーブルを渡す誤りは、view / thumbnail の宣言 ([3]) が入ってから防ぐ
- thumbnail の無い type の検出は 3 つ目の change 以降 ([3]) に残す (backlog の通り)
- SQLite の authorizer とテーブル名の接頭辞は、この change でもやらない (backlog の通り)

## Capabilities

### New Capabilities

- `plugin-index`: 索引の提供者 (`defineIndex`) の定義、プラグインからの宣言と書き口の受け取り、書き口の store の制限 (元のプラグインの名前、consume の間だけ)、
  同期に現れないこと

### Modified Capabilities

- `plugin`: 構成に `indexes` を足す、consumer が `derived` を受け取る、持ち主をまたぐ `references` の禁止、`getPlugins` が索引の提供者も読み込む、
  ビルトインの一覧の中身、補完の場所
- `builtin-searchable`: operation による登録を、書き口 (`put` / `remove`) による登録に置き換える
- `builtin-tag`: タグの作成が searchable の operation を出さず、consume で書き口に登録する
- `format-lock`: 索引の提供者の固定ファイル (テーブルだけ) と、一覧との対応

## Impact

- client-core: `plugin/definer/` (`defineIndex`、`.indexes`、references の検査)、`plugin/type.ts`、`plugin/store.ts` (書き口の store)、
  `plugin-manager.ts` (索引の提供者の読み込み、書き口の用意)、`plugin/builtin/` (searchable、tag、一覧)
- 固定ファイル: `plugin/builtin/searchable/format.json` (作り直し)、`plugin/builtin/tag/format.json` (`tag_records` の外部キーが消える)
- test: tag、definer、plugin-manager、format-lock、補完のテストと helper (`setupPlugins` が一覧の変更に合わせる)
- client-web: `builtinPluginDefs` の使い方 (operator の呼び方は変わらない)
- ログの形式とコアの形式は変わらない。同期の振る舞いも変わらない (searchable がプラグインの一覧から消えるので、古い端末の `saveRecord` は記録されない)
- tsutil: `sql-store/interface.ts` のテーブル定義に `setPrimaryKey` を足す (メソッドの追加なので、pinipi と既存のテーブルの DDL・固定ファイルは変わらない)
- pinipi は変えない
