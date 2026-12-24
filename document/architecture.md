# architecture

nomie の全体像と、確定した設計判断およびその理由。
実装済みの振る舞いは `openspec/specs/`、未着手の機能と未決事項は `document/backlog.md` にある。
各判断の「状態」は、実装済みかどうかを表す。未実装のものには、backlog のどの段 ([1]〜[5]) で作るかを書く。
判断には、前提 (確かめた方法、または未確認である旨)・考え直す条件・守る仕組み (型・lint・実行時の検査・テスト。無ければ無いと) も書く。
これより前に書いた節には揃っていないものがある (backlog の「ドキュメント」)。

## 全体像

```
client-web の画面 (Vue)                 ← 画面。境の向こうの端末の層とハンドルだけを使う (terminal-channel/connect.ts)
        │ 通り道 (MessagePort の形。メッセージは JSON のテキスト)。1 つの本体に複数の画面をつなげる
本体 (client-web の host.ts が組み立てる)
  └ client-core
      ├ 端末の層 (terminal)            ← 開けるプラグインの一覧、開いているワークスペースのハンドルの一覧
      ├ 開く関数とハンドル (workspace)  ← DI の組み立てと初期化の順、接続の状態、ログインの列、閉じる
      └ ワークスペースごとの DI スコープ
          ├ plugin (tag, searchable, ...)  ← operation の生成と consume、自身のテーブル
          ├ pluginRuntime                  ← operator の実行 (記録 + consume)、受信した operation の適用と再試行
          ├ operationLog                   ← operation のログ (付帯情報の付与、重複の除外、summary と差分)
          ├ currentUser                    ← ログイン中のユーザ (handle か null)。operator と can を呼んだ時点の値を、operation の user と判定に使う
          ├ operationSync                  ← 端末間の同期 (取り寄せ、配布、欠番の検知)
          ├ sqlite (sqlStoreI)             ← ワークスペース DB。参照用のテーブルと operation のログ
          └ c2c communicator (pinipi)      ← 同じワークスペースの他の端末 (ally) との RPC
                   │
            pinipi 中継サーバ             ← 中継のみ。永続化しない。c2c の内容は、パスワードを当てない限り復号できない
```

依存は一方向: operationSync → (c2c communicator, pluginManager, operationLog, pluginRuntime)、pluginRuntime → (pluginManager, operationLog, currentUser)、operationLog → (sqlStore)。
pluginRuntime は operation を適用したことを `applied` の event (出どころ `origin` 付き) で知らせ、operationSync は手元の分 (`origin: 'local'`) を受けて配布する。

操作の流れ: 画面がプラグインの `operator` を呼ぶ → operation を生成 → 付帯情報を付けてログに記録し、手元で consume してテーブルを更新 (1 つのトランザクション)
→ そのプラグインを読み込んでいる ally に配布 → ally はログに記録して consume する。
接続していない間の operation は、次に ally を検知したときに互いに取り寄せる。

client-core に端末の層とワークスペースを開く関数を置き、画面は境の向こうから使う (「ワークスペースを開く関数とハンドル」「画面と本体を分ける」)。
横断検索と通知は端末の層に足す (未実装)。

## 利用者とワークスペース

### ワークスペースは公開範囲の最小単位

- 複数人 × 複数端末で使う。ワークスペースのデータは、どのメンバーの端末でも読める。
- ワークスペース DB に秘匿するデータは持たない。画面の上でユーザ固有に見せる (他の人の画面に出さない) データは持ってよい
  (「プライベートなデータは画面で絞り込む」)。
- 秘匿したいものは別のワークスペースに置く。ワークスペースをまたいだ参照は保存しない。
- 不特定多数には公開しない。メンバーの中の悪意のある ally (actor や seq の偽装を含む) は許容する。
- 理由: 同期した端末の間では状態が共通で、プラグインの作り次第でなりすましもできるので、ユーザごとの本気の認証は意味が薄い。
- 状態: ワークスペースとそのパスワードは pinipi で実装済み。ユーザの一覧とログイン (operation の付帯情報の user、ログイン中のユーザの部品、user プラグイン) も
  実装済み (「ユーザとログイン」)。ログイン中のユーザの永続化は未実装 ([4])。

### メンバーを外すときはパスワードを変える

- パスワードを変えて、以後のやりとりを遮る。それまでのデータが外れた人の端末に残ることは許容する。
- pinipi の `changeWorkspacePass` (現在のパスワードを知る、ワークスペース認証済みのクライアントだけが変えられる) で変える。
  `createWorkspace` は既存の名前を上書きしない (`../pinipi/openspec/specs/workspace`)。
- nomie には、パスワードを変える画面と、保存したパスワードを入れ直す画面が要る。
- 状態: pinipi は実装済み (2026-11-14)。nomie は未実装 ([4])。

### ユーザとログイン

- ログインは自己申告だけで、ユーザごとのパスワードは持たない。
  - 理由: ワークスペース DB は全メンバーが読めるので、ハッシュを置いても画面の上でしか遮れない。本当の境界はワークスペースのパスワード
    (「ワークスペースは公開範囲の最小単位」)。要れば後から type を足して後付けできる。
- ログイン中のユーザ (handle か null) は、ワークスペースの DI スコープごとの部品 `currentUser` に持つ。値はワークスペース DB に保存せず、初期値を init の引数で渡す
  (保存は端末固有の保存先で、[4])。`set` で切り替え、`set(null)` でログアウトし、変化は `changed` の event (新しい値と前の値) で知らせる。
  - 理由: 手元で作る operation の user と `can` の判定 (どちらも pluginRuntime が、公開面を呼んだ時点の値を読む) が同じ値を使い、通知 ([3] の 3) や端末の層が Vue に依存せずに変化を知れる。
  - 「手元で作る operation の user は null か規則に合う handle」は、`set` の検査と、operationLog の記録 (`recordLocal`) の検査が守る
    (記録はログイン中のユーザを読まず、渡された user を検査する。user を指定して記録する内部の口 `operateAs` を通っても、規則に合わない user は記録されない)。
- ログインの関数 `login` は、handle の規則の検査 → 一覧に無ければ、その handle を user にした `register` を記録する → 記録できたら、ログイン中のユーザを handle にする。
  登録済みなら、すぐにログイン中のユーザを handle にし、表示名は変えない。`register` が失敗したら、ログイン中のユーザを変えずに reject する (変化の event も出ない)。
  - 理由: ログインが失敗したのにログイン中、という状態を残さない。登録に失敗した handle の operation が、他の画面から作られて配られない。
    ログインの途中に他の画面で呼んだ operator は、前のユーザで記録される (ログインが終わるまでは前のユーザ)
  - `login` と `logout` は、ハンドルが、どの画面から呼んでも、ワークスペースごとに届いた順に 1 つずつ行う (前の呼び出しが終わるまで次を始めない)。
    前の形 (先にログイン中のユーザを設定してから `register` を出し、失敗したら前の値に戻す) は、待たずに 2 回呼ぶと両方が失敗し、互いの値を上書きした
  - 部品は operationLog より先に用意するので、部品のメソッドにはせず、部品と user の `getUser` と「user を指定した `register`」(plugin-runtime の内部の口 `operateAs`) を受け取る関数にする。
    `operateAs` を参照できるのは `workspace.ts` だけ (client-core の lint の `no-restricted-properties`)
- コアが operation の付帯情報に user を付ける。consumer には `{ id, lamport, actor, user, time }` を渡す
  (`time` は項目ではなく id から導く。「operation の識別と冪等性」)。使うかどうかはプラグインが決める。
  - 理由: actor と user は 1 対 1 ではなく (端末でユーザを切り替えられる)、後から割り出せない。
  - user の型は文字列か null。手元で作る operation には、公開面の operator を呼んだ時点のログイン中のユーザを付ける (1 回の記録で作る operation には同じ値)。
    呼んでから記録するまでの間 (前の処理を待つ間) にユーザが切り替わっても変わらない (`can` と同じ)
  - ログイン前の操作や自動の取り込みで作る operation の user は null のままにする。「人のユーザが居ない」を null で表し、予約の handle が要らない。
    画面はログインするまで投稿欄を出さない (backlog の [3] の 4)。
  - 受信した operation の user が handle の規則に合うかは検査しない (コアの形式は変えない)。悪意のある ally は許容し、
    ユーザの一覧が乱されないことだけを user プラグインの allow で守る。
- ユーザの一覧も operation で作る、同期されるデータにする (ビルトインの user プラグイン。メンションの候補にするため)。
- ユーザ ID は人が決める handle にする。オフラインで最初にログインしても重複を作らず、一覧を読み込んでいない端末でも ID のままで分かるため。
  handle は変えられず、表示名は別の項目で変えられる。
  - 同じ handle は同じ人として併合する。別の人が偶然同じ handle を選んでも見分けない (自己申告なので、なりすましと同じ扱い)。
- handle の規則は `^[a-z0-9][a-z0-9_-]{0,31}$` (ASCII の小文字・数字で始まり、小文字・数字・`_`・`-` が続く、32 文字以下)。
  大文字を小文字に変えるなどの正規化はせずに拒否する (変換は画面の役目)。表示名には制限を付けない (空文字なら画面は handle を出す)。
  - 理由: 日本語の本文には語の区切りが無いので、メンション `@alice` の終わりを決めるには ASCII に限る必要がある。
    紛らわしい文字を避けられ、URL と query でエスケープが要らない。
  - body-schema に文字の制限を書く手段が無いので、検査は部品の `set` と user プラグインの allow に置く。
- user プラグインの operation は `register(handle, displayName)` と `rename(handle, displayName)` の 2 種類。
  表示名は、その handle の `rename` があれば (`lamport`, `id`) が最も後のもの (後勝ち)、無ければ `register` のうち最も先のもの (先勝ち) にする。
  `rename` は `register` の (`lamport`, `id`) によらず勝つ。登録時刻は勝っている `register` の作成時刻。
  - 理由: 1 種類の LWW だと、オフラインが長い端末 (lamport が大きい) が一覧の届く前に再登録したとき、他の端末で意図して変えた表示名を上書きする。
    先勝ちと後勝ちは、どちらも届いた operation の集合の最小と最大なので、届く順によらない。
  - `register` より先に `rename` を受信したら待つ (waiting。message の `edit` が `post` を待つのと同じ形)。users の行は常に `register` から作る。
  - 許可は本人だけ (body の handle が規則に合い、operation の user と等しい)。ログインは、その handle を user にして `register` を記録するので、そのまま通る。
- 状態: 実装済み (change `builtin-user`。`client-core/src/current-user.ts`、`client-core/src/plugin/builtin/user/`)。
  ログインの手順・ログインの列・operation の user を読む時点は change `workspace-handle` で変えた (`client-core/src/workspace.ts`、`client-core/src/plugin-runtime.ts`)。
  ログイン中のユーザは、同じワークスペースの全画面で 1 つ。永続化は未実装 (次に作る順の永続化)、ログインの画面は未実装 ([3] の 4)。
  client-web は部品を初期値 null で用意するだけなので、ログインの画面を作るまではどの operation の user も null になる。

### 許可と表示の判定を分ける

- 所有者などに応じた制限は、許可と表示の 2 つの判定に分ける。コアは所有者を知らないので、プラグインへの推奨とする。
  - 許可 (ユーザ U がその operation を出してよいか): operation の type ごとに、consumer の隣に allow を書く。
    consume の中で、body の検査の後、consumer の前に評価し、偽なら ignored にする (失敗にはしない。「consume の失敗の扱い」)。
    手元の operator では、1 つでも拒否されたら全体をロールバックして reject する (`NotAllowedError`)。
    allow が使える user は、operation の付帯情報の user だけ。リポジトリは読む側だけを受け取り、戻り値は `boolean | Promise<boolean>`。
    画面には同じ定義から `can.<type>(...operator の引数)` を導き、許可されない操作を出さない
    (operation を作るところまで試し、ログイン中のユーザで allow を今の DB の状態で評価する。記録も consume もしない。
    同じ呼び出しの前の operation が作るものを読む allow は偽になる)。
  - 表示 (record を U の画面に出すか): 画面だけで判定する (後で検索の実行器も)。consume は使わない。
- allow が読んでよいのは、operation 自身と、一度書いたら変わらない事実 (message の投稿者など) だけ。
  理由: allow の結果 (applied か ignored か) は consume したときに確定し、後から届いた operation では評価し直さない。後から変わるものを読むと、届く順で結果が食い違う。
  - その事実を作る operation が重なりうる (同じ ID を作る operation が 2 つある) なら、consumer はログの順 (`lamport`, `id`) で前のものを残す。
    ログの順で前のものが後から届いたら、consumer は `RebuildRequiredError` を投げ、plugin-runtime はそのプラグインをログから作り直す (「テーブルは作り直す」)。
    作り直しは allow もログの順で評価し直すので、届く順によらずに同じ結果になる
  - allow 自身が `RebuildRequiredError` を投げても、ふつうの例外として扱う (受信では broken、`can` では reject)
- 見えるが編集できないもの (他人の message など) は「表示は可、許可は不可」になる。
  - message では、`edit` と `delete` の allow が、operation の user と投稿者 (`post` の user) が等しいときだけ許可する (null どうしも等しい)。
    投稿者を読むので、`post` が未着なら `WaitingError` を投げる (受信したものは waiting)。
    投稿者は、同じ messageId の `post` のうちログの順で最も前のものの user。後の重なった `post` は何も書かずに applied にし、
    前のものが後から届いたら message を作り直す (表 `messages` に `post` の operation の id と lamport を持つ)。
  - 限界: `lamport` は送り手が付けるので、小さい `lamport` の `post` を作れる不正な ally は、既存の message の投稿者になれる (どの端末でも同じ結果になる)。
    同じ `post` を新しい id で送り直す ally は、そのたびに作り直しを起こせる。ally は信頼する前提 (「プラグインは信頼するコードとし…」) は変わらない
- 状態: allow と `can` は実装済み (change `consume-result`。`client-core/src/plugin/definer/index.ts` の `createConsume`、`client-core/src/plugin-runtime.ts`)。
  message の allow も実装済み (change `builtin-message`。`client-core/src/plugin/builtin/message/index.ts`)。
  allow の規則と、message と tag の先勝ちは実装済み (change `table-rebuild`)。
  tag の `saveTag` の allow (タグ ID が `tag:` + 名前) と表示名の allow も実装済み (change `message-tags`)。
- allow を変えるときは、版かテーブル定義も変えて作り直しを起こす。
  - 理由: allow で ignored にした operation は再試行されず、allow の変更は形式の記録に入らないので、allow だけを変えると、変える前に受けた端末と後から参加した端末で結果が分かれる。
  - 限界: allow だけの変更を検出する仕組みは無い (点検で守る)。
  - allow は Unicode の版のような、端末で結果の変わりうる判定をしない (tag の名前の規則のうち、NFKC と大文字・小文字の判定は operation の関数だけで行い、allow は版によらない部分だけを見る)。

### プライベートなデータは画面で絞り込む

- プライベートなチャンネルのようなユーザ固有のデータも全端末の DB にあり、隠すのは画面だけ。
  他のユーザでログインし直して変わるのは、画面の絞り込みだけ。
- consume はログイン中のユーザに左右されない。consumer にログイン中の userId を渡さず、使える user は operation の付帯情報の user だけ。
  理由: ログイン中のユーザは端末固有で、consume の結果が端末ごとに変わると収束しない。
- プライベートなチャンネルに投稿した message も、最初は他の人の画面に出す。
  読めるユーザを message に持たせるなら post の版を上げ、upcaster で古い版を「全員に見える」にする。
- 状態: 未実装 (channel プラグインは [5] の後)。

## operation と同期

### operation ベースの CRDT (CmRDT)

- 端末間では操作 (operation) だけを共有し、参照用のデータは各端末で operation を consume して作る。
- 理由: 状態全体を送る CvRDT は実装が簡単だが通信量が増える。
- 状態: 実装済み (`openspec/specs/plugin`、`operation-log`、`operation-sync`)。

### operation の識別と冪等性

- 各 operation に UUID を付け、同じ operation を重複して適用しない (受信したとき、既にログにある `id` のものは記録も consume もしない)。
- UUID は時系列の並べ替えの補助として UUIDv7 を使う (`@my/util/id/uuidv7.ts`)。tie-break に使うだけなので、同じミリ秒の中での単調性は求めない。
- operation の作成時刻は id から導く: id の先頭 48 bit (ミリ秒) を、runtime が consumer に `meta.time` として渡す。付帯情報に時刻の項目は足さない。
  timeline の並び順と、未読の位置の比較に使う。
  - 理由: 項目が増えず、id と時刻の出所が 1 つで食い違わない。
  - 代わりに、operation の id が UUIDv7 であることがコアの形式に固定される (受信した operation の外枠の検査で、version の桁が 7 であることを確かめる)。
  - 取り込んだ記録の元の作成時刻は record の属性なので、body に入れる。
- 状態: 実装済み。重複の除外は `client-core/src/operation-log.ts`、時刻の導出はプラグインの consume (`client-core/src/plugin/definer/index.ts`。
  `@my/util/id/uuidv7.ts` の `uuidv7Timestamp`)。
  レコードの ID は、message が UUIDv7、tag が `tag:` + 名前 (同じ名前は同じタグ。change `message-tags`)。

### 順序: Lamport タイムスタンプと tie-break

- 因果関係の順序は Lamport タイムスタンプで保証する。
  - 操作を生成するとき、ログにある `lamport` の最大値 + 1 を付ける。1 回の operator の呼び出しで生成した複数の operation には、生成した順に +1 ずつ付ける。
  - 受信した operation は、ログに入ることで次に生成する値を大きくする。
    受け取ったときにカウンタを `max(自分のカウンタ, 受け取った値) + 1` にするのと同じ順序の性質を持ち、ログとは別のカウンタを持たずに済む。
  - 例: 端末 C が a (lamport 5)、b (lamport 8) を受け取ってから両方を引用するメッセージ c を作ると、c は 9 以上になり 5 < 8 < c が保たれる。
- Lamport が同じ operation は並行な操作であり、UUID の比較で決定論的に順序を決める。
  Lamport の値は後から書き換えない (tie-break は並べ替えのときの規則であって、値の変更ではない)。
- ノード ID は不要 (tie-break に UUID を使うため)。
- 理由: UUIDv7 (物理時刻) だけでは、端末間の時計のずれや、因果関係と物理時刻の不一致を扱えない。
  ベクタークロックはより正確に並行操作を検出できるが、サイズがノード数に比例する。HLC も検討したが採用しない。
