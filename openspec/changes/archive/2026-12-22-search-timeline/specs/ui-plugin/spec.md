# ui-plugin

## ADDED Requirements

### Requirement: 画面からの検索

`useWatch` の読む関数は、追跡用の面 (`source` があれば、続けてその値) の後の引数で、`watch` の検索の関数 `{ search }` を受け取 SHALL る。
宣言は composable `useSearch()` を持 SHALL ち、今のワークスペースのハンドルの `search` を返す (`.value` を読むたびに求め、読み込み済みでなければ `usePlugins()` と同じ例外を投げる)。

#### Scenario: 検索の結果を追う

- **WHEN** 画面で、`@type:messages` の検索を読む `useWatch` を呼んだ後に、message を投稿する
- **THEN** 状態は `ready` で、値に投稿した message の行が加わる
