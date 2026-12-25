# Review

## 結論

直してから進める。保管庫の store を Tauri の `setup` で作るので、保管庫を使えないときの失敗 (Linux で Secret Service が無い、Android の `BadStoreFormat`、ndk-context の未初期化) は `get_or_create` ではなく `setup` で起きる。今の `lib.rs` では、これはアプリの異常終了になり、design と spec が書く「本体の用意の失敗」にならない。
あわせて、Android の Keystore の失敗の一部は「使えない」に分けられ、判断する点の 4 が避けたはずの「データの消去しか直す手段が無い」状態に入る。どちらも直してから、判断する点としてユーザーに出す。

## 指摘

### 保管庫を使えないときの失敗は `setup` で起き、アプリが異常終了する。design と spec は `get_or_create` の誤りとして書いている

- 根拠:
  - design の Decision 1「既定の store は Tauri の `setup` で置く」。tasks の 2.2 も「`setup` で OS の store を既定にし」
  - Linux: `zbus-secret-service-keyring-store-1.0.1/src/store.rs:60` の `Store::new` は `Service::new()` を呼び、`src/service.rs:26` で `SecretService::connect` する。Secret Service が無ければ、store を作る時点で `PlatformFailure` になる
  - Android: `android-native-keyring-store-2.0.0/src/by_store/vault.rs:59-63`。Keystore の鍵が無いのにファイルに項目があると、store を作る `lookup` が `BadStoreFormat` を返す (design 自身も「store を作る時点で出る」と書いている)
  - Android: `Store::new` は `ndk_context::android_context()` を呼ぶ (`src/lib.rs:110`)。これは初期化されていなければ `expect("android context was not initialized")` で panic する (ndk-context 0.1.1 の `src/lib.rs:72`。crates.io から取って読んだ)。design の Risks の「失敗なら用意の失敗が出て気づく」とは合わない
  - `client-tauri/src-tauri/src/lib.rs` は `.run(...).expect("error while running tauri application")` で、`setup` が `Err` を返すか panic すると、アプリは起動しない。画面には何も出ない
  - spec の secret-store の「保管庫が無い」のシナリオは、`get_or_create` が誤りを返すと書く。store が `setup` で作れなければ、既定の store は置かれず、`get_or_create` は `NoDefaultStore` を受ける。`NoDefaultStore` を Decision 1 の「壊れた」と「使えない」のどちらに分けるかは書かれていない
  - tasks に、Tauri のアプリそのものを Secret Service の無い環境で起動して、用意の失敗の画面が出ることを確かめる項目が無い (2.4 は Rust の関数、3.4 はブラウザで reject を真似るだけ)
- 確かさ: 確かめた (crate のソースと今の `lib.rs`)。`setup` の中で実際にどう終わるか (panic か `Err` か) は実装しだい
- 放置した場合: Linux の Secret Service の無い環境と、Android で Keystore の鍵を失った端末では、アプリが起動直後に落ちる。Android では、利用者に見える手がかりは無く、直す手段はアプリのデータの消去だけになる。Decision 5 の「本体の用意の失敗にする」と、判断する点の 4 の「作り直す」は、この経路では成り立たない。store を作ることの失敗を `setup` で止めずに覚え、`get_or_create` がそれを返すか、store を初めて使うときに作るかを、design に書く

### Android の Keystore の失敗の一部は `PlatformFailure` になり、「使えない」に分けられる。判断する点の 4 が避けた「データの消去しか手段が無い」状態に入る

- 根拠:
  - Decision 1 は「`NoStorageAccess`、`PlatformFailure` は使えない (誤りにする)」とする。Decision 5 で、これは本体の用意の失敗になる
  - android-native-keyring-store の `src/crypto.rs:72-74` は、復号の準備 (`Cipher::get_instance`、`cipher.init2`) の失敗を `?` でそのまま返す。`src/error.rs:16-23` で、これは JNI の誤りか Java の例外になり、keyring-core の `PlatformFailure` に写される。Keystore の鍵の別名は残っているが鍵が使えない場合 (`init2` が例外を投げる) は、`BadDataFormat` ではなくこちらになる。`BadDataFormat` (`DecryptionFailure`) になるのは、`do_final` の失敗だけ (`src/crypto.rs:85-87`)
  - design は「`CorruptedData`」を keyring-core の誤りの種類として挙げるが、keyring-core 1.1.0 の `Error` (`src/error.rs`) にその種類は無い。Android の crate の `CorruptedData` は `BadDataFormat` に写される (`src/error.rs:24-26`)
  - Android で `Store::delete` で消してから作り直す回復は、Keystore の鍵だけが残り SharedPreferences のファイルが無い場合には効かない。`vault.rs:94-97` の `delete` は、ファイルに設定が無ければ `Absent` として何も消さず、`vault.rs:214-217` の `initialize` は鍵が残っていれば `BadStoreFormat("Encryption key already exists")` で断る。作り直しは毎回同じ誤りになる
