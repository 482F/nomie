# Proposal

## Why

画面の土台 (backlog の [3] の 4) の 4 つ目で最後。`message-timeline` で timeline と本文だけの投稿欄はできたが、投稿にタグを付けられず、timeline にタグも出ない。
message の `post(text, tagIds)` はタグの ID を受け取るが、画面がタグを作る・選ぶ手段が無い。

backlog の「決めた未決事項 (2026-11-14)」に、残した問題がある。タグの名前は一意でない (`tags` の `name` に一意の制約が無く、`saveTag` は毎回新しい ID を作る)。
投稿欄で名前からタグを作ると、オフラインの 2 端末が同じ名前のタグを作ったときに 2 つのタグができ、`getTagByName` と `hasTag` は片方だけを使うので、検索で片方に付けた record が漏れる。
破れている不変条件は「同じ名前は同じタグ」で、今はそれを守る仕組みがどこにも無い。

見た目は後からナンさんが変える (2026-12-15 のナンさんの言葉)。見た目は最小にし、振る舞いは composable に置く。

## What Changes

- **BREAKING (tag の ID の決め方)**: タグの ID をタグの名前そのものにする (user の handle と同じ考え。同じ名前は同じタグ)。
  - `operation.saveTag(name, color)` は、新しい ID を作らず、`tagId` を `name` にする。名前は規則 (下) に合わなければ throw する (手元で作るときだけ)
  - tag に allow を足す: `saveTag` は `tagId` と `name` が等しいときだけ許可する (受信したものは等しくなければ ignored)。比べるのは文字列の等しさだけで、名前の規則は受信では検査しない (handle と同じ)
  - 同じ名前の `saveTag` が 2 つ届いたら、今の「同じタグ ID の `saveTag` はログの順で前のものを残す」がそのまま働く (色はログの順で前のもの)
  - 名前の規則 (`client-core/src/plugin/builtin/tag/name.ts`): 空でない、64 文字以下、空白と制御文字を含まない、`#` で始まらない、NFKC で正規化して小文字にした形と等しい。
    画面が入力を規則の形に変える関数 (`normalizeTagName`) も同じ場所に置く (変換は画面の役目。core は変換せず拒否する)
- tag の operation の関数に `attachByName(name, recordId)` を足す: 手元にその名前のタグが無ければ `saveTag(name, '')` の operation を出してから `attach` を出す
- message の `operation.post(text, tagIds)` を `post(text, tagNames)` にする: 名前の重なりを除き、名前ごとに tag の `attachByName` を続ける (手元に無いタグは作る。規則に合わない名前は reject)
- tag の core に `getTagsByRecordIds(recordIds)` を足す: 複数の record に付いているタグを 1 回で読む (timeline の表示中の件のタグをまとめて引く口)。
  返す形は (record の ID, タグ) の組の配列で、record の ID、タグの名前の順
- message の UI プラグイン:
  - 宣言に `tag` を足す (`.plugins({ message, tag })`)
  - timeline の読み直しで、描く件のタグを `getTagsByRecordIds` で一緒に読み、各件の本文の後に `#名前` を出す
  - 投稿欄にタグの入力欄を足す (空白で区切った名前。先頭の `#` は除く。`normalizeTagName` で規則の形にし、規則に合わないものがあれば送れずに理由を出す)。送れたら本文とタグの両方を空にする
- ブラウザでの確認 (`browser-check.ts`) で、タグを付けて投稿し、timeline に出ることを確かめる

backlog の未決事項のうち、この change で決めること:

- タグの名前の重なりの扱い: ID を名前から導く (名前そのものを ID にする) (Decision 1)
- timeline の各件のタグをまとめて引く口: tag の core の `getTagsByRecordIds` (Decision 4)

## Capabilities

### New Capabilities

なし

### Modified Capabilities

- `builtin-tag`: タグの ID は名前、名前の規則、`saveTag` の allow、`attachByName`、`getTagsByRecordIds`
- `builtin-message`: `post(text, tagNames)` (手元に無いタグは作る)
- `message-timeline`: 各件のタグの表示、投稿欄のタグの入力

## Impact

- コード: `client-core/src/plugin/builtin/tag/` (`index.ts`・新規 `name.ts`)、`client-core/src/plugin/builtin/message/index.ts` (`post`)、
  `client-web/src/ui/message/` (`ui.ts`・`use-timeline.ts`・`use-post-form.ts`・`TimelineView.vue`・`TimelineItem.vue`・`PostForm.vue`)、
  `client-web/scripts/browser-check.ts`・`scripts/check-page/check-page.ts`
- 保存するデータ: operation の形式 (body のスキーマ) とテーブル定義は変えない (`format.json` は変わらない)。変わるのは、タグの ID に入る値 (名前) と、受信した `saveTag` の許可
- 既にあるワークスペース: ランダムな ID で作ったタグの `saveTag` は、作り直し (replay) のときに allow で ignored になり、そのタグへの `attach` は waiting に残る。
  画面からタグを作る口はこれまで無かった (確認用のページの `saveTags` だけ) ので、ナンさんのワークスペースには無いとみている (未確認)
- テスト: `test/src/client-core/plugin/builtin/tag.spec.ts`・`message.spec.ts`・`fixture/tag.ts` (収束)・`convergence.json` の更新、
  `test/src/client-web/ui/message/` (`use-timeline`・`use-post-form`・timeline の DOM)、`define-ui.completion.spec.ts`
- 依存: 足さない
