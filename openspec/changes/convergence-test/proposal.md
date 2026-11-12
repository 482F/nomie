# Proposal

## Why

operation は届いた順に適用し、並べ替えない (architecture.md の「順序」)。そのため、各プラグインの consume は届く順・waiting からの再試行・ログの順の replay
(「テーブルは作り直す」の前提) によらず、同じ結果にならなければならない。
今これを確かめているのは tag の手書きのテスト 1 つだけである。プラグインごとに順を組み立てるのは手間がかかり、組み立てた順にしか効かない。
また、次の 3 つは今の仕組みでは見つからない。

- 参照先が未着のときに `WaitingError` ではなく普通の例外を投げる誤用 (受信では再試行されず、broken のまま残る)
- consume が持ち出した関数で他のプラグインの表を読むこと (「プラグインの 3 つの面」の「わざと持ち出すことは防げないが、収束のテストで見つかる」)
- テーブル定義も版も変えずに consume の処理だけを変えること (作り直しが走らず、手元の表と新しい意味がずれる)

backlog の [2]「プラグインの面と派生データの書き口」の 5 つ目 (最後) の change にあたる。1〜4 (`plugin-faces`、`derived-index-writer`、`consume-result`、`tag-attach`) は作成済み。

## What Changes

- テストの helper に、収束のテストを足す (`test/src/helper/convergence.ts`)。
  - fixture: プラグインごとに、2 つの端末 (a, b) の公開面で operator を呼ぶ手順を書く。端末ごとに user を切り替えられ、`sync()` で互いに足りない operation を渡せる
  - fixture を実行している間だけ、乱数と時刻 (`crypto.randomUUID`、`crypto.getRandomValues`、`Math.random`、`Date`) を seed 付きの決定的なものに差し替え、actor も固定する。
    同じ fixture からは毎回同じ operation ができる
  - できた operation を、新しい端末に次の順で受信させる: ログの順 (`lamport`, `id`) の replay、ログの逆順を 1 件ずつ、固定の seed から作ったランダムな順列とランダムな受信の区切り (既定で 8 通り。環境変数で seed と回数を変えられる)。
    これに加えて、プラグインごとの replay (そのプラグインの operation だけをログの順で受信させる) を行う。fixture を実行した 2 端末も比べる対象に含める
  - すべての端末で、各 operation の状態が applied か ignored であること (waiting と broken が残らないこと。`retryUnapplied` は呼ばない)、
    状態がログの順の replay と同じであること、テーブルの dump がログの順の replay と同じであることを求める。違反は、順の名前、operation、テーブルを添えた一覧で返す
- ビルトインのプラグインのスナップショット (収束の固定ファイル) を足す。
  プラグインの定義の隣の `convergence.json` に、そのプラグインの operation と、それをプラグインごとに replay したときの状態と dump、固定したときのテーブル定義と版の記録を残す。
  - 固定ファイルの operation を今のコードで replay した結果が固定と違い、しかもテーブル定義と版の記録が今と同じなら、更新用の実行でも書かずに失敗する
    (テーブルを変えずに consume の処理だけを変えたことの検出)
  - それ以外の差 (fixture の変更、テーブル定義か版の変更) は「固定が古い」として失敗し、更新用の実行 (`UPDATE_FORMAT=1 pnpm run test`。形式の固定と同じ) で書き直す
- ビルトインのプラグインの一覧の名前ごとに fixture を求める。fixture の無いプラグインは型エラーになり、実行時にも失敗する。
  固定ファイルがあって一覧に無いプラグインも失敗する。索引の提供者は operation を持たないので、fixture も固定ファイルも持たない
- tag の fixture と固定ファイルを作る。tag.spec.ts の手書きの収束のテスト (「同じ組の付け外しは、届く順によらず同じ tagRecords に収束する」) を消す
- helper 自体のテストを足す: 誤用 (普通の例外を投げる、consume で乱数を使う、consume が他のプラグインの表を読む) をそれぞれ違反として見つけること、
  スナップショットの規則、テスト用のプラグイン (item、label) をスナップショットなしで通すこと

### 未決事項の決め方

backlog の [2] の 5 と architecture.md の「収束のテスト」の方針 (fixture から operation を作り、別々のシャッフルで端末に配って dump を比べる / ログの順の replay をスナップショットと比べる /
fixture の無いプラグインは落とす / スナップショットが変わったらテーブル定義か版が変わっていることを求める) は、そのまま採る。
この change の起票時に次を決めた (2026-11-12、ユーザーと確認)。

- fixture の形: 2 つの端末 a, b と、互いに足りない分をすべて渡す `sync()` を受け取る関数にする。同じ lamport の並行な操作は 2 端末で作れる。
  端末の数を宣言して片方向に渡す形は採らない ([3] の版のマージで要るとわかったら足す)
- 決定性: fixture の実行中だけ乱数と時刻を差し替える。最初に作った operation を固定の入力にする案は、fixture の変更を UUID を伏せた形の比較でしか見分けられないので採らない。
  ID の生成元を DI で入れる案は、tag の operation と uuidv7 の呼び出し元に広がるので、この change では採らない
- 届ける順の乱数: 固定の seed にする (CI で決定的にするため)。環境変数で seed と回数を変えて探せる
- waiting の誤用の検出: 配り終えたあとで waiting と broken が残っていることを違反にする (dump の食い違いを待つより、原因の operation とエラーが分かる)
- 範囲に含めるもの: プラグインごとの replay、誤用を見つけることのテスト、tag の手書きのテストの削除、テスト用のプラグインを通すこと
- スナップショットに残す範囲: そのプラグインの表と、索引の提供者の表のうち `source` がそのプラグインの行だけにする (依存先の表は比べるが、固定はそのプラグインの固定ファイルに任せる)。
  テーブル定義の記録には、宣言した索引の提供者のテーブル定義も含める (提供者の表を変えたら、索引を書く全プラグインを作り直すため)

## Capabilities

### New Capabilities

- `convergence-test`: プラグインの fixture から operation を作り、届く順・waiting からの再試行・replay によらず同じ状態と dump になることを確かめる検査と、ビルトインのプラグインのスナップショットの規則

### Modified Capabilities

(なし。builtin-tag の「届く順によらない収束」の要件は変わらず、確かめる場所が手書きのテストから tag の fixture に移るだけ)

## Impact

- test: `test/src/helper/convergence.ts` (fixture の定義、決定的な生成、届ける順、比較、スナップショット) と `test/src/helper/convergence.spec.ts` (helper 自体のテスト)、
  `test/src/client-core/plugin/builtin/convergence.spec.ts` (ビルトインのプラグインの検査) と `test/src/client-core/plugin/builtin/fixture/` (tag の fixture と一覧)、
  `test/src/helper/plugin.ts` (誤用を試すテスト用のプラグイン)、`test/src/client-core/plugin/builtin/tag.spec.ts` (手書きの収束のテストを消す)
- 固定ファイル: `client-core/src/plugin/builtin/tag/convergence.json` を足す
- client-core のコードは変えない (プラグイン・runtime・ログの振る舞いは変わらない)。client-web、pinipi、tsutil も変えない
- document: `backlog.md` の [2] の 5、`architecture.md` の「収束のテスト」「テーブルは作り直す」「consume の失敗の扱い」「プラグインは信頼するコードとし、規約は仕組みで守る」「プラグインの 3 つの面」の状態、
  CLAUDE.md の test の説明
