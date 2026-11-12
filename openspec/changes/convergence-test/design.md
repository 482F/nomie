# Design

## Context

- 動機は proposal.md の Why、要件は specs/convergence-test の差分
- `test/src/helper/client-core.ts` の `setupPlugins` は、メモリ上の sqlite に operationLog・pluginRuntime・プラグインを用意する (通信しない)。
  `actorId` と `currentUser` (関数) と `diffLimit` を引数で受け取る。複数の端末は `setupPlugins` を複数回呼べば作れる
- 受信は `pluginRuntime.applyReceived(operations)`。外枠を検査して記録し、届いた順に 1 件ずつ適用する。
  1 件以上が applied になると waiting を (`lamport`, `id`) の順に再試行し、broken は `retryUnapplied` でしか再試行しない。broken になると `broken` の event (operation とエラー) が出る。
  既にログにある id は無視する
- ログの全件は `operationLog.getOperationsAfter({ plugins, summary: {} }, loadedPlugins)` で (`lamport`, `id`) の順に取れる (上限は `diffLimit`)。状態は `operationLog.getStatus(id)`
- `lamport` はログ全体 (全プラグイン) の最大値 + 1 から付く。同期した 2 端末がそれぞれ operator を呼ぶと、同じ lamport の並行な operation になる
- 乱数と時刻の出どころ: operation の id は tsutil の `uuidv7()` (`Date.now()` と `crypto.getRandomValues`)、tag の ID は `crypto.randomUUID()`、
  `setupPlugins` の既定の actorId も `crypto.randomUUID()`。consumer の `meta.time` と searchable の `createdAt` は operation の id から導く
- 定義は素のデータで、`table` (テーブル定義)、`indexes` (宣言した索引の提供者の定義。提供者は `table` を持つ)、`dependencies`、`schema` (type ごとの `version`) を持つ。
  提供者のテーブルは `source` 列 (元のプラグインの名前) を持つ
- 形式の固定 (`test/src/helper/format-lock.ts`) は、検査と更新を同じ関数で行い、`UPDATE_FORMAT=1` のときだけ固定ファイルを書く。違反は種類ごとの値の一覧で返し、`describeViolation` で文にする。
  固定ファイルは `client-core/src/plugin/builtin/<名前>/format.json`
- 版の古い operation の consume は、upcaster が無いので `UnsupportedOperationError` (broken) になる ([1] の backlog)
- tag.spec.ts の「同じ組の付け外しは、届く順によらず同じ tagRecords に収束する」は、付帯情報を手で付けた operation を 3 通りの順で受信させて `tagRecords` を比べる

## Goals / Non-Goals

**Goals:**

- プラグインの作者が書くのは fixture (operator を呼ぶ手順) だけにし、届く順・比べ方・固定の扱いは helper が決める
- 違反は、どの順で、どの operation かテーブルが、どうずれたかが分かる形で報告する
- 検査は決定的にする (同じコードなら毎回同じ結果)

**Non-Goals:**

- 同じ operation の重複した受信 (ログが id で除くので、プラグインの性質ではない)、適用済みの operation の再度の consume
- c2c を通した同期 (`operation-sync` のテストの範囲。収束のテストは `applyReceived` を直接呼ぶ)
- テーブルの作り直しそのもの ([4])。プラグインごとの replay は、その模型として結果を比べるだけ
- 版の古い operation の replay (upcaster は [1] の backlog)
- 3 つ以上の端末と、片方向の同期 (必要になったら足す)

## Decisions

### 1. 置き場所と呼び方

```ts
// test/src/client-core/plugin/builtin/fixture/tag.ts
export const tagFixture = defineFixture(
  { tag: tagPluginDef },
  async ({ a, b, sync }) => {
    await a.plugins.tag.operator.saveTag('todo', 'red')
    await sync()
    const todo = (await b.plugins.tag.core.getTagByName('todo'))!
    await a.plugins.tag.operator.attach(todo.id, 'record-1') // 同じ lamport の並行な付け外し
    await b.plugins.tag.operator.detach(todo.id, 'record-1')
    // ...
  }
)

// test/src/client-core/plugin/builtin/fixture/index.ts
export const builtinFixtures = {
  tag: tagFixture,
} satisfies { [name in keyof typeof builtinPluginDefs]: Fixture }

// test/src/client-core/plugin/builtin/convergence.spec.ts
test.each(Object.keys(builtinPluginDefs))('%s', async (name) => {
  const violations = await checkConvergence(name, builtinFixtures[name], {
    snapshot: { dir: builtinPluginDir, update },
  })
  expect(violations.map(describeViolation)).toEqual([])
})
```

