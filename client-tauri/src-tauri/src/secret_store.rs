//! 保管庫の口 (openspec の secret-store、change os-secret-store の design の Decision 1)。
//! 名前を付けた 32 バイトの秘密を OS の保管庫 (Windows の資格情報マネージャー、Linux の Secret Service、Android の Keystore と SharedPreferences) に置いて読む。
//! Rust の関数として持ち (Rust の別の処理からも呼べる)、ページへはコマンドで出す。
//!
//! - store は呼ぶたびに作る (`setup` で作ると、作る失敗がアプリの異常終了になるため)。store を作る失敗も呼んだ関数の誤りになる
//! - 保管庫の API は同期で、Linux の実装は中で tokio の実行環境を使う。非同期の文脈から呼ばない (コマンドは `spawn_blocking` を通す。型では守れない)
//! - 項目の付け方は戻せない (変えると前の秘密が見つからない)。`entry_in` の 1 か所に書く

use keyring_core::{api::CredentialStore, Entry, Error as KeyringError};
use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};

/// 秘密の長さ (AES-256 の鍵)
pub const SECRET_BYTES: usize = 32;

/// ページに出すコマンドが扱える秘密の名前 (webview の中のコードが、ほかの用途の秘密を読めない)。
/// client-core の `registrationSecretName` と同じ値
pub const PAGE_SECRETS: &[&str] = &["registration-passwords-v1"];

/// 確認用のアプリの秘密を分ける環境変数。値を識別子の後ろに付ける (native-check が渡す。本物のアプリは渡さない)
pub const SUFFIX_ENV: &str = "NOMIE_SECRET_SUFFIX";

/// 保管庫の項目を引く識別子 (`init` で決める)
static SERVICE: OnceLock<String> = OnceLock::new();
/// 1 つのプロセスの中の呼び出しを 1 つずつ行う
static LOCK: Mutex<()> = Mutex::new(());

/// 保管庫の口の誤り
#[derive(Debug)]
pub enum SecretError {
  /// 名前が `^[a-z0-9][a-z0-9-]{0,62}$` に合わない、かページに出す一覧に無い
  InvalidName(String),
  /// `init` の前に呼んだ
  NotInitialized,
  /// 項目の長さが 32 バイトでない (作り直すのは `reset` だけ)
  WrongLength(usize),
  /// OS の保管庫の誤り (保管庫を使えない、読めない、など)
  Store(KeyringError),
  /// 乱数を作れない
  Random(String),
}

impl std::fmt::Display for SecretError {
  fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
    match self {
      SecretError::InvalidName(name) => write!(f, "invalid secret name: {name:?}"),
      SecretError::NotInitialized => write!(f, "the secret store is not initialized"),
      SecretError::WrongLength(len) => {
        write!(f, "the secret in the store is {len} bytes, not {SECRET_BYTES} bytes")
      }
      SecretError::Store(error) => write!(f, "{error}"),
      SecretError::Random(error) => write!(f, "failed to make a random secret: {error}"),
    }
  }
}

impl std::error::Error for SecretError {}

impl From<KeyringError> for SecretError {
  fn from(error: KeyringError) -> Self {
    SecretError::Store(error)
  }
}

pub type Result<T> = std::result::Result<T, SecretError>;

/// 識別子を決める (Tauri の `setup` で、`tauri.conf.json` の `identifier` を渡す)。`SUFFIX_ENV` があれば後ろに付ける。2 回目以降は何もしない
pub fn init(identifier: &str) {
  let suffix = std::env::var(SUFFIX_ENV).unwrap_or_default();
  let _ = SERVICE.set(format!("{identifier}{suffix}"));
}

/// 名前を検査する
pub fn check_name(name: &str) -> Result<()> {
  let mut chars = name.chars();
  let valid_first = chars.next().is_some_and(|c| c.is_ascii_lowercase() || c.is_ascii_digit());
  let valid_rest = chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
  if valid_first && valid_rest && name.len() <= 63 {
    Ok(())
  } else {
    Err(SecretError::InvalidName(name.to_owned()))
  }
}

