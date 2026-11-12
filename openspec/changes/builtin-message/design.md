# Design

## Context

- 動機は proposal.md の Why、要件は specs/builtin-message
- ビルトインのプラグインは tag だけで、索引の提供者は searchable だけ。プラグインの定義は `definePlugin()` の builder で、
  `.dependencies` / `.indexes` / `.table` / `.repository` / `.schema` / `.consumer` / `.allow` / `.operation` / `.core` を持つ (`client-core/src/plugin/definer/index.ts`)
- consumer は第 1 引数に付帯情報 `{ id, lamport, actor, user, time }`、第 2 引数に body を受け取る。allow は `{ user }` と body を受け取り、`boolean | Promise<boolean>` を返すか `WaitingError` を投げる。
  allow は consume の中で consumer の前に評価され、偽なら ignored、`WaitingError` なら waiting (受信分)。手元の operator では reject する
- operation の関数は自分の body を 1 つ返し、その後に依存先の operation を続けられる。記録の前に動くので、throw すれば何も残らない
- 書く側の store は `saveAll` (upsert) と `delete` だけを持つ (UPDATE 文は無い)。外部キーは有効
- tag の `attach` は、タグが無ければ consumer が `WaitingError` を投げ、record の存在は検査しない
- searchable の書き口は `put(tableDef, recordId, { createdAt? })` と `remove(recordId)`。`type` は `tableDef` の名前
- `uuidv7()` (`@my/util/id/uuidv7.ts`) は `Date.now()` と `crypto.getRandomValues` で作る。収束のテストの fixture の実行中は両方が差し替わるので決定的になる
- client-web はメモリ上の DB を読み込みのたびに作るので、テーブル定義を変えても移行は要らない

## Goals / Non-Goals

**Goals:**

- オフラインの複数端末で同じ message を編集しても、届く順・再試行・replay によらず、同じ版の集合・同じ heads・同じ表示になる
- 画面 (4・5 の change) が、timeline・1 件・版の一覧を core から読めるようにする

**Non-Goals:**

- 画面、`defineUi`、thumbnail (4 の change)、競合のマージを提案する画面と共通の祖先の計算 (5 の change)
- 変更の通知 (3 の change)、user の一覧とログイン (2 の change)
- 検索の実行器と `query` ([5])、全文検索の索引
- note のリンクとバックリンク、reaction と file、未読
- timeline の各件に付いたタグをまとめて取る口 (4 の change で、画面の要る形を見てから決める)
- 同じ `messageId` の `post` が 2 つ来たときの扱い (UUIDv7 の衝突か、悪意のある ally。architecture.md の「ワークスペースは公開範囲の最小単位」で許容する)
- タグの ID を UUIDv7 にすること (tag の既存の TODO のまま)

## Decisions

### 1. テーブル

```ts
messages = createTableDef('messages', ({ string, integer, boolean }) => ({
  id: { type: string(), notNull: true },
  /** 投稿者 (post の operation の user) */
  author: { type: string() },
  /** 作成時刻 (post の operation の作成時刻) */
  createdAt: { type: integer(), notNull: true },
  deleted: { type: boolean(), notNull: true },
}))

/** 版。id は版を作った operation (post か edit) の id */
messageVersions = createTableDef('messageVersions', ({ string, integer }) => ({
  id: { type: string(), notNull: true },
  messageId: { notNull: true, references: messages.columns.id },
  text: { type: string(), notNull: true },
  /** 版を作った operation の user と lamport (表示の LWW に使う) */
  user: { type: string() },
  lamport: { type: integer(), notNull: true },
}))

/** 版の bases。1 行が (版, 元にした版) の 1 組 */
messageVersionBases = createTableDef(
  'messageVersionBases',
  ({ string }) => ({
    messageId: { notNull: true, references: messages.columns.id },
    versionId: { notNull: true, references: messageVersions.columns.id },
    // 元にした版はまだ届いていないことがあるので、外部キーにしない
    baseId: { type: string(), notNull: true },
  }),
  { primaryKey: ['messageId', 'baseId', 'versionId'] }
)
```

- bases を別の表に持ち、heads を SQL の `NOT EXISTS` で求める。主キーを (`messageId`, `baseId`, `versionId`) にして、heads の判定 (その message の bases に版の ID があるか) に主キーの索引を効かせる。
  `versionId` で一意なので (`versionId`, `baseId`) と同じ一意性になる
  - 比べた案: 版の行に bases を JSON の文字列で持つ (`json_each` で展開すれば heads は求まるが、索引が効かず、列の型も文字列になる)
