# Design

## ユーザーが判断する点

1. **タグの ID をタグの名前そのものにする** (Decision 1)。戻せない判断。タグの ID は `saveTag`・`attach`・`detach` の body と `tagRecords` に残る。
   - 守りたいこと: 同じ名前は同じタグ。オフラインの 2 端末が同じ名前のタグを作っても、1 つのタグになる (今は 2 つでき、検索で片方に付けた record が漏れる)
   - 案 A (勧める): ID を名前そのものにする。同じ名前の `saveTag` は同じ ID になり、今の「同じ ID の `saveTag` はログの順で前のものを残す」がそのまま重なりを解く。
     読む側はどこも名前の重なりを気にしなくてよい (重なりが起きない)。
     失うもの: タグの名前を変えられない (名前を変えると別のタグになる)。名前を変えたくなったら、表示名を別の項目にする (user の `rename` と同じ形) か、別名 (`tagAliases`) で足す。
     色は、同じ名前を最初に作った (ログの順で前の) `saveTag` のものになる
   - 案 B: ID はランダムのまま、読むときに同じ名前のタグをまとめる (`hasTag` は同じ名前のすべてのタグを集め、投稿欄は同じ名前のうちログの順で最も前のタグを使い、無ければ作る)。
     名前を変えられる (1 つのタグの名前を変えると、重なっていた組が分かれる)。重なりは残り続け、タグを読むすべての場所 (検索・表示・別名・親子・後の channel) が名前でまとめることを守る必要がある (守る仕組みは置けない)。
     色は重なったタグごとに違いうる
   - 勧める理由: 「同じ名前は同じタグ」を、読む側の約束でなく ID の決め方で守れる (`../CLAUDE.md` の「同じ種類の間違いを起こせなくする案」)。名前を変える要件は今は無い
2. **タグの名前の規則** (Decision 2)。戻せない判断 (どの名前が同じタグになるかが ID に残る)。
   空でない、64 文字以下、空白と制御文字を含まない、`#` で始まらない、NFKC で正規化して小文字にした形と等しい。
   core は規則に合わない名前を拒否し (手元で作るときだけ)、画面が入力を規則の形に変える (`Todo` → `todo`、全角の `ｔｏｄｏ` → `todo`、`#todo` → `todo`)。
   - 勧める案: 大文字と小文字を区別しない (小文字にする)。`Todo` と `todo` が別のタグになると、名前の重なりと同じ種類の漏れが起きる。
     失うもの: 表示も小文字になる (`iPhone` は `iphone` と出る)。日本語の名前には効かない
   - 比べた案: 大文字と小文字を区別する (入力のまま。NFKC だけ)。表示は入力のままになるが、`Todo` と `todo` は別のタグ
3. **投稿欄でのタグの入れ方** (Decision 5)。戻せる (保存するのはタグの付け外しの operation だけで、入れ方は残らない)。
   - 勧める案: 本文と別の入力欄に、空白で区切って名前を入れる (先頭の `#` は除く)。本文はそのまま残り、後で本文を編集してもタグは変わらない
   - 比べた案: 本文の中の `#名前` を拾う (Twitter のように)。手数は少ないが、本文の編集とタグの付け外しを揃える決まり (編集で `#` を消したら外すか) が要る。1 件の画面 ([3] の 5) の編集と一緒に決めることになる
   - 送れたら、本文とタグの両方を空にする (前の投稿のタグを気づかずに付け続けないように)。投稿のたびに同じタグを付ける形は、channel プラグイン ([5] の後) の「投稿時に付けるタグ」で作る
4. **確かめていない前提**: NFKC と小文字への変換は JavaScript の実装 (Unicode の版) で結果が違いうる。違う端末が同じ入力から違う名前を作ると、その文字についてだけ 2 つのタグができる。
   収束は崩れない (受信した `saveTag` は名前の規則を検査せず、ID と名前の文字列の等しさだけを比べるので、判定は端末によらない)。node と chromium で、試した入力の結果が同じことだけを確かめる (tasks 0.1)

