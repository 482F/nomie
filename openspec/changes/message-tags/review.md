# Review

## 結論

ユーザーの判断が要る。名前に空白を入れられるようにする判断は、ナンさんの答えから design が導いた新しい戻せない判断で、architecture.md の query の文法 (`#a or #b`) とぶつかりうるのに、「決めたこと (戻せない)」に載っていない。
あわせて、投稿で作るタグの表示名を後勝ちの `rename` で入れる形は、user プラグインが避けた「オフラインの端末が、意図して変えた表示名を上書きする」間違いを繰り返すので、ログに残る前に直す必要がある。

## 指摘

### 投稿で作るタグの最初の表示名が後勝ちの `rename` なので、オフラインの端末の投稿が、他の端末で意図して変えた表示名を上書きする

- 根拠:
  - design.md:112-117 と specs/builtin-tag/spec.md:110-112: 手元にその名前のタグが無ければ、`attachTagByName` は `saveTag` に続けて、入力から作った表示名の `rename` を返す。design.md:159 と spec.md:146: `rename` は (lamport, id) の後勝ち
  - 手元にタグが無い端末の投稿は、他の端末の `saveTag` と `rename` をまだ受けていないので、それらと必ず並行になる。並行な LWW の勝ち負けは lamport と id で決まり、どちらが意図した変更かによらない
  - architecture.md:97-100: user プラグインは同じ問題を、`register` の表示名は先勝ち、`rename` は `register` によらず勝つ、という 2 段にして避けている (「1 種類の LWW だと、オフラインが長い端末が一覧の届く前に再登録したとき、他の端末で意図して変えた表示名を上書きする」)。design.md:157 は tag の `rename` を「user の `rename` と同じ形」とするが、`register` に当たる段が無い
- 確かさ: 確かめた (design・spec・architecture.md を読んだ。端末を使った実行はしていない)
- 放置した場合: 表示名を変える画面ができた後、変えた表示名が、別の端末の投稿 (その時点でタグを知らなかっただけのもの) で入力の形 (`TODO` など) に戻る。
  投稿から来た `rename` と人が変えた `rename` はログの上で見分けられないので、後から先勝ち・後勝ちの 2 段に分けても、この change の間にたまった `rename` は直せない。
  直し方: 投稿で作るときの表示名は先勝ちの段 (user の `register` の表示名に当たるもの) に置き、`rename` はそれに勝つ後勝ちにする

### 名前に空白を入れられるようにする判断が、戻せない判断として載っていない (query の文法とぶつかりうる)

- 根拠:
  - design.md:19 と design.md:105: ナンさんの答えの 3 (「データ構造で区切ってほしい」) を、タグを 1 つずつ確定する入力にすることと読み、そこから「空白を区切りに使わないので、名前に空白を入れられるようにする」を導いている。
    ナンさんの答え (design.md:9) は区切り方についてで、名前に空白を許すことは言っていない。1 つずつ確定する入力のままでも、名前の規則で空白を拒否できる
  - design.md:22-26 の「決めたこと (戻せない)」は ID・大文字と小文字・表示名だけで、空白は載っていない。一方、名前は ID (`tag:` + 名前) に入り、`saveTag`・`attach`・`detach` の body と `tagRecords` に残る (design.md:86 の「戻せない部分」)。
    後から空白を禁じると、作れたタグが作れなくなり、allow で禁じれば端末でタグの有無が分かれる (design.md:103-104 が上限について書いたのと同じ理由)
  - architecture.md:835 は query の中でタグを `#a or #b` の形で書く。空白を含む名前 (`#shopping list`) は、ここでどこまでがタグかを決められない。design.md:65・105 はこれを [5] に送るが、[5] で選べる書き方は、この change で入るデータに縛られる
  - タグは record で、URL は `r/<recordId>` (architecture.md:884)。空白を含む ID は URL でエスケープが要る (architecture.md:95 は handle を ASCII にした理由に「URL と query でエスケープが要らない」を挙げている)
