# Design

## ユーザーが判断する点

1. **タグの ID を名前から決める (`tag:` + 名前)** (Decision 1)。戻せない判断。タグの ID は `saveTag`・`attach`・`detach` の body と `tagRecords` に残る。
   - 守りたいこと: 同じ名前は同じタグ。オフラインの 2 端末が同じ名前のタグを作っても、1 つのタグになる (今は 2 つでき、検索で片方に付けた record が漏れる)
   - 案 A (勧める): ID を `tag:` + 名前にする。同じ名前の `saveTag` は同じ ID になり、今の「同じ ID の `saveTag` はログの順で前のものを残す」がそのまま重なりを解く。
     読む側はどこも名前の重なりを気にしなくてよい (重なりが起きない)。
     失うもの: タグの名前を変えられない (名前を変えると別のタグになる)。名前を変えたくなったら、表示名を別の項目にする (user の `rename` と同じ形) か、別名 (`tagAliases`) で足す
   - 案 B: ID はランダムのまま、読むときに同じ名前のタグをまとめる (`hasTag` は同じ名前のすべてのタグを集め、投稿欄は同じ名前のうちログの順で最も前のタグを使い、無ければ作る)。
     名前を変えられる (1 つのタグの名前を変えると、重なっていた組が分かれる)。重なりは残り続け、タグを読むすべての場所 (検索・表示・別名・親子・後の channel) が名前でまとめることを守る必要がある (守る仕組みは置けない)。
     色は重なったタグごとに違いうる
   - 勧める理由: 「同じ名前は同じタグ」を、読む側の約束でなく ID の決め方で守れる (`../CLAUDE.md` の「同じ種類の間違いを起こせなくする案」)。名前を変える要件は今は無い
   - 名前そのものでなく `tag:` を付けるのは、タグも searchable の record で、record の ID はこれまで UUID だけだったため。
     `tagRecords` の `recordId`・URL の `r/<type>/<id>`・note のリンクは record を ID の文字列で指すので、後で人が決める ID を持つ別の record (handle を ID にする user など) ができても、`alice` のタグと重ならないようにする
2. **タグの名前の規則** (Decision 2)。戻せない判断 (どの入力が同じタグになるかが ID に残る)。
   規則: 空でない、64 文字以下、空白・制御文字・見えない書式の文字 (ゼロ幅空白やソフトハイフンなど `\p{Cf}`) を含まない、`#` で始まらない、画面の変換 (`normalizeTagName`) の結果と等しい。
   画面の変換は、全角を半角に (NFKC)、前後の空白と先頭の `#` (全角の `＃` も) を除き、見えない書式の文字を除き、大文字と小文字を区別しない形にする。core は変換せずに拒否し (手元で作るときだけ)、画面が入力を変える。
   - 勧める案: 大文字と小文字を区別しない (`Todo` → `todo`)。`Todo` と `todo` が別のタグになると、名前の重なりと同じ種類の漏れが起きる。
     失うもの: 表示も小文字になる (`iPhone` は `iphone` と出る)。日本語の名前には効かない
   - 比べた案: 大文字と小文字を区別する (全角と書式の文字の変換だけ)。表示は入力のままになるが、`Todo` と `todo` は別のタグ
   - 見えない書式の文字を除くので、絵文字をつなぐ文字 (ZWJ) も除かれ、家族の絵文字のような組み合わせの絵文字は分かれた絵文字になる (1 つの絵文字はそのまま使える)。
     イングランドなど地域の旗の絵文字は黒い旗 1 文字になり、ペルシャ語などで使うゼロ幅非接合子も除かれて綴りが変わる。日本語の名前には影響しない
3. **投稿欄でのタグの入れ方** (Decision 5)。戻せる (保存するのはタグの付け外しの operation だけで、入れ方は残らない)。
   - 勧める案: 本文と別の入力欄に、空白で区切って名前を入れる (先頭の `#` は除く)。本文はそのまま残り、後で本文を編集してもタグは変わらない
   - 比べた案: 本文の中の `#名前` を拾う (Twitter のように)。手数は少ないが、本文の編集とタグの付け外しを揃える決まり (編集で `#` を消したら外すか) が要る。1 件の画面 ([3] の 5) の編集と一緒に決めることになる
   - 送れたら、本文とタグの両方を空にする (前の投稿のタグを気づかずに付け続けないように)。投稿のたびに同じタグを付ける形は、channel プラグイン ([5] の後) の「投稿時に付けるタグ」で作る
