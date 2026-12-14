# Proposal

## Why

受信した operation は届いた順に 1 件ずつ consume し、allow の結果 (applied / ignored) は確定で、後から届いた operation で評価し直さない (spec `operation-log`)。
そのため、allow が読む状態が届く順で変わると、同じ operation の集合を持つ端末どうしで状態が食い違う。今の message では、同じ messageId の `post` が 2 つ届くと、
`saveMessage` (upsert) が届く順で投稿者を上書きし、`edit` / `delete` の allow の結果も端末ごとに変わる (fixture に、別のユーザが同じ messageId で `post` を偽造して `delete` する手順を足すと、message の収束のテストが落ちることを確かめた)。
messageId は UUIDv7 で作るので、ふつうの操作では起きず、不正な ally か不具合のときに起きる。

また、プラグインと索引の提供者の形式 (type の版・body のスキーマ・テーブル定義・宣言した提供者) が変わると、ワークスペースを「形式の変化」で開けない (spec `db-format`)。
形式の変化はコードの更新から来るので、更新したどの端末も開けず、type を 1 つ足すだけで、すべての端末のすべてのワークスペースを捨てることになる。
architecture.md の「テーブルは作り直す」(ログから replay する) は未実装で、backlog の「次に作る順」の 3 がこの 2 つを扱う。

2026-12-14 にユーザーが、同じ ID を作る operation は、(`lamport`, `id`) の小さい方を残し、届く順で食い違うときはそのプラグインをログから作り直す案 (案 2) を選んだ。
この change で、テーブルの作り直しを作り、形式の違いのうちプラグインと提供者の違いは作り直しで直し、allow が読んでよいものの規則を spec に書く。

## What Changes

- **テーブルの作り直し** (新しい capability `table-rebuild`): プラグインのテーブルを捨てて作り直し、そのプラグインの operation をすべてログの順 (`lamport`, `id`) で consume し直し、状態を一から求め直す。
  作り直しの間は `applied` を出さず、終わったら作り直したプラグインの名前で `changed` を 1 回出す。
  作り直しを始めるときに形式の記録を「作り直しの途中」の印に書き換え、終わったら今の形式を書くので、途中で止まっても次に開くときに作り直す
- **開くときの作り直し**: 形式の照合で、プラグインの記録が今の形式と違うとき (途中の印を含む) と、索引の提供者の記録が違うとき
  (その提供者を宣言したプラグインをすべて) は、止めずに作り直す。作り直しはワークスペースを開く処理の中で行い、その時間は端末の層の用意を待たせる
- 次の場合はこれまでどおり開かない: 内部の持ち主の違い、持ち主が減った、記録の無いプラグインの operation がログにある、
  記録が違うプラグインで、版の上がった type の古い版の operation か、記録にあって今は無い type の operation がログにある (upcaster が無いので、作り直すと broken になるため。backlog [1])
- **実行時の作り直し**: consumer が新しい例外 `RebuildRequiredError` を投げると、その operation の consume を取り消し、同じ排他の中でそのプラグインを作り直す
- **allow の規則** (spec `operation-permission`): allow が読んでよいのは、operation 自身と、一度書いたら変わらない事実だけ。その事実を、ログの順で前にある operation が後から届いて書き換えるなら、consumer は `RebuildRequiredError` を投げる
- **message**: 同じ messageId の `post` は、ログの順で前のものを残す。後のものは何も書かない。前のものが後から届いたら `RebuildRequiredError` を投げる。message の表に `post` の operation の id と `lamport` の列を足す
- **tag**: 同じ tagId の `saveTag` は、ログの順で前のものを残す (allow が tags を読まないので、作り直さずに置き換える)。tags の表に同じ列を足す
- 列を足すので message と tag の形式が変わる。既存のワークスペース DB は、この change の作り直しで開ける (捨てなくてよい)
- **BREAKING (戻せない)**: この change の後で作り直しの無いコードに戻すと、message と tag の記録が違うので、すべてのワークスペースが開けない
- message と tag の収束のテストの fixture に、同じ ID の operation を偽造する手順を足す

## Capabilities

### New Capabilities

- `table-rebuild`: テーブルの作り直しの条件、手順、途中で止まったとき、通知、実行時の作り直し

### Modified Capabilities

- `db-format`: プラグインと提供者の違いは開かずに止めるのでなく作り直す。止める条件を絞り、古い版の operation の条件を足す
- `operation-permission`: allow が読んでよいものの規則を足す
- `builtin-message`: 同じ messageId の `post` の扱い、fixture
- `builtin-tag`: 同じ tagId の `saveTag` の扱い
- `web-host`: 形式の記録が違うワークスペース DB を開き直すシナリオを、ログの記録 (止まる) とプラグインの記録 (作り直して開く) に分ける
- `change-notification`: 作り直しを含む呼び出しの `changed` と、作り直しで `applied` を出さないこと
- `operation-log`: `RebuildRequiredError` による作り直し、ignored を作り直しでは consume し直すこと、作り直しで `applied` を出さないこと

## Impact

- コード: `client-core/src/db-format.ts` (照合が作り直す組を返す)・`plugin-manager.ts` (表の作り直しと、作り直しを待つ組)・`plugin-runtime.ts` (replay と実行時の作り直し)・
  `operation-log.ts` (プラグインの operation をログの順に読む)・`plugin/definer/index.ts` (`RebuildRequiredError`)・message と tag のプラグイン・`client-web/scripts/browser-check.ts`
- API: `RebuildRequiredError` を export する (プラグインを書く人が使う)
- 保存するデータ: message と tag の表に列が増える。既存のワークスペース DB は開くときに 1 回作り直す
- テスト用の item プラグイン (`test/src/helper/plugin.ts`) の `addItem` を allow の規則に合わせる
- テスト: `db-format.spec.ts` と `plugin-manager.spec.ts` の、プラグインの形式の違いで開かないことを確かめるテストを、作り直しを確かめる形に直す
