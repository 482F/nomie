# Design

## ナンさんの答え (2026-12-15)

点検の後に 4 点を聞き、次の答えをもらった (ナンさんの言葉のまま):

1. 「タグは、id とは別に表示名も決められるようにしてほしいです」
2. 「文字数の制限は必要ですかね？不都合がなければ撤廃してほしいです」
3. 「こちらも不都合なければ、念のためデータ構造で区切ってほしいです」
4. 答えなし (main の chat で「4 は問題なしとして進める」に 👍)

この design への入れ方:

1. ID (`tag:` + 名前) はそのままにし、表示名を別に持つ (Decision 6)。表示名は投稿欄に入れた形 (大文字・小文字や組み合わせの絵文字を保つ) で始まり (先勝ち)、`rename` の operation で後から変えられる (後勝ちで、最初の表示名に必ず勝つ)。
   ID と名前 (`todo`) は同じタグを見分けるための形で、画面に出すのは表示名 (`ToDo`)
2. 文字数の上限をなくす。不都合は見つからなかった (SQLite の文字列にも operation の body にも、この用途で問題になる上限は無い。長い名前は画面で折り返す)。
   上限を後から足すと、作れたタグが作れなくなる (戻しにくい) ことは書いておく
3. 「データ構造で区切る」を、タグを空白で区切った 1 つの文字列でなく、1 つずつの項目の配列として持つことと読んだ。
   投稿欄はタグを 1 つずつ確定して並べる形にし (Enter で 1 つ確定)、`post` もタグを配列で受け取る (前から配列)。
   入力の空白は、表示名ではそのまま (間は 1 つにまとめる) 残し、名前では `-` に変える (`Shopping List` → 名前 `shopping-list`、表示名 `Shopping List`)。これは答えから導いた新しい戻せない判断なので、ナンさんに確かめた (下)
4. 前の形のタグは作り直しで捨てる (今の見立てのまま)

### 決めたこと (戻せない)

- タグの ID は `tag:` + 名前 (Decision 1)。名前は大文字と小文字を区別しない形 (Decision 2)。表示名は別に持ち、最初の表示名は先勝ち、変えるのは後勝ち (Decision 6)
- 名前に空白を入れず、入力の空白は `-` にする (Decision 2)。点検の 3 回目の指摘で、ナンさんに確かめた。
  - 聞いた案: A は名前の空白を `_` にする (表示名は空白のまま)、B は名前にも空白を入れる (検索で空白を含む名前を書く形を [5] で必ず入れることになる)
  - ナンさんの答え (2026-12-15 21:57Z): 「空白はハイフンでお願いします。好みの問題だと思っているので、問題あればアンダーバーでも良いです」。
    A の形で、置き換える文字を `-` にした。`-` で困ることは見つからなかった: 検索の構文はまだ無く ([5])、`#` で始まる語の中の `-` は語の一部として読める (否定を `-` で書くなら語の頭に置く `-#a` の形になり、`#a-b` と分かれる)。`-` は NFKC の結果にも出る (全角の `－` は `-` になる) ので、変換の結果は変わらず冪等
  - 名前は空白を含まない 1 語のままで、検索の `#a or #b` (architecture.md の query) をそのまま書け、URL の ID にも空白が入らない。`shopping list` と `shopping-list` は同じタグになる
  - 投稿欄は 1 つずつ確定する形で、表示名には空白が残る
- 確かめていない前提: 名前の変換 (NFKC と大文字・小文字) は JavaScript の実装 (Unicode の版) で結果が違いうる。違う端末が同じ入力から違う名前を作ると、その文字についてだけ 2 つのタグができる。
  収束は崩れない (受信した operation の許可は、Unicode の版によらない部分だけで判定する。Decision 1)。node と chromium で確かめる (tasks 0.1・3.1)。Firefox・Safari は確かめない

戻せる判断の一覧: timeline でのタグの位置 (本文の後に `#表示名`)、投稿欄のタグの入れ方の見た目、タグの候補の補完を作らないこと、タグを押して絞り込む動作を作らないこと (検索は [5])、`getTagsByRecordIds` の返す形

