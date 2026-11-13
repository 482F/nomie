# Design

## Context

- DB の接続は 1 本で、tsutil の sql-store のトランザクションは共有の db に `BEGIN` を打つだけ (`tsutil/src/sql-store/node-sqlite.ts`)。
  operationLog の `exclusive` (`client-core/src/operation-log.ts`) は FIFO の 1 本の列で、入れ子にすると止まる。
  今 `exclusive` に入るのは operator の記録と consume、`applyReceived`、`retryUnapplied`、`can`、operationSync の summary と差分。
  公開面の core と、operator の operation の関数の呼び出しは `exclusive` の外で走る (`client-core/src/plugin-runtime.ts` の `expose`)
- 読み込んだプラグインの読む側のリポジトリ (`read`) は 1 つで、consumer・allow・operation・core・query が共有する (`client-core/src/plugin-manager.ts` の `instantiate`)。
  consume 中の印 (`consuming`) は consumer の前後だけに立ち、allow の評価 (`createConsume` の `isAllowed`) には立たない
- 読み込んだプラグインは依存先の名前を持たない。依存は定義の `dependencies` にある
- SQLite の authorizer は、tsutil の `createTagStore` がキャッシュした文の 2 回目の実行で呼ばれない。
  `EXPLAIN` の `OpenRead` の p2 と `sqlite_schema` の `rootpage` を突き合わせると、JOIN・サブクエリ・`WITH`・索引を通した読み取りの元のテーブルを引ける
  (どちらも node:sqlite で確かめた。索引の行は `tbl_name` で元のテーブルを引く)
- 追いつきは、ページごとに要求 → `applyReceived` → 次の要求の順に直列に進む (`client-core/src/operation-sync.ts` の取り寄せの繰り返し)

## Goals / Non-Goals

**Goals:**

- 画面が、どの読み取りをいつ取り直すかを書かずに済む (購読先を人が書かない)
- 取り直した結果が、コミット済みの 1 つの状態から読んだものである (実行中の変化は捨てて読み直す)
- 依存の漏れと、作り直しの前提を崩す読み取りを、テストの時点で例外として見つける

**Non-Goals:**

- 検索 ([5]) の取り直し。索引の提供者の query は追跡用の面に載せない (`pluginRuntime.query` も未実装のまま)
- record 単位の購読 (`useRecord(table, id)`)、結果の差分 (どの行が変わったか)
- 仮想テーブル (FTS5 など) の読み取りの検出 (「Risks」を参照)
- 検査を本番で有効にすること

## Decisions

### 1. 読み取りの直列化 (案 A)

公開面の core の関数を `(...args) => operationLog.exclusive(async () => await core[fn](...args))` で包む。
operator は `(...args) => operate(() => operationFn(...args))` にし、`operate` は呼ばれた同じ tick で `exclusive` に入って、その中で operation の関数を呼び、版を付け、記録と consume のトランザクションを始める。
版を引けない operation があれば、今と同じく何も記録せずに reject する。

- operation の関数と依存元の core が使う依存先面 (`plugins.X.core`) は素の core のままにする。素の core は `exclusive` に入らないので、`exclusive` の中で呼んでも入れ子にならない
- `exclusive` の中から公開面の core や operator を呼ぶと止まる。今 `exclusive` の中で公開面を呼ぶところは無い (`login` は core と operator を順に呼ぶだけ)
- 公開面の core の型は、各関数の戻り値を `Promise<Awaited<R>>` にした形にする (`ExposedFace` の `core`)
- 採らなかった案 B (トランザクションの単位の読み書きのロック): 読み取りが追いつきの書き込みを待たずに済むが、仕組みが増える。追いつき中の待ちが問題になったら足す

### 2. `changed` の event

pluginRuntime の event に `changed: { plugins: string[] }` を足す。

