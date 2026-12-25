# Design

## ユーザーが判断する点

1 は 2026-12-25 にユーザーが選んだ (設計の案 1)。2〜7 は戻せない判断か、確かめていない前提に乗る判断、またはユーザーの前の判断に触れる判断で、勧める案で書いてある。

1. **OS の保管庫には鍵だけを置き、パスワードはその鍵で暗号化して今の 2 列に入れる** (選んだ)。
   採らなかった案 2 は、パスワードそのものをフォルダごとに保管庫に入れる (`document/backlog.md` の文言どおり)。本体は Worker の中で Rust を呼べないので、作る・変える・外すたびにページを通す往復と、消し損ねた項目の掃除が要る
2. **暗号の形式と保管庫の項目の付け方を固定する** (戻せない。Decision 1・3)。接頭辞 `nomie-secret:v1:`、秘密の 32 バイトをそのまま鍵にする AES-256-GCM、秘密の名前 `registration-passwords-v1`、
   OS ごとの項目の付け方 (Windows の target `net.f482.nomie/secret/<名前>`、Linux の Secret Service の属性 service・username、Android の store の name `nomie-secrets`・filename `nomie-secrets`・divider と、保存の領域 (アプリの context の credential-protected))。
   変えると、すべての登録のパスワードを入れ直す (データは失わない)。保存先の change がこの口に鍵を置けば、付け方を変えたときにその鍵も見つからなくなる
3. **保管庫の秘密を読めないとき (保管庫が無い・壊れた・使えない) も、アプリは起動する** (Decision 5)。ワークスペースのデータは見えるが、暗号文のパスワードは読めず (接続しない)、新しい登録と接続の設定の保存は理由を出して止める (平文では書かない)。
   画面に理由と「保管庫の鍵を作り直す」ボタンを出し、押すと保管庫の項目を消して新しい秘密を作る (すべての登録のパスワードの入れ直しが要る。データは失わない)。秘密が無いだけ (初めての起動) なら黙って作る。
   採らない案: (a) 起動の失敗にする。Android では Keystore の鍵を失うと直す手段がアプリのデータの消去しかなく、まだ配っていない operation を失う (点検で、crate が store を作る時点で失敗することを確かめた)。
   (b) 壊れたと読める誤りで自動で作り直す。crate の誤りの種類と「作り直せば直るか」が OS ごとに食い違い (点検)、一時的な誤りで秘密を捨てうる。(c) 平文で続ける。黙って弱くなったことに誰も気づかない
4. **作り直しで直らない場合が残る**: Android で、(i) Keystore の鍵だけが残り SharedPreferences のファイルが無い、(ii) Keystore の鍵が残っているが使えない、のどちらかだと、crate は作り直しを断る (点検で crate のソースで確かめた。(ii) は、同じプロセスで一度使った store を消せないことにもよる。起きる頻度は分からない)。
   そのときも 3 のとおりアプリは使えるが、新しい登録ができず、直すにはアプリのデータの消去が要る。
   消去の前に、まだ配っていない operation を送れるよう、**保管庫を使えない間は、接続の設定に入れたパスワードで、保存せずにその起動の間だけ接続する** (勧める案。Decision 5)。採らなければ、その端末の暗号文の登録は接続できないまま、消去で operation を失う
5. **平文で入っている今の行は、Tauri 版で用意するときに暗号文に書き直す** (Decision 4)。12/24 の workspace-folder でユーザーは「移行は作らなくて良い」と決めたが、これは表の形を変えない 1 文の書き直しで、
   しないと今のワークスペースの平文が、作り直すまでフォルダに残る。書き直しは開く前に行うので、開けない登録も書き直す。
   書き直しても、DB のファイルの空いた場所に前の平文が残りうる (sqlite-wasm は `secure_delete` が既定で無効。端末固有の DB では有効にするが、ジャーナルと OPFS の場所の使い回しは確かめていない)。確実に消すにはワークスペースを作り直す。
   書き直したあとに前の版の nomie で同じデータを開くと、暗号文をパスワードとして送り、ログインに失敗する (入れ直せば戻る)
