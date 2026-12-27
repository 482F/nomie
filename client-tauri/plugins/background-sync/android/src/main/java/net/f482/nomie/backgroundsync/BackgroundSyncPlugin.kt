package net.f482.nomie.backgroundsync

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import android.webkit.WebView
import androidx.activity.result.ActivityResult
import androidx.core.app.NotificationManagerCompat
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

private const val NOTIFICATIONS = "notifications"

@InvokeArg
class SetSettingsArgs {
  lateinit var mode: String
  var unmeteredOnly: Boolean = false
}

/**
 * 画面からの口。画面は `plugin:background-sync|<コマンド>` で呼ぶ。
 * どのコマンドも、終わったあとの状態 (`state`) を返す
 */
@TauriPlugin(permissions = [Permission(strings = [Manifest.permission.POST_NOTIFICATIONS], alias = NOTIFICATIONS)])
class BackgroundSyncPlugin(private val activity: Activity) : Plugin(activity) {
  private val store = SettingsStore(activity)

  override fun load(webView: WebView) {
    super.load(webView)
    SyncService.createChannel(activity)
    // 既定 (定期) を含め、保存した設定をアプリを開くたびに反映し直す (入れた直後や、OS に予約を消されたとき)
    Scheduler.apply(activity, store.load())
  }

  @Command
  fun getState(invoke: Invoke) {
    invoke.resolve(state())
  }

  @Command
  fun setSettings(invoke: Invoke) {
    val args = invoke.parseArgs(SetSettingsArgs::class.java)
    val mode = SyncMode.fromWire(args.mode)
    if (mode == null) {
      invoke.reject("知らない同期の仕方: ${args.mode}")
      return
    }
    val settings = SyncSettings(mode, args.unmeteredOnly)
    val previous = store.load()
    store.save(settings)
    if (!Scheduler.apply(activity, settings)) {
      // 常時のサービスを始められなかった: 前の設定に戻し、選び直してもらう
      store.save(previous)
      Scheduler.apply(activity, previous)
      invoke.reject("常時の同期を始められませんでした (アプリが前面にありません)。画面を開いた状態で選び直してください")
      return
    }
    invoke.resolve(state())
  }

  @Command
  fun requestNotificationPermission(invoke: Invoke) {
    if (Build.VERSION.SDK_INT < 33 || notificationsAllowed()) {
      invoke.resolve(state())
    } else {
      requestPermissionForAlias(NOTIFICATIONS, invoke, "afterNotificationPermission")
    }
  }

  @PermissionCallback
  private fun afterNotificationPermission(invoke: Invoke) {
    invoke.resolve(state())
  }

  /** 電池の最適化から外すかをユーザーに聞く OS の画面を開き、閉じたら状態を返す */
  @SuppressLint("BatteryLife")
  @Command
  fun requestBatteryExemption(invoke: Invoke) {
    if (ignoringBatteryOptimizations()) {
      invoke.resolve(state())
      return
    }
    val intent =
      Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:${activity.packageName}"))
    startActivityForResult(invoke, intent, "afterBatteryExemption")
  }

  @ActivityCallback
  private fun afterBatteryExemption(invoke: Invoke, result: ActivityResult) {
    invoke.resolve(state())
  }

  private fun notificationsAllowed(): Boolean = NotificationManagerCompat.from(activity).areNotificationsEnabled()

  private fun ignoringBatteryOptimizations(): Boolean {
    val power = activity.getSystemService(Context.POWER_SERVICE) as PowerManager
    return power.isIgnoringBatteryOptimizations(activity.packageName)
  }

  private fun state(): JSObject {
    val settings = store.load()
    val result = JSObject()
    result.put("mode", settings.mode.wire)
    result.put("unmeteredOnly", settings.unmeteredOnly)
    result.put("notificationsAllowed", notificationsAllowed())
    result.put("batteryOptimizationIgnored", ignoringBatteryOptimizations())
    result.put("metered", MeteredNetwork.isMetered(activity))
    result.put("engine", SyncEngines.get(activity).state.wire)
    val last = store.lastRun()
    if (last == null) {
      result.put("lastRun", org.json.JSONObject.NULL)
    } else {
      val run = JSObject()
      run.put("at", last.atMillis)
      run.put("result", last.result.wire)
      result.put("lastRun", run)
    }
    return result
  }
}
