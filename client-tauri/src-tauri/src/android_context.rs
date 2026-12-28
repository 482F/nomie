//! Android のアプリの context (change android-sync-engine の design の Decision 8)。
//! 保管庫と端末の印の JNI が使う。画面のある起動では tao が `ndk_context` に入れたものを写し、
//! 画面の無い起動 (WorkManager・端末の起動) では裏での同期の JNI (`NativeSyncEngine.nativeInit`) が入れる。先に入った方を使う。
//! `ndk_context` を自分で初期化しない (tao が後から初期化すると assert で落ちるため)
use std::sync::OnceLock;

use jni::JavaVM;
use jni::objects::{GlobalRef, JObject};

struct AppContext {
  vm: JavaVM,
  context: GlobalRef,
}

static APP: OnceLock<AppContext> = OnceLock::new();

/// JNI から入れる (アプリの context を global の参照にして持つ)
pub fn init_from_jni(env: &mut jni::JNIEnv, context: &JObject) -> jni::errors::Result<()> {
  if APP.get().is_some() {
    return Ok(());
  }
  let application = env.call_method(context, "getApplicationContext", "()Landroid/content/Context;", &[])?.l()?;
  let context = env.new_global_ref(application)?;
  let vm = env.get_java_vm()?;
  let _ = APP.set(AppContext { vm, context });
  Ok(())
}

/// Tauri の setup で、tao が入れた context を写す
pub fn init_from_ndk() {
  if APP.get().is_some() {
    return;
  }
  let ctx = ndk_context::android_context();
  // SAFETY: tao が onCreate で入れたプロセスの JavaVM と、アプリの context の global の参照
  let Ok(vm) = (unsafe { JavaVM::from_raw(ctx.vm().cast()) }) else {
    return;
  };
  let Ok(mut env) = vm.attach_current_thread() else {
    return;
  };
  let context = unsafe { JObject::from_raw(ctx.context().cast()) };
  let Ok(context) = env.new_global_ref(context) else {
    return;
  };
  drop(env);
  let _ = APP.set(AppContext { vm, context });
}

/// JavaVM とアプリの context (どちらの起動でもまだ入っていなければ None)
pub fn get() -> Option<(&'static JavaVM, &'static JObject<'static>)> {
  APP.get().map(|a| (&a.vm, a.context.as_obj()))
}
