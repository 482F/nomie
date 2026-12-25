# Review

## 結論

ユーザーの判断が要る。Android で「保管庫の鍵を作り直す」が効かない場合は、判断する点の 4 に書かれた 1 つだけではない。Keystore の鍵が残っていて使えない場合も直らない (crate のソースで確かめた)。しかも「使えない」の間は、暗号文の登録は接続できず、`changeConnection` も断られる。そのため、まだ配っていない operation を送る道が無く、判断する点の 3 が (a) を退けた理由 (operation を失う) が、この場合には成り立たない。
あわせて、Android の store の設定のうち crate の既定に任せている部分 (filename・divider) は、戻せない付け方の一部なのに固定されていない。これは直してから進める。

## 指摘

### Android で Keystore の鍵が「残っているが使えない」と、作り直しでは直らない。その間は、配っていない operation を送る道も無い

- 根拠:
  - `/tmp/crsrc/android-native-keyring-store-2.0.0/src/by_store/vault.rs:457-464`: `find_key` は `KeyStore.getKey` を呼ぶ。鍵の別名はあるが `getKey` が例外を投げる場合、`find` (同 `:189-211`) は誤りを返す。store を作る `lookup` (`:45-79`) も、store ごと消す `delete` (`:85-109`。最初に `find` を呼ぶ) も、同じ誤りで失敗する。この場合、`reset` の「store ごと消す」はどの経路でも効かない
  - `getKey` は通るが暗号の準備 (`src/crypto.rs:72-74` の `cipher.init` と `init2`) が失敗する場合、store は作れて、`VAULTS` (プロセスの中の一覧) に入る (`vault.rs:73-77`)。`delete` は、その store がこのプロセスで使われていれば `NotSupportedByStore("Store is in use")` で断る (`vault.rs:90-93`、`store.rs:190-200` の doc「Vaults can't be deleted by a process that has previously used them」)。
    ページは起動のたびに先に `secret_get_or_create` を呼ぶ (Decision 2)。そのため、ボタンを押した時点の store は必ず使用中になっている。項目を消せても (`cred.rs:86-103` は鍵を使わない)、作る `set_secret` は暗号化で失敗する (`cred.rs:50-62`)。さらに store ごと消すことは断られる。アプリを起動し直しても、同じ順になる
  - design の判断する点の 4 が挙げる「直らない場合」は、鍵だけが残りファイルが無い場合だけ。tasks の 4.2 が確かめるのは「SharedPreferences だけを残して Keystore の鍵を消した」場合 (`Found::KeyLost`。store を作る時点で失敗し、`VAULTS` に入らないので、`delete` が効く) だけで、上の 2 つの場合は確かめない
  - spec の terminal の「保管庫を使えないとき」: `open` と `changeConnection` は何も変えずに `SecretStoreUnavailableError` で reject する。暗号文の登録は読めない登録 (接続しない) になる。保存しないでその場だけ接続する口は無い
  - design の判断する点の 3 (a) は、起動の失敗を退ける理由に「直す手段がアプリのデータの消去しかなく、まだ配っていない operation を失う」を挙げている。上の場合は、起動はするがデータの消去しか直す手段が無く、消去の前に operation を中継サーバへ送る手段も無い
- 確かさ: crate がこう振る舞うことは、ソースで確かめた。実機で Keystore の鍵がこの状態になる頻度は推測
- 放置した場合: Android でこの状態になると、その端末の暗号文の登録は、どれも二度と接続できない。新しい登録もできない。直すにはアプリのデータの消去が要り、送れなかった operation と添付の中身を失う。Goals の「パスワードを読めなくなっても、ワークスペースのデータは失わず、入れ直せば戻る」は、この場合には成り立たない。
  判断する点の 4 に、直らない場合を crate の振る舞いどおり列挙する。そのうえで、「使えない」の間に、入れ直したパスワードで保存せずに接続する道を置くかどうかを、ユーザーに尋ねる

### Android の store の付け方のうち、filename と divider を crate の既定に任せている。既定が変われば、store を開くことも消すこともできなくなる

- 根拠:
  - design の Decision 1: 「store の名前 `nomie-secrets`。ファイル名は crate の既定で `keyring-nomie-secrets`」。divider と `user-auth-*` については書いていない
  - `android-native-keyring-store-2.0.0/src/by_store/store.rs:20-43`: `StoreConfig` (name・filename・divider・user_auth_timeout) は、store のファイルに JSON で保存される。既定の divider は `"\u{FEFF}@\u{FEFF}"`
  - `store.rs:49-71` の `diff` は 4 つのどれかが違えば `Invalid` を返す。`vault.rs:189-199` の `find` は、開くときにも消すときにもこれを呼ぶ。crate の版を上げて既定の filename か divider が変わると、今の store は開けない。`delete` も同じ `find` を通るので消せない。`reset` で直らない
  - `src/by_store/mod.rs:14`: filename は Keystore の別名も兼ねる。同じ filename の store を別の保存の領域 (credential-protected と device-protected) に作ると `BadStoreFormat` になる。
    この change の store は、tao がアプリの context (credential-protected) で初期化した ndk-context の領域にできる (`/tmp/rvw/dl/tao/tao-0.38.0/src/platform_impl/android/ndk_glue.rs:436-449`)。Non-Goals は「裏の同期のための store の作り方 (`Store::new_with_context`)」を裏の同期の change に送る。しかし、その change が device-protected の領域で同じ名前の秘密を読む形は、ここで閉じる
- 確かさ: 保存と比較の振る舞いは、ソースで確かめた。crate が既定を変えるかどうかと、裏の同期が device-protected の領域を要るかどうかは推測
- 放置した場合: crate を上げただけで、すべての Android の端末で保管庫を使えなくなる (データの消去でしか直らない)。判断する点の 2 の「付け方」に、name・filename・divider を明示した値と、保存の領域 (credential-protected) を載せる

### 「使えない」の間も、サーバにワークスペースを作る口は止まらない。作ってから `open` で失敗する

- 根拠:
  - `client-web/src/shell/WorkspaceForm.vue:100-118`: 作るフォームは、`terminal.createWorkspaceOnServer` が成功してから `terminal.open` を呼ぶ。`open` が失敗すると「サーバに作りましたが、開けませんでした」を出す
  - spec の terminal の「保管庫を使えないとき」が止めるのは `open` と `changeConnection` だけ。`createWorkspaceOnServer` (`client-core/src/terminal-channel/serve.ts:296-297`、`workspace.ts:762`) は止めない。ui-shell の「保管庫を使えないときの表示」も、作るフォームについては書いていない
- 確かさ: 確かめた (コードと spec)
- 放置した場合: 保管庫を使えない端末でワークスペースを作ると、中継サーバにだけワークスペースが残る (端末の外に残る副作用)。次に作ろうとすると「既にある」になる。`createWorkspaceOnServer` も同じ誤りで断るか、フォームを止めることを spec に書く

### 判断する点の 7 の「確認用に分けられない」は、前提が違う。debug の版の秘密を分けないのは選択で、以後の Windows の確認がすべて本物の秘密に触れる

- 根拠:
  - design の判断する点の 7: 「資格情報マネージャーは…ユーザーごとに 1 つなので、確認用に分けられない」
  - 保管庫の項目の target は `<識別子>/secret/<名前>` で、識別子は debug と release で同じとしている (Decision 1)。分けられないのは、この選択の帰結にすぎない。Android の debug 版は `debugApplicationIdSuffix` で別のアプリにしている (`client-tauri/src-tauri/tauri.conf.json` の `bundle.android`)。PC の debug の版の target にも、同じように印を付けられる
  - Decision 1 の理由は「PC 版は webview の保存場所も識別子で決まるので、秘密も同じにする」。しかし Windows の確認は webview のデータを一時のフォルダに分けている (tasks の 4.3)。確認では、webview のデータが分かれていて秘密だけが共有される形になり、理由と逆になる
  - 「確認は作るか読むだけで、消さない」を守る仕組みは無い。確認用の版でも、「使えない」になれば「保管庫の鍵を作り直す」ボタンが出る。WSL で Windows の確認をするスレッドは、この change の後も続く (チャンネルの記録)
- 確かさ: 構成は確かめた。debug の版で target を分ける実装の手間は確かめていない
- 放置した場合: 次の版を入れたあと、どのスレッドの Windows の確認でも、作り直しのボタンか不具合でユーザーの PC の秘密を置き換えうる。そうなると、本物の nomie の全部の登録でパスワードの入れ直しが要る (データは失わない)。ユーザーは「分けられない」と読んで受け入れることになる

### 追加の認証データにフォルダの ID と列名を入れるが、何から守るのかが書かれていない。フォルダの名前が、戻せない形式の一部になる

- 根拠:
  - design の Decision 3: 「AAD で、暗号文を別のフォルダや別の列に写しても読めない」。これで防ぐ相手 (誰が行を写すのか) は書かれていない。Goals が守る相手は、保存場所を読める者。Risks は、同じユーザーで動くプログラムは資格情報マネージャーを読めると認めている。行を書き換えられる者に対して AAD が守るものは、名前を挙げられない。
    また、書き換えられる者が `serverUrl` を自分のサーバに替えれば、端末は復号したパスワードから導いた値をそこへ送る。AAD はこれを防がない
  - フォルダの ID は OPFS のディレクトリの名前 (`client-web/src/host.ts` の `workspaceDirectory`、`terminal.ts:572` の `crypto.randomUUID()`)。保存先を OPFS から移す change (設計中) がフォルダの名前を変えると、すべての登録が読めなくなる。この依存は「別の change との関係」にも判断する点の 2 にも無い
  - AAD の列名は、表の列の名前 (`registrationColumns.serverPass.name`、tsutil が snake_case にする) と別の固定の文字列でなければならない。固定のテストが列名を文字列で渡す形だと、本番のコードが表の定義から列名を作っていても、そのテストは通る
- 確かさ: コードは確かめた。保存先の change がフォルダの名前を変えるかどうかは推測
- 放置した場合: 裏の同期の Rust の実装と保存先の change が、フォルダの ID を知り、保ち続ける義務を負う。それで守られるものは無い。残すなら、判断する点の 2 にフォルダの名前への依存を書く。外すなら、AAD は版の文字列だけにする

### 形式を固定するテストの値を、テストする実装そのもので作る。design の文と実装の食い違いを見つけられない

- 根拠: design の Decision 3 「暗号文は一度だけ作って test に書く。Rust で読む実装を作るときも同じ値で確かめる」。TypeScript の実装が文と違うまま (たとえば AAD の `\0`、base64url と base64、IV と暗号文を並べる順) 値を作ると、その違いがテストに焼き込まれる。後の Rust の実装は design の文を読んで作るので、そこで初めて食い違う
- 確かさ: 確かめた (design の記述)。実装が違えるかどうかは推測
- 放置した場合: 戻せない形式が「最初の実装が出したもの」になり、文書とずれる。値は design の文から別の道具 (Node の `node:crypto` の `createCipheriv` など、WebCrypto でないもの) で作り、TypeScript の実装はそれを読めることで確かめる

### 「書くのは暗号文だけ」を守る lint は、列名を文字列で書いた UPDATE を見逃す。型の印も UPDATE を守らない

- 根拠:
  - tsutil の `src/sql-store/interface.ts:135-141`: `store.sql` のテンプレートの値は `unknown[]` なので、`StoredPassword` の印は UPDATE の値に効かない。印が効くのは `saveAll` だけ
  - design の lint は、`registrationColumns.serverPass` と `registrationColumns.workspacePass` を参照することを禁じる。一方、`` store.sql`UPDATE registration SET server_pass = ${p}` `` のように列名を文字列で書くと、型の印も lint も通る。design はこの穴を「置けない」とも書いていない
  - `eslint.config.ts:168-175` のコメントのとおり、`no-restricted-syntax` は後の設定が前の設定を置き換える。client-core に別の設定で足すと、`restrictImports` の動的な import の禁止が黙って消える (前例の `withUrlRules` は 1 つの設定に並べている)
- 確かさ: 型は確かめた。lint の規則が書けるかどうかは試していない
- 放置した場合: パスワードを変える画面 ([4]) などで書く経路を足すときに、平文を書いても型検査と lint のどちらも落ちない。テストを足し忘れれば気づかない。守れない部分を design に「置けない」と書く

### 「保管庫の鍵を作り直す」は、一時的な失敗のときにも出る。押した後に失敗したときの振る舞いも書かれていない

- 根拠:
  - design の判断する点の 3 (b) は、一時的な誤りで秘密を捨てうるので、自動の作り直しを退けた。一方、ボタンは「使えない」の理由によらず出る。Linux のロックの prompt を閉じた場合や、dbus が一時的に失敗した場合のように、起動し直せば直る失敗でも出る。確かめのダイアログの文 (ui-shell の spec) は「入れ直しが要る」だけを書き、起動し直せば直ることがあるとは書かない
  - web-host の spec の「保管庫の鍵を作り直す」は、`secret_reset` を呼んでから読み込み直すことだけを書く。`secret_reset` が reject したとき (Linux で Secret Service が無い、Android で上の場合) に、読み込み直すのか、理由を出すのかは書かれていない。項目を消してから作るので、作るところで失敗すれば、前の秘密は消えたまま失敗が返る
- 確かさ: 確かめた (design と spec)
- 放置した場合: 起動し直せば読めた秘密を、利用者がボタンで捨てうる (パスワードの入れ直しで済む)。失敗の扱いを実装する者が決めることになる (CLAUDE.md の「design に書いていない判断」)

### いちばん自信の無い点 (Tauri の Android の ndk-context) は、ソースで確かめられる

- 根拠: tao 0.38.0 (`client-tauri/src-tauri/Cargo.lock` の版) の `src/platform_impl/android/ndk_glue.rs:436-449` は、Activity の `onCreate` で、アプリの context を使って `ndk_context::initialize_android_context` を呼ぶ。android-native-keyring-store 2.0.0 の依存は `ndk-context = "0.1"` で、Cargo.lock の ndk-context は 0.1.1 の 1 つだけ。そのため両者は同じ static を見る。ページからのコマンドは `onCreate` の後に届く
- 確かさ: ソースで確かめた。実機では確かめていない
- 放置した場合: 不要な不安が判断する点に残るだけ (害は小さい)。`MainActivity` に Kotlin の初期化を足す準備は要らない見込み

## ユーザーが判断すべきなのに、design に載っていない点

- Android で Keystore の鍵が残っていて使えない場合も、作り直しでは直らない (判断する点の 4 より広い)。その間は暗号文の登録で接続できず、配っていない operation はデータの消去で失う。「使えない」の間に、入れ直したパスワードで保存せずに接続する道を置くか
- Android の store の付け方は、名前だけでなく filename・divider・保存の領域 (credential-protected) まで固定される。裏の同期が別の領域で同じ秘密を読む道は、ここで閉じる
- PC の debug の版と release の版で、保管庫の秘密を共有すること (分けられないのではなく、分けない選択)。以後の Windows の確認が、ユーザーの本物の秘密に触れる
- 追加の認証データにフォルダの ID を入れると、フォルダの名前を変えたときにすべての登録のパスワードが読めなくなる (保存先の change に義務が及ぶ)

## 確かめられなかったこと

- 実機の Android で Keystore の鍵が「残っているが使えない」状態になる頻度と、そのとき `getKey` が例外を投げるか `init2` が失敗するかの内訳
- Android の IPC で `tauri::ipc::Response` が `ArrayBuffer` として届くか (届かなければ、Android ではいつも「使えない」になる。ページの検査で安全には止まる)
- WebKitGTK で `CryptoKey` を Worker に structured clone できるか。WebKit は `CryptoKey` を直列化するときに、埋め込み側の主鍵で包む作りだったと記憶しているが、GTK の実装は読んでいない (推測)
- sqlite-wasm の opfs-sahpool で、書き直した行の前の平文が、ジャーナルや使い回されるファイルの場所に残るか
- Linux のデスクトップで、ロックされたコレクションの prompt が出なかったときに、`secret_get_or_create` が止まったままにならないか (止まれば、ページは本体を作る前で待ち続け、画面に何も出ない)
- lint の selector で、`registrationColumns` の分割代入や計算された名前での参照まで含めて塞げるか