## Context

- tag (`client-core/src/plugin/builtin/tag/index.ts`): `saveTag(name, color)` は `crypto.randomUUID()` で新しいタグ ID を作る。`tags` の `name` に一意の制約は無い (この change でも足さない。Decision 1)。
  同じ ID の `saveTag` が重なったら、ログの順で前のものを残す (change `table-rebuild`)。`getTagByName` と `hasTag` は `fetchTagByName` (同じ名前の先頭の 1 行) を使う。
  allow は無い。`attach` と `detach` は、タグが未着なら consumer が `WaitingError` を投げる (手元の operator では reject)
- 定義の builder の operation の関数は、schema の type と 1 対 1 で、返す配列の先頭はその type 自身の body (`client-core/src/plugin/definer/index.ts` の `assertSameTypes`、`plugin-manager.ts`)。
  type に対応しない関数 (「無ければ作ってから付ける」のような組み合わせ) は operation の関数にできない。依存元の operation の関数は、依存先面の `operation` と `core` を受け取る (`plugin/type.ts` の `DependencyFace`)
- 1 回の operator が返した operation は、並べた順に、1 件ずつ allow を評価して consume する (`client-core/src/plugin-runtime.ts`。前の operation の結果を後の allow と consumer が読める)
- message の `operation.post(text, tagIds)` は、`post` の後に tagIds の順で tag の `attach` を続ける。手元に無いタグの ID なら `attach` の consume が reject する
- user の handle (architecture.md の「ユーザ」): ID は人が決める handle で、同じ handle は同じ人として併合する。表示名は別に持ち、`register` の表示名は先勝ち、`rename` は後勝ちで `register` によらず勝つ (1 種類の後勝ちだと、オフラインの端末の再登録が、他の端末で意図して変えた表示名を上書きするため)。規則は ASCII だけで書け、受信した `register` と `rename` の body の handle も allow で規則を検査する
  (検査しないのは付帯情報の user)。大文字を小文字に変えるなどの変換はせずに拒否し、変換は画面の役目
- プラグインのテーブル定義が記録と違えば、ワークスペースを開くときにそのプラグインを作り直す (change `table-rebuild`。状態を一から求め直し、ログの operation を今の consumer と allow で consume し直す)
- message の UI プラグイン (`client-web/src/ui/message/`): 宣言は `.plugins({ message })`。timeline の読み直しは `useTimeline` の `useWatch` の 1 か所 (追従と止めた形の 2 つの読み方)。
  投稿欄の手順は `usePostForm(send)`、見た目は `PostForm.vue`
- tag はテストで汎用の operation の見本にも使われている (`operation-sync.spec.ts` の `fromA` など大文字の名前、ランダムな `tagId` で作った受信の `saveTag`)。この change でそれらの入力を規則の形に直す
- 1 つの文に渡せる値の数は tsutil の 32766 まで。timeline の表示は 500 件まで
- 見た目は後からナンさんが変える (2026-12-15)。この change の見た目は仮のもの
- operation の body の形を変えると版を上げる必要があり、古い版を変える仕組み (upcaster) はまだ無い (`definer/index.ts` の `check`)。既にある type の body の形は変えず、新しい type を足す

## Goals / Non-Goals

Goals:

- 同じ名前のタグが 1 つになること (オフラインの端末どうしでも)
- タグに ID と別の表示名を持たせ、後から変えられること (変える画面は作らない)
- 投稿欄でタグを付けて投稿できること (手元に無いタグは投稿と一緒に作る)
- timeline の各件に付いたタグを、表示中の件の分まとめて読み、各件に出すこと

Non-Goals:

- 表示名を変える画面、タグの色の変更、別名と親子関係の operation、タグの一覧と管理の画面
- タグの候補の補完 (入力中に既にあるタグを出す)
- タグを押して、そのタグの付いた件に絞り込むこと (検索の画面と実行器は [5])
- 投稿の後でタグを付け外すこと (1 件の画面 ([3] の 5))
- channel の「投稿時に付けるタグ」([5] の後)
- `hasTag` の引数の変換 (検索の実行器と検索の文法は [5])

