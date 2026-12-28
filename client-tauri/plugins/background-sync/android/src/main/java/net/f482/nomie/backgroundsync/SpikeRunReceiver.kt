package net.f482.nomie.backgroundsync

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager

/**
 * 確かめの試作 (枝 claude-duet/native-firing-spike)。adb の am broadcast から、定期の同期の 1 回 (SyncWorker) を今すぐ動かす。
 * 実機では WorkManager の定期の処理を時計を進めずに早められないため。本番には入れない
 */
class SpikeRunReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    Log.i("nomie-sync", "spike: run the periodic worker now (pid=${android.os.Process.myPid()})")
    WorkManager.getInstance(context).enqueue(OneTimeWorkRequestBuilder<SyncWorker>().build())
  }
}
