# Design

## ユーザーが判断する点

決めてあること: 同じ ID を作る operation は、ログの順 (`lamport`, `id`) で前のものを残し、届く順で食い違うときはそのプラグインをログから作り直す (2026-12-14 にユーザーが案 2 を選んだ)。
その上で、判断してほしい点が 2 つある。どちらも勧める案で書いてある。

1. **作り直しでは、operation の状態 (applied / ignored / waiting / broken) を一から求め直す** (Decision 1)。
   backlog の [4] の未決 (「ログの `status` を引き継ぐか、一から求め直すか」)。
   - 得るもの: 作り直した結果が、ログの順に受け取った端末と同じになる (収束のテストの基準と同じ)。案 2 の目的そのもの
   - 代償: 作り直すと、それまで ignored だった operation が applied になり、applied だったものが ignored になりうる。画面に出ていたものが消えることも、出ていなかったものが出ることもある。
     作り直しは形式の変化と届く順の食い違いでだけ起きるので、ふつうは状態が変わらない
   - 引き継ぐ案を採らない理由: ignored を引き継ぐと、届く順で決まった結果がそのまま残り、作り直しても食い違いが直らない
2. **版が上がった type (または無くなった type) の古い版の operation がログにあれば、作り直さずにこれまでどおり開かない** (Decision 7)。
   - 理由: 古い版を新しい版に読み替える upcaster が無い (backlog [1])。作り直すと、その operation は「upcaster が無い」で broken になり、データが黙って消える
   - 代償: type の版を上げると、その type の operation を持つワークスペースは、upcaster の change まで開けない (今と同じ)。type を足すだけ、テーブル定義を変えるだけ、版を上げてもその type の operation がまだ無い、なら開ける
   - 採らない案: 作り直して broken にし、upcaster を入れたあとの `retryUnapplied` で直す。broken のまま使うと、それに続く operation (編集など) が waiting で残り、画面で欠けて見える

戻せる判断 (勧める案で書いてある。コードだけで、保存するデータに残らない):

- 例外の名前 `RebuildRequiredError` (Decision 5)
- ログの順で後の重なった `post` は、何も書かずに applied にする (ignored にしない。ignored は allow の拒否だけに使う。Decision 8)
- 作り直しは、本体がワークスペースを開いた後の最初の処理 (起動時の再試行) で行う。operation の多いワークスペースでは、開いてから最初の読み取りまで時間がかかる (Decision 4)

確かめていない前提に乗る判断は無い。いちばん自信の無い点: 古い表を捨てるときの外部キーの扱い (Decision 10)。tasks の 2.1 で先に確かめる。

## Context

- 受信した operation は、ログに waiting で記録してから、1 件ずつ consume と状態の更新を 1 つのトランザクションで行う (`client-core/src/plugin-runtime.ts` の `apply`)。
  allow は consume の中で、その時点の DB に対して 1 回だけ評価し、ignored は再評価しない
- consumer と allow は、自分のプラグインの表だけを読む (spec `plugin-read-scope`)。索引の提供者の行は、宣言したプラグインの consume だけが書き、行の `source` 列に元のプラグインの名前を持つ
  (`client-core/src/plugin/store.ts` の `createIndexWriteStore`)。プラグインをまたぐ外部キーは禁止 (backlog の [2])。そのため作り直しはプラグインごとに閉じる
- 形式の照合 (`client-core/src/db-format.ts` の `reconcileFormats`) は、`getPlugins` (`plugin-manager.ts` の `loadAll`) の中で、組の全体を 1 つのトランザクションで照合し、
  違いが 1 つでもあれば `FormatChangedError` で止める。記録は形式の全体を持ち、プラグインの記録の `tables` のキーは SQL のテーブル名、`indexes` は宣言した提供者の名前の一覧