## Decisions

### Decision 1: タグの ID は `tag:` + 名前

- `client-core/src/plugin/builtin/tag/name.ts` の `tagIdOf(name)` が、名前を規則 (Decision 2) で確かめて (合わなければ throw) ID (`tag:` + 名前) にする。ID を作るのはこの 1 か所。
- `operation.saveTag(name, color)` は `tagIdOf(name)` を ID にした `saveTag` を 1 つ返す。新しい ID は作らない。`saveTag` の body の形 (`tagId`・`name`・`color`) は変えない (版を上げない)
- tag に allow を足す: `saveTag` は、body の `tagId` が `tag:` + `name` と等しく、`name` が名前の規則のうち Unicode の版によらない部分 (`isWellFormedTagName`) に合うときだけ許可する。合わない受信は ignored。`attach` と `detach` には allow を置かない (今と同じ)。
  - `isWellFormedTagName`: 空でない、U+0000〜U+0020 と U+007F〜U+009F を含まない、`#` で始まらない
  - 規則の残り (NFKC・大文字と小文字・`\s`・`\p{Cf}`) を allow で検査しないのは、その判定が JavaScript の実装の Unicode の版で変わりうり、allow の判定が端末で分かれると収束しないため。
    handle は規則が ASCII だけで書けるので、受信でも規則の全体を検査できる (同じ考えで、検査できる部分は検査する)
- 不変条件「同じ名前のタグは 1 つ」は、allow (ID は `tag:` + 名前) と、`saveTag` の consumer の検査で守る:
  consumer は保存の前に同じ名前で別の ID の行を引き、あれば throw する (broken になり表に出る)。allow を外す・ID の決め方を変える間違いはここで見つかる
  - `tags.name` に一意の制約は足さない。tsutil の `saveAll` は一意の組にも `ON CONFLICT DO UPDATE` を付けるので、同じ名前で別の ID の行を黙って置き換え、守りにならない (点検の 2 回目で node:sqlite で確かめた)。
    作り直しは、この change で足す type (`initDisplayName`・`rename`) と `tags` の列 (Decision 6) で形式が変わることで起きる (点検の 3 回目の指摘)
- 既にあるワークスペースは開くときに tag を作り直す (形式が変わるため)。作り直しはログの `saveTag` を新しい allow で consume し直すので、この change の前のランダムな ID のタグは、どの端末でも同じく ignored になる。
  そのタグへの `attach` は waiting に残る
- 置けない守り: allow だけを変える change は形式の記録を変えないので作り直しが起きず、変える前に受けた端末と後から参加した端末で、applied と ignored が分かれる。
  これを検出する仕組みは今は無く、収束の固定がその場合を fixture に持つときだけ止まる。この change は形式も変えるので当たらない。後で allow を変えるときは版かテーブル定義も変えて作り直しを起こす (backlog と architecture.md に書く)
- 同じ名前の `saveTag` が重なったら、今の consumer のまま、ログの順で前のもの (名前と色) を残す。名前は ID から決まるので、残るのは色の違いだけである。
- `getTagByName(name)` は規則の検査をせずに ID で引く (`fetchTagById(tag: + name)`。`hasTag` も同じ)。規則の検査は Unicode の版で変わりうるので、検査すると、他の版の端末が作って手元にあるタグを引けない端末が出るため。`fetchTagByName` は消す。`hasTag` の別名の一致は今のまま (`fetchTagByAlias`)。
- 撤回で変わる範囲: `name.ts` の `tagIdOf` と allow (tag の index.ts)。撤回しても、この change の間に作ったタグの ID は残る (戻せない部分)
- 守る仕組み: allow (ID と名前の合わない `saveTag` を ignored にする。tag.spec と収束の fixture の偽造で確かめる)、consumer の同じ名前の検査 (allow を外したときに broken になる。tag.spec で確かめる)、`tagIdOf` の throw (規則に合わない名前を作らない)
- 考え直す条件: 名前そのもの (同じタグを見分ける形) を変えたくなったとき (表示名は Decision 6 で変えられる。名前を変えるなら別名で足す)