- サーバの中継時刻 (`relayedDatetime`) は使わない。順序は Lamport と UUID で決め、サーバの時刻は因果関係と関係が無いため。
- 受信した operation は届いた順に適用し、並べ替えない。別々の actor の operation は Lamport の順には届かないので、
  プラグインは順不同に耐える必要があり、並べ替えても保証にはならない (取り寄せの応答と再試行は Lamport の順)。
- 状態: 実装済み。比較は `client-core/src/operation-order.ts` の `compareOperations` (lamport → id)。

### 履歴の保持と新規参加

- すべての operation を保持し、履歴が増え続けることを許容する。古いスナップショットは持たず、最新の状態のみ持つ。
- ログの cleanup (operation の削除) は作らない。
  - 理由: 行を消すと summary が欠番で止まり、消していない ally から取り寄せ直して戻る。
    全端末がそろって消せる時点 (因果的安定) は、メンバーが閉じていない (後から加わる端末や、戻らない端末がある) ので来ない。
    consume の中で消す案は、consume が DB の外に作用しないことと、ログを書く関数を runtime の外に出さないことに反する
    (「プラグインは信頼するコードとし、規約は仕組みで守る」)。
  - 行を残して body だけを捨てる圧縮は、打ち消された側 (LWW で負けた編集、外されたリアクションの追加) に限り安全
    (打ち消す側の body を捨てると、打ち消される側を中身付きで持つ端末で結果が変わる)。
    ただし行の外枠が 150〜200 バイトあり、小さい body を捨てても 2 割ほどしか減らないので作らない。
    将来入れるならコアの形式の版を上げる (今から場所を空けない)。
  - 量は出す前に減らす: 付け外しの連打は画面でまとめ、操作が止まってから差し引きだけを operator に渡す。
    既読を operation にするなら、まとめる工夫で減らす (backlog の [3] の未読)。大きい中身はログの外に置く (「大きい中身は blob にしてログの外に置く」)。
- 新しく参加した端末には、全 operation を送る (大量の通信を許容する)。応答は上限 (既定 500 件) ごとに分け、1 台ずつ取り寄せる。
- 状態: 実装済み (ワークスペース DB の `operations` テーブル)。

### 削除は論理削除のみ

- 物理削除はしない。削除後も編集やリアクションの operation は受け付ける (画面での制御は別に行う)。
- ログの外に置く blob に限った物理削除 (purge) は未決 (backlog の「遅延読み込みと添付ファイル」)。
- 状態: message の `delete` が使う (change `builtin-message`)。`messages.deleted` の真偽値で表し、取り消しは作らない。
  削除すると searchable から外し、削除後の `edit` も版を増やす (削除済みのまま)。

### 競合の解決はプラグインごとに決める

- 同じレコードへの並行な操作をどう解決するかは、プラグインの開発者が決める。
  - LWW (後勝ち): Lamport (+ tie-break) が大きい方を採用する。簡単だが片方の編集が失われる
  - マージ: 両方の編集を統合する
  - 競合の検出とユーザーによる解決 (例: 「note の版」)
- Slack 的な機能での推奨:
  - メッセージの編集: LWW
  - リアクション: 追加はすべてマージし、削除は墓石で表す集合 (add-wins の Set CRDT)
  - 削除フラグ: LWW、または削除を常に優先
- 判定に必要な情報として、consumer は第 1 引数に operation の付帯情報 `{ id, lamport, actor, user, time }` を受け取る。
  LWW にするなら、レコードに最後に書いた operation の (`lamport`, `id`) を持ち、`compareOperations` で新しい場合だけ上書きする。
- 状態: 付帯情報と比較関数は実装済み。tag の付け外し (`attach` / `detach`) が、(タグ, record) の組ごとの LWW を使う
  (`tagRecords` の行に、付いているかと最後に適用した operation の (`lamport`, `operationId`) を持つ。外した組も行を残し、遅れて届いた前の `attach` で付かないようにする)。
  tag の `saveTag` は ID を名前から決めるので、2 つの端末が同じ名前のタグを作ると重なり、ログの順で前の `saveTag` を残す (先勝ち)。
  タグの表示名は 2 段で、最初の表示名 (`initDisplayName`) は先勝ち、表示名の変更 (`rename`) は後勝ちで最初の表示名に必ず勝つ (user の register と rename と同じ形)。
  searchable は作成のたびに新しい ID を使うので競合しない。
  message は、削除が「削除を常に優先」(削除済みの真偽値だけを持ち、LWW の比較が要らない)、本文の編集が「note の版」の版と heads を使う (change `builtin-message`)。

### サーバは中継のみ

- サーバ (pinipi) は operation を中継するだけで、永続化しない。全 operation は端末側でのみ持つ。
- すべての端末が同時にオフラインになり、端末のデータが失われた場合は復旧できない (許容する)。
- 端末間の通信内容はワークスペースのパスワードから導出した鍵で暗号化され、サーバは、パスワードを知らず、総当たりでも当てられない限り、復号できない。
  - サーバに渡す値と c2c の鍵は、パスワードとワークスペースの名前から引き伸ばした同じ鍵の素から、別々の用途として導出する。サーバに渡す値から c2c の鍵は求められない
    (pinipi の spec `client-communicator` の「ワークスペースのパスワードからの導出」)
  - 限界: サーバに渡す値を手に入れた者は、手元でパスワードの候補を総当たりできる。人が考えた短いパスワードでは「復号できない」は成り立たない
    (`../pinipi/document/backlog.md` の「ワークスペースのパスワードからの導出の限界」。パスワードを生成するかどうかは backlog の「次に作る順」の下)
  - 前提: 導出を確かめたのは Node 24 と Chromium だけ (Firefox・Safari・モバイルは未確認)
  - 考え直す条件: 短いパスワードでも守る必要が出たとき (Argon2id にする、パスワードとは別のランダムな鍵を端末の間で受け渡す)。導出の方法を変えると、既存のワークスペースには繋がらなくなる
  - 守る仕組み: pinipi のテスト (導出の結果を固定の値と比べる、送信したフレームにパスワードが含まれない、サーバに渡した値から作った鍵では c2c の本文を復号できない) と、
    導出を 1 つのファイルに閉じる lint。nomie は導出の設定を渡せない (pinipi の `connect` の型)。nomie の側に守る仕組みは無い (パスワードの強さを確かめていない)
- 状態: pinipi で実装済み (`../pinipi/openspec/specs`)。鍵導出は 2026-11-17 に作り直した (pinipi の change `workspace-key-derivation`)。それより前に作ったワークスペースには繋がらない。

### ワークスペースの識別子

- サーバ (pinipi) が、ワークスペースの作成ごとに識別子を作り、ワークスペースのログインで、クライアントが送った識別子と照合する (pinipi の spec `server-auth`)。
  同じ名前とパスワードで作り直したワークスペースには、作り直す前の識別子を持つ端末はログインできない (捨てたはずの operation が流れ込むことを防ぐ)。
- nomie は、識別子をワークスペース DB の内部の表 `workspace_identity` に 1 行で持つ (識別子はデータがどのワークスペースのものかを表す値で、全端末で同じなので、データと同じ DB に置く)。
  DB を作るときは表だけを作り、最初のログインの成功で受け取った識別子を書き、以後書き換えない。1 行であることは、書く口を 1 つ (`saveWorkspaceId`。行が既にあれば例外) にして守る
  (tsutil の `createTableDef` では 1 行を制約で強いる表を書けない)。
- ハンドルの接続は、保存した識別子を読む → サーバへの接続とログイン → ワークスペースのログイン (保存した識別子を送る。無ければ `null`) → 識別子が無ければ保存する → 同期を許す → 接続済み、の順
  (`client-core/src/workspace.ts` の `connect`)。不一致は接続の失敗 (段階 `workspaceId`) にする。
- 同期 (`operationSync`) は、アプリが `allowSync()` で許すまで、ally を記録するだけで取り寄せも配布もせず、ally からの配布 (`operate`) はログに書かずに成功で返す (許したあとの取り寄せが取り戻す)。
  読むだけの要求には応答する。切断で許していない状態に戻る。
  理由: 識別子を保存する前に ally のデータをログに書くと、保存の前に落ちたとき、識別子の無い DB に ally のデータが残り、次の接続の `null` が照合を素通りする。
- 前提: 1 つのワークスペース DB を同時に開くハンドルは 1 つ (2 つのハンドルが同時に最初の識別子を書かない)。pinipi のサーバは、ワークスペースのログインの応答より先に ally を知らせる
  (そのため nomie の門が要る。pinipi の側に同じ門は置かない。同じ判断を 2 か所に置くと、片方が壊れてもテストが気づかない)。
- 限界: 不一致から進む手段は「一覧から外して登録し直す」だけで、同期していない operation を失う。新しい識別子を受け入れる口は無い。
  サーバの DB を失うと、すべての端末で、すべてのワークスペースが接続できなくなる。client-web は接続の状態を表示しないので、不一致に気づかずに書き続けうる (backlog の [1])。
- 考え直す条件: 画面を作るとき (受け入れる口と表示)。サーバの DB を失う運用が起きたとき。ワークスペースを別のサーバに移す機能を作るとき (識別子がサーバごとになる)。
- 守る仕組み: 形式の固定のテスト (`internal-tables.json`)、db-format のテスト (識別子の表の記録の無い既存の DB は「形式の変化」で開かない)、
  operation-sync のテスト (許す前に問い合わせを送らず配布を書かない、許したあとで取り戻す、接続していないときの `allowSync()` が次の接続に残らない)、
  workspace のテスト (識別子の表への書き込みを止めたまま、ally にハンドルからの問い合わせが届かない)。
- 状態: 実装済み (2026-12-14。nomie と pinipi の change `workspace-id`)。それより前に作ったワークスペースは捨てた。

### 導入していないプラグインの operation はやりとりしない

- 同じワークスペースにいても、端末が導入していないプラグインの operation は受け取らない。
  - 送信側で絞り込む (送信量を減らし、導入していないプラグインのデータを持たないため)。
    ally のプラグインの一覧は、ally を検知したときにこちらから問い合わせ (`getPluginNames`)、接続している間だけ持つ。
    c2c の受信ハンドラは送信元の ally を知らないので、相手からの要求では知れない。こちらから送った要求の応答は ally ごとに返る
  - 一覧の応答の前に生成した operation は、応答を待ってから送る。受信側でも、読み込んでいないプラグインの operation は記録せずに捨てる
  - 取り寄せの要求には自身のプラグインの一覧を含め、応答する側は共通部分だけを返す
- プラグインを後から導入したときは、そのプラグインの operation を改めてすべて受け取り、テーブルを作る。
- 形式の記録 (「DB ごとの形式の記録」) はこの判断に依る: 記録の無いプラグインの持ち主のテーブルを空で作ってよいのは、読み込んでいないプラグインの operation がログに無いため
  (受信の記録は、読み込んだプラグインの名前で絞る。`plugin-runtime.ts`)。ログに全プラグインの operation を持つように見直すと、この前提が崩れ、
  新しく依存先になったプラグインは、照合が「記録の無いプラグインの operation がログにある」を形式の変化にして開かない (空のテーブルで黙って進まない。作り直しを入れた後も止めるまま)。
  見直すときは、記録の無い持ち主もログから replay して作るように照合を変える
- 状態: やりとりしないことは実装済み。プラグインを後から導入したときの扱いは未実装 (backlog の「同期の改善」)。

### 同期の追いつきの方針

- オフラインから復帰した端末が、取り逃した operation を他の端末から受け取る仕組みが要る。
- 当初の案 (端末がサーバ経由の同期時刻 `syncedDate` を記録し、それ以降の operation を要求する) には欠陥がある:
  端末 A, B がオンラインで同期時刻を更新したあとオフラインになり、その後 C, D がオンラインで同期時刻を更新すると、
  A, B の operation が C, D に届かない。
- 方針: 端末 (ワークスペース × 端末) ごとに actorId を持ち、operation に (`plugin`, `actor`) ごとに 1 から始まる連番 `seq` を付ける。
  - summary: (`plugin`, `actor`) ごとに、1 から欠けずに持っている `seq` の最大値
  - ally を検知したら、その ally に自身のプラグインの一覧と summary を送り、持っていない operation を受け取る (検知した側とされた側の両方が行う)。
    応答する側は、欠けずに持っている範囲だけを Lamport の順に上限まで返し、続きがあれば要求した側が summary を計算し直して繰り返す
    (ある actor の operation は `seq` の順に Lamport も大きくなるので、繰り返すたびに summary が必ず進む)
  - 取り寄せは 1 台ずつ順に行う。先の取り寄せで得たものが次の要求の summary に入るので、全員から全履歴を受け取ることを避けられる
  - 応答待ちは、その ally の離脱・自身の切断・タイムアウトで打ち切り、次の ally に進む。
    離脱と自身の切断で応答待ちを終えるのは pinipi で、nomie は、それでも決着しない場合 (接続を保ったまま応答しない ally やサーバ) のタイムアウトだけを足す
    (同じ打ち切りを nomie にも置くと、片方が壊れても他方で通り、テストが気づかない)。
    外れた ally (自身が切断して接続し直す前の ally を含む) には、送る直前に確かめて要求を送らない (ally の ID は接続し直しても変わらず、前の接続の要求が生きた相手に届くため)
    - 前提: pinipi の spec の client-communicator「接続の終わりで応答待ちを reject する」「ally の検知」(`removed` は `disconnect` より前に届く) と、relay「中継時刻と応答の集約」。
      ally の離脱で応答待ちを終えるのは中継サーバなので、中継サーバも pinipi の change `session-end-cleanup` 以降の版であること
      (前の版では、ally が離れたときの取り寄せが上限の時間 (30 秒) まで止まる。収束は崩れない)
    - 守る仕組み: `test/src/client-core/operation-sync.spec.ts` の、応答を待っている ally が離れるテストと、応答を待っている間に自身の接続が終わるテスト
      (既定の上限の 30 秒で端末を作るので、pinipi が応答待ちを終えなくなれば、テストの上限の 5 秒で落ちる)。接続し直す前の ally に送らないことは、取り寄せの途中で自身が接続し直すテスト
    - 考え直す条件: pinipi が、宛先の離脱や自身の切断で応答待ちを終えない形に変わるとき
  - 受信した operation の `seq` が、記録後の summary より大きければ (欠番があれば)、接続中の ally から取り寄せる
  - 送信の失敗は通知するだけで再送しない。取り逃しは、欠番の検知か次の接続で取り戻す
- 取りこぼしが無いこと: X の取り寄せの要求は、A が X の追加 (`added`) を受け取ったあとに届く。
  A の operation が要求の処理より前にコミットされていれば応答に入り、後なら `added` のあとなので配布の対象になる。
- ally ごとの送信は列にして順に送る (並行に送ると届く順が入れ替わり、偽の欠番による余分な取り寄せが起きるため)。
- 接続と再接続はアプリが行い (「ワークスペースを開く関数とハンドル」の再接続)、operationSync は c2c の ally の検知と受信に反応する (c2c の `handle` と `addEventListener` の登録は再接続をまたいで有効)。
- 状態: 実装済み (`client-core/src/operation-sync.ts`、`openspec/specs/operation-sync`)。

### consume の失敗の扱い

- 手元の operator: ログへの記録と consume を 1 つのトランザクションで行い、どれかの consume が失敗したら全体をロールバックして reject し、配布しない。
  手元だけ状態がずれることを避けるため。
- 受信した operation: waiting で記録してから、1 件ずつ「consume + 状態の書き換え」を行う。失敗したらその operation による変更だけを取り消し、
  未適用としてログに残して次へ進む。同期は止めない。
  - 1 回の受信で 1 件以上が applied になったら、waiting のものを (`lamport`, `id`) の順に再試行し、その周で 1 件以上が applied になれば、
    なくなるまで周を繰り返す (`lamport` の小さいものが大きいものを待つ場合に取り残さない)。参照先が後から届いたことによる失敗はこれで解消する。
    アプリは起動時などに明示的にも再試行できる (`retryUnapplied`。broken も試す)
- consume の結果を 4 つに分け、再試行の仕方を変える (再試行の間引きを兼ねる)。
  - applied: 適用した
  - ignored: 許可の判定 (allow) で拒否した。失敗にはせず、適用済みにする
  - waiting: 参照先が未着。未適用のまま、新しい operation を 1 件以上適用できたときに再試行する。
    consumer か allow が `throw new WaitingError(reason)` で示す (普通の例外を投げる誤用は、「収束のテスト」で、参照先より先に届く順の端末に broken が残ることで見つかる)
  - broken: それ以外の例外と、新しすぎる版 (「operation の形式の版」)。未適用のまま、起動時に再試行する。`broken` の event で知らせる
  - ログは状態を `status` 列 (4 値の文字列) に持つ。ignored もログで applied と区別でき、後から調べられる
- 受信した operation の適用は、周ごと (受信した分の 1 周と、続く waiting の 1 周ずつ) に 1 つのトランザクションで確定し、operation ごとに SAVEPOINT で包む
  (2026-12-24 にユーザーと決めた。change `apply-received-in-one-transaction`)。起動時などの再試行も同じ。
  - 理由: 1 回の確定に flush が 6 回あり、1 件ずつ確定すると件数の 6 倍になる。普通のプロファイルの chromium の OPFS で、5000 件を 500 件ずつ受信すると 31 秒が 8 秒になった
  - 記録は別に確定する。適用の途中で落ちても operation はログに残り、次に開くと適用する
  - 1 件の失敗でない理由 (容量の不足など) で確定できなければ、1 件ずつ確定し直し、それでも確定できない 1 件を broken にして知らせる。
    まとめるのは速さのためなので、失敗したときの振る舞いを変えない (全体を失敗させると、知らせが出ず、空きの少ない端末でワークスペースが開けなくなる)
  - `applied` と `broken` は、周を確定した後に、起きた順に 1 件ずつ出す
  - 投稿は直していない: 1 回ごとの確定が要るのでまとめられず、1 件 約 6 ms で足りる。
    前提: 実際の端末の flush が 1 回 約 16 ms より速いこと (未確認)。考え直す条件: 投稿してから画面に出るまでが 100 ms を超えたとき。そのときは WAL を試す。
    `synchronous = NORMAL` にはしない (電源が落ちて、配布した投稿が手元から消えると、次の投稿の `seq` が重なる)
  - 守る仕組み: `plugin-runtime.spec.ts` の「受信した operation をまとめて確定する」(確定の回数、通知の時点、まとめた確定と 1 件の確定の失敗、容量の不足)
