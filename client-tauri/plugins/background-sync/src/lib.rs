//! nomie の Android 版の裏での同期の外側 (定期の処理、常時のサービス、通知、権限、従量制の回線の判定)。
//! 処理はすべて Kotlin の側 (`android/`) にあり、画面は `plugin:background-sync|<コマンド>` で Kotlin を直接呼ぶ。
//! 同期の本体 (端末の層) をつなぐ所はまだ無い (Kotlin の `SyncEngine`。本体の置き場所が決まってから作る)
use tauri::{
  Runtime,
  plugin::{Builder, TauriPlugin},
};

#[cfg(target_os = "android")]
const PLUGIN_IDENTIFIER: &str = "net.f482.nomie.backgroundsync";

/// プラグインを作る。Android 以外では何もしない (コマンドも無い)
pub fn init<R: Runtime>() -> TauriPlugin<R> {
  Builder::new("background-sync")
    .setup(|_app, _api| {
      #[cfg(target_os = "android")]
      _api.register_android_plugin(PLUGIN_IDENTIFIER, "BackgroundSyncPlugin")?;
      Ok(())
    })
    .build()
}