- helper は `test/src/helper/convergence.ts` に置く (`defineFixture`、`checkConvergence`、`describeViolation`、固定ファイルの一覧の検査)。形式の固定と同じく、違反を値の一覧で返す
  - 理由: 誤用を見つけることを helper のテストで確かめられる (違反が出ることを `expect` できる)
- fixture はテストの側 (`test/src/client-core/plugin/builtin/fixture/<名前>.ts`) に置く。client-core はテストの helper に依存しないため
- 固定ファイルは形式の固定の隣 (`client-core/src/plugin/builtin/<名前>/convergence.json`) に置く。プラグインごとの固定がひとところに集まる
- fixture の一覧は `satisfies` で `builtinPluginDefs` の名前ごとに求める。足りない名前も余分な名前も型エラーになる。
  spec でも、一覧の名前ごとに fixture があることを確かめる (型の検査を通さずにテストだけを走らせた場合)
- `checkConvergence` の第 1 引数は、固定とプラグインごとの replay の主役になるプラグインの名前。fixture の定義に、そのプラグインが含まれていなければ例外にする
- ビルトイン以外のプラグイン (テスト用のプラグイン、他のパッケージのプラグイン) は、`snapshot` を渡さずに呼ぶ。固定ファイルを読みも書きもしない

### 2. 端末と同期

- fixture の端末は `setupPlugins` で作る。actorId は固定の `'actor-a'` と `'actor-b'`、user は端末ごとの変数を返す関数にし、`setUser(user)` で変える (既定は null)
- `a.plugins` / `b.plugins` は `pluginRuntime.expose(plugins)` の公開面 (operator / can / core / table)
- `sync()` は、a と b のそれぞれのログの全件をもう一方の `applyReceived` に渡す (ログの順。既にあるものはログが除く)。双方向で、呼んだあとは 2 端末が同じ operation を持つ
- fixture が終わったら helper が最後に `sync()` を呼び、a のログの全件を確かめる operation の集合とする。fixture の中の operator の例外 (`NotAllowedError` など) はそのまま検査の失敗になる

### 3. 決定的な生成

- fixture の実行 (端末の用意から最後の `sync()` まで) の間だけ、次を差し替え、`finally` で戻す
  - `crypto.randomUUID` と `crypto.getRandomValues`: 固定の seed の擬似乱数 (helper に持つ小さな生成器) から作る
  - `Math.random`: 同じ擬似乱数
  - `Date`: vitest の偽の時計 (`vi.useFakeTimers({ toFake: ['Date'] })`) で固定の時刻から始め、operator を呼ぶたびに 1 ms 進める
    (公開面の operator を包む)。operation の id の時刻と `meta.time` が、呼んだ順に揃って増える
- 生成の seed は届ける順の seed と別の定数にする (届ける順の seed を変えても固定ファイルは変わらない)
- 検査は fixture を 2 回実行し、operation の列 (id、plugin、actor、seq、lamport、type、version、user、body) が違えば `nondeterministic` の違反にして、それ以降の検査をしない
  - 理由: 差し替えていない乱数 (node の `crypto.randomBytes`、`performance.now` など) を使うと、固定と比べるたびに「古い」になり、更新しても直らない。原因をそのまま示す
- 比べた案 (proposal の未決事項の決め方を参照): 最初に作った operation を固定の入力にする / ID の生成元を DI で入れる

### 4. 届ける順

確かめる operation の集合を、それぞれ新しい端末 (`setupPlugins` に同じ定義) に受信させる。

