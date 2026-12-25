//! データのフォルダの場所を選ぶダイアログ (Rust で開き、選んだ場所を JS に渡さない。change tauri-data-folder の spec の「PC に位置を残さない」)

use std::path::PathBuf;

use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;

/// フォルダを選ぶ。選ばなければ None
pub fn pick_folder(app: &AppHandle) -> Option<PathBuf> {
  let picked = app.dialog().file().set_title("nomie のデータのフォルダ").blocking_pick_folder()?;
  picked.into_path().ok()
}
