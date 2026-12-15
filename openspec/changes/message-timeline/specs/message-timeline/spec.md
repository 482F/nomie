## ADDED Requirements

### Requirement: timeline の画面と q

message の UI プラグインは画面 `timeline` (引数 `q`) を持 SHALL つ。q が (前後の空白を除いて) `@type:messages` なら timeline を描 SHALL き、それ以外 (空を含む) は「この検索はまだ使えません」と q を出 SHALL す。
既定の画面は `message/timeline?q=@type:messages` と SHALL する。

#### Scenario: 使えない q

- **WHEN** `message/timeline?q=hello` を開く
- **THEN** 「この検索はまだ使えません」と `hello` が描かれる

### Requirement: timeline の各件

timeline は、削除されていない message を (作成時刻, ID) の古い順に上から並べ、各件に投稿者 (null なら「名前なし」)・作成時刻・本文 (改行を保つ)・編集済みと競合の印を出 SHALL す。

#### Scenario: 編集と削除の反映

- **WHEN** timeline を描いた後に、別の端末で、描いている message を 1 件編集し、1 件削除して、同期する
- **THEN** 編集した件は新しい本文と編集済みの印で描かれ、削除した件は描かれない

### Requirement: 開いたときと読み足し

timeline は、開いたら最新の 50 件を描いて下端に合わせ SHALL る。上端まで読み進めたら、表示中の最古の件より前の 50 件を読み足 SHALL し、読み足す前に見ていた位置 (下端からの距離) を保 SHALL つ。
読み足して 50 件に満たなければ、先頭に届いたとして、それ以上読み足さな SHALL い。描いた件でスクロールできない (要素が埋まらない) ときは、先頭に届くか埋まるまで読み足 SHALL す。

#### Scenario: 最新の 50 件

- **WHEN** message が 60 件あるワークスペースの timeline を開く
- **THEN** 新しい方の 50 件が描かれ、下端に合わさる

#### Scenario: 上端で読み足す

- **WHEN** 60 件のワークスペースの timeline を開き、上端までスクロールする
- **THEN** 60 件が描かれ、それまで最上にあった件が同じ位置に見えている

### Requirement: 新着

timeline は、下端にいる間は新着に追従 SHALL し (加わった件を描いて下端に合わせる)、下端を離れたら、表示中の最後の件より後の件を描かずに「新着 N 件」を出 SHALL す (100 件以上は「新着 100 件以上」)。
「新着 N 件」を押すか、下端まで戻ると、新着を描いて追従に戻 SHALL る。作成時刻が表示中の範囲に入る件 (後から同期されたオフラインの投稿) は、範囲の途中に描き SHALL 、新着に数えな SHALL い。
表示中の範囲は、変化 (`changed`) のたびに読み直 SHALL す。

#### Scenario: 下端で追従する

- **WHEN** 下端にいる timeline に、別の端末からの投稿が同期される
- **THEN** その投稿が最後に描かれ、下端に合わさる

#### Scenario: 離れていれば数える

- **WHEN** 上にスクロールした timeline に、別の端末からの投稿が 2 件同期される
- **THEN** 投稿は描かれず「新着 2 件」が描かれ、押すと 2 件が描かれて下端に合わさる

#### Scenario: 途中に入った投稿

- **WHEN** 上にスクロールした timeline に、作成時刻が表示中の 2 件の間にある投稿が同期される
- **THEN** その投稿は 2 件の間に描かれ、新着の表示は出ない

### Requirement: 投稿欄

timeline は、今のワークスペースでログインしている間だけ投稿欄を出 SHALL し、ログインしていなければその場所に「ログインして投稿」を出 SHALL す。
投稿欄は本文だけを持ち、空白だけの本文は送らな SHALL い。送る間は送るボタンを押せな SHALL い。Enter で送り、Shift+Enter で改行し、文字の変換中の Enter では送らな SHALL い。
送れたら本文を空にして、下端に移って追従 SHALL する。失敗したら理由を出し、本文を残 SHALL す。

#### Scenario: ログインの前後

- **WHEN** ログインしていない timeline を開き、外枠のダイアログでログインする
- **THEN** 初めは「ログインして投稿」が描かれ、ログインすると投稿欄が描かれる

#### Scenario: 投稿する

- **WHEN** ログインした timeline の投稿欄に本文を入れて Enter を押す
- **THEN** 本文が空になり、投稿した message が最後に、ログインしたユーザを投稿者として描かれる

#### Scenario: 変換中の Enter

- **WHEN** 変換中 (`isComposing`) の Enter を押す
- **THEN** 何も送られず、本文が残る

#### Scenario: 送れない

- **WHEN** ワークスペースが閉じた後に投稿欄から送る
- **THEN** 理由が描かれ、本文が残る
