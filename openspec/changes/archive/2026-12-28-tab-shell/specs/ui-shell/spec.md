## MODIFIED Requirements

### Requirement: URL の組み立てと解析

client-web の URL は、web 版は vue-router の hash history、Tauri 版は画面の中のタブごとのメモリの履歴 (「画面の中のタブ」の要件) で、どちらも同じ route と同じ path の形で次の route を持 SHALL つ:
`#/` (一覧)、`#/w/<server>/<ws>` (既定の画面に置き換える)、`#/w/<server>/<ws>/r/<type>/<id>` (1 件へのリンク。「1 件へのリンク」の要件)、`#/w/<server>/<ws>/<UI プラグイン>/<画面>` (ワークスペースの画面)、それ以外 (「この画面はありません」)。
`<server>` はサーバの URL から scheme (`^[a-z][a-z0-9+.-]*://`) を落とした文字列、`<ws>` はワークスペースの名前で、どちらも 1 つの区間に符号化 SHALL し、解析すると元の文字列に戻 SHALL る。
部品は URL を文字列で組み立てず、route の名前と params を返す関数を使 SHALL う。

#### Scenario: 符号化の往復

- **WHEN** サーバの URL `wss://relay.example.com:8443/nomie/a b` と名前 `日本語 ?#%2F/x` の項目の画面の URL を組み立て、router でその URL を解析する
- **THEN** URL の path は `/w/` の後に `/` で分かれた区間をちょうど 4 つ持ち、解析した params の `server` は `relay.example.com:8443/nomie/a b`、`ws` は元の名前である

#### Scenario: scheme を落とす

- **WHEN** `ws://localhost:25891` と `wss://localhost:25891` と `localhost:25891` から区間を求める
- **THEN** どれも `localhost:25891` である

#### Scenario: 既定の画面に置き換える

- **WHEN** `#/w/localhost:25891/ws1` に移る
- **THEN** URL は `#/w/localhost:25891/ws1/chat/timeline?q=@type:messages` になり、履歴の項目は増えない

#### Scenario: 無い画面

- **WHEN** `#/nope` に移る
- **THEN** 「この画面はありません」が描かれる
