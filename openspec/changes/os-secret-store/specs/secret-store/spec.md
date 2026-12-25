## ADDED Requirements

### Requirement: 名前を付けた秘密を OS の保管庫に置く

client-tauri の Rust の module `secret_store` は、名前を付けた 32 バイトの秘密を OS の保管庫に置いて読む関数 `get_or_create(name)` を持 SHALL つ。
名前は `^[a-z0-9][a-z0-9-]{0,62}$` に合い、合わなければ保管庫に触れずに誤りにする。保管庫の項目は、アプリの識別子と名前で引く。
項目があればその秘密を返し、無ければ OS の乱数で 32 バイトを作って置き、置いたものを読み直して返す。1 つのプロセスの中の呼び出しは 1 つずつ行う。

#### Scenario: 無ければ作り、次は同じものを返す

- **WHEN** Linux で dbus のセッションと gnome-keyring を動かし、まだ無い名前で `get_or_create` を 2 回呼ぶ (2 回目は別のプロセスから)
- **THEN** 2 回とも同じ 32 バイトを返す

#### Scenario: 名前の誤り

- **WHEN** 名前に大文字か `/` を含めて `get_or_create` を呼ぶ
- **THEN** 誤りを返し、保管庫に触れない

### Requirement: 秘密を作り直す

`secret_store` は、名前の項目を消してから新しい秘密を作って返す関数 `reset(name)` を持 SHALL つ。同じ付け方の項目が複数あるときは、それぞれを消す。項目が壊れていて消せないときは、OS の store ごと消してから作る。
`get_or_create` は、長さが 32 バイトでない項目や読めない項目を作り直さず、誤りにする (作り直すのは `reset` だけ)。保管庫そのものを使えなければ、どちらも誤りにする。
store は呼ぶたびに作り、store を作る失敗も呼んだ関数の誤りになる。

#### Scenario: 長さの違う項目

- **WHEN** 同じ識別子と名前で 16 バイトの項目を保管庫に置いてから `get_or_create` を呼び、次に `reset` を呼ぶ
- **THEN** `get_or_create` は誤りを返して項目は 16 バイトのまま残り、`reset` は新しい 32 バイトを返し、そのあとの `get_or_create` も同じ 32 バイトを返す

#### Scenario: 保管庫が無い

- **WHEN** Linux で Secret Service の無い dbus のセッションで `get_or_create` を呼ぶ
- **THEN** 誤りを返し、プロセスは終わらない

### Requirement: OS ごとの保管庫

保管庫は、Windows では資格情報マネージャーの汎用の資格情報 (target は `<識別子>/secret/<名前>`、persistence は `Local`)、Linux では Secret Service の既定のコレクション (service は識別子、user は名前)、
Android では Keystore で暗号化した SharedPreferences (store の name と filename は `nomie-secrets`、divider は `\u{FEFF}@\u{FEFF}`、利用者の認証なし、保存の領域はアプリの context の領域、service は識別子、user は名前。crate の既定に任せずに明示する) で SHALL ある。
識別子は `tauri.conf.json` の `identifier` で、debug と release で同じである (PC 版は webview の保存場所も同じなので)。環境変数 `NOMIE_SECRET_SUFFIX` があれば、識別子の後ろに付ける (確認用のアプリの秘密を分ける)。

#### Scenario: 確認用の秘密を分ける

- **WHEN** Linux で、`NOMIE_SECRET_SUFFIX` を付けたプロセスと付けないプロセスで、同じ名前の `get_or_create` を呼ぶ
- **THEN** 2 つの秘密は異なる

#### Scenario: Windows と Android

- **WHEN** Windows の PC と Android の端末で、アプリの native-check から `secret_get_or_create` を呼び、アプリを起動し直してもう一度呼ぶ
- **THEN** 2 回とも同じ 32 バイトを返す

### Requirement: ページに出すコマンド

client-tauri は、非同期のコマンド `secret_get_or_create(name)` と `secret_reset(name)` をページに出 SHALL す。結果は秘密の生のバイト列 (ページでは `ArrayBuffer`) である。
名前がページに出す一覧 (`registration-passwords-v1` だけ) に無ければ、保管庫に触れずに誤りにする。保管庫の処理は、非同期の実行環境の外 (`spawn_blocking`) で行う。

#### Scenario: 一覧に無い名前

- **WHEN** ページから `secret_get_or_create('other-v1')` を呼ぶ
- **THEN** 誤りで reject し、保管庫に項目は増えない

#### Scenario: Linux の画面から呼ぶ

- **WHEN** Linux で dbus のセッションと gnome-keyring を動かしてアプリを起動し、ページから `secret_get_or_create('registration-passwords-v1')` を呼ぶ
- **THEN** 長さ 32 の `ArrayBuffer` で resolve する
