nomie is knowledge management client (and server)

## dev

### setup

pinipi と tsutil を兄弟ディレクトリに置き、それぞれ依存を入れる。

```
<dir>/
  tsutil/
  pinipi/
  nomie/
```

```sh
nix develop  # node 24 / pnpm / osv-scanner / fd / openspec
(cd ../tsutil && pnpm install)
(cd ../pinipi && pnpm install)
pnpm install
```

### check

```sh
pnpm run check  # type-check, test, lint
pnpm run scan:deps  # look up the locked versions in OSV (malicious ones have a MAL- id)
```

### run client-web

```sh
pnpm --filter @nomie/client-web run dev
```

### sync PCs on the LAN

同じ LAN の PC どうしで、1 台で動かす中継サーバを通して同期する (2026-12-16 に決めた当面の形。`document/backlog.md` の [4] の「中継サーバの配置」)。
証明書は使わない。どの PC も画面を自分の `localhost:35942` で開き (LAN の IP の http では暗号・ロック・OPFS が使えない)、
中継サーバには `ws://` でつなぐ。

1. 中継サーバを置く PC で、`../pinipi` の readme の「run server」に従って `.env` を作る。`SERVER_HOST="0.0.0.0"` にして、
   OS のファイアウォールで `SERVER_PORT` (既定 25891) を LAN の中からだけ通す。WSL2 の中で動かすときは、LAN から WSL2 に届く設定 (ミラーモードなど) が別に要る
2. `pnpm --filter @pinipi/server run run` (`../pinipi` で) で動かし続ける。pinipi は、各 PC の nomie が使うのと同じコミットにそろえる。
   ほかの PC から `curl -i http://<中継サーバの PC>:25891/` を送り、`426 Upgrade Required` が返ればポートは届いている (返らなければファイアウォールか待ち受けるアドレス)
3. 各 PC で setup をして client-web を動かし、ワークスペースを作る・開くフォームのサーバの URL に `ws://<中継サーバの PC>:25891` を入れる。
   URL は後から一覧の「接続の設定」で変えられるが、端末ごとに変えることになるので、変わらない名前を使う:
   その PC のホスト名 (`<名前>.local` が引ければ) か、ルータで固定した IP。
   画面の URL のサーバの区間から開いたときのフォームの既定は `wss://` なので、`ws://` に直す

LAN を流れる中継サーバとの通信は暗号化されない (サーバのパスワードとワークスペースにログインする値が平文で流れる。メッセージの本文は暗号化される)。
信頼できない LAN では使わない。

確かめていないこと:

- `http://localhost` の画面から `ws://<LAN の IP>` につなげるか (ブラウザの mixed content と Local Network Access の扱い)。
  つながらないときは、ブラウザの開発者ツールのコンソールにその理由が出る

### move the relay server

中継サーバを別の PC やサーバに移す。端末の登録とデータはそのままで、同期していない変更も失わない。

中継サーバ (pinipi) は、ワークスペースの登録を SQLite のファイルに保存している (`.env` の `SQLITE_PATH`。テンプレートでは `./db.sqlite`)。
入っているのは、ワークスペースの名前、パスワードを照合するための値、作成時にサーバが付ける識別子で、投稿などのデータは入っていない (データは各端末にある)。
端末は最初につないだときの識別子を覚えていて、違う識別子のサーバとは同期しない。だから、このファイルも一緒に移す。

1. 中継サーバを止める (動かしたままだと、設定を変え忘れた端末が古いほうにつながり続ける)
2. `SQLITE_PATH` のファイルを新しい場所に写す。同じ名前に `-journal` の付いたファイルがあれば、それも写す
3. 新しい場所で、同じコミットの pinipi を起動する。サーバのパスワードは `.env` で決め直してよい。
   LAN の外に置くなら、先に TLS の終端 (`wss://`) を用意する。`ws://` のままだと、サーバのパスワードとワークスペースにログインする値が平文で流れる (ほかに要るものは `document/backlog.md` の [4])
4. 端末ごとに、一覧 (`#/`) の項目の「接続の設定」で、サーバの URL (とパスワード) を変える。パスワードの欄は、空なら今のまま
5. 「接続しました」になることを確かめる。「サーバのワークスペースが、この端末で開いたものと違います」か「ワークスペースのログインに失敗しました」なら、ファイルを移せているかを見る。
   **新しい中継サーバに同じ名前でワークスペースを作り直さない**。識別子の違うワークスペースができ、そこにつないだ端末は、後でファイルを移し直してもつながらない

