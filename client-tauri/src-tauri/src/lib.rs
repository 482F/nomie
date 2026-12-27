// 画面は client-web のビルドしたものをそのまま読む (change client-tauri-base の design の Decision 1)。
// PC 版は、データのフォルダごとに見えない本体のウィンドウ (host.html) を作り、DB は Rust が持つ (change tauri-data-folder)。
// Android 版は、今は 1 つの画面のウィンドウ (main) の Worker が本体を持つ (データのフォルダへの移行は tasks 3.3・4.3)
mod data_folder;
#[cfg(desktop)]
mod dialog;
mod device_mark;
pub mod secret_store;
#[cfg(desktop)]
mod tray;
mod ui_session;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  let builder = tauri::Builder::default()
    .manage(data_folder::State::default())
    .invoke_handler(tauri::generate_handler![
      device_mark::device_mark,
      secret_store::secret_get_or_create,
      secret_store::secret_reset,
      data_folder::host_hello,
      data_folder::host_closed,
      data_folder::db_open,
      data_folder::db_all,
      data_folder::db_run,
      data_folder::db_close,
      data_folder::db_delete,
      data_folder::folder_list,
      data_folder::folder_delete_if_empty,
      data_folder::space_free_bytes,
      data_folder::space_reserve,
      data_folder::space_release,
      data_folder::reassign_done,
      data_folder::relay_connect_host,
      data_folder::relay_connect_ui,
      data_folder::relay_send_host,
      data_folder::relay_send_ui,
      data_folder::folder_state,
      data_folder::folder_choose,
      data_folder::folder_choose_path,
      data_folder::folder_open,
      data_folder::folder_create,
      data_folder::folder_change_passphrase,
      data_folder::folder_force_end,
      data_folder::folder_set_default,
      data_folder::window_open_ui,
      ui_session::ui_session_load,
      ui_session::ui_session_save,
      ui_session::ui_quit_listen,
      ui_session::ui_quit_answer,
    ]);
  // Windows と Linux で 2 回目に起動したら、目印のパスがあればそのフォルダの窓を、無ければ最後に前に出たフォルダの窓を足す (spec の「目印から開く」)。
  // トレイに常駐して隠したウィンドウがあれば、足さずにそれを出す (change tauri-tray)
  #[cfg(desktop)]
  let builder = builder
    .manage(tray::TrayState::default())
    .plugin(tauri_plugin_dialog::init())
    .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
      data_folder::on_second_instance(app, args);
    }));
  builder
    .setup(|app| {
      // 保管庫の項目を引く識別子。store はここで作らない (作る失敗をアプリの異常終了にしないため。secret_store の doc)
      secret_store::init(&app.config().identifier);
      #[cfg(desktop)]
      {
        // 起動の引数に目印のパスがあればそれを、無ければ使う人が決めた既定のデータのフォルダを開く。どちらも無ければ選ぶ画面
        let handle = app.handle().clone();
        // 最後のウィンドウを閉じてもトレイに残す (change tauri-tray)。ウィンドウより先に作る
        tray::init(&handle);
        let arg = std::env::args().skip(1).map(std::path::PathBuf::from).find(|p| p.exists());
        let chosen = arg.or_else(|| data_folder::default_folder(&handle));
        data_folder::create_ui_window(&handle, None, chosen)?;
      }
      #[cfg(mobile)]
      {
        // ページが場所を尋ねる前に選んでおく
        data_folder::choose_mobile_folder(app.handle());
        let config = app.config().app.windows.first().cloned().expect("the main window in tauri.conf.json");
        tauri::WebviewWindowBuilder::from_config(app.handle(), &config)?.build()?;
      }
      Ok(())
    })
    .on_window_event(|window, event| {
      use tauri::Manager;
      match event {
        // 見えている最後の画面のウィンドウは、閉じずに隠す (トレイに常駐する)
        #[cfg(desktop)]
        tauri::WindowEvent::CloseRequested { api, .. } => {
          if tray::hide_instead_of_close(window) {
            api.prevent_close();
          }
        }
        tauri::WindowEvent::Destroyed => data_folder::on_window_destroyed(window.app_handle(), window.label()),
        _ => {}
      }
    })
    .build(tauri::generate_context!())
    .expect("error while building tauri application")
    .run(|_app, event| {
      // 終わる前に、残すタブの書き込みを待つ (change tab-shell)
      if let tauri::RunEvent::Exit = event {
        ui_session::flush();
      }
    });
}