6. **sqlcipher (別の change) と重なる**。端末固有の DB を保管庫の鍵の sqlcipher で暗号化すれば、この change が守るもの (フォルダを読める者からパスワードを守る) は sqlcipher でも守られる。
   それでも先に入れる (sqlcipher はまだ設計中で、保存先を OPFS から移す大きな change に乗る)。sqlcipher が入ったあとも、Decision 3 の形式を読む義務は残る
7. **確認用のアプリの秘密を、ユーザーの本物の秘密と分ける**。資格情報マネージャーはユーザーごとに 1 つで、識別子が同じなら、Windows の確認 (webview のデータは一時のフォルダ) もユーザーの本物の項目を読み書きする。
   勧める案: 環境変数 `NOMIE_SECRET_SUFFIX` があれば、項目の付け方の識別子の後ろに付ける。native-check はそれを渡す。本物のアプリは渡さないので、今の付け方のまま。代わりの案: 分けずに、確認では作るか読むだけで消さない (守る仕組みは無い)

戻せる判断 (勧める案で書いてある):

- ページが秘密を読み、取り出せない鍵にして、端末の印と一緒に起動の引数 (最初のメッセージ) で本体に渡す。端末の印も Worker の名前から移す (Decision 2)
- 読めない登録は開いて接続しない。読めないことは、保存した設定のパスワードが無いこと (`null`) で表す (Decision 4)
- Windows の資格情報は、この PC だけに置き、ローミングしない (`Local`。Decision 1)
- ページに出すコマンドが返す秘密の名前は、決めた一覧だけ (Decision 1)
- 保管庫の Rust の口は `get_or_create` と `reset` だけ (Decision 1)
- ブラウザ版は変えない (Decision 6)

いちばん自信の無い点: Tauri の Android が、android-native-keyring-store の要る初期化 (`ndk-context`) を済ませているか。crate の README は「Tauri Mobile は用意している」と書くが、確かめていない (tasks の 4.2)。
済ませていなければ、crate の README の Kotlin の初期化を `MainActivity` に足す。

## Context

- 登録の行 (`internal-tables.ts` の `registrationTableDef`) は、フォルダの端末固有の DB に 1 行だけあり、`serverPass` と `workspacePass` を平文の文字列 (notNull) で持つ。
  書くのは `terminal.ts` の 2 か所 (登録の作成と `saveConnection`)、読むのは `settingsOf` の 1 か所
- 本体 (端末の層) は、ページが作る専用の Worker (`client-web/src/host.ts`) で動く。Tauri の `invoke` はページでしか使えない。
  前例: change `clone-detection` で、ページが Rust のコマンド `device_mark` を呼び、Worker の名前で本体に渡した
- Tauri の PC 版は 1 つのウィンドウ (single-instance) で、本体も 1 つ。ブラウザ版はタブごとに本体を作り、後から開いたタブが引き継ぐ
- 別のスレッドが、保存先を OPFS から外へ移す change と、Android の裏の同期を設計している。どちらも保管庫の口を使う想定で、裏の同期ではページが無い
- 2026-12-25 にこのクラウドの Linux で試作した (`/root/work/keyring-proto`、消える): keyring-core 1.1.0 と zbus-secret-service-keyring-store 1.0.1 (`rt-tokio-crypto-rust`) で、
  dbus のセッションと gnome-keyring-daemon 48.0 (nixpkgs 5560a08) に 32 バイトを置き、別のプロセスから読めた

## Goals / Non-Goals

Goals:

- Tauri 版で、保存場所 (ワークスペースのフォルダ) を読める者がパスワードを読めない
- パスワードを読めなくなっても (秘密が消えた・壊れた、フォルダを写した)、ワークスペースのデータは失わず、入れ直せば戻る
- 保管庫の口を、Rust の別の処理 (保存先、裏の同期) からも使える

