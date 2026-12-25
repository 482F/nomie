//! 目印のファイル `workspaces.nomie` と写し `.nomie-keys` (change tauri-data-folder の spec「目印のファイル」)。
//! 形式は [戻せない]: 欄の名前・バイトの書き方・正規の形を変えると、前のデータのフォルダを開けなくなる

use std::collections::BTreeMap;

use base64::Engine;
use base64::engine::general_purpose::STANDARD as B64;
use serde_json::{Map, Value};

use crate::crypto::{self, CryptoError, Key};

pub const INDEX_FILE: &str = "workspaces.nomie";
pub const INDEX_COPY: &str = ".nomie-keys";
const KIND: &str = "data-folder";
const VERSION: u64 = 1;
const KDF: &str = "argon2id";

/// 合言葉で包んだ鍵 (`recovery`)
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Recovery {
  pub memory_kib: u32,
  pub iterations: u32,
  pub parallelism: u32,
  pub salt: Vec<u8>,
  pub wrapped: Vec<u8>,
}

/// 目印の中身
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Index {
  pub id: String,
  pub name: String,
  pub key_check: [u8; 16],
  /// 端末の包みの ID ごとの包み
  pub devices: BTreeMap<String, Vec<u8>>,
  pub recovery: Recovery,
  pub file_check: [u8; 32],
}

#[derive(Debug, PartialEq, Eq)]
pub enum IndexError {
  /// JSON として読めないか、欄が足りない・多い・型が違う
  Malformed(String),
  /// `nomie` の値が違う (nomie の目印でない)
  NotNomie,
  /// 知らない版
  UnknownVersion(u64),
}

impl std::fmt::Display for IndexError {
  fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
    match self {
      IndexError::Malformed(m) => write!(f, "the key file is malformed: {m}"),
      IndexError::NotNomie => write!(f, "the file is not a nomie data folder file"),
      IndexError::UnknownVersion(v) => write!(f, "unknown data folder version {v}"),
    }
  }
}

impl std::error::Error for IndexError {}

fn malformed(m: impl Into<String>) -> IndexError {
  IndexError::Malformed(m.into())
}

/// 欄がちょうど `names` であることを確かめる (知らない欄のある目印は開かない)
fn exact_fields<'a>(obj: &'a Map<String, Value>, names: &[&str], what: &str) -> Result<&'a Map<String, Value>, IndexError> {
  for k in obj.keys() {
    if !names.contains(&k.as_str()) {
      return Err(malformed(format!("unknown field '{k}' in {what}")));
    }
  }
  for n in names {
    if !obj.contains_key(*n) {
      return Err(malformed(format!("missing field '{n}' in {what}")));
    }
  }
  Ok(obj)
}

fn str_field<'a>(obj: &'a Map<String, Value>, name: &str) -> Result<&'a str, IndexError> {
  obj[name].as_str().ok_or_else(|| malformed(format!("'{name}' is not a string")))
}

fn bytes_field(obj: &Map<String, Value>, name: &str) -> Result<Vec<u8>, IndexError> {
  B64.decode(str_field(obj, name)?).map_err(|_| malformed(format!("'{name}' is not base64")))
}

fn u32_field(obj: &Map<String, Value>, name: &str) -> Result<u32, IndexError> {
  obj[name]
    .as_u64()
    .and_then(|v| u32::try_from(v).ok())
    .ok_or_else(|| malformed(format!("'{name}' is not a 32-bit unsigned integer")))
}

/// フォルダの ID・ワークスペースのフォルダの ID の形 (小文字の UUID)。パスの外に出ないために、Rust で確かめる
pub fn is_uuid(s: &str) -> bool {
  let b = s.as_bytes();
  b.len() == 36
    && b.iter().enumerate().all(|(i, c)| match i {
      8 | 13 | 18 | 23 => *c == b'-',
      _ => c.is_ascii_digit() || (b'a'..=b'f').contains(c),
    })
}

