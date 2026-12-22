## MODIFIED Requirements

### Requirement: UI プラグインの宣言

client-web は `defineUi().name(<名前>).plugins({ <キー>: <core のプラグインの定義> }).screens({ <画面>: { params: [<引数の名前>] } }).define()` で UI プラグインを宣言でき SHALL る。
宣言は、画面ごとの部品を `implement({ <画面>: <部品> })` で結びつけて、外枠に登録する値に SHALL する。宣言したすべての画面に部品が要り、宣言していない画面は渡せな SHALL い (型エラー)。
宣言の `target(<画面>, <引数>)` は、その画面の行き先 (UI プラグインと画面の名前と query) を返 SHALL し、画面の名前と引数の名前は宣言したものに型で縛 SHALL る。値が空文字列の引数は query に入れな SHALL い (URL に無い引数は空文字列として読むので、意味は変わらない)。

#### Scenario: 行き先

- **WHEN** chat の UI プラグインの宣言で `target('timeline', { q: '@type:messages', at: '' })` を呼ぶ
- **THEN** UI プラグイン `chat`、画面 `timeline`、query `{ q: '@type:messages' }` の行き先が返る

#### Scenario: 宣言していない画面と引数

- **WHEN** `target('nope', ...)`、`target('timeline', { x: '' })`、画面を 1 つ欠いた `implement` を書く
- **THEN** 型検査が失敗する

### Requirement: 宣言の composable

宣言は、その UI プラグインの画面の部品の setup で呼ぶ composable を持 SHALL つ:
`usePlugins()` (今のワークスペースの、宣言した組の公開面。`.value` を読むたびに求める)、`useParams(<画面>)` (今の URL の、宣言した引数。URL に無い引数は空文字列)、
`useCurrentUser()` (今のワークスペースのログイン中のユーザ。ログインしていなければ null)、`useWatch` (「変化を追う読み取り」の要件)、
`useLink()` (今の route のワークスペース (サーバの区間と名前) の中の行き先を作る。`screen(<行き先>)` は画面の、`record(<テーブル定義>, <ID>)` は 1 件へのリンク `r/<type>/<id>` の route を返す。部品はこれを `RouterLink` の `to` に渡す)。
`useParams` は、今の route の UI プラグインと画面が宣言と合わなければ、例外を投げ SHALL る。

#### Scenario: URL の引数

- **WHEN** `#/w/<server>/<ws>/chat/timeline` (q も at も無い) を開いた画面で `useParams('timeline')` を読む
- **THEN** 値は `{ q: '', at: '' }` である

#### Scenario: 1 件へのリンク

- **WHEN** `#/w/a:1/ws1/chat/timeline` の画面で `useLink().record(messages, 'm1')` の route に移る
- **THEN** URL は `#/w/a:1/ws1/note/view?id=m1` になる

### Requirement: 画面の置き場所

ワークスペースの画面の場所は、URL の UI プラグインと画面の名前で、登録から部品を選 SHALL ぶ。登録に無ければ「この画面はありません」を出 SHALL す。
選んだ UI プラグインの宣言した組を今のワークスペースが読み込んでいれば、その画面の部品を描 SHALL き、読み込んでいなければ「この画面は、このワークスペースでは使えません」を出 SHALL す。
開けなかった項目では、画面の場所に何も描かな SHALL い (外枠のヘッダが理由を出す)。
画面の部品は、ワークスペースのハンドルが替わると外して付け直 SHALL す (前のワークスペースの画面の状態を持ち越さない)。

#### Scenario: 読み込んでいないワークスペース

- **WHEN** プラグインの組を空にして開いたワークスペースの `chat/timeline` を開く
- **THEN** 画面の場所に「この画面は、このワークスペースでは使えません」が描かれる

#### Scenario: 別のワークスペースに移る

- **WHEN** ワークスペース A の timeline を開いた後に、ワークスペース B の timeline の URL に移る
- **THEN** B の message だけが描かれ、A への投稿で画面が読み直されない

### Requirement: 補完

`defineUi` と宣言の composable は、書きかけの位置で文脈の型から補完の候補が出 SHALL る。補完のテストは次の位置で、期待する候補が含まれることを確かめ SHALL る:
`.plugins({ ... })` の後の `.` (`screens`)、`.screens({ <画面>: { ` の後 (`params`)、`usePlugins().value.` の後 (宣言したキー)、
`usePlugins().value.<キー>.operator.` の後 (operation の名前)、`useWatch` の読む関数の `p.<キー>.core.` の後 (core の関数。`operator` と `can` は追跡用の面に無い)、
`useParams(<画面>).value.` の後 (引数の名前)、`target('` の後 (画面の名前)。

#### Scenario: 公開面の補完

- **WHEN** chat の UI プラグインの宣言で `usePlugins().value.` の位置の補完を求める
- **THEN** 候補に `message` が含まれる