- operate・`applyReceived`・`retryUnapplied` の `exclusive` の区間ごとに、applied になった operation のプラグインの名前を `Set` に集める (operate は記録した全件、他は `apply` が applied を返したもの)。
  集めるのは `exclusive` の中だけで、区間の `exclusive` が決着した後 (成功でも失敗でも) に、`Set` が空でなければ 1 回出す
  - 失敗した区間でも、それより前に 1 件ずつコミットした受信分は DB に残るので知らせる。operate の失敗はロールバックされ、`Set` に何も入らない
  - 区間を出た後に出すので、リスナが公開面の core を呼んでも止まらない
- 並びは適用した順 (`Set` の挿入順)。読む側は名前の集合として扱えばよい
- 索引の提供者の名前は載せない (proposal を参照)。`applied` は operationSync の配布と、人への通知 ([3] の外) が 1 件の単位を要るので残す
- テーブルの作り直し ([4]) の後は、作り直したプラグインの名前で同じ形の `changed` を 1 回出し、`reason` は足さない (ユーザーと確認済み)。この change では作り直しを作らないので、architecture.md と backlog の [4] に書いて [4] で守る

### 3. `watch` の形

`pluginRuntime.watch(plugins, fn, { next, error })` とし、止める関数を返す。

- `plugins` は `getPlugins` の戻り値 (`expose` に渡すものと同じ)。キーは呼ぶ側が決めるので、追跡用の面の型を決めるのに要る。
  [4] のハンドルが `plugins` を束ねた `watch(fn, ...)` を持つ想定 (引き継ぎ書の `watch((p) => ..., listener)` の形は、[4] でハンドルの側に出す)
- 例外の受け取り手を結果の受け取り手と分けて必須にする。画面は読み込み中・結果・失敗を出し分けるので、黙って捨てない
- 追跡用の面 `p` は `p.<key>.core` だけを持つ
  - `can` を載せない: `can` の結果はログイン中のユーザ (`currentUser`) でも変わるが、その変化は `changed` に出ないので、取り直しが漏れる
  - `operator` を載せない: 読む関数の中で書くと、その `changed` で自分を実行し直し続ける
- `p` は実行ごとに作る。`p.X.core.fn(...)` は、実行が終わっていれば reject し、そうでなければ X の名前を「触った」に足してから、1 と同じ包みで `exclusive` に入る
- 依存は、その実行で触ったプラグインのそれぞれについて、pluginManager が返す「自分と推移的な依存先の名前」(6 を参照) の和
- 読む関数全体を 1 つの `exclusive` に入れない: 読む関数の中で外の公開面の core (`exclusive` に入る) を呼ぶと、入れ子で止まる。
  間に挟まる書き込みは必ず `changed` を出すので、実行し直しで揃う

### 4. `watch` の状態の進み方

状態は「待機」「実行中」「止めた」の 3 つ。`watch` を呼んだ時点で `changed` のリスナを足し、すぐに 1 回目を実行する。

- 実行中に出た `changed` の名前は、その実行の「実行中の変化」に溜める。依存は実行が終わるまで決まらないので、終わってから突き合わせる
- 実行が決着したら: 止めていれば何もしない。実行中の変化と依存が交われば、結果も例外も捨てて実行し直す。交わらなければ結果を `next` に (例外なら `error` に) 渡して待機に戻り、その実行の依存を覚える
- 待機中に `changed` が出たら、覚えた依存と交わるときだけ実行する
- 実行中の複数の `changed` は、決着の時の 1 回の実行し直しにまとまる
- 結果が前と同じでも `next` を呼ぶ (等しさを比べない。比べるのは画面の側でよい)
- 止める関数は、状態を「止めた」にして、`changed` のリスナを明示的に外す (CLAUDE.md の規約。`{ signal }` に頼らない)。2 回目以降の呼び出しは何もしない
- `next` と `error` が投げた例外は捕まえて `watch` を続け、`queueMicrotask` で投げ直して未処理のエラーとして見えるようにする (テストで見逃さない)
- 実行中の変化を捨て続けると結果が出ない (「Risks」を参照)

### 5. 読み取りの範囲の検査

