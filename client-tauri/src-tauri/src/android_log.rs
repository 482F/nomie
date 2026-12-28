//! Android の記録 (logcat) に `log` の出力を送る (change android-sync-engine)。QuickJS の本体の console と、データのフォルダの誤りを adb logcat で読めるようにする。
//! 画面のある起動 (Tauri の setup) と画面の無い起動 (裏での同期の JNI) の両方で入れる。2 回目以降は何もしない
use std::ffi::CString;
use std::os::raw::{c_char, c_int};

unsafe extern "C" {
  fn __android_log_write(prio: c_int, tag: *const c_char, text: *const c_char) -> c_int;
}

struct Logcat;

impl log::Log for Logcat {
  fn enabled(&self, metadata: &log::Metadata) -> bool {
    metadata.level() <= log::Level::Info
  }

  fn log(&self, record: &log::Record) {
    if !self.enabled(record.metadata()) {
      return;
    }
    let prio = match record.level() {
      log::Level::Error => 6,
      log::Level::Warn => 5,
      _ => 4,
    };
    let tag = CString::new(record.target().replace('\0', "")).unwrap_or_default();
    let text = CString::new(format!("{}", record.args()).replace('\0', "")).unwrap_or_default();
    // SAFETY: どちらも NUL で終わる文字列で、呼び出しの間だけ使われる
    unsafe {
      __android_log_write(prio, tag.as_ptr(), text.as_ptr());
    }
  }

  fn flush(&self) {}
}

static LOGGER: Logcat = Logcat;

pub fn init() {
  if log::set_logger(&LOGGER).is_ok() {
    log::set_max_level(log::LevelFilter::Info);
  }
}
