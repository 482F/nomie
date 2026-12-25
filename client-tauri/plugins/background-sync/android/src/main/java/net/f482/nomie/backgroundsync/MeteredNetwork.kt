package net.f482.nomie.backgroundsync

import android.content.Context
import android.net.ConnectivityManager

object MeteredNetwork {
  /** 今の回線が従量制か (モバイル回線や、OS で従量制にした Wi-Fi)。回線が無いときも従量制として扱う (取り寄せを始めない側) */
  fun isMetered(context: Context): Boolean {
    val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
    return cm.activeNetwork == null || cm.isActiveNetworkMetered
  }
}
