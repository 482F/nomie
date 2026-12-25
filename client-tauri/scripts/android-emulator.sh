#!/usr/bin/env bash
# client-web/scripts/native-check.ts の android に使うエミュレータ (AVD) を作って、画面なしで起動する。
# nix develop .#android の中で使う (イメージは NOMIE_ANDROID_IMAGE)。
#
#   client-tauri/scripts/android-emulator.sh start   # 無ければ作り、起動し終わるまで待つ。serial を出す
#   client-tauri/scripts/android-emulator.sh stop
set -euo pipefail

name="${NOMIE_AVD_NAME:-nomie-check}"
port="${NOMIE_AVD_PORT:-5584}"
serial="emulator-$port"
log="${XDG_STATE_HOME:-$HOME/.local/state}/nomie-emulator.log"

case "${1:-start}" in
  start)
    if ! emulator -list-avds | grep -qx "$name"; then
      # avdmanager は最後にハードウェアのプロファイルを作るかを聞く
      echo no | avdmanager create avd --name "$name" --package "$NOMIE_ANDROID_IMAGE" --device pixel_6 --force >&2
    fi
    if ! adb devices | grep -q "^$serial"; then
      mkdir -p "$(dirname "$log")"
      # エミュレータは http_proxy を見て guest の通信をすべてプロキシに送る
      env -u http_proxy -u https_proxy -u HTTP_PROXY -u HTTPS_PROXY -u all_proxy -u ALL_PROXY \
        nohup emulator -avd "$name" -port "$port" -no-window -no-audio -no-boot-anim -no-snapshot \
        -gpu swiftshader_indirect > "$log" 2>&1 &
    fi
    timeout 300 adb -s "$serial" wait-for-device
    until [[ "$(adb -s "$serial" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" == 1 ]]; do
      sleep 2
    done
    echo "$serial"
    ;;
  stop)
    adb -s "$serial" emu kill
    ;;
  *)
    echo "usage: $0 start|stop" >&2
    exit 1
    ;;
esac
