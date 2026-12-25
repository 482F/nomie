# Proposal

## Why

ワークスペースのフォルダ (ワークスペース DB と端末固有の DB) を別の端末に写して両方で使うと、2 つの端末が同じ actorId で operation を書く。
自分の `seq` はログの最大値から求めるので、2 つの端末が同じ (actor, seq) で別の operation を作り、ほかの端末は片方を受け取れない (`conflicts`)。
今の保存先 (ブラウザの OPFS、Tauri の webview の保存場所) では、1 つのフォルダだけを写す手段が使う人に無いが、
Tauri の PC 版の保存場所 (webview のプロファイルのディレクトリ) を丸ごと別の PC に写すことはできる。

`document/backlog.md` の「遅延読み込みと添付ファイル」の 1 (端末 DB をワークスペースごとに分けたこと (change `workspace-folder`) の残り)。
2026-12-25 にユーザーが、検出の案 (下の 4 点) を承認した。次の 2 (登録にプラグインを足す口) と 3 (file プラグイン) は、この change の後。

## What Changes

- 端末ごとの印 (device mark) を、アプリの組み立てが端末の層に渡す
  - Tauri の PC 版 (Windows・Linux): OS の端末の ID (Windows の `MachineGuid`、Linux の `/etc/machine-id`) のハッシュ。PC のデータを丸ごと別の PC に写したときに見つける
  - ブラウザ版と Tauri の Android 版: 固定の値 `unknown` (承認した「乱数のファイル」から変えた。2026-12-25 にユーザーが承認)。写す手段が無いので、どちらでも見つける場面は無い
- 登録の行に、登録を書いたときの印の写しの列 `deviceMark` を足す
- 見つけられない写し方と巻き戻しは、今と同じく扱わない (design の「ユーザーが判断する点」の 7)。同期で見つける案は backlog に載せる
- 用意のときに、登録の行の印が今の印と違えば、ワークスペースを開く前に actorId を新しくし、行の actorId と印を書き換える。
  振り直しは同じ端末で起きても害が無い (この端末が新しい端末に見えるだけ) ので、迷ったら振り直す
- Tauri の Rust に、OS の端末の ID のハッシュを返すコマンドを 1 つ足す (change `client-tauri-base` の Decision 7「Rust の側は Tauri の既定のまま」を変える)。
  ページはそれを Worker の名前で本体に渡す
- パスワードは変えない (平文のまま、登録の行に置く)

## backlog の未決事項をどう決めたか

2026-12-25 にユーザーが承認した 4 点 (design の「ユーザーが判断する点」):

1. 印: Tauri の PC 版は OS の端末の ID のハッシュ、ブラウザ版と Android 版はフォルダの外の乱数 (点検を受けて、後者を固定の値に変えた。2026-12-25 にユーザーが承認)
2. 登録の表に列を足すので、今のワークスペースは開けなくなり、作り直す (移行は書かない)
3. パスワードはこの change では変えない。Tauri 版の OS の資格情報の保管庫は、client-tauri を仕上げた後の別の change。
   登録の行の列は残し、そのときは列を空にして作り直しを避ける見込み
4. Windows の端末の ID を読むところの確認は、Windows の自動確認に 1 件足す (このクラウドの環境では Linux の分だけ確かめる)

backlog の「前の版の端末 DB (`/nomie/terminal`) は消すかはユーザーに聞く」は、2026-12-25 にユーザーが「残す」と決めた。backlog をそのとおりに直す。

## Capabilities

### New Capabilities

- `device-mark`: アプリの組み立てが端末の印をどう得て、本体に渡すか (web 版・Tauri の PC 版・Android 版)

### Modified Capabilities

- `terminal`: 端末の層が印を受け取り、登録の行に写しを持ち、違えば actorId を振り直す
- `web-host`: 本体の Worker が、Worker の名前で OS の端末の ID を受け取る

## Impact

- `client-core/src/terminal.ts`・`internal-tables.ts` (`internal-tables.json` を手で直す)
- `client-web/src/host.ts`・`client-web/src/terminal.ts`・`scripts/check-page/`・`scripts/browser-check.ts`
- `client-tauri/src-tauri/` (Cargo.toml・lib.rs)。別のスレッドがユーザーの WSL で client-tauri の残りをコミットしていて、pnote にはまだ無い。同じファイルを変えるので、合わせるときに手で直す
- test の helper (`createMemoryStorage`・`createFileStorage` は変えない。`setupTerminal` 系が印を渡す)
- 今のワークスペースは、登録の表の形式が変わるので、登録を読めない項目 (形式の変化) になる。外してから作り直す
