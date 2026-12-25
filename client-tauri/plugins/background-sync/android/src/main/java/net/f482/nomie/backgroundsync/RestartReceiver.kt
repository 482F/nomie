package net.f482.nomie.backgroundsync

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** 端末の起動とアプリの更新の後に、設定を反映し直す (常時のサービスを始め直す) */
class RestartReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    when (intent.action) {
      Intent.ACTION_BOOT_COMPLETED,
      Intent.ACTION_MY_PACKAGE_REPLACED -> Scheduler.apply(context, SettingsStore(context).load())
    }
  }
}