/// ページに出すコマンドの名前を検査する (一覧に無ければ誤り)
pub fn check_page_name(name: &str) -> Result<()> {
  check_name(name)?;
  if PAGE_SECRETS.contains(&name) {
    Ok(())
  } else {
    Err(SecretError::InvalidName(name.to_owned()))
  }
}

fn service() -> Result<&'static str> {
  SERVICE.get().map(String::as_str).ok_or(SecretError::NotInitialized)
}

/// 名前の秘密を返す。無ければ OS の乱数で作って置き、置いたものを読み直して返す。長さの違う項目は誤り (作り直さない)
pub fn get_or_create(name: &str) -> Result<[u8; SECRET_BYTES]> {
  check_name(name)?;
  let service = service()?;
  let _guard = LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
  get_or_create_in(&os::open_store()?, service, name, &os::modifiers(service, name))
}

/// 名前の項目を消してから新しい秘密を作って返す。項目を消せない壊れ方なら、OS の store ごと消してから作る
/// (store ごと消せない OS では、最初の誤りを返す)
pub fn reset(name: &str) -> Result<[u8; SECRET_BYTES]> {
  check_name(name)?;
  let service = service()?;
  let _guard = LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
  reset_in(os::open_store, os::delete_store, service, name, &os::modifiers(service, name))
}