- 確かさ: crate がこう振る舞うことは、ソースで確かめた。実機で Keystore の鍵が使えなくなる頻度は推測
- 放置した場合: Android で Keystore の鍵が使えなくなると (OS の更新などで起きうる。推測)、nomie は起動のたびに用意の失敗になる。直すにはアプリのデータを消すしかなく、まだ配っていない operation と添付の中身も消える。Goals の「パスワードを読めなくなっても、ワークスペースのデータは失わない」が、この経路では成り立たない。どの誤りで作り直すかを、誤りの種類 (keyring-core の enum) でなく、OS ごとに「作り直せば直るか」で分ける必要がある。分け方は判断する点の 4 に含めて出す

### 保管庫の項目の名前の付け方は戻せないのに、判断する点に無い。Linux と Android は付け方も書かれていない

- 根拠:
  - CLAUDE.md の「撤回しやすくつくる」は、端末の外に残る ID と名前を戻せない判断とする。保管庫の項目は、端末の外 (OS の保管庫) に残る
  - 判断する点の 2 が固定するのは、暗号の形式と秘密の名前 `registration-passwords-v1` だけ。Windows の target `<識別子>/secret/<名前>` は Decision 1 の本文にだけある。Linux (Secret Service の属性。keyring-core の service と user に何を入れるか) と Android (store の `name`・`filename`、service と user の分け方) は「アプリの識別子と名前で引く」とだけ書き、決めていない
  - 付け方を変えると、すべての端末で前の秘密が見つからなくなり、すべての登録が「読めない」になる。秘密の名前を変えた場合と同じ影響
  - proposal は、保存先の change (sqlcipher) もこの口を使う想定とする。あちらがフォルダの鍵をこの付け方で置けば、付け方を変えたときに失うのはパスワードの入れ直しで済まず、DB の中身になる
- 確かさ: 確かめた (design の記述)
- 放置した場合: Linux と Android の付け方を実装する者が決め、それが後の change に引き継がれる。変えたくなったときには、もう戻せない

### 不変条件「鍵があれば、書くのは暗号文だけ」を、型と lint では守れないと書いているが、守れる部分がある

- 根拠:
  - Decision 4 の「登録の行を書く文は `store.sql` に値を直接埋め込むので、型と lint では守れない (置けない)」
  - tsutil の `src/sql-store/interface.ts:736` に `string: <T extends string>() =>` があり、表の定義の列に印を付けた文字列の型を付けられる。登録の作成 (`terminal.ts:590` の `saveAll`) は表の定義の型を通るので、パスワードの 2 列を `passwordColumns` だけが返す印の付いた型にすれば、平文を渡す書き方は型検査で落ちる
  - UPDATE の文 (`terminal.ts:688-694`) は列名を `registrationColumns.serverPass.name` のように表の定義から取る。`registrationColumns.serverPass` と `registrationColumns.workspacePass` を参照する箇所を 1 つの関数に限る規則は、`eslint.config.ts` が既に使っている `no-restricted-syntax` で書ける (同じファイルに、URL を文字列で組み立てる書き方を禁じる前例がある)
- 確かさ: 確かめた (コード)。lint の規則が実際に書けるかは試していない
- 放置した場合: パスワードを変える画面 ([4]) などで書く経路を足すときに、平文を書いても、型検査も lint も落ちない。テストを足し忘れれば気づかない

### HKDF の層は、根拠となる不変条件が無いのに、戻せない形式の要素を増やしている

