package net.f482.nomie.backgroundsync

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters

/** 定期の同期の 1 回。最長 3 分か、追いつくまで (change android-sync-engine の Decision 6。WorkManager は 10 分で打ち切る) */
class SyncWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
  override suspend fun doWork(): Result {
    val result =
      try {
        SyncEngines.get(applicationContext).runOnce(MAX_RUN_MILLIS)
      } catch (e: Exception) {
        RunResult.FAILED
      }
    SettingsStore(applicationContext).recordRun(System.currentTimeMillis(), result)
    // 失敗しても retry にしない。次の定期の回で試し直す (中継サーバは保存しないので、急いで試し直しても相手がいるとは限らない)
    return Result.success()
  }

  private companion object {
    const val MAX_RUN_MILLIS = 3 * 60 * 1000L
  }
}