- 古い版の operation は upcaster が無いので broken になる (`plugin/definer/index.ts` の `createConsume` の `check`)
- 収束のテスト (`test/src/helper/convergence.ts`) は、ログの順の replay の端末を基準に、届く順の端末とプラグインごとの replay の端末の状態とテーブルを比べる。作り直しはプラグインごとの replay と同じことを本体で行う
- workspace.ts は `getPlugins` の直後に `pluginRuntime.retryUnapplied()` を呼ぶ (`client-core/src/workspace.ts` の 239-245 行)
- message の `post` の consumer は `saveMessage` (upsert) で、同じ messageId の `post` が 2 つあると届く順で後のものが残る。`edit` / `delete` の allow は投稿者を読む。
  tag の `saveTag` の consumer も upsert で、tag に allow は無い。user の `register` は既に (`lamport`, `id`) で先勝ち

## Goals / Non-Goals

**Goals:**

- 同じ operation の集合を持つ端末は、届く順によらず同じ状態とテーブルになる (同じ ID を作る operation を含めて)
- プラグインと提供者の形式が変わっても、ワークスペースを捨てずに開ける (版の上がった type の古い operation がある場合を除く)
- 作り直しが途中で止まっても、次に開くときにやり直せる

**Non-Goals:**

- upcaster (backlog [1])。版の上がった type の古い operation があれば開かない
- 内部の持ち主 (ログ・記録の表・識別子の表・端末 DB の表) の違いの移行
- 持ち主が減ったとき (記録にあるプラグインか提供者を読み込まない) の扱いを変えること。これまでどおり開かない
- 後から変わる状態 (チャンネルの参加者、退会) で拒否する allow の形。この change の規則 (Decision 6) の上で、チャンネルの change で決める
- 同じ id で中身の違う operation (不正な ally)。受信は id がログにあれば中身を比べずに捨てるので、端末どうしで持つ operation の集合が違い、作り直しでも直らない

## Decisions

### Decision 1: 作り直しは、プラグインごとに、ログのすべての operation から状態を求め直す

あるプラグインを作り直すとは、次のこと:

1. そのプラグインの表を捨てて、今の定義で作る。宣言した索引の提供者の表から、`source` がそのプラグインの行を消す。そのプラグインの形式の記録を消す
2. ログにあるそのプラグインの operation をすべて、ログの順 (`lamport`, `id`) で、受信した operation と同じ規則 (`apply`。1 件ずつトランザクション) で consume し、状態を書き直す
3. waiting が残れば、applied になるものが無くなるまで waiting の周を繰り返す (受信の再試行と同じ)
4. 今の形式を記録する

1 は 1 つのトランザクション。他のプラグインの表と operation には触らない (consumer と allow は自分の表だけを読むので、他のプラグインの状態は変わらない)。
これは収束のテストの「プラグインごとの replay」と同じ手順で、結果はログの順に受け取った端末と同じになる (収束のテストが確かめている前提)。
broken の operation も consume し直す (新しすぎた operation が、コードの更新で適用できるようになる。backlog の「形式の判定を絞る」の type の追加の場合)。

### Decision 2: 開くときに作り直すもの

`getPlugins` の照合で、持ち主ごとに次のように扱う。

| 持ち主の状態 | 扱い |
| --- | --- |
| 内部の持ち主の記録の違い・欠け | 止める (今と同じ) |
| 記録にあるプラグインか提供者を読み込まない (減った) | 止める (今と同じ) |
| プラグインの記録が違い、版の上がったか無くなった type の古い operation がログにある | 止める (Decision 7) |
| プラグインの記録が違う (上のどれでもない) | 作り直す |
| 記録の無いプラグインで、その operation がログにある | 作り直す (Decision 3) |
| 記録の無いプラグインで、その operation がログに無い | 表を作って記録する (今と同じ) |
| 提供者の記録が違う | 提供者の表を捨てて作り、記録する。宣言したプラグインを (それまでの `getPlugins` で読み込んだものも) すべて作り直す |
| 記録の無い提供者 | 表を作って記録する (今と同じ) |