戻せる判断の一覧: 手元に無いタグを投稿で作るときの色 (空文字列。画面は色無しで描く)、timeline でのタグの位置 (本文の後に `#名前`)、
タグの候補の補完を作らないこと、タグを押して絞り込む動作を作らないこと (検索は [5])、`getTagsByRecordIds` の返す形

## Context

- tag (`client-core/src/plugin/builtin/tag/index.ts`): `saveTag(name, color)` は `crypto.randomUUID()` で新しいタグ ID を作る。`tags` の `name` に一意の制約は無い。
  同じ ID の `saveTag` が重なったら、ログの順で前のものを残す (change `table-rebuild`)。`getTagByName` と `hasTag` は `fetchTagByName` (同じ名前の先頭の 1 行) を使う。
  allow は無い。`attach` と `detach` は、タグが未着なら consumer が `WaitingError` を投げる (手元の operator では reject)
- message の `operation.post(text, tagIds)` は、`post` の後に tagIds の順で tag の `attach` を続ける。手元に無いタグの ID なら `attach` の consume が reject する
- user の handle (architecture.md の「ユーザ」): ID は人が決める handle で、同じ handle は同じ人として併合する。handle の規則は手元で作るときだけ検査し、受信した operation では検査しない。
  大文字を小文字にするなどの変換はせずに拒否し、変換は画面の役目
- message の UI プラグイン (`client-web/src/ui/message/`): 宣言は `.plugins({ message })`。timeline の読み直しは `useTimeline` の `useWatch` の 1 か所 (追従と止めた形の 2 つの読み方)。
  投稿欄の手順は `usePostForm(send)`、見た目は `PostForm.vue`
- 1 つの文に渡せる値の数は tsutil の 32766 まで。timeline の表示は 500 件まで
- 見た目は後からナンさんが変える (2026-12-15)。この change の見た目は仮のもの

## Goals / Non-Goals

Goals:

- 同じ名前のタグが 1 つになること (オフラインの端末どうしでも)
- 投稿欄でタグを付けて投稿できること (手元に無いタグは投稿と一緒に作る)
- timeline の各件に付いたタグを、表示中の件の分まとめて読み、各件に出すこと

Non-Goals:

- タグの名前・色の変更、別名と親子関係の operation、タグの一覧と管理の画面
- タグの候補の補完 (入力中に既にあるタグを出す)
- タグを押して、そのタグの付いた件に絞り込むこと (検索の画面と実行器は [5])
- 投稿の後でタグを付け外すこと (1 件の画面 ([3] の 5))
- channel の「投稿時に付けるタグ」([5] の後)
- `hasTag` の引数の変換 (検索の実行器が `#名前` を規則の形に変えてから渡す。[5])

## Decisions

### Decision 1: タグの ID は名前そのもの

- `operation.saveTag(name, color)` は、名前が規則 (Decision 2) に合わなければ throw し、合えば `{ tagId: name, name, color }` の `saveTag` を 1 つ返す。新しい ID は作らない。
- tag に allow を足す: `saveTag` は body の `tagId` と `name` が等しいときだけ許可する。`attach` と `detach` には allow を置かない (今と同じ)。
  - 受信した `saveTag` で等しくないもの (この change の前に作ったランダムな ID のタグ、壊れた ally) は ignored になる。そのタグへの `attach` は、タグが届かないので waiting に残る
  - 名前の規則は allow で検査しない。規則は NFKC と小文字の変換に頼り、JavaScript の実装 (Unicode の版) で結果が違いうる。allow の判定が端末で分かれると収束しないので、端末によらない文字列の等しさだけを比べる (handle と同じく、受信した値の規則を検査しない)
