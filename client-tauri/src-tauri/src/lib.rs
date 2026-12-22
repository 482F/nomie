// 画面は client-web のビルドしたものをそのまま読む。Rust の側はコマンドを持たない (design の Decision 1・7)
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  let builder = tauri::Builder::default();
  // Windows で 2 回目に起動したら、新しいウィンドウを開かずに前のウィンドウを前に出す (spec の「1 つのウィンドウ」)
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
    .run(tauri::generate_context!())
    .expect("error while running tauri application");
}
