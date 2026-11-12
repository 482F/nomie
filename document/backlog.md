# backlog

未着手の機能と、それぞれの未決事項。
確定した設計判断は `document/architecture.md`、実装済みの振る舞いは `openspec/specs/` にある。

ここの項目に取りかかるときは OpenSpec の change を起票し (`openspec-explore` → `openspec-propose`)、
未決事項をユーザーに確認してから実装する。完了したら該当する項目をここから消し、architecture.md の「状態」を更新する。
上にあるものほど優先度が高い。

[1]〜[5] は設計・要件の見直しで決めた作る順で、architecture.md の「状態」から参照する。
[1][2] はプラグインの API を変えるので、message ([3]) より先に作る (先に message を作ると手戻りになる)。
[4] は [1]〜[3] と並行できる。

## [1] operation の形式

change `operation-body-schema` と `operation-core-format` で作った (architecture.md の「operation の形式の版」)。
残りは、最初に版を上げるときまで後回しにしたものだけ。

- upcaster (古い版の body を最新の形にする) と、upcaster で書けない変更のための版ごとの consumer
- m3 (upcaster の網羅の検査)
- コアの版を上げるときのログの変換

## [2] プラグインの面と派生データの書き口

5 つの change に分けて、この順に作る (2026-11-10 の explore で決めた)。
1 つ目の「プラグインの面」は change `plugin-faces` で作った (3 つの面、各部分を引数をとる関数に、定義の中のリポジトリ、
読み書きを分けたリポジトリと store による「書けるのは consume だけ」の実行時の検査、補完のテストの場所、他のパッケージで定義したプラグインの読み込みの確認)。

1. ~~プラグインの面~~ (済み)
2. 派生データの書き口
   - operation を持たない searchable や全文検索は「索引の提供者」(`defineIndex`。table、書き口の関数、query だけを持つ) にする。
     `openspec/specs/plugin` の「operation は必須」は変えない。同期 (プラグインの一覧、seq、summary) に現れない
   - 書き口の関数は提供者が定義する (`.writer(({ store, source, meta }) => ({ put, remove }))`)。汎用の saveAll の口にはしない。
     使う側は `derived.searchable.put(table.tags, tagId)` の形で呼ぶ
   - 元のプラグイン名は、書き口に渡す store が付ける (saveAll で列を足し、delete を自分の名前の行に限る)
   - `createdAt` の既定は `meta.time` (`opt.createdAt` で上書きできる)。`type` は table の定義から導く。thumbnail の無い type の検出は 3 に残す
   - tag を直す: `saveTag` は tag の operation だけを返す (searchable の operation と `Date.now()` を body に入れない。
     `client-core/src/plugin/builtin/tag/index.ts`)。`builtin-searchable` の spec は、operation の要件が書き口と query の要件に置き換わる
   - 持ち主をまたぐ `references` は禁止し、`define()` で検査する。`tagRecords.recordId` はただの文字列の ID にする
3. consume の結果 (「consume の失敗の扱い」「許可と表示の判定を分ける」「通知は consume の外で決める」)
   - 4 分類 (applied / ignored / waiting / broken)。waiting は consumer が専用のエラーを投げて示す (helper を用意)。FK 違反を自動で waiting にはしない
   - ログの `applied` (0 / 1) を、未適用の理由 (waiting / broken) を区別できる形にする。applied と ignored は適用済み
   - waiting は新しい operation を 1 件以上適用できたときに再試行、broken は `retryUnapplied` (起動時) だけ
   - event は `consumeFailed` を `broken` に置き換える。waiting では出さない
   - allow: `.allow(({ repo }) => ({ <type>: ({ user }, body) => boolean }))`。type ごとに任意で、書かなければ許可。
     第 1 引数は `{ user }` だけ、repo は読み取り専用。判定に要る record が未着なら waiting を投げられる。
     受信した operation が拒否されたら ignored、手元の operator が拒否されたら記録せずに reject する
   - `can.<type>(...引数)` は operation を作り、混ざった他のプラグインの分も含めて全部が許可なら真。waiting は偽
   - runtime がコミット後に `applied` の event を出す (適用した operation の一覧と、手元か受信かの区別)。
     waiting から後で適用されたものは出す。ignored と作り直しの replay では出さない
