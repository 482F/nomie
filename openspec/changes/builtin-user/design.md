# Design

## Context

- 動機は proposal.md の Why、要件は specs/current-user・specs/builtin-user・specs/operation-log
- 今の user の出どころは `initOperationLog` の引数 `currentUser` 関数で、`recordLocal` が 1 回の記録につき 1 回だけ呼ぶ。`operationLog.currentUser()` がそれを返し、
  pluginRuntime の `can` はそれで allow を評価する (`client-core/src/operation-log.ts`、`client-core/src/plugin-runtime.ts`)。client-web は関数を渡していない
- test の helper は、`setupPlugins` (`test/src/helper/client-core.ts`) と c2c の端末 (`test/src/helper/c2c.ts`) が `currentUser` 関数のオプションを持ち、
  収束のテストの端末 (`test/src/helper/convergence.ts`) は変数を閉じ込めた関数を渡して `setUser` で書き換える。既存の spec が使う user は `alice`・`bob`・`guest`・`local-user`・`user-<n>` で、どれも handle の規則に合う
- DI (`@my/util/di/injectable.ts`) は、init の時点で依存先を同期的に引くので、依存されるものから順に init する
- allow は consume の中で consumer の前に評価され、手元の operator では偽なら `NotAllowedError`、`WaitingError` ならロールバックして同じエラーで reject する。`can` は `WaitingError` を偽とする
- 書く側の store は `saveAll` (upsert) と `delete` だけを持つ。operation の順序の比較は `compareOperations` (lamport → id。`client-core/src/operation-order.ts`)
- body-schema には文字列の形 (pattern や長さ) を書く手段が無い
- client-web はメモリ上の DB を読み込みのたびに作るので、テーブル定義を足しても移行は要らない

## Goals / Non-Goals

**Goals:**

- オフラインの複数端末で同じ handle を登録・変更しても、届く順・再試行・replay によらず、同じ一覧と表示名になる
- 「手元で作る operation の user は null か規則に合う handle」を、アプリの書き方によらずコアで守る
- 画面 ([3] の 4)・通知 ([3] の 3)・端末の層 ([4]) が、Vue に依存せずログイン中のユーザとその変化を読めるようにする

**Non-Goals:**

- ログイン中のユーザの永続化と、起動時の初期値の読み出し ([4] の端末固有の保存先)
- 退会 (一覧から外す)、handle の変更、ユーザごとのパスワード
- ログインの画面と、画面への公開 ([3] の 4。client-web は部品を init するだけ)
- 受信した operation の付帯情報の user が規則に合うかの検査 (コアの形式は変えない。悪意のある ally は「ワークスペースは公開範囲の最小単位」で許容する。user プラグインの allow だけが handle を検査する)
- メンションの候補の絞り込み (前方一致など) の読み口 (メンションを作るときに、画面の要る形を見てから決める)
- searchable への登録 (ユーザは検索の対象にしない)

## Decisions

### 1. ログイン中のユーザの部品 `currentUser`

`client-core/src/current-user.ts` に置く。

```ts
export const handlePattern = /^[a-z0-9][a-z0-9_-]{0,31}$/
export function isValidHandle(handle: string): boolean

export const currentUserI = di.defineInjectable({
  adapt({}, { initial }: { initial: string | null }) {
    // events: changed: { user: string | null; previous: string | null }
    return {
      addEventListener,      // createTypedEventTarget の addEventListener
      get(): string | null,
      /** 規則に合わない handle は throw (値も event も変えない)。同じ値なら何もしない */
      set(user: string | null): void,
    }
  },
})

/** @param options.initial 初期値。省略すると null。規則に合わなければ用意が失敗する */
export const initCurrentUser = currentUserI.register({ createInternal({}, { initial = null } = {}) { ... } })
```

