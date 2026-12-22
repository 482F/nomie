## MODIFIED Requirements

### Requirement: URL の組み立てと解析

client-web の URL は vue-router の hash history で、次の route を持 SHALL つ:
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

### Requirement: ワークスペースの画面の外枠

ワークスペースの画面の route は、URL から登録を探し、見つかったらその識別子を、そうでなければ null を `provideWorkspaceId` で下に渡 SHALL す。
見つかったら、外枠に名前・サーバの URL・接続の状態・ログイン中のユーザを出 SHALL し、画面の場所に、URL の UI プラグインと画面の名前で登録から選んだ画面を描 SHALL く (ui-plugin の「画面の置き場所」)。
選ばせるときは候補を並べ、選ぶとその項目の URL (同じ画面と query) に移 SHALL る。無いときは「このワークスペースは開いていません」と、サーバ (`wss://` と区間) と名前を入れた開くフォームを出 SHALL す。
名前だけで見つかったときは URL を書き換えな SHALL い。

#### Scenario: 見つかる

- **WHEN** 登録済みの項目の `chat/timeline?q=@type:messages` の URL に移る
- **THEN** 外枠に名前・サーバの URL・接続の状態が描かれ、画面の場所に chat の timeline が描かれる

#### Scenario: 登録していない画面

- **WHEN** 登録済みの項目の `nope/timeline` の URL に移る
- **THEN** 外枠が描かれ、画面の場所に「この画面はありません」が描かれる

#### Scenario: 開いていない

- **WHEN** 登録に無い `#/w/a:1/ws9/chat/timeline` に移る
- **THEN** 「このワークスペースは開いていません」と、サーバの URL が `wss://a:1`、名前が `ws9` の開くフォームが描かれる

#### Scenario: 開いていない画面から開く

- **WHEN** 登録に無い `#/w/a:1/ws9/chat/timeline?q=x` で、到達できないサーバの URL に直して開くフォームを送る
- **THEN** URL は変わらず、外枠に `ws9` が描かれる

#### Scenario: 選ぶ

- **WHEN** 登録が `ws://b:1` の `ws1` と `ws://c:1` の `ws1` で、`#/w/a:1/ws1/chat/timeline?q=x` に移り、候補の `ws://c:1` を選ぶ
- **THEN** URL は `#/w/c:1/ws1/chat/timeline?q=x` になり、外枠に `ws://c:1` が描かれる

#### Scenario: 名前だけで見つかる

- **WHEN** 登録が `ws://b:1` の `ws1` だけで、`#/w/a:1/ws1/chat/timeline` に移る
- **THEN** URL は変わらず、外枠に `ws://b:1` が描かれる

#### Scenario: 外すと開いていないになる

- **WHEN** 見つかった画面を描いた後に、端末の層でその項目を `remove` する
- **THEN** 「このワークスペースは開いていません」が描かれる

## ADDED Requirements

### Requirement: 1 件へのリンク

外枠は、type (record のテーブル定義の名前) ごとに、その record の 1 件を開く画面の表を持 SHALL つ。表の行き先は、登録した UI プラグインの `target` で、record の ID から作 SHALL る。
`#/w/<server>/<ws>/r/<type>/<id>` に移ったら、表で type を引き、その行き先 (同じサーバの区間と名前) に置き換え SHALL る (履歴の項目を増やさない)。表に無い type なら「この画面はありません」を描 SHALL く。
表の type は、テーブル定義から取 SHALL り (文字列で書かない)、同じ type が 2 つあれば表を作るときに例外を投げ SHALL る。type `messages` の行き先は note の画面 `view` と SHALL する。
1 件へのリンクの route も、ワークスペースの登録は探さない (置き換えた先の画面の route が探す)。

#### Scenario: message の 1 件

- **WHEN** `#/w/localhost:25891/ws1/r/messages/m1` に移る
- **THEN** URL は `#/w/localhost:25891/ws1/note/view?id=m1` になり、履歴の項目は増えない

#### Scenario: 表に無い type

- **WHEN** `#/w/localhost:25891/ws1/r/nope/x` に移る
- **THEN** 「この画面はありません」が描かれる