`initPluginManager` が `{ checkReadScope?: boolean }` を受け取る (既定は false)。test の helper (`setupPlugins`、c2c の端末) は true、client-web は `import.meta.env.DEV` を渡す (client-core を Vite に依存させない)。

- 文の読むテーブルを求める部品を pluginManager ごとに 1 つ持つ
  - 生 SQL の `fetch`: 同じ断片と値で `EXPLAIN <文>` を実行する。`table(def).select`: tsutil と同じく `SELECT * FROM <sqlTableName(def)>\n<断片>` を組んで `EXPLAIN` する
  - `opcode` が `OpenRead` か `ReopenIdx` の行の p2 (rootpage) を、`sqlite_schema` の `rootpage` → `tbl_name` で引く。対応表は覚えておき、引けない rootpage があれば 1 回だけ読み直す。
    それでも引けないもの、または p3 (データベースの番号) が 0 でないものは、持ち主の無いテーブルとして違反にする (見逃しより誤検出を選ぶ)
  - 文ごとの結果 (読むテーブルの名前の集合) は、種類 (`sql` か、`select` とテーブル名) と断片をつないだ字面で覚える。配列の値の展開で `?` の数が変わっても、読むテーブルは変わらない
- 範囲と比べる処理は、プラグインと索引の提供者ごとに作り、読む側の store (`createReadStore`) に渡す。渡さなければ (検査が無効なら) 今と同じに動く
  - 文脈は、呼んだ時点 (`EXPLAIN` を待つ前) に同期的に読む
  - 範囲の中なら文を実行し、外なら実行せずに例外を投げる。毎回比べるので、同じ文でも文脈ごとに結果が変わる
- 文脈の印: 読み込んだプラグインごとに `restricted` の印を持つ。`createConsume` に allow の評価の前後を知らせる口 (`beginAllow`) を足し、consume の中の allow と `can` の中の allow の両方で印を立てる。
  consumer の前後は今の `beginConsume` で立てる (`consuming` は書き込みの許可なので別に持つ)
- 範囲
  - 印が無いとき (core・query・operation): 自分と推移的な依存先の定義の `table` の `sqlTableName` の集合
  - 印があるとき (consume・allow): 自分の定義の `table` の `sqlTableName` の集合
  - 索引の提供者の query: その提供者の `table` の `sqlTableName` の集合
- エラーのメッセージは既存のエラーと同じく英語にし、読んだ主体、テーブル、持ち主、文脈、範囲を入れる。例:
  `message plugin cannot read users (owned by plugin 'user') outside consume and allow: it can read messages, message_versions, message_version_bases, tags, ...`
  (持ち主は `plugin '<名前>'` / `index '<名前>'` / `the operation log` / `no plugin or index`、文脈は `outside consume and allow` / `while consuming or allowing`)
- 採らなかった案: SQLite の authorizer (キャッシュされた文で呼ばれない。tsutil の文のキャッシュを止めると本番の速さに響く)、
  生 SQL の字面からテーブル名を拾う (サブクエリ・`WITH`・別名で漏れる)

### 6. テーブル名の持ち主と推移的な依存先

pluginManager に、SQL のテーブル名 → 持ち主 (`{ kind: 'plugin' | 'index', name }`) の表を持つ。`operations` はログの名前として初めから載せる。

- プラグインと提供者のテーブルを作る前 (`instantiate` と `loadIndex` の `init()` の前) に、各テーブルの名前を表と突き合わせる。
  別の名前の持ち主かログと重なれば、テーブルを作らずに例外を投げる (`getPlugins` は reject し、名前から引けるものは変わらない)。
  同じ名前の持ち主 (同じ名前の別の定義) はここでは通し、今のプラグインの名前の重なりのエラーに任せる
  - 同じ `getPlugins` で先に読み込んだ定義のテーブルは作られたまま残る (今もプラグインの読み込みの途中の失敗で同じ)。同じ定義の再読み込みは同じ持ち主なので重ならない
