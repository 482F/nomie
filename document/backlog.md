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

5 つの change に分けて、この順に作った (2026-11-10 の explore で決めた)。5 つとも済み。残りは下の箇条書きの未決事項だけ。
1 つ目の「プラグインの面」は change `plugin-faces` で作った (3 つの面、各部分を引数をとる関数に、定義の中のリポジトリ、
読み書きを分けたリポジトリと store による「書けるのは consume だけ」の実行時の検査、補完のテストの場所、他のパッケージで定義したプラグインの読み込みの確認)。
2 つ目の「派生データの書き口」は change `derived-index-writer`、3 つ目の「consume の結果」は change `consume-result`、
4 つ目の「tag の付け外し」は change `tag-attach`、5 つ目の「収束のテスト」は change `convergence-test` で作った。

1. ~~プラグインの面~~ (済み)
2. ~~派生データの書き口~~ (済み。change `derived-index-writer`: 索引の提供者 `defineIndex` と `.indexes` / `derived`、
   書き口の store による `source` の付与と主キー (`source`, `id`)、tsutil の複合主キー (今は `createTableDef` の作成時の指定 `primaryKey`。4 を参照)、searchable の提供者化、
   tag の `saveTag` が tag の operation だけを返す形、持ち主をまたぐ `references` の禁止。thumbnail の無い type の検出は [3] に残す)
3. ~~consume の結果~~ (済み。change `consume-result`: 4 分類 (applied / ignored / waiting / broken)、
   waiting は `throw new WaitingError(reason)` (helper の関数ではなくクラスを export。`throw` が読んで分かるため)、
   ログの `applied` 列を `status` 列 (4 値の文字列) に置き換え (移行は作らない)、waiting は受信のたび・broken は `retryUnapplied` だけで再試行、
   `.allow` (戻り値は `boolean | Promise<boolean>`。consume の中で検査 → allow → consumer の順)、拒否された operator の `NotAllowedError`、
   公開面の `can` (今の DB の状態で評価する。同じ呼び出しの前の operation の結果は見えない)、
   event は `operated` を `applied` (`{ operations, origin }`、受信分は 1 件のコミットごと) に統合し、失敗の event を `broken` にした。
   作り直しの replay で `applied` を出さないことは [4] で守る)
4. ~~tag の付け外し~~ (済み。change `tag-attach`: operation `attach(tagId, recordId)` / `detach(tagId, recordId)` (body は 1 組だけ)、
   (タグ, record) の組ごとの LWW (`tagRecords` の行に `attached` と最後に適用した operation の (`lamport`, `operationId`) を持ち、外した組も行を残す)、
   タグが未着なら consumer が `WaitingError` (allow は書かない)、core の `getTagsByRecordId`、`hasTag` の条件を `tagRecords.tagId` と `attached` に修正、
   `tagRecords` は `id` 列を持たず主キーが (`recordId`, `tagId`)。tsutil は `setPrimaryKey` を消して `createTableDef` の `primaryKey` にし、`id` 列の無い表を作れるようにした。
   record の存在は検査しない。alias と親子関係の operation、folder との関係、許可 (allow)、表示中の record をまとめて取る口は扱っていない)
5. ~~収束のテスト~~ (済み。change `convergence-test`: テストの helper `test/src/helper/convergence.ts` (`defineFixture` / `checkConvergence`)、
   fixture は 2 端末 (a, b) の公開面・`setUser`・双方向の `sync()` を受け取る関数、fixture の実行中だけ乱数と時刻を差し替えて決定的にする (2 回の実行を比べる)、
   届ける順はログの順の replay (基準)・逆順・固定の seed のランダムな順列と区切り (`CONVERGENCE_SEED` / `CONVERGENCE_ROUNDS`)・fixture の 2 端末・プラグインごとの replay、
   `retryUnapplied` を呼ばずに waiting と broken が残ることを違反にする (waiting の誤用の検出)、
   ビルトインのプラグインは `builtin/<名前>/convergence.json` に固定し、版とテーブル定義が同じまま固定の operation の replay が変わると更新用の実行でも書かずに失敗する。
   tag の fixture を作り、tag.spec.ts の手書きの収束のテストを消した。3 つ以上の端末と片方向の同期は、必要になったら足す)

- tag の要件: 各プラグインから tag に依存し、検索できる (note なら上部に一覧表示) 程度で良さそう。folder との関係は未決
- SQLite の authorizer で consume の間に書けるテーブルを限ること (テーブル名に持ち主の接頭辞が要る) は authorizer を前提にした話で、
  `EXPLAIN` の形では接頭辞は要らない (change `change-notification` で決めた。architecture.md の「変更の通知」)

## [3] message の縦の一本

5 つの change に分けて、この順に作る (2026-11-12 の explore で決めた)。3 つ目まで済み。
message の allow が使うのは operation の付帯情報の user (文字列か null) だけなので、message を user の一覧とログインより先に作った。

1. ~~message プラグイン~~ (済み。change `builtin-message`: 投稿 `post(text, tagIds)` (message の ID は operation の関数で UUIDv7 にし、tag の `attach` を tagIds の数だけ続けて返す)、
   編集 `edit(messageId, bases, text)` (版の ID は版を作った operation の id、bases は別の表 `messageVersionBases`、heads は読むときに SQL の `NOT EXISTS` で求め、
   表示する版は heads のうち (`lamport`, `id`) が最も後の版、heads が 2 つ以上なら競合。手元の `edit` は、bases が空か手元のその message の版でない ID を含めば reject)、
   論理削除 `delete(messageId)` (取り消しは無く、削除が常に勝つ。searchable から外し、削除後の `edit` も受け付ける)、
   `edit` と `delete` の allow (operation の user と投稿者が等しいときだけ。`post` が未着なら `WaitingError`)、
   core の `getMessage` / `getTimeline` (`before` / `after` のカーソル。返す順は古い順) / `getVersions`。
   timeline の各件に付いたタグをまとめて取る口は 4 で、画面の要る形を見てから決める)
