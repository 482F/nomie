//! nomie のデータのフォルダ (目印・鍵・暗号化した DB) を扱う。Tauri に依らないので、cargo test で確かめる
//! (change tauri-data-folder)

pub mod crypto;
pub mod db;
pub mod index;
pub mod folder;
pub mod shelf;
pub mod ui_session;
