# ui-plugin Specification

## Purpose

UI プラグインの仕組み: 使う core のプラグインと画面・URL の引数の宣言 (`defineUi`)、宣言から得る型付きの公開面・行き先・画面の部品の結びつけと、今の状態に追従する composable (`usePlugins`・`useWatch`・`useSearch`・`useParams`・`useCurrentUser`)、外枠への登録と画面の置き場所、補完のテスト。

## Requirements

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

### Requirement: 今のワークスペースから引く

composable は、公開面とハンドルを、inject した今のワークスペースの識別子から、宣言した組で引 SHALL き (画面がハンドルや公開面を provide しない)、識別子やハンドルが後から替わったら、それに追従 SHALL する。
`usePlugins()` は、`.value` を読むたびに、読んだ時点で読み込み済みでなければ例外を投げ SHALL る。識別子が渡されていなければ、setup で例外を投げ SHALL る。

#### Scenario: 識別子で引く

- **WHEN** timeline の画面の中の部品が `provideWorkspaceId` で別のワークスペースの識別子を渡し、その子の部品が `usePlugins` で投稿する
- **THEN** 投稿は、子に渡した識別子のワークスペースに入る

#### Scenario: 上書きした識別子が替わる

- **WHEN** 画面の中の部品が `provideWorkspaceId` で渡す識別子を、ワークスペース B から C に変え、その子の部品が `usePlugins` で投稿する
- **THEN** 投稿は C に入り、子の `useWatch` は C を読み直す

#### Scenario: ワークスペースの外で呼ぶ

- **WHEN** ワークスペースの識別子を渡していない部品が `usePlugins` を呼ぶ
- **THEN** setup が例外を投げる

### Requirement: 変化を追う読み取り

`useWatch(fn)` と `useWatch(source, fn)` は、読む関数をハンドルの `watch` で実行し、状態 (`loading`、`ready` と値、`error` と例外 の SHALL どれか) を浅い ref で返 SHALL す。部品が外れたら `watch` を止め SHALL る。
`source` (Vue の getter) の値か、今のワークスペースのハンドルが変わるたびに、前の `watch` を止めて始め直 SHALL し、その間は前の結果を残 SHALL す。
ワークスペースが閉じていて始められないか、今のワークスペースが読み込み済みでなくなったら `error` に SHALL する。

#### Scenario: 変化で読み直す

- **WHEN** message の画面で、timeline を読む `useWatch` を呼んだ後に、message を投稿する
- **THEN** 状態は `ready` で、値に投稿した message が加わる

#### Scenario: 外れたら止める

- **WHEN** `useWatch` を呼んだ部品を外した後に、message を投稿する
- **THEN** 読む関数はそれ以上実行されない

#### Scenario: 引数が変わると始め直す

- **WHEN** `useWatch(source, fn)` の `source` の値を変える
- **THEN** 前の `watch` が止まり、新しい値で読む関数が実行され、その結果が来るまで状態は前の `ready` の値のままである

### Requirement: 登録

外枠は UI プラグインの一覧を登録 SHALL する。名前が空のもの、予約語 (`r`。1 件へのリンク `r/<type>/<id>` に使う) のもの、同じ名前が 2 つあるものは、登録が例外を投げ SHALL る。
core のプラグインと同じ名前は許 SHALL す。既定の画面 (`#/w/<server>/<ws>` を置き換える先) は、登録した UI プラグインの `target` で書 SHALL く。

#### Scenario: 予約語と重なり

- **WHEN** 名前が `r` の UI プラグイン、同じ名前の 2 つの UI プラグインを、それぞれ登録する
- **THEN** どちらの登録も例外を投げる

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

### Requirement: 画面からの検索

`useWatch` の読む関数は、追跡用の面 (`source` があれば、続けてその値) の後の引数で、`watch` の検索の関数 `{ search }` を受け取 SHALL る。
宣言は composable `useSearch()` を持 SHALL ち、今のワークスペースのハンドルの `search` を返す (`.value` を読むたびに求め、読み込み済みでなければ `usePlugins()` と同じ例外を投げる)。

#### Scenario: 検索の結果を追う

- **WHEN** 画面で、`@type:messages` の検索を読む `useWatch` を呼んだ後に、message を投稿する
- **THEN** 状態は `ready` で、値に投稿した message の行が加わる