- 受信した operation の外枠 (`id`、`seq`、`lamport` など) も、body と同じく実行時のスキーマで検査し、不正なものは 1 件ずつ捨てる。
  - 理由: 受信分は 1 つのトランザクションで記録するので (`client-core/src/plugin-runtime.ts` の `applyReceived`)、
    検査しないと不正な 1 件で全件がロールバックされ、受け取るたびに繰り返す。
- ログに触る処理 (記録・consume・再試行・summary と差分の計算) は 1 本の列で順に実行する。
  トランザクションは接続全体にかかるので、並行に走らせると別の consume の書き込みが同じトランザクションに入り、
  途中の (ロールバックされうる) operation を他の端末に返すと `seq` が食い違うため。
  プラグインのリポジトリは基の store を使うが、接続全体のトランザクションに入ることに依存している (sqlite-wasm の作り直しの要件)。
- 状態: 適用、再試行、直列化、外枠の検査は実装済み (`client-core/src/plugin-runtime.ts`。外枠の検査は `client-core/src/core-format.ts` の
  `checkStampedOperation` で、捨てたものは `invalidOperation` で知らせる)。4 つの分類も実装済み (change `consume-result`)。
  直らない失敗の画面での扱いは未実装 (backlog の「client-web」)。

### 端末固有の情報をワークスペース DB に持たない

- ワークスペース DB には、同期すれば (同じプラグインを読み込んだ) 全端末で同一になる情報だけを持つ。端末固有の情報は、別の端末固有の保存先に持つ。
- 端末固有の保存先に持つもの: actorId、ワークスペースごとの userId、パスワード、ワークスペースの一覧、note の保存前の下書き、blob。
  通知は保存しない。
- actorId はワークスペース DB に保存せず、外から渡す (operationLog の初期化の引数)。保存は端末の層が、端末 DB の登録に行う。
  - ワークスペース DB を新しく作ったら、actorId も新しく作る。自身の `seq` はログの最大値から求めるので、
    ログを失ったまま同じ actorId を使うと、配布済みの operation と `seq` が重複するため
  - 端末固有の保存先は他の端末に複製しない (複製すると actorId が重複し、`seq` が食い違う)
- ワークスペースごとの userId (ログイン中のユーザ) もワークスペース DB に保存せず、ログイン中のユーザの部品 (`currentUser`) に初期値として渡す。
  保存はアプリ (端末の層) が行い、`changed` の event で変化を知る。
- 未適用の印はワークスペース DB のログに持つ。「どの端末か」ではなく、そのワークスペース DB のテーブルがログをどこまで反映しているかを表す状態で、
  consume と同じトランザクションで更新する必要があるため。全端末ですべて適用できれば、印も同一になる。
- 状態: 端末固有の保存先のうち、端末 DB の登録 (識別子・登録した順・接続の設定・開くプラグインの名前・actorId・ログイン中のユーザ) は実装済み
  (change `persist-terminal`。`client-core/src/terminal.ts`・`internal-tables.ts`)。パスワードは平文で保存する (「保存しない」選択肢かマスターパスフレーズでの暗号化かは、別の PoC で扱う。2026-12-14 にユーザーが決めた)。
  保存先そのもの (端末 DB と、actorId の場所のワークスペース DB) は保存先の口の実装が決め、今あるのは test の helper (node:sqlite のファイルとメモリ) と client-web の OPFS
  (change `persist-client-web`。`client-web/src/host.ts` の 1 か所に、端末 DB は `/nomie/terminal`、ワークスペース DB は `/nomie/workspaces/<actorId>` と書く)。
  OPFS は origin ごとなので、web 版の登録は dev サーバの `localhost:35942` に置き (番号を固定し、使えなければ起動しない)、preview や将来の配布先とは別の保存場所になる。
  パスワードは平文のまま OPFS に残る (2026-12-14 にユーザーが受け入れた。暗号化は別の PoC)。下書きと blob は未実装。

### operation の形式の版

- 版は operation の type ごとに付け、付帯情報に載せる。
  - 古い端末は、自分より新しい版の operation を未適用にする (「consume の失敗の扱い」の broken)。
  - 新しい端末は、古い版の body を upcaster で最新の形にしてから consume する。consumer は最新の形だけを扱う。
  - upcaster で書けない変更 (結果が consume した時点の状態で決まる、意味の変更) のために、版ごとの consumer を書ける逃げ道を用意する。
  - 版は body の形に付く。operator の引数は対象外 (引数を足しても body が変わらなければ版は上がらない)。
- 理由: 比べた案 (既存の type の body は変えず、新しい type を足す) より仕組みは多いが、consumer は最新の形だけを扱えばよく、
  「新しすぎる」を判別できる。プラグイン単位の版だと、変えていない type まで止まる。
- body はキーに名前を持つオブジェクトにする (位置の配列にしない)。consumer の引数は `(meta, body)`。
  - 理由: 同じ型の項目の取り違えを型で検出でき、補完でキー名が出る。
  - 代償: 量がキー名の分 (外枠に対して 1 割ほど) 増える。
- body の形の変化を仕組みで検出する。
  背景: 検査が無いと、古い端末は body に増えた項目を黙って捨てて適用済みにし、更新しても直らない食い違いになる。
  - m1: body を実行時のスキーマで consume の前に検査し、合わなければ失敗 (未適用) にする。
    手元の operator の body も、ログに記録する JSON の形で往復させてから検査して consume する (手元だけ JSON で往復できない値が consumer に届くことを防ぐ)
  - m2: スキーマを直列化して固定ファイルに残し、`pnpm run check` で変化を落とすテスト
    - body のスキーマは (プラグイン, type, 版) ごとに追加だけを許す。テーブルの定義はプラグインごとに今の定義を 1 つ持ち、受け入れたら上書きする
    - 外枠と c2c のメッセージのスキーマも、コアの版ごとに固定する (追加だけ)
    - `pnpm run check` はファイルを書かない。固定ファイルの更新は専用の実行で、追加とテーブルの上書きだけを書く。
      既存の版の変更と、type・プラグインの削除は手で編集させる
    - 固定ファイルの無いプラグインを見つけるため、ビルトインのプラグインの一覧を client-core に 1 つ置く
  - m3: upcaster の網羅を、`define()` の時点か型で検査する
- スキーマは tsutil に、JSON の型に限った DSL を自作する。consumer の引数と operation の body の型もスキーマから導く。
  理由: body は JSON で保存・送信するので、JSON 以外の型を書けなくてよい。直列化の形を自分で決められ、ライブラリの更新で固定テストが揺れない。
  - 書き方: プラグインの定義の `.schema` に、type ごとに版と body を書く。型の作り手は関数の引数で受け取る (`createTableDef` に揃える)。
    `.consumer` と `.operation` は `.schema` の後でしか書けない (型で強制)
  - 型は `string` `integer` `real` (有限) `boolean` `literal` `nullable` `array` `object` (キーが過不足なく一致) `ref` `lazy`。
    キーの省略、union、map、任意の JSON は入れない (後から足しても既存の直列化は変わらない)。値が無いことは `nullable` で表す
  - 型を絞れるのは `literal` と `ref` (列の branded の型) だけ。`createTableDef` の `string<T>()` のような型引数での絞り込みは用意しない。
    理由: 実行時の検査と型が食い違う。`ref` は実行時に列の元の型だけを検査し、参照先の存在は検査しない ([2] の waiting で受ける)
- コアの形式 (付帯情報の項目、外枠と c2c のメッセージの形) にも版を持たせ、版が完全に一致する ally とだけ同期する。
  - 版は c2c のすべてのメッセージ (`getPluginNames` の応答、`getOperationsAfter` の要求と応答、`operate`) に載せ、違えば無視して event (`incompatibleAlly`) を出す。
    c2c の受信ハンドラは送信元の ally を知らないので、最初のやりとりで 1 回照合するだけでは足りない
  - 版はメッセージの最上位の `version` に置き、この位置だけは版をまたいで変えない (形の違うメッセージからも版を読んで、違いに気付けるようにするため)
  - ログは、版を上げるときに端末ごとに同じ規則で変換する。operation ごとにコアの版を持たない (変換のコードは最初に版を上げるときに書く)
  - 理由: 比べた案 (未知の項目もログに丸ごと保存して中継する) は付帯情報の項目を足すときにしか効かず、c2c のメッセージの形を変えるには、一致するときだけ同期する形がいずれ要る。
    message の operation を試金石にした結果、[1] の後に付帯情報を足す機会はまれ (body の圧縮、署名くらい。版の参照 (note の bases、reaction の取り消し) は operation の id を body に入れる)
  - type ごとの版 (頻繁に上がる) は保存・中継して broken にし、コアの版 (まれに上がる) は同期を止める、と使い分ける
  - 代償: 更新していない端末は孤立する。更新せずに捨てると、その間の operation は失われる
- 状態: [1] で作るものは実装済み。
  - body のスキーマ・m1・m2: DSL は tsutil の `src/json/schema.ts`、`.schema` と m1 は `client-core/src/plugin/definer/index.ts`、
    手元の body の JSON の往復は `client-core/src/operation-log.ts` の `recordLocal`、m2 は `test/src/client-core/plugin/builtin/format-lock.spec.ts`
    (固定ファイルは `client-core/src/plugin/builtin/<プラグイン名>/format.json`)
  - type ごとの版: 記録するときに runtime が読み込んだスキーマの版を付け (`client-core/src/plugin-runtime.ts`)、
    新しすぎる版はプラグインの consume が `UnsupportedOperationError` で失敗させる (`client-core/src/plugin/definer/index.ts`)
  - コアの形式の版: 版とスキーマは `client-core/src/core-format.ts`、照合とメッセージの検査は `client-core/src/operation-sync.ts`、
    固定は `test/src/client-core/core-format.spec.ts` (固定ファイルは `client-core/src/core-format.json`)。
    外枠の body の位置は、DSL のコア専用の型 `jsonObject` で書く (プラグインの body に含めると `define()` がエラーにする)
  - upcaster、版ごとの consumer、m3、コアの版を上げるときのログの変換は、最初に版を上げるときまで後回しにする (backlog の [1])。

### DB ごとの形式の記録

- ワークスペース DB と端末 DB は、テーブルの持ち主 (種類 `formats` (記録の表自身)・`log`・`identity` (ワークスペースの識別子の表。ワークスペース DB だけ)・`plugin`・`index`・`terminal` と名前) ごとに、今の形式を記録の表 `table_formats` に持つ。
  開くときは、何かを作る前に、照合する持ち主の記録をすべて 1 つのトランザクションで今の形式と比べ、止める違いが 1 つでもあれば何も作らずに「形式の変化」(違った持ち主のうち種類と名前の順で最初のもの) で止める。
  止める違いが無ければ、記録の無い持ち主のテーブルを作って記録し、記録の違うプラグインと提供者は作り直す (「テーブルは作り直す」)。
  止める違いは、内部の持ち主の違い、持ち主が減ったこと、記録の無いプラグインの operation がログにあること、
  記録の違うプラグインについて、今の版より古い版の operation か、記録にあって今の schema に無い type の operation がログにあること (upcaster が無く、作り直すと broken になるため)。
  - 照合する箇所は 3 つ: ワークスペース DB の内部の持ち主 (ログの用意。作る経路か開く経路かを受け取る)、端末 DB の内部の持ち主 (端末の層の用意)、
    プラグインと提供者 (`getPlugins`。名前とテーブル名の重なりの検査と、DB に触らない読み込みの後で、組の全体を 1 回で照合する)
  - 開く経路では内部の持ち主を作らない: 表が 1 つも無ければ「ワークスペース DB が無い」、記録の表が無いか内部の持ち主の記録が欠けていれば形式の変化
    (別の DB が返ったか記録が壊れたときに、登録の actorId のまま新しいログを作らないため)。端末 DB は初めての起動を区別しないので、空なら作る
  - プラグインと提供者の組では、記録にある `plugin`・`index` の持ち主が組にもそれまでに読み込んだものにも無いこと (持ち主が減った) と、
    記録の無いプラグインの operation がログにあることも違いにする (前者は依存先から外れたプラグインの行が共有の提供者に残ることと、同じテーブル名の新しい持ち主が古い表を使うことを防ぐ。
    後者は「導入していないプラグインの operation はやりとりしない」の前提の実行時の検査)
  - 形式の中身: プラグインは `describePluginFormat` に宣言した索引の提供者の名前の一覧を足したもの (提供者の行は、宣言したプラグインの consume がログから作るため)、提供者は `describePluginFormat`、
    ログは `operations` の表と索引の DDL (tsutil の `normalizeSqlText` で整えた文) の組とコアの形式の版、記録の表と端末 DB の登録の表は tsutil の `serializeTableDef`
    (列の型の名前と、`init()` が実行する DDL を同じ関数で組み立てて整えた文)。内部の持ち主は作る表と索引の名前も含む
  - 比べ方は、形式の全体を JSON の値の等しさで比べる (DDL の改行・空白・大文字小文字だけの違いは、記録する前に整えるので違いにならない)。
    プラグインと提供者では、違いは作り直す理由で、止めるのは上の条件に当たるときだけ (type の追加やテーブル定義の変更では開ける)。
    古い版の operation の検査は、記録の `bodies` の版でなく、今の schema の版とログの operation の版を比べる (記録にあって今無い type は、記録の `bodies` から知る)
  - 理由: 定義が変わった後に `CREATE TABLE IF NOT EXISTS` が古い表を黙って使い続け、ログと食い違うことを防ぐ。
    先にすべて照合するのは、作りながら照合すると、違いが見つかる前に別の持ち主の表と記録をコミットし、開けない DB に使ったことの無い持ち主の記録が残るため
  - 代償: 止める違いはコードの更新から来るので、更新したどの端末も開けず、ally から取り寄せ直すことはできない。
    内部の持ち主の違いは、移行を書くか捨てるしかない。古い版の operation で止まるものは、upcaster の change (backlog [1]) まで古いコードのまま使うか、ワークスペースを捨てる
- 内部の表 (ログの表と索引、記録の表、ワークスペースの識別子の表、端末 DB の登録の表) の定義と、DB の種類ごとの内部の持ち主の一覧は `internal-tables.ts` に 1 つだけ置く。
  照合・plugin-manager のテーブル名の持ち主の表・内部の表の形式の固定は、この一覧から導く (足すときに 1 か所を忘れる余地を無くすため)。
  内部の表と索引は照合の中でだけ作る。照合の外で作られた表と索引は、開いた DB の `sqlite_schema` を記録の持ち主の名前と比べるテストで見つける
  (lint は定義を変数経由で渡すと抜け、開くたびの実行時の検査は利用者の DB に残ってから見えるため採らない)
- 内部の表の形式は固定ファイルで固定し、違い (持ち主の追加を含む) は更新用の実行 (`UPDATE_FORMAT=1`) でも書き換えずに手で直させる。
  同じ固定ファイルに、固定のテストの隣に置く見本のプラグインと提供者の記録も持つ (記録の組み立て・`describePluginFormat`・tsutil の直列化の形の変化を、ビルトインの形式の更新と混ぜずに知らせる)。
  理由: ログ・記録の表・端末 DB の記録の違いは、作り直しでも直らず (ログは replay の元、端末 DB は登録そのもの)、利用者の端末で開くときに初めて出て、回避は捨てることだけになる。
  更新用の実行はビルトインの表を変えるたびに走らせるので、上書きにすると内部の表の違いも黙って受け入れられる。変えたときに移行を書くか捨てるかは、最初に変えるときに決める (今は版の番号も移行の口も置かない)
- 前提:
  - 記録の無い持ち主を空で作ってよいのは、その持ち主のデータがログにまだ無い operation からしか生じないとき (「導入していないプラグインの operation はやりとりしない」)
  - 列の値の保存の形 (tsutil の `typeDefs` の変換) は記録に出ない。tsutil の `store.suite.ts` が固定するが、nomie の `check` は走らせない
  - プラグインと提供者の記録 (`serializeTableDef` の出力) は、tsutil の `init()` が実行する DDL の文そのものを含むので、DDL の違いは記録に出る (tsutil の sql-store の spec。上の値の保存の形を除く)
  - DDL を手で書く表はログの表と索引だけ (プラグインと提供者の表は `createTableDef` の定義から tsutil が作り、プラグインに渡す生の SQL は読み取りだけ)。
    ログの DDL も tsutil の表と同じ正規の形 (列は名前の順、名前を引用符で囲む、STRICT) にそろえる。ログの形式は文そのものなので、文の列を並べ替えるとログの形式が変わる
  - 照合は開く途中で、公開面を出す前にだけ呼ぶ (トランザクションは接続全体にかかり、外から出た文は黙って中に入るため)。守る仕組みは無い (照合の関数のコメント)
- 残る穴: 照合の後の `retryUnapplied` が DB の失敗で止まると、作った持ち主の記録が残り、その後で依存先を外すと「持ち主が減った」で開けない。
  永続化した DB を 1 回の `getPlugins` で読み込むことを守る仕組みは無い (破れると開けない側に倒れる)
- 考え直す条件: upcaster を入れるとき (古い版の operation で止めずに作り直す)。
  ログに全プラグインの operation を持つ見直しを採るとき (記録の無い持ち主もログから replay する)。内部の表を初めて変えるとき (移行の形を決める)。
  開いた後で表を作る機能を足すとき (照合に通すか、開いた DB の表と索引のテストの手順に足す)
- 守る仕組み: 型 (持ち主の型は db-format の 1 つ、照合・持ち主の表・固定は内部の持ち主の一覧を受け取る)、DI の依存 (pluginManager は operationLog に依存し、ログの照合の後にしか用意されない)、
  `getPlugins` の並行な呼び出しを入口で拒む検査、テスト (`test/src/client-core/db-format.spec.ts` の各シナリオと「開いた DB の表と索引」、
  `plugin-manager.spec.ts` の内部の表とのテーブル名の重なり、`internal-tables.spec.ts` の内部の表の形式の固定。固定ファイルは `client-core/src/internal-tables.json`。
  `db-format.spec.ts` の「DB の表は正規の形」が、ビルトインのプラグインをすべて入れたワークスペース DB と端末 DB の表を tsutil の `findNonCanonicalTables` で確かめる)。
  固定ファイルを手で直せば通るので、直すことを止める仕組みは無い (差分がレビューに出る)