Non-Goals:

- Android の裏の同期のための store の作り方 (`Store::new_with_context`)。裏の同期の change が決める
- ブラウザ版の暗号化 (12/14 の PoC のブランチ `claude-duet/poc-web-encryption` は pnote に無い)
- sqlcipher の鍵 (保存先の change が決める)
- Rust の側でパスワードを読む実装 (裏の同期が要るときに、Decision 3 の形式で作る)
- 前の版の端末 DB (`/nomie/terminal`) の平文 (2026-12-25 にユーザーが残すと決めた)
- アプリの中の悪意のあるスクリプトから守ること (本体はパスワードを平文で使って接続する)

## Decisions

### Decision 1: 保管庫の口は Rust の module `secret_store` に置く

- 秘密は 32 バイトの乱数で、名前 (`^[a-z0-9][a-z0-9-]{0,62}$`) を付けて置く。名前は秘密の用途と版を表す (`registration-passwords-v1`)
- Rust の関数は 2 つ: `get_or_create(name) -> Result<[u8; 32]>` (無ければ OS の乱数で作って置き、置いたものを読み直して返す。あるが長さが 32 でなければ誤り) と、
  `reset(name) -> Result<[u8; 32]>` (項目を消してから作る。同じ付け方の項目が複数あればそれぞれを消す (Linux で別のツールが足したときに起きた)。消せない壊れ方なら、OS の store ごと消してから作る。Android は、store のファイルが無いのに Keystore の鍵だけが残ると crate が store を作れないので、残った鍵を消す (エミュレーターで見つけた))。読むだけ・消すだけの口は、使う change が足す
- 呼ぶたびに OS の store を作る (Tauri の `setup` では作らない)。store を作る失敗 (Linux で Secret Service が無い、Android の `BadStoreFormat`) も、呼んだ関数の誤りになる。
  `setup` で作ると、失敗がアプリの異常終了になる (`lib.rs` の `.expect`。点検で確かめた)。1 つのプロセスの中の呼び出しは 1 つずつ行う (Mutex)
- 保管庫の項目の付け方 (戻せない。ユーザーが判断する点の 2)。識別子は `tauri.conf.json` の `identifier` で、debug と release で同じ (PC 版は webview の保存場所も識別子で決まるので、秘密も同じにする。Android の debug 版は別のアプリで、保管庫もアプリごとに分かれる)。
  環境変数 `NOMIE_SECRET_SUFFIX` があれば識別子の後ろに付ける (確認用。ユーザーが判断する点の 7)
  - Windows: 資格情報マネージャーの汎用の資格情報。target を `<識別子>/secret/<名前>` に固定し (crate の既定の連結は区切りが重なりうる)、persistence は `Local` (この PC だけ。既定の `Enterprise` はローミングのプロファイルで別の PC に写る)
  - Linux: Secret Service の既定のコレクション (zbus の実装、`rt-tokio-crypto-rust`)。keyring-core の service は識別子、user は名前、label は `nomie <名前>`
  - Android: android-native-keyring-store の store。name・filename (Keystore の別名も兼ねる) は `nomie-secrets`、divider は `\u{FEFF}@\u{FEFF}`、利用者の認証は求めない。どれも crate の既定に任せずに明示する (store に保存され、開くときと消すときに照合されるので、crate の既定が変わると開けなくなる)。
    保存の領域は、tao が `onCreate` で ndk-context に入れるアプリの context (credential-protected。tao 0.38.0 の `ndk_glue.rs`、点検で確かめた)。service は識別子、user は名前。SharedPreferences はバックアップと移行から外してある (change `client-tauri-base` の Decision 8)
  - 既定のコレクションがロックされていると、Linux の crate はロックを解く prompt を求める。prompt を出す仕組みの無い環境では、待たずに `NoStorageAccess(Prompt)` になった (2026-12-25 にこのクラウドで、gnome-keyring 48.0 のコレクションを `secret-tool lock` でロックして確かめた)。デスクトップでは prompt が出て、答えるまで待つ見込み (確かめていない)
  - Secret Service の無い dbus のセッションでは、store を作る時点で `PlatformFailure` (ServiceUnknown) になった (同じく確かめた)