- 確かさ: 確かめた (文書を読んだ)。query の文法で困るかどうかは、[5] の文法が未定なので推測
- 放置した場合: ナンさんは「データ構造で区切る」ことに答えたつもりで、名前に空白を許す戻せない判断を承認する。[5] で query の `#名前` の書き方を決めるとき、空白を含む名前を引ける書き方 (引用符など) を必ず入れることになる

### `tags.name` の一意の制約の役割 (作り直しの引き金) は既に別の変更で満たされ、tasks 1.1 の「一意の制約を外すと 0.3 のテストが落ちる」は成り立たない

- 根拠:
  - design.md:77-79 は、一意の制約の役割を「作り直しの引き金」とし、外すと tasks 0.3 のテストが落ちるとする。tasks.md:34 も「一意の制約を外すと形式の固定と 0.3 のテストが落ちることを確かめて戻す」
  - 作り直しを起こすのは、記録した形式と今の形式の違い (`client-core/src/db-format.ts:356-363` の `isSameJson(record.format, spec.format)`) で、形式は type ごとの body と、テーブル定義 (`client-core/src/plugin-format.ts:15-20`・`describePluginFormat`)。
    この change は type `rename` (bodies が変わる) と `tags` の表示名の 3 列 (tables が変わる) も足すので、一意の制約を外しても形式は違い、作り直しは起きる
  - 「同じ名前のタグは 1 つ」を守るのは、design.md:80-81 のとおり allow と consumer の検査で、一意の制約は守りに入っていない。tsutil の `saveAll` は一意の組にも `ON CONFLICT ... DO UPDATE SET <全列>` を付ける (`tsutil/src/sql-store/interface.ts:420-437`)
- 確かさ: 確かめた (コードを読んだ。テストは実行していない)
- 放置した場合: 変異テストの手順 (tasks 1.1) で、一意の制約を外しても 0.3 のテストは落ちず、実装の途中で「止めて報告」に当たるか、落ちる理由を探して時間を使う。
  設計の文書には、何も守っていない仕組みが守りとして残る。直し方: 一意の制約は足さないか、足すなら役割を書き直し、tasks 1.1 からこの変異の主張を外す

### 「allow を変えたら作り直しを起こす」という規約に、守る仕組みが無く、置けないとも書かれていない

- 根拠:
  - design.md:103-104: allow の変更は形式の記録に入らず、allow で ignored にした operation は再試行されない。allow を変えるなら「版かテーブル定義も変えて作り直しを起こす」とする。
    形式は body とテーブル定義だけ (`client-core/src/plugin-format.ts:15-20`)。作り直しの判定は形式の違いだけ (`client-core/src/db-format.ts:356-430`)
  - この change で前の形のタグが全端末で ignored になるのは、同じ change で type とテーブル定義もたまたま変わるからである (上の指摘)。
    同じ種類の間違い (allow だけを変え、受け済みの端末と後から参加した端末で結果が分かれる) は、この change の `saveTag` と `rename` の allow を後で直すとき、message・user の allow を直すときにも起こりうる (探した範囲: builtin の tag・message・user の allow と、形式の記録と作り直しの判定)
  - 収束の固定 (spec convergence-test) が止めるのは、固定の fixture に、その allow の変更で結果の変わる operation があるときだけ
- 確かさ: 確かめた (コードを読んだ)
- 放置した場合: 後の change で allow だけを変えると、端末ごとに applied と ignored が分かれ、気づく手段が無い。
  CLAUDE.md の「守る仕組みを置けない規約は、置けないと書く」に当たる記述も無い

### `getTagByName` と `hasTag` が、手元にあるタグでも、その端末の Unicode の版で規則に合わない名前なら空を返す

- 根拠: design.md:85 は「名前が規則に合わなければ null (`hasTag` も同じく空)」とする。規則 (`isValidTagName`) は `normalizeTagName(name) === name` を含み、Unicode の版で結果が変わりうる (design.md:25、design.md:75)。
  一方、受信した `saveTag` の allow は版によらない部分だけを見る (design.md:73) ので、他の版の端末で作った名前のタグは手元の `tags` にある
