# Proposal

## Why

今は受信した operation の consume の失敗を区別せず、どの例外でも未適用として残し、1 件でも適用できるたびに未適用の全部を再試行している。
参照先が未着なだけのもの (後で直る) と、壊れているもの (起動し直してプラグインが新しくなるまで直らない) が同じ扱いなので、
直らないものを受信のたびに繰り返し、画面にも同じ「失敗」として出る。
また、所有者などに応じた許可の判定 (allow) が無いので、他人の record を編集する operation も適用されてしまう。
通知の判定 ([3] 以降) の前提になる「初めて適用した operation」を知らせる口も無い。

backlog の [2]「プラグインの面と派生データの書き口」の 3 つ目の change にあたる (1 つ目の `plugin-faces` と 2 つ目の `derived-index-writer` は作成済み)。
architecture.md の「consume の失敗の扱い」「許可と表示の判定を分ける」「通知は consume の外で決める」を実装する。

## What Changes

- 受信した operation の consume の結果を 4 つに分ける
  - applied: 適用した
  - ignored: allow で拒否した。失敗にはせず、適用済みとして扱う
  - waiting: consumer か allow が `WaitingError` を投げた (参照先が未着)。FK 違反などの普通の例外は waiting にしない
  - broken: それ以外の例外と、新しすぎる operation (知らない type、新しすぎる版)
- **BREAKING** ログの `applied` 列 (0 / 1) を `status` 列 (`'applied' | 'ignored' | 'waiting' | 'broken'`) に置き換える。移行は作らない
- 再試行の仕方を分ける。waiting は新しい operation を 1 件以上適用できたときに再試行し、broken は `retryUnapplied` (起動時など) だけで再試行する
- 定義の builder に `WaitingError` を足す (`throw new WaitingError(reason)`)
- 定義の builder に `.allow(({ repo }) => ({ <type>: ({ user }, body) => boolean | Promise<boolean> }))` を足す
  - type ごとに任意で、書かない type は許可する。`repo` は読む側のリポジトリだけ。第 1 引数は `{ user }` だけ
  - 受信した operation が拒否されたら ignored。手元の operator の operation が 1 つでも拒否されたら、何も記録せずに reject する
- 公開面に `can.<type>(...operator の引数)` を足す。operation を生成し、混ざった他のプラグインの分も含めて、ログイン中のユーザで全部が許可なら真を返す。
  記録も consume もしない。allow が `WaitingError` を投げたら偽
- **BREAKING** plugin-runtime の event を変える
  - `operated` を `applied` に統合する。`applied` は `{ operations, origin: 'local' | 'received' }` で、コミットの後に出す。
    手元の operator は 1 回の呼び出しで 1 回、受信 (再試行を含む) は 1 件ずつのコミットの後に 1 件ずつ出す。
    waiting や broken から後で適用されたものは出し、ignored では出さない。operation-sync は origin が `local` のものを配布する
  - `consumeFailed` を `broken` に置き換える。waiting では event を出さない

### 未決事項の決め方

backlog の [2] の 3 に書いた方針は、2026-11-10 の explore で決めたものをそのまま採る。この change の起票時に次を決めた (2026-11-12、ユーザーと確認)。

- waiting の示し方: helper の関数ではなく、`WaitingError` のクラスを export して `throw new WaitingError(reason)` と書く
  (`throw` が見えるので、その場で抜けることが読んで分かるため)
- ログの列: `applied` を `status` の 4 値の文字列に置き換える。ignored もログで applied と区別でき、後から調べられる。
  試用中はワークスペースを捨てる前提 (architecture.md の「使い始めと形式の変更」) なので、移行は作らない
- event: `operated` と `applied` を分けずに `applied` に統合する (手元の operator の成功では両方が同じ operation の一覧になるため)。
  受信分はまとめずに、1 件ずつのコミットの後に出す

次は design で決めた (backlog に無い細部)。

- allow の戻り値は `boolean | Promise<boolean>` にする (読む側のリポジトリが非同期のため)
- `can` は今の DB の状態で allow を評価する (consume を試さない)。同じ呼び出しで前の operation が作るものを後の operation の allow が読むと、未着として偽になりうる
- 受信して記録しただけの operation の status は waiting から始める (記録と適用は別のトランザクションなので、間で止まっても再試行で拾える)
- 再試行は、1 周で 1 件以上を適用できたら、waiting をもう 1 周試す (waiting どうしの前後関係で取り残さない)
- 作り直しの replay では `applied` を出さないことは、作り直し ([4]) を作るときに守る (この change に replay は無い)

## Capabilities

### New Capabilities

- `operation-permission`: allow の定義 (type ごと、受け取るもの)、consume の前の評価と拒否の扱い (受信は ignored、手元は reject)、
  公開面の `can`

### Modified Capabilities

- `plugin`: 構成と各部分が受け取るものに `allow` を足す。`WaitingError` を足す。画面向けの公開に `can` と、拒否された operator の reject を足す
- `operation-log`: 受信した operation の適用の結果を 4 つに分ける、ログの status、再試行の対象の分け方、失敗の通知 (`broken`) と適用の通知 (`applied`)、
  新しすぎる版を broken にする

## Impact

- client-core: `plugin/definer/index.ts` (`.allow`、`WaitingError`、consume の中の allow の評価)、`plugin/type.ts` (定義・読み込んだプラグイン・公開面の型)、
  `plugin-manager.ts` (allow に読む側のリポジトリを渡す)、`plugin-runtime.ts` (分類、status、再試行、event、`can`)、
  `operation-log.ts` (`status` 列、未適用の一覧の絞り込み、現在のユーザの取り出し)、`operation-sync.ts` (`applied` の購読)
- client-web: `usable.ts` の `consumeFailed` の購読を `broken` にする
- test: plugin-runtime、operation-log、operation-sync、definer (型と補完)、helper のテスト用プラグイン (item の note が `WaitingError` を投げる、allow の例)
- ログのテーブルの DDL が変わる (コアの形式と operation の外枠、c2c のメッセージは変わらない。同期の振る舞いも変わらない)
- ビルトインのプラグイン (tag) には allow を書かない。形式の固定ファイルは変わらない
- pinipi と tsutil は変えない