- 状態: 実装済み (change `persist-terminal`。`client-core/src/db-format.ts`・`internal-tables.ts`・`operation-log.ts`・`plugin-manager.ts`・`terminal.ts`)。
  開けなかった理由には「形式の変化 (持ち主の種類と名前)」がある。プラグインと提供者の違いを作り直しにしたのは change `table-rebuild`。
  止める違いで開けないものを直す手段は、今は `remove` (ワークスペース DB を消す) だけ

### テーブルは作り直す

- プラグインのテーブルの定義か、いずれかの type の版が変わったら、そのプラグインのテーブルを捨ててログから replay する。マイグレーションは作らない。
- 作り直しは、プラグインごとに次の順で行う (spec table-rebuild)。
  1. 始め: そのプラグインの表を捨てて今の定義で作り、宣言した索引の提供者 (記録にある宣言と今の宣言) の表から `source` がそのプラグインの行を消し、
     形式の記録を作り直しの途中の印 `{ rebuilding: { bodies, tables, indexes } }` に書き換える。1 つのトランザクションで行う
  2. ログにあるそのプラグインの operation をすべて (どの状態のものも)、ログの順に、受信した operation と同じ規則で 1 件ずつ consume し、状態を書き直す
  3. waiting が残れば、applied になるものが無くなるまで、そのプラグインの waiting を再び consume する
  4. 終わり: 今の形式を記録する
  - 状態は引き継がずに一から求め直す (ignored を引き継ぐと、届く順で決まった結果が残るため)。作り直した結果は、ログの順に受け取った端末と同じになる
  - 印は今の形式と等しくないので、終わりの前で止まった DB は、次に開くときに同じプラグインを作り直す (印の `tables` を捨て、`indexes` の提供者から行を消す)。
    記録を消すのでなく印にするのは、「記録の無いプラグインの operation がログにある」を止める違いのまま残すため
  - 古い表は `PRAGMA defer_foreign_keys = ON` の後で捨てる (外部キーで参照し合う表を親から捨てても、同じトランザクションで作り直せばコミットできる。node:sqlite と sqlite-wasm で確かめた)
- 作り直すとき:
  - 開くとき: 照合が、記録の違うプラグインと、記録の違う提供者を宣言したプラグインを決め、照合のトランザクションで始め (手順 1) まで行う。
    提供者の記録が違えば、提供者の表も作り直して記録する。手順 2〜4 は plugin-runtime が、排他 (operationLog の `exclusive`) に入る処理のうち最初のものの始めに行う。
    排他に入る処理は 1 つの関数を通り、その関数が待っている作り直しを先に片付ける (公開面の処理が、作り直す前の空の表を読まないため)。
    ワークスペースを開く処理は起動時の再試行を待つので、作り直しは開く処理の中で終わり、その間は端末の層の用意を待たせる
  - 実行時: consumer が `RebuildRequiredError` を投げたら、受信の適用と再試行では、その consume だけを取り消し、その周を確定した後に、同じ排他の中でそのプラグインを作り直す。
    同じ周の残りのそのプラグインの operation は consume しない (作り直しで状態が決まるため)。作り直しの replay の中で投げたら broken にする (作り直しを繰り返さない)。
    手元の operator では、ほかの例外と同じく全体をロールバックして reject する
  - 作り直しで失敗したら、そのプラグインを始めからやり直すものとして待たせ、例外を投げる
- 通知: 作り直しの replay では `applied` を出さず、作り直したプラグインの名前を `changed` に載せる (「通知は consume の外で決める」)。
- 前提: ログの順 (`lamport`, `id`) で replay した結果が、届いた順に consume した結果と一致すること。「収束のテスト」で確かめる
  (ログの順の replay を基準にして届いた順の端末と比べ、プラグインごとの replay で、そのプラグインの operation だけからテーブルを作り直せることも確かめる)。
  届く順で食い違う consumer (同じ ID を作る operation の重なり) は、`RebuildRequiredError` で作り直して一致させる (「許可と表示の判定を分ける」)。
- 作り直しで直るのは、プラグインと提供者の記録の違いだけ。ログ・記録の表自身・端末 DB の表の記録の違いは、作り直しでも直らず、移行を書くか捨てるしかない (「DB ごとの形式の記録」)。
- 確定の単位: 手順 2〜4 は、手順 1 とは別の 1 つのトランザクションで行い、operation ごとに SAVEPOINT で包む (2026-12-24。change `rebuild-in-one-transaction`)。
  - 理由: OPFS では、確定のたびに起きる flush (1 回の確定に 6 回) と細かい書き込みが時間の多くを占めていた。
    普通のプロファイルでは flush が主で、シークレットウィンドウと同じ扱いのコンテキストでは書き込みが主になる (初めはこちらで測り、書き込みだけが原因とみていた)
  - 手順 1 を同じトランザクションに入れない。表を捨てるための `defer_foreign_keys` がトランザクションの終わりまで効き、外部キーの違反が 1 件の失敗 (broken) に分けられなくなる
  - 区切って確定しない。途中で止まればどのみち始めからやり直すので、区切っても得るものが無く、遅くなる
  - 1 件の失敗は、その operation の変更だけを取り消す。失敗の分け方 (waiting / broken) は受信と同じ関数 (`tryConsume`) が決める
  - 1 件の変更を取り消せないとき (容量の不足などで SQLite がトランザクションごと取り消したときを含む) と、確定に失敗したときは、全体を取り消して手順 1 の直後に戻す。
    開く処理で起きれば、そのワークスペースは開けない (大半が broken になったまま開くよりよい)。原因が無くなってから開き直せば、始めからやり直す
  - `broken` は、確定した後にまとめて出す
  - 守る仕組み: `plugin-runtime.spec.ts` の「作り直しの replay」(1 件の失敗、確定の回数、取り消しと確定の失敗、2 つのエンジンでの全文索引) と、収束のテスト
- 速さ: 開発用のコンテナの headless の chromium の、普通のプロファイルの OPFS で、ログに直接入れた message の operation 1000 件の作り直しは 6.5 秒が 1.6 秒になった。
  5000 件は約 7 秒、本文が長い (平均 1300 文字ほど) と約 9 秒 (2026-12-24)。初めに書いた「54 秒が 2.4 秒」「5000 件 (長い本文) で 27〜36 秒」は、シークレットウィンドウと同じ扱いのコンテキストで測っていて、大きく出ていた。
  前提: 実際の端末でも同じくらいで済むこと (未確認)。
  考え直す条件: 実際のデータで開くのを待つ時間が 30 秒を超えたとき (作り直しを開く処理の外に出し、待っている間の読み出しを待たせる)。2026-12-24 にユーザーと決めた
- 状態の変わらない operation の行は書かない (`setStatus`)。waiting は、開くたびと受信のたびに試し直すので、書くと件数に比例して OPFS に書き込む
- 状態: 実装済み (change `table-rebuild`。`client-core/src/db-format.ts` の照合と作り直しの始めと終わり、`plugin-manager.ts` の待つ組、
  `plugin-runtime.ts` の排他の入口と replay、`operation-log.ts` のログの順の読み出しと古い版の検査。テストは `test/src/client-core/table-rebuild.spec.ts` と `db-format.spec.ts`)。

### 大きい中身は blob にしてログの外に置く

- ファイルや画像などの大きい中身は、内容から導いたハッシュを ID にした blob にして、ログの外に置く。
  operation の body には参照とプレビュー (画像の荒いサムネイル、mp3 のタイトル・アーティストなど) を入れ、読み込む前はプレビューを出す。
- body を持たない operation は作らない (consume できず、端末ごとにテーブルが変わるため)。ログの形式は変わらない。
- blob の置き場所は端末固有の保存先 (持っているかが端末ごとに違うため)。作った端末にしか無いうちに失われうることは許容する。
- consumer に blob を読む口を渡さない。そのため、blob の中身の全文索引は consume では作れない。
- 転送は nomie に作る: 1 MiB ほどのかたまりを普通の c2c の要求で取り寄せる。
  blob の ID は manifest (かたまりごとのハッシュの一覧) のハッシュにし、かたまりごとに検証して、ally を替えて再開できるようにする。
  - c2c のメッセージにはバイナリの値を入れられ、1 フレームに詰めて暗号化されるので (`@my/util/data/binary-message-codec.ts`)、base64 で膨らまない。
  - pinipi にストリームは作らない (中身の識別・再開・検証は nomie の概念のため)。
- 状態: body スキーマの DSL の `lazy` 型と、参照の列挙 (tsutil の `src/json/schema.ts` の `collectLazy`) は実装済み。
  値は文字列であることだけを検査し、参照 (blob の ID) の書式は遅延読み込みの change で決める。
  残りは未実装で、遅延読み込みの change で作る (backlog の「遅延読み込みと添付ファイル」)。

### 使い始めと形式の変更

- 個人で複数端末を使い、ワークスペースを捨てる前提で試用する。
- 本番にした後に形式を変えるときも、ワークスペースの作り直しと、ログを変換して入れ直すマイグレーションでよい (プライベートで使うため)。
  - 注意: 端末は読み込んでいないプラグインの operation を持たないので、全 operation を持つ端末があるとは限らない。
- 採らなかった案: 形式の版 0 を試用、1 を本番とする線引き (作り直しとマイグレーションで足りるため)。
- 状態: 方針のみ。

## プラグイン

### プラグインは信頼するコードとし、規約は仕組みで守る

- プラグインの作者はユーザだけなので、プラグインは信頼するコードとして扱い、隔離しない。
- そのぶん、規約は型・テスト・実行時の検査で守る (作者が自分だけでも忘れる前提)。規約と、それを守る仕組み:
  - body は JSON で往復できる値だけ: m1 と、手元の body の JSON の往復 (「operation の形式の版」)。型もスキーマから導く
  - body の形を変えない: m1 + m2
  - プラグイン名と type 名を変えない: m2 (追加しか許さないので、改名は削除として落ちる)
  - consume で他のプラグインを呼ばない: consumer に、自分のリポジトリと派生データの書き口だけを渡す (「プラグインの 3 つの面」)。
    依存先面は operation・core・table だけで consume を持たない
  - 派生データの行に元のプラグインの名前を持たせる: 派生データの書き口の store が `source` 列に自動で付け、削除もその名前の行に限る。
    提供者のテーブルは `createIndexTableDef` で作り、主キーを (`source`, `id`) にする (他のプラグインの行を DB の制約で上書きさせない)。
    書き口は元のプラグインの consume の間だけ書ける
  - 持ち主をまたぐ外部キーを作らない: `define()` が、`table` の列の `references` が自分の `table` だけを指すことを確かめる
  - 書けるのは consume だけ: リポジトリを読む関数 (`read`) と書く関数 (`write`) に分け、core / query / operation の生成には読む関数だけを渡す (型と実行時)。
    書く関数が受け取る store は、自分の `.table` に宣言した定義 (同一性で比べる) の `saveAll` / `delete` だけを持ち、
    そのプラグインの consume の間だけ書ける (consume が立てる印。外で呼ぶとエラー)。生 SQL は読む側の `fetch` だけで、読み取りの文かを軽く検査する。
    これで、並行した書き込みが consume のトランザクションに紛れ込む穴も塞がる。わざと持ち出した書く関数を、自分の別の consume の間に呼ぶことは防げない
  - consume は DB の外に作用しない (再試行や作り直しの replay で繰り返されるため): 通知は runtime がコミット後に出す (「通知は consume の外で決める」)
  - ログを書く関数を runtime の外に公開しない: 書く手段はログごとに 1 回だけ取り出せ (`takeWriter`)、runtime が用意するときに取り出す。
    受信した operation の (`plugin`, `actor`, `seq`) の重なりは、黙って捨てずに event (`seqConflict`) を出す
  - 同じ名前で別のプラグインを登録しない: `getPlugins` が、取得済みの名前の別のインスタンスをエラーにする
  - core と operation の関数が受け渡す値 (core の引数と戻り値、operation の引数) は JSON の値: 定義の builder の型 (関数ごとに型エラー。`any` は通る) と、
    画面と本体の境の実行時の検査 (「画面と本体を分ける」)
  - プラグインが順不同に耐え、収束する: 「収束のテスト」 (ビルトインのプラグインは fixture が無いと型の検査とテストが失敗する)
- 状態: m1 と m2 は実装済み (「operation の形式の版」)。ログと登録の検査は実装済み (`client-core/src/operation-log.ts`、
  `client-core/src/plugin-runtime.ts`、`client-core/src/plugin-manager.ts`)。読み書きを分けたリポジトリと store は実装済み
  (`client-core/src/plugin/store.ts`、`client-core/src/plugin-manager.ts`)。派生データの書き口は実装済み (change `derived-index-writer`。
  `client-core/src/plugin/definer/define-index.ts`、`client-core/src/plugin/store.ts` の `createIndexWriteStore`)。
  収束のテストは実装済み (change `convergence-test`。`test/src/helper/convergence.ts`)。

### プラグインの 3 つの面

- プラグインを、使う側ごとに 3 つの面に分けて渡す。
  - runtime 面 (runtime と検索の実行器が使う): name、type ごとの版とスキーマ、consume、allow、query
  - 依存先面 (依存元のプラグインが使う): operation (Operation[] を返すだけ)、core、table
  - 公開面 (アプリが使う): 記録して consume する operator、許可されるかを返す can、core。query はアプリが直接呼ばず、検索の実行器が使う。
    table は持たない (公開面は画面と本体の境を越え、テーブル定義は JSON の値でないため。画面の側は自分で import した定義の table を使う)
- 各部分は、受け取るものを引数にとる関数にする (例 `.consumer(({ repo, derived }) => ({ ... }))`)。
  定義 (`definePlugin()...define()`) は素のデータで、依存先の定義・テーブル・リポジトリを中に持ち、読み込みは pluginManager の `getPlugins` が行う。
  - consumer: 自分のリポジトリ (読み書き) + 派生データの書き口
  - allow: 自分のリポジトリ (読み取り)
  - operation: 自分のリポジトリ (読み取り) + 依存先面
  - core: 自分のリポジトリ (読み取り) + 依存先面
  - query: 自分のリポジトリ (読み取り)
  - わざと持ち出すことは防げないが、「収束のテスト」で見つかる (consume が持ち出した他のプラグインの関数でそのテーブルを読むと、
    そのプラグインの operation だけを replay した端末で結果が変わる)。
    consume が自分の読む側の store で他のプラグインのテーブルを読むことは、読む範囲の検査 (「変更の通知」) が開発中とテストで先に見つける
- core と query は、依存先のテーブルを SQL で読んでよい (読み取りのみ)。consume は自分のリポジトリだけを使う。
  - 理由: SQL をそのまま使うのは結合のため (message とタグを 1 回の JOIN で取る)。
  - 代償: 依存先のテーブル定義が、依存元にとっての公開 API になる (m2 で変更は検出できるが、依存元の SQL が壊れたかは分からない)。
- リポジトリはプラグインの定義の中に置き、他のプラグインから要求できなくする。
- pluginManager (定義の登録、依存の解決、同じ名前の検出、面の保持) は client-core の外に出さない。
  画面には、ハンドルの `select` (定義の組) で公開面を渡す (「ワークスペースを開く関数とハンドル」)。
- 理由: 今は依存元のプラグインに完全な形 (consume を含む) が渡り、consumer・operation・core・query が同じ plugins と repositories を
  closure で共有するので、consume で他のプラグインを呼ばないことや、書けるのは consume だけであることを型で守れない。
  RepositoryDef は export された injectable でどのプラグインも依存に並べられ、リポジトリは sqlStore 全体を受け取るので、他のプラグインのテーブルも書ける。
- 状態: 実装済み (change `plugin-faces`。`client-core/src/plugin/definer/index.ts`、`client-core/src/plugin-manager.ts`、`client-core/src/plugin-runtime.ts`)。
  派生データの書き口 (`derived`) は実装済み (change `derived-index-writer`)。runtime 面の allow は実装済み (change `consume-result`)。
  公開面は、本体の側では `pluginRuntime.expose`、画面の側ではハンドルの `select` で渡す (change `workspace-handle`)

### 他のプラグインの実データは operation で変え、派生データは手元で作る

- あるプラグインの操作が別のプラグインの実データを変える場合、consume の中で相手のプラグインを直接呼ぶのではなく、相手のプラグインの operation を生成する。
  - 理由: 操作の元になったプラグインを入れていない端末でも、影響先のプラグインのデータは同じに変わる必要がある。
- 索引 (searchable への登録、全文検索、バックリンク) のように計算し直せる派生データは、元のプラグインの consume の中で、派生データの書き口を通して手元に作る。
  派生データの行には元のプラグインの名前を持たせ (書き口が自動で付ける)、元のプラグインのテーブルを作り直すときに一緒に消す。
  - 理由: operation が倍にならず、本文もログに 2 重に残らない。導入していないプラグインの (表示できない) 行が入らない。
    将来の横断の索引と作り方が揃う。
  - 代償: searchable のテーブル定義を変えたら、索引を書く全プラグインを replay する。
- 派生データの書き口は、索引の提供者 (`defineIndex()`) が定義する。提供者は name・table・書き口の関数 (`writer`)・query だけを持ち、
  operation と consume を持たず、プラグインの名前の一覧と同期に現れない。プラグインは `.indexes({ searchable })` で宣言し、
  consumer が `derived.searchable.put(table.tags, tagId)` のように呼ぶ。作成時刻などは consume している operation の付帯情報 (`meta`) から導く
- 状態: 実データの operation と派生データの書き口は実装済み (change `derived-index-writer`)。
  tag は consume で searchable の書き口に登録する (`client-core/src/plugin/builtin/tag/index.ts`)。

### 複数のプラグインにまたがる操作は operation として合成する

- 複数のプラグインにまたがる操作は、他のプラグインに依存するプラグインの operation として合成する。
  依存先面の operation を混ぜて返せば、1 回の operator の記録と consume が 1 つのトランザクションになる
  (operation の関数は記録の前に動くので、検査で失敗しても何も残らない)。
  例: message の `post(text, tags)` が、tag の `attachTagByName` で tag の operation (手元に無いタグの作成と付け外し) を混ぜて返す。
  依存先面の operation の関数は schema の type と 1 対 1 なので、いくつかの type を組み合わせる関数は operation の関数にせず、依存元が呼ぶ普通の関数にする (`client-core/src/plugin/builtin/tag/attach-by-name.ts`)。
  依存元の operation の型に当たらない合成 (投稿の後に名前でタグを付けるなど) は、画面が公開面の operator を順に呼ぶ (`addTagByName`。別々のトランザクションになる。change `note-tags`)。
