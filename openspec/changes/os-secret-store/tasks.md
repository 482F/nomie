# Tasks

## 0. 前提を先に確かめる

- [x] 0.1 Linux: zbus-secret-service-keyring-store 1.0.1 で、ロックした既定のコレクションに読み書きすると、待たずに `NoStorageAccess(Prompt)` になる (2026-12-25 に確かめた。Secret Service の無いセッションでは store を作る時点で `PlatformFailure`)

## 1. 暗号の形式と端末の層

- [x] 1.1 `client-core/src/registration-password.ts`: `importRegistrationPasswordKey(secret)`・`StoredPassword`・`passwordColumns`・`openPassword`・2 列を書く UPDATE の関数。形式の固定のテスト (固定した暗号文の復号、AAD を変えると読めない、往復)
- [x] 1.2 `client-core/src/host-start.ts`: 起動の引数の型と読み方、`decideHostStart` (`decideDeviceMark` を広げる。保管庫の誤りは「使えない」に)。`device-mark.ts` の Worker の名前の関数を消す。Node の単体テスト
- [x] 1.3 `errors.ts`: `PasswordRequiredError`・`SecretStoreUnavailableError` と境の失敗の表
- [x] 1.4 `workspace.ts`: `StoredConnection` (パスワードが null) と段階 `password`。workspace-handle のシナリオのテスト
- [x] 1.5 `terminal.ts`: `passwords`、`registrationTableDef` の 2 列を `StoredPassword` に、端末固有の DB の `secure_delete`、`no-restricted-syntax` の規則、使えないときの `open`・`changeConnection` の reject と端末の状態、書く 3 か所 (作成・`saveConnection`・平文の書き直し) を `passwordColumns` に、用意の読み分け、読めない登録の `changeConnection`。terminal のシナリオのテスト
- [x] 1.6 テストの組み立て (`test/src/helper`) と既存のテストに `passwords` を渡す (多くは平文、暗号化のシナリオは鍵)

## 2. 保管庫の口 (Rust)

- [x] 2.1 `client-tauri/src-tauri/src/secret_store.rs`: 名前の検査、`NOMIE_SECRET_SUFFIX`、Android の store の設定の明示、`get_or_create` と `reset` (Mutex、呼ぶたびに store を作る、無ければ作る、長さの違いは誤り)、項目の付け方、OS ごとの store (keyring-core 1.1.0、windows-native 1.1.0、zbus-secret-service 1.0.1 (`rt-tokio-crypto-rust`)、android-native 2.0.0)。Rust の単体テスト (名前、長さ、reset。保管庫は keyring-core の mock の store)
- [x] 2.2 `lib.rs`: `setup` で識別子を覚える。コマンド `secret_get_or_create` と `secret_reset` (一覧、`spawn_blocking`、`ipc::Response`)
- [x] 2.3 Cargo.lock を scan:deps に通す (MAL が出たら止める) (2026-12-25: 453 crate、MAL 0。既知は zbus_names・zvariant・zvariant_derive の unmaintained 3 件で前からのもの)
- [x] 2.4 Linux: dbus のセッションと gnome-keyring で、`get_or_create` の 2 回 (別のプロセス)、長さの違う項目が誤りで `reset` で直ること、Secret Service の無いセッションの誤りを確かめる (2026-12-25: `examples/secret_check.rs` で確かめた。ほかに、同じ付け方の項目が 2 つあると `Ambiguous` の誤りで `reset` が両方消して直ること、ロックしたコレクションが待たずに誤りになること、suffix で項目が分かれること)

## 3. ページと画面

- [x] 3.1 `client-web/src/terminal.ts`: `decideHostStart` で起動の引数を決めて最初のメッセージで渡す。`secret_reset` を呼んで読み込み直す口
- [x] 3.2 `client-web/src/host.ts`: 起動の引数を待って端末の層に渡す。形に合わなければ用意の失敗。ページとの約束のコメント
- [x] 3.3 `shell/labels.ts`・`ConnectionForm.vue`・`HomePage.vue`: 段階 `password` の文言、両方を求める検査、`PasswordRequiredError`・`SecretStoreUnavailableError` の文言、保管庫を読めないことと作り直しのボタン (確かめのダイアログは vueutil)。DOM のテスト
- [x] 3.4 browser-check: ブラウザ版の平文のシナリオ (保管庫の分かれ目は 1.2 の単体テストで確かめる)
- [x] 3.5 `pnpm run check` (type-check・test・test:yield・lint) と browser-check

## 4. ネイティブで確かめる

- [x] 4.1 Linux の Tauri 版 (`/mnt/project-files/nomie-tauri/linux-check` の手順に gnome-keyring を足す): ページから `secret_get_or_create` が長さ 32 の `ArrayBuffer` を返し、一覧に無い名前が誤りになる。`CryptoKey` を Worker に渡せる。dbus のセッションに Secret Service が無いと、画面に保管庫を読めないことが出る。OPFS が動かないので一覧までは出ない (change `client-tauri-base` の Linux の結果)
      (2026-12-25: debug ビルドを tauri-driver で開いて確かめた。長さ 32 の `ArrayBuffer`、2 回で同じ値、一覧に無い名前と形の悪い名前は誤り、`CryptoKey` を Worker に渡して暗号化と復号ができた、`secret_reset` は別の値。Secret Service の無い session では一覧の上に理由と「保管庫の鍵を作り直す」が出た。一覧は出るようになっていたが、ワークスペースを作ると `createSyncAccessHandle` の誤りで開けず、作って起動し直す流れは確かめていない。手順は `/mnt/project-files/nomie-tauri/linux-check`)
- [x] 4.2 Android (WSL のエミュレーター、debug の APK): native-check でワークスペースを作り、起動し直して接続済み、`secret_get_or_create` が同じ値、`ArrayBuffer` で届く。ndk-context の初期化の要否を記録する。SharedPreferences だけを残して Keystore の鍵を消したときに、保管庫を読めないことが出て、作り直しのボタンで直ること
      (2026-12-25: 専用のエミュレーター (AVD `nomie-secret`、`emulator-5590`) で native-check が通った。ndk-context は tao の初期化だけで足りた (自分で入れる処理は要らない)。Keystore の鍵は adb から消せないので、代わりに項目の値を壊したときと、SharedPreferences のファイルだけを消したとき (Keystore の鍵が残る) を確かめた。後者は crate が鍵を上書きせず「Encryption key already exists」になり、作り直しのボタンでも直らなかったので、`delete_store` で残った鍵を消すように直した)
- [x] 4.3 Windows (WSL 経由、webview のデータは一時のフォルダ、`NOMIE_SECRET_SUFFIX` を付ける): 同じ。資格情報マネージャーに `net.f482.nomie<suffix>/secret/registration-passwords-v1` (Local) があること。確かめたら確認用の項目を消す。インストール済みの nomie と手元のデータと本物の項目には触れない
      (2026-12-25: 別に clone した Windows の作業コピー (`C:\Users\<user>\git\nomie-secret`) でビルドし、native-check が通った。資格情報は Generic・Local machine persistence。cmdkey で入れた長さの違う項目は画面に出て、作り直すと Local の項目に戻った。確認用の項目と一時フォルダは消えたことを確かめた)

## 5. 文書

- [x] 5.1 `document/architecture.md` (パスワードの置き場所、起動の引数)、`document/backlog.md` (「client-tauri」のパスワードの項目を済みに、裏の同期の Rust の読み方を残す)、readme (Linux で確かめるときの gnome-keyring)、`CLAUDE.md` の構成