- 保管庫の API は同期で、Linux の実装は中で tokio の実行環境を使う (非同期の文脈から呼ぶと panic する。点検)。関数は非同期の文脈から呼ばない (doc に書く。型では守れない)。コマンドは `spawn_blocking` を通す
- 画面の無い裏の処理 (Android の裏の同期) からは、`get_or_create` をそのまま呼べる見込み (store を呼ぶたびに作るので `setup` を通らなくてよい。ndk-context が初期化されていることが要る。裏の同期の change が確かめる)
- ページへは、非同期のコマンド `secret_get_or_create(name)` と `secret_reset(name)` で出し、結果を生のバイト列 (`tauri::ipc::Response`、ページでは `ArrayBuffer`) で返す。
  名前は `PAGE_SECRETS` の一覧 (この change では `registration-passwords-v1` だけ) に無ければ誤りにする (webview の中のコードが、ほかの用途の秘密を読めない)。
  Android の IPC で `ArrayBuffer` として届くかは確かめていない (tasks の 4.2)。ページは長さ 32 の `ArrayBuffer` でなければ誤りにする (数の配列を黙って受けない)
- 保管庫の項目を OS の画面から消すことは止められない。消されたら、次の起動で新しい秘密を作る (初めての起動と見分けられない)。今の登録はすべて「パスワードを読めない」になる

### Decision 2: 起動の引数を 1 つのメッセージにまとめる

- 起動の引数は `{ deviceMark, passwords }`。`passwords` は、平文 (ブラウザ版)・鍵 (取り出せない AES-GCM の `CryptoKey`)・使えない (保管庫を読めなかった理由) のどれか
- ページ (`client-web/src/terminal.ts`) は、起動の引数を client-core の純粋な関数 `decideHostStart({ tauri, android, invokeDeviceMark, invokeSecret })` で決め (今の `decideDeviceMark` を広げる)、
  Worker を作った直後に、通り道より前の最初のメッセージで送る。`CryptoKey` は structured clone で Worker に渡せる。
  秘密の生のバイト列は `decideHostStart` の中だけにあり、本体に渡らない。判断は Node の単体テストで確かめる (ブラウザで Tauri を真似る仕組みは作らない)
- 端末の印も Worker の名前からここに移す (起動の引数の口を 1 つにする。名前は DevTools とクラッシュの記録に出るので、鍵を載せられない)。
  起動の引数の型と読み方は client-core の `host-start.ts` に置き (今の `device-mark.ts` の Worker の名前の関数を置き換える)、ページと本体の両方が使う
- 本体は、起動の引数を受けるまで端末の層を用意しない。形に合わなければ、用意の失敗を通り道に知らせる (`'started'` の後なので、今の Worker の名前の失敗 (`'started'` の前の例外) と経路が変わる)
- 「保管庫の鍵を作り直す」は、ページが `secret_reset` を呼んでからページを読み込み直す (本体は新しい起動の引数で用意し直す)
- 前提: WebCrypto の AES-GCM は secure context で動く。Tauri の画面は `http://tauri.localhost` (Windows・Android) と `tauri://localhost` (Linux) で、どちらも secure context (`crypto.randomUUID` を既に使っている)。
  `CryptoKey` を Worker に渡せることは Node の `worker_threads` で確かめた (点検)。WebKitGTK では確かめていない (tasks の 4.1)
- 考え直す条件: 本体をページの外 (Rust、別のプロセス) に移すとき。鍵は本体の側が `secret_store` から直接読む

### Decision 3: 暗号の形式 (戻せない)

