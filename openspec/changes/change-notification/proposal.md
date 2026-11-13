# Proposal

## Why

画面がプラグインの core で読んだ結果は、手元の operator や受信した operation で DB が変わっても、取り直す手がかりが無い。
今ある `applied` の event は 1 件の operation の単位で、追いつきの 1 ページで何百回も出るうえ、読んだものとの関係 (どのプラグインの変化で、どの読み取りを取り直すか) を読む側が組み立てる必要がある。
また、公開面の core の読み取りは operationLog の `exclusive` の外で走るので、接続全体にかかるトランザクションの途中の (ロールバックされうる) 状態を読むことがあり、それを直す知らせは来ない。
画面の土台 ([3] の 4) の前に、変化の知らせと取り直しの口、それが正しく働く前提 (読み取りの直列化と、依存先でないテーブルを読む漏れの検出) を client-core に作る。

backlog の [3]「message の縦の一本」の 3 つ目の change (「変更の通知と、それによる取り直し」) にあたる。architecture.md の「変更の通知」のうち、client-core の部分を実装する。

## What Changes

- 読み取りの直列化: 公開面の core の呼び出しを 1 回ずつ operationLog の `exclusive` の中で行う。operator は operation の関数の呼び出しから `exclusive` に入れる (今は関数を `exclusive` の外で呼んでから記録している)
  - **BREAKING** (内部 API): 公開面の core の関数は、同期の関数も含めて Promise を返す型になる。`exclusive` の中から公開面の core や operator を呼ぶと止まる (今も operator は同じ)
- pluginRuntime に `changed` の event を足す: `exclusive` の 1 区間 (operator・`applyReceived`・`retryUnapplied` の 1 回の呼び出し) につき 1 回、区間を出た後に、その区間で applied になった operation のプラグインの名前を重複なく `{ plugins }` で出す。applied が 0 件なら出さない。索引の提供者の名前は載せない。既存の `applied` はそのまま残す
- pluginRuntime に取り直しの口 `watch(plugins, fn, { next, error })` を足す
  - `fn` は追跡用の面 `p` (`p.<key>.core` だけを持つ) を受け取って読み、結果を `next` に渡す。`p` を通した core の呼び出しは 1 回ずつ `exclusive` に入る
  - 依存は、その実行で `p` を通して触ったプラグインと、その推移的な依存先。依存に当たる `changed` が来たら `fn` を実行し直す
  - 実行中に依存に当たる `changed` が来たら、その実行の結果を捨てて実行し直す。止める関数を返し、リスナを明示的に外す
- 漏れの検出 (開発中とテスト): プラグインの読む側の store が、文の読むテーブルを文脈ごとの許す範囲と比べ、外れたら実行の前に例外にする
  - core・query・operation の関数: 自分と推移的な依存先のテーブル。consume と allow (`can` の中の allow を含む): 自分のテーブルだけ。索引の提供者の query: その提供者のテーブルだけ
  - ログの `operations` と、索引の提供者のテーブル (宣言したものを含む) は、プラグインの文脈からは常に違反
  - 生 SQL の `fetch` と `table(def).select` (断片のサブクエリを含む) の両方を調べる。手段は sqlite の `EXPLAIN` の、読み取りのカーソルを開く命令とスキーマの突き合わせ
  - **BREAKING** (内部 API): `initPluginManager` が、検査を有効にする引数を受け取る (既定は無効)。test の helper は常に有効、client-web は開発時だけ有効にする
- テーブル名の一意性: `getPlugins` は、プラグインと索引の提供者をまたいでテーブル名が重なる場合と、ログの `operations` と重なる場合をエラーにし、何も加えない。テーブル名に持ち主の接頭辞は付けない

### 未決事項の決め方

起票の前の explore で次のように決めた (2026-11-13、ユーザーと確認)。

- 範囲は client-core に閉じる。Vue の composable と、timeline・検索の結果の見せ方 (新着を末尾に足す、「新しい結果 N 件」) は [3] の 4 で決める。人に知らせる通知 (「通知は consume の外で決める」の判定関数と端末の層) は含めない。
  ハンドル ([4]) も画面もまだ無く、timeline の取り直しの形は [3] の 4 の「各件のタグをまとめて取る口」と絡むため
- 漏れの検出の「テーブル名に持ち主の接頭辞を付ける案と組む」(architecture.md「変更の通知」、backlog [2] の末尾の authorizer の項) は、接頭辞を付けない (案 P1)。
  検査を SQLite の authorizer ではなく `EXPLAIN` で行うので、テーブル名から持ち主を pluginManager の登録で引ければ足り、それにはテーブル名の一意性だけが要る (読み込み時のエラーにする)。
  authorizer は、tsutil の `createTagStore` がキャッシュした文の 2 回目の実行で呼ばれない (node:sqlite で確認した) ので使えない。書き込みは、書く側の store が既に定義の同一性で限っている。
  プラグインの作者がユーザだけである前提に立つ。描画用プラグインの動的な読み込みで他人のプラグインを入れる想定が出たら、接頭辞の規則 (P2) を考え直す
