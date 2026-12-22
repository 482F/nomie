# workspace-handle

## ADDED Requirements

### Requirement: ハンドルの検索

画面の側のハンドルの `search(tree, page)` は、本体の検索の実行器 (search-executor) で検索し、その結果を返 SHALL す。定義の組によらず、読み込んでいないプラグインの葉は結果の `unresolved` に入る。
`open` と `select` の `watch` の読む関数も、change-notification の「読む関数の中の検索」のとおりに検索の関数を受け取 SHALL る。
閉じたワークスペースでは、core の呼び出しと同じく `WorkspaceClosedError` で失敗する。

#### Scenario: 通り道の向こうから検索する

- **WHEN** tag と message の定義で開き、タグ `a` を付けて投稿し、ハンドルの `search` でタグ `a` の木を検索する
- **THEN** その message の `source`・`id`・`type`・`createdAt` が返る

#### Scenario: 失敗する検索

- **WHEN** 葉の `query` の関数が例外を投げる木を、ハンドルの `search` で検索する
- **THEN** reject し、ハンドルの他の呼び出しはそのまま使える

#### Scenario: 受信した operation で検索し直す

- **WHEN** 同じワークスペースを 2 つの端末の層で開いて接続し、端末 b でタグ `a` の検索を読む関数を `watch` してから、端末 a でタグ `a` を付けて投稿する
- **THEN** b の結果の受け取り手が、空の結果の後に、その message を含む結果で呼ばれる

#### Scenario: 閉じたワークスペース

- **WHEN** 一覧から外したワークスペースのハンドルの `search` を呼ぶ
- **THEN** `WorkspaceClosedError` で失敗する
