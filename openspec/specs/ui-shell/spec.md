# ui-shell Specification

## Purpose

画面の外枠: hash history の route と URL の組み立て・解析、`#/` の一覧・開く・作る・外す、URL から登録を探すワークスペースの外枠とログインのダイアログ、端末の層につなぐ間とつなげないときの表示。あわせて `.vue` の型検査と、DOM の描画と入力を試すテストの仕組み。

## Requirements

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

### Requirement: URL から登録を探す

URL の `<server>` と `<ws>` から端末の登録を探すとき、サーバの区間と名前がともに合う項目、無ければ名前だけが合う項目を求 SHALL める。
サーバは scheme を落とした文字列の一致、名前は pinipi の正規化 (NFKC) を通した一致で比べ SHALL る。合う項目が 1 つなら見つかった、2 つ以上なら選ばせる、0 なら無い、と SHALL する。

#### Scenario: サーバと名前で合う

- **WHEN** 登録が `ws://a:1` の `ws1` と `ws://b:1` の `ws1` で、`a:1` と `ws1` で探す
- **THEN** 見つかった項目は `ws://a:1` の `ws1` である

#### Scenario: 名前だけで合う

- **WHEN** 登録が `ws://b:1` の `ws1` だけで、`a:1` と `ws1` で探す
- **THEN** 見つかった項目は `ws://b:1` の `ws1` である

#### Scenario: 名前だけで複数合う

- **WHEN** 登録が `ws://b:1` の `ws1` と `ws://c:1` の `ws1` で、`a:1` と `ws1` で探す
- **THEN** 選ばせる候補は 2 つの項目である

#### Scenario: scheme だけが違う 2 つの登録

- **WHEN** 登録が `ws://a:1` の `ws1` と `wss://a:1` の `ws1` で、`a:1` と `ws1` で探す
- **THEN** 選ばせる候補は 2 つの項目である

#### Scenario: 正規化した名前で合う

- **WHEN** 登録が `ws://a:1` の全角の `ｗｓ１` で、`a:1` と `ws1` で探す
- **THEN** 見つかった項目はその登録である

### Requirement: 端末の層につなぐ間と、つなげないときの表示

アプリは端末の層につなぐ前に描かれ、つなぐ間は「本体を用意しています」を、つなぐ処理が `TerminalSetupFailedError` で失敗したら理由を、
`TerminalClosedError` で失敗したかつないだ後に端末の層が閉じたら、別のタブが使い始めたことと再読み込みのボタンを、画面の全体に出 SHALL す。
つないだら、端末の層を部品の木に渡し (`provideTerminal`)、route の画面を描 SHALL く。

#### Scenario: つなぐ間

- **WHEN** 決着していない Promise を渡して外枠を描く
- **THEN** 「本体を用意しています」が描かれ、route の画面は描かれない

#### Scenario: つないだ後に閉じる

- **WHEN** 外枠が `#/` を描いた後に、本体の端末の層を閉じる
- **THEN** 一覧は消え、別のタブが使い始めたことと再読み込みのボタンが描かれる

#### Scenario: 形式が変わった

- **WHEN** 形式の変化を理由とする `TerminalSetupFailedError` で失敗する Promise を渡す
- **THEN** 形式の変わった持ち主が描かれる

### Requirement: 一覧と外す

`#/` は、端末の登録を登録した順に、名前・サーバの URL・状態 (開いた項目は接続の状態、開けなかった項目は理由) で並べ、開いた項目にはその画面への link を置 SHALL く。
名前かサーバの区間が空の項目が一覧にあっても、一覧は描け、その項目には link を置かな SHALL い。
登録を読めない項目 (名前とサーバの URL が null) は「登録を読めないワークスペース」と理由で描き、外せる。
項目を外す操作は、失うものを書いた確認を経てから `remove` を呼 SHALL ぶ。

#### Scenario: 外すには確認が要る

- **WHEN** 項目の「外す」を押し、確認で「やめる」を押してから、もう一度「外す」を押して確認の「外す」を押す
- **THEN** 確認には、ほかの端末が受け取っていない変更が失われることが描かれ、「やめる」の後は一覧に残り、確認の「外す」の後は一覧から消える

