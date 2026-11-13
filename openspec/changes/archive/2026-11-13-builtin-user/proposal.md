# Proposal

## Why

operation の付帯情報の user は付けられるが (`initOperationLog` の `currentUser` 関数)、ワークスペースのユーザの一覧も、ログインする手段も無い。client-web は関数を渡していないので、どの operation の user も null になる。
画面の土台 (ログインの画面と投稿欄、[3] の 4) と変更の通知 ([3] の 3) の前に、同期されるユーザの一覧と、ワークスペースごとのログイン中のユーザを、画面に依存しない形で client-core に作る。

backlog の [3]「message の縦の一本」の 2 つ目の change (「user の一覧とログイン」) にあたる。architecture.md の「ユーザとログイン」の、一覧とログインの部分を実装する。

## What Changes

- ログイン中のユーザを持つ部品 `currentUser` を、ワークスペースの DI スコープごとに置く (client-core)
  - `get()` / `set(handle | null)` / `changed` の event。`set` は handle の規則を検査し、合わなければ throw する。初期値は初期化の引数で渡せる (永続化は [4])
  - ログアウトは `set(null)`、切り替えは `set(別の handle)`
- handle の規則 `^[a-z0-9][a-z0-9_-]{0,31}$` と、規則を検査する関数 `isValidHandle` を export する。大文字は正規化せず拒否する (小文字への変換は画面の役目)
- **BREAKING** (内部 API): operationLog は初期化の引数 `currentUser` 関数を受け取らず、`currentUser` の部品に依存して、記録する時点の値を operation の user に付ける。`operationLog.currentUser()` を除き、pluginRuntime の `can` も部品を読む。
  DI の init は `currentUser` → `operationLog` → `pluginRuntime` の順になる。client-web と test の helper (`setupPlugins`、c2c の端末、収束のテストの `setUser`) も部品を通す
- ビルトインのプラグイン `user` を足す (`builtinPluginDefs` に載せる)。依存先と索引は無い
  - operation の type を 2 つ足す (どちらも版 1): `register(handle, displayName)` と `rename(handle, displayName)`
  - 表示名: `rename` があれば (`lamport`, `id`) が最も後のもの、無ければ `register` のうち (`lamport`, `id`) が最も先のもの (先勝ち)。同じ handle の `register` が複数あれば同じ人として併合する
  - 許可: どちらも、handle が規則に合い、かつ operation の user が handle と等しいときだけ (本人だけ)。`rename` は、その handle の `register` が未着なら `WaitingError` (waiting)
  - core に読む関数を足す: 1 件 (`getUser(handle)`)、一覧 (`getUsers()`。handle の順)
- ログインの関数 `login(...)` を足す: handle の規則の検査 → `currentUser.set(handle)` → 一覧に無ければ `register`。部品と user プラグインの公開面を受け取るただの関数にする
- 形式の固定ファイル (`user/format.json`) と、収束のテストの fixture と固定ファイル (`user/convergence.json`) を足す

### 未決事項の決め方

起票の前の explore で次のように決めた (2026-11-12、ユーザーと確認)。

- ログインは自己申告だけで、ユーザごとのパスワードは持たない。ワークスペース DB は全メンバーが読めるので、ハッシュを置いても画面の上でしか遮れず、本当の境界はワークスペースのパスワードにある。
  後から type を足して後付けできる。architecture.md の「パスワードの検証は表面上でよい」は、完了時に書き直す
- 同じ handle は同じ人として併合する。別の人が偶然同じ handle を選んだ場合は見分けない (自己申告なので、なりすましと同じ扱い)
- operation を `register` と `rename` の 2 種類にする。1 種類の LWW だと、オフラインが長い端末 (lamport が大きい) が一覧の届く前に再登録したとき、他の端末で意図して変えた表示名を上書きするため
- `register` より先に `rename` を受信したら待つ (message の `edit` が `post` を待つのと同じ形)。users の行は常に `register` から作られ、登録の列を notNull にできる
- 許可は本人だけ (handle が規則に合い、operation の user が handle と等しい)。ログインは、ログイン中のユーザを先に set してから `register` を出すので、そのまま通る
- handle を ASCII の小文字・数字・`_`・`-` に限る。日本語の本文には語の区切りが無いので、メンション `@alice` の終わりを決めるには ASCII に限る必要がある。紛らわしい文字を避けられ、URL と query でエスケープが要らない。
  検査は allow に置く (body-schema に文字の制限を書く手段が無く、tsutil を広げるのは範囲外)。表示名には制限を付けない (空文字なら画面は handle を出す)
- ログイン中のユーザを client-core の部品にする (案 β)。「手元で作る operation の user は null か規則に合う handle」をコアの不変条件にでき、
  `can` の取り直し・[3] の 3 の通知・[4] の端末の層が、Vue に依存せず変化を知れる。web が無くてもログインの挙動を統一できる
- ログインの一連の流れも client-core の関数にする。DI の順 (`currentUser` → `operationLog` → `pluginRuntime`) のせいで部品のメソッドにはできないので、部品と公開面を受け取る関数にする
- message は user プラグインに依存しない (allow は operation の user の文字列を比べるだけ)
- 範囲外: ログイン中のユーザの永続化 ([4])、退会 (一覧から外す)、ログインの画面 ([3] の 4)

propose で決めた細部 (テーブルの列、読み口と部品の名前、`getUsers` の順、`login` の引数と失敗時の扱い) は design.md に書く。

## Capabilities

### New Capabilities

- `current-user`: ワークスペースごとのログイン中のユーザの部品 (取得・設定・変化の event・初期値) と、handle の規則
- `builtin-user`: ユーザの登録と表示名の変更 (先勝ちの登録と後勝ちの変更)、本人だけの許可、一覧と 1 件の読み取り、ログインの関数、形式と収束の固定

### Modified Capabilities

- `operation-log`: 「手元で生成した operation のユーザ」の出どころを、初期化に渡す関数から、同じ DI スコープの `currentUser` の部品に変える

## Impact

- client-core: `current-user.ts` を足す。`operation-log.ts` (依存に `currentUser` を足し、`currentUser` の引数とメソッドを除く) と `plugin-runtime.ts` (`can` が部品を読む) を変える。
  `plugin/builtin/user/` (`index.ts`、`table.ts`、`login.ts`) を足し、`plugin/builtin/index.ts` の `builtinPluginDefs` に載せる
- 固定ファイル: `plugin/builtin/user/format.json` と `plugin/builtin/user/convergence.json` (どちらも `UPDATE_FORMAT=1 pnpm run test` で作る)
- test: helper の `client-core.ts` (`setupPlugins`)・`c2c.ts`・`convergence.ts` の user の渡し方、`currentUser` を使う既存の spec (`operation-log.spec.ts`、`plugin-runtime.spec.ts`、`message.spec.ts`)、
  新しい `current-user.spec.ts` と `plugin/builtin/user.spec.ts`、fixture `plugin/builtin/fixture/user.ts`
- client-web: `usable.ts` の DI の組み立てに `currentUser` を足す (初期値は null)。`builtinPluginDefs` を読み込むので user も読み込まれる。画面は変えない ([3] の 4)
- document: `architecture.md` の「ユーザとログイン」(パスワードの記述と状態)・「利用者とワークスペース」の状態・全体像の依存、`backlog.md` の [3] の 2、CLAUDE.md の構成の説明
- ログの形式 (`operations` テーブル)・コアの形式・同期の振る舞いは変わらない。tag・message・searchable・tsutil・pinipi は変えない
