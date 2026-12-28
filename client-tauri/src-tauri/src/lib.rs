// 画面は client-web のビルドしたものをそのまま読む (change client-tauri-base の design の Decision 1)。
// PC 版は、データのフォルダごとに見えない本体のウィンドウ (host.html) を作り、DB は Rust が持つ (change tauri-data-folder)。
// Android 版は、1 つの画面のウィンドウ (main) が UI だけを持ち、本体は Rust の中の QuickJS で動く (change android-sync-engine)。
// 裏での同期 (WorkManager・常時のサービス) も、画面の無いプロセスから同じ本体を使う (src/background.rs の JNI)
#[cfg(target_os = "android")]
mod android_context;
#[cfg(target_os = "android")]
mod android_log;
#[cfg(target_os = "android")]
mod background;
mod data_folder;
mod device_mark;
#[cfg(desktop)]
mod dialog;
pub mod secret_store;
#[cfg(desktop)]
mod tray;
mod ui_session;

/// tauri.conf.json の `identifier` (保管庫の項目を引く。画面の無い起動では Tauri の設定を読まない)
pub const IDENTIFIER: &str = "net.f482.nomie";

/// Linux で裏での同期を確かめる口 (change android-sync-engine の tasks 1.3。`NOMIE_ENGINE_HOST=1` のときだけ):
/// `nomie --background-run-once=<秒> <データのフォルダ>` は、画面を作らずにそのフォルダを端末の秘密で開き、QuickJS の本体で定期の 1 回を行って、結果を標準出力に書いて終える。
/// Android の画面の無い起動 (WorkManager) と同じ data_folder::run_once を通る。単一インスタンスのプラグインより前に扱う
#[cfg(desktop)]
fn background_check() -> bool {
  let args: Vec<String> = std::env::args().collect();
  let Some(secs) = args.iter().find_map(|a| a.strip_prefix("--background-run-once=")).and_then(|s| s.parse::<u64>().ok()) else {
    return false;
  };
  if std::env::var("NOMIE_ENGINE_HOST").as_deref() != Ok("1") {
    return false;
  }
  let Some(folder) = args.iter().skip(1).find(|a| !a.starts_with("--")) else {
    println!("failed:no-folder-argument");
    return true;
  };
  secret_store::init(IDENTIFIER);
  let home = std::env::var("HOME").unwrap_or_default();
  let data_home = std::env::var("XDG_DATA_HOME").unwrap_or_else(|_| format!("{home}/.local/share"));
  data_folder::set_app_data(std::path::Path::new(&data_home).join(IDENTIFIER));
  let started = std::time::Instant::now();
  let outcome = data_folder::run_once(std::path::Path::new(folder), std::time::Duration::from_secs(secs));
  println!("{} {:.1}s", outcome.code(), started.elapsed().as_secs_f64());
  true
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  #[cfg(desktop)]
  if background_check() {
    return;
  }
  let builder = tauri::Builder::default().invoke_handler(tauri::generate_handler![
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
    data_folder::shelf_ui,
    data_folder::shelf_host,
    data_folder::folder_restart_host,
    ui_session::ui_session_load,
    ui_session::ui_session_save,
    ui_session::ui_quit_listen,
    ui_session::ui_quit_answer,
  ]);
  // Android だけ: 裏での同期の外側。画面は plugin:background-sync のコマンドを Kotlin に直接送る (capabilities/background-sync.json で許す)
  #[cfg(target_os = "android")]
  let builder = builder.plugin(tauri_plugin_background_sync::init());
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
      // 裏での同期の JNI は Tauri の設定を読まずに同じ識別子を使う (tests の identifier_matches_config で固める)
      debug_assert_eq!(app.config().identifier, IDENTIFIER);
      if let Ok(dir) = tauri::Manager::path(app).app_local_data_dir() {
        data_folder::set_app_data(dir);
      }
      #[cfg(target_os = "android")]
      {
        android_log::init();
        android_context::init_from_ndk();
      }
      #[cfg(desktop)]
      {
        // 起動の引数に目印のパスがあればそれを、無ければ使う人が決めた既定のデータのフォルダを開く。どちらも無ければ選ぶ画面
        let handle = app.handle().clone();
        // 最後のウィンドウを閉じてもトレイに残す (change tauri-tray)。ウィンドウより先に作る
        tray::init(&handle);
        let arg = std::env::args().skip(1).map(std::path::PathBuf::from).find(|p| p.exists());
        let chosen = arg.or_else(|| data_folder::default_folder());
        data_folder::create_ui_window(&handle, None, chosen)?;
      }
      #[cfg(mobile)]
      {
        // ページが場所を尋ねる前に選んでおく
        data_folder::choose_mobile_folder();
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
    .run(|app, event| {
      // 終わる前に、残すタブの書き込みを待つ (change tab-shell)
      if let tauri::RunEvent::Exit = event {
        ui_session::flush();
        return;
      }
      // 最後のウィンドウを閉じても、QuickJS の本体が閉じ終える (DB を閉じる) までアプリを終えない (PC の確かめの NOMIE_ENGINE_HOST=1。
      // 本体のウィンドウを使う PC 版では、本体のウィンドウが閉じ終えるまで残るので要らない)
      if let tauri::RunEvent::ExitRequested { api, code: None, .. } = event {
        if data_folder::engines_open() {
          api.prevent_exit();
          // Android で戻るキーで画面を閉じたとき、裏の同期 (常時のサービス・定期の 1 回) が本体を持っていれば、本体は閉じないので待たずに終える。
          // プロセスを残すと、開き直した画面に Tauri がつながらず命令が返らない。常時のサービスは OS が 1 秒ほどで始め直す (2026-12-28、moto g24)
          if data_folder::background_held() {
            app.exit(0);
            return;
          }
          let app = app.clone();
          std::thread::spawn(move || {
            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
            while data_folder::engines_open() && std::time::Instant::now() < deadline {
              std::thread::sleep(std::time::Duration::from_millis(100));
            }
            app.exit(0);
          });
        }
      }
    });
}

#[cfg(test)]
mod tests {
  #[test]
  fn identifier_matches_config() {
    let config: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
    assert_eq!(config["identifier"], super::IDENTIFIER);
  }

  /// Android の debug の版 (実機で確かめる版) でも、QuickJS の本体と暗号の部品は最適化してビルドする。
  /// 最適化しないと、遅い実機 (moto g24) でワークスペースの鍵の PBKDF2 (60 万回) と QuickJS の解釈が中継サーバへの接続の時間切れを越え、つながらない
  /// (2026-12-27。Linux とエミュレーターは CPU が速く、気付かなかった。change android-sync-engine)
  #[test]
  fn engine_crates_are_optimized_in_debug_builds() {
    let manifest = include_str!("../Cargo.toml");
    // nomie-engine は、暗号の crate の generic な関数 (pbkdf2_hmac::<Sha256> など) がこの crate の中で具体化されるので、これも要る
    for name in ["nomie-engine", "rquickjs-sys", "pbkdf2", "sha2", "hmac", "hkdf", "aes-gcm", "aes", "ghash", "argon2", "blake2"] {
      assert!(
        manifest.contains(&format!("[profile.dev.package.{name}]\nopt-level = 3")),
        "Cargo.toml に [profile.dev.package.{name}] opt-level = 3 が無い"
      );
    }
  }
}