### Decision 2: 名前の規則と、規則の形に変える関数

`client-core/src/plugin/builtin/tag/name.ts`:

- `normalizeTagName(input)`: `\p{Cf}` と空白でない `\p{Cc}` を除く → NFKC → 大文字と小文字を区別しない形 → NFKC → 空白 (`\s`) を U+0020 にする → 先頭に続く U+0020 と `#` (混ざっていても) を除く → U+0020 の続きを 1 つにする → 後ろの U+0020 を除く → U+0020 を `-` にする。
  - 文字を除くのを NFKC より先にするのは、除いた後に結合の文字が前の文字と並んで NFKC の形でなくなるのを避けるため。空白と `#` の扱いを NFKC の後にするのは、全角の `＃`・`﹟`・全角の空白や、NFKC が作る空白を `#` と U+0020 にしてから扱うため
  - 書式の文字を空白と `#` より先に除くのは、ゼロ幅空白の後ろの `#` (`​#todo`) を残さないため。書式の文字を空白にせず除くのは、`to​do` を `todo` にするため (U+FEFF は JavaScript の `\s` に入るが、先に書式の文字として除く)
  - 大文字と小文字を区別しない形は、`toUpperCase()` してから `toLowerCase()` することを、変わらなくなるまで繰り返す (`ẞ` → `ß` → `ss` のように 1 回では止まらない文字があるため)。
    `toLowerCase()` だけにしないのは、`σασ` と `σας`、`STRASSE` と `straße` を同じにするため (JavaScript に case folding の関数は無いので、その近似)
  - node 24.18.0 で、割り当て済みのすべてのコードポイントの前後に `#`・`＃`・空白・全角の空白・タブ・NUL・ゼロ幅空白・ソフトハイフン・U+202E・結合アキュート・英字を足した 2,457 万件の入力で、
    2 回目の変換が 1 回目と同じになり、結果はどれも空文字列か `isValidTagName` に合った
- `isValidTagName(name)`: `isWellFormedTagName(name)` (Decision 1) に合い、`\p{Cc}`・`\p{Cf}`・空白を含まず、`normalizeTagName(name) === name`
- `tagIdOf(name)`: 規則に合わなければ throw し、`tag:` + 名前をタグ ID の型にして返す
- 長さの上限は置かない (ナンさんの答えの 2)。後から上限を足すと作れたタグが作れなくなり、allow で足すと上限を足す前に受けた端末と後から参加した端末でタグの有無が分かれる
  (allow で ignored にした operation は再試行されず、allow の変更は形式の記録に入らない)。足すなら版かテーブル定義も変えて作り直しを起こす
- 名前に空白を入れない (ナンさんの答え)。入力の空白は `-` にし、表示名には空白を残す (Decision 6)。名前を空白の無い 1 語にするのは、検索の `#a or #b` をそのまま書けるようにするため
- `#` で始めないのは、`#` を検索でタグを表す印にするため
- 画面の入力は `normalizeTagName` で変え、空になれば付けない。core は変換せずに拒否する (handle と同じ。変換は画面の役目)。画面も core も name.ts を import する (規則の定義は 1 か所)
- 守る仕組み: `tag-name.spec.ts` (規則の各項目、変換の結果が規則に合うこと、2 回変えても変わらないこと。冪等と結果が規則に合うことは、代表の入力でなく、すべてのコードポイントの前後に文字を足した入力の網羅で確かめる)

### Decision 3: 投稿で手元に無いタグを作る (`attachTagByName` と `post(text, tags)`)