4. **既にあるワークスペースのタグ** (Decision 1 の「作り直し」)。この change の前の形 (ランダムな ID) で作ったタグは、どの端末でも作り直しのときに捨てられ、そのタグへの付け外しは待ちのまま残る。
   画面からタグを作る口はこれまで無く、作ったのはブラウザでの確認のスクリプトの見本のワークスペースだけなので、ナンさんのワークスペースには無いとみている。あれば、そのタグは消える (公開前なので手当てしない)
5. **確かめていない前提**: 画面の変換 (NFKC と大文字・小文字) は JavaScript の実装 (Unicode の版) で結果が違いうる。違う端末が同じ入力から違う名前を作ると、その文字についてだけ 2 つのタグができる。
   収束は崩れない (受信した `saveTag` の許可は、Unicode の版によらない部分だけで判定する。Decision 1)。node と chromium で、試した入力の結果が同じことだけを確かめた (tasks 0.1)。Firefox・Safari は確かめない

戻せる判断の一覧: timeline でのタグの位置 (本文の後に `#名前`)、タグの候補の補完を作らないこと、タグを押して絞り込む動作を作らないこと (検索は [5])、`getTagsByRecordIds` の返す形

## Context

- tag (`client-core/src/plugin/builtin/tag/index.ts`): `saveTag(name, color)` は `crypto.randomUUID()` で新しいタグ ID を作る。`tags` の `name` に一意の制約は無い。
  同じ ID の `saveTag` が重なったら、ログの順で前のものを残す (change `table-rebuild`)。`getTagByName` と `hasTag` は `fetchTagByName` (同じ名前の先頭の 1 行) を使う。
  allow は無い。`attach` と `detach` は、タグが未着なら consumer が `WaitingError` を投げる (手元の operator では reject)
- 定義の builder の operation の関数は、schema の type と 1 対 1 で、返す配列の先頭はその type 自身の body (`client-core/src/plugin/definer/index.ts` の `assertSameTypes`、`plugin-manager.ts`)。
  type に対応しない関数 (「無ければ作ってから付ける」のような組み合わせ) は operation の関数にできない。依存元の operation の関数は、依存先面の `operation` と `core` を受け取る (`plugin/type.ts` の `DependencyFace`)
- 1 回の operator が返した operation は、並べた順に、1 件ずつ allow を評価して consume する (`client-core/src/plugin-runtime.ts`。前の operation の結果を後の allow と consumer が読める)
- message の `operation.post(text, tagIds)` は、`post` の後に tagIds の順で tag の `attach` を続ける。手元に無いタグの ID なら `attach` の consume が reject する
- user の handle (architecture.md の「ユーザ」): ID は人が決める handle で、同じ handle は同じ人として併合する。規則は ASCII だけで書け、受信した `register` と `rename` の body の handle も allow で規則を検査する
  (検査しないのは付帯情報の user)。大文字を小文字に変えるなどの変換はせずに拒否し、変換は画面の役目
- プラグインのテーブル定義が記録と違えば、ワークスペースを開くときにそのプラグインを作り直す (change `table-rebuild`。状態を一から求め直し、ログの operation を今の consumer と allow で consume し直す)
- message の UI プラグイン (`client-web/src/ui/message/`): 宣言は `.plugins({ message })`。timeline の読み直しは `useTimeline` の `useWatch` の 1 か所 (追従と止めた形の 2 つの読み方)。
  投稿欄の手順は `usePostForm(send)`、見た目は `PostForm.vue`
- tag はテストで汎用の operation の見本にも使われている (`operation-sync.spec.ts` の `fromA` など大文字の名前、ランダムな `tagId` で作った受信の `saveTag`)。この change でそれらの入力を規則の形に直す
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

### Decision 1: タグの ID は `tag:` + 名前

- `client-core/src/plugin/builtin/tag/name.ts` の `tagIdOf(name)` が、名前を規則 (Decision 2) で確かめて (合わなければ throw) ID (`tag:` + 名前) にする。ID を作るのはこの 1 か所。
- `operation.saveTag(name, color)` は `tagIdOf(name)` を ID にした `saveTag` を 1 つ返す。新しい ID は作らない。
- tag に allow を足す: `saveTag` は、body の `tagId` が `tag:` + `name` と等しく、`name` が規則のうち Unicode の版によらない部分 (`isWellFormedTagName`: 空でない・64 文字以下・
  U+0000〜U+0020 と U+007F〜U+009F を含まない・`#` で始まらない) に合うときだけ許可する。合わない受信は ignored。`attach` と `detach` には allow を置かない (今と同じ)。
  - 規則の残り (NFKC・大文字と小文字・`\s`・`\p{Cf}`) を allow で検査しないのは、その判定が JavaScript の実装の Unicode の版で変わりうり、allow の判定が端末で分かれると収束しないため。
    handle は規則が ASCII だけで書けるので、受信でも規則の全体を検査できる (同じ考えで、検査できる部分は検査する)
