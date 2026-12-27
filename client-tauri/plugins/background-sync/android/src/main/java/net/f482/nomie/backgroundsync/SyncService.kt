package net.f482.nomie.backgroundsync

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat

/**
 * 常時の同期のサービス。常時の通知を出して動き続け、回線が変わるたびに、つなぐか止めるかを決め直す。
 * 設定が常時でなくなると Scheduler が止める
 */
class SyncService : Service() {
  private var connectivity: ConnectivityManager? = null
  private var connected = false
  private val callback =
    object : ConnectivityManager.NetworkCallback() {
      override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) = refresh()

      override fun onLost(network: Network) = refresh()
    }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    createChannel(this)
    val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
    connectivity = cm
    cm.registerDefaultNetworkCallback(callback)
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val type = if (Build.VERSION.SDK_INT >= 34) ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE else 0
    ServiceCompat.startForeground(this, NOTIFICATION_ID, notification(shouldConnectNow()), type)
    refresh()
    // 落とされたら、Android が余裕のあるときに作り直す
    return START_STICKY
  }

  override fun onDestroy() {
    connectivity?.unregisterNetworkCallback(callback)
    if (connected) SyncEngines.get(this).stopContinuous()
    connected = false
    super.onDestroy()
  }

  private fun shouldConnectNow(): Boolean =
    shouldConnect(SettingsStore(this).load(), MeteredNetwork.isMetered(this))

  @Synchronized
  private fun refresh() {
    val connect = shouldConnectNow()
    val engine = SyncEngines.get(this)
    if (connect && !connected) {
      // 開けなかった (合言葉が要る・フォルダが無い) ことは、最後の結果として画面に出す
      engine.startContinuous { result ->
        if (result != RunResult.SYNCED) SettingsStore(this).recordRun(System.currentTimeMillis(), result)
      }
    }
    if (!connect && connected) engine.stopContinuous()
    connected = connect
    getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, notification(connect))
  }

  private fun notification(connect: Boolean): Notification {
    val open = packageManager.getLaunchIntentForPackage(packageName)
    val content =
      open?.let { PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE) }
    return NotificationCompat.Builder(this, CHANNEL_ID)
      .setSmallIcon(applicationInfo.icon)
      .setContentTitle("nomie")
      .setContentText(serviceNotificationText(connect, SyncEngines.get(this).state))
      .setContentIntent(content)
      .setOngoing(true)
      .setSilent(true)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .build()
  }

  companion object {
    const val CHANNEL_ID = "background-sync"
    private const val NOTIFICATION_ID = 1

    fun createChannel(context: Context) {
      if (Build.VERSION.SDK_INT < 26) return
      val channel =
        NotificationChannel(CHANNEL_ID, "裏での同期", NotificationManager.IMPORTANCE_LOW).apply {
          description = "常時の同期が動いている間に出す通知"
          setShowBadge(false)
        }
      context.getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
    }
  }
}
