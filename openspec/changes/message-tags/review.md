# Review

## 結論

直してから進める。design が守る仕組みの 1 つに挙げる `tags.name` の一意の制約は、tsutil の `saveAll` の upsert のせいで、同じ名前の 2 つ目の行を broken にしない (黙って既存の行を書き換える)。
戻せない判断である名前の規則の変換 (`normalizeTagName`) は、spec の手順どおりに書くと冪等にならない入力がある。どちらも小さく直せる。直した後も、design の「ユーザーが判断する点」の 1〜4 はユーザーの答えが要る。

## 指摘

### `tags.name` の一意の制約は「同じ名前の 2 つ目の行の保存で broken」にならない (黙って既存の行を置き換える)

- 根拠:
  - design.md:80 は「allow を外す・ID の決め方を変える間違いは、同じ名前の 2 つ目の行の保存で broken になって表に出る」とし、design.md:86 はこの制約を守る仕組みに挙げている
  - tsutil の `saveAll` は、主キーと `setUniques` で足した一意の組のそれぞれに `ON CONFLICT (...) DO UPDATE SET <全列>` を付ける (`tsutil/src/sql-store/interface.ts:420-437`)。tag の `repo.saveTag` はこの `saveAll` を使う (`client-core/src/plugin/builtin/tag/index.ts` の write の `saveTag`)
  - tsutil の `createTableDef` と `setUniques(name)` と `saveAll` を node:sqlite で実行した (使い捨てのスクリプト)。`{id:'tag:todo', name:'todo', color:'red'}` を保存した後に `{id:'random-uuid', name:'todo', color:'blue'}` を保存すると、例外にならず、表は `{id:'random-uuid', name:'todo', color:'blue'}` の 1 行になった。
    同じ SQL を `tag_records` と外部キーのある表で試すと、そのタグに付けた行があるときだけ `FOREIGN KEY constraint failed` になった
- 確かさ: 確かめた
- 放置した場合: ユーザーは「同じ名前は同じタグ」を DB でも守っていると理解して承認する。実際には、付けた行の無いタグは届く順で黙って別の ID に置き換わり (検索対象の行も古い ID のまま残る)、間違いは表に出ず収束が崩れる。tasks 1.1 の「一意の制約を外すと形式の固定が落ちる」は、固定ファイルの差分を見るだけで、この振る舞いを確かめない。
  `tagAliases.alias` の一意の制約 (`tag/table.ts:47`) も同じ形で、別名の operation を足すと、届く順で別名が別のタグに移る (この change の範囲外。同じ種類の箇所として挙げる)。
  直し方: この制約は守る仕組みから外し、作り直しの引き金として書く (守らせたいなら consumer で同じ名前の別の ID の行を見て throw する)

### `normalizeTagName` を spec の手順どおりに書くと、冪等でない入力と、結果が規則に合わない入力がある

- 根拠: specs/builtin-tag/spec.md:74 (design.md:93) の手順 (NFKC → trim → 先頭の `#` を除く → `\p{Cf}` を除く → 大文字・小文字を繰り返す → NFKC) を、node 24.18.0 (Unicode 16.0) で、割り当て済みのすべてのコードポイントに前後の文字を足した 234 万の入力について実行した (使い捨てのスクリプト)。
  - 219 件で 2 回目の変換の結果が 1 回目と違った。例: `​#todo` → `#todo` → `todo`、`­#a` → `#a` → `a` (書式の文字の後ろの `#` が除かれない)、`#´` → ` ́` (NFKC が `#` の後ろに空白を作り、`#` を除いた後に trim しない)
  - 書式の文字・空白・制御文字が理由で、結果が `isValidTagName` に合わない入力も残る (`​#todo` の結果 `#todo` など)
  - 大文字・小文字の繰り返しは最大 3 回で止まった (止まらない入力は無かった)
- 確かさ: 確かめた (node のみ。chromium では実行していない)
- 放置した場合: Web から貼ったテキストにゼロ幅空白が混ざると、`#todo` と見える語が「規則に合わない」として送れない。データは壊れない (送れないだけ) が、design.md:102 の「変換の結果が規則に合うこと、2 回変えても変わらないこと」は成り立たず、spec の「冪等」のシナリオは挙げた入力でしか確かめないので通ってしまう。
  名前の規則は戻せない判断なので、変換の手順は今のうちに直す方が安い。
  直し方: `\p{Cf}` を除くのを trim と `#` の除去より前にし、`#` を除いた後にもう一度 trim する。テストは代表の入力でなく、全コードポイントのような網羅で冪等を確かめる

