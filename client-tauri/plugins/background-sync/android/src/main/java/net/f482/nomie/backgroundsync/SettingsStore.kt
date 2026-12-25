package net.f482.nomie.backgroundsync

import android.content.Context

/**
 * 設定と最後の同期の記録を SharedPreferences に置く。WebView の保存場所には置かない
 * (定期の処理とサービスは、画面が無いときに読むため)
 */
class SettingsStore(context: Context) {
  private val prefs = context.applicationContext.getSharedPreferences(NAME, Context.MODE_PRIVATE)

  fun load(): SyncSettings {
    val mode = SyncMode.fromWire(prefs.getString(KEY_MODE, null)) ?: SyncSettings.DEFAULT.mode
    val unmeteredOnly = prefs.getBoolean(KEY_UNMETERED_ONLY, SyncSettings.DEFAULT.unmeteredOnly)
    return SyncSettings(mode, unmeteredOnly)
  }

  fun save(settings: SyncSettings) {
    prefs
      .edit()
      .putString(KEY_MODE, settings.mode.wire)
      .putBoolean(KEY_UNMETERED_ONLY, settings.unmeteredOnly)
      .apply()
  }

  data class LastRun(val atMillis: Long, val result: RunResult)

  fun lastRun(): LastRun? {
    val at = prefs.getLong(KEY_LAST_RUN_AT, -1)
    val result = RunResult.entries.firstOrNull { it.wire == prefs.getString(KEY_LAST_RUN_RESULT, null) }
    return if (at < 0 || result == null) null else LastRun(at, result)
  }

  fun recordRun(atMillis: Long, result: RunResult) {
    prefs.edit().putLong(KEY_LAST_RUN_AT, atMillis).putString(KEY_LAST_RUN_RESULT, result.wire).apply()
  }

  private companion object {
    const val NAME = "nomie_background_sync"
    const val KEY_MODE = "mode"
    const val KEY_UNMETERED_ONLY = "unmetered_only"
    const val KEY_LAST_RUN_AT = "last_run_at"
    const val KEY_LAST_RUN_RESULT = "last_run_result"
  }
}
