//! 確かめの試作 (枝 claude-duet/native-firing-spike): 本体 (QuickJS) から、:media のプロセスの鳴らす予約の口 (`RingProvider`) を JNI で呼ぶ。
//! 本番の形は change「Android と PC の鳴らす土台」で決める
use jni::JNIEnv;
use jni::objects::{JClass, JObject, JString, JValue};

const TARGET: &str = "nomie-firing";

fn with_env<T>(f: impl FnOnce(&mut JNIEnv, &JObject) -> jni::errors::Result<T>) -> Result<T, String> {
  let (vm, context) = crate::android_context::get().ok_or("the app context is not known yet")?;
  let mut env = vm.attach_current_thread().map_err(|e| e.to_string())?;
  let result = f(&mut env, context);
  if env.exception_check().unwrap_or(false) {
    let _ = env.exception_describe();
    let _ = env.exception_clear();
  }
  result.map_err(|e| e.to_string())
}

/// `ContentResolver.call(content://<package>.ring, method, arg, null)` の `result`
pub fn call(method: &str, arg: &str) -> Result<String, String> {
  let started = std::time::Instant::now();
  let result = with_env(|env, context| {
    let package: JString = env.call_method(context, "getPackageName", "()Ljava/lang/String;", &[])?.l()?.into();
    let package: String = env.get_string(&package)?.into();
    let uri_text = env.new_string(format!("content://{package}.ring"))?;
    let uri = env
      .call_static_method("android/net/Uri", "parse", "(Ljava/lang/String;)Landroid/net/Uri;", &[JValue::Object(&uri_text)])?
      .l()?;
    let resolver = env.call_method(context, "getContentResolver", "()Landroid/content/ContentResolver;", &[])?.l()?;
    let method = env.new_string(method)?;
    let arg = env.new_string(arg)?;
    let none = JObject::null();
    let bundle = env
      .call_method(
        &resolver,
        "call",
        "(Landroid/net/Uri;Ljava/lang/String;Ljava/lang/String;Landroid/os/Bundle;)Landroid/os/Bundle;",
        &[JValue::Object(&uri), JValue::Object(&method), JValue::Object(&arg), JValue::Object(&none)],
      )?
      .l()?;
    if bundle.is_null() {
      return Ok("null-bundle".to_owned());
    }
    let key = env.new_string("result")?;
    let value = env.call_method(&bundle, "getString", "(Ljava/lang/String;)Ljava/lang/String;", &[JValue::Object(&key)])?.l()?;
    if value.is_null() {
      return Ok("null".to_owned());
    }
    Ok(env.get_string(&JString::from(value))?.into())
  });
  log::info!(target: TARGET, "call {method} took {:?}: {result:?}", started.elapsed());
  result
}

/// 本体のプロセスで、:media が出来事を溜めた知らせを受け始める (`RingWatcher.start`。アプリの class loader で引く)
pub fn watch() -> Result<(), String> {
  with_env(|env, context| {
    let loader = env.call_method(context, "getClassLoader", "()Ljava/lang/ClassLoader;", &[])?.l()?;
    let name = env.new_string("net.f482.nomie.media.RingWatcher")?;
    let class = env.call_method(&loader, "loadClass", "(Ljava/lang/String;)Ljava/lang/Class;", &[JValue::Object(&name)])?.l()?;
    let class = JClass::from(class);
    env.call_static_method(&class, "start", "(Landroid/content/Context;)V", &[JValue::Object(context)])?;
    Ok(())
  })
}

/// `RingWatcher` の知らせ (binder の thread で呼ばれる)。試作では出来事を読んでログに書くだけ
#[unsafe(no_mangle)]
pub extern "system" fn Java_net_f482_nomie_media_RingWatcher_nativeChanged(_env: JNIEnv, _class: JClass) {
  log::info!(target: TARGET, "the ring store changed; events: {:?}", call("peek", ""));
}
