# Proposal

## Why

nomie の中心は Slack のようなメッセージだが、message のプラグインがまだ無い。tag の付け外し・allow・waiting・収束のテストなど、[2] で作った仕組みは message の `post(text, tagIds)` を前提にしている。
画面 (timeline、note) と変更の通知を作る前に、それらが読む message のデータと、編集の競合の扱い (architecture.md の「note の版」) を core 側で固める。

backlog の [3]「message の縦の一本」の 1 つ目の change にあたる。

## What Changes

- ビルトインのプラグイン `message` を足す (`builtinPluginDefs` に載せる)。tag に依存し、searchable を索引として宣言する
- operation の type を 3 つ足す (どれも版 1)
  - `post`: 新しい message を作る。operation の関数 `post(text, tagIds)` は、message の ID を UUIDv7 で作り、`post` のあとに tag の `attach` を tagIds の数だけ続けて返す (1 回の operator で 1 つのトランザクション)
  - `edit`: 本文の新しい版を作る。body は元にした版の配列 `bases` を持つ。版の ID は、その版を作った operation (`post` か `edit`) の id
  - `delete`: message を論理削除する。取り消しは無く、削除が常に勝つ
- 版をすべて自分のテーブルに残し、heads (どの版の `bases` にも入っていない版) を集合から計算する。届く順によらず同じ heads になる。
  表示する版は heads のうち (`lamport`, `id`) が最も後のもので、heads が 2 つ以上なら競合とする
- 許可: `edit` と `delete` は、operation の user が message の投稿者 (`post` の user) と等しいときだけ許可する。`post` が未着なら `WaitingError` (waiting)。`post` は誰でもできる
- consume で searchable に登録し (`post`)、削除で外す (`delete`)。削除したあとの `edit` も受け付ける (論理削除)
- core に読む関数を足す: 1 件 (`getMessage`)、timeline (`getTimeline`。(`createdAt`, `id`) の順とカーソル)、版の一覧 (`getVersions`。マージの画面が共通の祖先を探すため)
- 形式の固定ファイル (`message/format.json`) と、収束のテストの fixture と固定ファイル (`message/convergence.json`) を足す

### 未決事項の決め方

backlog の [3] の進め方と未決事項を、起票の前の explore で次のように決めた (2026-11-12、ユーザーと確認)。

- [3] を 5 つの change に分け、この順に作る: 1 message プラグイン (この change) → 2 user の一覧とログイン → 3 変更の通知 → 4 画面の土台 (`defineUi`、ルーティングと URL、ログインの画面、timeline と投稿欄、thumbnail) → 5 1 件の画面 (chat / note、競合のマージ)。
  message の allow が使うのは operation の付帯情報の user (文字列か null) だけなので、user プラグインより先に作れる
- ログイン前の操作や自動の取り込みで作る operation の user: null のままにする (「人のユーザが居ない」を null で表す。予約の handle が要らない)。
  画面は、ログインするまで投稿欄を出さない (4 の change)
- ユーザ ID: 人が決める handle で確定する (handle は不変、表示名は別の項目で変えられる。2 の change)
- 他人の message の許可: 編集と削除は投稿者だけ。表示は全員に可 (architecture.md の「許可と表示の判定を分ける」の「表示は可、許可は不可」)。
  投稿者が null の message は、user が null の operation だけが編集・削除できる (等しさで比べる)
- 削除: 論理削除で、取り消しを作らない。削除が常に勝つので LWW の比較が要らない (architecture.md の「競合の解決はプラグインごとに決める」の「削除を常に優先」)
- 未読: backlog の通り、message を試用してから決める。[3] の 5 つの change には含めない
- route の細かい形: 4 の change で決める

## Capabilities

### New Capabilities

- `builtin-message`: message の投稿・編集 (版と heads、競合)・論理削除、投稿者だけが編集と削除をできる許可、tag の付与の合成、searchable への登録、timeline と 1 件と版の一覧の読み取り、形式と収束の固定

### Modified Capabilities

(なし。ビルトインのプラグインの一覧に載せることで、既存の format-lock と convergence-test の要件 (一覧のプラグインごとに固定ファイルと fixture が要る) が message にも及ぶが、要件は変わらない)

## Impact

- client-core: `plugin/builtin/message/` (`index.ts`、`table.ts`) を足し、`plugin/builtin/index.ts` の `builtinPluginDefs` に載せる
- 固定ファイル: `plugin/builtin/message/format.json` と `plugin/builtin/message/convergence.json` (どちらも `UPDATE_FORMAT=1 pnpm run test` で作る)
- test: `test/src/client-core/plugin/builtin/message.spec.ts` と、fixture `test/src/client-core/plugin/builtin/fixture/message.ts` (`fixture/index.ts` に載せる)
- client-web: `builtinPluginDefs` を読み込むので message も読み込まれる。画面は変えない (4 の change)
- document: `backlog.md` の [3]、`architecture.md` の「ユーザとログイン」「許可と表示の判定を分ける」「削除は論理削除のみ」「競合の解決はプラグインごとに決める」「note の版」の状態
- ログの形式・コアの形式・同期の振る舞いは変わらない。tag・searchable・tsutil・pinipi は変えない