- 推移的な依存先: 定義を読み込むときに、定義の `dependencies` から「自分と推移的な依存先の名前」の集合を作り、名前ごとに覚える。`getDependencies(name): ReadonlySet<string>` で引く。
  `getPlugins` で読み込んでいない名前 (索引の提供者の名前を含む) は、pluginRuntime の `getPlugin` と同じく `plugin '<name>' is not loaded` の例外にする (watch が触るのは読み込んだプラグインだけなので、引けないのは誤り)。
  watch の依存 (3) と、検査の範囲 (5) の両方がこれを使う。範囲のテーブル名の集合は定義から直接作る
- 採らなかった案 P2 (テーブル名に持ち主の接頭辞を付ける規則): proposal を参照

### 7. operation と同期への影響

- 形式・順序・競合の解決: operation の形式、ログ、Lamport と tie-break、各プラグインの競合の解決は変えない。`changed` と `watch` は端末の中だけのもので、配布しない
- 冪等性: 既に記録した operation を再び受信しても applied にならないので、`changed` は出ない。`watch` は状態を読み直すだけなので、同じ `changed` が何度来ても結果は今の DB の状態になる
- 順序: `watch` は `changed` の中身ではなく DB を読み直すので、届く順に依らず、収束した状態を読む
- 未導入のプラグイン: 読み込んでいないプラグインの operation は記録も適用もされないので、`changed` に出ない。
  推移的な依存先は必ず一緒に読み込まれる。読み込んでいないプラグインのテーブルは持ち主が無く、どの文脈からも読めない

## Risks / Trade-offs

- [公開面の core の読み取りが、追いつきや長い consume を待つ] → 1 回の区間は 1 ページ (`diffLimit` 件) か 1 回の operator で、ページの間に要求の往復がある。遅さが問題になったら案 B を足す
- [実行中の変化を捨て続け、結果が出ない] → 追いつきのページの間には要求の往復があり、その間に実行が終わるのがふつう。受信が続く場合に起きたら、[3] の 4 で画面を作るときに、続けて捨てた回数で一度渡すなどの手当てを足す
- [`exclusive` の中で公開面を呼ぶと止まる] → 今は該当が無い。JSDoc に書く。止まったことの検出は作らない
- [仮想テーブル (FTS5) の読み取りは `OpenRead` でなく `VOpen` になり、テーブル名を引けないので見逃す] → [5] で全文検索の提供者を作るときに扱う。今の提供者 (searchable) はふつうのテーブル
- [`restricted` の印はプラグインのインスタンスに 1 つなので、consume の await の間に、同じプラグインの素の core が並行に呼ばれると誤検出する] → 公開面と `watch` は `exclusive` に入るので重ならない。重なりうるのは、テストで素の core と helper の `consume` を並行に呼ぶ場合だけ (誤検出の側に倒れるので、見逃しにはならない)
- [検査は `EXPLAIN` の分だけ遅くなる] → 文ごとに 1 回だけで、本番では無効。client-web の開発時の遅さが気になったら見直す
- [consume と allow から依存先を読めない] → 今のビルトインとテスト用のプラグインには該当が無い (consumer と allow は自分のテーブルだけを読む)。要る場面が出たら、作り直しの扱いと合わせて限った例外を宣言で足す

## Migration Plan

内部 API の変更だけで、データの移行は無い。

- 公開面の core の戻り値が Promise になる。今の呼び出しはすべて `await` しているので、型の検査で漏れを見る
- `initPluginManager` の引数を足す (省略できる)。test の helper と client-web の `usable.ts` で渡す
- 既存のテストのうち、検査で落ちるものがあれば、範囲の外を読む箇所を直す
  - apply で 1 つ見つかった: 収束のテストの helper のテストが、consume で依存先を読む誤用 (smuggling) をプラグインごとの replay で見つけることを確かめていた。
    検査が fixture の時点で先に見つけるので、convergence-test の scenario とテストを、読む範囲の検査のエラーで失敗する形に直す (ユーザーと確認)。
    プラグインごとの replay の仕組みは、consume で乱数を使うテストで引き続き確かめる。持ち出した他のプラグインの関数で読む誤用は、検査では見つからず、プラグインごとの replay が見つける