- 複数の operator の呼び出しをまとめるトランザクションは作らない。公開面にトランザクションの口が無いので、作りで守られる。
  - 理由: 受け取る側は 1 件ずつ適用し、operation はプラグイン・actor ごとに別に届き、導入していないプラグインの operation は届かないので、
    どのみち不可分にできない。
- 大量の取り込みは、取り込み用の operator が多数の operation を返す形で足りる。
- 状態: 合成は実装済み (`operation` の関数が他のプラグインの operation を返せる)。

### SQL はそのまま使う

- 結合やサブクエリなどがあり、SQL をうまく抽象化するのは難しいため、テーブル定義と SQL をそのまま使う (`@my/util/sql-store`)。
- 列の変更にマイグレーションは作らず、テーブルを作り直す (「テーブルは作り直す」)。
- ID は文字列のままにする。外部のサービスから作られるレコードに `rss-${url}-${datetime}` のような ID を付けることを想定しているため。
- 状態: 実装済み。作り直しは未実装。

### 収束のテスト

- プラグインごとの fixture (operator を呼ぶ手順) から operation を作り、別々のシャッフルで 2 端末に配って、テーブルの dump を比べる。
- ログの順 (`lamport`, `id`) の replay の dump をスナップショットと比べる。fixture の無いプラグインがあれば落とす。
- スナップショットが変わったら、そのプラグインのテーブル定義か、いずれかの type の版が変わっていることを求める
  (テーブルを変えずに consume の処理だけを変えたときの検出)。
  - 過去の operation にも新しい意味を及ぼすなら、中身を変えない upcaster を足す (版が変わるので作り直しが走る)。
    及ぼさないなら、古い版の consumer を残す。
  - 代償: body が同じでも版が上がるので、更新していない端末はその type の新しい operation を適用しない (個人で使うなら問題ない)。
  - 比べた案: 版とは別の「作り直すだけの番号」。古い端末も適用を続けられるが、更新まで意味がずれ、仕組みが 1 つ増える。
- fixture は 2 つの端末 (a, b) の公開面と、端末ごとの user の切り替え、互いに足りない operation をすべて渡す同期を受け取る。
  同じ lamport の並行な操作は、同期したあとの 2 端末で作れる。
- fixture の実行中だけ、乱数 (`crypto.randomUUID`、`crypto.getRandomValues`、`Math.random`) と時刻 (`Date`。operator を呼ぶたびに 1 ms 進む) を
  seed から決まるものに差し替え、actor を固定する。同じ fixture からは毎回同じ operation ができ、スナップショットをそのまま比べられる。
  2 回実行して比べ、違えば違反にする (差し替えていない乱数を使ったとき)。
  - 比べた案: 最初に作った operation を固定の入力にする (fixture の変更を見分けにくい) / ID の生成元を DI で入れる (tag と uuidv7 の呼び出し元に広がる)
- 届ける順: ログの順の replay (基準)、逆順を 1 件ずつ、固定の seed から作ったランダムな順列とランダムな受信の区切り、fixture を実行した 2 端末、
  プラグインごとの replay (そのプラグインの operation だけ)。seed は固定にし (CI で決定的にするため)、環境変数で変えて探せる。
- 受信させ終えたあとで broken を再試行せず、waiting と broken が残ることを違反にする。
  状態とテーブルは基準と比べる。プラグインごとの replay は、そのプラグインの分 (自分の表と、提供者の表のうち元がそのプラグインの行) だけを比べる。
- スナップショットは、そのプラグインの operation と、そのプラグインだけの replay の状態とそのプラグインの分の行、固定したときの版とテーブル定義
  (宣言した索引の提供者のものを含む) の記録を持つ。版とテーブル定義が同じまま、固定の operation の replay が固定と違えば、更新用の実行でも書かずに失敗する。
  fixture の変更など他の差は、更新用の実行で書き直す。
- 手書きの fixture に無い操作の重なりは、操作の列を自動で作って確かめる。プラグインごとの commands (今の状態を読んで、ランダムな操作を 1 つ行う関数の一覧) を、
  3 つの端末で seed から決まる順に、片方向の同期 (ログの一部だけのこともある)・user の切り替え・プラグインの作り直しと混ぜて行い、できた operation を同じ届ける順にかける。
  - 固定ファイルは作らない (seed を増やすたびに変わるため)。既定の seed は固定で、環境変数で広げて探す。落ちたら、手順を縮めて seed・手順・operation を出す
  - 前提: commands が作る操作だけを確かめる。既定の列がすべての type の applied と ignored を含むことはテストが守るが、値の選び方の偏りは守れない
  - 考え直す条件: 手書きの fixture か実際の利用で見つかった食い違いを、列を増やしても見つけられないとき (commands か手順の割合を変える)
- 作り直し (「テーブルは作り直す」) も比べる: ログの順の replay の後にすべてのプラグインを作り直した端末と、一部だけを受信した端末 (waiting を持つ) を作り直した前後。
  `replay` の順は受信の処理で適用し、作り直しの処理を通らないため。作り直しが operation を区切って読む境と、waiting の周の繰り返しは `plugin-runtime.spec.ts` が見る
- 限界: 固定ファイルは、fixture に無い入力での意味の変化 (どの端末でも同じように変わるもの) は検出できない。consume の変更と同時に無関係な列を足すと、版を上げなくても通る (テーブル定義が変わるので作り直しは走る)。
  索引の提供者の書き口の処理だけを変えると、元のプラグインの違反になる (提供者は版を持たないので、提供者のテーブル定義を変える)。
- fixture は、allow が ignored にする operation (他のユーザの編集と削除、tag の ID と名前の合わない `saveTag` と規則に合わない表示名) と、既にある ID を作る operation の偽造 (message の `post`) を含む。
  逆順やランダムな順では、偽造したものが先に届き、ログの順で前のものが後から届いたところで作り直す (`RebuildRequiredError`)。
- 状態: 実装済み (change `convergence-test`)。helper は `test/src/helper/convergence.ts` (`defineFixture` / `checkConvergence`)、
  ビルトインの fixture は `test/src/client-core/plugin/builtin/fixture/`、検査は `test/src/client-core/plugin/builtin/convergence.spec.ts`、
  スナップショットは `client-core/src/plugin/builtin/<名前>/convergence.json` (形式の固定と同じ `UPDATE_FORMAT=1 pnpm run test` で更新)。
  操作の列の自動生成は実装済み (change `convergence-commands`。`test/src/helper/generated-convergence.ts` の `defineCommands` / `checkGeneratedConvergence`、
  ビルトインの commands は `test/src/client-core/plugin/builtin/commands/`、検査は同じディレクトリの隣の `generated-convergence.spec.ts`)。
  手書きの fixture は 2 端末のままで、3 つ以上の端末は自動生成だけが使う。

### 補完が効き、同じ内容を 2 度書かない

- プラグインの API は、LSP の補完が効き、同じ内容を 2 度書かない形にする。
  表からの振る舞いが破綻しないなら、内部の型を犠牲にしてよい (既存の `@my/util/di/injectable.ts` と sql-store が目指していた形)。
- 2 度書かない例: consumer の引数と operation の body をスキーマから導く / searchable の type と thumbnail を table の定義から導く /
  許可の判定を consume と画面で 1 つの定義から導く。
- builder の順でスキーマを consumer より前に書かせ、consumer の引数に文脈から型を付ける。
- 補完のテストを置く: TypeScript の LanguageService の `getCompletionsAtPosition` で、fixture のカーソルの印の位置に期待する候補が出るかを確かめる
  (typescript はリポジトリのルートにある。起動に数秒かかるので spec を分ける)。判定は「期待する候補が含まれる」。
  - 理由: 型のテストは出来上がった型しか見ない。書きかけのカーソル位置で文脈の型が無いこと
    (型引数を書いている引数から推論する形。[1] より前の `.consumer<Consumer>(consumer: Consumer)`) は、補完のテストでしか見つからない。
  - 確かめる場所: [1] で `.schema(({ ` の後、`.consumer({ ` の後、consumer の body の分割代入、`meta.` の後、operation の戻り値の `[{ ` の後、
    `expose(...).tag.operator.` の後。後の段で table の列、`defineUi` の `plugins` の後などを足す。
- 状態: 仕組み (`test/src/helper/completion.ts`) と [1] の場所 (`test/src/client-core/plugin/definer.completion.spec.ts`) は実装済み。
  [2] の面を分けた後の場所 (各部分が受け取るもの、読む側の `repo.`、依存先面の `plugins.searchable.`、リポジトリの `store.`) も実装済みで、
  出てはいけない候補 (書く関数、`consume`) が無いことも確かめる

### 変更の通知

- プラグイン単位で知らせる。plugin-runtime は、operation を適用して変える処理 (手元の operator、受信した operation の適用、未適用の operation の再試行) の
  1 回の呼び出し (`exclusive` の 1 区間) ごとに、区間を出た後 (成功でも失敗でも) に、その区間で applied になった operation のプラグインの名前を
  重複なく `changed` (`{ plugins }`) で 1 回出す。applied が 0 件なら出さない。
  - 理由: 1 件ごとの `applied` は追いつきの 1 ページで何百回も出るうえ、読んだものとの関係 (どの読み取りを取り直すか) を読む側が組み立てる必要がある。
    失敗した区間でも、それより前にコミットした周の受信分は DB に残るので知らせる。区間を出た後に出すので、リスナから公開面の core を呼んでも止まらない
  - 索引の提供者の名前は載せない。提供者の行は、それを宣言したプラグインの consume だけが書くので、元のプラグインの名前で足りる
  - `applied` は残す。operationSync の配布と、人への通知 (「通知は consume の外で決める」) が 1 件の単位を要るため
- 取り直しの口は `pluginRuntime.watch(plugins, fn, { next, error })` で、読む関数全体を追跡する (案 a)。止める関数を返す (`changed` のリスナを明示的に外す)。
  - `fn` は追跡用の面 `p` (`p.<key>.core` だけを持つ) を受け取って読み、結果を `next` に、例外を `error` に渡す (画面は読み込み中・結果・失敗を出し分けるので、例外を黙って捨てない)
  - 依存は、その実行で `p` を通して呼んだ core のプラグインと、その推移的な依存先 (pluginManager の `getDependencies`)。依存に当たる `changed` で実行し直す
    (購読先を人が書かない)。依存は実行のたびに求め直す。例外の前に呼んだものも依存に入る
  - 実行中に依存に当たる `changed` が来たら、その実行の結果を捨てて実行し直す (渡す結果は、コミット済みの 1 つの状態から読んだものにする)。
    依存は実行が終わるまで決まらないので、終わってから突き合わせる。結果の等しさは比べない (比べるのは画面の側)
  - 追跡用の面は、読む関数の実行が終わるまでだけ使える (待ち忘れた読み取りが依存に入らないことを見逃さないため)
  - `can` を載せない: `can` の結果はログイン中のユーザでも変わるが、その変化は `changed` に出ないので、取り直しが漏れる。
    `operator` を載せない: 読む関数の中で書くと、その `changed` で自分を実行し直し続ける
  - `plugins` は呼ぶ側が渡す (キーが追跡用の面の型を決める)。画面の側では、ハンドルの `select` (と `open`) が定義の組を束ねた `watch(fn, ...)` を返す。
    実行し直しの状態の機械は `client-core/src/watch.ts` の `watchReads` 1 つで、本体の側と画面の側の `watch` が使う
  - 読む関数全体を 1 つの `exclusive` に入れない (中で公開面の core を呼ぶと入れ子で止まる)。間に挟まる書き込みは必ず `changed` を出すので、実行し直しで揃う
  - 採らなかった案: プラグインの core の関数ごとの口 (案 c。連鎖させると片方だけが新しい状態になる)
- 読み取りの直列化: 公開面の core (と追跡用の面の core) の呼び出しは、1 回ずつ operationLog の `exclusive` の中で行う (案 A)。
  operator は、operation の関数の呼び出しから記録と consume までを `exclusive` の 1 回の処理として行う。
  - 理由: トランザクションは接続全体にかかるので、`exclusive` の外の読み取りは、他の処理のトランザクションの途中の (ロールバックされうる) 状態を読み、それを直す知らせは来ない
  - 公開面の core の関数は、同期の関数も含めて Promise を返す。`exclusive` の中 (consume、allow、operation の関数) から公開面の core や operator を呼ぶと止まる
    (依存先面の core は素の core なので止まらない)
  - トランザクションの単位の読み書きのロック (案 B) は、追いつき中の読み取りの待ちが問題になったら足す (1 回の区間は 1 ページか 1 回の operator で、ページの間に要求の往復がある)
- 漏れの検出 (開発中とテスト): プラグインと索引の提供者の読む側の store が、文の読むテーブルを文脈ごとの範囲と比べ、外れたら実行の前に例外にする
  (`initPluginManager` の `checkReadScope`。test の helper は常に、client-web は開発時だけ有効にする)。
  - 読むテーブルは、sqlite の `EXPLAIN` の読み取りのカーソルを開く命令 (`OpenRead` / `ReopenIdx`) の root page を、`sqlite_schema` の `rootpage` と突き合わせて求める
    (JOIN・サブクエリ・`WITH`・索引を通した読み取りも元のテーブルとして数える)。生 SQL の `fetch` と `table(def).select` (断片のサブクエリを含む) の両方を調べ、
    同じ文でも呼ぶたびに、その時の文脈の範囲と比べる。引けない root page は持ち主の無いテーブルとして違反にする (見逃しより誤検出を選ぶ)
  - 範囲: core・query・operation の関数は、自分と推移的な依存先のテーブル。consume と allow (`can` の中の allow を含む) は、自分のテーブルだけ。
    索引の提供者の query は、その提供者のテーブルだけ。ログの `operations` と、索引の提供者のテーブル (宣言したものを含む) は、プラグインの文脈からは常に違反
  - 理由: 取り直しの依存 (読んだプラグインとその推移的な依存先) が足りることを、テストの時点で確かめる。
    consume と allow を自分のテーブルに限るのは、プラグインごとの作り直し (「テーブルは作り直す」) の前提で、依存先を読む consume の不一致は収束のテストが fixture の入力でしか見つけないため
    (緩めるのは後からでも易しい。要る場面が出たら、作り直しの扱いと合わせて、限った例外を宣言で足す)。
    core に宣言した提供者のテーブルを許さないのは、索引の行は提供者を宣言した全プラグインが書くので、許すと依存が「触ったプラグインと推移的な依存先」で足りなくなるため
  - テーブル名の一意性: `getPlugins` は、プラグインと索引の提供者をまたいでテーブル名が重なる場合と、ログの `operations` と重なる場合をエラーにし、何も加えない。
    テーブル名に持ち主の接頭辞は付けない (案 P1)。`EXPLAIN` で求めたテーブル名から持ち主を pluginManager の登録で引ければ足り、それには一意性だけが要る
  - 接頭辞の規則 (案 P2) は、プラグインの作者がユーザだけである前提で採らなかった。描画用プラグインの動的な読み込みで他人のプラグインを入れる想定が出たら考え直す
  - 採らなかった案: SQLite の authorizer (tsutil の `createTagStore` がキャッシュした文の 2 回目の実行で呼ばれない。文のキャッシュを止めると本番の速さに響く)、
    (2026-11-19: tsutil の sql-store の作り直しで、実装は文を呼び出しのたびに準備するようになり、キャッシュは無くなった。この理由の前提が変わったので、authorizer を考え直す余地がある)
    生 SQL の字面からテーブル名を拾う (サブクエリ・`WITH`・別名で漏れる)。書き込みは、書く側の store が既に定義の同一性で限っている
  - 仮想テーブル (FTS5 など) の読み取りは `VOpen` になり、テーブル名を引けないので見逃す。
    全文索引の仮想表を読む文を組むのは検索の実行器 (`buildSearchSql`) だけで、プラグインの core と consume は Queries の条件しか返さないので、見逃しを受け入れる (change `text-search`)。
    考え直す条件: プラグインの core が全文索引を直接読む必要が出たとき (仮想表の名前から持ち主の表を引く検査を足す)
- 検索の結果の取り直し: 読む関数は、追跡用の面の次に検索の口 (`{ search }`) を受け取り、検索した実行は、読み込んだすべてのプラグインを依存にする。
  - 理由: 結果は、葉のプラグインに限らず、searchable に登録するどのプラグインの変化でも変わる。葉から正しい依存を集めても、今のビルトインで省けるのは user の変化だけで、集め漏れは「変わったのに読み直さない」見つけにくい間違いになる
  - 考え直す条件: 検索の結果に関わらない変化をよく出すプラグイン (既読など) を足すとき
- timeline は表示中の範囲を読み直す。下端で追従している間は最新の件を読み、新着もそのまま描く。追従していない間は表示中の範囲をカーソルの区間 (検索の区切りの `from`・`to`) で読み直し、
  新着は末尾に足さずに「新着 N 件」と数える (押すと最新に戻る)。範囲の途中に後から届いた件 (オフラインの投稿) は区間の中に入って描かれ、新着に数えない (「UI 側のプラグインと描画用プラグイン」)。
  - どの検索の結果も同じに見せる (2026-12-22。それまでの「検索の結果は並びを動かさず『新しい結果 N 件』を出す」を改めた)。並びは作成時刻で、一致の度合いで入れ替わることが無い。
    表示中の範囲に後から一致した件は間に入り、一致しなくなった件は消える (残すと、タグを外しても一覧から消えず、効いていないように見える)。読んでいる件の画面での位置は動かない
    - 考え直す条件: 一致の度合いで並べる検索を作るとき
- record 単位の購読 (`useRecord(table, id)`) と、結果の差分 (どの行が変わったか) は、遅くなってから最適化として足す。
- 状態: client-core の部分は実装済み (change `change-notification`)。Vue の composable (`useWatch`) と timeline の見せ方は実装済み (change `message-timeline`)。読む関数の中の検索は実装済み (change `search-timeline`)。

### 通知は consume の外で決める

- consume の中で notify を呼ばない。
  理由: consume は DB の外に作用しない (replay や再試行で繰り返される)。「自分が誰か」は端末固有なので、consume の決定性も崩す。
- runtime が「初めて適用した operation」を知らせる (作り直しの replay では知らせない。waiting から後で適用されたものは知らせる)。
  端末の層がプラグインの判定関数 (operation, 自分の userId, 読み取り専用のリポジトリ) を呼び、通知するかを決める。
