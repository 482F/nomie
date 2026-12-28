package net.f482.nomie.media

import android.Manifest
import android.app.Activity
import android.app.NotificationManager
import android.content.ComponentName
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.util.Base64
import android.webkit.WebView
import androidx.activity.result.ActivityResult
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import com.google.common.util.concurrent.ListenableFuture
import org.json.JSONObject

private const val NOTIFICATIONS = "notifications"

@InvokeArg
class SaveSoundArgs {
  lateinit var name: String
  lateinit var base64: String
}

@InvokeArg
class Track {
  lateinit var name: String
  var title: String? = null
  var artist: String? = null
}

@InvokeArg
class PlayArgs {
  var tracks: Array<Track> = arrayOf()
}

@InvokeArg
class AlarmArgs {
  var at: Long = 0
  var sound: String? = null
}

/**
 * 画面からの口。画面は `plugin:media|<コマンド>` で呼ぶ。どのコマンドも、終わったあとの状態 (`state`) を返す。
 * 音は、画面が中身の DB から読んだバイト列を `save_sound` でアプリの非公開の場所に写してから使う
 */
@TauriPlugin(permissions = [Permission(strings = [Manifest.permission.POST_NOTIFICATIONS], alias = NOTIFICATIONS)])
class MediaPlugin(private val activity: Activity) : Plugin(activity) {
  private var controller: ListenableFuture<MediaController>? = null

  override fun load(webView: WebView) {
    super.load(webView)
    AlarmService.createChannel(activity)
    AlarmScheduler.restore(activity)
  }

  override fun onDestroy() {
    controller?.let { MediaController.releaseFuture(it) }
    controller = null
    super.onDestroy()
  }

  @Command
  fun getState(invoke: Invoke) {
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

  /** 全画面の通知の許可の設定の画面 (Android 14 以降) を開き、閉じたら状態を返す */
  @Command
  fun openFullScreenSettings(invoke: Invoke) {
    if (Build.VERSION.SDK_INT < 34 || fullScreenAllowed()) {
      invoke.resolve(state())
      return
    }
    val intent = Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:${activity.packageName}"))
    startActivityForResult(invoke, intent, "afterFullScreenSettings")
  }

  @ActivityCallback
  private fun afterFullScreenSettings(invoke: Invoke, result: ActivityResult) {
    invoke.resolve(state())
  }

  @Command
  fun saveSound(invoke: Invoke) {
    val args = invoke.parseArgs(SaveSoundArgs::class.java)
    try {
      val bytes = Base64.decode(args.base64, Base64.DEFAULT)
      val file = Sounds.file(activity, args.name)
      val part = java.io.File(file.parentFile, "${file.name}.part")
      part.writeBytes(bytes)
      if (!part.renameTo(file)) throw java.io.IOException("cannot rename ${part.name}")
      invoke.resolve(state())
    } catch (e: Exception) {
      invoke.reject("音を置けませんでした: $e")
    }
  }

  @Command
  fun playerPlay(invoke: Invoke) {
    val args = invoke.parseArgs(PlayArgs::class.java)
    val items = try {
      args.tracks.map { track ->
        val file = Sounds.file(activity, track.name)
        require(file.isFile) { "音がありません: ${track.name}" }
        MediaItem.Builder()
          .setMediaId(track.name)
          .setUri(Uri.fromFile(file))
          .setMediaMetadata(
            MediaMetadata.Builder().setTitle(track.title ?: track.name).setArtist(track.artist).build(),
          )
          .build()
      }
    } catch (e: Exception) {
      invoke.reject(e.message ?: e.toString())
      return
    }
    if (items.isEmpty()) {
      invoke.reject("曲がありません")
      return
    }
    withController(invoke) {
      it.setMediaItems(items)
      it.repeatMode = androidx.media3.common.Player.REPEAT_MODE_ALL
      it.prepare()
      it.play()
    }
  }

  @Command
  fun playerPause(invoke: Invoke) {
    withController(invoke) { it.pause() }
  }

  @Command
  fun playerStop(invoke: Invoke) {
    withController(invoke) {
      it.stop()
      it.clearMediaItems()
    }
  }

  @Command
  fun alarmSet(invoke: Invoke) {
    val args = invoke.parseArgs(AlarmArgs::class.java)
    if (args.at <= System.currentTimeMillis()) {
      invoke.reject("過ぎた時刻です: ${args.at}")
      return
    }
    val sound = args.sound
    if (sound != null) {
      val file = runCatching { Sounds.file(activity, sound) }.getOrNull()
      if (file == null || !file.isFile) {
        invoke.reject("音がありません: $sound")
        return
      }
    }
    if (!AlarmScheduler.set(activity, Alarm(args.at, sound))) {
      invoke.reject("正確なアラームを予約できません (設定の「アラームとリマインダー」で許可が要ります)")
      return
    }
    invoke.resolve(state())
  }

  @Command
  fun alarmCancel(invoke: Invoke) {
    AlarmScheduler.cancel(activity)
    AlarmService.stop(activity)
    invoke.resolve(state())
  }

  private fun withController(invoke: Invoke, action: (MediaController) -> Unit) {
    val future = controller ?: MediaController.Builder(
      activity,
      SessionToken(activity, ComponentName(activity, PlaybackService::class.java)),
    ).buildAsync().also { controller = it }
    future.addListener(
      {
        try {
          action(future.get())
          invoke.resolve(state())
        } catch (e: Exception) {
          controller = null
          invoke.reject("再生を操作できませんでした: $e")
        }
      },
      ContextCompat.getMainExecutor(activity),
    )
  }

  private fun notificationsAllowed(): Boolean = NotificationManagerCompat.from(activity).areNotificationsEnabled()

  private fun fullScreenAllowed(): Boolean =
    Build.VERSION.SDK_INT < 34 || activity.getSystemService(NotificationManager::class.java).canUseFullScreenIntent()

  private fun state(): JSObject {
    val result = JSObject()
    result.put("sdk", Build.VERSION.SDK_INT)
    result.put("exactAlarmAllowed", AlarmScheduler.canScheduleExact(activity))
    result.put("fullScreenAllowed", fullScreenAllowed())
    result.put("notificationsAllowed", notificationsAllowed())
    val store = AlarmStore(activity)
    val alarm = store.alarm()
    if (alarm == null) {
      result.put("alarm", JSONObject.NULL)
    } else {
      val value = JSObject()
      value.put("at", alarm.atMillis)
      value.put("sound", alarm.sound ?: JSONObject.NULL)
      result.put("alarm", value)
    }
    val fired = store.lastFired()
    if (fired == null) {
      result.put("lastFired", JSONObject.NULL)
    } else {
      val value = JSObject()
      value.put("at", fired.atMillis)
      value.put("sound", fired.sound)
      value.put("focus", fired.focus)
      value.put("started", fired.started)
      value.put("error", fired.error ?: JSONObject.NULL)
      result.put("lastFired", value)
    }
    val sounds = JSArray()
    Sounds.dir(activity).listFiles()?.filter { it.isFile && !it.name.endsWith(".part") }?.sortedBy { it.name }?.forEach {
      sounds.put(it.name)
    }
    result.put("sounds", sounds)
    val player = controller?.takeIf { it.isDone }?.let { runCatching { it.get() }.getOrNull() }
    result.put("playing", player?.isPlaying ?: false)
    return result
  }
}