- 名前は、既存の spec と code の「現在のユーザ」(`currentUser`) に揃える。比べた案: `loginUser`、`session` (どちらも新しい語が増える)
- handle の規則を、user プラグインではなくこのファイルに置く。部品の `set` が規則を検査するので、コアがビルトインのプラグインを import しないため (向きは user → コア)。user プラグインの allow と `login` はここから import する
- 規則は正規化せずに拒否する (大文字を小文字に変えない)。変換は画面の役目にし、コアの判定を 1 通りにする
- event は `set` の中で同期的に出す。`changed` の detail に前の値を持たせ、[3] の 3 の通知や [4] の永続化が差分を作らずに済むようにする
- 比べた案: operationLog の引数の関数をそのまま残し、アプリが `() => currentUser.get()` を渡す。関数の中身はアプリ次第なので、規則に合わない user をコアで止められず、
  `can` の取り直しや通知が変化を知る口も別に要る。部品を DI に置けば、operationLog・pluginRuntime・後の端末の層が同じものを引ける

### 2. operationLog と pluginRuntime は部品に依存する

- operationLog の `dependencies` に `currentUser: currentUserI` を足し、初期化の引数 `currentUser` と、インスタンスのメソッド `currentUser()` を除く。
  `recordLocal` は、これまでと同じく 1 回の記録につき 1 回だけ `currentUser.get()` を読み、生成した operation のすべてに同じ値を付ける
- pluginRuntime の `dependencies` に `currentUser: currentUserI` を足し、`can` は呼んだ時点の `currentUser.get()` で allow を評価する
- DI の init の順は `sqlStore` → `pluginManager` → `currentUser` → `operationLog` → `pluginRuntime` (→ c2c → operationSync) になる
- 比べた案: `operationLog.currentUser()` を残して pluginRuntime はそれを読む。同じ値を読む口が 2 つになり、部品の event は operationLog を通らないので、pluginRuntime が直接読む方が素直

### 3. テーブル

```ts
users = createTableDef(
  'users',
  ({ string, integer }) => ({
    handle: { type: string(), notNull: true },
    /** 登録 (同じ handle の register のうち (lamport, id) が最も先のもの) の表示名・lamport・operation の id */
    registeredName: { type: string(), notNull: true },
    registerLamport: { type: integer(), notNull: true },
    registerOperationId: { type: string(), notNull: true },
    /** 表示名の変更 (同じ handle の rename のうち (lamport, id) が最も後のもの)。無ければ 3 つとも null */
    renamedName: { type: string() },
    renameLamport: { type: integer() },
    renameOperationId: { type: string() },
  }),
  { primaryKey: ['handle'] }
)
```

- 行は常に `register` から作るので、登録の 3 列は notNull にできる。変更の 3 列は、consumer が 3 つとも書くか 3 つとも null のままにする
- 表示名は列に持たず、読むときに `renamedName ?? registeredName` で求める (出どころを 2 つの勝者だけにする)
- 登録時刻は列に持たず、`registerOperationId` (UUIDv7) から `uuidv7Timestamp` で導く (architecture.md の「operation の識別と冪等性」、message の `getVersions` と同じ)。
  勝っている `register` の作成時刻なので、より先の `register` が後から届けば変わる
- 主キーを `handle` にする (`id` 列は持たない)。message の `author` と同じく、他のプラグインはただの文字列で handle を持つ
- 比べた案: `rename` を版のように全部残す別の表 (message の `messageVersions` と同じ形)。表示名の履歴やマージの画面は要らないので、勝者だけを持つ
- 比べた案: 解決した表示名の列を持つ。読む側の COALESCE で足り、勝者を変えるたびに 2 か所を揃える必要が無い

### 4. operation と consumer (冪等性・順序・競合)

- body はどちらも `{ handle: string(), displayName: string() }` (版 1)。`handle` は `ref` にしない (人が決める文字列で、message の `author` などもただの文字列で持つ)
- operation の関数は、どちらも body を 1 つ返すだけで、存在や規則を検査しない (検査は allow に置き、`can` と受信で同じ判定にする)
- `register` の consumer: その handle の行が無ければ、登録の 3 列をこの operation で、変更の 3 列を null で保存する。
  あれば、`compareOperations(meta, { lamport: registerLamport, id: registerOperationId }) < 0` のときだけ登録の 3 列を置き換える (変更の 3 列は保つ)