- 付帯情報の user が自分の operation は通知しない。通知は DB に保存しない。
- テーブルの作り直しの後は、作り直したプラグインの名前で、ふつうと同じ形の `changed` を、作り直しを含む処理の 1 回の呼び出しの後に 1 回出し
  (その呼び出しで applied になった operation のプラグインの名前とあわせて重なりを除く)、理由 (`reason`) は足さない
  (画面の取り直しは、変わった理由によらないため。ユーザーと確認済み)。作り直しで状態とテーブルが変わらなくても、作り直したプラグインの名前を載せる。
- 状態: 知らせる口は実装済み (change `consume-result`。plugin-runtime の `applied` の event。受信分は周ごとのコミットの後に、1 件ずつ `origin: 'received'` で出し、
  ignored では出さない)。作り直しの replay で `applied` を出さず、`changed` に作り直したプラグインを載せることは実装済み (change `table-rebuild`)。判定関数と端末の層は未定。

## 端末と画面

### ワークスペースを開く関数とハンドル

- 本体の側: client-core に、ワークスペースを開く関数 (`openWorkspace`) を 1 つ用意し、DI の組み立てと初期化の順序 (actorId → プラグイン (user を含む) → retryUnapplied → 同期 → 接続) を閉じ込める。
  actorId、ログイン中のユーザの初期値、DB を新しく作ったか既存の DB を開いたか (`mode`) を受け取る。
  接続の終わりは待たず、接続の状態 (接続中・接続済み・失敗 (段階付きと、接続し直す予定 `retrying`)・切断・閉じた) を知らせる。組み立てか読み込みに失敗したら、開いた DB を閉じてから reject する
  - 再接続 (2026-12-16。change `auto-reconnect`): 試行 (識別子の読み出しから、接続済みを経て、その接続が終わるまで) を 1 つの関数にし、試行ごとに AbortController を作り、ループが 1 本ずつ繰り返す。
    試行を終える手段は signal の中断だけ (pinipi の `connect` に渡し、返ったあとは接続の `hac` に結び付ける `connectUntil`)。試行の上限 (既定は 15 秒、サーバへの接続からワークスペースのログインの応答まで) と閉じる処理がそれを使う。
    切断と、サーバが拒否したのではない失敗のあとは、1 秒から倍にして最大 30 秒の間隔で接続し直す (接続済みになったら 1 秒に戻す。値は `createTerminal` の `reconnect` で変えられる)。
    サーバのログインとワークスペースのログインの拒否と、ワークスペースの識別子の違いでは接続し直さない。
    接続済みのまま応答しなくなった接続は、pinipi の物理接続の生存確認 (pinipi の spec `session` の「応答しなくなった物理接続」。2026-12-24) が 30〜45 秒で終わらせ、切断として接続し直す
- 端末の層 (`createTerminal`) は画面に依存しないので client-core に置く。開けるプラグインの定義の一覧 (依存先と宣言した索引の提供者までたどり、user を含める。
  同じ名前の別の定義があれば用意の時点で失敗する。たどり方は plugin-manager の `collectDefinitions` の 1 つ) と、
  保存先の口 (端末 DB を開く・actorId の場所にワークスペース DB を作る・開く (無ければ null)・消す) を外から受け取る。プラグインは名前で指定して開く (定義は境を越えないため)。
  場所の決め方は口の実装だけが持ち、端末 DB には actorId だけを保存する (場所の規則を 2 か所に書かない)
- 一覧は端末 DB の登録と 1 対 1 で、開いた項目と開けなかった項目 (理由: ワークスペース DB が無い・形式の変化 (持ち主の種類と名前)・その他の失敗 (名前と message)) がある。
  理由は、例外とその `cause` の連鎖から 1 つの関数で決める (ログの照合の失敗は DI が包むため)。端末 DB の形式の記録が違えば、用意そのものが失敗する (「DB ごとの形式の記録」)
  - 登録 (`open`): 名前と形式の照合 → 同じキーの検査 → 識別子と actorId を作る → DB を作る → 開く → 登録の行を書く → 一覧に加える。途中で失敗したら、ハンドルか DB を閉じて DB を消す。
    actorId を作るのはここだけで、用意のときは開く口だけを呼び、null なら作らずに開けなかった項目にする。
    理由: 行を先に書くと、止まったときに「DB が無い」項目が残る (DB を先に作れば、残るのは誰も指さない DB だけ)。ログを失った DB で同じ actorId を使うと、配布済みの operation と `seq` が重なる
  - 用意: `createTerminal` は非同期で、端末 DB を開き、登録をすべて並行に開こうとして、決着してから resolve する。開いたワークスペースは接続を始める (通知と横断検索に要る)。
    用意で一覧に入った項目は、加えたの event を出さない (通り道をつなぐのは用意の後)。開けなかった項目は、外すか用意し直すまで変わらない (開き直す口は作らない)
  - 外す (画面の側の端末の層の `remove(識別子)`): 一覧から除いて知らせる → ハンドルを閉じる → 登録を消す → DB を消す。
    理由: 一覧から除くことは、永続化すると「この端末からワークスペースを外す (同期していない operation を失う)」になる。それを `close` と呼ぶと、画面を閉じる程度のつもりで呼ばれうる。
    登録を消してから DB を消すので、途中で止まっても残るのは誰も指さない DB で、「DB が無い」項目ではない
  - 本体の端末の層の `close` (本体の側だけ): 閉じた印を立て、途中の `open`・`remove` が決着するのを待ち (止めない)、一覧の項目を除いて、ハンドルと端末 DB を閉じる。登録と DB は消さない
    (テストの再起動と、ブラウザのタブの引き継ぎに使う)。止めないのは、止めると `open` は行を書く前か後か、`remove` は行を消す前か後かで後始末が分かれるため。
    ハンドルは自分を閉じる口を持たない (画面の側も本体の側も)。閉じるのは端末の層の `remove` と `close` だけ (本体の側のコードがハンドルを閉じると、登録が残ったまま一覧から消える)
  - ログイン中のユーザは、登録から初期値を渡し、ハンドルの変化の event で登録を書き換える (待たずに出す 1 文。端末 DB を閉じる前に終わる。失敗は `console.error` に出すだけで、画面には知らせない)。
    保存のリスナは、`open` と用意の両方が通る、一覧に加える 1 つの関数で足し、ハンドルの閉じ終わりで外す。ハンドルの閉じる処理は、受け付けた `login`・`logout` が終わってからリスナを外す
    (閉じ始めたときに途中の `login` が、成功で返るのに保存されないことを防ぐ)
- 同じワークスペースは、サーバの URL の文字列と、pinipi の正規化 (NFKC) を通した名前の組 (`workspace-key.ts`) で見分け、2 つ登録しない。
  一覧にあれば (開けなかった項目を含む) か開いている途中なら `AlreadyOpenError`、外している途中なら外し終わるのを待って開く。キーは保存せず、用意のときに求め直す
  (正規化が変わって同じキーの登録が 2 つになったら、後の登録をその他の失敗の項目にする)
- 画面の側: ハンドルは識別子・サーバ・ワークスペースの名前、`select`、ログイン中のユーザと `login`・`logout`、接続の状態、失敗の event を持つ。端末の層は一覧 (開けなかった項目と理由を含む) と `open`・`remove` を持つ。
  公開面と `watch` は、定義の組で `select` して得る (定義の名前と形式で、読み込んだプラグインと照合する。名前が同じで形式の違う定義は読み込んでいないものとする)
- 前提: 端末の層と開く関数は、テスト (Node の MessageChannel を通した画面の側。保存先は node:sqlite のファイルとメモリ) で確かめた。
  保存先の口の形 (作る・開く (無ければ null)・消す) は、sqlite-wasm の OPFS に合うことを確かめた (2026-12-14。change `persist-client-web` の試作とブラウザでの確認。開く経路の形式の照合も sqlite-wasm で通る)。
  OPFS の DB は、tsutil の `deleteSqliteWasmOpfs` を `ifOpen: 'wait'` で呼んで消す (開いている DB は消さず、閉じられるまで待つ)。
  web 版の用意は、引き継いだタブで前の本体が DB を閉じるのを待つ。前の本体はすべての DB を 1 回の `close` でまとめて閉じるので、1 つの登録だけが長く待つ場面は無いと見て、用意はすべての登録を待つまま。
  Tauri の本体の置き場所 (「画面と本体を分ける」) は未確認
- 考え直す条件: 前のタブを待って一覧が出ないことが実際に起きたとき。登録が増えて用意が目に見えて遅いと分かったとき (どちらも、用意をすぐに resolve し、項目に「開いている途中」を足す)
- 守る仕組み: 型 (開く口の戻り値の null、`openWorkspace` の必須の `mode`、画面の側と本体の側のハンドルと画面の側の端末の層に `close` が無い (型のテスト)、
  端末 DB の store は `transaction` と `close` を除いた型)。テスト (`test/src/client-core/workspace.spec.ts`・`terminal.spec.ts`・`terminal-channel.spec.ts`。画面の側のテストはすべて通り道を通る。
  test の helper の保存先の口は、口の呼び出しと文を門で止められ、接続が閉じていない actorId の DB を消すと reject する)、
  eslint (client-web で本体の側を import するのは `host.ts` だけ。test では helper の `terminal.ts` だけ)。
  消す口の「開いている間は呼ばない」は、helper の外の口 (client-web の OPFS) では検査しない (web 版で破ると、失敗せずに閉じられるまで待つ)。端末 DB を失ったことと初めての起動は区別しない (検出は [4])。
  OPFS の口は、tsutil の検査 (`mode` 必須、開いている DB を消さない) と、ブラウザでの確認のスクリプト (`client-web/scripts/browser-check.ts`。`check` に入らず、走らせ忘れても気づかない) で確かめる
- 状態: 実装済み (change `workspace-handle`・`persist-terminal`・`persist-client-web`。`client-core/src/workspace.ts`・`terminal.ts`・`internal-tables.ts`・`terminal-channel/`、`client-web/src/host.ts`・`terminal.ts`)。
  client-web の保存先の口は OPFS で、再読み込みしても登録とワークスペース DB が残る

### 画面と本体を分ける

- DB と接続を持つ本体を 1 か所に置き、各画面の文脈 (Tauri のウィンドウ、後の web のタブ) は通り道 (MessagePort の形) の向こうから端末の層とハンドルを使う。
  1 つの本体に複数の通り道をつなげる
  - 理由: Tauri 版はウィンドウを複数開けることが必須で、ウィンドウごとに JS の文脈が分かれる (2026-12-03 にユーザーと確認)
- web 版の本体は、ページが作る専用の Worker (`client-web/src/host.ts`) に置き、ページ (`client-web/src/terminal.ts`) とは MessageChannel でつなぐ。DB は本体の Worker の中で、tsutil が作る DB ごとの Worker に置く
  - 理由: 画面の描画と DB の処理を同じスレッドで競わせない。境の向こうに本体を置く形を web 版でも実際に通す (同じページの MessageChannel では、用意の失敗の扱いが試されない)
  - 本体の Worker の入口は、Window だけの API を使わない (`tsconfig.host.json` の `lib` は `ESNext` と `WebWorker`。client-core の `lib` も同じ)。そのため `navigator.storage.persist()` はページで呼ぶ (結果は問わない)
- web 版では、origin の中で DB を開いて使う本体は 1 つだけで、後から開いたタブが引き継ぐ (本体のロック `nomie:host` を `steal` で取る。前のタブが凍結されていても本体のロックで止まらない)
  - 引き継がれた本体は、開く処理の待ちを `TerminalClosedError` で取り下げ、用意が resolve していれば端末の層を閉じ、閉じる処理が決着したら (失敗しても) 境の本体の側を終えて
    (`end`。受けた要求に応答し、最後の知らせを送る)、Worker を終える。Worker が終わると DB の Worker も終わるので、閉じる処理が失敗しても新しいタブは待ち続けない。
    引き継いだ本体は、前の本体が DB を閉じるのを待ってから開く
  - 引き継がれたタブは、再読み込みするまで使えず、自動で取り戻さない (2 つのタブが取り合い続けるため)
  - 理由: 複数のタブを同時に使うには、タブの間で本体を共有する仕組みが要る。web 版は試用で、1 つのタブで足りる
- 画面の側は、本体の端末の層が閉じたこと (`terminalClosed`) と、境の本体の側を終えたこと (`terminalEnded`。待っている要求をすべて `TerminalClosedError` で reject する) を受け取り、閉じた状態になる。
  閉じた後の要求は送らずに `TerminalClosedError` で失敗する。最後の知らせで reject するのは、Worker が終わった後に着いた要求に誰も応答せず、画面の側の要求が決着しなくなるため
- 用意の失敗 (端末 DB の形式の変化など) は、境の本体の側が知らせ、画面の側のつなぐ処理が `TerminalSetupFailedError` (原因を持つ) で reject する。用意が引き継ぎで終わったら `TerminalClosedError` で reject する。
  web 版のページは、本体の Worker が「起動した」を送る前の Worker の `error` (module の読み込みや評価の失敗) も `TerminalSetupFailedError` にして、Worker を終える。「起動した」の後の `error` はコンソールに出すだけ
  (動いている Worker の捕捉されない失敗は Worker を止めないので、用意の間に中継サーバの経路で 1 つ起きても本体を終えない)
- 境を越える値は JSON の値に限る (core の関数の引数と戻り値、operation の関数の引数。無いことは null、省略できる引数を使わない)。
  境の両側はメッセージをすべて JSON のテキストにして送り、送る前に JSON の値かを調べる (外れたら `NotJsonError`。値は運ばず位置だけを持つ)
  - 理由: どの通り道 (Tauri の通り道、別のプロセスとの WebSocket) でも送れる。構造化複製に頼ると、JSON しか運べない通り道を作るまで漏れが見つからない
  - バイト列 (`Json<Uint8Array>`、c2c と同じ範囲) に広げるのは、型の制約を緩め、境の符号化を替える向きの変更で、プラグインは直さずに済む (backlog の「遅延読み込みと添付ファイル」)
- 定義は関数を含み境を越えないので、画面の側は名前と形式 (`plugin-format.ts`) で本体のプラグインと照合する
- 失敗は種類と種類ごとの項目で渡し、画面の側で同じクラスに作り直す (`errors.ts` の表 `errorKinds`。表に無いクラスは message だけの `Error`)
  - pinipi の `SessionEndedError` (要求の途中で接続が終わった) は、境の本体の側の 1 か所で `ResultUnknownError` (結果が分からない。`cause` に元の失敗) に写す。
    今これが起きるのは `createWorkspaceOnServer` だけで、自動ではやり直さない (作られていれば、作り直すと `WorkspaceExistsError` で分かる)。理由: 接続を待つ要求を後から足しても写し忘れない
- 本体は通り道ごとのリスナや購読を持たない (端末の層とハンドルに 1 回だけリスナを足し、つないだ通り道に知らせを配る)。画面の側は状態を写し、知らせで更新してから event を出す
- 本体が同じ処理の中で続けて出した知らせ (同じマイクロタスクの区切りまでに出たもの) は、通り道ごとの列に溜めて 1 つのメッセージ (知らせの配列) で送り、画面の側はすべて写してから event を順に出す。
  つないだときの状態と閉じたことも 1 つのメッセージで送る。応答の前には、その通り道に溜めた知らせを先に送る。`end` は溜めた知らせと最後の知らせを送り終えてから resolve する
  - 理由: 画面に見える状態を、本体のある処理が終わった時点のものにする (本体の `close` の「除いた」と「閉じた」の間で、開いていたワークスペースが「一覧に無い」に見えない。描くときもリスナの中でも)
  - 列を通り道ごとにするのは、溜めている間につないだ通り道に、つないだときの状態に反映済みの知らせを重ねて送らないため
  - 本体の処理が `await` をまたいで出す知らせは、別のメッセージになる
- 前提: Tauri で本体を置く場所 (隠したウィンドウか別のプロセス) と、ウィンドウの間の通り道を用意できること。未確認 (client-tauri が無い)。
  web 版は、PC の Chromium だけで確かめた (入れ子の Worker、ビルドしたもの、引き継ぎ、2 つのタブの競合、Worker の読み込みの失敗が `error` になること)。
  前の本体の `close` が決着すること (崩れると、引き継いだタブの一覧が出ない)。
  状態を受け取った後に本体の Worker だけが失われる場面は扱わない (待っている要求は決着しない。PC の Chromium でそうなる経路は見つかっていない)
- 考え直す条件: client-tauri で、どの置き場所にも本体を置けないと分かったとき。通り道が構造化複製を運べると分かり、JSON の制約がプラグインを書く邪魔になっていると分かったとき。
  web 版で複数のタブを同時に使うと決めたとき。画面が生きていて本体の Worker だけが失われる場面が実際に見つかったとき
- 守る仕組み: 型 (定義の builder が JSON の値でない引数と戻り値を関数ごとに型エラーにする。`any` は通る)、境の実行時の検査 (メッセージの全体を調べてからテキストにする)、
  テスト (画面の側のテストはすべて通り道を通る。閉じた・終えた・用意の失敗の知らせと、`end` の途中に送った要求が決着すること、閉じる途中の状態がリスナに見えないこと)、
  eslint (本体の側を import できる場所を限る。web 版の本体の Worker の入口は client-web の module を import せず、どこからも import されない)、
  型 (本体の Worker の入口と client-core の `lib` に DOM を入れない)、Web Locks (本体のロックの持ち主は 1 つ。tsutil の DB ごとのロックが、同じ DB を 2 か所で開かないことを別に守る)、
  ブラウザでの確認のスクリプト (`client-web/scripts/browser-check.ts`。`check` に入らない)。通り道ごとのリスナを足していないことを確かめる仕組みは無い
- 状態: 実装済み (change `workspace-handle` と `persist-client-web`。知らせをまとめることは change `ui-workspace`。`client-core/src/terminal-channel/`、`client-core/src/errors.ts`、`client-core/src/plugin-format.ts`、`client-web/src/host.ts`・`terminal.ts`)

### 検索の実行器

- 検索は条件の木で表す。葉は、読み込んだプラグインか索引の提供者の `query` の関数を名前で指して引数を渡し、節は and / or でつなぐ。
  実行器 (`pluginRuntime.search(tree, page)`) は木を `searchable_records` の 1 つの SELECT にし、(`createdAt`, `id`, `source`) の新しい順に、件数とカーソルで区切って返す
  (カーソルの条件は `before`・`after`・`from`・`to`。`take` で古い側から取っても、返す順は新しい順)。
  検索の文字列 (`#tag` など) の解析は木を作る側に置く (「検索の文字列」)。
  - 理由: 条件の解析と実行を分けると、木はコードからも作れ、query の言語を後から決められる。`searchable_records` は (source, id) で一意なので、
    同じ `createdAt` の並びも一意に決まり、カーソルで漏れも重なりも無い
