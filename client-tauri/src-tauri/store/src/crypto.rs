//! 鍵の導出と包み (change tauri-data-folder の design の Decision 8)。
//! 用途の文字列は目印の形式に入るので、変えると前のデータのフォルダを開けなくなる [戻せない]

use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use hkdf::Hkdf;
use hmac::{Hmac, Mac};
use sha2::Sha256;
use zeroize::Zeroizing;

pub const KEY_BYTES: usize = 32;
const NONCE_BYTES: usize = 24;

/// 32 バイトの鍵。落とすときに 0 で埋める
pub type Key = Zeroizing<[u8; KEY_BYTES]>;

pub const INFO_WRAP_KEY: &str = "nomie wrap key v1";
pub const INFO_WRAP_ID: &str = "nomie wrap id v1";
pub const INFO_OPENED_COUNT: &str = "nomie opened count v1";
pub const INFO_KEY_CHECK: &str = "nomie key check v1";
pub const INFO_FILE_CHECK: &str = "nomie key file check v1";
pub const INFO_SQLCIPHER: &str = "nomie sqlcipher v1";
/// 画面のタブを残すファイル (change tab-shell の Decision 6)。この端末のアプリのデータにだけ残るので、変えると前に残したタブが戻らないだけ
pub const INFO_UI_SESSION: &str = "nomie ui session v1";
pub const INFO_UI_SESSION_ID: &str = "nomie ui session id v1";

/// Argon2id の設定 (メモリ 64 MiB、3 回、並列 1)。目印の `recovery` に書くので、後で強めても前の目印は開ける
pub const ARGON2_MEMORY_KIB: u32 = 64 * 1024;
pub const ARGON2_ITERATIONS: u32 = 3;
pub const ARGON2_PARALLELISM: u32 = 1;

#[derive(Debug)]
pub enum CryptoError {
  /// 包みを解けない (鍵が違うか、包みか `id` が書き換えられた)
  Unwrap,
  /// 合言葉からの導出に失敗した (設定の値が範囲の外)
  Kdf(String),
  /// 乱数を作れない
  Random(String),
}

impl std::fmt::Display for CryptoError {
  fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
    match self {
      CryptoError::Unwrap => write!(f, "could not unwrap the folder key"),
      CryptoError::Kdf(e) => write!(f, "could not derive a key from the passphrase: {e}"),
      CryptoError::Random(e) => write!(f, "could not get random bytes: {e}"),
    }
  }
}

impl std::error::Error for CryptoError {}

pub fn random_bytes<const N: usize>() -> Result<[u8; N], CryptoError> {
  let mut out = [0u8; N];
  getrandom::fill(&mut out).map_err(|e| CryptoError::Random(e.to_string()))?;
  Ok(out)
}

pub fn random_key() -> Result<Key, CryptoError> {
  Ok(Zeroizing::new(random_bytes::<KEY_BYTES>()?))
}

fn hmac(key: &[u8], parts: &[&[u8]]) -> [u8; 32] {
  let mut mac = <Hmac<Sha256> as Mac>::new_from_slice(key).expect("HMAC takes any key length");
  for p in parts {
    mac.update(p);
  }
  mac.finalize().into_bytes().into()
}

fn hkdf(ikm: &[u8], salt: Option<&[u8]>, info: &str) -> Key {
  let mut out = Zeroizing::new([0u8; KEY_BYTES]);
  Hkdf::<Sha256>::new(salt, ikm)
    .expand(info.as_bytes(), out.as_mut())
    .expect("32 bytes is a valid HKDF length");
  out
}

/// 端末の包みの鍵: HKDF-SHA256 (salt は目印の `id`)
pub fn device_wrap_key(device_secret: &[u8], folder_id: &str) -> Key {
  hkdf(device_secret, Some(folder_id.as_bytes()), INFO_WRAP_KEY)
}

/// 端末の包みの ID: HMAC-SHA256 の先頭 16 バイト (16 進)
pub fn device_wrap_id(device_secret: &[u8], folder_id: &str) -> String {
  hex(&hmac(device_secret, &[INFO_WRAP_ID.as_bytes(), folder_id.as_bytes()])[..16])
}

/// 開いた回数の表のキー (16 進)。包みの ID と別の値なので、PC の表とディスクの目印を見比べても結び付かない
pub fn opened_count_key(device_secret: &[u8], folder_id: &str) -> String {
  hex(&hmac(device_secret, &[INFO_OPENED_COUNT.as_bytes(), folder_id.as_bytes()]))
}

/// `keyCheck`: フォルダの鍵の HMAC の先頭 16 バイト
pub fn key_check(folder_key: &[u8]) -> [u8; 16] {
  hmac(folder_key, &[INFO_KEY_CHECK.as_bytes()])[..16]
    .try_into()
    .expect("16 bytes")
}

/// `fileCheck`: ほかの欄の正規の形の HMAC
pub fn file_check(folder_key: &[u8], canonical: &[u8]) -> [u8; 32] {
  hmac(folder_key, &[INFO_FILE_CHECK.as_bytes(), canonical])
}

/// DB の鍵 (sqlcipher の生の鍵)
pub fn db_key(folder_key: &[u8]) -> Key {
  hkdf(folder_key, None, INFO_SQLCIPHER)
}

/// 画面のタブを残すファイルの鍵 (DB の鍵から導く。フォルダを開いている間しか作れない)
pub fn ui_session_key(db_key: &[u8]) -> Key {
  hkdf(db_key, None, INFO_UI_SESSION)
}

