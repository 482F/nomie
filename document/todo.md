rpc の作成

- [x] エラー時に throw
- [x] string ではなくオブジェクトをそのまま rawListener, rawSender に渡す - 付加プロパティが多く、JSON.stringify が多段で発生するため
- [x] rpc のテスト作成・テスト機構の作成
- [x] データ管理
    - [x] sql をそのまま使うのはしょうがないのでそうする (良い感じに抽象化するには sql は複雑すぎる。inner join とかサブクエリとか)
    - [x] データを扱うディレクトリを切って、server の workspace とかはそこに置く。workspaceManager はまた別のところに置くのが良さそう
- [x] server の作成
- [x] サーバパスワード認証
- [x] メッセージを受信 -> 全クライアントに送信
- [x] c2cRpc
    - サーバは暗号化されたメッセージを中継するので、そもそもクライアントがどういうリクエストをしようとしているのかが分からない
    - broadcast やら最新の lastSyncDate を持つクライアントからの同期処理やらはクライアント側でやってもらう
- [x] クライアント切断後に他クライアント接続で死んだクライアント id が配布される問題の test 化
- [x] ハッシュ回数の制御
- [ ] 単一接続で複数クライアント
    - [x] communicator で単一接続複数クライアントを実現する
    - [x] ユーザから来た clientId を使う。他の接続と混同しないように
        - [ ] テストも
    - [x] dummy の実装
    - [x] セッション管理、親セッションから子を生成し、子が自身を close したら配下から除去。全て close されたら自身も close し、更に親に通知 (存在すれば)
        - [x] 物理セッションの close は実装したが、仮想セッションの close は実装してなくない？
    - [ ] セッション使い回しテスト
        - [ ] WebSocket をデフォルト値付きで外部から渡せるようにし、テスト時に extends したものを渡す
- [x] relay は relayedDatetime だけでなく、クライアントからの返答も返す
    - 同一のリクエストなら一回の通信で済ませたいので、複数クライアントへの送信は残し、Promise.allSettled みたいな感じで結果を得る
    - 単一クライアント用にラップしたメソッドも定義したい
    - [ ] response のテスト
- c2cRpc
    - [x] テスト実装
- [x] 複数 sqlite ファイルを開けるように
    - どうするべきかな・・・connect メソッドを生やして、それを実行したら Store が取れる、とかだと、connect に fileName を渡さないといけないんだよね・・・
    - sqlite 用、postgres 用、mysql 用の接続ロジックを持った injectable を用意し、sql-store でそれぞれ dependencies に追加、connectSqlite, connectPostgres みたいなメソッドを生やし、アプリケーションではそれを呼ぶ
    - どうせ接続方法を増やすにしても設定で接続タイプ: sqlite みたいなのにはなるので、それをもとにメソッドを選べば良い。現状は sqlite しか実装しないので、メソッドも connectSqlite のみ
    - 結局 scope を切れるようにした
- 下記はあとまわし
    - 通信の暗号化
    - ユーザ認証 (そもそもなりすましができるので実装するか決めていない)
    - 非クライアントからのメッセージ (メモリに保持し、クライアントが接続してきたときに一括で broadcast)
        - chrome 拡張機能や RSS などで使用
- [x] ワークスペースの UR
- [x] invalid toClientIds (pinipi: yarn run test)
- [x] node-sqlite test 修正
    - [x] 各 repository 修正
- [x] REFERENCE
- [x] ~~列定義を ALTER 化~~
    - 不要。必要になったときに migration を作る