- 根拠: 秘密は用途ごとに名前を付けた専用の 32 バイトの乱数 (Decision 1、名前に版 `v1` を含む)。その上に HKDF の info `nomie registration password v1` と salt (空) を足し、暗号文の接頭辞にも `v1` がある。HKDF が守るもの (1 つの秘密を複数の用途に分ける) は、秘密を用途ごとに分けた時点で要らない。32 バイトをそのまま AES-GCM の取り出せない鍵として import しても、Decision 2 と Decision 3 の要件は満たせる
- 確かさ: 確かめた (design の記述)。HKDF を外すべきかは判断
- 放置した場合: Rust の側で同じ形式を読む実装 (裏の同期) と固定したテストが、要らない導出の手順と定数を永久に持つ。版の数え方が 3 か所 (秘密の名前・HKDF の info・接頭辞) に分かれ、どれを上げれば何が読めなくなるかを判断し直すことになる

### tasks の 3.4 の「`isTauri` の差し替えは browser-check の今の仕組みに合わせる」の仕組みが無い

- 根拠: `client-web/scripts/` を `isTauri`・`__TAURI`・`addInitScript` で探しても、browser-check にページの読み込み前にスクリプトを差し込む仕組みも、Tauri を真似る仕組みも無い。`isTauri()` を真にすると、ページは Android でない限り `device_mark` も呼ぶ (`client-web/src/terminal.ts:38-43`) ので、真似るものは保管庫のコマンドだけで済まない
- 確かさ: 確かめた (grep)
- 放置した場合: web-host の「保管庫を使えない」のシナリオを確かめる段で、design に無い仕組み (ページに差し込むスクリプト、テストだけの分岐) を足すことになる。CLAUDE.md の「実装の途中で止める」の条件に当たる。device-mark と同じく、判断を client-core の純粋な関数に置いて単体テストで確かめるか、仕組みを design に書く

## ユーザーが判断すべきなのに、design に載っていない点

- Android で Keystore の鍵が使えなくなったとき (`PlatformFailure` になる場合) の扱い。今の design では起動しなくなり、直す手段はアプリのデータの消去だけ。作り直す側に含めるかを、判断する点の 4 と一緒に要件と得失の言葉で尋ねる
- 保管庫の項目の名前の付け方 (Windows の target、Linux の属性、Android の store の名前と項目の分け方) を固定すること。変えるとすべての登録が読めなくなり、保存先の change がこの口を使えば DB の鍵にも及ぶ
- 平文を暗号文に書き直したあとで、前の版の nomie (今のインストーラなど) を同じデータで動かすと、暗号文をパスワードとして送り、ログインに失敗する。入れ直すと平文で書かれる。データは失わない (推測。前の版は `settingsOf` で列をそのまま使う: `terminal.ts:467-471`)

## 確かめられなかったこと

- Tauri の Android が ndk-context を初期化する時機。tao 0.38.0 の `src/platform_impl/android/ndk_glue.rs:446` は、Activity の `onCreate` でアプリの context を使って初期化している。それが Tauri の `setup` より先に走るか (Kotlin の側の呼ぶ順) は読んでいない
- Tauri の `setup` が tokio の実行環境の中で呼ばれるか。zbus 5.19 の `tokio` 機能の `block_on` (`src/utils.rs:39-53`) は自前の tokio の `Runtime::block_on` で、非同期の文脈の中から呼ぶと panic する。`setup` で `Store::new` を呼ぶと、ここを通る。design の試作は Tauri の外のプロセスで行われている
- WebKitGTK で `CryptoKey` を Worker に structured clone できるか (design も未確認とし、tasks の 4.1 に置く)
- Android の IPC で `tauri::ipc::Response` が `ArrayBuffer` で届くか (tasks の 4.2)
- 書き直したあと、DB のファイルに平文が残らないか。テストと本番で SQLite の設定が違う: Node v24.18 の node:sqlite は `PRAGMA secure_delete` が 1、sqlite-wasm 3.54.1 は 0 (どちらも実行して確かめた)。node:sqlite で `secure_delete=0` にして、登録の行に似た 1 行の表で 2 列を長い暗号文に UPDATE したときは、ファイルに平文は残らなかった。sqlite-wasm の OPFS (opfs-sahpool) では確かめていない。spec の「フォルダに平文が残らない」は行の文字列だけを読み、ファイルは見ない
- 実機の Android で Keystore の鍵が使えなくなる頻度
