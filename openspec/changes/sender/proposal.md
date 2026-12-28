# Proposal

## Why

RSS の取り込みのように、ほかの端末の情報を一切読まずに、ワークスペースに operation を送るだけのもの (送り手、sender) が欲しい (2026-12-27 のユーザーの依頼)。
今は、ワークスペースに書くにはワークスペースのパスワードを持つ端末として参加するしかなく、すると送り手はワークスペースのすべてを読め、パスワードの変更も削除もできる。
また中継サーバは保存しないので、送り手は受け手の端末と同時にオンラインでなければ渡せない。ユーザーの端末は同時にオンラインになりにくい (backlog [4] の「常駐の端末」)。

2026-12-28 にユーザーが、次の形で進めると決めた (比較は `/mnt/project-files/nomie-patches/sender-design.md`)。

- pinipi が暗号化したまま預かる (pinipi の change `drop-box` の投函口)
- 預かり用の鍵の組はパスワードから導出する (パスワードを変えると、すべての送り手が外れる)
- 送り手の operation の user は、送り手ごとの handle にする

## What Changes

- ビルトインのプラグイン `sender` を足す。送り手の登録 (`register`) と取り消し (`revoke`) を operation にし、全端末で同じ送り手の一覧を持つ。
  登録には、pinipi の投函者の ID と公開鍵、送り手の actor、handle、送ってよい (プラグイン, type) の一覧を持つ
- ハンドルに、送り手を登録して資格 (送り手に渡す文字列) を返す口と、取り消す口を足す。登録では、送り手の handle の user `register` も記録する
- プラグインが「送り手が送ってよい」type を宣言する口 (`.sendable`) を足す。ビルトインはどれも宣言しない
- 端末は、接続したときと投函の知らせを受けたときに投函口から取り出し、送り手の一覧と照らして、登録した送り手の actor・handle・許した (宣言された) type で、lamport と seq が上限 (2^32) 以下の operation だけを、受信した operation と同じ処理でログに入れる。
  まだ登録の届いていない送り手の投函は、端末固有の DB に保留し、登録が届いたら照らし直す。読んだ番号は端末固有の DB に持つ
- 送り手の実行の部品 (新しいパッケージ `@nomie/sender`。Node で動く) を足す。資格を最初の 1 回だけ自分の小さな DB に取り込み、宣言された type の body から operation を作って封をして投函する。`seq` と lamport と未送の投函を DB に持つ
- X25519・Ed25519 の無い端末 (今は Android の本体) は取り込まない。部品を足すのは、Android の本体の change の後の別の change (design の段取り)
- client-web に、送り手を登録・取り消す最小の画面を足す
- 送り手で何を取り込むか (RSS の取得など) は範囲外。プラグインごとの change で作る

## Capabilities

### New Capabilities

- `builtin-sender`: 送り手の登録と取り消しの operation、許可、送り手の一覧
- `drop-intake`: 投函口からの取り出し、照らし合わせ、保留、読んだ番号
- `sender-runtime`: ハンドルの送り手を登録・取り消す口と、送り手の実行の部品 (`@nomie/sender`)

### Modified Capabilities

- `plugin`: 送り手が送ってよい type の宣言 (`.sendable`) を足す
- `db-format`: 端末固有の DB に、投函の取り込みの 2 つの表 (開くときに足す) を足す
- `operation-log`: `applied` の出どころに `dropped` を足す
- `operation-sync`: 取り込んだ operation を配り、空に終わった欠番の取り寄せを接続の間繰り返さない

## Impact

- 依存: pinipi の change `drop-box` (先に入れる)。端末固有の DB に表を足す仕組みは、change `device-local-timer` (ブランチ `claude-duet/device-settings-timer`) の、表を開くときに足す仕組みを使う (先に入れる)
- コード: `client-core/src/plugin/builtin/sender/` (新設)、`client-core/src/drop-intake.ts` (新設)、`client-core/src/workspace.ts`・`plugin-runtime.ts` (受信の経路に、取り出した operation を渡す口)、
  `client-core/src/internal-tables.ts` と `internal-tables.json`、`sender/` (新しいパッケージ)、`client-web/src/shell/` (送り手の画面)、`eslint.config.ts` (新しいパッケージの境界)
- 形式: ビルトインの `sender` の形式の固定ファイル、収束の固定ファイル、内部の表の固定ファイルが増える
- 通信: nomie の c2c の形式は変わらない。送り手の operation は、取り込んだ端末から今の同期で広がる
