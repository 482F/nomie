package net.f482.nomie.media

import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.content.ContextCompat
import java.text.DateFormat
import java.util.Date

/** 鳴っている間、ロック画面の上に出す画面。止めるボタンだけ */
class AlarmActivity : Activity() {
  private val finisher = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) = finish()
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    if (Build.VERSION.SDK_INT >= 27) {
      setShowWhenLocked(true)
      setTurnScreenOn(true)
    } else {
      @Suppress("DEPRECATION")
      window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON)
    }
    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    val layout = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER
    }
    layout.addView(TextView(this).apply {
      text = DateFormat.getTimeInstance(DateFormat.SHORT).format(Date())
      textSize = 48f
      gravity = Gravity.CENTER
    })
    layout.addView(TextView(this).apply {
      text = "nomie のアラーム"
      textSize = 20f
      gravity = Gravity.CENTER
    })
    layout.addView(Button(this).apply {
      text = "止める"
      contentDescription = "alarm-stop"
      setOnClickListener {
        AlarmService.stop(this@AlarmActivity)
        finish()
      }
    })
    setContentView(layout)
    ContextCompat.registerReceiver(this, finisher, IntentFilter(ACTION_FINISH), ContextCompat.RECEIVER_NOT_EXPORTED)
  }

  override fun onDestroy() {
    unregisterReceiver(finisher)
    super.onDestroy()
  }

  companion object {
    const val ACTION_FINISH = "net.f482.nomie.media.FINISH_ALARM_SCREEN"
  }
}
