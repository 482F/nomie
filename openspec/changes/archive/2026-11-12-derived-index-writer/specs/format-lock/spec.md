# Spec Delta

## MODIFIED Requirements

### Requirement: 固定ファイル

ビルトインの各プラグインと各索引の提供者は、定義の隣に固定ファイル (`format.json`) を持 SHALL つ。
固定ファイルは、そのプラグインの (type, 版) ごとの body のスキーマの直列化 (body-schema を参照) と、今のテーブル定義の直列化を持つ。
索引の提供者は operation を持たないので、固定ファイルの body のスキーマは空で、テーブル定義だけを持つ。
過去の版の body のスキーマは、定義から消えても固定ファイルに残る。

#### Scenario: tag の固定ファイル

- **WHEN** tag の固定ファイルを読む
- **THEN** `saveTag` の版 1 の body のスキーマと、SQL のテーブル名 `tags` `tag_aliases` `tag_relations` `tag_records` のテーブル定義がある

#### Scenario: searchable の固定ファイル

- **WHEN** searchable の固定ファイルを読む
- **THEN** body のスキーマは空で、SQL のテーブル名 `searchable_records` のテーブル定義があり、`source` 列を持ち、`source` と `id` が主キーの列である

#### Scenario: 索引の提供者のテーブルに列を足す

- **WHEN** 索引の提供者のテーブルに列を足し、固定ファイルを更新しない
- **THEN** 形式の検査が失敗する

### Requirement: プラグインの増減

形式の検査は、ビルトインのプラグインの一覧か索引の提供者の一覧にあって固定ファイルの無いものと、固定ファイルがあってどちらの一覧にも無いものがあれば失敗 SHALL する。

#### Scenario: 固定ファイルの無いプラグイン

- **WHEN** ビルトインの一覧にプラグインを足し、固定ファイルを作らない
- **THEN** 形式の検査が失敗する

#### Scenario: 一覧から消えたプラグイン

- **WHEN** 固定ファイルのあるプラグインをビルトインの一覧から外す
- **THEN** 形式の検査が失敗する

#### Scenario: 固定ファイルの無い索引の提供者

- **WHEN** ビルトインの索引の提供者の一覧に提供者を足し、固定ファイルを作らない
- **THEN** 形式の検査が失敗する