- consume と allow の読める範囲を自分のテーブルだけにする。プラグインごとの作り直し (「テーブルは作り直す」) の前提で、依存先を読む consume の不一致は収束のテストが fixture の入力でしか見つけないため。
  緩めるのは後からでも易しい。要る場面が出たら、作り直しの扱いと合わせて限った例外 (単調な存在の確認 + `WaitingError` など) を宣言で足す
- core が、自分の宣言した索引の提供者のテーブルを読むことも許さない (propose の前にユーザーと確認)。索引の行は提供者を宣言した全プラグインが書くので、許すと取り直しの依存が「触ったプラグインと推移的な依存先」で足りなくなる。
  これに合わせて plugin の spec の scenario「依存先のテーブルを読む」(今は tag が searchable のテーブルを読むと書く) を、テストの実際 (依存先 tag のテーブルを core から読む) に合わせて直す
- テーブルの作り直し ([4]) の後は、同じ形の `changed { plugins: [作り直したプラグイン] }` を 1 回出し、理由 (`reason`) は足さない (propose の前にユーザーと確認)。作り直しの replay で `applied` を出さないことは変わらない。どちらも [4] で守る
- 読み取りを直列化する単位は、公開面の core の呼び出し 1 回 (案 A)。トランザクションの単位の読み書きのロック (案 B) は、追いつき中の待ちが問題になったら足す
- 取り直しの口は、読む関数全体を追跡する形 (案 a)。プラグインの core の関数ごとの口 (案 c) は、連鎖させると片方だけが新しい状態になるので採らない

propose で決めた細部 (`watch` の引数と止め方、実行中の変化と例外の扱い、検査のエラーの文言、推移的な依存先の引き方、検査の有効化の引数の名前) は design.md に書く。

## Capabilities

### New Capabilities

- `change-notification`: 変化の知らせ (`changed` の event の単位と中身) と、読む関数を追跡して取り直す口 (`watch`)
- `plugin-read-scope`: プラグインの読む側の store が読めるテーブルの、文脈ごとの範囲と、その検査 (有効化、調べる文、違反のエラー)

### Modified Capabilities

- `plugin`: 「画面向けの公開」(公開面の core と operator の operation の関数を `exclusive` の中で行い、core は Promise を返す)、
  「プラグインの登録と取得」(テーブル名の重なりと `operations` との重なりのエラー)、
  「リポジトリの読む側」(読める範囲を plugin-read-scope に委ね、scenario「依存先のテーブルを読む」を直す)
- `convergence-test`: 「プラグインごとの replay」の scenario「consume で他のプラグインのテーブルを読む」を、読む範囲の検査が fixture の時点で先に見つける形に直す
  (test の helper が検査を常に有効にするので、プラグインごとの replay まで進まない。apply の途中で見つけ、ユーザーと確認した (2026-11-13))

## Impact

- client-core: `plugin-runtime.ts` (`expose` の core と operator の `exclusive`、`changed` の event、`watch`)、
  `plugin-manager.ts` (テーブル名の持ち主の登録と重なりのエラー、推移的な依存先の名前、検査の有効化の引数、読む側の store への文脈の印)、
  `plugin/store.ts` (`createReadStore` に検査を足す)、`plugin/definer/index.ts` (`createConsume` が allow の前後にも印を立てる口を持つ)、`plugin/type.ts` (公開面の core の型、追跡用の面の型)
- test: helper の `client-core.ts` (`setupPlugins`) と `c2c.ts` が検査を有効にして init する。収束のテストの helper のテスト (`convergence.spec.ts`) の、consume が依存先を読む誤用の期待を直す。新しい spec (`plugin-runtime` の `changed` と `watch`、`plugin/store` の検査、`plugin-manager` のテーブル名) と、既存の spec の公開面の core の呼び方
- client-web: `usable.ts` が開発時 (`import.meta.env.DEV`) だけ検査を有効にする。画面は変えない ([3] の 4)
- tsutil: 変えない (`sqlTableName` と `sql` をそのまま使う)。pinipi も変えない
- ログの形式・コアの形式・同期の振る舞い・ビルトインのプラグインの形式は変わらない
- document: `architecture.md` の「変更の通知」(状態、接頭辞の案の決着、`changed` と `watch`)・「通知は consume の外で決める」(作り直しの後の `changed`)、
  `backlog.md` の [2] の末尾の authorizer の項と [3] の 3、[4] の作り直しの項、CLAUDE.md の構成の説明