#### Scenario: 開けなかった項目

- **WHEN** ワークスペース DB が無い登録を持つ保存先で端末の層を用意し、`#/` を描く
- **THEN** その項目は開けなかった理由とともに描かれ、画面への link を持たない

#### Scenario: 登録を読めない項目

- **WHEN** 端末固有の DB を消したフォルダのある保存先で、`#/` を描く
- **THEN** 「登録を読めないワークスペース」と、この端末の登録のデータが見つからないことが描かれ、link は無く、確かめてから外すと一覧から消える

### Requirement: 開くと作る

開くフォームと作るフォーム (サーバの URL・サーバのパスワード・ワークスペースの名前・ワークスペースのパスワード) は、`#/` では開けたらその項目の画面に移 SHALL る。作るフォームはサーバに作ってから開く。
名前か、サーバの URL の scheme の後が空なら、フォームは送らずに理由を出 SHALL す。
失敗はフォームに出 SHALL し、`AlreadyOpenError`・`WorkspaceExistsError`・`ResultUnknownError` はそれぞれの意味を、その他は名前と message を出す。
`AlreadyOpenError` のときは、入れた設定と同じキー (`workspaceKey`) の項目が一覧にあれば、その項目への link を出 SHALL す。

#### Scenario: 開くと画面に移る

- **WHEN** `#/` の開くフォームに、到達できないサーバの URL と名前 `ws1` を入れて送る
- **THEN** 一覧に `ws1` が加わり、URL はその項目の既定の画面になる

#### Scenario: 空の名前

- **WHEN** 開くフォームに名前を入れずに送る場合と、サーバの URL に `wss://` だけを入れて送る場合
- **THEN** どちらも理由がフォームに描かれ、一覧は変わらない

#### Scenario: 同じワークスペースを開く

- **WHEN** 登録済みの項目と同じサーバの URL と名前で、開くフォームを送る
- **THEN** 一覧に既にあることと、その項目の画面への link がフォームに描かれ、一覧の項目の数は変わらない

#### Scenario: 作ってから開く

- **WHEN** 中継サーバを立て、作るフォームにその URL と新しい名前を入れて送る
- **THEN** 一覧にその名前が加わり、接続の状態がつないだになる

#### Scenario: サーバに同じ名前がある

- **WHEN** 中継サーバに既にある名前で作るフォームを送る
- **THEN** サーバに同じ名前があることがフォームに描かれ、一覧は変わらない

#### Scenario: 作れたか分からない

- **WHEN** 作る要求の途中で接続を切るサーバの URL で、作るフォームを送る
- **THEN** 作れたか分からないことがフォームに描かれ、作るボタンを再び押せる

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

### Requirement: ログインのダイアログ

ワークスペースの外枠は、ログインしていなければ「ログイン」を、していれば「ログアウト」を置 SHALL く。「ログイン」はダイアログで handle と表示名を受け取り、
handle が規則に合わなければ送らずに規則を出 SHALL し、合えば `login` を呼 SHALL ぶ。ログインは route にしな SHALL い (URL を変えない)。
handle の規則は client-core の 1 つの module に置き、本体と画面の両方がそれを使 SHALL う。

#### Scenario: ログインする

- **WHEN** 外枠の「ログイン」を押し、規則に合う handle と表示名を入れて送る
- **THEN** 外枠にそのユーザが描かれ、「ログアウト」が描かれ、URL は変わらない

#### Scenario: 規則に合わない handle

- **WHEN** ダイアログに規則に合わない handle を入れて送る
- **THEN** 規則がダイアログに描かれ、ログイン中のユーザは変わらない

#### Scenario: ログアウトする

- **WHEN** ログインした外枠で「ログアウト」を押す
- **THEN** 「ログインしていません」と「ログイン」が描かれる

### Requirement: 部品の型と DOM の振る舞いを check で確かめる

