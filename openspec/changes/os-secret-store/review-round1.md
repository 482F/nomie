# Review

## 結論

ユーザーの判断が要る。保管庫の項目が「無い」のではなく「あるが読めない」とき (Android の Keystore の鍵を失った、など)、Decision 5 によってアプリが起動しなくなる。Android でそれを直すにはアプリのデータを消すしかなく、その端末にしか無い operation を失う。この点が「ユーザーが判断する点」に無い。
あわせて、spec の差分が既存の要件と食い違うまま ADDED で書かれているので、直してから進める。

## 指摘

### 保管庫の項目が「あるが読めない」ときは、アプリが起動しなくなる。Android では直す手段がデータの消去しかない

- 根拠:
  - design の Decision 4 (判断する点の 4) が扱うのは「秘密が消えた」場合 (`get_or_create` が無いと読み、新しく作る) だけ。それ以外の誤りは Decision 5 によって本体の用意の失敗になり、アプリを使えない
  - android-native-keyring-store 2.0.0 (crates.io から取得): `src/by_store/mod.rs:31`「Creating a store whose file holds credentials but whose Keystore key is gone fails with BadStoreFormat」。`src/crypto.rs:86` は、復号に失敗すると `CorruptedData(DecryptionFailure)` を返す。どちらの場合も「無い」(NoEntry) にはならない。その store を消すのは `Store::delete` だけで、design にその口は無い
  - Windows でも、長さが 32 でない項目は「誤りにし、上書きしない」(Decision 1) ので、起動しなくなる。Windows では、ユーザーが資格情報マネージャーで項目を消せば直る
  - Linux で既定のコレクションがロックされているとき、zbus-secret-service-keyring-store 1.0.1 (`service.rs:216-217`、`cred.rs` の `ensure_unlocked`) はロックを解く prompt を出して待つ。prompt を出す仕組みが無い環境では、誤りにならずに止まったままになるかもしれない (推測)
- 確かさ: crate がこう振る舞うことは、ソースと doc で確かめた。Keystore の鍵を失う頻度と、Linux で止まることは推測
- 放置した場合: Android の実機で鍵を失うと、nomie を起動できなくなる。直すにはアプリのデータを消すしかなく、OPFS (まだ配っていない operation と添付の中身) も一緒に消える。Goals の「パスワードを読めなくなっても、ワークスペースのデータは失わず、入れ直せば戻る」が、この経路では成り立たない

### spec の差分が既存の要件と食い違うのに、ADDED だけで書いてある

- 根拠:
  - `openspec/specs/workspace-handle/spec.md:193`「開いた直後は接続中」。差分の「保存したパスワードを読めないまま開く」は「開いた直後から失敗」と書く。失敗の段階の一覧に `password` を足すことも、「接続の状態」の要件を MODIFIED にせず、ADDED の文中に書いている
  - `openspec/specs/terminal/spec.md:421`「パスワードに null を渡すと、保存したものを変えない」。差分は「片方でも null なら `PasswordRequiredError`」
  - `openspec/specs/ui-shell/spec.md:256`「パスワードの欄を空のまま送ると、そのパスワードは変えない」。差分は「空のまま送らない」
  - `openspec/specs/web-host/spec.md:80-86`「本体は専用の Worker に置く」は、ページと本体の約束として Worker の名前だけを書いている。最初のメッセージの約束は、別の ADDED の要件として足している
  - proposal は、これらを「Modified Capabilities」に載せている
- 確かさ: 確かめた
- 放置した場合: archive したあとの spec が、同じ口について逆のことを言う。どちらに合わせて書いたテストも「spec どおり」になり、後の change が古い方の文を根拠にする。該当する要件は MODIFIED で書き直す

### 「読めない登録」を、偽のパスワードと別に持つ真偽値で表している。どこが持つかも書かれていない

