//! nomie の Android 版の、裏で鳴らす音の試作 (閉じても鳴るアラームと、ロック画面で操作できる裏の再生)。
//! 処理はすべて Kotlin の側 (`android/`) にあり、画面は `plugin:media|<コマンド>` で Kotlin を直接呼ぶ
use tauri::{
  Runtime,
  plugin::{Builder, TauriPlugin},
};

#[cfg(target_os = "android")]
const PLUGIN_IDENTIFIER: &str = "net.f482.nomie.media";

/// プラグインを作る。Android 以外では何もしない (コマンドも無い)
pub fn init<R: Runtime>() -> TauriPlugin<R> {
  Builder::new("media")
    .setup(|_app, _api| {
      #[cfg(target_os = "android")]
      _api.register_android_plugin(PLUGIN_IDENTIFIER, "MediaPlugin")?;
      Ok(())
    })
    .build()
}
