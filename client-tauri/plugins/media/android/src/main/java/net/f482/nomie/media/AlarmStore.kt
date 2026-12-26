package net.f482.nomie.media

import android.content.Context

/** 予約したアラームと、最後に鳴ったときの記録。画面の無いとき (起動の後・鳴るとき) に読むので SharedPreferences に置く */
data class Alarm(val atMillis: Long, val sound: String?)

data class FiredRecord(
  val atMillis: Long,
  val sound: String,
  val focus: String,
  val started: Boolean,
  val error: String?,
)

class AlarmStore(context: Context) {
  // 画面のプロセスと、鳴らすプロセス (:media) の両方が読み書きする。MODE_MULTI_PROCESS は開くたびに読み直す (試作。本番は複数のプロセスで安全な置き場所にする)
  @Suppress("DEPRECATION")
  private val prefs = context.applicationContext.getSharedPreferences("nomie-media-alarm", Context.MODE_MULTI_PROCESS)

  fun alarm(): Alarm? {
    if (!prefs.contains("at")) return null
    return Alarm(prefs.getLong("at", 0), prefs.getString("sound", null))
  }

  fun saveAlarm(alarm: Alarm?) {
    val edit = prefs.edit()
    if (alarm == null) {
      edit.remove("at").remove("sound")
    } else {
      edit.putLong("at", alarm.atMillis).putString("sound", alarm.sound)
    }
    edit.apply()
  }

  fun lastFired(): FiredRecord? {
    if (!prefs.contains("firedAt")) return null
    return FiredRecord(
      prefs.getLong("firedAt", 0),
      prefs.getString("firedSound", "") ?: "",
      prefs.getString("firedFocus", "") ?: "",
      prefs.getBoolean("firedStarted", false),
      prefs.getString("firedError", null),
    )
  }

  fun saveFired(record: FiredRecord) {
    prefs.edit()
      .putLong("firedAt", record.atMillis)
      .putString("firedSound", record.sound)
      .putString("firedFocus", record.focus)
      .putBoolean("firedStarted", record.started)
      .putString("firedError", record.error)
      .commit()
  }
}