`pnpm run check` は、`.vue` のテンプレートの型の誤りで失敗 SHALL し、`*.dom.spec.ts` を DOM のある環境で動か SHALL す。
DOM のテストの本体の側 (端末の層・保存先・中継サーバ) は、画面の側と別のスレッドで動か SHALL す。
DOM のテストが import できる test の helper は、DOM の helper だけと SHALL する (lint)。DOM のテストでない spec が DOM のある環境で動いたら、失敗 SHALL する。
部品は、URL を文字列で組み立てな SHALL い (lint)。

#### Scenario: テンプレートの型の誤り

- **WHEN** `client-web/src/shell` の `.vue` のテンプレートに、無いプロパティの参照を書く
- **THEN** `pnpm run type-check` が失敗する

#### Scenario: DOM のテストが同じプロセスの本体の側を使う

- **WHEN** `*.dom.spec.ts` が `helper/terminal.ts` か `helper/convergence.ts` を import する
- **THEN** `pnpm run lint` が失敗する

#### Scenario: DOM のテストでない spec が DOM の環境で動く

- **WHEN** `*.dom.spec.ts` でない spec の先頭に `// @vitest-environment happy-dom` を書く
- **THEN** `pnpm run test` が失敗する

#### Scenario: 部品が URL を文字列で書く

- **WHEN** `client-web/src/shell` の部品が `router.push('/w/a/b/message/timeline')` か `<RouterLink to="/w/a/b">` を書く
- **THEN** `pnpm run lint` が失敗する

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

### Requirement: 接続の設定を変えるフォーム

`#/` の開いた項目は「接続の設定」を持ち、押すと、サーバの URL (今の値)・サーバのパスワード・ワークスペースのパスワードの欄を持つフォームを項目の中に出 SHALL す。
保存したパスワードは出さず、パスワードの欄を空のまま送ると、そのパスワードは変えな SHALL い。フォームには、この端末に保存した設定だけを変えることと、前に保存したパスワードが残らないことを書 SHALL く。
パスワードの欄は、ブラウザが保存したパスワードで埋めないように `autocomplete="new-password"` を持 SHALL つ。
送ると `changeConnection` を呼び、成功したらフォームを閉じ、項目のサーバの URL と接続の状態が新しくなる。
サーバの URL の scheme の後が空なら、送らずに理由を出 SHALL す。失敗はフォームに出 SHALL し、`AlreadyOpenError` はその意味を、その他は名前と message を出す。
開けなかった項目には「接続の設定」を置かな SHALL い。
ワークスペースのログインの失敗の文言は、パスワードが違う場合と、サーバにワークスペースが無い場合の両方を書 SHALL く。

#### Scenario: URL を変える

- **WHEN** 到達できないサーバの URL で開いた、中継サーバにあるワークスペースの項目の「接続の設定」を押し、URL だけを中継サーバのものに変えて送る
- **THEN** フォームは閉じ、項目のサーバの URL は新しく、接続の状態が接続済みになる

#### Scenario: パスワードを入れ直す

- **WHEN** 誤ったワークスペースのパスワードで開いて失敗になった項目で、正しいパスワードを入れて送る
- **THEN** 接続の状態が接続済みになる

#### Scenario: 空の URL

- **WHEN** URL を `wss://` だけにして送る
- **THEN** 理由がフォームに描かれ、項目のサーバの URL は変わらない

#### Scenario: ほかの項目と同じ URL

- **WHEN** 同じ名前の別の項目の URL を入れて送る
- **THEN** 一覧に既にあることがフォームに描かれ、項目は変わらない

#### Scenario: やめる

- **WHEN** フォームに値を入れてから「やめる」を押し、もう一度「接続の設定」を押す
- **THEN** フォームは今の URL と空のパスワードの欄で描かれ、項目は変わっていない

#### Scenario: 前の URL の画面

- **WHEN** 同じ名前の登録がほかに無い項目のサーバの URL を変えてから、前のサーバの区間を持つ `chat/timeline` の URL に移る
- **THEN** 外枠に、その項目の名前と新しいサーバの URL が描かれる
