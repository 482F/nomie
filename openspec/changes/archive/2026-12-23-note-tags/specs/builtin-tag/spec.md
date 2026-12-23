# builtin-tag

## ADDED Requirements

### Requirement: 公開面から名前でタグを付ける

`addTagByName(tag, { name, displayName }, recordId)` は、tag の公開面を受け取り、手元にその名前のタグが無ければ `saveTag` (色は空) と、表示名が名前と違えば `initDisplayName` を呼んでから、`attach` を呼 SHALL ぶ。
手元にその名前のタグがあれば `attach` だけを呼び、手元のタグの表示名を変えな SHALL い。名前か表示名が規則に合わなければ、何も呼ばずに例外を投げ SHALL る。

#### Scenario: 手元に無いタグ

- **WHEN** 手元に無い名前 `b` で表示名 `B` の `addTagByName` を record に呼ぶ
- **THEN** タグ `b` ができて表示名は `B` になり、record に付く

#### Scenario: 手元にあるタグ

- **WHEN** 表示名 `A` のタグ `a` がある端末で、名前 `a`・表示名 `x` の `addTagByName` を呼ぶ
- **THEN** record に `a` が付き、表示名は `A` のまま

#### Scenario: 規則に合わない名前

- **WHEN** 名前 `A B` で `addTagByName` を呼ぶ
- **THEN** 例外を投げ、ログに operation が増えない
