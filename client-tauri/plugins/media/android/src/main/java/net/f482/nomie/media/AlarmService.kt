package net.f482.nomie.media

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat

/**
 * 鳴っている間のフォアグラウンドサービス。アラームの用途 (USAGE_ALARM) で、選んだ mp3 を繰り返し鳴らす。
 * mp3 が読めなければ端末の既定のアラーム音にする。全画面の通知でロック画面の上に止める画面 (AlarmActivity) を出す。
 * 試作なので 5 分で止める
 */
class AlarmService : Service() {
  private var player: MediaPlayer? = null
  private var focus: AudioFocusRequest? = null
  private val handler = Handler(Looper.getMainLooper())
  private val timeout = Runnable { stopRinging() }
  private var firing: String? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    when (intent?.action) {
      ACTION_STOP -> {
        stopRinging()
        return START_NOT_STICKY
      }
      ACTION_RING -> {
        createChannel(this)
        val type = if (Build.VERSION.SDK_INT >= 29) ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK else 0
        ServiceCompat.startForeground(this, NOTIFICATION_ID, notification(), type)
        firing = intent.getStringExtra(RingSchedule.EXTRA_FIRING)
        ring(intent.getStringExtra(EXTRA_SOUND))
        handler.removeCallbacks(timeout)
        handler.postDelayed(timeout, 5 * 60 * 1000L)
      }
      else -> stopSelf()
    }
    return START_NOT_STICKY
  }

  private fun ring(sound: String?) {
    val attributes = AudioAttributes.Builder()
      .setUsage(AudioAttributes.USAGE_ALARM)
      .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
      .build()
    val audio = getSystemService(AudioManager::class.java)
    val focusResult = if (Build.VERSION.SDK_INT >= 26) {
      val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
        .setAudioAttributes(attributes)
        .build()
      focus = request
      audio.requestAudioFocus(request)
    } else {
      AudioManager.AUDIOFOCUS_REQUEST_GRANTED
    }
    val focusText = when (focusResult) {
      AudioManager.AUDIOFOCUS_REQUEST_GRANTED -> "granted"
      AudioManager.AUDIOFOCUS_REQUEST_FAILED -> "failed"
      else -> "delayed"
    }
    val file = sound?.let { runCatching { Sounds.file(this, it) }.getOrNull() }?.takeIf { it.isFile }
    val source = file?.let { Uri.fromFile(it) }
      ?: RingtoneManager.getActualDefaultRingtoneUri(this, RingtoneManager.TYPE_ALARM)
      ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
    val label = file?.name ?: "default:$source"
    var error: String? = null
    val started = try {
      val next = MediaPlayer()
      next.setAudioAttributes(attributes)
      next.setWakeMode(this, PowerManager.PARTIAL_WAKE_LOCK)
      next.setDataSource(this, source)
      next.isLooping = true
      next.prepare()
      next.start()
      player = next
      true
    } catch (e: Exception) {
      error = e.toString()
      Log.e(TAG, "cannot ring", e)
      false
    }
    Log.i(TAG, "ringing sound=$label focus=$focusText started=$started")
    AlarmStore(this).saveFired(FiredRecord(System.currentTimeMillis(), label, focusText, started, error))
  }

  private fun stopRinging() {
    handler.removeCallbacks(timeout)
    firing?.let { RingSchedule.addEvent(this, "stopped", it) }
    firing = null
    player?.let {
      runCatching { it.stop() }
      it.release()
    }
    player = null
    focus?.let { getSystemService(AudioManager::class.java).abandonAudioFocusRequest(it) }
    focus = null
    ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
    stopSelf()
    sendBroadcast(Intent(AlarmActivity.ACTION_FINISH).setPackage(packageName))
    Log.i(TAG, "alarm stopped")
  }

  override fun onDestroy() {
    handler.removeCallbacks(timeout)
    player?.release()
    player = null
    super.onDestroy()
  }

  private fun notification(): Notification {
    val screen = PendingIntent.getActivity(
      this,
      0,
      Intent(this, AlarmActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_USER_ACTION),
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )
    val stop = PendingIntent.getService(
      this,
      1,
      Intent(this, AlarmService::class.java).setAction(ACTION_STOP),
      PendingIntent.FLAG_IMMUTABLE,
    )
    return NotificationCompat.Builder(this, CHANNEL_ID)
      .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
      .setContentTitle("アラーム")
      .setContentText("nomie のアラームが鳴っています")
      .setCategory(NotificationCompat.CATEGORY_ALARM)
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setOngoing(true)
      .setFullScreenIntent(screen, true)
      .setContentIntent(screen)
      .addAction(0, "止める", stop)
      .build()
  }

  companion object {
    const val ACTION_RING = "net.f482.nomie.media.RING"
    const val ACTION_STOP = "net.f482.nomie.media.STOP"
    const val EXTRA_SOUND = "sound"
    private const val CHANNEL_ID = "alarm"
    private const val NOTIFICATION_ID = 4801

    fun createChannel(context: Context) {
      if (Build.VERSION.SDK_INT < 26) return
      // 音はサービスが鳴らすので、通知自体は鳴らさない
      val channel = NotificationChannel(CHANNEL_ID, "アラーム", NotificationManager.IMPORTANCE_HIGH).apply {
        setSound(null, null)
        setBypassDnd(true)
        lockscreenVisibility = Notification.VISIBILITY_PUBLIC
      }
      context.getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
    }

    fun stop(context: Context) {
      context.startService(Intent(context, AlarmService::class.java).setAction(ACTION_STOP))
    }
  }
}