- tag のテーブル `tags` の `name` に一意の制約を足す (`tags.setUniques(tags.columns.name)`)。役割は作り直しの引き金で、守る仕組みではない。
  - tsutil の `saveAll` は一意の組にも `ON CONFLICT DO UPDATE` を付けるので、同じ名前で別の ID の行を保存すると、例外にならず既存の行が黙って置き換わる (review 2 回目で node:sqlite で確かめた)。
    この制約を後で「冗長だから」と外すと、作り直しが起きず前の形のタグの扱いが端末で分かれる (tasks 0.3 のテストが落ちる)
  - 不変条件「同じ名前のタグは 1 つ」は、allow (ID は `tag:` + 名前) と、`saveTag` の consumer の検査で守る:
    consumer は保存の前に同じ名前で別の ID の行を引き、あれば throw する (broken になり表に出る)。allow を外す・ID の決め方を変える間違いはここで見つかる
  - テーブル定義が変わるので、既にあるワークスペースは開くときに tag を作り直す。作り直しはログの `saveTag` を新しい allow で consume し直すので、この change の前のランダムな ID のタグは、どの端末でも同じく ignored になる
    (一意の制約を足さないと、作り直しが起きず、古い端末にはランダムな ID のタグが残り、新しく参加した端末には無い、という食い違いが残る)。そのタグへの `attach` は waiting に残る
- 同じ名前の `saveTag` が重なったら、今の consumer のまま、ログの順で前のもの (名前と色) を残す。名前は ID から決まるので、残るのは色の違いだけである。
- `getTagByName(name)` は ID で引く (`fetchTagById(tag: + name)`)。名前が規則に合わなければ null (`hasTag` も同じく空)。`fetchTagByName` は消す。`hasTag` の別名の一致は今のまま (`fetchTagByAlias`)。
- 撤回で変わる範囲: `name.ts` の `tagIdOf` と allow (tag の index.ts)。撤回しても、この change の間に作ったタグの ID は残る (戻せない部分)
- 守る仕組み: allow (ID と名前の合わない `saveTag` を ignored にする。tag.spec と収束の fixture の偽造で確かめる)、consumer の同じ名前の検査 (allow を外したときに broken になる。tag.spec で確かめる)、`tagIdOf` の throw (規則に合わない名前を作らない)。`tags.name` の一意の制約は作り直しの引き金 (tasks 0.3 のテスト)
- 考え直す条件: タグの名前を変えたくなったとき (表示名か別名で足す)

### Decision 2: 名前の規則と、規則の形に変える関数

`client-core/src/plugin/builtin/tag/name.ts`:

- `normalizeTagName(input)`: NFKC → `\p{Cf}` を除く → 先頭に続く空白と `#` (混ざっていても) を除く → 後ろの空白を除く → 大文字と小文字を区別しない形 → NFKC。
  - NFKC を先に掛けるのは、全角の `＃` や `﹟` を `#` にしてから除くため
  - 書式の文字を空白と `#` より先に除くのは、ゼロ幅空白の後ろの `#` (`\u200B#todo`) を残さないため。空白と `#` を 1 回でまとめて除くのは、`# #` や NFKC が `#` の後ろに作る空白 (`#´`) を 1 回で除くため
  - review 2 回目の指摘で順を直した。node 24.18.0 で、割り当て済みのすべてのコードポイントの前後に `#`・空白・ゼロ幅空白・ソフトハイフン・`＃`・英字を足した 702 万件の入力で、2 回目の変換が 1 回目と同じになり、
    結果が `isValidTagName` に合わないのは、間に空白か制御文字が残るもの (`a b` など。入力欄は空白で区切るので、間の空白は届かない) だけだった
  - 大文字と小文字を区別しない形は、`toUpperCase()` してから `toLowerCase()` することを、変わらなくなるまで繰り返す (`ẞ` → `ß` → `ss` のように 1 回では止まらない文字があるため)。
    `toLowerCase()` だけにしないのは、`σασ` と `σας`、`STRASSE` と `straße` を同じにするため (JavaScript に case folding の関数は無いので、その近似)