- 「名前でタグを付ける (手元に無ければ作る)」は operation の関数にできない (Context)。tag のディレクトリに関数 `attachTagByName(tag, { name, displayName }, recordId)` を置く (`tag/attach-by-name.ts`)。
  `tag` は依存先面 (`DependencyFace<typeof tagPluginDef>`)。`tag.core.getTagByName(name)` で手元を確かめ、無ければ `tag.operation.saveTag(name, '')` を返し、
  `displayName` が `name` と違えば続けて `tag.operation.initDisplayName(tagIdOf(name), displayName)` (最初の表示名。先勝ち) を返し (Decision 6)、最後に `tag.operation.attach(tagIdOf(name), recordId)` を返す。
  手元にあれば `attach` だけ (表示名は変えない。手元のタグの表示名を、投稿欄で打った形で上書きしない)
  - 名前で付ける判断を tag の外 (message の `post`) に書かないのは、後で channel や取り込みが同じことをするときに、判断が複数の箇所に広がらないようにするため
  - 手元に無いだけで、他の端末が先に作っていることはある。その `saveTag` が届けば、ログの順で前の方の色が残る (Decision 1)。最初の表示名もログの順で前の方が残り、人が `rename` で変えた表示名には勝たない (Decision 6)
- 引数のタグは `{ name, displayName }` の配列 (`TagInput`)。名前は規則の形 (画面が `normalizeTagName` で作る)、表示名は表示名の規則の形 (`normalizeTagDisplayName`。Decision 6)。
  core は変換せずに、合わなければ throw する
- message の `operation.post(text, tags)`: `post` の operation の後に、名前の重なりを除いた (前のものを残す) タグごとに `attachTagByName(plugins.tag, tag, messageId)` を続ける。名前か表示名が規則に合わなければ throw し、何も記録しない
  - 1 回の operator の中で、`saveTag` の consume が `initDisplayName` と `attach` の consume より先に済む (並べた順に consume する) ことに頼る (Context。tasks 0.2 で確かめる)
  - 引数を tagIds から `TagInput[]` に変えるのは、画面が持っているのは入力で、ID は名前から決まるため。operation の形式は変わらない (引数は保存されない)
- 色: 投稿で作るタグの色は空文字列 (「色が無い」)。この `saveTag` はログに残り、ログの順で前なら、他の端末が色を付けて作った同じ名前のタグの色を空にする。
  今は色を使う画面が無い。色を選ぶ画面を作るときに、色を変える operation (後勝ち) を足して直す (それまで、色は先勝ちで決まる)
- 守る仕組み: message.spec (手元に無いタグを付けた投稿がタグを作って付ける、表示名が名前と違えば `initDisplayName` が入る、規則に合わない名前で reject して何も残らない、同じ名前を 2 回渡しても `attach` は 1 つ)

### Decision 4: 表示中の件のタグをまとめて引く (`getTagsByRecordIds`)

- tag の core `getTagsByRecordIds(recordIds)`: 渡した record に付いているタグ (外した組は含めない) を、(record の ID, タグ) の組の配列で返す。順は record の ID、タグの名前。
  タグは `id`・`name`・`displayName` (Decision 6)・`color` を持つ。record の ID が空の配列なら空の配列。1 回の文で読む (`IN`)。渡せる数は 1 つの文の値の上限 (32766) まで (超えると tsutil が throw する。timeline は 500 件まで)
  - 返す形を Map にしないのは、core の戻り値は JSON の値に限るため。組の配列にするのは、record ごとの入れ子にするより、型が `Tag` に `recordId` を足すだけで済むため
  - message の core に混ぜない (message の `MessageView` にタグを持たせない) のは、type の混ざる一覧 ([5]) で、record の type によらず同じ口で引くため
    (architecture.md の「任意の record に使える汎用的な機能」の `decorate(recordIds)` と同じ向き)
- timeline (`useTimeline`) は、描く件を読んだ後で同じ読む関数の中で `tag.core.getTagsByRecordIds` を呼び、`TimelinePage` に `tags` (message の ID → タグの配列) を持たせる。
  読む関数がタグも読むので、`watch` はタグの変化 (他の端末の付け外しと表示名の変更) でも読み直す (追跡は宣言した組の core で行う。宣言に `tag` を足す)
- 守る仕組み: tag.spec (複数の record、外した組を含めない、空の配列、表示名)、use-timeline のテスト (他の端末の `attach`・`detach`・`rename` で表示中の件のタグが変わる)

### Decision 5: 画面