4. tag の付け外し
   - `attach(tagId, recordId)` と `detach(tagId, recordId)` 程度の面
   - 競合は (タグ, record) の組ごとの LWW。組ごとに最後の operation の (`lamport`, `id`) を持つ。外した組も行を残す
   - record の存在は検査しない。alias と親子関係の operation、folder との関係は [2] では扱わない
   - 3 の後に置くのは、付け外しが waiting と競合の解決を実物で試せる最初の consume だから
5. 収束のテスト (「収束のテスト」。独立した change)。fixture が 1・2 の形に依存し、waiting の誤用の検出が 3 を前提にするので最後にする

- tag の要件: 各プラグインから tag に依存し、検索できる (note なら上部に一覧表示) 程度で良さそう。folder との関係は未決
- 先に作る理由: 派生データを手元で作ると、出る operation の集合が変わる (tag が searchable の operation を出さなくなる)。
  message を今の形で作ると、要らない operation が溜まる
- SQLite の authorizer で consume の間に書けるテーブルを限ること (テーブル名に持ち主の接頭辞が要る) は [2] ではやらない。
  [3] の「変更の通知」の漏れの検出のときに再検討する

## [3] message の縦の一本

- message プラグイン: 投稿 (`post(text, tagIds)`。tag の operation を混ぜて返す)、編集 (LWW + bases / heads。architecture.md の「note の版」)、削除
- user の一覧とログイン (「ユーザとログイン」)
- 画面: 全投稿が流れる timeline 1 つ、note の画面、競合のマージの画面。1 件の開き方 (chat / note) と thumbnail (「1 件の開き方 (view) と thumbnail」)
- 変更の通知と、それによる取り直し (「変更の通知」)
- ルーティング (hash history) と URL (「ルーティングと URL」)
- UI 側のプラグイン (`defineUi`)
- 未決事項
  - ログイン前の操作や自動の取り込みで作られる operation の user (null か system か)。型は文字列か null で、ログインを作るまではすべて null ([1])
  - 許可と表示の判定の詳細 (他人の message など)
  - route の細かい形
  - ユーザ ID を人が決める handle にすること (仮置き) を確かめる
  - 未読: message を試用してから決める。候補は U1 (既読を operation にする既読プラグイン)
    - 理由: ワークスペース DB には全端末で同一の情報だけを置くので、`@unread` を SQL の検索条件にするなら U1 が素直。
      U2 (端末固有の保存先) は端末間で揃わず、検索と結合しにくい。U3 (ログとは別の CvRDT) は同期の仕組みが増える
    - Slack はユーザ × チャンネルの位置 (last_read) で持つ。nomie はチャンネルが無いので record ごと (メールの既読フラグに近い)。
      増え方は記録数 × ユーザ数で、ユーザ数は小さい
    - 減らす工夫: 自分の投稿は既読とみなす / 既読の id を溜めて 1 件の operation にまとめる /
      「ここより前はすべて既読」の位置 + その後の record ごとの既読 (位置より前の行は consume で消せる)。
      見積もり: 10 万件 × 3 人で、ログは 10 MB 余り (許容。cleanup は作らない)
    - 参考: Slack の「アクティビティ」はスレッドの途中の投稿だけを未読にできる (位置 + 例外の形に近い)

## [4] 使い始める土台

[1]〜[3] と並行できる。

- 永続化した DB (client-web は今、メモリ上の DB を読み込みのたびに作る)
- テーブルの作り直し (「テーブルは作り直す」)。[2] の後に、DB の永続化と同時かその後で作る
- 端末固有の保存先 (architecture.md の「端末固有の情報をワークスペース DB に持たない」)
  - actorId (ワークスペースごと)。ワークスペース DB を新しく作ったら新しくする。他の端末に複製しない
  - userId (ワークスペースごと)、パスワード、ワークスペースの一覧 (DB のパス)
  - DB ファイルはワークスペースごとに作られるため、ワークスペースの一覧やパスワードのキャッシュなどは共通の JSON ファイルに持つ
