package net.f482.nomie.backgroundsync

/**
 * 裏での同期の仕方。画面とは小文字の名前 (`wire`) でやりとりする。
 * - OFF: アプリを開いている間だけ同期する
 * - PERIODIC: 15 分ごとに少しの間だけつなぐ (省電力の間は Android がまとめて遅らせる)。既定
 * - ALWAYS: 常時の通知を出したサービスでつなぎ続ける
 */
enum class SyncMode(val wire: String) {
  OFF("off"),
  PERIODIC("periodic"),
  ALWAYS("always");

  companion object {
    fun fromWire(value: String?): SyncMode? = entries.firstOrNull { it.wire == value }
  }
}

/** ユーザーの設定。端末に 1 つで、ワークスペースごとではない */
data class SyncSettings(val mode: SyncMode, val unmeteredOnly: Boolean) {
  companion object {
    val DEFAULT = SyncSettings(SyncMode.PERIODIC, unmeteredOnly = false)
  }
}

/** 設定から決まる、Android に頼むこと。Android に触らない部分 (単体テストで確かめる) */
data class SyncPlan(
  /** 定期の処理を予約するか。null なら予約を外す */
  val periodic: PeriodicPlan?,
  /** 常時のサービスを動かすか */
  val foregroundService: Boolean,
) {
  data class PeriodicPlan(val intervalMinutes: Long, val requireUnmetered: Boolean)

  companion object {
    /** WorkManager の定期の処理の最短の間隔 */
    const val PERIODIC_INTERVAL_MINUTES = 15L

    /**
     * 常時のサービスを始められなかったとき (アプリが前面に無いと Android 12 以降は始められない) の代わり。
     * 設定は常時のまま、次に前面で反映し直すまで定期の予約で同期を続ける
     */
    fun serviceBlocked(settings: SyncSettings): SyncPlan =
      SyncPlan(
        periodic = PeriodicPlan(PERIODIC_INTERVAL_MINUTES, settings.unmeteredOnly),
        foregroundService = false,
      )

    fun of(settings: SyncSettings): SyncPlan =
      when (settings.mode) {
        SyncMode.OFF -> SyncPlan(periodic = null, foregroundService = false)
        SyncMode.PERIODIC ->
          SyncPlan(
            periodic = PeriodicPlan(PERIODIC_INTERVAL_MINUTES, settings.unmeteredOnly),
            foregroundService = false,
          )
        SyncMode.ALWAYS -> SyncPlan(periodic = null, foregroundService = true)
      }
  }
}

/** 常時のサービスがつなぐか止めるか。止めるのは、従量制の回線では同期しない設定で、今が従量制のとき */
fun shouldConnect(settings: SyncSettings, metered: Boolean): Boolean =
  !(settings.unmeteredOnly && metered)

/** 常時のサービスの通知の本文 */
fun serviceNotificationText(connect: Boolean, engine: EngineState): String =
  when {
    !connect -> "従量制の回線なので同期を止めています"
    engine == EngineState.NOT_CONNECTED -> "同期の本体がまだつながっていません (開発中)"
    else -> "裏で同期しています"
  }