止める違いが 1 つでもあれば、今と同じく何も作らず、何も消さない。止めなければ、照合のトランザクションの中で、作り直すプラグインの Decision 1 の 1 まで (表の作り直しと記録の削除) を行う。
replay (Decision 1 の 2〜4) はトランザクションの外で、作り直しを待つ組 (pluginManager が持つ) から行う (Decision 4)。
古い表は、記録の `tables` のキー (SQL のテーブル名) で捨てる (テーブル名が変わっていても古い表を残さない)。宣言した提供者の行は、記録の `indexes` と今の宣言の両方の提供者から消す。

### Decision 3: 途中で止まった作り直しは、記録の欠けで分かる

作り直しを始めるときに記録を消し、終わったら書く。途中で止まると (落ちる、閉じる)、そのプラグインは記録が無く、operation がログにある。
今はこれを「形式の変化」で止めているが (「記録の無いプラグインの operation がログにあれば作らない」)、作り直す扱いに変える (Decision 2 の表)。
提供者を作り直すときは、提供者は記録を先に書いてよい (宣言したプラグインの記録が消えているので、止まっても宣言したプラグインの作り直しが行の作り直しを兼ねる)。

前の前提 (「記録の無い持ち主のデータは、ログにまだ無い operation からしか生じない」) は、ログにあれば作り直すので要らなくなる。

### Decision 4: 作り直しを待つ組は、plugin-runtime の排他の入口で片付ける

`getPlugins` は作り直しを待つ組を pluginManager に積む。plugin-runtime は、排他 (`operationLog.exclusive`) の中で行う処理 (operator・can・core の読み取り・受信の適用・再試行) の始めに、
待つ組があれば先に作り直す。workspace.ts は今のまま `getPlugins` の後に `retryUnapplied` を呼ぶので、ふつうはそこで作り直す。
- 理由: 作り直す前の空の表に、受信や operator が書くことを、呼ぶ側の約束でなく仕組みで防ぐ。pluginManager はログを書く手段 (plugin-runtime が用意するときに取り出す) を持たないので、replay は plugin-runtime で行う
- 代償: 公開面の最初の呼び出しが、作り直しの分だけ遅れる。作り直しの間、画面の読み取りは待つ

### Decision 5: 実行時の作り直しは `RebuildRequiredError`

consumer (allow でなく) が `RebuildRequiredError` を投げると、plugin-runtime はその operation の consume をロールバックし、同じ排他の中でそのプラグインを作り直す (Decision 1。表の作り直しと記録の削除も 1 つのトランザクション)。
- その operation はログに記録済みなので、replay に含まれる。同じ受信の残りのうち、そのプラグインのものは replay で状態が決まったので、適用せずに飛ばす
- replay の中で投げたら (ログの順で consume しているのに前の operation が後から来たことになる。プラグインの不具合)、その operation は broken (ふつうの例外と同じ)
- 手元の operator の consume が投げたら、ふつうの例外と同じく全体をロールバックして reject する (手元の operation はログで最も後なので、起きない)
- `WaitingError` と同じく、`plugin/definer` からクラスを export する

### Decision 6: allow が読んでよいもの

allow が読んでよいのは、operation 自身 (付帯情報の `user` と body) と、自分の表のうち、一度書いたら変わらない事実 (message の投稿者など) だけ。
その事実を書く consumer は、同じ事実を書く operation が 2 つあればログの順で前のものを残し、前のものが後から届いたら `RebuildRequiredError` を投げる。
事実がまだ無ければ allow は `WaitingError` を投げてよい (受信は waiting になる)。
これで allow の結果は届く順によらない: 事実が書かれた後に評価した結果は、ログの順に作った結果と同じで、違いうるのは前の operation が後から届いたときだけで、そのときは作り直す。

