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

/// 確かめの口: アプリのデータのディレクトリの firing-spike.json ([{ id, inSeconds, title }]) があれば、今からの秒数で予約し直す (読んだら消す)。
/// あわせて知らせを受け始め、今の予約と出来事をログに書く。画面の起動と裏の同期の 1 回 (フォルダが無くても) から呼ぶ
pub fn spike(from: &str) {
  if let Err(e) = watch() {
    log::warn!(target: TARGET, "watch failed: {e}");
  }
  let Ok(dir) = crate::data_folder::app_data() else {
    log::warn!(target: TARGET, "no app data dir");
    return;
  };
  let path = dir.join("firing-spike.json");
  if let Ok(text) = std::fs::read_to_string(&path) {
    let _ = std::fs::remove_file(&path);
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
    let plan: Vec<serde_json::Value> = serde_json::from_str(&text).unwrap_or_default();
    let list: Vec<serde_json::Value> = plan
      .iter()
      .map(|e| {
        serde_json::json!({
          "id": e["id"],
          "at": now + e["inSeconds"].as_u64().unwrap_or(60) * 1000,
          "title": e["title"],
        })
      })
      .collect();
    log::info!(target: TARGET, "spike ({from}): replace with {list:?}");
    let _ = call("replace", &serde_json::Value::Array(list).to_string());
  }
  let _ = call("list", "");
  let _ = call("peek", "");
}