- bases の行に `messageId` を持たせ、heads は同じ message の bases だけで判定する。他の message の版を bases に入れた operation (誤りか悪意) が、別の message の heads を変えないため
- 版の作成時刻は列に持たず、版の ID (operation の id、UUIDv7) から導く (architecture.md の「operation の識別と冪等性」と同じく、出所を 1 つにする)
- 削除は `messages.deleted` の真偽値だけで表す。削除が常に勝つので、最後に書いた operation の (`lamport`, `id`) は要らない

### 2. 版の ID は operation の id

- `post` の版の ID は `post` の operation の id、`edit` の版の ID はその `edit` の operation の id にする。body に版の ID を持たせない
  - 理由: operation の id はログの中で一意で、既に付帯情報にある。architecture.md の「版の参照 (note の bases、reaction の取り消し) は operation の id を body に入れる」に合う
  - 比べた案: operation の関数で版の ID を作って body に入れる (body が大きくなり、版の ID と operation の id の 2 つの一意な値ができる)
- message の ID は operation の関数で `uuidv7()` で作り、`post` の body に入れる。tag の `attach` の `recordId` に同じ ID を使うため、operation の関数の中で決まっている必要がある
  - message の ID を `post` の operation の id にする案は、operation の id が記録の時に決まり、operation の関数から見えないので採れない

### 3. heads と表示する版

```sql
-- message ごとの heads。表示する版 (LWW で勝つもの) が先
SELECT v.* FROM message_versions AS v
WHERE v.message_id IN (...)
  AND NOT EXISTS (
    SELECT 1 FROM message_version_bases AS b
    WHERE b.message_id = v.message_id AND b.base_id = v.id
  )
ORDER BY v.message_id, v.lamport DESC, v.id DESC
```

- heads は集合 (版の集合と bases の集合) から計算するので、届く順によらず同じになり、bases のために waiting にする必要も無い
- 表示する版は heads のうち (`lamport`, `id`) が最も後のもの。SQLite の文字列の比較 (BINARY) は、UUID の 16 進の文字列で `compareOperations` の `<` と同じ順になる
- 元にした版より後の版が先に届くと、一時的に元にした版の前の版が heads に残り、競合に見える (Risks)
- heads が 0 件の message は、版のうち (`lamport`, `id`) が最も後の版を heads とみなす (その message だけ追加の SQL を 1 回読む)。
  手元で作る版の `bases` は手元にある版だけなので、`bases` が循環した受信分 (悪意のある ally。自分の id を `bases` に入れる 1 件の `edit` でも起きる) でだけ起きる。
  その heads を `bases` にした `edit` はどの `bases` にも入っていない版になるので、画面の普通の編集で heads が元に戻る
  - 比べた案: throw する (その message を含む timeline のページ全体が読めなくなる) / その message を飛ばす (1 ページが `limit` 件より少なくなり、0 件なら画面が timeline の終わりと見なす)
- heads を表に持たない (consume のたびに更新する案)。届く順によって途中の値が変わり、収束のテストで比べる表に計算の途中が入るため、読むときに計算する

### 4. operation の関数

```ts
.operation(({ repo, plugins }) => ({
  async post(text: string, tagIds: Tag['id'][] = []) {
    const messageId = table.messages.columns.id.as(uuidv7())
    const attaches = await Promise.all(tagIds.map((tagId) => plugins.tag.operation.attach(tagId, messageId)))
    return [{ messageId, text }, ...attaches.flat()]
  },
  async edit(messageId: Message['id'], bases: Version['id'][], text: string) {
    // bases が空か、手元にあるその message の版でない ID を含めば throw する
    return [{ messageId, bases, text }]
  },
  delete: (messageId: Message['id']) => [{ messageId }],
}))
```

- `edit` の bases は、手元にあるその message の版であることを operation の関数で確かめる (画面の誤りで、届いていない版や他の message の版を元にした版を作らないため)。
  受信した `edit` の bases は確かめない (他の端末では、元にした版がまだ届いていないことがある)
- bases を空にした `edit` を許すと、元の版と並ぶ新しい根ができ、heads から外せない。手元では作らせない (受信したものは、そのまま heads が増えるだけで収束する)
- 手元に無いタグを付けた `post` は、tag の `attach` の consumer が `WaitingError` を投げ、手元の operator は全体をロールバックして reject する (tag の既存の振る舞い)

### 5. consume と許可

