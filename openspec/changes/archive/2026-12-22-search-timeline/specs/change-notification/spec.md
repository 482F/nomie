# change-notification

## ADDED Requirements

### Requirement: 読む関数の中の検索

`watch` の読む関数は、追跡用の面に加えて、検索の関数 `search(tree, page)` (search-executor と同じ引数と結果) を受け取 SHALL る。
読む関数の 1 回の実行で `search` を呼んだら (失敗した検索を含む)、読み込んだすべてのプラグインを、その実行の依存と SHALL する。
`search` を使える間は、追跡用の面と同じである (終わった後に呼ぶとエラーになる)。

#### Scenario: 一致するものが増える

- **WHEN** タグ `a` の検索を読む `watch` の後で、既にある message にタグ `a` を付ける
- **THEN** 読む関数が実行し直され、その message を含む結果が受け取り手に渡される

#### Scenario: 葉に出てこないプラグインの変化

- **WHEN** 条件の無い木の検索を読む `watch` の後で、message を投稿する
- **THEN** 読む関数が実行し直され、その message を含む結果が受け取り手に渡される

#### Scenario: 失敗した検索

- **WHEN** 失敗する検索を読む `watch` が例外を渡した後で、message を投稿する
- **THEN** 読む関数が実行し直される

#### Scenario: 検索しなければ依存は変わらない

- **WHEN** tag の core だけを読む `watch` の後で、message を編集する
- **THEN** 読む関数は実行し直されない

#### Scenario: 実行が終わった後の検索

- **WHEN** 読む関数が `search` を外に持ち出し、実行が終わった後で呼ぶ
- **THEN** エラーになる
