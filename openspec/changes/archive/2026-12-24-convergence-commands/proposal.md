# Proposal

## Why

収束のテストの入力は、プラグインごとの手書きの fixture 1 本だけで、fixture に無い操作の重なりは確かめられない
(backlog の「守る仕組みの監査」の 4 と「許可 (allow) の規則と収束のテスト」の最後の項目)。
次に、プラグインの作り直し (ログの replay) の中身を速くするために変える。その前に、結果が崩れたら落ちるようにしておく。

手書きの fixture が実際に見逃すことを、変異を入れて確かめた (2026-12-24)。次の 3 つは、手書きの fixture の検査では通る。

- message の `edit` が、本文の索引に、表示する版でなく自分の本文を書く
- 作り直しの replay の後で、waiting の周を繰り返さない
- 作り直しの区切りの計算を誤り、プラグインの operation が 1 件だけのときに replay しない

## What Changes

- プラグインごとに commands (今の状態を読んで、ランダムな操作を 1 つ行う関数の一覧) を書き、3 つの端末で seed から決まる順に行って、
  できた operation を今と同じ届ける順で確かめる検査 (`checkGeneratedConvergence`) を足す
- 届ける順に、プラグインをすべて作り直した端末 (`rebuild`) を足す。手書きの fixture の検査にも効く
- 手書きの fixture の書き方と固定ファイルは変えない

## backlog の案との違い

backlog の案 (形・seed の扱い・確かめ方) を採り、次を足した。理由は design.md。

- 片方向の同期で、送り手のログの一部だけを送ることがある
- 偽造した operation の `lamport` を、最大値の次だけでなく、それより前のランダムな値にもする
- 途中の状態の端末や、一部だけを受信した端末で、プラグインを作り直す
- 落ちた列を、違反の出る最も少ない手順に縮めてから出す
- 既定の列が、すべての type を実際に含むことのテスト

未決事項は無かった。

## Capabilities

### New Capabilities

(なし)

### Modified Capabilities

- `convergence-test`: 操作の列の自動生成、落ちた列の報告、ビルトインの commands を足す。届ける順に作り直しを足す

## Impact

- `test/src/helper/convergence.ts` (端末の組と片方向の送りの上に直す)、`test/src/helper/generated-convergence.ts` (新規)
- `test/src/client-core/plugin/builtin/commands/`、`generated-convergence.spec.ts` (新規)
- client-core・client-web・operation の形式・表は変わらない