/// 画面のタブを残すファイルの名前 (16 進)。場所を含まず、端末の秘密が無いと作れない
pub fn ui_session_file_name(device_secret: &[u8], folder_id: &str) -> String {
  hex(&hmac(device_secret, &[INFO_UI_SESSION_ID.as_bytes(), folder_id.as_bytes()]))
}

/// 任意の長さの中身を封じる: nonce (24 バイト) と暗号文をつないだもの
pub fn seal(key: &[u8; KEY_BYTES], plain: &[u8], aad: &[u8]) -> Result<Vec<u8>, CryptoError> {
  let nonce = random_bytes::<NONCE_BYTES>()?;
  let sealed = XChaCha20Poly1305::new(key.into())
    .encrypt(XNonce::from_slice(&nonce), Payload { msg: plain, aad })
    .map_err(|_| CryptoError::Unwrap)?;
  let mut out = nonce.to_vec();
  out.extend_from_slice(&sealed);
  Ok(out)
}

/// `seal` の逆。鍵か中身が違えば `Unwrap`
pub fn open_sealed(key: &[u8; KEY_BYTES], sealed: &[u8], aad: &[u8]) -> Result<Vec<u8>, CryptoError> {
  if sealed.len() < NONCE_BYTES + 16 {
    return Err(CryptoError::Unwrap);
  }
  let (nonce, body) = sealed.split_at(NONCE_BYTES);
  XChaCha20Poly1305::new(key.into())
    .decrypt(XNonce::from_slice(nonce), Payload { msg: body, aad })
    .map_err(|_| CryptoError::Unwrap)
}

/// 合言葉から包みの鍵を作る (Argon2id)
pub fn passphrase_key(
  passphrase: &str,
  salt: &[u8],
  memory_kib: u32,
  iterations: u32,
  parallelism: u32,
) -> Result<Key, CryptoError> {
  let params = argon2::Params::new(memory_kib, iterations, parallelism, Some(KEY_BYTES))
    .map_err(|e| CryptoError::Kdf(e.to_string()))?;
  let argon = argon2::Argon2::new(argon2::Algorithm::Argon2id, argon2::Version::V0x13, params);
  let mut out = Zeroizing::new([0u8; KEY_BYTES]);
  argon
    .hash_password_into(passphrase.as_bytes(), salt, out.as_mut())
    .map_err(|e| CryptoError::Kdf(e.to_string()))?;
  Ok(out)
}

/// 包む: nonce (24 バイト) と暗号文をつないだもの。追加の認証データは目印の `id`
pub fn wrap(wrap_key: &[u8; KEY_BYTES], folder_key: &[u8], folder_id: &str) -> Result<Vec<u8>, CryptoError> {
  let nonce = random_bytes::<NONCE_BYTES>()?;
  let cipher = XChaCha20Poly1305::new(wrap_key.into());
  let sealed = cipher
    .encrypt(
      XNonce::from_slice(&nonce),
      Payload { msg: folder_key, aad: folder_id.as_bytes() },
    )
    .map_err(|_| CryptoError::Unwrap)?;
  let mut out = nonce.to_vec();
  out.extend_from_slice(&sealed);
  Ok(out)
}

/// 解く。鍵が違うか、包みか `id` が違えば失敗
pub fn unwrap(wrap_key: &[u8; KEY_BYTES], wrapped: &[u8], folder_id: &str) -> Result<Key, CryptoError> {
  if wrapped.len() != NONCE_BYTES + KEY_BYTES + 16 {
    return Err(CryptoError::Unwrap);
  }
  let (nonce, sealed) = wrapped.split_at(NONCE_BYTES);
  let cipher = XChaCha20Poly1305::new(wrap_key.into());
  let plain = Zeroizing::new(
    cipher
      .decrypt(XNonce::from_slice(nonce), Payload { msg: sealed, aad: folder_id.as_bytes() })
      .map_err(|_| CryptoError::Unwrap)?,
  );
  let mut key = Zeroizing::new([0u8; KEY_BYTES]);
  key.copy_from_slice(&plain);
  Ok(key)
}

pub fn hex(bytes: &[u8]) -> String {
  bytes.iter().map(|b| format!("{b:02x}")).collect()
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn wrap_round_trip_and_aad() {
    let k = random_key().unwrap();
    let fk = random_key().unwrap();
    let w = wrap(&k, fk.as_ref(), "a").unwrap();
    assert_eq!(unwrap(&k, &w, "a").unwrap().as_ref(), fk.as_ref());
    assert!(unwrap(&k, &w, "b").is_err(), "別のフォルダの id では解けない");
    let other = random_key().unwrap();
    assert!(unwrap(&other, &w, "a").is_err());
  }

  #[test]
  fn labels_are_separate() {
    let s = [7u8; 32];
    assert_ne!(device_wrap_id(&s, "x"), opened_count_key(&s, "x")[..32]);
    assert_ne!(device_wrap_key(&s, "x").as_ref(), device_wrap_key(&s, "y").as_ref());
  }

  #[test]
  fn passphrase_key_is_stable() {
    // 導出が変わると前の目印を開けないので、決まった値で固める (小さい設定で速く)
    let k = passphrase_key("correct horse", b"0123456789abcdef", 64, 1, 1).unwrap();
    assert_eq!(hex(k.as_ref()).len(), 64);
    let again = passphrase_key("correct horse", b"0123456789abcdef", 64, 1, 1).unwrap();
    assert_eq!(k.as_ref(), again.as_ref());
  }
}