- `rename` の consumer: 行が無ければ `WaitingError` (allow が先に投げるので、ここには届かない。message の `delete` と同じ守り)。
  変更の 3 列が null か、`compareOperations(meta, { lamport: renameLamport, id: renameOperationId }) > 0` のときだけ変更の 3 列を置き換える
- 冪等性: 同じ operation をもう一度 consume すると (再試行・replay)、比較が 0 になるので何も書かない
- 順序: (`lamport`, `id`) で比べる。同じ lamport の並行な `register` (同期の直後に 2 つの端末で出したもの) は `id` で決まる
- 競合: `register` は先勝ち、`rename` は後勝ち、`rename` は `register` の (`lamport`, `id`) によらず勝つ。
  オフラインが長い端末が一覧の届く前に再登録しても (lamport が大きい `register`)、先の `register` にも既存の `rename` にも負けるので、他の端末で変えた表示名を上書きしない
- どの結果も、届いた operation の集合だけで決まり、届く順によらない (先勝ちと後勝ちは、どちらも集合の最小と最大)

### 5. 許可

```ts
.allow(({ repo }) => {
  // 本人だけ。user が null なら handle と等しくならないので拒否される
  const isSelf = (user: string | null, handle: string) =>
    isValidHandle(handle) && user === handle
  return {
    register: ({ user }, { handle }) => isSelf(user, handle),
    async rename({ user }, { handle }) {
      if (!isSelf(user, handle)) {
        return false
      }
      if (!(await repo.fetchUser(handle))) {
        throw new WaitingError(`user ${handle} has not been registered`)
      }
      return true
    },
  }
})
```

- 本人かどうかは DB を読まない判定なので、届く順によらない。`rename` は本人かを先に判定し、他人の `rename` を待たせずにすぐ ignored にする
- `rename` の `register` 待ちを allow で投げる (message の `edit` と同じ形)。`can.rename` は未登録の handle で偽になる
- 手元の `operator.rename` を未登録の handle で呼ぶと、allow の `WaitingError` でロールバックし、そのエラーで reject する (何も記録しない)。
  ふつうはログインで登録してから変更するので起きない
- 比べた案: 存在の検査を consumer だけに置く。`can.rename` が未登録でも真になり、operator との結果が食い違う

### 6. core

```ts
export type UserView = { handle: string; displayName: string; registeredAt: number }

getUser(handle: string): Promise<UserView | undefined>
/** すべてのユーザ。handle の順 (SQL の `ORDER BY handle`) */
getUsers(): Promise<UserView[]>
```

- `getUsers` は handle の順にする。handle は一意で端末の時計にもよらず、規則で ASCII に限るので SQLite の既定の比較 (バイト順) で決まる。メンションの候補の並びにも使える
  - 比べた案: 登録時刻の順 (時計のずれた端末の登録が前後する)、表示名の順 (一意でなく、空文字がある)
- ページングはしない (ユーザ数は小さい。architecture.md の「未読」の見積もりと同じ前提)
- 表示名が空文字でも core はそのまま返す。handle で代えるのは画面の役目

### 7. ログインの関数

`client-core/src/plugin/builtin/user/login.ts` に置く。

```ts
/**
 * handle でログインする。規則に合わなければ何も変えずに reject。
 * ログイン中のユーザを handle にし、一覧に無ければ register(handle, displayName) を出す。
 * register が失敗したら、ログイン中のユーザを前の値に戻して reject する
 */
export async function login(
  {
    currentUser,
    user,
  }: {
    currentUser: CurrentUser
    user: Pick<
      ExposedFace<LoadedPluginOf<typeof userPluginDef>>,
      'operator' | 'core'
    >
  },
  handle: string,
  displayName = ''
): Promise<{ registered: boolean }>
```