/// 項目の付け方の 1 つ: OS ごとの modifiers (`os::modifiers`)
type Modifiers = Vec<(&'static str, String)>;

/// 項目の付け方 (戻せない。design の Decision 1): service は識別子、user は名前、それに OS ごとの modifiers
fn entry_in(store: &Arc<CredentialStore>, service: &str, name: &str, modifiers: &Modifiers) -> Result<Entry> {
  if modifiers.is_empty() {
    return Ok(Entry::new_in_store(store, service, name)?);
  }
  let modifiers: HashMap<&str, &str> = modifiers.iter().map(|(k, v)| (*k, v.as_str())).collect();
  Ok(Entry::new_in_store_with_modifiers(store, service, name, &modifiers)?)
}

fn to_secret(bytes: Vec<u8>) -> Result<[u8; SECRET_BYTES]> {
  let len = bytes.len();
  bytes.try_into().map_err(|_| SecretError::WrongLength(len))
}

fn create_in(entry: &Entry) -> Result<[u8; SECRET_BYTES]> {
  let mut secret = [0u8; SECRET_BYTES];
  getrandom::fill(&mut secret).map_err(|error| SecretError::Random(error.to_string()))?;
  entry.set_secret(&secret)?;
  // 置いたものを読み直して返す (保管庫が変えて置いたら、次に読むものと食い違うため)
  to_secret(entry.get_secret()?)
}

fn get_or_create_in(
  store: &Arc<CredentialStore>,
  service: &str,
  name: &str,
  modifiers: &Modifiers,
) -> Result<[u8; SECRET_BYTES]> {
  let entry = entry_in(store, service, name, modifiers)?;
  match entry.get_secret() {
    Ok(bytes) => to_secret(bytes),
    Err(KeyringError::NoEntry) => create_in(&entry),
    Err(error) => Err(error.into()),
  }
}

/// 項目を消す。同じ付け方の項目が複数ある (別のツールが足したなど) ときは、それぞれを消す
fn delete_all(entry: &Entry) -> Result<()> {
  match entry.delete_credential() {
    Ok(()) | Err(KeyringError::NoEntry) => Ok(()),
    Err(KeyringError::Ambiguous(entries)) => entries.iter().try_for_each(|entry| match entry.delete_credential() {
      Ok(()) | Err(KeyringError::NoEntry) => Ok(()),
      Err(error) => Err(error.into()),
    }),
    Err(error) => Err(error.into()),
  }
}

fn reset_in(
  open_store: impl Fn() -> Result<Arc<CredentialStore>>,
  delete_store: impl Fn() -> Result<bool>,
  service: &str,
  name: &str,
  modifiers: &Modifiers,
) -> Result<[u8; SECRET_BYTES]> {
  let replaced = (|| {
    let entry = entry_in(&open_store()?, service, name, modifiers)?;
    delete_all(&entry)?;
    create_in(&entry)
  })();
  match replaced {
    Ok(secret) => Ok(secret),
    Err(first) => {
      log::warn!("failed to replace the secret {name:?} ({first}); deleting the store");
      if !delete_store().map_err(|_| first)? {
        log::warn!("there was no store to delete");
      }
      create_in(&entry_in(&open_store()?, service, name, modifiers)?)
    }
  }
}

#[cfg(windows)]
mod os {
  use super::*;

  pub fn open_store() -> Result<Arc<CredentialStore>> {
    Ok(windows_native_keyring_store::Store::new()?)
  }

  /// 資格情報マネージャーは項目ごとに消せるので、store ごと消す口は無い
  pub fn delete_store() -> Result<bool> {
    Err(SecretError::Store(KeyringError::NotSupportedByStore(
      "the Windows credential store cannot be deleted as a whole".to_owned(),
    )))
  }

  /// target を固定し (crate の既定の連結は区切りが重なりうる)、この PC だけに置く (既定の Enterprise はローミングのプロファイルで写る)
  pub fn modifiers(service: &str, name: &str) -> Modifiers {
    vec![("target", format!("{service}/secret/{name}")), ("persistence", "Local".to_owned())]
  }
}

#[cfg(target_os = "linux")]
mod os {
  use super::*;

  pub fn open_store() -> Result<Arc<CredentialStore>> {
    Ok(zbus_secret_service_keyring_store::Store::new()?)
  }

  /// Secret Service のコレクションは消さない (ほかのアプリの秘密もある)
  pub fn delete_store() -> Result<bool> {
    Err(SecretError::Store(KeyringError::NotSupportedByStore(
      "the Secret Service collection is not deleted".to_owned(),
    )))
  }

  /// service は識別子、user は名前、label は人が読むための名前
  pub fn modifiers(_service: &str, name: &str) -> Modifiers {
    vec![("label", format!("nomie {name}"))]
  }
}

#[cfg(target_os = "android")]
mod os {
  use super::*;

  const STORE_FILENAME: &str = "nomie-secrets";

  /// store の設定。crate の既定に任せずに明示する (store に保存され、開くときと消すときに照合されるので、crate の既定が変わると開けなくなる)
  fn configuration() -> HashMap<&'static str, &'static str> {
    HashMap::from([
      ("name", "nomie-secrets"),
      ("filename", STORE_FILENAME),
      ("divider", "\u{FEFF}@\u{FEFF}"),
      ("user-auth-required", "false"),
    ])
  }

  fn platform_failure(error: jni::errors::Error) -> SecretError {
    SecretError::Store(KeyringError::PlatformFailure(Box::new(error)))
  }

  /// アプリの context (画面の起動では tao が入れたもの、画面の無い起動では裏での同期の JNI が入れたもの。src/android_context.rs) を
  /// crate に渡す形にする。`ndk_context` は使わない (画面の無い起動では入らないため。change android-sync-engine の Decision 8)
  fn keyring_context() -> Result<android_native_keyring_store::AndroidContext> {
    let (vm, context) = crate::android_context::get().ok_or(SecretError::NotInitialized)?;
    let mut env = vm.attach_current_thread().map_err(platform_failure)?;
    Ok(android_native_keyring_store::AndroidContext::new(&mut env, context)?)
  }

  /// アプリの context (credential-protected の領域) の store
  pub fn open_store() -> Result<Arc<CredentialStore>> {
    let config = android_native_keyring_store::by_store::store::StoreConfig::from_configuration(&configuration())?;
    Ok(android_native_keyring_store::Store::new_with_context(keyring_context()?, config)?)
  }

  /// store (SharedPreferences のファイルと Keystore の鍵) ごと消す。同じプロセスで使った store は crate が消さない。
  /// ファイルが無いと crate は何も消さないが、Keystore の鍵だけが残っていると、crate は鍵を上書きせずに store を作れない
  /// (「Encryption key already exists」)。そのときは残った鍵を消す (鍵の別名はファイル名。crate の `create_key`)
  pub fn delete_store() -> Result<bool> {
    if android_native_keyring_store::Store::delete_with_context(&keyring_context()?, &configuration())? {
      return Ok(true);
    }
    delete_left_key(STORE_FILENAME)
  }

  /// Keystore (`AndroidKeyStore`) の別名の鍵を消す。消したら真
  fn delete_left_key(alias: &str) -> Result<bool> {
    use jni::objects::{JObject, JValue};
    let failure = platform_failure;
    let (vm, _) = crate::android_context::get().ok_or(SecretError::NotInitialized)?;
    let mut env = vm.attach_current_thread().map_err(failure)?;
    let result = (|| -> jni::errors::Result<bool> {
      let provider = env.new_string("AndroidKeyStore")?;
      let keystore = env
        .call_static_method(
          "java/security/KeyStore",
          "getInstance",
          "(Ljava/lang/String;)Ljava/security/KeyStore;",
          &[JValue::Object(&provider)],
        )?
        .l()?;
      env.call_method(
        &keystore,
        "load",
        "(Ljava/security/KeyStore$LoadStoreParameter;)V",
        &[JValue::Object(&JObject::null())],
      )?;
      let name = env.new_string(alias)?;
      let contains = env
        .call_method(&keystore, "containsAlias", "(Ljava/lang/String;)Z", &[JValue::Object(&name)])?
        .z()?;
      if contains {
        log::warn!("deleting the Keystore key {alias:?} left without its store file");
        env.call_method(&keystore, "deleteEntry", "(Ljava/lang/String;)V", &[JValue::Object(&name)])?;
      }
      Ok(contains)
    })();
    if env.exception_check().unwrap_or(false) {
      let _ = env.exception_describe();
      let _ = env.exception_clear();
    }
    result.map_err(failure)
  }

  pub fn modifiers(_service: &str, _name: &str) -> Modifiers {
    Vec::new()
  }
}

#[cfg(not(any(windows, target_os = "linux", target_os = "android")))]
mod os {
  use super::*;

  pub fn open_store() -> Result<Arc<CredentialStore>> {
    Err(SecretError::Store(KeyringError::NoDefaultStore))
  }

  pub fn delete_store() -> Result<bool> {
    Ok(false)
  }

  pub fn modifiers(_service: &str, _name: &str) -> Modifiers {
    Vec::new()
  }
}

/// ページに出すコマンド: 名前の秘密を返す (無ければ作る)。結果は生のバイト列 (ページでは `ArrayBuffer`)
#[tauri::command]
pub async fn secret_get_or_create(name: String) -> std::result::Result<tauri::ipc::Response, String> {
  run_for_page(name, get_or_create).await
}

/// ページに出すコマンド: 名前の秘密を作り直して返す
/// 作り直した後は、すべてのデータのフォルダの本体の世代を終える (画面は「開き直す」を出し、開き直した本体は新しい鍵で用意する。
/// change tauri-data-folder の design の Decision 7)
#[tauri::command]
pub async fn secret_reset(app: tauri::AppHandle, name: String) -> std::result::Result<tauri::ipc::Response, String> {
  let result = run_for_page(name, reset).await;
  if result.is_ok() {
    crate::data_folder::end_all_hosts(&app);
    // 端末の秘密が変わると、残したタブのファイルの名前が変わって読めなくなるので消す (change tab-shell)
    crate::ui_session::clear_all(&app);
  }
  result
}

/// 名前を検査し、保管庫の処理を非同期の実行環境の外で行う (panic も誤りにする)
async fn run_for_page(
  name: String,
  f: fn(&str) -> Result<[u8; SECRET_BYTES]>,
) -> std::result::Result<tauri::ipc::Response, String> {
  check_page_name(&name).map_err(|error| error.to_string())?;
  let secret = tauri::async_runtime::spawn_blocking(move || f(&name))
    .await
    .map_err(|error| format!("the secret store failed: {error}"))?
    .map_err(|error| error.to_string())?;
  Ok(tauri::ipc::Response::new(secret.to_vec()))
}

#[cfg(test)]
mod tests {
  use super::*;
  use keyring_core::mock;

  /// mock の store は modifiers を受け付けない
  const NONE: Modifiers = Vec::new();

  fn mock_store() -> Arc<CredentialStore> {
    mock::Store::new().unwrap()
  }

  #[test]
  fn names_are_checked() {
    for name in ["registration-passwords-v1", "a", "0-x"] {
      assert!(check_name(name).is_ok(), "{name}");
    }
    let long = "a".repeat(64);
    for name in ["", "A", "a/b", "-a", "a_b", "ä", long.as_str()] {
      assert!(matches!(check_name(name), Err(SecretError::InvalidName(_))), "{name}");
    }
    assert!(check_page_name("registration-passwords-v1").is_ok());
    assert!(matches!(check_page_name("other-v1"), Err(SecretError::InvalidName(_))));
  }

  #[test]
  fn creates_when_absent_and_returns_the_same_next_time() {
    let store = mock_store();
    let first = get_or_create_in(&store, "net.example", "a", &NONE).unwrap();
    let second = get_or_create_in(&store, "net.example", "a", &NONE).unwrap();
    assert_eq!(first, second);
    let other = get_or_create_in(&store, "net.example", "b", &NONE).unwrap();
    assert_ne!(first, other);
  }

  #[test]
  fn a_wrong_length_is_an_error_and_is_kept_until_reset() {
    let store = mock_store();
    let entry = entry_in(&store, "net.example", "a", &NONE).unwrap();
    entry.set_secret(&[1u8; 16]).unwrap();
    assert!(matches!(get_or_create_in(&store, "net.example", "a", &NONE), Err(SecretError::WrongLength(16))));
    assert_eq!(entry.get_secret().unwrap(), vec![1u8; 16]);
    let open = || Ok(store.clone());
    let replaced = reset_in(open, || Ok(false), "net.example", "a", &NONE).unwrap();
    assert_eq!(get_or_create_in(&store, "net.example", "a", &NONE).unwrap(), replaced);
  }

  #[test]
  fn other_errors_are_returned_without_creating() {
    let store = mock_store();
    let entry = entry_in(&store, "net.example", "a", &NONE).unwrap();
    entry.set_secret(&[1u8; 32]).unwrap();
    let cred: &mock::Cred = entry.as_any().downcast_ref().unwrap();
    cred.set_error(KeyringError::NoStorageAccess("locked".into()));
    assert!(matches!(
      get_or_create_in_entry(&entry),
      Err(SecretError::Store(KeyringError::NoStorageAccess(_)))
    ));
    assert_eq!(entry.get_secret().unwrap(), vec![1u8; 32]);
  }

  /// 同じ entry で get_or_create の分かれ目を通す (mock は store を作るたびに中身が別なので、作った entry に誤りを仕込む)
  fn get_or_create_in_entry(entry: &Entry) -> Result<[u8; SECRET_BYTES]> {
    match entry.get_secret() {
      Ok(bytes) => to_secret(bytes),
      Err(KeyringError::NoEntry) => create_in(entry),
      Err(error) => Err(error.into()),
    }
  }

  #[test]
  fn reset_deletes_the_store_when_the_entry_cannot_be_replaced() {
    let broken = std::cell::Cell::new(true);
    let deleted = std::cell::Cell::new(false);
    let store = mock_store();
    let open = || {
      if broken.get() {
        Err(SecretError::Store(KeyringError::BadStoreFormat("key lost".to_owned())))
      } else {
        Ok(store.clone())
      }
    };
    let delete = || {
      deleted.set(true);
      broken.set(false);
      Ok(true)
    };
    let secret = reset_in(open, delete, "net.example", "a", &NONE).unwrap();
    assert!(deleted.get());
    assert_eq!(get_or_create_in(&store, "net.example", "a", &NONE).unwrap(), secret);
  }

  #[test]
  fn reset_returns_the_first_error_when_the_store_cannot_be_deleted() {
    let open = || -> Result<Arc<CredentialStore>> {
      Err(SecretError::Store(KeyringError::NoStorageAccess("locked".into())))
    };
    let delete = || -> Result<bool> { Err(SecretError::Store(KeyringError::NotSupportedByStore("no".to_owned()))) };
    assert!(matches!(
      reset_in(open, delete, "net.example", "a", &NONE),
      Err(SecretError::Store(KeyringError::NoStorageAccess(_)))
    ));
  }
}
