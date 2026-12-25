#!/usr/bin/env bash
# nix develop の中で呼ぶ: 仮想の画面と D-Bus の上で tauri-driver を立て、引数の node の台本を走らせる
set -u
export PATH=/root/.cargo/bin:$PATH
export WEBKIT_DISABLE_COMPOSITING_MODE=1 WEBKIT_DISABLE_DMABUF_RENDERER=1 LIBGL_ALWAYS_SOFTWARE=1
export LD_LIBRARY_PATH=$(echo "$NIX_LDFLAGS" | tr ' ' '\n' | sed -n 's/^-L//p' | sort -u | paste -sd:)
D=$(dirname "$(dirname "$(command -v dbus-daemon)")")
exec xvfb-run -a -s "-screen 0 1280x900x24" dbus-run-session --config-file="$D/share/dbus-1/session.conf" -- bash -c '
  # OS の保管庫 (Secret Service): gnome-keyring を合言葉で開けておく (パスワードのスレッドの with-keyring.sh と同じ)
  H=$(mktemp -d /tmp/kr-home-XXXX)
  ( export HOME=$H XDG_DATA_HOME=$H/.local/share; printf "pw\n" | gnome-keyring-daemon --unlock --components=secrets > /dev/null )
  sleep 1
  # ウィンドウを閉じる (WM_DELETE_WINDOW) のに、ウィンドウの管理が要る
  openbox > /tmp/openbox.log 2>&1 &
  sleep 1
  tauri-driver --native-driver "$WEBKIT_DRIVER" > /tmp/td.log 2>&1 &
  td=$!
  sleep 2
  node "$@"; r=$?
  kill $td 2>/dev/null; wait $td 2>/dev/null
  exit $r
' _ "$@"
