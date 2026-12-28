package net.f482.nomie.media

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.database.ContentObserver
import android.database.Cursor
import android.net.Uri
import android.os.Bundle
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject

/*
 * 確かめのための試作 (枝 claude-duet/native-firing-spike)。本番の形は change「Android と PC の鳴らす土台」で決める。
 * 鳴らす予約の保存と OS の予約は :media のプロセスだけが持つ。本体 (アプリのプロセスの QuickJS) は ContentResolver.call で
 * replace・peek・ack・list を呼ぶ。止めた・鳴ったの出来事を溜めたら notifyChange で本体に知らせる
 */

/** 予約 1 つ (id は本体が決める。at は壁時計のミリ秒) */
data class RingEntry(val id: String, val at: Long, val title: String)

object RingSchedule {
  private const val PREFS = "nomie-ring-spike"
  private const val BASE_CODE = 7000

  private fun prefs(context: Context) = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  fun uri(context: Context): Uri = Uri.parse("content://${context.packageName}.ring")

  fun entries(context: Context): List<RingEntry> {
    val text = prefs(context).getString("entries", "[]") ?: "[]"
    val array = JSONArray(text)
    return (0 until array.length()).map {
      val o = array.getJSONObject(it)
      RingEntry(o.getString("id"), o.getLong("at"), o.optString("title", ""))
    }
  }

  private fun save(context: Context, list: List<RingEntry>) {
    val array = JSONArray()
    list.forEach { array.put(JSONObject().put("id", it.id).put("at", it.at).put("title", it.title)) }
    prefs(context).edit().putString("entries", array.toString()).commit()
  }

  /** 前の予約をすべて外し、新しい一覧で予約し直す */
  fun replace(context: Context, list: List<RingEntry>): String {
    val manager = context.getSystemService(AlarmManager::class.java)
    val previous = prefs(context).getInt("count", 0)
    for (i in 0 until maxOf(previous, list.size)) {
      manager.cancel(pending(context, i, null))
    }
    save(context, list)
    prefs(context).edit().putInt("count", list.size).commit()
    if (!AlarmScheduler.canScheduleExact(context)) {
      Log.w(TAG, "ring: cannot schedule exact alarms")
      return "no-exact"
    }
    val show = context.packageManager.getLaunchIntentForPackage(context.packageName)?.let {
      PendingIntent.getActivity(context, 1, it, PendingIntent.FLAG_IMMUTABLE)
    }
    list.forEachIndexed { i, e ->
      manager.setAlarmClock(AlarmManager.AlarmClockInfo(e.at, show), pending(context, i, e.id))
      Log.i(TAG, "ring: set ${e.id} at ${e.at}")
    }
    return "ok:${list.size}"
  }

  private fun pending(context: Context, index: Int, id: String?): PendingIntent =
    PendingIntent.getBroadcast(
      context,
      BASE_CODE + index,
      Intent(context, AlarmReceiver::class.java).setAction(AlarmReceiver.ACTION_FIRE).putExtra(EXTRA_FIRING, id),
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

  /** 出来事を溜め、本体に知らせる */
  fun addEvent(context: Context, kind: String, id: String) {
    val p = prefs(context)
    val array = JSONArray(p.getString("events", "[]") ?: "[]")
    array.put(JSONObject().put("kind", kind).put("id", id).put("time", System.currentTimeMillis()))
    p.edit().putString("events", array.toString()).commit()
    Log.i(TAG, "ring: event $kind $id")
    context.contentResolver.notifyChange(uri(context), null)
  }

  fun events(context: Context): String = prefs(context).getString("events", "[]") ?: "[]"

  fun ack(context: Context, count: Int) {
    val p = prefs(context)
    val array = JSONArray(p.getString("events", "[]") ?: "[]")
    val rest = JSONArray()
    for (i in count until array.length()) rest.put(array.get(i))
    p.edit().putString("events", rest.toString()).commit()
  }

  const val EXTRA_FIRING = "firingId"
}

/** :media のプロセスで動く口。本体のプロセスからは ContentResolver.call で呼ぶ */
class RingProvider : ContentProvider() {
  override fun onCreate(): Boolean = true

  override fun call(method: String, arg: String?, extras: Bundle?): Bundle {
    val context = context!!
    val result = try {
      when (method) {
        "replace" -> {
          val array = JSONArray(arg ?: "[]")
          val list = (0 until array.length()).map {
            val o = array.getJSONObject(it)
            RingEntry(o.getString("id"), o.getLong("at"), o.optString("title", ""))
          }
          RingSchedule.replace(context, list)
        }
        "peek" -> RingSchedule.events(context)
        "ack" -> {
          RingSchedule.ack(context, arg?.toIntOrNull() ?: 0)
          "ok"
        }
        "list" -> JSONArray(RingSchedule.entries(context).map { JSONObject().put("id", it.id).put("at", it.at) }).toString()
        else -> "unknown-method"
      }
    } catch (e: Exception) {
      Log.e(TAG, "ring: $method failed", e)
      "error:$e"
    }
    Log.i(TAG, "ring: call $method from pid=${android.os.Binder.getCallingPid()} -> $result")
    return Bundle().apply { putString("result", result) }
  }

  override fun query(uri: Uri, p: Array<out String>?, s: String?, a: Array<out String>?, o: String?): Cursor? = null
  override fun getType(uri: Uri): String? = null
  override fun insert(uri: Uri, values: ContentValues?): Uri? = null
  override fun delete(uri: Uri, s: String?, a: Array<out String>?): Int = 0
  override fun update(uri: Uri, values: ContentValues?, s: String?, a: Array<out String>?): Int = 0
}

/** 本体のプロセスで、:media が出来事を溜めたことを受ける。Rust が JNI で start を呼ぶ */
object RingWatcher {
  @Volatile private var observer: ContentObserver? = null

  @JvmStatic external fun nativeChanged()

  @JvmStatic
  fun start(context: Context) {
    if (observer != null) return
    val next = object : ContentObserver(null) {
      override fun onChange(selfChange: Boolean) {
        Log.i(TAG, "ring: the ring store changed (pid=${android.os.Process.myPid()})")
        runCatching { nativeChanged() }.onFailure { Log.e(TAG, "ring: nativeChanged failed", it) }
      }
    }
    context.contentResolver.registerContentObserver(RingSchedule.uri(context), true, next)
    observer = next
    Log.i(TAG, "ring: watching (pid=${android.os.Process.myPid()})")
  }
}
