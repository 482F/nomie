# Proposal

## Why

tag には `tagRecords` テーブルがあるのに、record にタグを付ける operation も外す operation も無い。message の `post(text, tagIds)` ([3]) は、tag の付ける operation を混ぜて返す前提である。
同じ組を複数の端末が並行に付け外ししても収束する必要があり、付け外しは、waiting (参照先のタグがまだ届いていない) と競合の解決 (LWW) を実物で試せる最初の consume になる。

backlog の [2]「プラグインの面と派生データの書き口」の 4 つ目の change にあたる (1〜3 の `plugin-faces`、`derived-index-writer`、`consume-result` は作成済み)。

## What Changes

- tag に operation の type `attach` と `detach` (どちらも版 1、body は `{ tagId, recordId }`) を足す。
  依存先面と公開面の `operation.attach(tagId, recordId)` / `operation.detach(tagId, recordId)` は、1 組につき 1 件の operation を返す
- 競合は (タグ, record) の組ごとの LWW にする。`tagRecords` の行に、付いているか (`attached`) と、最後に書いた operation の (`lamport`, `operationId`) を持ち、
  受け取った operation の方が後のときだけ書き換える。外した組も `attached = false` の行として残す (付いていない組の `detach` も行を作る)
- consume するとき、タグがまだ無ければ `WaitingError` を投げる (`attach` と `detach` の両方)。受信した operation は waiting になり、タグが届いたあとに再試行される
- core に `getTagsByRecordId(recordId)` を足す。その record に付いているタグを返す
- **BREAKING** `tagRecords` のテーブル定義を変える (`id` 列を無くし、`lamport`、`operationId`、`attached` を足し、主キーを組 (`recordId`, `tagId`) にする)。
  今は `tagRecords` に書く operation が無いので、固定ファイルを更新するだけ
- **BREAKING** (tsutil) `createTableDef` に、作成時の主キーの指定 (`primaryKey`: 列の名前の配列) を足す。主キーに `id` を含まず、`id` も定義しない表は `id` 列を持たない (型でも)。
  省略時の振る舞いは今と同じ。後から主キーを変える `setPrimaryKey` は、これに置き換えて消す (呼び出し元は nomie の `createIndexTableDef` だけ)
- `query.hasTag` の条件を、`tagRecords.tagId` が該当するタグのどれかで、かつ付いている (`attached`) 行にする (backlog [5] の既知の問題も直す)

### 未決事項の決め方

backlog の [2] の 4 に書いた方針は、2026-11-10 の explore で決めたものをそのまま採る
((タグ, record) の組ごとの LWW、外した組も行を残す、record の存在は検査しない、alias・親子関係・folder は扱わない)。
この change の起票時に次を決めた (2026-11-12、ユーザーと確認)。

- operation: type は `attach` / `detach` の 2 つで、body は 1 組だけ持つ。operation の関数の名前がそのまま type になり、
  自分の operation は 1 件しか返せない (plugin の「operation の生成」) ため、1 つの type (`setAttached`) にまとめると面の名前もそうなる。
  複数のタグを付けるときは、組の数だけ `operation.attach` を呼んで並べる (body に配列を持たせると、LWW の単位と operation の単位がずれる)
- 行の形: 付いているかと最後に書いた operation の (`lamport`, `operationId`) を同じ行に持ち、主キーを組にする。LWW で負けた operation は何も書かず、ログの状態は applied のまま
  (ignored は allow で拒否したときだけ)
- tsutil の変更: 起票のあとの調べで、tsutil の表は必ず `id` 列を持ち、組を主キーにすると値を入れようの無い `id` 列が残ることが分かった。
  `id` の意味をねじる回避策 (最後の operation の ID を `id` に入れる) ではなく、tsutil で `id` を必須にしないことにした (ユーザーと確認。組を主キーにする表は、[3] の未読 U1 やリアクションでも出る)。
  形は、作成時の主キーの指定 (`primaryKey`) にして `setPrimaryKey` を消す (design の 7)
- タグが未着のとき: consumer が `WaitingError` を投げる。`tagRecords.tagId` は `tags.id` の外部キーで、そのまま書くと外部キーの違反で broken になり、受信では再試行されないため。
  allow には置かない (許可の判定に存在の確認を混ぜない)。外部キーを外す案は、waiting を試すという目的に反するので採らない
- allow: 書かない (誰でも付け外せる)。ログインを作るまで user はすべて null で、record の作成者も tag からは分からない。許可は [3] の未決事項に残す
- 読む面: core の `getTagsByRecordId(recordId)` だけを足す。表示中の record をまとめて取る形 (`decorate(recordIds)`) は [3] の画面のときに考える
- `hasTag`: `attached` での絞り込みと、条件の列 (`tags.id` → `tagRecords.tagId`) をこの change で直す。検索の実行器 ([5]) が無いので、返す条件の形だけを確かめる
- 名前は backlog の通り `attach` / `detach`。LWW の汎用の helper は作らない (`compareOperations` で足りる。[3] の message の編集で 2 つ目ができたら考える)
- recordId は今の通りただの文字列で、元のプラグインの名前を持たない。URL の `/r/<recordId>` と同じく、ワークスペースの中で一意とみなす

## Capabilities

### New Capabilities

(なし)

### Modified Capabilities

- `builtin-tag`: タグの付け外し (operation、LWW、未着のタグでの waiting)、record に付いたタグの取得、`hasTag` の条件 (付いている行だけ、`tagRecords.tagId`)、`tagRecords` のテーブル定義

## Impact

- tsutil: `src/sql-store/interface.ts` (`createTableDef` の `primaryKey`、`setPrimaryKey` の削除、`id` 列の無い表の `init` と `createNewId`) と、そのテスト (`interface.spec.ts`、`node-sqlite.spec.ts`)。
  tsutil のコミットは nomie と別に作る
- client-core: `plugin/builtin/tag/` (`index.ts` に schema・consumer・operation・core・repository の関数、`table.ts` の `tagRecords`)、
  `plugin/definer/define-index.ts` (`createIndexTableDef` を `primaryKey` の指定に移す。提供者のテーブルの形は変わらない)
- 固定ファイル: `plugin/builtin/tag/format.json` (`attach` / `detach` の版 1 の body を足し、`tag_records` のテーブル定義を上書きする)
- test: `test/src/client-core/plugin/builtin/tag.spec.ts` (付け外し、LWW、waiting、取得、`hasTag` の条件)
- document: `backlog.md` の [2] の 4 と [5] の既知の問題、`architecture.md` の「競合の解決はプラグインごとに決める」の状態
- ログの形式・コアの形式・同期の振る舞いは変わらない。client-web は変えない。
  pinipi は変えない (`createTableDef` を主キーの指定なしで使い、`setPrimaryKey` は使っていない。tsutil を変えたあとで pinipi の `pnpm run check` を通す)