impl Index {
  /// 読む。`fileCheck` と `keyCheck` は鍵を解いてから `verify` で確かめる
  pub fn parse(text: &[u8]) -> Result<Index, IndexError> {
    let value: Value = serde_json::from_slice(text).map_err(|e| malformed(e.to_string()))?;
    let obj = value.as_object().ok_or_else(|| malformed("not an object"))?;
    // 種類と版は、ほかの欄より先に見る (後の版が欄を足しても「知らない版」と出す)
    if obj.get("nomie").and_then(Value::as_str) != Some(KIND) {
      return Err(IndexError::NotNomie);
    }
    match obj.get("version").and_then(Value::as_u64) {
      Some(VERSION) => {}
      Some(v) => return Err(IndexError::UnknownVersion(v)),
      None => return Err(malformed("'version' is not an integer")),
    }
    let obj = exact_fields(
      obj,
      &["nomie", "version", "id", "name", "keyCheck", "devices", "recovery", "fileCheck"],
      "the key file",
    )?;
    let id = str_field(obj, "id")?.to_owned();
    if !is_uuid(&id) {
      return Err(malformed("'id' is not a UUID"));
    }
    let key_check: [u8; 16] = bytes_field(obj, "keyCheck")?
      .try_into()
      .map_err(|_| malformed("'keyCheck' is not 16 bytes"))?;
    let file_check: [u8; 32] = bytes_field(obj, "fileCheck")?
      .try_into()
      .map_err(|_| malformed("'fileCheck' is not 32 bytes"))?;
    let devices_obj = obj["devices"].as_object().ok_or_else(|| malformed("'devices' is not an object"))?;
    let mut devices = BTreeMap::new();
    for (k, v) in devices_obj {
      if k.len() != 32 || !k.bytes().all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c)) {
        return Err(malformed("a device wrap id is not 16 bytes of hex"));
      }
      let w = v.as_str().and_then(|s| B64.decode(s).ok()).ok_or_else(|| malformed("a device wrap is not base64"))?;
      devices.insert(k.clone(), w);
    }
    let rec_obj = obj["recovery"].as_object().ok_or_else(|| malformed("'recovery' is not an object"))?;
    let rec_obj = exact_fields(rec_obj, &["kdf", "memory", "iterations", "parallelism", "salt", "wrapped"], "'recovery'")?;
    if str_field(rec_obj, "kdf")? != KDF {
      return Err(malformed("unknown 'recovery.kdf'"));
    }
    let recovery = Recovery {
      memory_kib: u32_field(rec_obj, "memory")?,
      iterations: u32_field(rec_obj, "iterations")?,
      parallelism: u32_field(rec_obj, "parallelism")?,
      salt: bytes_field(rec_obj, "salt")?,
      wrapped: bytes_field(rec_obj, "wrapped")?,
    };
    Ok(Index { id, name: str_field(obj, "name")?.to_owned(), key_check, devices, recovery, file_check })
  }

  fn to_value(&self, with_file_check: bool) -> Value {
    let mut devices = Map::new();
    for (k, v) in &self.devices {
      devices.insert(k.clone(), Value::String(B64.encode(v)));
    }
    let mut rec = Map::new();
    rec.insert("kdf".into(), KDF.into());
    rec.insert("memory".into(), self.recovery.memory_kib.into());
    rec.insert("iterations".into(), self.recovery.iterations.into());
    rec.insert("parallelism".into(), self.recovery.parallelism.into());
    rec.insert("salt".into(), B64.encode(&self.recovery.salt).into());
    rec.insert("wrapped".into(), B64.encode(&self.recovery.wrapped).into());
    let mut obj = Map::new();
    obj.insert("nomie".into(), KIND.into());
    obj.insert("version".into(), VERSION.into());
    obj.insert("id".into(), self.id.clone().into());
    obj.insert("name".into(), self.name.clone().into());
    obj.insert("keyCheck".into(), B64.encode(self.key_check).into());
    obj.insert("devices".into(), Value::Object(devices));
    obj.insert("recovery".into(), Value::Object(rec));
    if with_file_check {
      obj.insert("fileCheck".into(), B64.encode(self.file_check).into());
    }
    Value::Object(obj)
  }

  /// `fileCheck` の元: `fileCheck` を除いた欄の正規の形
  pub fn canonical_without_check(&self) -> Vec<u8> {
    let mut out = Vec::new();
    write_canonical(&self.to_value(false), &mut out);
    out
  }

  /// ファイルに書く中身 (正規の形)
  pub fn to_bytes(&self) -> Vec<u8> {
    let mut out = Vec::new();
    write_canonical(&self.to_value(true), &mut out);
    out
  }

  /// 鍵が `keyCheck` と合うか
  pub fn key_matches(&self, folder_key: &[u8]) -> bool {
    crypto::key_check(folder_key) == self.key_check
  }

  /// 鍵が `keyCheck` と `fileCheck` の両方と合うか
  pub fn verify(&self, folder_key: &[u8]) -> bool {
    self.key_matches(folder_key) && crypto::file_check(folder_key, &self.canonical_without_check()) == self.file_check
  }

  /// 欄を変えた後に `fileCheck` を作り直す
  pub fn seal(&mut self, folder_key: &[u8]) {
    self.key_check = crypto::key_check(folder_key);
    self.file_check = crypto::file_check(folder_key, &self.canonical_without_check());
  }

  /// 自分の端末の包みを解く。無いか解けなければ None
  pub fn unwrap_device(&self, device_secret: &[u8]) -> Option<Key> {
    let wrapped = self.devices.get(&crypto::device_wrap_id(device_secret, &self.id))?;
    let key = crypto::device_wrap_key(device_secret, &self.id);
    crypto::unwrap(&key, wrapped, &self.id).ok()
  }

  /// 自分の端末の包みを足すか書き直す (`seal` は呼ぶ側)
  pub fn put_device(&mut self, device_secret: &[u8], folder_key: &[u8]) -> Result<(), CryptoError> {
    let key = crypto::device_wrap_key(device_secret, &self.id);
    let wrapped = crypto::wrap(&key, folder_key, &self.id)?;
    self.devices.insert(crypto::device_wrap_id(device_secret, &self.id), wrapped);
    Ok(())
  }

  /// 合言葉の包みを解く
  pub fn unwrap_recovery(&self, passphrase: &str) -> Result<Key, CryptoError> {
    let r = &self.recovery;
    let key = crypto::passphrase_key(passphrase, &r.salt, r.memory_kib, r.iterations, r.parallelism)?;
    crypto::unwrap(&key, &r.wrapped, &self.id)
  }

  /// 合言葉の包みを作る (決める・変える)
  pub fn set_recovery(&mut self, passphrase: &str, folder_key: &[u8], memory_kib: u32, iterations: u32) -> Result<(), CryptoError> {
    let salt = crypto::random_bytes::<16>()?.to_vec();
    let key = crypto::passphrase_key(passphrase, &salt, memory_kib, iterations, crypto::ARGON2_PARALLELISM)?;
    let wrapped = crypto::wrap(&key, folder_key, &self.id)?;
    self.recovery = Recovery { memory_kib, iterations, parallelism: crypto::ARGON2_PARALLELISM, salt, wrapped };
    Ok(())
  }

  /// 新しい目印 (データのフォルダを作るとき)
  pub fn create(
    id: String,
    name: String,
    folder_key: &[u8],
    device_secret: Option<&[u8]>,
    passphrase: &str,
    memory_kib: u32,
    iterations: u32,
  ) -> Result<Index, CryptoError> {
    let mut index = Index {
      id,
      name,
      key_check: [0; 16],
      devices: BTreeMap::new(),
      recovery: Recovery { memory_kib: 0, iterations: 0, parallelism: 0, salt: vec![], wrapped: vec![] },
      file_check: [0; 32],
    };
    index.set_recovery(passphrase, folder_key, memory_kib, iterations)?;
    if let Some(s) = device_secret {
      index.put_device(s, folder_key)?;
    }
    index.seal(folder_key);
    Ok(index)
  }
}