- query の関数は `Queries` (`{idColumn, condition}` の並び。並びの要素は or) を返す。idColumn が searchable の `id` の要素は外側の表に直接掛け、
  ほかの表の要素は `sr.id IN (SELECT q.<idColumn> FROM <表> AS q WHERE …)` の ID の集合にする。条件の列は idColumn と同じ表の列に限り、
  idColumn の表は葉の読める範囲 (プラグインは自分と推移的な依存先の表、索引の提供者は自分の表) に限る (実行時に検査し、違えばエラー)。
  - 理由: 「CTE に固定する」(2026-12-16 にナンさんが承認) を、条件の表ごとに ID の集合を作る形として実装した。外側の表の条件 (`type` など) は集合にすると索引の順に読めなくなるので直接掛ける
  - 比べた案: searchable を時刻の順に読み、条件を EXISTS で確かめる形。一致の多い条件では速い (0.2 ms と 55 ms) が、一致の少ない条件では遅い (9〜21 ms と 0.8 ms)
    (どちらも `ANALYZE` をした DB の数。本番は `ANALYZE` をせず、一致の多い条件は 10〜19 ms。2026-12-22)。
    形を選ぶのは実行器の中だけで、プラグインの Queries は変えずに使い分けを足せる
  - 考え直す条件: 実運用で、一致の多い条件の検索が遅いと分かったとき (EXISTS との使い分けを実行器に足す)
- 葉が解決できない (プラグインや関数が無い) ときは、その葉は何にも一致せず、結果の `unresolved` に返す。関数が投げた・配列を返さない・値が不正なときはエラーにする。
  - 理由: 読み込んでいないプラグインの葉は、共有した URL や古いチャンネルの設定で起きうる。全体を失敗させず、何が効いていないかを画面が出せる
- 画面は、ハンドルの `search(tree, page)` で境の向こうから同じ検索をする。木は JSON の値で、文字列は画面の側で解いてから送る (読めない理由をすぐに出せ、本体は文字列を知らない)。
- 検索は runtime の `exclusive` の中で、1 つの状態に対して行う (途中で consume や読み込みが挟まらない)。
  ただし遅い要素 (全文索引で引けない `contains`) は、先に区切って ID の集合にする (下の「部分一致」)。
- 部分一致: 条件の演算子 `contains` は `string` の列の部分一致。列に tsutil の全文索引 (FTS5 の trigram) があり値が 3 文字 (符号位置) 以上なら
  `q.rowid IN (SELECT rowid FROM <仮想表> WHERE <仮想表> MATCH '"値"')`、それ以外は `LIKE '%値%' ESCAPE '\'`。3 文字の境は `client-core/src/contains-length.ts` の 1 か所
  - 遅い要素は、要素の表を rowid の範囲 2000 行ずつに区切って temp の表に集め、区切りごとに `exclusive` に入り直す (区切りの間に投稿・編集・受信の適用が入れる)。
    区切りの間に operation が applied になったら集め直し、3 回続いたら区切らずに集める。最後の SELECT で、遅い要素を temp の表の ID の集合に置き換える
  - 理由: web 版の保存先 (opfs-sahpool) は 1 つの DB を 1 つの接続でしか開けず、別の接続で並行に読めない。重い検索をしながら別のタブで作業するので、
    検索が投稿と同期を止めないようにする (2026-12-22 にナンさんが承認。change `text-search` の Decision 7)。
    区切りの合計は区切らないときとほぼ同じ (10 万行で区切りごと最大 3 ms)。`and` の短絡は失われる
  - 打ち切り: `search(tree, page, signal)` は `AbortSignal` で区切りの間に打ち切る。watch は結果を捨てると決まったとき (実行中の変化) と止めたときに打ち切り、
    画面の側の検索は境の要求 `cancelSearch` で本体の検索を打ち切る
  - 本番の sqlite-wasm は `SQLITE_TEMP_STORE=2` で組まれ、temp の表はメモリに置く (opfs-sahpool のファイルの枠を使わない)
- 索引: `searchable_records` に (created_at, id, source) と (type, created_at, id, source)、`tag_records` に (tag_id, record_id)。表の定義が持つ (tsutil の `setIndexes`)。
  名前は `表(列,列)` で、形式の固定 (format.json) に入る。
- 守る仕組み: テスト (`test/src/client-core/search.spec.ts`。並び・カーソル・解決できない葉・列の検査・1 つの状態)、format.json と収束の固定ファイル (索引と表の定義)。
  索引が効くことを守る仕組みは無い。形か索引を変えるときに `test/src/script/search-bench.ts --plans` を node:sqlite と sqlite-wasm の両方で回す (backlog の [5])
- 状態: 実装済み (change `search-executor`。`client-core/src/search.ts`、`client-core/src/plugin-runtime.ts` の `search`)。結果の取り直しと境は change `search-timeline`。
  部分一致と区切って集める実行は change `text-search`

### 本文の索引

- ビルトインの索引の提供者 `text` (`client-core/src/plugin/builtin/text/`) は、元のプラグインのレコードごとに 1 つの本文を持ち、query の `contains(語)` で部分一致を引く。
  表 `text_records` の本文の列に tsutil の全文索引 (FTS5 の external content、trigram、大文字と小文字を区別する) を付け、表を書くとトリガーで揃う。
- 本文と語は、NFKC にし、小文字にし、`ς` を `σ` にし、空白の連なり (改行・タブ・全角の空白を含む) を 1 つの半角の空白にしてそろえる (`normalize.ts`)。語は前後の空白も除く。
  全角と半角・英字の大小を区別せず、囲んだ語は本文の改行をまたいで一致する。そろえて空の語は何にも一致しない
  - 理由: 語は URL の `q` に残るので、一致の規則は戻せない (2026-12-22 にナンさんが承認)。タグの名前と同じく値の比べ方として NFKC を受け入れる。
    本文は consume した時点の NFKC で索引に入るので、実行環境の Unicode の版が上がって分解の変わる文字は、作り直すまで一致しないことがある
- message は表示する版 (heads のうち (lamport, id) が最も後の版。画面の本文と同じ規則で、repository の `fetchShownVersions` の 1 か所) の本文を書く。
  post は投稿した本文、edit は表示する版の本文を書き直し (削除済みなら書かない)、delete は消す。古い版と、競合で表示していない版には一致しない
- 検索の文字列の語は `text` の `contains` の葉になる (「検索の文字列」)。3 文字に満たない語は全件を区切って読むので遅い (10 万件で 1 語 50〜60 ms)
- 表を捨てるときは、全文索引の仮想表 (影の表を含む) も捨てる (tsutil の `dropTable`。`db-format.ts` の `dropTables`)
- ネイティブ版の SQLite にも FTS5 の trigram (3.34 以降) が要る。`recursive_triggers` は tsutil が接続を store に登録するときに有効にする (REPLACE で置き換わる行の削除のトリガーを動かすため)
- 守る仕組み: `test/src/client-core/text-search.spec.ts` (spec のシナリオを node:sqlite と sqlite-wasm で、区切り・打ち切り・作り直し)、形式と収束の固定ファイル、
  `db-format.spec.ts` (仮想表と影の表の名前も記録のある持ち主のもの)、browser-check の検索の場面 (OPFS)
- 状態: 実装済み (change `text-search`)

### 検索の文字列

- 検索は、人が書ける 1 つの文字列で表し、URL の `q` とチャンネルの設定に残す。書き方の定義は `client-core/src/query-language.ts` の 1 か所
  (`parseQuery` で条件に解き、`formatQuery` で文字列に戻し、`toSearchTree` で実行器の木にする)。
  - `#タグ` (名前。表示名ではない)・`@type:<テーブル定義の名前>`・語・`"空白や括弧を含む値"`・`'同じく囲んだ値'`。空白は「かつ」、`or` は「または」で「かつ」を先に組み、括弧で変える。空はすべてのレコード
  - 記号・`@` の名前と値・`or` は全角でも同じに読む (U+FF01〜U+FF5E と全角の空白。NFKC は Unicode の版で変わりうるので使わない)
  - 見る人や日で意味が変わる語 (「自分」「今日」) は書けない。入力のときに絶対の値に置き換える (「ルーティングと URL」)
  - 理由: 共有した URL は端末の外に残り、後から意味を変えられない (2026-12-22 にナンさんが承認)
- 読めない文字列は推測で直さず、理由と位置を返す。迷う書き方はエラーにする: エラーは後から意味を足せるが、一度通したものの意味は変えられない。
  除外の `-` と、囲まない `and`・`not` は、後のために空けてある。囲まずに書けるタグの文字は、通す側を決める (`#a、 #b` を名前 `a、` のタグとして黙って通さない)
- 条件は特定のワークスペースによらない (タグは ID でなく名前で持ち、DB を引かずに解ける)。横断検索は、同じ条件をワークスペースごとに引く
- `@名前` と条件の対応は、同じファイルの 1 つの表に置く。考え直す条件: 2 つ目の `@名前` をプラグインが提供するとき (プラグインの宣言から集める形にする。文字列と解いた条件は変わらない)
- 語は、本文の索引 (`text`) の `contains` の葉になり、本文の部分一致で引く (「本文の索引」。change `text-search`)。語の読み方は、使えるようにする前に決めた (2026-12-22 にナンさんが承認。change `query-words`):
  - 囲まない語は、空白・括弧・`"`・かぎ括弧 (`「」『』｢｣`) と、途中の `#` (末尾の `C#` は通す) を除く文字で書ける。途中の `'` は文字 (`don't`)
  - 囲まない語の先頭の長音符 (`ー`・`ｰ`。全角で打った除外の `-` と見分けられない) と、文字も数字も無い語 (`|`・`&`。後で組み合わせの記号にできる) は、後のために空けてある
  - かぎ括弧は、後で引用符の意味を足せるようにエラーにしてある。考え直す条件: 本文の検索を試用して、途中の `#` やかぎ括弧を囲む手間が目立つとき (エラーを緩めるだけで、残っている文字列の意味は変わらない)
  - 語の数は条件の数の上限のほかに制限しない。3 文字に満たない語 (そろえた後の符号位置で数える。`countShortQueryWords`) が `shortQueryWordWarningThreshold` (3) 以上なら、
    画面が「短い言葉が多いので、検索に時間がかかることがあります」と知らせる。3 文字以上の語は全文索引で速いので数えない (change `text-search`)
- 条件の数と括弧の深さは 200 まで (SQLite の式の深さの上限を超えて SQL のエラーにならないように)。上げることはできるが、下げると残っている文字列がエラーになる
- 守る仕組み: `test/src/client-core/query-language.spec.ts` (書き方の例ごとに条件とエラーを固定し、乱数の条件で往復を確かめる)。`formatQuery` は作った文字列を解いて元と比べ、違えば例外を投げる
- 状態: 実装済み (change `query-language`、語の読み方は change `query-words`、語の検索は change `text-search`)。chat の timeline が `q` に使う (change `search-timeline`)

### ワークスペースを横断する検索

- 端末の層に置き、読み取りだけを行う (operation を作らず、同期しない)。
- 各ワークスペースで検索し、結果を (`createdAt`, `id`, `source`) の順に k-way merge する (各ワークスペースの実行器の並びと同じ鍵)。SQLite の ATTACH は使わない。
  - 理由: 検索条件はワークスペースごとにしか作れない (hasTag はそのワークスペースの tags を引き、「自分」の userId も違う)。
    Lamport はワークスペースをまたいで比べられない。保存先の作りに依存しない。
- 結果には wsId を持たせ、表示も操作もそのワークスペースのスコープで行う。
- 全ワークスペースの索引 DB は、速度が足りなくなるまで作らない。
- 状態: 未実装 ([5])。

### チャンネルは query と投稿時のタグ

- チャンネルの概念は無く、居場所は query で決まる。一覧の並べ方は timeline の 1 つ。
- タグは record の作成者が自由に付ける (投稿欄、後から手で、RSS のサイトごと)。読む側が好きにフィルタする。
- チャンネル = query + 投稿時に付けるタグ。設定の画面で、付けるタグの初期値を query の最初のタグにする。
  - 理由: query はタグ以外の条件 (特定のユーザの投稿など) も持ち、タグを含むとは限らない。
  - 比べた案: query の最上位の and の `#tag` から付けるタグを導く案は、query がタグの and でないとずれを防げず、`#a or #b` で #a を付ける指定も表せない。
  - 投稿のあと、新しい record がチャンネルの query に一致するかを確かめ、外れたら投稿欄で知らせる (未実装)。
    それまで投稿欄は、message の一覧 (`@type:messages`) でだけ出す (絞り込んでいる間に投稿すると、付けたタグしだいで一覧に出ず、消えたように見える)。
  - 投稿とタグ付けは 1 回の operator で行う (「複数のプラグインにまたがる操作は operation として合成する」)。
- チャンネルの一覧は同期するデータ (channel プラグイン)。パブリックとプライベート (ユーザ固有) がある。
- タグの名前は、同じタグを見分ける形 (大文字と小文字を区別しない・NFKC・空白は `-`・`#` で始まらない・長さの上限なし。`client-core/src/plugin/builtin/tag/name.ts`) で、ID は `tag:` + 名前。
  画面に出すのは表示名 (入力した形を保つ。空白を含められる)。投稿欄は入力を名前と表示名に変えて、タグを 1 つずつ確定する。
  - 理由: 名前を空白の無い 1 語にすると、検索で `#a or #b` をそのまま書け、URL の ID にも空白が入らない。名前から ID を決めると、オフラインの 2 端末が同じ名前で作ったタグが 1 つになる。
- 状態: timeline と、タグを付けた投稿は実装済み (change `message-timeline`、`message-tags`)。チャンネルの設定と channel プラグインは [5] の後。

### 1 件の開き方 (view) と thumbnail

- 「複数の view」は、1 件の開き方の層とする (message を chat か note (Obsidian のような編集・閲覧) で開く)。
  UI プラグインは画面の話題ごとに 1 つで、core のプラグインと 1 対 1 にしない (message を見せるのは chat と note の 2 つ)。
- 1 件の画面は開ける type を列挙し、type ごとに既定を決める。
  1 件へのリンクは `r/<type>/<id>` で、外枠が type ごとの既定の見方の画面に置き換える (`replace`)。
  リンクにできる type の一覧は `client-web/src/shell/record-types.ts`、type から画面への表は `client-web/src/shell/ui-plugins.ts` の `recordScreens` (一覧の type を欠くと型エラー)。
  部品は宣言の `useLink().record(table, id)` でリンクを作る (一覧に無い表は型エラー)。
  - 理由: 見せ方の選び方 (既定・利用者の好み) を外枠の 1 か所に置き、リンクを作る側は見せ方を知らない。URL に見せ方の名前を入れないので、既定を変えても共有した URL が残る
  - 考え直す条件: 利用者が type ごとの見せ方を選べるようにするとき (表を設定から作る)。1 つの type を複数の見せ方で並べて開きたくなったとき
- thumbnail は type ごとに 1 つで、timeline と検索の結果で使う。thumbnail は table の定義で引き、
  searchable の type は派生データの書き口が table の定義の名前から作る (実装済み。thumbnail の無い type を起動時に検出するのは [3])。
- 状態: 1 件へのリンクと message の既定 (note) は実装済み (change `note-screen`)。thumbnail は未実装 ([3])。

### note の版

- message の edit の body に、元にした版の配列 `bases` を持たせる。message は版をすべて自分のテーブルに残す。
- heads = どの版の bases にも入っていない版。集合から計算するので、届く順に依らず収束し、waiting も要らない。
- 表示は heads のうち LWW で勝つ版。heads が 2 つ以上なら競合の印を出す。
  マージは画面が共通の祖先から提案し、ユーザが確定した edit (bases は両方) を出す。
- 保存は能動的に行い、自動保存は作らない。1 回の保存 = 1 つの edit。
  編集中に届いた他の端末の edit は本文を書き換えず、知らせるだけ (保存すれば heads が 2 つになり、マージの提案に入る)。
- 保存前の下書きは端末固有の保存先に置く。
- note のリンクは同じワークスペースの record の ID。バックリンクは message の consume で作る派生データ。
- 理由: オフラインの複数端末で同じ note を編集することがある。
  比べた案: 文字単位のテキスト CRDT (キー入力ごとに operation ができ、全履歴の保持と cleanup をしないことでログが膨らむ) /
  consume の中での 3-way マージ (結果がアルゴリズムに依存し、「収束のテスト」のスナップショットが揺れる)。
- 状態: 版と heads は実装済み (change `builtin-message`。`client-core/src/plugin/builtin/message/`)。
  版の ID は版を作った operation の id、bases は別の表 `messageVersionBases`、heads は表に持たず読むときに SQL の `NOT EXISTS` で求める。
  表示する版は heads のうち (`lamport`, `id`) が最も後の版。heads が 0 件 (bases が循環した受信分) なら、版のうち最も後の版を heads とみなす。
  core の `getVersions` が版と bases を返す。
  マージの画面と共通の祖先の計算は実装済み (change `note-screen`。`client-web/src/ui/note/`)。下書き・note のリンクとバックリンクは未実装。
- マージの案 (`client-web/src/ui/note/merge.ts`): heads を表示する版から 1 つずつ、共通の祖先 (たどれる版の中の、ほかの共通の祖先の祖先でないもの。複数なら (lamport, id) が最も後) から行単位の 3-way で合わせる。
  3 つの本文で同じ行を境に区切った所ごとに、片方だけの変更は採り、両方の違う変更は `<<<<<<< `・`======= `・`>>>>>>> ` とラベルの印の行で囲む
  (隣り合う行の変更は 1 つの所になり印で囲まれる。git と同じ)。`=======` だけの行は Markdown の見出しの下線なので印にしない。
  印の行が残る間は保存させない (印を保存したデータに残さない)。まとめる間は heads の版と祖先の本文を横に出す。
  heads の祖先が届いていない版を元にしていれば「まだ届いていない版があります」を出す (届くと競合が消えることがある)。
  - 理由: 改行の多いメモでは行単位で足りる。語の単位のマージは、改行の少ない文章で食い違いが多いと分かってから ([3] の残り)
  - 守る仕組み: `test/src/client-web/ui/note/merge.spec.ts` (乱数の本文で差分が最長共通部分列と一致すること、片方が祖先のままなら他方に戻ること)