- 同じ名前の `saveTag` が重なったら、今の consumer のまま、ログの順で前のもの (名前と色) を残す。名前は ID と等しいので、残るのは色の違いだけである。
- `getTagByName(name)` は ID で引く (`fetchTagById(name)`)。`fetchTagByName` は消す。`hasTag` も、名前の一致を ID で引き、別名の一致は今のまま (`fetchTagByAlias`)。
- `tags` の `name` 列は残す (テーブル定義を変えない。ID と同じ値が入る)。`format.json` は変わらない。
- 撤回で変わる範囲: `saveTag` の operation の関数と allow (tag の index.ts の 2 か所)。撤回しても、この change の間に作ったタグの ID は名前のまま残る (戻せない部分)
- 守る仕組み: allow (等しくない `saveTag` を ignored にする。tag.spec と収束の fixture の偽造で確かめる)、operation の関数の throw (規則に合わない名前を作らない)
- 前提: ワークスペースにランダムな ID のタグは無い (画面からタグを作る口がこれまで無く、確認用のページ `check-page.ts` の `saveTags` だけが作った)。確かめていない。
  あれば、作り直しのときに ignored になる (作り直しは形式が変わったときだけ起きるので、それまではランダムな ID のタグがそのまま残り、`getTagByName` で引けない)。公開前でワークスペースは捨てられるので、手当てはしない
- 考え直す条件: タグの名前を変えたくなったとき (表示名か別名で足す)

### Decision 2: 名前の規則と、規則の形に変える関数

`client-core/src/plugin/builtin/tag/name.ts`:

- `normalizeTagName(input)`: 前後の空白を除き、先頭の `#` を (続くだけ) 除き、`normalize('NFKC')` → `toLowerCase()` → `normalize('NFKC')` にする (小文字にしたあとで合成の形が崩れる文字があるため、もう一度正規化する)
- `isValidTagName(name)`: 空でない、64 文字 (コードポイント) 以下、空白 (`\s`) と制御文字 (`\p{Cc}`) を含まない、`#` で始まらない、`normalizeTagName(name) === name`
- `tagIdOf(name)`: 規則の形の名前をタグ ID の型にする (`tags.columns.id.as(name)`)。規則に合わなければ throw
- tag の operation の関数 (`saveTag` と Decision 3 の `attachByName`) が `tagIdOf` を通す。画面の入力欄は `normalizeTagName` で変え、`isValidTagName` で確かめる (どちらも client-core の同じファイルを import する。規則の定義は 1 か所)
- 64 文字の上限: 表示と URL の検索条件 (`#名前`) に置ける長さ。根拠のある数ではない (戻せない。上限を上げるのは後からできるが、下げると作れたタグが作れなくなる)
- 空白を含めないのは、入力欄の区切りと、検索の `#名前` の区切りに空白を使うため。`#` で始めないのは、`#` を検索でタグを表す印にするため
- 守る仕組み: `name.spec.ts` (規則の各項目と、`normalizeTagName` の結果が規則に合うこと)。規則の形を 2 回変えても変わらないこと (冪等) を、日本語・全角・大文字・`İ`・`ẞ` の入力で確かめる

### Decision 3: 投稿で手元に無いタグを作る (`attachByName` と `post(text, tagNames)`)

- tag の operation の関数 `attachByName(name, recordId)`: `tagIdOf(name)` のタグが手元に無ければ `saveTag(name, '')` の operation を返し、続けて `attach(tagId, recordId)` を返す。手元にあれば `attach` だけ。
  - 手元に無いだけで、他の端末が先に作っていることはある。その `saveTag` が届けば、ログの順で前の方の色が残る (Decision 1)
- message の `operation.post(text, tagNames)`: `post` の operation の後に、重なりを除いた名前ごとに tag の `attachByName(name, messageId)` を続ける。名前が規則に合わなければ `tagIdOf` が throw し、何も記録しない
  - 1 回の operator の中で、`saveTag` の consume が `attach` の consume より先に済む (operation を並べた順に consume する) ことに頼る。tasks 1.2 のテストで確かめる
  - 引数を tagIds から tagNames に変えるのは、画面が持っているのは名前で、ID は名前から決まるため。operation の形式は変わらない (引数は保存されない)