/// 正規の形: 欄の名前を UTF-8 のバイトの順に並べ、空白を入れず、文字列は `"`・`\`・制御文字だけをエスケープする
/// (制御文字は `\b` `\f` `\n` `\r` `\t` と、ほかは `\u00XX` の小文字の 16 進)。serde_json の Map の順に頼らない
pub fn write_canonical(v: &Value, out: &mut Vec<u8>) {
  match v {
    Value::Null => out.extend_from_slice(b"null"),
    Value::Bool(b) => out.extend_from_slice(if *b { b"true" } else { b"false" }),
    Value::Number(n) => out.extend_from_slice(n.to_string().as_bytes()),
    Value::String(s) => write_string(s, out),
    Value::Array(a) => {
      out.push(b'[');
      for (i, x) in a.iter().enumerate() {
        if i > 0 {
          out.push(b',');
        }
        write_canonical(x, out);
      }
      out.push(b']');
    }
    Value::Object(o) => {
      let mut keys: Vec<&String> = o.keys().collect();
      keys.sort_by(|a, b| a.as_bytes().cmp(b.as_bytes()));
      out.push(b'{');
      for (i, k) in keys.into_iter().enumerate() {
        if i > 0 {
          out.push(b',');
        }
        write_string(k, out);
        out.push(b':');
        write_canonical(&o[k], out);
      }
      out.push(b'}');
    }
  }
}

