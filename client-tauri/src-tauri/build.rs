// アプリのコマンドを ACL のマニフェストに載せ、ウィンドウの種類ごとに呼べるコマンドを capabilities/ で分ける
// (change tauri-data-folder の design の Decision 7。マニフェストが無いと、どのウィンドウもすべてのコマンドを呼べる)
const COMMANDS: &[&str] = &[
  "device_mark",
  "secret_get_or_create",
  "secret_reset",
  "host_hello",
  "host_closed",
  "db_open",
  "db_all",
  "db_run",
  "db_close",
  "db_delete",
  "folder_list",
  "folder_delete_if_empty",
  "space_free_bytes",
  "space_reserve",
  "space_release",
  "reassign_done",
  "relay_connect_host",
  "relay_connect_ui",
  "relay_send_host",
  "relay_send_ui",
  "folder_state",
  "folder_choose",
  "folder_choose_path",
  "folder_open",
  "folder_create",
  "folder_change_passphrase",
  "folder_force_end",
  "folder_set_default",
  "window_open_ui",
  "shelf_ui",
  "shelf_host",
  "folder_restart_host",
  "ui_session_load",
  "ui_session_save",
  "ui_quit_listen",
  "ui_quit_answer",
];

fn main() {
  tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(COMMANDS)))
    .expect("failed to run the Tauri build script");
}