ファイルを移せなかったときは、端末のデータは残るが、同期できなくなる。元の中継サーバが残っていれば、URL を戻せばつながる。ファイルが無くても移れる手段は、まだ無い (`document/backlog.md` の [4])。

### build native apps

`client-tauri` は、client-web のビルドしたものを Tauri 2 のアプリにする (Windows と Android)。Rust と Android SDK は `nix develop` (default) に入っていない。
Android は `nix develop .#android` に、下の版の Android SDK・NDK・JDK 21・Rust (Android の target つき)・エミュレータのイメージ (API 36) が入る。
nix を使わないときは、別に入れる:

- Rust (rustup)。Android は `rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android`
- Android: Java 17 以上、Android SDK (platform-tools、platforms;android-36、build-tools;36.1.0、ndk;30.0.16248370 で確かめた。SDK のライセンスへの同意が要る)。
  `ANDROID_HOME` と `NDK_HOME` (`$ANDROID_HOME/ndk/<版>`)、`JAVA_HOME` を設定する
- Windows: Tauri の前提 (Microsoft C++ Build Tools と WebView2) を入れる

```sh
cd client-tauri
pnpm tauri build                                  # Windows (Windows の上で)
pnpm tauri android build --apk --target aarch64   # Android (署名していない release の APK)
```

- ビルドの前に client-web をビルドする (`beforeBuildCommand`)。兄弟の tsutil・pinipi・vueutil も `pnpm install` しておく
- `nix develop` の node で Tauri の CLI を動かすと、CLI の native binding が `liblzma.so.5` を見つけられずに落ちることがある。
  nixpkgs の xz の lib を `LD_LIBRARY_PATH` に足すと動く
- Android の release の APK は、同じ鍵で署名しないと上書きのインストールができない。鍵を替えるとアンインストールが要り、アンインストールはアプリのデータ (登録とワークスペース DB) を消す。
  versionCode (`tauri.conf.json` の `version` から作られる) も下げない
- 署名つきの Android の release の APK は GitHub Actions の `android-release` (`.github/workflows/android-release.yml`) で作る。手で始めたときだけ動く。
  鍵は secret (`ANDROID_KEYSTORE_BASE64`・`ANDROID_KEYSTORE_PASSWORD`・`ANDROID_KEY_ALIAS`・`ANDROID_KEY_PASSWORD`) に置き、
  ワークフローが `src-tauri/gen/android/keystore.properties` (git 管理外) を書いて署名する。このファイルが無いと、今までどおり署名していない APK になる。
  エミュレータを入れない `nix develop .#android-build` を使う
- Windows で `pnpm tauri dev` するときは、インストールしたアプリを閉じておく (同じ識別子の単一のインスタンスに吸い込まれる見込み。未確認)。
  確かめのためのビルドは `--config src-tauri/tauri.dev.conf.json` で識別子・名前・実行ファイルの名前を変える
  (インストールした版と単一のインスタンス・設定・保管庫を共有しない。Tauri のインストーラは同じ名前の実行中のプロセスを終わらせるので、実行ファイルの名前も変える)
- Windows の exe とインストーラは、Linux から MinGW でクロスビルドできる (`--target x86_64-pc-windows-gnu`。`client-tauri/scripts/windows-check/README.md`)
- Android は `tauri android dev` を使わない (画面を開発機の LAN の IP の http から読むので、OPFS が使えない)
- `nix develop .#android` の SDK は nix store にあって書き込めないので、Gradle が足りない版 (build-tools など) を自分で入れようとして失敗したら、`flake.nix` の `android` に足す
- アプリのアイコンの元は `client-tauri/icon/`。`app-icon.svg` が絵で、`android-foreground.svg` は Android の adaptive icon の前景 (同じ絵を、端末が切り抜く範囲に収まるように縮めたもの)、
  `icon.json` の `bg_color` が adaptive icon の地の色。変えたら `cd client-tauri && pnpm tauri icon icon/icon.json` で `src-tauri/icons` と `gen/android` の mipmap を作り直し、
  使わない `src-tauri/icons/ios` と `src-tauri/icons/64x64.png` は消す。web の favicon (`client-web/public/favicon.svg`) は `app-icon.svg` の写しなので、一緒に写す

