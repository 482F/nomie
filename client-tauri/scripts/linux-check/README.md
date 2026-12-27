# Linux の Tauri 版を画面なしで確かめる (change tauri-data-folder の tasks 4.1)

データのフォルダを作る → ワークスペースを作って投稿する → 2 つ目のウィンドウに同じ投稿が出る → 開き直しても残る →
DB のファイルが暗号化されている → アプリのデータにデータのフォルダの場所が残らない (`full.mjs`)。
続けて、保管庫が変わると合言葉を聞く → 画面のウィンドウから本体のコマンドを呼べない → 画面を読み直しても使える →
最後のウィンドウを閉じると DB を閉じて `-wal` が残らない (`close.mjs`)。
2 つのデータのフォルダを同時に開いて混ざらない、合言葉を変える (`two.mjs`)。既定のデータのフォルダを決める・外す (`default.mjs`)。画面の中のタブ・読み直しと開き直しでタブが戻る (`tabs.mjs`。change tab-shell)。変えた合言葉で開け、前の合言葉は退ける (`passphrase.mjs`。新しい保管庫で流す)。

`flake.nix` は WebKitGTK・Xvfb・D-Bus・gnome-keyring (Secret Service)・openbox (ウィンドウを閉じるのに要る) を入れる shell。
nomie の flake には入れていない (Linux 版は確かめるためだけに使う)。tauri-driver は `cargo install tauri-driver --locked` で入れる。

```sh
# client-web をビルドし、画面を同梱した debug ビルドを作る
pnpm --filter @nomie/client-web run build
cd client-tauri/scripts/linux-check
nix develop -c bash -c 'cd ../../src-tauri && cargo build --features tauri/custom-protocol'
# 確かめる (E2E_DATA は毎回新しい場所。場所に印の文字列を入れ、アプリのデータに残らないことを grep で見る)
rm -rf /tmp/e2e && mkdir -p /tmp/e2e/xdg
nix develop -c env E2E_DATA=/tmp/e2e/data-marker-XYZ E2E_XDG=/tmp/e2e/xdg ./run.sh full.mjs
nix develop -c env E2E_DATA=/tmp/e2e/data-marker-XYZ ./run.sh close.mjs
nix develop -c env E2E_DATA=/tmp/e2e/data-marker-XYZ E2E_XDG=/tmp/e2e/xdg ./run.sh two.mjs
nix develop -c env E2E_DATA=/tmp/e2e/data-marker-XYZ E2E_XDG=/tmp/e2e/xdg2 ./run.sh passphrase.mjs
```

- WebDriver で動かすときだけ、ウィンドウを incognito にしない (WebKitGTK の一時の保存には WebDriver がつなげない。`data_folder.rs` の `incognito`)
- tauri-driver は `tauri:options` の `env` をアプリに渡さないので、アプリのデータは `~/.local/share/net.f482.nomie` に置かれる
- WebDriver の「ウィンドウを閉じる」はアプリのウィンドウを閉じないので、`wmctrl -c` で閉じる