- [x] ~~他の plugin への操作、tableDef をもとに table を操作するインスタンス、pluginManager を inject する必要があるが、plugin の inject 順序はどうする？やっぱり、injectable の遅延評価・ループ検出を実装するしかないか~~
    - いや、register と getInjected は別だったかな？pluginManager.register に渡して pluginI を得る、pluginManager.getPlugin に pluginI を渡して plugin を得る？
    - [x] scope を引き継いで inject する、みたいな機構が無い (main は新しい scope を作るのみ) なので、それを作る
        - [x] テスト
    - [x] テーブル操作。sqlite, postgresql などそれぞれの実装を受け取って、プロパティをもとに呼び出すものを決める repositoryManager を作る。workspaceRepository は saveAll などのメソッドを定義し、workspaceRepository/sql では repositoryManager を依存にしてそこから store を受け取り、処理する
        - [x] これは要らんかも？単純に sqlStore を dependencies に入れて、main 側などで分岐させれば良いのでは？
            - register だけではグローバルに登録されないので、scope 下で好きな実装を改めて register -> init できる (pluginManager 参照)
- [x] sql blob 対応
- [x] uuid を blob にするのは良いけど、message とかは外部のサービスから編集ができるように `rss-${url}-${datetime}` みたいな ID も想定している。これも blob にするべきか、それとも string のままにするべきか
    - string のままにするべきっぽい
