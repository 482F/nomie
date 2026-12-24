# Proposal

## Why

画像や動画のような大きい中身を、operation のログに入れずに端末の間でやりとりする土台が無い。
ログに入れると、新しい端末は全履歴と一緒に中身もすべて受け取り終えるまで同期が進まず、消してもログに残り続ける。

ユーザーが決めた使い方 (2026-12-24):

- 「このチャンネルの画像をすべて、この端末から消す」のような、個別に消す口も用意する
- PC は中身をすべて手元に取っておく。スマホは Wi-Fi のときにすべて取っておく。どちらも設定で変えられる
- 取っておかない設定でも、個別に取れる。「特定のチャンネルの画像をすべて読み込む」ボタンを作れるようにする
- Wi-Fi かどうかは Tauri 版で分かればよく、web 版では必須でない

同期は 2 台が同時につながっている間しか進まない (常駐の端末は置かない。2026-12-14)。
「開いたときに取りに行く」だけの形だと、相手がつながっていないときに開けないので、取れるときに裏で取っておくことを基本にする。

## What Changes

- 大きい中身 (blob) を、ワークスペースごとの、ログとは別の DB に置く。既存の端末 DB とワークスペース DB の形式は変えない
- operation の body の `lazy` の値の書式を `b1-` + 64 桁の 16 進に決める。256 KiB ごとのハッシュの一覧 (manifest) のハッシュ
- プラグインが「どの record が、どの blob を使うか」を登録する索引の提供者 `blobRefs` を足す
- まとまりごとの進捗 (件数と量の 済み / 全体) を返す口
- 使われていない状態が 7 日続いた中身を、それぞれの端末が消す
- 端末の間で blob を 256 KiB ずつ取り寄せる。検証し、途中からの再開と、別の端末からの続きができる。operation の同期とは別のメソッドと別の版を使う
- 何を手元に置くかをプラグインが決める「端末の部分」`.device()` と、プラグインごとの端末固有の値の置き場所。
  よくある「すべて置く。設定で変えられ、個別に取る・消すこともできる」は、共通の部品 `keepAll` にする
- 画面の側のハンドルに `blobs` を足す: 入れる・開く・状態を見る・検索の条件や record から選ぶ・中身の DB を捨てる
- 画面と本体の境で、blob の口に限ってバイト列を送れるようにする

この change には画面が無い。ファイルを添付して見られるようになるのは、続く change (design の「続く change」) の後。

## backlog の未決事項をどう決めたか

`document/backlog.md` の「遅延読み込みと添付ファイル」:

- blob の送り方: 256 KiB ずつ、応答を待ってから次を求める。速い回線でだけ 2 通まで並べる (Decision 5)
- 手元の blob をいつ消すか: 使われていない状態が 7 日続いたとき (Decision 7)。容量を空けるために端末から消すのは、手で選んで消す口を作る (Decision 10)。自動で消すのは後
- 「全部先に取っておく」端末ごとの設定: 取り寄せの層でなく、プラグインの端末の部分に持つ (Decision 6)
- purge: 専用の operation は作らない。削除の operation を適用した端末が、それぞれ 7 日後に中身を物理的に消す (Decision 7)
- 中身の全文索引: 決めない (この change の範囲に影響しない)
- D&D などで受けた中身の渡し方: 画面が `File` を `blobs.import` に渡す。プレビューを作るのは file プラグインの change
- 境でバイト列を送ること: blob の口だけに広げる。プラグインの関数の引数と戻り値は JSON の値のまま (Decision 8)

## Capabilities

### New Capabilities

- `blob-store`: 中身の置き場所、書式、入れる・読む・消す
- `blob-sync`: 端末の間の取り寄せ、従量制、この端末から消すこと、共通の端末の部分 `keepAll`

### Modified Capabilities

- `body-schema`: `lazy` の値の書式、コア専用の型 `bytes`
- `db-format`: 中身の DB の形式の記録、DB の表と索引の持ち主の決まりに中身の DB を含める
- `terminal`・`web-host`: 登録を外すと中身の DB も消す。OPFS の置き場所
- `workspace-handle`: 境を越える値に、blob の口のバイト列を足す
- `convergence-test`: `lazy` の値の登録忘れの検査
- `plugin`: 定義の端末の部分 `.device()`。表の名前の重なりの検査を、すべての DB の内部の表に広げる
- `format-lock`: 中身の通信の形の固定、内部の表の固定に中身の DB を含める

## Impact

- client-core: 新しい `blob-id.ts`・`blob-store.ts`・`blob-sync.ts`・`plugin/builtin/blobRefs/`。`internal-tables.ts`・`terminal.ts`・`workspace.ts`・`terminal-channel/`・`communicator/interface.ts`・`plugin/definer/index.ts`
- client-web: `host.ts` に中身の DB の置き場所
- tsutil: `json/schema.ts` に、バイト列の種類を 1 つ足す (通信の形の固定のため。プラグインの body の型には含めない)
- 新しい依存は無い。pinipi の変更も無い (tsutil の `collectLazy`・`binary-message-codec`・sqlite の `blob` の列は今あるものを使う)
- 始めるのは、「受信と投稿の高速化」(change `apply-received-in-one-transaction`) と「サーバの URL とパスワードの変更」(change `change-connection`) が入った後。
  どちらも保存の形式を変えないので設計はぶつからないが、`terminal.ts` と `terminal-channel/` を直す箇所が重なる
