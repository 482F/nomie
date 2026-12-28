package net.f482.nomie.media

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import androidx.core.content.ContextCompat

/** 予約の時刻に AlarmManager から呼ばれる。正確なアラームからは、裏でもフォアグラウンドサービスを始めてよい */
class AlarmReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != ACTION_FIRE) return
    val sound = intent.getStringExtra(AlarmService.EXTRA_SOUND)
    val firing = intent.getStringExtra(RingSchedule.EXTRA_FIRING)
    Log.i(TAG, "alarm fired (sound=$sound firing=$firing)")
    if (firing != null) {
      RingSchedule.addEvent(context, "rang", firing)
    } else {
      AlarmStore(context).saveAlarm(null)
    }
    ContextCompat.startForegroundService(
      context,
      Intent(context, AlarmService::class.java)
        .setAction(AlarmService.ACTION_RING)
        .putExtra(AlarmService.EXTRA_SOUND, sound)
        .putExtra(RingSchedule.EXTRA_FIRING, firing),
    )
  }

  companion object {
    const val ACTION_FIRE = "net.f482.nomie.media.FIRE"
  }
}

/** 起動の後・アプリの更新の後・時刻の変更・権限の変化で、予約を入れ直す。予約のある間だけ有効にする (AlarmScheduler) */
class RescheduleReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    Log.i(TAG, "reschedule on ${intent.action}")
    AlarmScheduler.restore(context)
  }
}
