package net.f482.nomie.backgroundsync

import android.content.Context
import android.content.Intent
import androidx.core.content.ContextCompat
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import java.util.concurrent.TimeUnit

/** 設定を Android に反映する。何度呼んでも同じ状態になる (アプリの起動・設定の変更・端末の起動のたびに呼ぶ) */
object Scheduler {
  const val PERIODIC_WORK_NAME = "nomie-background-sync"

  fun apply(context: Context, settings: SyncSettings) {
    val app = context.applicationContext
    val plan = SyncPlan.of(settings)
    val work = WorkManager.getInstance(app)
    val periodic = plan.periodic
    if (periodic == null) {
      work.cancelUniqueWork(PERIODIC_WORK_NAME)
    } else {
      val network = if (periodic.requireUnmetered) NetworkType.UNMETERED else NetworkType.CONNECTED
      val request =
        PeriodicWorkRequestBuilder<SyncWorker>(periodic.intervalMinutes, TimeUnit.MINUTES)
          .setConstraints(Constraints.Builder().setRequiredNetworkType(network).build())
          .build()
      // UPDATE: 間隔と条件だけを差し替え、次に動く時刻は保つ (設定を変えるたびに 15 分待ち直さない)
      work.enqueueUniquePeriodicWork(PERIODIC_WORK_NAME, ExistingPeriodicWorkPolicy.UPDATE, request)
    }
    val service = Intent(app, SyncService::class.java)
    if (plan.foregroundService) {
      ContextCompat.startForegroundService(app, service)
    } else {
      app.stopService(service)
    }
  }
}