- 根拠:
  - `client-core/src/workspace.ts:58-61` の `ConnectionSettings` は、パスワードを `string` で持つ。Decision 5 では、`openWorkspace` が `passwordsUnreadable: boolean` を受ける一方で、`connection` に何を渡すか (空文字なのか) を書いていない
  - 端末の層の `Entry` (`terminal.ts:113-119`) にも、読めないことを持つ欄が無い。「`changeConnection` 以後は読めない登録でない」という状態を、どこに持つかが書かれていない
  - `saveConnection` (`terminal.ts:659-668`) は、`change.xxxPass ?? settings.xxx.pass` で、保存した値を補う。読めない登録で、この補いを止めるのは、別に持つ真偽値を見る分岐だけになる。読めないことは、端末の側の印とハンドルの段階 `password` の 2 か所に分かれて持たれる
- 確かさ: コードは確かめた。どう実装されるかは推測
- 放置した場合: 分岐を 1 つ書き漏らすと、偽のパスワード (空文字など) で接続を試みる。あるいは、保存しなおしで偽の値を暗号化して書く。型検査はどちらも見つけない。読めないことを、値の型 (パスワードが無いこと) で表せば、補う箇所と接続する箇所を型検査が列挙する

### 不変条件「鍵があれば、書くのは暗号文だけ」を守るのは、今ある 2 つの経路のシナリオのテストだけ

- 根拠: Decision 4 の「書く口は `sealPassword` を通る 2 か所で、テストが行の文字列を読んで確かめる」。登録の行を書き換える既存の 5 か所 (`terminal.ts:318-327`、`427-434`、`437-449`、`512-524`、`686-694`) は、どれも `store.sql` の UPDATE に値を直接埋め込んでおり、列の型を通らない。`string<T>()` で列に印を付けても、この書き方は検査されない
- 確かさ: 確かめた
- 放置した場合: パスワードの列を書く経路をあとで足すと (パスワードを変える画面、[4] など)、平文を書いてもテストも型検査も落ちない。守る仕組みを置けないなら、置けないと design に書く (CLAUDE.md の「撤回しやすくつくる」)

### 「debug 版は `net.f482.nomie.debug`」の出どころが無い。Windows の確認は、ユーザーのインストール済みの nomie と同じ資格情報を使う

- 根拠:
  - `client-tauri/src-tauri/tauri.conf.json` の `identifier` は `net.f482.nomie` だけ。`.debug` は `bundle.android.debugApplicationIdSuffix` (Android の gradle) にしか無い。Rust は、`app.config().identifier` を読めば両方の版で `net.f482.nomie` を得る。`cfg(debug_assertions)` で分ければ、同じ origin の OPFS (`http://tauri.localhost`) を使う Windows・Linux の debug ビルドと release ビルドで、秘密だけが分かれる
  - Android の保管庫は、アプリごとの SharedPreferences と Keystore なので、識別子で分けなくても分かれる
  - `client-web/scripts/native-check.ts:7,222-234` が Windows のデータを分けるのは `WEBVIEW2_USER_DATA_FOLDER` だけ。資格情報マネージャーは分かれない。tasks の 4.3 は、確認で `net.f482.nomie/secret/registration-passwords-v1` ができることを期待しつつ、「インストール済みの nomie には触れない」と書いている
- 確かさ: 設定と確認のスクリプトは確かめた。debug と release で秘密が分かれて登録が読めなくなることは、実装の選び方しだいなので推測
- 放置した場合: Windows の確認が、ユーザーの実際のアプリの秘密を作るか、読む。確認か後片付けがそれを消すと、ユーザーの登録はすべて「読めない」になる。Decision 1 の debug の扱いは、実装する者が推測で決めることになる

### 形式を固定するテストは、`sealPassword` に IV を外から渡す口を要する。どう渡すかが書かれていない

- 根拠: Decision 3 と、terminal の「形式の固定」のシナリオ (固定した IV で暗号文を作り、固定した文字列と比べる)。暗号化は IV を内部で作るので、テストで IV を決めるには、公開する関数に IV の引数が要る
- 確かさ: 確かめた (design の記述から)
- 放置した場合: AES-GCM で IV を使い回すと、暗号が破れる。製品のコードから呼べる口に IV の引数を置くことになる。固定した暗号文を復号するテストと、暗号化して復号する往復のテストがあれば、形式は固定できる (IV の口は要らない)

### 本体の起動の引数を受け取る口が 2 つになる