- 色: 投稿で作るタグの色は空文字列 (「色が無い」)。色を選ぶ画面は無い
- 守る仕組み: message.spec (手元に無いタグを付けた投稿がタグを作って付ける、規則に合わない名前で reject して何も残らない、同じ名前を 2 回渡しても `attach` は 1 つ)

### Decision 4: 表示中の件のタグをまとめて引く (`getTagsByRecordIds`)

- tag の core `getTagsByRecordIds(recordIds)`: 渡した record に付いているタグ (外した組は含めない) を、(record の ID, タグ) の組の配列で返す。順は record の ID、タグの名前。
  record の ID が空の配列なら空の配列。1 回の文で読む (`IN`)。渡せる数は 1 つの文の値の上限 (32766) まで (超えると tsutil が throw する。timeline は 500 件まで)
  - 返す形を Map にしないのは、core の戻り値は JSON の値に限るため。組の配列にするのは、record ごとの入れ子にするより、型が `Tag` に `recordId` を足すだけで済むため
  - message の core に混ぜない (message の `MessageView` にタグを持たせない) のは、type の混ざる一覧 ([5]) で、record の type によらず同じ口で引くため
    (architecture.md の「任意の record に使える汎用的な機能」の `decorate(recordIds)` と同じ向き)
- timeline (`useTimeline`) は、描く件を読んだ後で同じ読む関数の中で `tag.core.getTagsByRecordIds` を呼び、`TimelinePage` に `tags` (message の ID → タグの配列) を持たせる。
  読む関数がタグも読むので、`watch` はタグの変化 (他の端末の付け外し) でも読み直す (追跡は宣言した組の core で行う。宣言に `tag` を足す)
- 守る仕組み: tag.spec (複数の record、外した組を含めない、空の配列)、use-timeline のテスト (他の端末の `attach` で表示中の件のタグが変わる)

### Decision 5: 画面

- 宣言 `ui.ts`: `.plugins({ message: messagePluginDef, tag: tagPluginDef })`
- `TimelineItem.vue`: props に `tags` を足し、本文の後に `#名前` を並べる (`.tags`)。色は使わない (仮の見た目)
- 投稿欄: `usePostForm(send)` の `send` を `(text, tagNames) => Promise<void>` にし、タグの入力 (`tagText`) を持つ。
  - 入力を空白で区切り、各語を `normalizeTagName` で変え、空になった語を除き、重なりを除く。`isValidTagName` に合わない語があれば、それを理由に出して送れない (`canSend` が false)
  - 送れたら本文とタグの入力の両方を空にし、失敗したら両方を残す
  - `PostForm.vue` に入力欄 (`name="tags"`) を足す。Ctrl/Cmd+Enter は本文の欄でもタグの欄でも送る。
    タグの欄の Enter だけは、form の既定 (送る) を止めて何もしない (本文の欄と同じく Enter だけでは送らない)
- 守る仕組み: use-post-form のテスト (区切り・`#` の除去・変換・重なり・規則に合わない語・送れた後に空になる)、timeline の DOM のテスト (タグを付けて投稿すると、件にタグが出る。別の端末の付け外しが反映される)

## Risks / Trade-offs

- タグの名前を変えられない → 表示名か別名を後で足す (考え直す条件に書く)
- 色はログの順で前の `saveTag` のもの。投稿で作ったタグ (色が空) が先なら、後から別の端末が色を付けて作っても色は空のまま → 色を変える operation を、色を選ぶ画面と一緒に作る (この change では作らない)
- NFKC と小文字の変換の違い (ユーザーが判断する点の 4)
- タグの読み取りが timeline の読み直しに 1 回増える → browser-check の計測 (1,000 件のワークスペースの読み直し) を取り直して記録する

## Migration Plan

保存の形式は変わらないので、作り直しは起きない。ランダムな ID のタグがあるワークスペースは、そのタグが `getTagByName` で引けなくなる (公開前なので手当てしない。Decision 1 の前提)。

## Open Questions

なし (ユーザーが判断する点の 1〜3 の答えを待つ)