fn write_string(s: &str, out: &mut Vec<u8>) {
  out.push(b'"');
  for c in s.chars() {
    match c {
      '"' => out.extend_from_slice(b"\\\""),
      '\\' => out.extend_from_slice(b"\\\\"),
      '\u{8}' => out.extend_from_slice(b"\\b"),
      '\u{c}' => out.extend_from_slice(b"\\f"),
      '\n' => out.extend_from_slice(b"\\n"),
      '\r' => out.extend_from_slice(b"\\r"),
      '\t' => out.extend_from_slice(b"\\t"),
      c if (c as u32) < 0x20 => out.extend_from_slice(format!("\\u{:04x}", c as u32).as_bytes()),
      c => {
        let mut buf = [0u8; 4];
        out.extend_from_slice(c.encode_utf8(&mut buf).as_bytes());
      }
    }
  }
  out.push(b'"');
}

#[cfg(test)]
mod tests {
  use super::*;

  const ID: &str = "0b7d2c1e-3f4a-4b5c-8d9e-0f1a2b3c4d5e";

  fn sample(secret: &[u8]) -> (Index, Key) {
    let fk = crypto::random_key().unwrap();
    let idx = Index::create(ID.into(), "家の \"メモ\"\n".into(), fk.as_ref(), Some(secret), "passphrase-123", 64, 1).unwrap();
    (idx, fk)
  }

  #[test]
  fn round_trip_and_verify() {
    let secret = [1u8; 32];
    let (idx, fk) = sample(&secret);
    let bytes = idx.to_bytes();
    let back = Index::parse(&bytes).unwrap();
    assert_eq!(back, idx);
    assert!(back.verify(fk.as_ref()));
    assert_eq!(back.unwrap_device(&secret).unwrap().as_ref(), fk.as_ref());
    assert_eq!(back.unwrap_recovery("passphrase-123").unwrap().as_ref(), fk.as_ref());
    assert!(back.unwrap_recovery("wrong").is_err());
    assert!(back.unwrap_device(&[2u8; 32]).is_none());
  }

  #[test]
  fn canonical_form() {
    let v: Value = serde_json::from_str(r#"{"b":1,"a":{"z":"\u0001é\"","y":[true,null]},"A":"x"}"#).unwrap();
    let mut out = Vec::new();
    write_canonical(&v, &mut out);
    assert_eq!(String::from_utf8(out).unwrap(), "{\"A\":\"x\",\"a\":{\"y\":[true,null],\"z\":\"\\u0001é\\\"\"},\"b\":1}");
  }

  #[test]
  fn file_check_catches_edits() {
    let secret = [1u8; 32];
    let (idx, fk) = sample(&secret);
    let text = String::from_utf8(idx.to_bytes()).unwrap();
    let edited = text.replace("家の", "会社の");
    let back = Index::parse(edited.as_bytes()).unwrap();
    assert!(back.key_matches(fk.as_ref()));
    assert!(!back.verify(fk.as_ref()), "名前を書き換えると fileCheck が合わない");
  }

  #[test]
  fn unknown_fields_and_versions() {
    let secret = [1u8; 32];
    let (idx, _) = sample(&secret);
    let text = String::from_utf8(idx.to_bytes()).unwrap();
    let extra = text.replacen("{", "{\"extra\":1,", 1);
    assert!(matches!(Index::parse(extra.as_bytes()), Err(IndexError::Malformed(_))));
    let v2 = text.replace("\"version\":1", "\"version\":2");
    assert_eq!(Index::parse(v2.as_bytes()), Err(IndexError::UnknownVersion(2)));
    let other = text.replace("data-folder", "something");
    assert_eq!(Index::parse(other.as_bytes()), Err(IndexError::NotNomie));
    let rec_extra = text.replace("\"kdf\":", "\"more\":0,\"kdf\":");
    assert!(matches!(Index::parse(rec_extra.as_bytes()), Err(IndexError::Malformed(_))));
  }

  #[test]
  fn wrap_from_another_folder_does_not_unwrap() {
    let secret = [1u8; 32];
    let (a, _) = sample(&secret);
    let fk_b = crypto::random_key().unwrap();
    let mut b = Index::create("1b7d2c1e-3f4a-4b5c-8d9e-0f1a2b3c4d5e".into(), "b".into(), fk_b.as_ref(), None, "p", 64, 1).unwrap();
    // a の端末の包みを、同じ包みの ID で b に写しても解けない (追加の認証データが id)
    let wrapped = a.devices.values().next().unwrap().clone();
    b.devices.insert(crypto::device_wrap_id(&secret, &b.id), wrapped);
    assert!(b.unwrap_device(&secret).is_none());
  }

  #[test]
  fn uuid_shape() {
    assert!(is_uuid(ID));
    assert!(!is_uuid("../../etc/passwd"));
    assert!(!is_uuid("0B7D2C1E-3F4A-4B5C-8D9E-0F1A2B3C4D5E"));
  }
}