| 順の名前              | 受信のさせ方                                                                                                 |
| --------------------- | ------------------------------------------------------------------------------------------------------------ |
| `replay`              | ログの順 (`compareOperations`) で、1 回の `applyReceived` にまとめる。比べる基準                             |
| `reverse`             | ログの逆順で、1 件ずつ (参照先が最後に届き、waiting の再試行が連なる)                                        |
| `random(seed=S)#i`    | seed S から作った i 番目の順列を、ランダムな大きさ (1 から残り全部) の区切りに分けて、区切りごとに受信させる |
| `a`、`b`              | fixture を実行した端末 (手元の operator と受信が混ざる)                                                      |
| `replay:<プラグイン>` | そのプラグインの operation だけをログの順で (決定 6)                                                         |

- ランダムな順は既定で 8 通り、seed は固定の値。`CONVERGENCE_SEED` と `CONVERGENCE_ROUNDS` で変えられる
- 受信させ終えたあとで `retryUnapplied` を呼ばない。起動時の再試行で broken が直ると、普通の例外を投げる誤用が隠れるため
- 順序の性質: ログの順は因果の順を守る (参照先を見てから作った operation は lamport が大きい) ので、`replay` で waiting は起きないはずである。
  ほかの順では waiting が起き、参照先の受信のあとで再試行される

### 5. 比べ方

- 状態: 端末ごとに、確かめる operation それぞれの `getStatus`。broken のエラーは `broken` の event から取っておく
- テーブルの dump: 読み込んだプラグイン (依存先を含む) ごとに、自分の `table` の全行と、宣言した索引の提供者のテーブルのうち `source` が自分の行。
  形は `{ [プラグイン]: { [SQL のテーブル名]: 行[] } }`。行は sql-store の `select` で読み (型どおりの値)、キーを並べた JSON の文字列で並べる (行の順は問わない)
- 違反の種類:
  - `unapplied`: 順の名前、operation (plugin、type、id)、状態、broken ならエラー
  - `statusMismatch`: 順の名前、operation、その順の状態、`replay` の状態
  - `tableMismatch`: 順の名前、プラグイン、テーブル、その順の行、`replay` の行
- 基準を `replay` にする理由: 作り直し ([4]) の結果がログの順の replay であり、届いた順の結果がそれと一致することが前提だから (「テーブルは作り直す」)

### 6. プラグインごとの replay

- 確かめる operation の集合に現れるプラグインごとに、新しい端末 (同じ定義をすべて読み込む) にそのプラグインの operation だけをログの順で受信させ、
  そのプラグインの operation の状態と、そのプラグインの分の dump を `replay` と比べる。違反の種類は決定 5 と同じで、順の名前は `replay:<プラグイン>`
- 見つかるもの: consume (か allow) が持ち出した関数や生の SQL で、他のプラグインのテーブルを読むこと。依存先の行が無い端末で結果が変わる
- 意味: その端末は、依存元のプラグインを入れていない端末 (tag だけの端末は label の operation を受け取らない) と、プラグインごとの作り直し ([4]) の模型になる

### 7. 収束の固定ファイル

```jsonc
{
  "format": {
    "versions": { "attach": 1, "detach": 1, "saveTag": 1 },
    // 自分と宣言した索引の提供者のテーブル定義の直列化 (format-lock と同じ) の、キーを並べた JSON の SHA-256
    "tables": "3f2a..."
  },
  // そのプラグインの operation と、`replay:<プラグイン>` での状態 (ログの順)
  "operations": [{ "id": "...", "plugin": "tag", "type": "saveTag", "status": "applied", ... }],
  // `replay:<プラグイン>` でのそのプラグインの分の dump (SQL のテーブル名 -> 行)
  "rows": { "tags": [...], "tag_records": [...], "searchable_records": [...] }
}
```

- 固定するのは主役のプラグインの分だけ。依存先の表は比べるが、依存先の固定ファイルに任せる。テーブル定義の記録には索引の提供者のものも含める
  (提供者のテーブル定義を変えたら、索引を書く全プラグインを作り直す。architecture.md の「他のプラグインの実データは operation で変え、派生データは手元で作る」)