- 宣言 `ui.ts`: `.plugins({ message: messagePluginDef, tag: tagPluginDef })`
- `TimelineItem.vue`: props に `tags` を足し、本文の後に `#表示名` を並べる (`.tags`)。表示名に空白が入りうるので、タグは 1 つずつ要素に分け、細い枠で区切りが見えるようにする。色は使わない (仮の見た目)
- 投稿欄 (ナンさんの答えの 3): タグは 1 つずつ確定して並べる (チップの形)。
  - `usePostForm(send)` の `send` を `(text, tags: TagInput[]) => Promise<void>` にし、確定したタグの配列 (`tags`) と、入力中の文字列 (`tagDraft`) を持つ
  - 確定 (`commitTag`): `tagDraft` を `normalizeTagName` と `normalizeTagDisplayName` で変え、名前が空なら何もせず、同じ名前のタグが既にあれば足さず、どちらも `tagDraft` を空にする。
    足したタグは表示名で出す。手元に同じ名前のタグがあれば、その表示名で出す (`tag.core.getTagByName`。投稿した後に timeline に出る表示名と揃える。点検の 3 回目の指摘)
  - 外す (`removeTag(name)`): 各チップの × のボタン (`aria-label` は「#表示名 を外す」)
  - 送るときは、先に `tagDraft` を確定してから送る (打ちかけのタグを落とさない)
  - 送れたら本文・タグ・`tagDraft` を空にし、失敗したら残す
  - `PostForm.vue`: タグの入力欄 (`name="tag"`) の Enter (変換中でないもの) は form の既定を止めて確定する。変換中の Enter は止めない (確定に使う)。
    Safari は変換の確定の Enter を `isComposing` が偽の keydown で送ることがあるので、`keyCode` が 229 のものも変換中として扱う。
    Ctrl/Cmd+Enter は本文の欄でもタグの欄でも送る
  - 規則に合わないタグは、変換で必ず規則の形か空になる (Decision 2) ので、理由を出して送れなくする場面は無くなる
- 守る仕組み: use-post-form のテスト (確定・`#` の除去・変換・表示名を保つ・重なり・空は足さない・外す・送るときに打ちかけを確定・送れた後に空になる・失敗で残る)、
  timeline の DOM のテスト (タグを付けて投稿すると、件にタグが出る。別の端末の付け外しと表示名の変更が反映される)

### Decision 6: 表示名 (ナンさんの答えの 1)

- user の `register` と `rename` と同じ 2 段にする (点検の 3 回目の指摘。1 段の後勝ちだと、タグを知らないオフラインの端末の投稿が作る表示名が、他の端末で人が変えた表示名を上書きする)。
  既にある type の body は変えず (`saveTag` に表示名を足すと版を上げることになり、upcaster がまだ無い。Context)、type を 2 つ足す (どちらも body は `tagId` と `displayName`):
  - `initDisplayName`: 最初の表示名。投稿で手元に無いタグを作るときに `saveTag` に続けて出す。(lamport, id) が最も前のものが残る (先勝ち)
  - `rename`: 表示名を変える。(lamport, id) が最も後のものが残り (後勝ち)、`initDisplayName` の (lamport, id) によらず勝つ
  - 表示名は `renamedName ?? initialDisplayName ?? name`。先勝ちと後勝ちは、どちらも届いた operation の集合の最小と最大なので、届く順によらない
  - `operation.initDisplayName(tagId, displayName)` と `operation.rename(tagId, displayName)` は表示名の規則 (下) に合わなければ throw する
  - consumer: どちらもタグが未着なら `WaitingError` (`attach` と同じ)。`tags` の `initialDisplayName`・`initialLamport`・`initialOperationId` と `renamedName`・`renameLamport`・`renameOperationId` を、それぞれ先勝ちと後勝ちで書く。
    `saveTag` の consumer はこの 6 列に触れない (`saveTag` の重なりで、前の `saveTag` が残っても表示名は消えない)
  - `Tag` の型に `displayName` を足し、`getTagByName`・`getTagsByRecordId(s)` が返す
  - 誰でも表示名を変えられ (allow は表示名の形だけを見る)、別のタグと同じ表示名にもできる (timeline で、名前の違う 2 つのタグが同じ `#ToDo` に見えることがある)。タグはワークスペースの皆のもので、user のような持ち主が無いため
  - allow (2 つの type とも): `displayName` が表示名の規則のうち Unicode の版によらない部分 (`isWellFormedTagDisplayName`) に合うときだけ許可する:
    空でない、U+0000〜U+001F と U+007F〜U+009F を含まない、向きを変える書式の文字 (U+061C・U+200E・U+200F・U+202A〜U+202E・U+2066〜U+2069) を含まない、`#` と U+0020 で始まらない、U+0020 で終わらない、U+0020 が 2 つ続かない
- 表示名の規則と変換 (name.ts):
  - `normalizeTagDisplayName(input)`: ゼロ幅非接合子 (U+200C)・ゼロ幅接合子 (U+200D)・タグ文字 (U+E0020〜U+E007F) を除く書式の文字 (`\p{Cf}`) と、空白でない `\p{Cc}` を除く → 全角の英数字と記号 (U+FF01〜U+FF5E) を半角にする → NFC → 空白を U+0020 にする → 先頭に続く U+0020 と `#` を除く → U+0020 の続きを 1 つにする → 後ろの U+0020 を除く
    (文字を除くのを NFC より先にするのは、除いた後に結合の文字が並んで NFC の形でなくなるのを避けるため。node で 2,457 万件の入力について、冪等と結果が規則に合うことを確かめた)
  - 大文字・小文字は変えない (`iPhone` は `iPhone` のまま)。全角の英数字だけは半角にする (IME の全角英字で `ｔｏｄｏ` と打つと、表示名は `todo`。点検の 3 回目の指摘)。それ以外の文字 (`㍿`・`①`・半角カナなど) は NFKC を掛けず、そのまま残す。組み合わせの絵文字と地域の旗は保つ (ZWJ とタグ文字を除かない)。向きを変える書式の文字は、表示をすり替えられるので除く
  - `isValidTagDisplayName(s)`: `isWellFormedTagDisplayName(s)` に合い、`normalizeTagDisplayName(s) === s`
  - 表示名と名前は結び付けない (表示名を名前と関係ない文字列にもできる)。投稿欄で打った文字は名前で既にあるタグと照らすので、表示名を名前と違う言葉に変えたタグは、表示名を打っても見つからず別のタグができる。
    表示名で引く口は、補完 (Non-Goals) か別名と一緒に考える (backlog に書く)
- 撤回で変わる範囲: `initDisplayName` と `rename` の type (足した type は消せない。ログに残る)、`tags` の 6 列
- 守る仕組み: tag.spec (initDisplayName の先勝ち・rename の後勝ち・rename が先に作られた initDisplayName にも後に作られた initDisplayName にも勝つ・逆順の受信・未着のタグへの waiting・規則に合わない受信が ignored・saveTag の重なりで表示名が消えない)、`tag-name.spec.ts` (表示名の変換の冪等と結果が規則に合うことを網羅で)、収束の fixture

## Risks / Trade-offs

- 名前そのもの (同じタグを見分ける形) は変えられない → 画面に出すのは表示名で、表示名は変えられる (Decision 6)
- 表示名を名前と違う言葉に変えると、投稿欄でその言葉を打っても見つからない → 補完か別名と一緒に考える (Decision 6)
- 別のタグと同じ表示名にできる → 表示名を変える画面を作るときに、重なりを出すか考える
- 投稿で作るタグの色 (空) が、他の端末で付けた色に勝つことがある → 色を変える operation を、色を選ぶ画面と一緒に作る (Decision 3)
- 名前の変換の違い (「決めたこと」の確かめていない前提)
- allow だけを変える change で端末の結果が分かれることを検出できない (Decision 1 の置けない守り)
- タグの読み取りが timeline の読み直しに 1 回増える → browser-check の計測 (1,000 件のワークスペースの読み直し) を取り直して記録する

## Migration Plan

tag の形式が変わる (type `initDisplayName`・`rename` と `tags` の表示名の 6 列) ので、既にあるワークスペースは開くときに tag を作り直す (change `table-rebuild` の仕組み)。この change の前の形のタグは ignored になる (ナンさんの答えの 4)。

## Open Questions

なし