### data folder (Tauri)

Tauri 版のデータは、目印 `workspaces.nomie` のあるデータのフォルダに置く (change `tauri-data-folder`)。
フォルダの中のワークスペースの DB は sqlcipher で暗号化し、フォルダごとの鍵を、端末の鍵 (OS の保管庫) と合言葉 (12 文字以上) で包んで目印と写し (`.nomie-keys`) に置く。
PC にはフォルダの場所を残さない (既定のフォルダに決めたときだけ残す)。Windows は目印を開くとそのフォルダの窓を開く。Android の既定のフォルダはアプリの中。

- Linux の Tauri で確かめる: `client-tauri/scripts/linux-check/README.md` (tauri-driver で、作る・投稿・2 つ目のウィンドウ・開き直し・閉じる・2 つのフォルダ・合言葉を変える)
- Windows: `client-tauri/scripts/windows-check/README.md`、Android のエミュレーター: `client-tauri/scripts/android-check/README.md`
- nomie のテストを Rust の DB (sqlcipher) でも流す: `SQL_RUST=1 pnpm test` (遅いので、時間切れを延ばして流す)。Rust の側は `cd client-tauri/src-tauri && cargo test -p nomie-store`

### check native apps

(`tauri-data-folder` の前の形のための台本。データのフォルダの画面には合わせていない。データのフォルダは上の「data folder (Tauri)」の台本で確かめる)

ビルドしたアプリを実際の webview で動かし、一覧が出る・中継サーバにワークスペースを作って投稿する・web 版の端末と投稿が行き来する・起動し直しても残る
(Windows はあわせて 2 回目の起動)・登録のパスワードの鍵の OS の保管庫 (鍵を替えたときと、項目が壊れたとき。Windows は確認用の名前の項目を使って最後に消す) を、webview の DevTools 越しに画面を操作して確かめる。中継サーバは毎回メモリだけのものを立てる。

```sh
# Windows (WSL のミラーモードから。Windows で nomie を閉じておく。データは一時フォルダに置き、インストールしたアプリのデータには触れない)
nix develop -c node client-web/scripts/native-check.ts windows --exe 'C:\...\client-tauri\src-tauri\target\release\nomie.exe'

# Android (debug の APK。識別子に .debug が付く別のアプリで、始める前と後にそのデータを消す)
nix develop .#android -c pnpm --filter @nomie/client-tauri tauri android build --debug --apk --target aarch64 x86_64
nix develop .#android -c client-tauri/scripts/android-emulator.sh start   # エミュレータ。実機なら adb で接続しておく
nix develop .#android -c node client-web/scripts/native-check.ts android --serial emulator-5584 \
  --apk client-tauri/src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk
```

- release の Android のアプリは webview の DevTools を開かないので、このスクリプトでは確かめられない
- OS の保管庫 (登録のパスワードの鍵) だけを確かめるときは、`client-tauri/src-tauri` で `NOMIE_SECRET_SUFFIX=.check cargo run --example secret_check -- get registration-passwords-v1`
  (`reset` も同じ)。`NOMIE_SECRET_SUFFIX` は項目の名前の後ろに付き、本物の項目に触れない。確かめたら、その項目を OS の保管庫から消す。
  Linux は Secret Service が要る (gnome-keyring を `gnome-keyring-daemon --unlock --components=secrets` で、D-Bus の session の中で動かす)
- 失敗すると、各画面のスクリーンショットとコンソールの出力を一時ディレクトリに残してパスを出す
- WSL のミラーモードでは、WSL の一時ポートの範囲 (`/proc/sys/net/ipv4/ip_local_port_range`) を Windows のプロセスが使えないので、
  Windows の webview の DevTools は 9300〜9399 から空いている番号を使う

### add workspace

1. `<workspace>/package.json` と `<workspace>/tsconfig.json` を既存のワークスペース (例: `client-core/`) からコピーし、name を変える
2. `pnpm-workspace.yaml` の packages に追加する
3. ルートの `tsconfig.json` の references に追加する
4. 他のワークスペースから使う場合は、使う側の package.json に `"<name>": "workspace:*"` を追加する

### design

- 全体像と設計判断: `document/architecture.md`
- 未着手の機能と未決事項: `document/backlog.md`
- 実装済みの振る舞いの仕様: `openspec/specs/`

変更は OpenSpec の change として進める (`CLAUDE.md` を参照)。