- テーブル定義は値ではなくハッシュで持つ。中身は format.json にあり、ここでは「固定したときと同じか」だけを比べる
- 規則 (上から順に当てはめる):

  | 状態                                                                                       | 通常の実行         | 更新用の実行 (`UPDATE_FORMAT=1`) |
  | ------------------------------------------------------------------------------------------ | ------------------ | -------------------------------- |
  | 固定ファイルが無い                                                                         | `missingSnapshot`  | 書く                             |
  | `format` が今と同じで、固定の operation を今のコードで replay した状態か dump が固定と違う | `changedConsume`   | 書かない (失敗のまま)            |
  | 今の fixture の operation・状態・dump か `format` が固定と違う                             | `outdatedSnapshot` | 書き直す                         |
  | 同じ                                                                                       | 通る               | 書かない                         |

- 固定の operation の replay は、`format` が今と同じときだけ行う。版が上がっていると古い版の operation は consume できない (upcaster が無い)
- `changedConsume` の文は、直し方 (過去の operation にも新しい意味を及ぼすなら版を上げて中身を変えない upcaster を足す、及ぼさないなら版を上げて古い版の consumer を残す。
  どちらも [1] の upcaster か版ごとの consumer が要る) を示す
- 収束の検査 (決定 4〜6) の違反があるときは、固定ファイルを書かない
- 固定ファイルのあるディレクトリの名前がビルトインのプラグインの一覧に無ければ `unknownSnapshot`
- 書くときは format-lock と同じく prettier で整形する

### 8. helper 自体のテスト (`test/src/helper/convergence.spec.ts`)

- 誤用のプラグインはこの spec の中に定義する (他で使わないため)
  - 参照先の行が無いと普通の例外を投げる consumer → `unapplied` (broken)
  - consume で `crypto.randomUUID()` を行に書く → `tableMismatch`
  - tag に依存し、consume で `tags` を生の SQL で読み、行が無ければ `WaitingError` を投げる → `replay:<プラグイン>` だけで `unapplied` (waiting)
  - operation の関数で node の `crypto.randomBytes` を使う → `nondeterministic`
- 固定の規則は、版・consume の書く値・テーブルの列を引数で変えられる小さなプラグインを作り、一時ディレクトリ (`fs.mkdtemp`。`afterAll` で消す) の固定ファイルで、
  specs の「consume の処理だけの変更」「古い固定ファイル」「一覧に無いプラグインの固定ファイル」のシナリオを通しで確かめる
- テスト用の item と label の fixture を、固定ファイルなしで通す。item の fixture が item の ID を引けるよう、item の core に名前から ID を引く関数を足す
- fixture の受け取るもの (同じ lamport、user の切り替え) と、生成が決定的であること・差し替えが戻ることを確かめる

### 9. tag の fixture と手書きのテスト

- tag の fixture は、2 端末でのタグの作成、同期のあとの同じ組への並行な付け外し (同じ lamport)、付けたことの無い組の `detach`、同期のあとの付け直しを含める。
  逆順とランダムな順で、タグより先に付け外しが届く (waiting から applied になる) 場合が自然に起きる
- tag.spec.ts の「同じ組の付け外しは、届く順によらず同じ tagRecords に収束する」を消す。LWW の個別の振る舞い (遅れて届いた古い attach、付いていない組の detach、
  同じ lamport の id での決着、タグより先に届いた attach、再度の consume) のテストは残す

## Risks / Trade-offs

- [差し替えていない乱数や時刻の出どころを使うプラグイン] → 2 回の生成の比較で `nondeterministic` として見つける。差し替えの対象は helper の 1 か所にまとめる
- [固定の seed では、試す順が毎回同じ] → 環境変数で seed と回数を変えて探せる。逆順は waiting が最も連なる順として必ず試す
- [consume の変更と同時にテーブル定義に無関係な列を足すと、`changedConsume` にならない] → 規則の限界として受け入れる (テーブル定義が変われば作り直しは走るので、手元の表はずれない)
- [索引の提供者の書き口の処理だけを変えると、元のプラグインの `changedConsume` になる] → 提供者は版を持たないので、提供者のテーブル定義を変えて作り直しを走らせる。違反の文で示す
- [fixture に無い入力での意味の変化は見つからない] → architecture.md の「収束のテスト」の限界のまま
- [偽の時計が fixture の中のタイマーに効く] → `toFake: ['Date']` だけにし、`setTimeout` などは本物のままにする
- [`satisfies` の型の検査はテストの実行では効かない] → spec でも一覧の名前ごとに fixture があることを確かめる
