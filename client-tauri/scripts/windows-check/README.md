# Windows の Tauri 版を確かめる (change tauri-data-folder の tasks 4.2)

Linux でクロスビルドした確かめ用の版 (識別子 `net.f482.nomie.dev`、`tauri.dev.conf.json`) を、WSL から WebView2 の DevTools のプロトコル (playwright-core の `connectOverCDP`) で動かす。
インストール済みの nomie (`net.f482.nomie`、`nomie.exe`) とは識別子も実行ファイルの名前も別にする
(Tauri のインストーラとアンインストーラは、同じ名前の実行中のプロセスを終わらせるため)。

- `win-check.mjs`: インストールしていない exe で、データのフォルダを作る → ワークスペースを作って投稿 → 2 つ目のウィンドウ →
  `LONG_WAIT_MIN` 分待って投稿の遅れを見る (見えない本体のウィンドウが間引かれないか) → 窓を閉じてプロセスが終わり `-wal` が残らない →
  開き直す → PC 側 (`%LOCALAPPDATA%`・`%TEMP%`・HKCU) に場所が残らない
- `install-check.mjs`: 試しのインストーラを入れ、`.nomie` の関連付け (ProgID と `EditFlags`) を見る → 目印を ShellExecute とエクスプローラーで開く →
  最近使ったファイルとジャンプリストに残らない → アンインストールしてキーが残らない
- `win-tabs.mjs`: 画面の中のタブ (change tab-shell): 2 つのワークスペースを 2 つのタブで開く・隠れたタブの寸法・Ctrl を押しながらの link で新しいタブ・読み直しで戻る・
  新しいウィンドウは一覧のタブ 1 つ・保存していない編集のあるタブを閉じると確かめのダイアログ (閉じてやめる)・プロセスを止めて開き直すとウィンドウとタブが戻る。
  exe を置く場所 `NOMIE_WIN_DIR` (Windows のパス) と pinipi の場所 `PINIPI_DIR` (WSL のパス) を渡す。WSL の非対話の ssh では PATH に powershell.exe が無いので、`/mnt/c/Windows/System32/WindowsPowerShell/v1.0` を足す
- `win-plugins.mjs`: ユーザーのプラグインの写し (change tauri-user-plugins): データのフォルダを作る → つながないワークスペース → 写し (ビルドした dist) を取り込んで使う → 再読み込み →
  写しの画面で曲を取り込み評価する → 写しを読んで開き直しても残る → 写しを読まずに開き直す → 戻す → `plugins.db` に写しの名前が平文で無い。CSP の違反と、取り込みと開き直しの時間も出す。
  `NOMIE_WIN_DIR`・`E2E_PLUGIN` (写しの dist、WSL のパス)・`E2E_TRACKS` (曲のフォルダ、WSL のパス) を渡す。データのフォルダは `NOMIE_WIN_DIR` の下に毎回新しく作るので、終わったら消す
- `listwin.ps1`: 残ったプロセスの窓を並べる

見えている最後の画面の窓は、閉じてもトレイに隠れるだけで、プロセスは残る (change tauri-tray)。`win-check.mjs` の「窓を閉じてプロセスが終わり `-wal` が残らない」と `install-check.mjs` の窓を閉じて終える手順は、
窓を閉じたあとにトレイのアイコンの右クリックの「終了」を手で選ぶまで成り立たない (台本はトレイを押せないので、残ったプロセスを強制的に終える)。

窓を閉じるときは、見えている `Tauri Window` の窓だけに WM_CLOSE を送る (Tao の内部の窓や single-instance の窓に送ると、イベントループが壊れてプロセスが残る)。

```sh
# Linux で (MinGW のクロスビルド。nix で mingwW64 の cc・binutils・pthreads・perl・nsis・xz を入れた shell の中)
./node_modules/.bin/tauri build --target x86_64-pc-windows-gnu --bundles nsis --config src-tauri/tauri.dev.conf.json
# exe と WebView2Loader.dll とインストーラを同じフォルダに置き、その場所を NOMIE_WIN_DIR に入れる (Windows のパス。無ければ C:\claude-proto\tdf)
# WSL で (pinipi と tsutil を ~/claude-tdf に置く。中継サーバーは空いているポートで別に立てる)
LONG_WAIT_MIN=15 node win-check.mjs
node install-check.mjs
# 終わったら、資格情報マネージャーの net.f482.nomie.dev/secret/* と %LOCALAPPDATA%\net.f482.nomie.dev を消す
```