- `post`: `messages` に (`author` = `meta.user`、`createdAt` = `meta.time`、`deleted` = false)、`messageVersions` に `post` の版を保存し、`derived.searchable.put(table.messages, messageId)` を呼ぶ (作成時刻の既定は `meta.time`)
- `edit`: 版と bases の行を保存する。`messages` と searchable は変えない (削除済みでも削除済みのまま)。同じ bases の ID が重なっても主キーで 1 行になる
- `delete`: `messages` の行を読み、`deleted` を真にして保存し、`derived.searchable.remove(messageId)` を呼ぶ。既に削除済みでも同じ結果になる (冪等)
- allow: `edit` と `delete` は `repo.fetchAuthor(messageId)` で投稿者を読み、行が無ければ `WaitingError`、あれば `author === user` を返す。`post` には書かない
  - 未着を allow で示す (consumer ではなく)。許可の判定が投稿者を読むので、判定の前に `post` が要る。consumer に届く時点では行があるので、外部キーの違反 (broken) にならない
  - 投稿者は `post` の後で変わらないので、allow の結果は届く順によらない
- 冪等性: 再試行と replay は、未適用の operation か空のテーブルからしか consume しない。`post` と `edit` は operation の id を主キーにした upsert、`delete` は真偽値の上書きなので、同じ operation を 2 度 consume しても行は変わらない

### 6. core の読み取り

```ts
type Cursor = { createdAt: number; id: Message['id'] }
type MessageView = {
  id: Message['id']; author: string | null; createdAt: number; deleted: boolean
  /** 表示する版 */
  versionId: Version['id']; text: string
  /** heads。表示する版が先 */
  heads: Version['id'][]
  conflicted: boolean   // heads が 2 つ以上
  edited: boolean       // 版が 2 つ以上
}
core: {
  getMessage(messageId): Promise<MessageView | undefined>
  getTimeline(opt: { limit: number } & ({ before?: Cursor; after?: never } | { after: Cursor; before?: never })): Promise<MessageView[]>
  getVersions(messageId): Promise<{ id; text; user; lamport; time; bases: Version['id'][] }[]>
}
```

- timeline は、`messages` の 1 ページ (削除済みを除き、(`createdAt`, `id`) の順に `limit` 件) を読み、その ID の heads と版の数を 1 回ずつまとめて読んで組み立てる (件数によらず 3 回の SQL。heads が 0 件の message があれば、3 の最も後の版をもう 1 回まとめて読む)。
  `getMessage` も同じ組み立てを 1 件で使う
- `before` も `after` も無ければ最新の `limit` 件を、`before` では降順に読んで古い順に並べ直し、`after` では昇順に読む。返す順は常に古い順 (chat の下に新着が来る並び)
  - 新着は「カーソルより後ろを末尾に足す」(architecture.md の「変更の通知」) ので、`after` を持たせる
- 作成時刻は端末の時計 (operation の id) によるので、時計がずれた端末の投稿は前後する (architecture.md の「operation の識別と冪等性」で timeline の並び順に使うと決めている)
- `getVersions` は 5 の change のマージの画面が共通の祖先を探すためのもの。版の作成時刻は ID から導く

### 7. 収束のテストの fixture

`defineFixture({ message: messagePluginDef, tag: tagPluginDef }, ...)`。両端末で user を切り替えて、次を含める。

1. a (alice) がタグを作り、同期のあと、タグを付けて投稿する。b (bob) も投稿する
2. b を alice にして、同じ heads を元に a と b が並行に編集する (同期のあとなので同じ lamport。競合)
3. a が両方の heads を元にマージの編集を出し、b が並行に削除する
4. 削除のあとで a が編集する。bob の message を bob が編集する

逆順やランダムな順では、`post` より先に `edit` と `delete` が届いて waiting になり、`post` のあとで applied になる。
他のユーザの編集 (ignored) は、fixture の operator では reject されて作れないので、message.spec.ts で受信させて確かめる。

## Risks / Trade-offs

- [元にした版より後の版が先に届くと、一時的に競合に見える] → 欠番の検知で取り寄せられ、届けば heads は収束する。表示する版は LWW で後の方なので、本文は先に新しくなる
- [悪意のある ally や画面の誤りで、届かない ID を bases に入れた版ができると、その ID は heads から消えない版になる] → 受信分は確かめず許容する (メンバーの中の悪意は許容する前提)。手元では operation の関数が確かめる
- [編集ごとに本文の全体がログに残る] → architecture.md の「note の版」の通り (自動保存を作らず、1 回の保存 = 1 つの edit)。大きい本文の圧縮は作らない
- [投稿者が null の message は、user が null の operation から編集・削除できる] → 画面はログインするまで投稿欄を出さない (4 の change)。自動の取り込みを作るときに見直す
- [`message_versions.message_id` と `messages.created_at` に索引が無い] → 件数が増えて遅くなったら、検索の実行器 ([5]) で実行計画を取るときに足す

## Migration Plan

新しいプラグインを足すだけで、既存の形式は変わらない。client-web はメモリ上の DB なので移行は要らない。
固定ファイル (`message/format.json`、`message/convergence.json`) は `UPDATE_FORMAT=1 pnpm run test` で作る。