- 保存したパスワードを入れ直す画面 (「メンバーを外すときはパスワードを変える」。pinipi 側の、パスワードを変える change が先に要る)
- 中継サーバの配置
- 自動の再接続: 接続と再接続はアプリが行う (operationSync は接続に反応するだけ)。切断を検知して再び接続する仕組みが要る
- ワークスペースを開く関数とハンドル。登録済みのワークスペースを起動時にすべて開く。端末の層を client-core に置く
  (「ワークスペースを開く関数とハンドル」)
  - client-core に移したら、ワークスペースを 2 つ開いて中継サーバ経由で同期するテストを置く。
    今は client-web の DI の組み立て (`client-web/src/usable.ts`、`c2c-usable.ts`) を通る同期は、画面での手作業の確認でしか確かめていない
    (sqlite-wasm を通ることのテストは tsutil の backlog の、sqlite-wasm の作り直し)
- Vue の provide/inject で、ワークスペースの識別子だけを渡す (「DI と Vue」)

## [5] 検索

- 各プラグインの `query` は自身を検索する条件 (Queries) を返す。それらを and / or で組み合わせ、SQL にして実行する仕組み (検索の実行器) が未実装
  (`plugin-runtime` の `query` は未実装)
- 構想 (`client-core/src/plugin/type.ts` のコメントにも SQL の例がある)
  - 条件ごとに CTE を作り、and は id での INNER JOIN、or は UNION で組み合わせ、`searchable_records` と結合して `ORDER BY created_at LIMIT` を付ける
  - `@created_at` のような prefix は各プラグインが定義し、prefix を提供するプラグインすべての条件を or でつなぐ。頻出の条件は util にする
  - 同じ prefix でもテーブルごとに実装は異なる (file の `@size` と music の `@size`)
  - 全文検索用の検索 prefix だけを提供するプラグイン (textSearch) をビルトインに含め、各プラグインはそれを呼んでインデックスを作る
    (派生データの書き口で作る形に合わせる。[2] で「索引の提供者」(`defineIndex`) にすると決めた)
- ワークスペースを横断する検索 (architecture.md の「ワークスペースを横断する検索」)
- 投稿のあと、新しい record がチャンネルの query に一致するかを確かめ、外れたら投稿欄で知らせる (「チャンネルは query と投稿時のタグ」)
- 要件 (仮置き)
  - 1 つのワークスペースの検索は、(`createdAt`, `id`) の順の結果とカーソルを返す
  - 読み込んでいないプラグインの prefix の扱いを決める (and の中なら何も一致しない、or の中ならその枝を無視する、など)
- 未決事項
  - `ORDER BY created_at LIMIT 100` だと全件を読むので、`searchable_records` をまとめて取得してページングする案
  - trigram index
  - 実行計画を取って確かめる
  - query の言語に相対の語 (「自分」など) を持たせないか確かめる (「ルーティングと URL」)
- 既知の問題: `tag` の `hasTag` は `idColumn` に `tagRecords.recordId` を、条件の列に `tags.id` を指定している。
  結合を伴わないなら `tagRecords.tagId` が正しいと思われる。実行器を作るときに確かめる

## チャンネル

[5] の後に作る。

- channel プラグイン: チャンネルの一覧 (パブリックとプライベート)。設定の画面で、付けるタグの初期値を query の最初のタグにする
  (architecture.md の「チャンネルは query と投稿時のタグ」)
- 未決: プライベートなチャンネルに投稿した message を、他の人の画面に出さないようにするか。
  するなら読めるユーザを message に持たせ、post の版を上げ、upcaster で古い版を「全員に見える」にする (「プライベートなデータは画面で絞り込む」)

## 遅延読み込みと添付ファイル

- blob とかたまりの転送 (architecture.md の「大きい中身は blob にしてログの外に置く」)。[1] では `lazy` 型だけを作る
- 未決事項 (遅延読み込みの change で決める)
  - 手元の blob をいつ消すか (作った端末が消すと、最後の 1 つかもしれない)
  - 「全部先に取っておく」端末ごとの設定
  - purge (blob に限った物理削除)
  - blob の中身の全文索引を operation に入れるか、端末固有の索引にするか (consumer は blob を読めない)
- ファイルはメッセージの一形態にはしない (メッセージにすると物理削除ができなくなる)

## 他のビルトインプラグイン

