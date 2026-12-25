# Proposal

## Why

ワークスペースとサーバのパスワードは、ワークスペースのフォルダの端末固有の DB の登録の行に平文で入る (`internal-tables.ts` の `registrationTableDef`)。
保存場所を読める者 (Windows のユーザーのフォルダ、Linux のホーム、フォルダの写し) は、パスワードを読める。
`document/backlog.md` の「client-tauri」に、Tauri 版は OS の資格情報の保存先に置くと載っていた。

2026-12-25 にユーザーが、パスワードを OS に保存する対応を頼み、設計の案 1 (OS の保管庫には鍵だけを置き、パスワードはその鍵で暗号化して今の列に入れる) を選んだ。

## What Changes

- **保管庫の口** (新しい capability `secret-store`): Tauri の Rust に、名前を付けた 32 バイトの秘密を OS の保管庫に置いて読む口を足す
  (Windows の資格情報マネージャー、Linux の Secret Service、Android の Keystore と SharedPreferences)。
  Rust の関数 `get_or_create` と `reset` として持ち (Rust の別の処理からも呼べる)、ページへは、決めた名前だけを扱うコマンドで出す
- **パスワードの暗号化**: 端末の層は、登録のパスワードの扱い (平文・鍵・保管庫を使えない) を受け取る。
  鍵があれば、登録の行のパスワードの 2 列に暗号文 (接頭辞 `nomie-secret:v1:`) を書く。表の形は変えない (今のワークスペースは作り直さない)
- 鍵は、保管庫の秘密 `registration-passwords-v1` の 32 バイトそのもの。ページが保管庫のコマンドで秘密を読み、取り出せない鍵にして、本体の Worker に渡す
- 本体の Worker の起動の引数 (端末の印と鍵) を、Worker の名前から最初のメッセージに移す
- 平文で入っている今の行は、Tauri 版で用意するときに (開く前に) 暗号文に書き直す
- 暗号文を読めない (保管庫の秘密が変わった、フォルダを別の端末に写した) 登録は、開くが接続しない。保存した設定のパスワードを null (読めない) で持ち、接続の状態は失敗 (段階 `password`、接続し直さない) で、
  `changeConnection` に読めないパスワードを渡すまで続く。読めないパスワードに null を渡すと `PasswordRequiredError`
- 画面: 接続の失敗の文言に「保存したパスワードを読めない」を足し、接続の設定のフォームは、その状態では 2 つのパスワードを求める
- 保管庫を読めない (Secret Service が無い、壊れた、など) ときもアプリは起動する。暗号文のパスワードは読めず、新しい登録と接続の設定の保存は止める (平文に戻さない)。
  画面に理由と「保管庫の鍵を作り直す」ボタンを出す
- ブラウザ版は変えない (鍵を渡さず、平文のまま)

## 別の change との関係

- 「Tauri 版の保存先と本体の置き場所」(別のスレッドが設計中): sqlcipher の鍵はこの change の秘密から導かない (2026-12-25 にあちらが、フォルダごとの鍵を考えていると共有した)。保管庫の口はあちらも使う想定で、名前を付けて複数の秘密を置ける形にする
- Android の裏の同期 (別のスレッドが設計中): ページが無いときにも使えるよう、保管庫の口は Rust の関数として持つ。
  裏の同期がパスワードを読むには、Rust の側で同じ暗号の形式を読む実装が要る (この change では作らない。形式は design の Decision 3 に固定し、固定したテストの値を置く)

## Capabilities

### New Capabilities

- `secret-store`: OS の保管庫に名前を付けた秘密を置いて読む Rust の口と、ページに出すコマンド

### Modified Capabilities

- `terminal`: 登録のパスワードの暗号化、読めないパスワード、`changeConnection` の `PasswordRequiredError`
- `workspace-handle`: 接続の状態の段階 `password`
- `web-host`: ページが鍵を導き、起動の引数で本体の Worker に渡す
- `device-mark`: 端末の印も起動の引数で渡す
- `ui-shell`: 接続の失敗の文言と、接続の設定のフォーム

## Impact

- `client-tauri/src-tauri`: `secret_store.rs` (新しい)、`lib.rs`、`Cargo.toml` (keyring-core と OS ごとの保管庫の crate)
- `client-core`: `registration-password.ts`・`host-start.ts` (新しい)、`device-mark.ts`、`terminal.ts`、`workspace.ts`、`errors.ts`
- `client-web`: `terminal.ts`、`host.ts`、`shell/labels.ts`、`shell/ConnectionForm.vue`、`shell/HomePage.vue`
- `vueutil`: 確かめのダイアログ (無ければ足す)
- `document/architecture.md`、`document/backlog.md`