- 鍵: 保管庫の秘密 32 バイトをそのまま AES-256-GCM の鍵にする (秘密は用途ごとに名前を分けた専用の乱数なので、導出は挟まない。点検の指摘)
- 暗号文: AES-256-GCM、IV は 12 バイトの乱数、タグは 128 ビット。追加の認証データ (AAD) は UTF-8 の `nomie registration password v1` だけ。
  フォルダの ID と列名は入れない: 行を書き換えられる者からは守れない (URL も替えられる) ので守るものが無く、入れるとフォルダの名前が形式の一部になる (保存先の change が名前を変えると読めない。点検の指摘)
- 保存する文字列: `nomie-secret:v1:` + base64url (詰め物なし) の (IV ‖ 暗号文 ‖ タグ)
- 版は、秘密の名前 (`-v1`) と接頭辞 (`:v1:`) の 2 つで、どちらかを上げると今の暗号文は読めない (入れ直す)。AAD の文字列の `v1` は接頭辞の版と同じものとして一緒に変える
- 書式は `client-core/src/registration-password.ts` の 1 か所に書く。IV を外から渡す口は持たない (使い回しを防ぐ)。
  形式は、test の中で design のこの文から `node:crypto` (`createCipheriv`。WebCrypto でない別の道具) で作った暗号文を、`registration-password.ts` が読めることと、`registration-password.ts` が書いた暗号文を `node:crypto` で読めることで固定する
- 平文と見分ける: 接頭辞で始まれば暗号文、始まらなければ平文。`nomie-secret:v1:` で始まるパスワードを平文で書いた登録は、暗号文として読むので読めない登録になる (受け入れる)

### Decision 4: 端末の層の読み書き

- `createTerminal` は `passwords` (平文・鍵・使えない) を受け取る (省略できない。組み立ての誤りを型で見つける)
- 保存した設定の型 `StoredConnection` は、パスワードを `string | null` で持つ (null は読めない)。端末の層の項目の保存した設定と `openWorkspace` の接続の設定はこの型で、
  `openWorkspace` はパスワードが null の設定では接続を試さずに失敗 (段階 `password`) になる。`reconnectWith` はパスワードが null でない `ConnectionSettings` だけを受ける。
  `saveConnection` の補い (`change.xxxPass ?? settings.xxx.pass`) は `string | null` になり、null なら `PasswordRequiredError` を投げないと、`ConnectionSettings` を作れない (型検査が補う箇所を列挙する)
- 書く (登録の作成、`saveConnection`、平文の書き直し): `registration-password.ts` の `passwordColumns(passwords, folder, settings)` が 2 列の値を作る。平文なら平文、鍵なら暗号文、使えないなら `SecretStoreUnavailableError` を投げる (登録も保存もしない)
- 読む (用意のときの登録の行): `openPassword` が、暗号文で鍵がある → 復号 (失敗なら null)、暗号文でそれ以外 → null、平文 → そのまま、を返す。
  鍵があって平文だった列があれば、開く前に、行の 2 列を暗号文に書き直す (1 文。書けなければコンソールに出して開き、次の用意でまた書く)。使えないときは書き直さない
- 端末固有の DB の接続は `PRAGMA secure_delete = ON` にする (書き直した行の前の平文を、DB のファイルの空いた場所に残さないため。ジャーナルと OPFS の場所の使い回しは確かめていない)
- 読めない登録の `changeConnection` は、2 つとも渡せば暗号文で書いて接続し直す。それ以後は読めない登録でない (保存した設定のパスワードが null でなくなる)
- 守る不変条件: **鍵があるとき、端末固有の DB に書くパスワードは暗号文だけ**。守る仕組み:
  - 登録の表の 2 列の型を、印の付いた文字列 `StoredPassword` (`string<StoredPassword>()`) にする。作れるのは `passwordColumns` だけ (印は module の中の `unique symbol`)。作成の `saveAll` に平文を渡すと型検査で落ちる
  - UPDATE の文で 2 列を書くのは `registration-password.ts` の関数だけにし、`registrationColumns.serverPass` と `registrationColumns.workspacePass` をほかのファイルで参照することを `no-restricted-syntax` で禁じる (`eslint.config.ts` の今の `no-restricted-syntax` の設定に並べる。別の設定にすると前の規則を置き換えるため)
  - 守れない: 列名を文字列で書いた UPDATE (`store.sql` の値は `unknown` なので、印も lint も効かない)。`terminal.ts` のコメントに書く
  - 書く 3 つの経路のシナリオのテストが、行の文字列を読む

