//! 裏での同期の JNI の入口 (change android-sync-engine の design の Decision 6)。
//! Kotlin の `net.f482.nomie.backgroundsync.NativeSyncEngine` が呼ぶ。画面の無いプロセス (WorkManager・端末の起動・常時のサービス) でも動く
use std::path::PathBuf;
use std::time::Duration;

use jni::JNIEnv;
use jni::objects::{JClass, JObject, JString};
use jni::sys::{jlong, jstring};

use crate::data_folder;

/// プロセスで 1 回: アプリの context と、アプリのデータのディレクトリ (Tauri の `app_local_data_dir` と同じ場所) を受け取る
#[unsafe(no_mangle)]
pub extern "system" fn Java_net_f482_nomie_backgroundsync_NativeSyncEngine_nativeInit(
  mut env: JNIEnv,
  _class: JClass,
  context: JObject,
  data_dir: JString,
) {
  crate::android_log::init();
  if let Err(e) = crate::android_context::init_from_jni(&mut env, &context) {
    log::error!("could not keep the app context: {e}");
  }
  if let Ok(dir) = env.get_string(&data_dir) {
    data_folder::set_app_data(PathBuf::from(String::from(dir)));
  }
  crate::secret_store::init(crate::IDENTIFIER);
}

fn answer(env: &mut JNIEnv, outcome: data_folder::RunOutcome) -> jstring {
  env.new_string(outcome.code()).map(|s| s.into_raw()).unwrap_or(std::ptr::null_mut())
}

fn folder() -> Result<PathBuf, data_folder::RunOutcome> {
  data_folder::mobile_folder().ok_or(data_folder::RunOutcome::Failed("no-app-data".into()))
}

/// 定期の 1 回。終わるまで呼んだ thread を止める
#[unsafe(no_mangle)]
pub extern "system" fn Java_net_f482_nomie_backgroundsync_NativeSyncEngine_nativeRunOnce(
  mut env: JNIEnv,
  _class: JClass,
  max_millis: jlong,
) -> jstring {
  // 確かめの試作 (枝 claude-duet/native-firing-spike): 画面の無いプロセスから :media の予約を書き換える
  crate::firing_android::spike("periodic run");
  let outcome = match folder() {
    Ok(path) => data_folder::run_once(&path, Duration::from_millis(max_millis.max(0) as u64)),
    Err(o) => o,
  };
  answer(&mut env, outcome)
}

/// 常時の持ち分を足す (本体を開いたままにする)
#[unsafe(no_mangle)]
pub extern "system" fn Java_net_f482_nomie_backgroundsync_NativeSyncEngine_nativeStartContinuous(mut env: JNIEnv, _class: JClass) -> jstring {
  let outcome = match folder() {
    Ok(path) => data_folder::set_always(&path, true),
    Err(o) => o,
  };
  answer(&mut env, outcome)
}

/// 常時の持ち分を外す
#[unsafe(no_mangle)]
pub extern "system" fn Java_net_f482_nomie_backgroundsync_NativeSyncEngine_nativeStopContinuous(mut env: JNIEnv, _class: JClass) -> jstring {
  let outcome = match folder() {
    Ok(path) => data_folder::set_always(&path, false),
    Err(o) => o,
  };
  answer(&mut env, outcome)
}
