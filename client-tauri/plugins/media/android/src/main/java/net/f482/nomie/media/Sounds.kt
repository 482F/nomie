package net.f482.nomie.media

import android.content.Context
import java.io.File

/**
 * 鳴らす音のファイル。アプリの非公開の場所 (バックアップの外の noBackupFilesDir) に置く。
 * 鳴るときは WebView も本体も動いていないので、暗号化した中身の DB ではなく、設定したときに写したこれを読む
 * (media-alarm-research.md の「鳴らす mp3 の置き場所」の案 1)
 */
object Sounds {
  private val NAME = Regex("^[A-Za-z0-9._-]{1,100}$")

  fun dir(context: Context): File = File(context.noBackupFilesDir, "media-sounds").apply { mkdirs() }

  fun file(context: Context, name: String): File {
    require(NAME.matches(name) && name != "." && name != "..") { "音の名前に使えない文字があります: $name" }
    return File(dir(context), name)
  }
}