- `set` してから `register` を出す。`register` の allow はその時点のログイン中のユーザと handle を比べるので、この順でないと通らない
- 部品のメソッドにはしない (部品は operationLog より先に init するので、user の公開面を受け取れない)。ただの関数にして、部品と公開面を引数で受け取る
- 公開面は `operator` と `core` だけを受け取る (テストで `register` が失敗する公開面を渡せる)
- 登録済みなら表示名を変えない (`rename` は出さない)。別の端末で登録済みの handle に、一覧が届く前にログインすると `register` を出すが、4 の先勝ちで併合される
- 戻り値の `registered` で、新しく登録したかを返す (画面が初回の案内を出せる)
- 失敗したときに前の値に戻すので、`changed` は 2 回出る (handle へ、前の値へ)。ログインが reject したのにログイン中のまま、という状態を残さないことを優先する
- ログアウトの関数は作らない (`currentUser.set(null)` で足りる)

### 8. test の helper

- `setupPlugins` と c2c の端末の `currentUser` 関数のオプションを、初期値 `user?: string | null` に置き換え、用意した `currentUser` の部品を返す
- 収束のテストの端末の `setUser` は `context.currentUser.set(user)` を呼ぶ。fixture が規則に合わない user を設定すると throw する
- 既存の spec の、変数を閉じ込めた `currentUser` 関数 (`plugin-runtime.spec.ts` の `setupItemPlugins`、`message.spec.ts` の `setup`) は、部品の `set` に置き換える。
  `operation-log.spec.ts` は DI を自分で組むので、`currentUser` の部品を init する形にし、「インスタンスには読む手段だけが残る」の期待から `currentUser` を除く。
  記録する時点の値を 1 回だけ読むことのテスト (呼ぶたびに値が変わる関数) は、1 回の記録で生成した複数の operation が同じ user を持つことのテストに置き換える
- `loadPlugins` の `consume` (ログを介さない) は、これまで通り user に null を付ける

### 9. 収束のテストの fixture

`test/src/client-core/plugin/builtin/fixture/user.ts` に置き、`fixture/index.ts` に載せる。

1. a と b の user を `alice` にし、a は `register('alice', 'Alice')`、b は同期せずに `register('alice', 'アリス')` (同じ handle の並行な登録)。同期する
2. a は `rename('alice', 'Alice A')`、b は同期せずに `rename('alice', 'Alice B')` (並行な変更)。b の user を `bob` にして `register('bob', 'Bob')`。同期する
3. b の user を `alice` に戻して `register('alice', 'old')` (変更のあとの、lamport の大きい後の登録)。同期する

逆順やランダムな順では `rename` が `register` より先に届き、waiting から applied になる。

### 10. 未導入のプラグイン

- user を読み込まない端末は、user の operation をやりとりしない (architecture.md の「導入していないプラグインの operation はやりとりしない」)。ログイン中のユーザの部品はコアにあるので、user を読み込まなくても operation に user は付く
- message などは user に依存しない。投稿者は handle の文字列のままで、一覧に無い (または user を読み込んでいない) ときの表示は画面が handle で代える

## Risks / Trade-offs

- [別の人が偶然同じ handle でログインすると、同じユーザとして扱われる] → 自己申告のログインでは、なりすましと区別できない (proposal の未決事項の決め方)。本当の境界はワークスペースのパスワード
- [悪意のある ally は、規則に合わない user や他人の handle の user で operation を作れる] → 「ワークスペースは公開範囲の最小単位」で許容する。user の一覧が乱されないことだけは allow で守る
- [handle を後から変えられない] → architecture.md の決定 (ID は不変)。表示名で補う
- [ログインの失敗で `changed` が 2 回出る] → 失敗は DB の異常だけで、まれ。リスナは最後の値を正とすればよい
- [未登録の handle での手元の `rename` が `WaitingError` で reject する (拒否のエラーではない)] → `can.rename` で事前に偽が分かる。ログインが先に登録する
- [テスト・アプリの DI の組み立てで `currentUser` の init を忘れると、operationLog の init が失敗する] → 失敗は init の時点で分かる (inject のエラー)。helper と client-web はこの change で直す

## Migration Plan

- ログの形式 (`operations` テーブル) とコアの形式は変わらない。users テーブルは新しく作るだけ
- client-web はメモリ上の DB なので移行は要らない。`usable.ts` に `.init(initCurrentUser)` を `initOperationLog` の前に足す