- `isValidTagName(name)`: `isWellFormedTagName(name)` (Decision 1) に合い、空白 (`\s`)・`\p{Cc}`・`\p{Cf}` を含まず、`normalizeTagName(name) === name`
- `tagIdOf(name)`: 規則に合わなければ throw し、`tag:` + 名前をタグ ID の型にして返す
- 画面の入力欄は `normalizeTagName` で変え、`isValidTagName` で確かめる (どちらも client-core の同じファイルを import する。規則の定義は 1 か所)
- 64 文字の上限: 表示と URL の検索条件 (`#名前`) に置ける長さ。根拠のある数ではない。
  下げると作れたタグが作れなくなる。上げるときは、tag の type の版かテーブル定義も変えて作り直しを起こす必要がある
  (allow で ignored にした operation は再試行されず、allow の変更は形式の記録に入らないので、上げる前に 65 文字以上の `saveTag` を受けた端末と後から参加した端末でタグの有無が分かれる)
- 空白を含めないのは、入力欄の区切りと、検索の `#名前` の区切りに空白を使うため。`#` で始めないのは、`#` を検索でタグを表す印にするため
- 守る仕組み: `tag-name.spec.ts` (規則の各項目、変換の結果が規則に合うこと、2 回変えても変わらないこと。冪等は代表の入力でなく、すべてのコードポイントの前後に文字を足した入力の網羅で確かめる)

### Decision 3: 投稿で手元に無いタグを作る (`attachTagByName` と `post(text, tagNames)`)

- 「名前でタグを付ける (手元に無ければ作る)」は operation の関数にできない (Context)。tag のディレクトリに関数 `attachTagByName(tag, name, recordId)` を置く (`tag/attach-by-name.ts`)。
  `tag` は依存先面 (`DependencyFace<typeof tagPluginDef>`)。`tag.core.getTagByName(name)` で手元を確かめ、無ければ `tag.operation.saveTag(name, '')` を返し、続けて `tag.operation.attach(tagIdOf(name), recordId)` を返す。
  - 名前で付ける判断を tag の外 (message の `post`) に書かないのは、後で channel や取り込みが同じことをするときに、判断が複数の箇所に広がらないようにするため
  - 手元に無いだけで、他の端末が先に作っていることはある。その `saveTag` が届けば、ログの順で前の方の色が残る (Decision 1)
- message の `operation.post(text, tagNames)`: `post` の operation の後に、重なりを除いた名前ごとに `attachTagByName(plugins.tag, name, messageId)` を続ける。名前が規則に合わなければ `tagIdOf` が throw し、何も記録しない
  - 1 回の operator の中で、`saveTag` の consume が `attach` の consume より先に済む (並べた順に consume する) ことに頼る (Context。tasks 0.2 で確かめる)
  - 引数を tagIds から tagNames に変えるのは、画面が持っているのは名前で、ID は名前から決まるため。operation の形式は変わらない (引数は保存されない)
- 色: 投稿で作るタグの色は空文字列 (「色が無い」)。この `saveTag` はログに残り、ログの順で前なら、他の端末が色を付けて作った同じ名前のタグの色を空にする。
  今は色を使う画面が無い。色を選ぶ画面を作るときに、色を変える operation (後勝ち) を足して直す (それまで、色は先勝ちで決まる)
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
    タグの欄の Enter だけ (変換中でないもの) は、form の既定 (送る) を止めて何もしない (本文の欄と同じく Enter だけでは送らない)。変換中の Enter は止めない (確定に使う)
- 守る仕組み: use-post-form のテスト (区切り・`#` の除去・変換・重なり・規則に合わない語・送れた後に空になる・失敗で残る)、timeline の DOM のテスト (タグを付けて投稿すると、件にタグが出る。別の端末の付け外しが反映される)

## Risks / Trade-offs

- タグの名前を変えられない → 表示名か別名を後で足す (考え直す条件に書く)
- 投稿で作るタグの色 (空) が、他の端末で付けた色に勝つことがある → 色を変える operation を、色を選ぶ画面と一緒に作る (Decision 3)
- 画面の変換の違い (ユーザーが判断する点の 5)
- タグの読み取りが timeline の読み直しに 1 回増える → browser-check の計測 (1,000 件のワークスペースの読み直し) を取り直して記録する

## Migration Plan

`tags` の一意の制約でテーブル定義が変わるので、既にあるワークスペースは開くときに tag を作り直す (change `table-rebuild` の仕組み)。この change の前の形のタグは ignored になる (ユーザーが判断する点の 4)。

## Open Questions

なし (ユーザーが判断する点の 1〜4 の答えを待つ)
