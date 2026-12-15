## MODIFIED Requirements

### Requirement: ワークスペースの画面の外枠

ワークスペースの画面の route は、URL から登録を探し、見つかったらその識別子を、そうでなければ null を `provideWorkspaceId` で下に渡 SHALL す。
見つかったら、外枠に名前・サーバの URL・接続の状態・ログイン中のユーザを出 SHALL し、画面の場所に、URL の UI プラグインと画面の名前で登録から選んだ画面を描 SHALL く (ui-plugin の「画面の置き場所」)。
選ばせるときは候補を並べ、選ぶとその項目の URL (同じ画面と query) に移 SHALL る。無いときは「このワークスペースは開いていません」と、サーバ (`wss://` と区間) と名前を入れた開くフォームを出 SHALL す。
名前だけで見つかったときは URL を書き換えな SHALL い。

#### Scenario: 見つかる

- **WHEN** 登録済みの項目の `message/timeline?q=@type:messages` の URL に移る
- **THEN** 外枠に名前・サーバの URL・接続の状態が描かれ、画面の場所に message の timeline が描かれる

#### Scenario: 登録していない画面

- **WHEN** 登録済みの項目の `nope/timeline` の URL に移る
- **THEN** 外枠が描かれ、画面の場所に「この画面はありません」が描かれる

#### Scenario: 開いていない

- **WHEN** 登録に無い `#/w/a:1/ws9/message/timeline` に移る
- **THEN** 「このワークスペースは開いていません」と、サーバの URL が `wss://a:1`、名前が `ws9` の開くフォームが描かれる

#### Scenario: 開いていない画面から開く

- **WHEN** 登録に無い `#/w/a:1/ws9/message/timeline?q=x` で、到達できないサーバの URL に直して開くフォームを送る
- **THEN** URL は変わらず、外枠に `ws9` が描かれる

#### Scenario: 選ぶ

- **WHEN** 登録が `ws://b:1` の `ws1` と `ws://c:1` の `ws1` で、`#/w/a:1/ws1/message/timeline?q=x` に移り、候補の `ws://c:1` を選ぶ
- **THEN** URL は `#/w/c:1/ws1/message/timeline?q=x` になり、外枠に `ws://c:1` が描かれる

#### Scenario: 名前だけで見つかる

- **WHEN** 登録が `ws://b:1` の `ws1` だけで、`#/w/a:1/ws1/message/timeline` に移る
- **THEN** URL は変わらず、外枠に `ws://b:1` が描かれる

#### Scenario: 外すと開いていないになる

- **WHEN** 見つかった画面を描いた後に、端末の層でその項目を `remove` する
- **THEN** 「このワークスペースは開いていません」が描かれる
