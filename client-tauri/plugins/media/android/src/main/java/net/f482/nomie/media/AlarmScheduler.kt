package net.f482.nomie.media

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.util.Log

const val TAG = "NomieMedia"

/** AlarmManager の setAlarmClock で予約する (時刻を動かさず、省電力から抜けて鳴る。ステータスバーに目覚ましの印が出る) */
object AlarmScheduler {
  fun canScheduleExact(context: Context): Boolean {
    val manager = context.getSystemService(AlarmManager::class.java)
    return Build.VERSION.SDK_INT < 31 || manager.canScheduleExactAlarms()
  }

  /** 予約する。正確なアラームの権限が無ければ false (Android 12 で、ユーザーが許可していない) */
  fun set(context: Context, alarm: Alarm): Boolean {
    AlarmStore(context).saveAlarm(alarm)
    setRescheduleEnabled(context, true)
    return apply(context, alarm)
  }

  fun cancel(context: Context) {
    val manager = context.getSystemService(AlarmManager::class.java)
    manager.cancel(firePending(context))
    AlarmStore(context).saveAlarm(null)
    setRescheduleEnabled(context, false)
  }

  /** 保存した予約を AlarmManager に入れ直す (起動の後、更新の後、時刻の変更、権限の変化) */
  fun restore(context: Context) {
    val alarm = AlarmStore(context).alarm() ?: return
    if (alarm.atMillis <= System.currentTimeMillis()) {
      Log.i(TAG, "restore: the alarm at ${alarm.atMillis} has passed; dropping it")
      cancel(context)
      return
    }
    apply(context, alarm)
  }

  private fun apply(context: Context, alarm: Alarm): Boolean {
    if (!canScheduleExact(context)) {
      Log.w(TAG, "cannot schedule exact alarms")
      return false
    }
    val manager = context.getSystemService(AlarmManager::class.java)
    val show = context.packageManager.getLaunchIntentForPackage(context.packageName)?.let {
      PendingIntent.getActivity(context, 1, it, PendingIntent.FLAG_IMMUTABLE)
    }
    manager.setAlarmClock(AlarmManager.AlarmClockInfo(alarm.atMillis, show), firePending(context, alarm.sound))
    Log.i(TAG, "alarm set at ${alarm.atMillis} sound=${alarm.sound}")
    return true
  }

  /** 鳴らす音は知らせに載せる (鳴らすプロセスが、画面のプロセスの書いた設定を古いまま読まないため) */
  private fun firePending(context: Context, sound: String? = null): PendingIntent =
    PendingIntent.getBroadcast(
      context,
      0,
      Intent(context, AlarmReceiver::class.java).setAction(AlarmReceiver.ACTION_FIRE).putExtra(AlarmService.EXTRA_SOUND, sound),
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

  /** 予約のあるときだけ、起動の後などの知らせを受ける */
  private fun setRescheduleEnabled(context: Context, enabled: Boolean) {
    context.packageManager.setComponentEnabledSetting(
      ComponentName(context, RescheduleReceiver::class.java),
      if (enabled) PackageManager.COMPONENT_ENABLED_STATE_ENABLED else PackageManager.COMPONENT_ENABLED_STATE_DEFAULT,
      PackageManager.DONT_KILL_APP,
    )
  }
}