- 編集中の保存しない変更は、やめる・別の画面に移る・`id` の替わる移動・ページを閉じるときに確かめる (`window.confirm` と beforeunload)。下書きの保存は未実装で、別のタブが使い始めて画面が閉じたときは確かめずに失う。

### 任意の record に使える汎用的な機能

- TODO、バッジ、双方向の依存 (TODO にしたメッセージの色を変える等) のような機能。
- データは record の ID を参照して自分のテーブルに持つ (tag の tagRecords と同じ形。一方向)。
  tagRecords は (`recordId`, `tagId`) の組を主キーにし、record の ID はただの文字列で持つ (record の存在は検査しない)。
- 表示は contribution (badge / accent / action) で足し、message は相手を知らない。
  contribution は表示中の ID をまとめて受け取り (`decorate(recordIds) -> Map`)、CSS ではなく意味 (`accent: 'todo'` など) を返す。
- 比べた案: message に外から書けるバッジの属性 (他のプラグインのデータを変えることになり、consume で自分のリポジトリだけを書くことと合わない)。
- 状態: 未実装。

### ルーティングと URL

- vue-router の hash history (サーバからの動的な配信が無い SPA として動かす)。
- URL はメンバーの間で共有でき、同じものが見られる (要件)。
  - ワークスペースの識別子は「サーバ + ワークスペースの名前」(pinipi は名前でワークスペースを識別する)。
    開いた端末は登録済みのワークスペースから一致を探し、サーバの URL が端末で違うときのために名前だけでも探す。
  - 1 件へのリンクは `#/w/<server>/<ws>/r/<type>/<id>` で、外枠の表で type の既定の見方の画面に置き換える (「1 件の開き方 (view) と thumbnail」)。チャンネルは ID を URL に入れる。
  - 横断検索の URL は対象のワークスペースの一覧を持つ。開いた人に見えるのは、自分も登録している分だけ。
  - 見る人で意味が変わる条件 (「自分」) は、入力の時点で絶対の値 (ユーザ ID) に置き換えて URL に入れる
    (「自分」で検索するボタンは、ユーザ ID の query を出す)。
- route (`client-web/src/shell/router.ts`):
  - `#/` (一覧・開く・作る・外す)
  - `#/w/<server>/<ws>` (既定の画面 `chat/timeline?q=@type:messages` に `replace` で置き換える)
  - `#/w/<server>/<ws>/r/<type>/<id>` (type の既定の見方の画面に `replace` で置き換える。知らない type は「この画面はありません」)
  - `#/w/<server>/<ws>/<ui>/<screen>` (ワークスペースの外枠と画面。どの画面の間の移動も同じ route の中なので、画面の離れるときの確かめは update の guard に来る)
  - それ以外 (「この画面はありません」)
- `<server>` はサーバの URL から scheme を落としたもの。URL からサーバの URL に戻すときは `wss://` を付ける (開いていない画面のフォームに入れる値)。
  params の符号化は vue-router に任せる (`/` は `%2F` になり、`:` と `@` はそのまま。hash history と chromium で往復することを確かめた)。
- URL の組み立てと、URL から登録を探すこと (`findWorkspace`) は `client-web/src/shell/url.ts` の 1 か所に置き、部品は文字列で URL を書かない。
  - 探し方: サーバの区間と名前が合う項目 → 名前だけが合う項目、の順。1 つなら見つかった、2 つ以上なら候補を並べて選ばせ、0 なら開くフォームを出す。
    名前は pinipi の正規化 (NFKC) を通して比べる (`client-core/src/workspace-key.ts` の `isSameWorkspaceName`)。
  - 名前だけで見つかったとき、開いていない画面のフォームで開いたときは URL を書き換えない (共有した URL の画面と query を残す)。
- 理由: `<server>` の符号化を自前にすると、vue-router の符号化と 2 重になる。共有した URL に残るので戻せない (考え直す条件: 往復しない文字が見つかったとき)。
- 守る仕組み: テスト (`test/src/client-web/shell/url.spec.ts`・`router.dom.spec.ts`、`client-web/scripts/browser-check.ts` の「画面から開く」)、
  eslint (`client-web/src` のうち `shell/url.ts`・`shell/router.ts` の外で、`/w/` で始まる文字列と、`RouterLink`・`router-link` の静的な `to` を禁じる)。
- 画面の引数の空の値は URL に入れない (宣言の `target` が落とす)。
- 状態: 外枠の route と、URL から登録を探すことは実装済み (change `ui-shell`)、`r/<type>/<id>` は実装済み (change `note-screen`)。横断検索・チャンネルの URL は未実装 ([3] の各画面で決める)。
  2026-12-22 に UI プラグイン `message` を `chat` に改めた (`message/...` の URL は開けない)。

### DI と Vue

- tsutil の DI は client-core の内側だけで使う (DI のスコープは本体の開く関数の中に閉じる)。画面は境の向こうの端末の層 (`client-web/src/terminal.ts`) を使う。
- Vue の provide/inject では、ワークスペースごとに変わるもの (ハンドル・公開面) を provide しない。渡すのは、アプリに 1 つの端末の層 (つないだ後のもの。外枠がつないだ後に `provideTerminal` で 1 回だけ渡す) と、
  今のワークスペースの識別子 (`provideWorkspaceId`。root は route から、横断検索の結果は 1 件ごとに上書き。最も近い provide が勝つ) だけ。
  部品は `useWorkspace(defs)` で、inject した識別子から画面の側のハンドルを引いて `select` し、状態 (`terminalClosed`・`none`・`notFound`・`failed`・`unavailable`・`ready`) を 1 つの浅い ref で受け取る
  (一覧の変化・端末の層が閉じたこと・識別子の変化で求め直し、部品が外れたらリスナを外す)。端末の層そのものは `useTerminal()`
  - 理由: 横断検索の結果の 1 件ごとに上書きするのは識別子だけで済み、ハンドルの寿命 (外す・閉じる) を部品の木に持ち込まない。理由 (開けなかった・読み込んでいない) を画面が出し分けられる
  - 同じ部品で `provideWorkspaceId` と `useWorkspace` を呼ぶと、呼んだ順によらず例外 (Vue の inject は親の provide を読むので、その部品は外側のワークスペースに operation を書いてしまう)
- つなぐ間とつなげないとき: `main.ts` はアプリをすぐに作って描き、端末の層をつなぐ Promise を外枠の root (`client-web/src/shell/ShellRoot.vue`) に渡す。
  root は「本体を用意しています」、用意の失敗 (形式の変化なら、変わった持ち主と戻し方)、閉じた (`TerminalClosedError`・つないだ後の `closed`。別のタブが使い始めたことと再読み込みのボタン) のどれかで全体を差し替え、
  つないだら子の部品 (`ConnectedShell.vue`) が `provideTerminal` してから `RouterView` を出す。閉じた後の要求はどれも失敗するので、部品ごとに閉じたことを出し分けない。
- 一覧とハンドルの状態は composable で Vue の状態にする: `useEntries()` (端末の層の `list()`。`changed`・`closed` で求め直す)、`useHandleStatus(handle)` (ログイン中のユーザと接続の状態。ハンドルが替わったら付け替える)。
  どちらも部品が外れたらリスナを外す。
- 部品のテストは 2 通り:
  - 描画を見ないもの: Vue の `createRenderer` に DOM の代わりの最小の木を渡して node の環境で mount する (`test/src/helper/vue.ts`)。
  - DOM の描画と入力: `*.dom.spec.ts` を happy-dom の環境 (vitest の project `dom`) で動かし、本体の側は `node:worker_threads` の Worker (`test/src/helper/host-worker.ts`) に分けて、
    MessagePort の境でつなぐ (`test/src/helper/dom.ts` の `startHost`・`mountShell`)。
  - 理由: DOM の環境は大域 (`URL` など) を差し替え、同じプロセスで動く本体の側を本番と違う形で動かす。本番も本体は Worker で動く。
  - 守る仕組み: eslint (`*.dom.spec.ts` と `helper/dom.ts` は許す import の一覧で縛る。`@vue/test-utils`・`happy-dom` はその外で使えない)、
    project `node` の setup ファイル (DOM の環境なら例外を投げる)。
- UI プラグインの composable (`defineUi` の宣言の `usePlugins`・`useWatch`・`useSearch`・`useParams`・`useCurrentUser`) も、setup の時点の値で固めず、今の状態に追従する
  (`usePlugins` は `.value` を読むたびに今の公開面を求め、`ready` でなければ例外。`useWatch` はハンドルが替われば購読し直す)。
  - 理由: 画面の中で識別子を上書きした部品の値が後から変わっても、前のワークスペースに書かないように。
    `usePlugins` と `useParams` を Vue の computed にしないのは、computed は getter が投げた後の読み直しで例外を投げずに undefined を返すため
- `.vue` の型は `vue-tsc --build` で `check` に入れる (client-web の `tsconfig.lib.json` が `src/workspace`・`src/shell`・`src/ui` を検査して宣言ファイルを出す)。
- 守る仕組み: 例外 (端末の層・識別子を渡していない、同じ部品で provide と use)、eslint (`client-web/src` でページの `terminal.ts` を import するのは `main.ts` だけ。test は client-web の `terminal.ts`・`host.ts`・`main.ts` を import しない)、
  テスト (`test/src/client-web/workspace/*.spec.ts`・`test/src/client-web/shell/*.spec.ts`)
- 状態: 実装済み (change `workspace-handle`・`ui-workspace`・`ui-shell`・`message-timeline`。`client-web/src/workspace/use-workspace.ts`・`client-web/src/shell/`・`client-web/src/ui/define-ui.ts`)

### UI 側のプラグインと描画用プラグイン

- `defineUi` で使う core のプラグインを宣言させ、その型付きの公開面だけを渡す。読み込んでいないワークスペースでは無効にする。
  - 宣言 (`client-web/src/ui/define-ui.ts`) は名前 → プラグインの組 → 画面と URL の引数の順の builder (`defineUi().name('chat').plugins({ message, tag }).screens({ timeline: { params: ['q', 'at'] } }).define()`)。
    宣言のファイルは部品を import せず、部品が宣言を import する (import が循環しない)。
  - 宣言から: composable (「DI と Vue」)、型付きの行き先 `target(screen, params)` (画面と引数の名前を型で縛る。外枠の `url.ts` が route にする)、
    今の route のワークスペースの中のリンク `useLink()` (`screen(target)`・`record(table, id)`)、
    画面ごとの部品を結ぶ `implement({ ... })` (足りない・余る画面は型エラー)。
  - 外枠の `client-web/src/shell/ui-plugins.ts` に登録する (名前が空・予約語 `r`・重なりは読み込み時に例外)。既定の画面 (`defaultScreen`) もそこに置き、宣言の `target` で書く。
  - 画面の置き場所 (`client-web/src/shell/ScreenHost.vue`) は、URL の UI プラグインと画面で登録から部品を選び、宣言した組で `useWorkspace` した状態で出し分ける
    (無い画面は「この画面はありません」、`unavailable` は「このワークスペースでは使えません」)。画面の部品はハンドルごとに付け直す (`key`。画面の状態をワークスペースをまたいで持ち越さない)。
  - 守る仕組み: 補完のテスト (`test/src/client-web/ui/define-ui.completion.spec.ts`)、型のテスト、実行時の例外 (`ready` でない、別の画面の引数を読む)、DOM のテスト (`screen-host.dom.spec.ts`)。
- chat の timeline (`client-web/src/ui/chat/`): 振る舞いは composable (`use-timeline.ts`・`use-timeline-scroll.ts`・`use-post-form.ts`) に置き、部品 (`.vue`) は描いて操作を呼ぶだけにする。
  見た目を作り直すときは部品だけを書き換える。
  - 描くのは `q` の検索の結果。message は本文などを描き、ほかの type の件は作成時刻と「表示できない record (type)」だけを出す (thumbnail ができるまで)。
    件は `<type>/<id>` で見分ける。検索 (`q`) が替わったら部品を作り直し、前の範囲と位置を持ち越さない
  - 検索欄は Enter で `q` を替える (履歴に足し、`at` は外す)。読めない文字列は理由を出して一覧を描かず、まだ使えない条件は知らせた上で一覧を描く。
    件のタグは、そのタグだけの検索へのリンク (今の検索には足さない)。名前が今の規則に合わないタグ (Unicode の版の違う端末や、規則を守らない端末から届いたもの) は、文字列で指すと別の名前になるので、リンクにしない
  - 読む形は 3 つ: 下端で追従している間は最新の 50 件 (要素が埋まらなければ 50 件ずつ増やす)、離れたら表示中の最初と最後の件で範囲を止め、その区間を読み直す、
    URL の `at` で開いたらその件の前後 25 件ずつ (最初の結果で止めた形に移る)。
    止めている間は、上端で古い件を、下端で新しい件を 50 件ずつ範囲に足す (下端で後の件が 50 件未満なら追従に戻る)。
    表示は 500 件までで、超えたら最後に読み足した側と反対の側を描かない (上端で読み足していれば新しい側を新着に数え、下端なら古い側を落とす。読んでいる端の件を消さない。決めるのは読み直しの 1 か所)。
    古い件があるかは読み直すたびに確かめ直す (同期で古い件が後から増えるので)
  - 読んでいる位置 (2026-12-22 にナンさんと決めた): 止めている間はスクロールが止まるたび (300 ms) に、上端に見えている最上の件を URL の `at` (`<type>/<id>`。message なら `messages/<id>`) に `replace` で書く (履歴を増やさない)。追従している間は `at` を外す。
    自分で書いた `at` では開き直さず、外から替わった `at` (戻る・進む・URL を直す) では開き直す。`at` で開いた件は一覧の上端に置いて印を付ける (書くのも上端の件なので、開き直してもずれない)。
    削除済みの件は作成時刻、まだ届いていない件は ID (UUIDv7) の時刻の位置で開き、「この件は timeline にありません」を出す。値の解析は `anchor.ts` の 1 か所
    - 理由: ページ番号は新しい投稿で指す内容が変わり、ページの区切りでは位置が 50 件単位でしか残らない。上端の件の ID なら 1 件単位で残り、どこまで読んだかを URL で手元に残せる
    - 出どころ (source) は値に入れない: テーブル定義の名前はプラグインの間で重ならないので、type と ID で 1 件に決まる (searchable の query の `record`)。検索に一致しない件も、同じように位置で開いて知らせる
    - 守る仕組み: `anchor.spec.ts`、composable のテスト、DOM のテスト、browser-check の「timeline の at」 (chromium で、置いた直後の scroll で読み足し・追従・書き換えが起きないこと、読み込み直しと戻るで同じ件が上端に来ること)
  - 位置: 追従していない間は、描き直しのたびに、描き直しの前に見えていた最上の件 (消えていれば、その次に新しい件) を同じ位置に置く
    (読み足し・途中に届いた件・編集で高さの変わった件・削除・上限で落とした件のどれでも、読んでいる件が動かない)。ブラウザの scroll anchoring には任せない
  - 配置の前提 (見た目を作り直すときも守る。`TimelineView.vue` の先頭にも書いた): スクロールするのは 1 つの要素 (`.timeline-list`)、件はその中で上から古い順の通常の並び
    (`flex-direction: column-reverse` にしない) で各件は `data-record-key` (件の識別) を持つ、その要素は `overflow-anchor: none`、その要素の中には件だけを置く
    (読み足し中の表示のような出たり消えたりするものを中に置くと、その高さの分だけ件が飛ぶ。browser-check で見つけた)
  - 投稿欄は Ctrl/Cmd+Enter で送り、Enter は改行。変換中 (`isComposing`・`keyCode === 229`) は送らない。送ったら最新に戻る
  - 守る仕組み: composable のテスト (node)、DOM のテスト (要素の寸法を差し替える。happy-dom は配置を計算しない)、
    `client-web/scripts/browser-check.ts` の timeline の場面 (chromium の実際の配置。`check` には入らないので、見た目を変えたら手で走らせる)。
    Firefox・Safari・スマートフォンと実際の IME では確かめていない
  - 読み直しの時間 (2026-12-15、headless chromium・sqlite-wasm・OPFS、1,000 件): 最新の 51 件が 7〜22 ms、500 件の範囲が 28〜53 ms (2 回走らせ、5 回ずつ読んだ値)。
    検索に替えた後 (2026-12-22、同じ条件。別の計算機なので前の数とは比べられない): 最新の 51 件が 16〜38 ms、500 件の範囲 (古い件の有無と新着の数も引く) が、message の一覧で 65〜71 ms、全件に付いたタグの検索で 75〜85 ms
- 描画用プラグインは、まずビルド時に import する。plugin-dir / endpoint からの動的な読み込みは後回し
  (Vue と client-core を本体と共有させる仕組み (import map など) が要る)。
- 付け外しの連打は、保留中の状態を持つ汎用の composable でまとめ、差し引きだけを operator に渡す (「履歴の保持と新規参加」)。
- note の 1 件の画面 (`client-web/src/ui/note/`): 振る舞いは `use-note.ts` (読む件・`can` による操作の出し分け・編集とまとめの状態・削除の確かめ)、部品は描いて確かめのダイアログを出すだけ。
  本文は文字のまま出す (Markdown は [3] の残り)。部品は `id` ごとに作り直す (前の件の編集の状態を持ち越さない)。
  - タグの付け外し (`use-note-tags.ts`): ログイン中で削除済みでない件だけ、各タグの外すボタン (tag の `detach`) と入力欄 (Enter で `addTagByName`) を出す。
    本文の保存を待たずにその場で operator を呼び、呼んでいる間は重ねて呼ばない (連打をまとめる汎用の composable は未実装)。付けたタグは watch の読み直しで並ぶ (change `note-tags`)
  - 守る仕組み: `use-note.spec.ts` (node。届いていない版は `joinProbe` で受信させる)、`note.dom.spec.ts`、browser-check の「note の画面」 (アドレス欄で URL を直してやめる・beforeunload は chromium でだけ確かめる)
- 状態: `defineUi`・登録と画面の置き場所・chat の timeline と投稿欄 (change `message-timeline`)、`useLink`・`at`・note の画面 (change `note-screen`)、検索の結果の timeline・検索欄・タグのリンク (change `search-timeline`)、note の画面のタグの付け外し (change `note-tags`) は実装済み。
  使えないワークスペースでリンクを出さないこと (今は chat と note が同じ組を宣言するので起きない)、描画用プラグインの動的な読み込み、付け外しの composable は未実装。