### tasks 1.1 の「期待値は変えない」と衝突するテストがある (`table-rebuild.spec.ts` の重なったタグの作成)

- 根拠: `test/src/client-core/table-rebuild.spec.ts:542-577` は、同じランダムな `tagId` で名前の違う 2 つの `saveTag` を受信させ、`getTagByName('earlier')` がその `tagId` のタグを返すことを確かめる。
  新しい allow では、どちらの `saveTag` も ignored になり、`getTagByName` は `tag:earlier` を引くので null になる。入力を規則の形に直しても、「名前が前の方」という期待値は成り立たない (変更後の spec では、重なりで違いうるのは色だけ)。
  tasks.md:24 は「直すのは入力だけで、期待値は変えない (期待値を変えたくなったら止めて報告する)」で、tasks 1.1 の列挙 (`operation-sync.spec.ts`・`workspace.spec.ts`・`plugin-runtime.spec.ts`・`helper/plugin.ts`・`browser-check.ts`) にもこのファイルは無い。
  ほかの列挙したテスト (`plugin-runtime.spec.ts:1240,1330`、`workspace.spec.ts:845`、`operation-sync.spec.ts:53`) は入力を直すだけで済む
- 確かさ: 確かめた (テストを読んだ。実行はしていない)
- 放置した場合: 実装の途中で「止めて報告」に当たる。直し方: tasks に、このテストを spec builtin-tag の変更後の「重なったタグの作成」(色) に書き換えることを足す

### 「64 文字の上限は後から上げられる」は、作り直しが起きなければ成り立たない

- 根拠: design.md:100。allow で拒否した operation は ignored で、再試行の対象にならない (`client-core/src/operation-log.ts:43-45`、`client-core/src/plugin-runtime.ts:438,445` は `waiting` と `broken` だけを再試行する)。
  作り直しは、形式の記録 (type の版とテーブル定義) が違うときだけ起きる (architecture.md の「テーブルは作り直す」)。allow の変更はこの記録に入らない。
  allow だけを変えた変更は、収束の固定 (spec convergence-test の「consume の処理だけの変更」) が止めるが、それは固定の fixture にその場合 (65 文字以上の名前) が入っているときだけである。
  この change で前の形のタグを ignored にできるのも、一意の制約でテーブル定義がたまたま変わるからである (design.md の Decision 1 はこれを書いている)
- 確かさ: 仕組みは確かめた (コードと architecture.md を読んだ)。上限を上げたときの振る舞いは推測
- 放置した場合: 後で上限を上げると、上げる前に 65 文字以上の名前の `saveTag` を受けた端末では ignored のまま残り、後から参加した端末では applied になって、端末ごとにタグの有無が分かれる。
  上げるときは、版かテーブル定義を変えて作り直しを起こす必要がある。design の記述は「後からできる」とだけ言い、この条件を書いていない

## ユーザーが判断すべきなのに、design に載っていない点

- 名前の規則で `\p{Cf}` を除くことの影響は、ZWJ (組み合わせの絵文字) だけでない。ゼロ幅非接合子 (U+200C) も除かれ、ペルシャ語などで綴りが変わる (`می‌خواهم` → `میخواهم`)。
  地域の旗の絵文字 (タグ文字の列) は黒い旗 1 文字になる (イングランドの旗 → `🏴`)。node で確かめた。日本語の名前には影響しない
- 一意の制約が守る仕組みでなく、作り直しの引き金として働いていること (上の指摘)。この制約を「冗長だから」と後で外すと、前の形のタグの扱いが端末で分かれる (tasks 0.3 のテストは、それを落とす)

## 確かめられなかったこと

- `normalizeTagName` の網羅の実行は node 24.18.0 (Unicode 16.0) だけで、chromium・Firefox・Safari では実行していない
- ナンさんのワークスペースに、ランダムな ID のタグがあるか
- テストの一式 (`pnpm run check`) は実行していない。tasks 0.2 の前提 (1 回の operator で並べた operation を順に allow と consume にかける) は、コード (`client-core/src/plugin-runtime.ts` の `operate`) を読んで確かめただけで、テストは走らせていない
- タグの欄で Enter の既定を止めたときの、日本語の IME の確定 (Safari は確定の Enter を `isComposing` が偽の keydown で送ることがある) の振る舞い
