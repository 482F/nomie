//! 端末の印 (openspec の device-mark、change clone-detection の design の Decision 4)。
//! OS の端末の ID を読み、アプリ固有の前置きとつないだ SHA-256 の 16 進を返す。生の ID は Rust の外に出さない。
//! 登録の行の印と違えば、本体が用意のときに actorId を振り直す (フォルダを別の PC に写したとき)

use sha2::{Digest, Sha256};
#[cfg(any(target_os = "linux", test))]
use std::path::Path;

/// 印の作り方の版。変えると、すべてのフォルダで 1 回だけ actorId を振り直す (データは失わない)
const PREFIX: &str = "nomie-device-mark-v1:";

/// OS の端末の ID の印。ページが本体の Worker の名前で本体に渡す。読めなければ null (ページは固定の値 `unknown` にする)。
/// どの環境にも登録し、Windows・Linux・Android 以外は常に無いことを返す
#[tauri::command]
pub fn device_mark() -> Option<String> {
  machine_id().map(|id| mark_of(&id))
}

/// ID の印 (前置きとつないだ UTF-8 の SHA-256 の 16 進)
pub fn mark_of(id: &str) -> String {
  let digest = Sha256::digest(format!("{PREFIX}{id}").as_bytes());
  digest.iter().map(|b| format!("{b:02x}")).collect()
}

/// 前から順にファイルを読み、空白を除いて空でない最初の中身を返す (Linux の端末の ID と、そのテストだけが使う)
#[cfg(any(target_os = "linux", test))]
pub fn read_first_id(paths: &[&Path]) -> Option<String> {
  paths.iter().find_map(|path| {
    let text = std::fs::read_to_string(path).ok()?;
    let id = text.trim();
    (!id.is_empty()).then(|| id.to_owned())
  })
}

#[cfg(target_os = "linux")]
fn machine_id() -> Option<String> {
  read_first_id(&[
    Path::new("/etc/machine-id"),
    Path::new("/var/lib/dbus/machine-id"),
  ])
}

#[cfg(windows)]
fn machine_id() -> Option<String> {
  use winreg::enums::{HKEY_LOCAL_MACHINE, KEY_READ, KEY_WOW64_64KEY};
  // 32 ビットのビルドでも 64 ビットの側を読む (WOW64 の振り分けでは値が無い)
  let key = winreg::RegKey::predef(HKEY_LOCAL_MACHINE)
    .open_subkey_with_flags(r"SOFTWARE\Microsoft\Cryptography", KEY_READ | KEY_WOW64_64KEY)
    .ok()?;
  let id: String = key.get_value("MachineGuid").ok()?;
  let id = id.trim();
  (!id.is_empty()).then(|| id.to_owned())
}

/// Android は `Settings.Secure.ANDROID_ID` (アプリの署名の鍵と端末の利用者ごとの値。工場出荷の状態に戻すと変わる)。
/// change tauri-data-folder の design のユーザーが判断する点の 9 (共有ストレージのフォルダを別の端末で開けるようになるので、Android も印を持つ)
#[cfg(target_os = "android")]
fn machine_id() -> Option<String> {
  use jni::objects::{JObject, JString, JValue};
  let context = ndk_context::android_context();
  // SAFETY: ndk-context は、tao が onCreate で入れたプロセスの JavaVM と Context を返す (secret_store.rs と同じ)
  let vm = unsafe { jni::JavaVM::from_raw(context.vm().cast()) }.ok()?;
  let mut env = vm.attach_current_thread().ok()?;
  let activity = unsafe { JObject::from_raw(context.context().cast()) };
  let result = (|| -> jni::errors::Result<Option<String>> {
    let resolver = env.call_method(&activity, "getContentResolver", "()Landroid/content/ContentResolver;", &[])?.l()?;
    let key = env.new_string("android_id")?;
    let id = env
      .call_static_method(
        "android/provider/Settings$Secure",
        "getString",
        "(Landroid/content/ContentResolver;Ljava/lang/String;)Ljava/lang/String;",
        &[JValue::Object(&resolver), JValue::Object(&key)],
      )?
      .l()?;
    if id.is_null() {
      return Ok(None);
    }
    Ok(Some(env.get_string(&JString::from(id))?.into()))
  })();
  if env.exception_check().unwrap_or(false) {
    let _ = env.exception_clear();
  }
  let id = result.ok().flatten()?;
  let id = id.trim();
  (!id.is_empty()).then(|| id.to_owned())
}

#[cfg(not(any(target_os = "linux", windows, target_os = "android")))]
fn machine_id() -> Option<String> {
  None
}

#[cfg(test)]
mod tests {
  use super::*;
  use std::io::Write;

  fn temp_file(content: &str) -> tempfile_like::TempFile {
    tempfile_like::TempFile::new(content)
  }

  /// 依存を増やさないための、テストだけの一時ファイル
  mod tempfile_like {
    use std::path::PathBuf;
    pub struct TempFile(pub PathBuf);
    impl TempFile {
      pub fn new(content: &str) -> Self {
        let path = std::env::temp_dir().join(format!(
          "nomie-device-mark-{}-{}",
          std::process::id(),
          std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        ));
        let mut file = std::fs::File::create(&path).unwrap();
        super::Write::write_all(&mut file, content.as_bytes()).unwrap();
        TempFile(path)
      }
    }
    impl Drop for TempFile {
      fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
      }
    }
  }

  #[test]
  fn mark_is_sha256_hex_of_prefixed_id() {
    // printf 'nomie-device-mark-v1:abc' | sha256sum
    assert_eq!(mark_of("abc"), "48a6be7dbc2012acfb8a0e79d52397b67c017fdae407ba23a81aca81966aac8c");
    assert_eq!(mark_of("abc").len(), 64);
  }

  #[test]
  fn reads_trimmed_id_from_the_first_readable_file() {
    let file = temp_file("0123abcd\n");
    let missing = std::env::temp_dir().join("nomie-device-mark-missing");
    assert_eq!(read_first_id(&[&missing, &file.0]), Some("0123abcd".to_owned()));
  }

  #[test]
  fn skips_empty_files_and_returns_none_when_nothing_is_readable() {
    let empty = temp_file("  \n");
    let missing = std::env::temp_dir().join("nomie-device-mark-missing");
    assert_eq!(read_first_id(&[&empty.0, &missing]), None);
    let second = temp_file("second");
    assert_eq!(read_first_id(&[&empty.0, &second.0]), Some("second".to_owned()));
  }
}