2. ~~user の一覧とログイン~~ (済み。change `builtin-user`: DI スコープごとのログイン中のユーザの部品 `currentUser` (handle の規則 `^[a-z0-9][a-z0-9_-]{0,31}$` を検査) を operationLog と `can` が読み、
   user プラグインの `register` (先勝ち) と `rename` (後勝ち。`register` を待つ)、本人だけの allow、core の `getUser` / `getUsers` (handle の順)、ログインの関数 `login`。
   ログインは自己申告だけで、同じ handle は同じ人として併合する。永続化は [4]、退会は「他のビルトインプラグイン」)
3. ~~変更の通知と、それによる取り直し~~ (済み。change `change-notification`: client-core の部分だけ。
   公開面の core の呼び出しを 1 回ずつ operationLog の `exclusive` の中で行い (Promise を返す型にした)、operator は operation の関数の呼び出しから `exclusive` に入れた、
   plugin-runtime の `changed` (`exclusive` の 1 区間ごとに、applied になったプラグインの名前を 1 回。索引の提供者は載せない。`applied` は残す)、
   取り直しの口 `watch(plugins, fn, { next, error })` (追跡用の面は core だけ、依存は触ったプラグインと推移的な依存先、実行中の変化は結果を捨てて実行し直す)、
   読む範囲の検査 (`EXPLAIN` で文の読むテーブルを求め、core・query・operation は自分と推移的な依存先、consume と allow は自分だけ、提供者の query は提供者だけ。
   `initPluginManager` の `checkReadScope` で、test の helper は常に、client-web は開発時だけ有効)、テーブル名の重なり (ログの `operations` を含む) の読み込み時のエラー。
   テーブル名に持ち主の接頭辞は付けない)
4. 画面の土台: UI 側のプラグイン (`defineUi`)、ルーティング (hash history) と URL (「ルーティングと URL」)、ログインの画面、
   全投稿が流れる timeline と投稿欄 (ログインするまで投稿欄を出さない)、thumbnail (「1 件の開き方 (view) と thumbnail」。thumbnail の無い type の起動時の検出を含む)
   - 3 から残したもの: `watch` を包む Vue の composable、timeline の新着 (カーソルより後ろを末尾に足す) と検索の「新しい結果 N 件」の見せ方、
     実行中の変化を捨て続けて結果が出ない場合の手当て (続けて捨てた回数で一度渡す、など。受信が続く場合に起きたら足す)
5. 1 件の画面: chat と note の開き方、競合のマージの画面 (共通の祖先は `getVersions` の版から求める)

- 決めた未決事項 (2026-11-12、explore でユーザーと確認)
  - ログイン前の操作や自動の取り込みで作る operation の user は null のまま (「人のユーザが居ない」を null で表す。予約の handle が要らない)
  - ユーザ ID は人が決める handle で確定 (2)
  - 他人の message: 表示は全員に可、編集と削除は投稿者だけ (「表示は可、許可は不可」)。
    投稿者が null の message は、user が null の operation だけが編集・削除できる (等しさで比べる)。自動の取り込みを作るときに見直す
  - 削除は取り消しの無い論理削除 (削除が常に勝つので、LWW の比較が要らない)
- 未決事項
  - route の細かい形 (4 で決める)
  - 未読: message を試用してから決める ([3] の 5 つの change には含めない)。候補は U1 (既読を operation にする既読プラグイン)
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
- テーブルの作り直し (「テーブルは作り直す」)。[2] の後に、DB の永続化と同時かその後で作る。
  replay では plugin-runtime の `applied` の event を出さない (「通知は consume の外で決める」)。
  作り直した後は、作り直したプラグインの名前で、ふつうと同じ形の `changed` を 1 回出す (`reason` は足さない)
- 端末固有の保存先 (architecture.md の「端末固有の情報をワークスペース DB に持たない」)
  - actorId (ワークスペースごと)。ワークスペース DB を新しく作ったら新しくする。他の端末に複製しない
  - userId (ワークスペースごと。起動時にログイン中のユーザの部品 `currentUser` の初期値として渡し、`changed` の event で保存する)、パスワード、ワークスペースの一覧 (DB のパス)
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
  - 全文検索の索引の提供者 (textSearch。`defineIndex()` で、テーブルは `createIndexTableDef`) をビルトインに含め、
    各プラグインは `.indexes({ textSearch })` で宣言し、consume の中で書き口 (`derived.textSearch.put(...)` など) からインデックスを作る。
    検索 prefix は提供者の `query` で提供する (searchable の `query.createdAt` と同じ形)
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
- `tag` の `hasTag` は条件の形だけをテストしている (`tagRecords.tagId` の `in` と `attached` の `equal true`)。実行器を作るときに実際に引いて確かめる
  (真偽値を SQL の値にする変換、`tagId` での検索の索引を含む)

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
- user の退会 (一覧から外す)。change `builtin-user` の範囲外にした。外したあとに遅れて届いた `register` で戻らないよう、行を残して印を付ける形
  (tag の付け外しと同じ) と、退会したユーザの message の表示を決める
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
- 直らない consume の失敗 (`pluginRuntime` の `broken`) と同期の失敗 (`operationSync` の `failed`) の画面での扱い。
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