### Decision 5: 失敗の扱い

- 保管庫を読めない (`secret_get_or_create` の誤り。無いだけなら作るので誤りにならない): 起動の引数の `passwords` を「使えない」(誤りの名前と message) にして本体を用意する。アプリは起動する (ユーザーが判断する点の 3)
- 端末の層: 暗号文の登録は読めない登録 (接続しない) になる。平文の登録はそのまま使う (書き直さない)。`open` と `createWorkspaceOnServer` は `SecretStoreUnavailableError` で reject する (サーバにだけワークスペースを残さない)。
  `changeConnection` は、渡した設定 (読めないパスワードは両方渡す) で、端末固有の DB に書かずにその起動の間だけ接続し直す (ユーザーが判断する点の 4)。画面のフォームは、保存しないことを書く
- 画面: `#/` の一覧の上に、保管庫を読めないことと理由、「保管庫の鍵を作り直す」ボタンを出す。押すと確かめの文を出す。文には、すべての登録のパスワードの入れ直しが要ることと、起動し直せば直ることがある (ロックの解除を断った、など) ことを書く。
  確かめたら `secret_reset` を呼び、成功ならページを読み込み直す。失敗なら理由を出して読み込み直さない (前の項目は消えていることがある。次の起動でもう一度作り直せる)。
  端末の層の状態は、`TerminalEntry` とは別に、境の写し (`connectTerminal`) が読める端末の状態として出す
- 接続の失敗の文言に `password` (「保存したパスワードを読めません。接続の設定で入れ直してください」) を足す。接続の設定のフォームは、項目の接続の状態が `password` の失敗なら、2 つのパスワードの欄を必須にし、その旨を書く。
  `PasswordRequiredError` と `SecretStoreUnavailableError` の文言も足す
- 「保管庫の鍵を作り直す」ボタンの部品は汎用の部品 (確かめのダイアログ) を vueutil に置く (ユーザーの決まり)

### Decision 6: ブラウザ版は変えない

- ブラウザには OS の保管庫が無い。取り出せない `CryptoKey` を IndexedDB に置いても、プロファイルを写せば同じブラウザで使える。12/14 の PoC はこの change に入れない
- ブラウザ版のページは null を渡し、今までどおり平文で書く

## Risks / Trade-offs

- [Linux で Secret Service の無い環境では、新しい登録ができない] → ユーザーの方針で Linux は確かめる環境。確かめる手順 (gnome-keyring を dbus のセッションで動かす) を readme の「build native apps」に書く
- [保管庫の秘密を消すと、すべての登録のパスワードを入れ直す] → データは失わない。画面が理由を出す
- [鍵はページの JavaScript を通る] → パスワードも本体の JavaScript で平文で使うので、守る範囲は変わらない (Non-Goals)
- [Android の初期化が確かめられていない] → tasks の 4.2 で debug の APK で確かめる。ndk-context が無ければ crate が panic し、コマンドの誤りになる (`spawn_blocking` が panic を誤りにする) ので、画面に「保管庫を読めない」が出て気づく
- [保管庫を読めないと、新しい登録ができない] → 理由と作り直しのボタンを出す。作り直しで直らない Android の場合はアプリのデータの消去が要る (ユーザーが判断する点の 4)
- [Windows の資格情報マネージャーの項目は、同じユーザーで動く別のプログラムから読める] → OS の保管庫の性質。保存場所のファイルだけを読める者からは守る

## Open Questions

- 裏の同期がパスワードを読む方法 (Rust で Decision 3 を実装するか、裏の同期の本体が JavaScript で動くか)。裏の同期の change が決める
