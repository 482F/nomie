# Proposal

## Why

画面の土台 (backlog の [3] の 4) の 4 つ目で最後。`message-timeline` で timeline と本文だけの投稿欄はできたが、投稿にタグを付けられず、timeline にタグも出ない。
message の `post(text, tagIds)` はタグの ID を受け取るが、画面がタグを作る・選ぶ手段が無い。

backlog の「決めた未決事項 (2026-11-14)」に、残した問題がある。タグの名前は一意でない (`tags` の `name` に一意の制約が無く、`saveTag` は毎回新しい ID を作る)。
投稿欄で名前からタグを作ると、オフラインの 2 端末が同じ名前のタグを作ったときに 2 つのタグができ、`getTagByName` と `hasTag` は片方だけを使うので、検索で片方に付けた record が漏れる。
破れている不変条件は「同じ名前は同じタグ」で、今はそれを守る仕組みがどこにも無い。

見た目は後からナンさんが変える (2026-12-15 のナンさんの言葉)。見た目は最小にし、振る舞いは composable に置く。

## What Changes

点検の後に聞いた 4 点へのナンさんの答え (2026-12-15) を入れた: 表示名を ID と別に持つ、名前の長さの上限をなくす、タグを空白で区切った文字列でなく 1 つずつの項目で扱う、前の形のタグは捨ててよい。

- **BREAKING (tag の ID の決め方)**: タグの ID を名前から決める (`tag:` + 名前。user の handle と同じ考えで、同じ名前は同じタグ)。
  - `operation.saveTag(name, color)` は、新しい ID を作らず、`tagId` を `tag:` + `name` にする。名前は規則 (下) に合わなければ throw する (手元で作るときだけ)。`saveTag` の body の形は変えない
  - tag に allow を足す: `saveTag` は `tagId` が `tag:` + `name` と等しく、`name` が規則のうち Unicode の版によらない部分 (空でない・制御文字を含まない・`#` と空白で始まらない・空白で終わらない・空白が 2 つ続かない) に合うときだけ許可する
  - `tags` の `name` に一意の制約を足す (テーブル定義が変わるので、既にあるワークスペースは開くときに tag を作り直し、前の形のタグはどの端末でも ignored になる)
  - `saveTag` の consumer は、同じ名前で別の ID の行があれば throw する (一意の制約は作り直しの引き金で、tsutil の upsert は衝突を黙って置き換えるため、同じ名前の行はこの検査で防ぐ)
  - 同じ名前の `saveTag` が 2 つ届いたら、今の「同じタグ ID の `saveTag` はログの順で前のものを残す」がそのまま働く (色はログの順で前のもの)
  - 名前の規則 (`client-core/src/plugin/builtin/tag/name.ts`): 空でない、制御文字・見えない書式の文字を含まない、空白は間に 1 つずつだけ、`#` で始まらない、画面の変換 (`normalizeTagName`。NFKC・先頭の `#` の除去・大文字と小文字を区別しない形) の結果と等しい。長さの上限は置かない。
    変換は画面の役目で、core は変換せず拒否する。規則と変換は同じファイルの 1 か所
- タグの表示名: tag に operation の type `rename(tagId, displayName)` を足す (後勝ち。user の `rename` と同じ形)。表示名は `rename` が無ければ名前。
  表示名は大文字・小文字や組み合わせの絵文字を保ち、向きを変える書式の文字と制御文字だけを除く (`normalizeTagDisplayName`)。受信の `rename` も allow で規則の一部を検査する
- tag のディレクトリに関数 `attachTagByName(tag, { name, displayName }, recordId)` を足す: 依存先面を受け取り、手元にその名前のタグが無ければ `saveTag(name, '')` と (表示名が名前と違えば) `rename` の operation を出してから `attach` を出す
  (operation の関数は schema の type と 1 対 1 なので、組み合わせは operation の関数にせず、依存元が呼ぶ関数にする)
- message の `operation.post(text, tagIds)` を `post(text, tags)` (`{ name, displayName }` の配列) にする: 名前の重なりを除き、タグごとに `attachTagByName` を続ける
- tag の core に `getTagsByRecordIds(recordIds)` を足す: 複数の record に付いているタグを 1 回で読む (timeline の表示中の件のタグをまとめて引く口)。
  返す形は (record の ID, タグ) の組の配列で、record の ID、タグの名前の順
- message の UI プラグイン:
  - 宣言に `tag` を足す (`.plugins({ message, tag })`)
  - timeline の読み直しで、描く件のタグを `getTagsByRecordIds` で一緒に読み、各件の本文の後に `#表示名` を出す
  - 投稿欄にタグを 1 つずつ確定して並べる入力を足す (Enter で確定、× で外す、送るときに打ちかけを確定)。送れたら本文とタグの両方を空にする
- ブラウザでの確認 (`browser-check.ts`) で、タグを付けて投稿し、timeline に出ることを確かめる

backlog の未決事項のうち、この change で決めること:

- タグの名前の重なりの扱い: ID を名前から導く (`tag:` + 名前) (Decision 1)
- timeline の各件のタグをまとめて引く口: tag の core の `getTagsByRecordIds` (Decision 4)

## Capabilities

### New Capabilities

なし

### Modified Capabilities

- `builtin-tag`: タグの ID は `tag:` + 名前、名前の規則、`saveTag` の allow、`tags.name` の一意の制約、表示名 (`rename`) とその規則、`attachTagByName`、`getTagsByRecordIds`、形式と収束の固定
- `builtin-message`: `post(text, tags)` (手元に無いタグは作る)
- `message-timeline`: 各件のタグの表示 (表示名)、投稿欄のタグの入力 (1 つずつ確定する)

## Impact

- コード: `client-core/src/plugin/builtin/tag/` (`index.ts`・`table.ts`・`format.json`・新規 `name.ts`・`attach-by-name.ts`)、`client-core/src/plugin/builtin/message/index.ts` (`post`)、
  `client-web/src/ui/message/` (`ui.ts`・`use-timeline.ts`・`use-post-form.ts`・`TimelineView.vue`・`TimelineItem.vue`・`PostForm.vue`)、
  `client-web/scripts/browser-check.ts`・`scripts/check-page/check-page.ts`
- 保存するデータ: 既にある operation の body のスキーマは変えない。tag に type `rename` を足す。tag のテーブル定義が変わる (`tags.name` の一意の制約と表示名の 3 列。`format.json` の `tags` が変わる)。タグの ID に入る値 (`tag:` + 名前) と、受信した `saveTag` の許可が変わる
- 既にあるワークスペース: 開くときに tag を作り直し、ランダムな ID で作ったタグの `saveTag` は ignored、そのタグへの `attach` は waiting に残る。
  画面からタグを作る口はこれまで無かった (browser-check の見本のワークスペースだけ) ので、ナンさんのワークスペースには無いとみている (未確認)
- テスト: `test/src/client-core/plugin/builtin/tag.spec.ts`・`message.spec.ts`・`fixture/tag.ts` (収束)・`convergence.json`・`format.json` の更新、
  tag を汎用の見本に使うテストの入力を規則の形に直す (`operation-sync.spec.ts`・`workspace.spec.ts`・`plugin-runtime.spec.ts`・`helper/plugin.ts` の label・`convergence.spec.ts` など)、
  `test/src/client-web/ui/message/` (`use-timeline`・`use-post-form`・timeline の DOM)、`define-ui.completion.spec.ts`
- 依存: 足さない