- 確かさ: 記述は確かめた。端末で結果が分かれることは推測 (版の違う実装で試していない)
- 放置した場合: 同じワークスペースの同じ検索 (`hasTag`) が、端末の Unicode の版によって、あるタグを見つけたり見つけなかったりする。ID で引くだけなら起きない。直し方: 規則の検査をせず `tag:` + 名前で引く

### 投稿欄のタグの並びに出す表示名と、投稿した後に timeline に出る表示名が違うことがある

- 根拠: specs/message-timeline/spec.md:27 は、並んだタグを入力から作った表示名で出す。design.md:115 と specs/builtin-tag/spec.md:112 は、手元にあるタグなら表示名を変えずに `attach` だけを返す。
  手元のタグの表示名が `Todo` のときに `ToDo` と打つと、並びには `ToDo` が出て、投稿した件には `#Todo` が出る
- 確かさ: 確かめた (spec を読んだ)
- 放置した場合: 見た目の食い違いだけで、データは正しい。戻せる (画面の判断)

### spec convergence-test の「allow を持つプラグイン (message、user)」に tag が加わるのに、spec の変更にも tasks にも無い

- 根拠: `openspec/specs/convergence-test/spec.md:104` は「ビルトインのプラグインのうち allow を持つもの (message、user) の fixture は、ignored になる operation を含む」。
  この change で tag に allow が付く。change の specs は builtin-tag・builtin-message・message-timeline だけで、tasks 3.2 も convergence-test の spec に触れない (builtin-tag の「tag の形式と収束の固定」は fixture に偽造を入れることを求めている)
- 確かさ: 確かめた
- 放置した場合: spec の列挙が実態とずれる。tag の fixture の偽造は builtin-tag の spec が求めるので、テストの抜けにはならない

## ユーザーが判断すべきなのに、design に載っていない点

- 名前に空白を入れられること (上の指摘)。答えの 3 は、1 つずつ確定する入力にして名前の空白は禁じる形でも満たせる
- 表示名の初期値と変更の勝ち方 (上の指摘): 投稿で付けた表示名が、人が変えた表示名に勝ちうるか
- 表示名は誰でも変えられ (`rename` の allow は表示名の形だけを見る)、別のタグと同じ表示名にもできる。timeline では、名前の違う 2 つのタグが同じ `#ToDo` に見えることがある。
  design.md:169-170 は「表示名を打っても見つからない」ことだけを挙げている
- 表示名は全角・半角を変えない (design.md:167) ので、IME の全角英字で `ｔｏｄｏ` と打つと、名前は `todo`、表示名は `ｔｏｄｏ` になり、timeline に全角で出る。最初の表示名はログに残る

## 確かめられなかったこと

- テストの一式 (`pnpm run check`) は実行していない。tasks 0.2 (1 回の operator で並べた operation を、並べた順に allow と consume にかける) と、作り直しが allow を評価し直すことは、
  `client-core/src/plugin-runtime.ts:183-205` の `operate`、`:123-156` の `rebuild`、`client-core/src/plugin/definer/index.ts:690-704` の `consume` を読んで確かめただけ
- spec の手順どおりに書いた `normalizeTagName` と `normalizeTagDisplayName` を、node 24.18.0 (Unicode 16.0) で、紛らわしい文字 (`#`・各種の空白・書式の文字・結合文字・ギリシャ文字のシグマ・`İ`・`ẞ`・互換文字・絵文字の部品など) と任意の割り当て済みの文字を 1〜5 文字並べた 300 万件の入力で実行し、冪等でない入力と、結果が規則に合わない入力は見つからなかった (使い捨てのスクリプト)。chromium・Firefox・Safari では実行していない。
  chromium の網羅は tasks 3.1 (実装の後) にある
- ナンさんのワークスペースに、ランダムな ID のタグがあるか
- 投稿欄のタグの欄で Enter の既定を止めたときの、日本語の IME の確定の振る舞い (Safari の `keyCode` 229)