- reaction / file。message は reaction と file に依存する
  - リアクションは reaction プラグイン経由で `records_reactions` テーブルに保存し、`@has:reaction:` で検索できるようにする
  - リアクションは、ファイルと同じ構造 (登録した絵文字を参照する) にもできるが、特別扱いした方が良さそう
  - 付け外しの連打は画面でまとめる (architecture.md の「UI 側のプラグインと描画用プラグイン」)
  - 未決: 依存の向き (message → reaction / file) を、汎用的な機能を contribution で足す形 (「任意の record に使える汎用的な機能」) と合わせて見直すか
- 任意の record に使える汎用的な機能 (TODO、バッジなど)。形は architecture.md の「任意の record に使える汎用的な機能」

## 同期の改善

operation の同期 (architecture.md の「同期の追いつきの方針」「consume の失敗の扱い」) で範囲外とした事項。

- プラグインを後から導入したときの扱い: そのプラグインの operation を ally から改めてすべて受け取り、テーブルを作る
  (現状は、読み込んでいないプラグインの operation を記録しないので、後から読み込んでも過去の operation が無い)
- 接続中の ally のプラグインの一覧の変更: 一覧は ally を検知したときに 1 回だけ問い合わせるので、接続中にプラグインを読み込むと反映されない
- 最後の 1 件の取り逃し: 送信に失敗しても再送せず、続く operation が届かないと欠番に気付けないので、次の接続まで取り戻せない。
  送信の失敗時の再送か、定期的な取り寄せが要る
- summary の計算がログの件数に比例して遅くなる。必要になったら (`plugin`, `actor`) ごとの値を持つ索引用のテーブルを足す
  (ログから再計算できる派生の情報なので、ワークスペース DB に持ってよい)

## client-web

- 現状は動作確認用の画面のみ (`usable.ts` でワークスペースごとの DI スコープを作ってプラグインを読み込む、
  `WorkspaceSession.vue` でサーバに接続する)
- 直らない consume の失敗 (`pluginRuntime` の `consumeFailed`。[2] の後は broken) と同期の失敗 (`operationSync` の `failed`) の画面での扱い。
  現状はコンソールに出すだけ
- スタイル: 色の変数の定義と利用。i18n
- 描画用プラグインの動的な読み込み: plugin-dir / plugin-endpoint を設定して取得・適用する。
  Vue と client-core を本体と共有させる仕組み (import map など) が要る。まずはビルド時に import する
  - 他の type について、関連登録や関連検索のボタン・フォームを追加できる導線も欲しい (contribution の action で足せそう)
  - 最終的には mp3 プレイヤーや画像ビューア、タイマーなども含められるかもしれない (本質はデータの保存・共有と描画)
- record 単位の変更の購読 (`useRecord(table, id)`): 遅くなってから最適化として足す
- 特定のワークスペースだけ接続しない設定: 要るようになってから

## client-tauri

- sqlcipher で DB を暗号化する (https://github.com/tauri-apps/plugins-workspace/pull/2553)

## 公開リポジトリへの切り替え

tsutil と pinipi の public リポジトリができたら行う (tsutil は 482f-ts-utils の v3、pinipi は 482f/pinipi、nomie は 482f/nomie の想定)。
それまでは `!!!no-push for dev` のコミット (44cd245 と c6335b7) で、兄弟ディレクトリを `link:` で参照する。
`link:` の依存を足すときは、他のコミットに混ぜず `!!!no-push for dev: ...` のコミットに分ける。

- package.json と lockfile を、GitHub から入れる形にする (pnpm の `github:482f/pinipi#path:/client` など)。
  推移的な `workspace:*` の依存 (`@pinipi/client` → `@pinipi/server`) は overrides で補う
- postinstall で、兄弟ディレクトリ (`../pinipi`、`../tsutil`) があれば `node_modules` の該当パッケージをそちらへの symlink に差し替える。
  lockfile は変えない。環境変数で無効にできるようにする
- 確かめること: 兄弟ディレクトリがある構成で symlink になること。nomie だけを clone した構成で GitHub から入り、type-check が通ること
- `!!!no-push` のコミットを外し、すべて公開できるコミットにする。CLAUDE.md と readme の手順も合わせる
- 3 つのリポジトリをまとめる親ディレクトリ (nomie.dev) の構成を決め直す (現状は nomie / pinipi / tsutil の変更を親にコミットしていない)

## 参考

- https://zenn.dev/8beeeaaat/scraps/9f3be3cd5fab19 (旧 todo.md に記載されていたもの)
