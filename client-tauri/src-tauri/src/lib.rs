// 画面は client-web のビルドしたものをそのまま読む (change client-tauri-base の design の Decision 1)。
// Rust の側のコマンドは、端末の印を返す device_mark (change clone-detection の design の Decision 4) と、
// 保管庫の秘密を返す secret_get_or_create・secret_reset (change os-secret-store の design の Decision 1)
mod device_mark;
pub mod secret_store;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  let builder = tauri::Builder::default().invoke_handler(tauri::generate_handler![
    device_mark::device_mark,
    secret_store::secret_get_or_create,
    secret_store::secret_reset
  ]);
  // Windows と Linux で 2 回目に起動したら、新しいウィンドウを開かずに前のウィンドウを前に出す (spec の「1 つのウィンドウ」)
  #[cfg(desktop)]
  let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
    use tauri::Manager;
    if let Some(window) = app.get_webview_window("main") {
      let _ = window.unminimize();
      let _ = window.show();
      let _ = window.set_focus();
    }
  }));
  builder
    .setup(|_app| {
      // 保管庫の項目を引く識別子。store はここで作らない (作る失敗をアプリの異常終了にしないため。secret_store の doc)
      secret_store::init(&_app.config().identifier);
      #[cfg(target_os = "linux")]
      {
        use tauri::Manager;
        if let Some(window) = _app.get_webview_window("main") {
          linux::enable_storage_features(&window)?;
        }
      }
      Ok(())
    })
    .run(tauri::generate_context!())
    .expect("error while running tauri application");
}

#[cfg(target_os = "linux")]
mod linux {
  use std::ffi::CStr;
  use webkit2gtk::glib::translate::ToGlibPtr;
  use webkit2gtk::WebViewExt;

  /// WebKitGTK で既定では切られている機能のうち、本体の保存先 (OPFS の opfs-sahpool。同期の AccessHandle を使う) と `navigator.storage` に要るもの
  const FEATURES: [&str; 3] = ["FileSystem", "AccessHandle", "StorageAPI"];

  /// 機能を入れてからページを読み直す (設定は次に読むページから効く)。どれかが見つからなければ失敗にする
  pub fn enable_storage_features(window: &tauri::WebviewWindow) -> tauri::Result<()> {
    window.with_webview(|webview| {
      let view = webview.inner();
      let Some(settings) = WebViewExt::settings(&view) else {
        panic!("WebKitGTK のウィンドウの設定を読めない");
      };
      let mut enabled = Vec::new();
      unsafe {
        let list = webkit2gtk_sys::webkit_settings_get_all_features();
        for i in 0..webkit2gtk_sys::webkit_feature_list_get_length(list) {
          let feature = webkit2gtk_sys::webkit_feature_list_get(list, i);
          let id = CStr::from_ptr(webkit2gtk_sys::webkit_feature_get_identifier(feature));
          let id = id.to_string_lossy();
          if FEATURES.contains(&id.as_ref()) {
            webkit2gtk_sys::webkit_settings_set_feature_enabled(settings.to_glib_none().0, feature, 1);
            enabled.push(id.into_owned());
          }
        }
        webkit2gtk_sys::webkit_feature_list_unref(list);
      }
      for f in FEATURES {
        assert!(enabled.iter().any(|e| e == f), "WebKitGTK に機能 {f} が無い");
      }
      view.reload();
    })
  }
}