- [ ] uuid (https://github.com/uuidjs/uuid)
- [x] logger
- [ ] recordMap, binaryMessageCodec で内部のバッファサイズをプロパティに追加し、テストで確認
    - ただ、型としては存在しないようにしたい。あくまでテスト用
- [ ] plugin をほかから import するとき、内部の Symbol が異なることにより injectable が動かなくなるのでは？まあ、実際に動かしてみないと分からん
- [x] バイナリ転送
    - [x] バイナリを分割できるようにする。バイナリで、先頭 n ビットがメタデータの長さ、次にメタデータ、最後に本文、みたいな？要検討
    - [x] websocket に乗せる
        - pinipi/server/src/communicator/websocket.ts の JSON.parse, JSON.stringify あたり
        - u8a が混ざった場合のパースを考えていなかった。readableStream, writableStream にして、u8a を流す
    - [x] websocket 通信を c2c で暗号化
        - [x] 共通鍵暗号
        - [x] c2c 暗号は server が復号できないようにしたいが、ワークスペースのパスワードは知っている。元のパスワードを適当にハッシュ化したものを server 認証用のパスワードにする？そうした場合、セキュリティリスクは？
        - マスターパスワードを、c2c 用と c2s 用にそれぞれ HKDF で処理？して作り直せば良いっぽい
    - 偶然見付けた [WebSocketを用いたバイナリデータ送受信における、ブラウザ固有のバイトオーダー（Endianness a.k.a Byte ordering）の扱い方](https://qiita.com/szit/items/62c6f8390ed2faad40a0)
- [x] condition の OR と AND について
    - query.hasTag で、タグのエイリアスでも検索できるよう、OR 検索を query 内で表現する必要がある
- [ ] rpc を受け取って、operation を送信、受信して consume できるようにする
    - operator.ts
        - 名前が悪い
        - relayedDatetime を受け取ってどうする？というか、relayedDatetime をもとに後勝ちにする仕組みは？
        - ReturnType<connect> を受け取るのはどうなのさ。でも vue の文脈無しに再接続を自動で、みたいなのは難しそう
            - operator は injectable だけど、c2cCommunicator は injectable のあとに connect しなきゃいけなくて、ライフタイムが異なるものが一緒になってるのが気持ち悪い？
        - [ ] いまさらなんだけど、client A, B がオンラインで lastRelayedDatetime を更新。その後 A, B がオフライン、C, D がオンラインで lastRelayedDatetime を更新すると、A, B の情報が C, D に行かないのでは？
            - なので、各端末ごとに actorId を持っておき、actor は operation を生成するたびに自身の counts[plugin][actor] をインクリメント、各 actor の最終 count を持っておき、同期リクエストにそれを渡して持っていないものを貰う
    - [ ] ちょっと実装方針が良く見えていないので、client-web で適当に動くものを作る
    - [ ] plugin-manager でやる？インターフェースとしては
        - vue で injectable 下のそれから plugins.tag などで plugin のインスタンスを受け取る
        - plugin.operator.some() 実行で、内部では operation を生成、自身で comsume しつつ、配布
            - operator と table だけ外部に出せば良さそう。core や query、consume などは内部で使うものなので、画面からは operator だけ見る
            - 配布・配布できなかった operation の管理・再配布の処理は synchronizer 的なものを作る
            - [ ] この内部用の完全な plugin と、公開用の部分的な plugin の両方の管理を plugin-manager でやろうとしてるのでとっちらかってるのかも。plugin-manager は今の通り内部用の管理、外部用の管理は別の何かを作ろう
        - consume 結果変化があった値を画面上で更新する
            - これが、どこに変更があるかをどこにどうやって定義する？
            - たとえば、メッセージの編集があったとき、メッセージ一覧画面ではリアルタイムで変更されてほしい。でも、検索結果画面でも変更されるのは厳しい？
            - 画面上に表示されている項目のそれぞれが属する record の変化を addEventListener するとか？変化があったらその record の情報だけ再取得して、再レンダリングは vue が勝手にやってくれる
            - useRecord(plugins.tag.table.tags, recordId) 的な。テーブル全体とかも
            - なので、consume の結果、どの record に変化があったかを返せば良さそう
- [ ] トランザクション
- [x] operation と consume は 1:1、core からは自身にアクセスできないので、複数の operation を返す単一の処理を実現できない。どうしたものか
    - tag create 時には tag の operation と searchable の operation が生成されてほしい
    - core から operation を返すようにするのは筋が悪そうなので、どうにかして operation から複数の operation を返すようにする
- [ ] client-core の作成
    - [x] c2cRpc のひながたを s2cRpc.createServer と c2sRpc.createClient から作るやつを pinipi/client に作成
    - c2cRpc の実際のメソッド一覧を nomie/client-core に作成
    - [x] s2cRpc.createServer, c2sRpc.createClient の websocket 実装は pinipi/client に作っちゃっても良いかも
    - c2cRpc は operation のやりとりのみ。operation を受けて実際に操作するサービスを別に作る
        - メッセージの作成、変更、タグなど
    - client-web と平行して
    - [x] plugin-definer の作成。builder パターンのものを実装
    - operation
        - [ ] message, reaction, file はそれぞれビルトインプラグインとして定義
        - [ ] message は reaction, file に依存する
        - [ ] プラグインは repository と service を持つ。plugin manager は operation を読み、対応するプラグインの service に投げる
        - メッセージを TODO に追加、みたいなのはどーすんのよ
            - [ ] メッセージから todo plugin 関連登録、みたいな導線を用意する必要がある？
                - 任意のレコードに対して汎用的に用いることができる機能、という定義
            - TODO されたメッセージを赤くしたい、とかの双方向の依存をどうするかみたいな問題も
                - message -> todo の非必須依存を定義して、とか考えたけど、これだとビルトイン以外では使えない
                - 結局 message に外部から弄れるプロパティを生やすしかなさそう。slack だと「後で」は bg:lightblue になる。bg が外からいくらでも弄れると困るので、バッヂを生成できるとか？
        - tag (folder?) について
            - 要件が固まってない。良い感じに使えるのが欲しい
            - 横断的に管理できるのが良いので、リアクションとかと似たような感じになる？
            - [ ] 各 plugin から tag に依存して、検索ができる (note とかなら上部に一覧表示される) くらいで良さそう
        - 複数 view について
            - [ ] message だけど、note としても見たい、のようなことを考えていた気がする
            - view は plugin と 1:1 ではなく、対応する plugin を列挙できる、とかかなあ
            - thumbnail は plugin と 1:1
                - 嘘。table と 1:1
            - [ ] なので、CorePlugin, ViewPlugin みたいな仕組みを持つ必要がある？
                - なんにせよ client-web で考えることなので、core では単に plugin で良い
        - plugin
            - [ ] 持っていないプラグインの operation はやりとりしない
                - これにより、同じワークスペースに入っていても関知しないプラグインのデータは受け取らずに済む
                - また、プラグインをインストールしたときに改めて全 operation を受け取って main DB を構築できる
            - [ ] 固有のテーブルを複数個持つ
            - [ ] 依存先のプラグインの情報も使用できる
            - [ ] core: plugin の処理。RSS だったら、xml をパースするとか、fetch して operation を生成するとか (例: plugin.operate.editMessage(newMessage) -> Operation)
                - [ ] やっぱり core と operate は分けたい。Operation の生成は core (仮称) と比べてもっとプリミティブな気がする
            - [ ] consume: operation を受け取って実 DB を改変する
            - [ ] query: 自身のレコードの検索に用いる (例: plugin.query.createdFrom(date) -> Query)
            - [ ] cleanup (?): 不要な operation の削除？同一リアクションの付け外し連打、未読に変更など
                - 処理としては必要だが、consume 時に各自でやる処理っぽくもある
            - [ ] lazy: 遅延読み込みできる。これは plugin の機能ではなく nomie 自体の仕組み。lazyId を持っておき、lazies テーブルから引っ張ってこれる。テーブルに無い場合は他のクライアントから受け取る
                - summary: 遅延読み込み前の概要
            - [ ] 通知・未読の制御はどうしよう
                - [ ] 通知は notify 関数を用意しておいて各 plugin で consume 時に叩く。DB への保存は不要そう
                - [ ] 未読は search prefix にしようかな。各 plugin で `@unread` を提供して、view で検索結果を得る
                    - しかし、読まれてるか読まれてないかって、全ての message record \* ユーザ分の operation が新たに生まれるんだよな・・・どうしよう
                    - チャンネルごとに境界 date を持っておいて、とかになるのかな？チャンネルという概念が無い (全て検索) だから、既読という概念も単純に定義できないな
                    - slack は普通に N^2 でデータを持っているようなので、良いっぽい
            - [ ] client-web では view, thumbnail も持つ (core では持たない)
                - 気が早いが、plugin を拡張する仕組みが欲しいかも
            - [ ] リアクション時には reaction プラグイン経由でテーブル `records_reactions` に保存し、reaction からは query 機能によって `@has:reaction:` 検索が可能
        - ~~横断検索を可能にするため、各プラグインの検索用レコードを溜めこむ search プラグインも定義する？各プラグインでは検索対象の文字列をテーブルに持つ~~
            - 良いけど、`@has:reaction:` みたいな検索はどうやって実現する？
            - reaction 側にリアクション検索用レコードを生成させればできないこともないけど、各データが 2 倍以上になるのはどうなんだい
            - 素直に実装するなら `@has:reaction:` は `messages_reactions` テーブルを検索して、その結果を表示、だけど
            - だから、リアクション側で `records_reactions` を持っておいて、そこを検索させる？単純な文字列での横断検索と prefix 付きの特殊検索はそもそもロジックを分けることになる
            - 文字列用の検索プラグインと、それとは別に各プラグインの固有検索ロジックを持つようにする
            - 複数条件検索もできるならしたい。`'text body' @has:reaction:` みたいな。message と reaction の search 結果から、レコード ID・タイプ を inner join すれば SQL 検索できるのでは？
            - [ ] だから、query の機能としては、自身を検索するクエリ (広義) を返し、それらを or/and で繋げられるようにする
                - sql 的には、対象の全テーブルを id, type で join、WHERE 句を生成し、ORDER BY と LIMIT を付ける
                - OR は UNION にした方が良いとか聞いた。何にせよ実行計画を取るべき
            - `@created_at` のような prefix は各プラグインで定義し、それが使われたとき、prefix に対応しているプラグイン全てで条件を生成して OR で繋ぐ
                - created_at, text みたいな頻出条件は簡単に生成できるよう util を定義

                ```typescript
                const notePlugin = {}
                const messagePlugin = {}
                const reactionPlugin = {}

                search(({ and, or }) =>
                    or(
                        and(
                            or(
                                messagePlugin.query.text('%foo%'),
                                notePlugin.query.text('%foo%')
                            ),
                            messagePlugin.query.isChildOf(57914698),
                            messagePlugin.query.color('blue')
                        ),
                        and(
                            or(
                                messagePlugin.query.text('%bar%'),
                                notePlugin.query.text('%bar%')
                            ),
                            reactionPlugin.query.has('r1')
                        )
                    )
                )
                ```

                - id, type, created_at を持つレコードを返す
                - records_reactions の created_at は検索結果のソートとして不適当では？
                - ~~となると、reaction 側で @has prefix を用意するのは現実的ではなく、reaction plugin に依存する各 plugin 側で has を実装するべきかも~~
                - searchable_records テーブルを用意して、created_at とかはそこに置く？
                - messages.text を複数回 full scan は重いらしい。他のテーブルもあるし。
                - なので、prefix\*table ごとに検索用テーブルを用意する。@text だったらそのまま messages.text を複製、@has-reaction は検索クエリから実 ID に変換して検索
                    - 同じ prefix でも table によって実装は異なる (file の @size と music の @size のテーブル構造が一致するとは限らない)
                    - なので、各 plugin がその prefix を提供している場合に、その plugin が返す query で検索をかけるのは変わらず
                - ~~下記はダメ~~ となると、結局下記とあまり変わらないな？reaction とかは検索用テーブルを作るまでもないし、重い plugin 用に全文検索機能を持たせるとか
                - だから、search prefix を提供するのみの plugin (textSearch) もビルトインに含め、各 plugin からはそれを呼んで全文検索用のインデックスを貼る

                ```
                or(
                  message.query.pattern('%foo%'), // 1
                  and(
                    reaction.query.has('react'), // 2
                    message.query.pattern('%react%') // 3
                  ),
                )

                WITH
                  c1 AS ( -- ここが、必要なら trigram index とかになる
                    SELECT m.id
                    FROM messages AS m
                    WHERE messages.text LIKE '%foo%'
                  ),
                  c2 AS (
                    SELECT r.record_id
                    FROM records_reactions as r
                    INNER JOIN reactions ON records_reactions.reaction_id = reactions.id
                    WHERE reactions.name = 'react'
                  ),
                  c3 AS (
                    SELECT m.id
                    FROM messages AS m
                    WHERE messages.text LIKE '%react%'
                  ),
                  c2_3 AS (
                    SELECT c2.id
                    FROM c2
                    INNER JOIN c3 ON c2.id = c3.id
                  ),
                  c AS (
                    SELECT id
                    FROM c1
                    UNION c2_3
                  )
                SELECT sr.id, sr.type FROM searchable_records AS sr
                  INNER JOIN c ON sr.id = c.id;
                ORDER BY sr.created_at LIMIT 100;
                ```

                - TODO: ORDER BY created_at LIMIT 100 だと結局全件検索するそうなので、SELECT \* FROM searchable_records LIMIT 5000 とかにして、1 ページに足りなければ次を取得、とかが良いとか何とか
                - TODO: trigram index

    - [ ] consume に失敗した場合などは、その plugin について以後の同期を行わない (最終同期時刻も更新しない)
        - 以後の同期を行わなくても、他の依存するプラグインから操作され、エラーになるかも。なので、consume してエラーになったら rollback、エラー operation の id を控える、とか？
        - tag の実装を見てて思ったのだが、consume で searchable.core.save を呼ぶのは筋が悪いかも？tag.core. で tag save operation と searchable save operation を返すべきでは？
        - これは text search だと operation の大きさが倍になるので好ましくないが、しょうがない。operation を生成しないと、mapPlugin が message を改変するときに、mapPlugin 未導入のクライアントでは message の改変が行われない。text search だけ特別扱いということもできなくはないが、所詮 2 倍だし
        - [ ] あと、operation を都度生成だと、それはそれで、検索不可能な searchable とか閲覧できない参照を持つ message とかが生まれるのでは？

- client-web の作成
    - vue で di/injectable はどう利用しよう
        - 良く分かってないけど、pinia とかで useInjectable(communicatorI) のようにするとか？
        - LLM から vue の inject/provide と混ぜない方が良いと言われたが、混ぜたい。いまの実装だとページ内で同一のインスタンスしか使えないが、このコンポーネント下では特定のインスタンスを使いたい、とかある
        - 全てのデフォルトインスタンスを root で provide しつつ、子であらためて provide するときは inject 結果からどこで provide されたものかを見付けられるようにしたい (console とかで)
        - でもそれって injectable ではないのでは？composable とかの方が適当そうな
    - vue-router 的機能
        - SPA で、サーバによる動的な配信が無い状態で動くように
    - style
        - 色変数の定義とそれの利用
        - i18n?
- 設定管理
    - db ファイルは一つではない (サーバ === workspace ごとに用意される) ため、workspace 一覧 (db パス)、パスワードキャッシュなどは共通の json ファイルで持つ
- sql による operation (単一操作) の管理 (CRDTs)
- 単純なメッセージのやりとり (sql による operation -> データへの変換)
- operation の conflict 定義
- ファイル添付
    - ファイルはメッセージの一形態とし、添付は引用的な？無理があるかも
        - ファイルはファイル。メッセージにするとファイルの物理削除ができなくなる
    - hash を ID とすることで同一ファイルを再保存せずに済む
    - だとするとリアクションとかもメッセージの一形態？具体的な問題は思い付かないけど、個数が多くなりすぎないか？
        - ファイルと同等の構造だと、emoji の登録が 1 メッセージで、それを参照するかたちになる、けど、まあやっぱり特別扱いした方が良さそう
- misc
    - [x] brandedCreator<string>('label') で (v: string) => Branded<'label'>
    - [x] recordMap の keyProps (このプロパティをキーとして扱い、他は重複を許容)
    - authed をなんとかしたい
    - ランタイムエラーとその catcher
        - Result も？
    - [x] abort がめちゃくちゃなので、実 ws、workspace のセッションそれぞれの接続・切断の管理方法を定義したい
    - logger
    - [x] Json を util/json に
    - rpc について、やりとり可能な型を拡張できるように
        - ArrayBuffer とかやりとりしたい
    - [x] rpc の Result と util/Result でごっちゃになっているのでどうにかする
    - [x] rpc の Client を Context にリネーム

client-tauri の作成

- sqlcipher
    - https://github.com/tauri-apps/plugins-workspace/pull/2553

plugin-dir, plugin-endpoint を設定して、描画用プラグインを取得・適用
単に import して viewers に登録で良い。他の type について、関連登録や関連検索などボタン・フォームを追加できる導線も欲しい

最終的には mp3-player, image-viewer, timer, state-viewer も内包できる？
本質的にはデータの保存・共有とその描画だし

懸念:
lastSyncedDate は broadcast を受け取ると更新されるが、
オフラインから復帰して同期 -> broadcast 受け取り までの間に取り逃した operation が存在しないことは保証できる？怪しい
一度取り逃すと、lastSyncedDate が broadcast で更新されるため、二度と得ることができなくなる
適当にチェーンしたハッシュを作れば抜けていることは検出できそうだけど、検出したとしてどうする？
サーバ側で最後に broadcast した syncedDate を持っておき、同期時にそれが lastSyncedDate になっているクライアントから受け取る、で良さそう？
-> broadcast を受け取れるようになってから sync すれば良いのでは？どうせ operation は順不同に受け取る想定だし

- セキュリティ
    - operate, createWorkspace でのサーバ認証
    - operate の暗号化
- SQL
    - 外部キー制約
    - テーブル定義を ALTER TABLE で行うように -> あとから制約や列の変更ができるようにするため
- DI
    - 自動で repository の実装を全て init して欲しい
    - そうすると、initStore より前に init するため、依存が init されるまでは待つようにしたい
        - 何が待っているかをログに出す
        - 依存がループした場合に throw する
- external site: https://zenn.dev/8beeeaaat/scraps/9f3be3cd5fab19
