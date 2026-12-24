# Proposal

## Why

端末 DB (`/nomie/terminal`) の 1 つの表 `registrations` が、この端末のすべてのワークスペースの登録を持つ。
そのため、端末 DB の形式が変わるか壊れると、用意そのものが失敗し、すべての登録を失う (戻すにはサイトのデータを消す)。
ワークスペースごとのデータは、ワークスペース DB と中身の DB が `/nomie/workspaces/<actorId>` の下にあるのに、登録だけが外にある。

2026-12-24 にユーザーが、端末固有の DB をワークスペースごとに分けて、ワークスペースのフォルダに入れることを希望した
(`document/backlog.md` の「遅延読み込みと添付ファイル」の 1)。次の 2 (登録にプラグインを足す口) と 3 (file プラグイン) は、登録の形が決まってから作る。

## What Changes

- ワークスペースごとのフォルダ `/nomie/workspaces/<フォルダの ID>` に、DB を 3 つ置く
  - ワークスペース DB (同期するもの。今と同じ場所。フォルダの直下)
  - **端末固有の DB** (新しい。`local`): 登録 (識別子・登録した順・接続の設定・開くプラグインの名前・actorId・ログイン中のユーザ) と、プラグインの端末固有の値 (`device_values`。中身の DB から移す)
  - 中身の DB (`blobs`。今と同じ。捨ててよいものだけを持つ)
- フォルダの ID は、フォルダを作るときの乱数にし、actorId と分ける。今あるフォルダは、今の名前 (作ったときの actorId) をそのまま ID にする (ファイルを動かさない)
- 登録の正を「端末 DB の表の行」から「端末固有の DB に登録の行があるフォルダ」に変える。端末 DB (`/nomie/terminal`) は無くなる
- 作る・外す途中で落ちたときの残りは、登録の行の無い端末固有の DB で見分けて、用意のときにフォルダごと消す
- 起動のときに、今の端末 DB の登録を各フォルダの端末固有の DB に写し、端末 DB を消す (一度だけの移行)
- `blobs.discard()` は端末固有の値を書き戻さなくなる (値は別の DB にあるため)。戻り値の `deviceValues` (`'kept' | 'lost'`) を無くす

## backlog の未決事項をどう決めたか

`document/backlog.md` の「遅延読み込みと添付ファイル」の 1 の案と懸念 (2026-12-24 にユーザーが承知のうえで進めると決めたもの):

1. フォルダの複製で actorId が重なる: この change では検出を入れない (design の「ユーザーが判断する点」の 2)。今の保存先 (OPFS と Tauri の webview) では、1 つのフォルダだけを複製する手段が使う人に無く、
   保存場所を丸ごと複製すると、検出に使う端末の ID も一緒に写るので見分けられない。フォルダを使う人が触れる保存先 (Rust 側の sqlite) を作るときに入れる
2. 平文のパスワードがフォルダに入る: この change では今のまま平文で、端末固有の DB に置く (同 3)。Tauri 版の OS の資格情報の保管庫は別の change
3. 登録の正がフォルダの一覧に変わる: 作りかけ・消しかけの残りは、端末固有の DB を最初に作り、登録の行を最後に書き、外すときは登録の行を最初に消して見分ける。並び順は各登録の行の `position` に持つ (Decision 3・4)
4. web 版で DB ごとの Worker が 1 ワークスペースにつき 3 つになる: 受け入れる (同 4)。1 つ約 14 MB (中身の DB で測った値。3 つ目は測っていない)
5. 今の登録の移行: 書く (同 5)

[4] の「端末 DB を失ったことの検出」「端末 DB の形式が変わったときにやり直す口」: 端末 DB が無くなるので、問いの対象が「1 つのワークスペースの端末固有の DB」に変わる。
端末固有の DB が無いか形式が違うフォルダは、その項目だけを開けなかった項目にし、外せるようにする (Decision 5)。

## Capabilities

### New Capabilities

(なし)

### Modified Capabilities

- `terminal`: 保存先の口をフォルダの ID で引く形にする。登録をフォルダごとの端末固有の DB に保存し、フォルダの一覧から用意する。残りの片付け、登録を読めないフォルダの項目、移行
- `web-host`: OPFS の置き場所 (端末 DB を無くし、フォルダごとに 3 つの DB)
- `db-format`: 端末 DB の代わりに端末固有の DB の内部の持ち主。中身の DB から `device_values` を外す
- `blob-store`: `discard()` が端末固有の値を書き戻さない

## Impact

- `client-core/src/terminal.ts` (保存先の口 `TerminalStorage`、用意・登録・外す・接続の設定の変更・ログイン中のユーザの保存)、`internal-tables.ts` (端末固有の DB の内部の持ち主)、
  `blob/` (`device-values.ts`・`workspace-blobs.ts`・`blob-db.ts`)、`terminal-channel/` (開けなかった項目の型)、`internal-tables.json` (固定ファイルを手で直す)
- `client-web/src/host.ts` (OPFS の置き場所と移行)、`scripts/check-page/` と `browser-check.ts`、`src/shell/` (登録を読めない項目の表示)
- `test/src/helper/terminal.ts` (`createMemoryStorage`・`createFileStorage`)、`terminal.spec.ts` ほか
- 保存したデータに残るもの: OPFS の置き場所の名前 (`local`)、端末固有の DB の表の形。今の端末 DB は移行の後に消える