- 根拠: 端末の印は Worker の名前で渡す (`client-web/src/host.ts:25`、`terminal.ts:56-59`)。鍵は、最初のメッセージで渡す (Decision 2)。Decision 2 は「Worker の名前は DevTools とクラッシュの記録に出る」ことを理由に、名前を使わない。それでも端末の印は名前に残り、名前を読めないときの失敗 (`'started'` の前の例外) と、メッセージが形に合わないときの失敗 (`'started'` の後の用意の失敗) という、別の約束と別の失敗の経路を 2 つの文書に書くことになる
- 確かさ: 確かめた
- 放置した場合: 起動の引数を足すたびに、どちらの口に載せるかを判断し直すことになる (CLAUDE.md の「1 つの判断は 1 箇所に閉じる」)。端末の印も最初のメッセージに移せば、口は 1 つになる

### 「裏の同期からも使える」は、保管庫の口を Rust の関数にして `get`・`delete` を足す理由になっていない

- 根拠: android-native-keyring-store の README は、`Store::new` が ndk-context の初期化を要るとし、background callback 用に `Store::new_with_context` を別に用意している。Decision 1 と tasks の 2.2 は、Tauri の `setup` で既定の store を置く。画面の無い裏の処理 (Activity が無い) では、`setup` も ndk-context も通らないので、同じ関数は使えない見込み。この change で使うのは `get_or_create` だけで、`get` は使われず、`delete` はテストだけが使う
- 確かさ: README は確かめた。裏の同期でどう動くかは推測
- 放置した場合: 将来の要件のために足した口が、その要件で使えないまま残る (CLAUDE.md の「将来あるかもしれない要件のための抽象化は足さない」)

## ユーザーが判断すべきなのに、design に載っていない点

- 保管庫の項目があるのに読めないとき (Android の Keystore の鍵を失った、長さが違う、壊れた) の扱い。今の design では、アプリが起動しなくなり、Android ではデータを消すしかない。代わりに Decision 4 と同じく秘密を作り直せば、パスワードの入れ直しで済む。どちらにするかは、要件と得失の言葉で尋ねる
- sqlcipher (別のスレッドが設計中) との重なり。端末固有の DB を、保管庫に置いた鍵の sqlcipher で暗号化するなら、この change が守る脅威 (フォルダを読める者) は sqlcipher でも守られる。そのあとにも、この change の固定した形式 (Decision 3) と、裏の同期で同じ形式を Rust で読む実装を持つ義務が残る。それでも先にこれを入れるか
- 平文の行を暗号文に書き直すこと (Decision 4) は、移行にあたる。2026-12-24 の workspace-folder で、ユーザーは「移行は作らなくて良いです。新規にワークスペースをつくります」と答えている。design はこれを戻せる判断の一覧に置くだけ。加えて、書き直すのは「開けたら」だけなので、開けなかった登録には平文が残り続ける
- Windows の確認 (tasks の 4.3) は、ユーザーのインストール済みの nomie と同じ資格情報の項目を作るか、読む。design は「資格情報を足すことは伝える」とするが、それが実際のアプリの秘密になることは書いていない

## 確かめられなかったこと

- Tauri (tao) の Android が ndk-context を初期化するか。tao と wry のソースが手元に無い (design 自身も未確認とし、tasks の 4.2 に置いている)
- Android の Tauri の IPC で、`tauri::ipc::Response` がページに `ArrayBuffer` として届くか。postMessage の経路に落ちると、数の配列で届くかもしれない
- WebKitGTK (Linux) で `CryptoKey` を Worker に structured clone できるか。Node v24.18 の `worker_threads` と `MessageChannel` では渡せ、受けた側で暗号化できることを確かめた。Chromium (WebView2・Android) では標準どおり渡せるはず
- 平文を暗号文に書き直したあと、DB のファイルやジャーナル (opfs-sahpool の使い回すファイル) に平文が残らないか。node:sqlite で、1 行を UPDATE した単純な場合には、ファイルに平文が残らないことを確かめた。sqlite-wasm の OPFS では確かめていない
- Android の実機で Keystore の鍵を失う頻度