規則を守っているかは、型や実行時の検査では見つけられない (何が「変わらない事実」かはプラグインの意味による)。収束のテストの fixture に、重なる operation を入れて見つける。

### Decision 7: 版の上がった type の古い operation があれば止める

プラグインの記録が違うとき、照合のトランザクションでログを読み、今の版より小さい版の operation か、今の schema に無い type の operation があれば、そのプラグインの形式の変化で止める。
今の版より大きい版の operation (新しすぎるもの) は止める理由にしない (作り直しで、今のコードで適用できるようになったものは applied、まだ新しすぎるものは broken のまま)。
ログの形式を変えない (索引を足すとログの形式が変わり、すべてのワークスペースが開けなくなる)。この検査と replay は、`plugin` で引けるユニーク索引 (plugin, actor, seq) を使う。

### Decision 8: message と tag は、ログの順で前の作成を残す

- message: 表 `messages` に、`post` の operation の id と `lamport` の列を足す。同じ messageId の `post` を consume するとき、
  既にある message の `post` がログの順で前なら何も書かない (版も searchable も)。後なら `RebuildRequiredError` を投げる (投稿者が変わり、既に評価した `edit` / `delete` の allow の結果が変わりうる)
- tag: 表 `tags` に同じ列を足す。既にある tag の `saveTag` がログの順で後なら、名前と色と searchable の行を置き換える。前なら何も書かない。
  tag の allow はタグの表を読まない (`attach` / `detach` は consumer がタグの有無だけを見て、どちらの `saveTag` でも有無は同じ) ので、作り直さない
- 後の重なった operation は applied (何も書かないが consume は成功した)。ignored は allow の拒否だけに使う
- user の `register` は既にログの順で先勝ちなので変えない

### Decision 9: 通知

作り直しの replay では `applied` を出さない (backlog [4]。配布の仕組みは `origin: 'local'` だけを使い、受信の `applied` は 1 件ずつのコミットの知らせで、作り直しは受信でない)。
`broken` はふつうどおり出す (失敗を知らせる)。作り直しを含む処理の呼び出しの後で、作り直したプラグインの名前を `changed` の `plugins` に入れて 1 回出す
(その呼び出しで applied になったものの名前とあわせて、重なりを除く)。作り直しで何も変わらなくても出す (表を作り直したので、読む関数は取り直す)。

### Decision 10: 古い表の捨て方

古い表は外部キーで互いを参照しうる (message の版は message を参照する)。照合のトランザクションの中で `PRAGMA defer_foreign_keys = ON` にしてから、記録の `tables` の表を `DROP TABLE` する。
プラグインをまたぐ外部キーは無いので、捨てる表の組の外から参照されない。トランザクションの終わりで外部キーの違反が残らないことを、tasks の 2.1 で先に確かめる。
確かめられなければ、表の参照の順 (`references`) で子から捨てる。

## Risks / Trade-offs

- [operation の多いワークスペースの作り直しが遅い] → 作り直しは形式の変化と届く順の食い違いでだけ起きる。replay はログを id と `lamport` だけ先に読み、本体をまとめて読む (全件を 1 度にメモリに載せない)
- [consumer が replay の中でも `RebuildRequiredError` を投げ続ける不具合] → replay の中では broken にするので、作り直しは繰り返さない
- [作り直しで画面の表示が変わる] → Decision 1 の代償。`changed` で読む関数を取り直す
- [記録が消えたまま、別の定義で開く] → 記録の無いプラグインは作り直すので、どの定義でもログから作る。止まらない代わりに、そのときの定義で作る

## Migration Plan

この change の message と tag の表の列の追加は、形式の変化として、既存のワークスペース DB を開くときに 1 回作り直す (この change 自身が作り直しの最初の利用者)。
ログ・記録の表・端末 DB の形式は変えない。戻すときは、作り直しの無いコードに戻すと、message と tag の記録が今の形式と違うので「形式の変化」で開けない。

## Open Questions

なし
