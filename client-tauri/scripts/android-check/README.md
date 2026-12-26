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
