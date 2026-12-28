# Android の Tauri 版を確かめる (change tauri-data-folder の tasks 4.3)

`android-check.mjs` は、エミュレーター (`SERIAL=emulator-NNNN` だけを受け付ける) の debug のアプリで、
アプリの中のデータのフォルダを作る → ワークスペースを作って投稿 → 終えて開き直す (端末の鍵で合言葉を聞かない) → DB が暗号化されている →
戻るボタンで閉じたときにプロセスが落ちるか、を見る。始める前と終わった後にアプリのデータを消す。

この環境 (クラウド) には `/dev/kvm` が無くエミュレーターが動かないので、WSL で流す。playwright を解決するため client-web/scripts に置いて流す。

```sh
nix develop .#android -c pnpm --filter @nomie/client-tauri tauri android build --debug --apk --target x86_64
NOMIE_AVD_NAME=nomie-tdf NOMIE_AVD_PORT=5590 nix develop .#android -c bash client-tauri/scripts/android-emulator.sh start
SERIAL=emulator-5590 APK=<app-universal-debug.apk> RELAY_MAIN=<pinipi/server/src/main.ts> nix develop .#android -c node client-web/scripts/android-check.mjs
```

## 裏での同期 (change android-sync-engine)

`background.mjs` は、アプリを閉じている間に、相手 (`background-peer.ts`、node の端末) の投稿が届くことを確かめる。
定期は、アプリのプロセスを落としてから WorkManager の予約を動かす (15 分より前は WorkManager が後回しにするので、エミュレーターを root にして時計を進める。終わったら戻す)。
常時は、常時にして戻るボタンで画面を閉じる。どちらも中継サーバを止めてから開き、相手の投稿が見えるかを見る。

Android 向けのビルドには、rquickjs の binding を作るための NDK の libclang が要る (`LIBCLANG_PATH=$NDK_HOME/toolchains/llvm/prebuilt/linux-x86_64/lib`、
`BINDGEN_EXTRA_CLANG_ARGS_<target>=--sysroot=$NDK_HOME/toolchains/llvm/prebuilt/linux-x86_64/sysroot`)。
NDK 30 (WSL の `nix develop .#android`) では、さらに版の付いた target (`--target=aarch64-linux-android24`) と、clang の header の場所 (`-isystem $NDK_HOME/toolchains/llvm/prebuilt/linux-x86_64/lib/clang/21/include`) が要る。

```sh
cp client-tauri/scripts/android-check/background.mjs client-web/scripts/android-background.mjs
SERIAL=emulator-5590 APK=<app-universal-debug.apk> RELAY_MAIN=<pinipi/server/src/main.ts> TEST_DIR=$PWD/test \
  PEER_TS=$PWD/client-tauri/scripts/android-check/background-peer.ts nix develop .#android -c node client-web/scripts/android-background.mjs
```

## 実機でつながるまでの秒数 (`connect-time.mjs`)

アプリを裏に回してプロセスだけを落とし (force-stop はしない。データに触れない)、開き直して、ワークスペースが中継サーバにつながるまでの秒数を測る。
上限 (`MAX_SECONDS`、既定 10 秒) を超えたら NG。スマホの速さに効きそうな変更のときに、ユーザーの了承を得て流す (CLAUDE.md の「実機での確かめを勧める変更」)。

```sh
cp client-tauri/scripts/android-check/connect-time.mjs client-web/scripts/
SERIAL=<IP:port> nix develop .#android -c node client-web/scripts/connect-time.mjs
```

## ユーザーのプラグインの写し (`plugins.mjs`。change tauri-user-plugins)

開いているデータのフォルダに、つながないワークスペース (`WORKSPACE`、既定「プラグインの確かめ」) を作り、写し (ビルドした dist) を取り込んでそのワークスペースだけで使う →
本体 (QuickJS) を始め直す → 写しの画面で曲を取り込み評価する → 写しを読んで開き直しても残る → 写しを読まずに開き直す → 戻す。取り込みと始め直しの時間と、CSP の違反を出す。
写しとワークスペースがデータのフォルダに残るので、実機に流すのは使う人に了承をもらってから。流し直すときは、作ったワークスペースのフォルダの ID を `WORKSPACE_FOLDER` に渡す (もう 1 つ作らない)。
この webview では playwright のクリックが待ち続けることがあるので、ボタンはページの中から押す。

```sh
cp client-tauri/scripts/android-check/plugins.mjs client-web/scripts/android-plugins.mjs
SERIAL=<IP:port> E2E_PLUGIN=<写しの dist> E2E_TRACKS=<曲のフォルダ> nix develop .#android -c node client-web/scripts/android-plugins.mjs
```
