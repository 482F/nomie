package net.f482.nomie.backgroundsync

import android.content.Context
import android.util.Log
import java.util.concurrent.Executors
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * 同期の本体 (端末の層) への口。定期の処理とサービスがこれを呼ぶ。
 * 本体はアプリの Rust のライブラリの中の QuickJS で動く (change android-sync-engine)。`NativeSyncEngine` が JNI で呼び、
 * ライブラリを読めないとき (Kotlin の単体テスト) は何もしない `NotConnectedEngine` になる
 */
interface SyncEngine {
  val state: EngineState

  /** 定期の処理から呼ぶ。つないで、追いつくか maxMillis が経つまで同期し、切る */
  suspend fun runOnce(maxMillis: Long): RunResult

  /** 常時のサービスから呼ぶ。止めるまで本体を開いたままにする。結果は終わってから `onResult` に渡す */
  fun startContinuous(onResult: (RunResult) -> Unit = {})

  fun stopContinuous()
}

enum class EngineState(val wire: String) {
  NOT_CONNECTED("not-connected"),
  READY("ready"),
}

/** 1 回の同期の結果。画面に最後の結果として出す (Rust の `RunOutcome::code` と同じ文字列) */
enum class RunResult(val wire: String) {
  /** 本体がまだつながっていないので、何もしなかった */
  NOT_CONNECTED("not-connected"),
  SYNCED("synced"),
  /** 時間の上限で切り上げた */
  TIME_LIMIT("time-limit"),
  /** データのフォルダをまだ作っていない */
  NO_FOLDER("no-folder"),
  /** 端末の包みで開けない (アプリで合言葉を入れると、次から開ける) */
  NEEDS_PASSPHRASE("needs-passphrase"),
  FAILED("failed");

  companion object {
    /** Rust の答え。`failed:<種類>` と知らない答えは FAILED */
    fun of(code: String): RunResult = entries.firstOrNull { it.wire == code } ?: FAILED
  }
}

object NotConnectedEngine : SyncEngine {
  override val state = EngineState.NOT_CONNECTED

  override suspend fun runOnce(maxMillis: Long) = RunResult.NOT_CONNECTED

  override fun startContinuous(onResult: (RunResult) -> Unit) {}

  override fun stopContinuous() {}
}

/** アプリの Rust のライブラリ (`nomie_lib`) の JNI。関数は client-tauri の `src/background.rs` にある */
object NativeSyncEngine : SyncEngine {
  private const val TAG = "nomie-sync"
  override val state = EngineState.READY

  /** 常時の開始と停止は、呼んだ順に 1 本の thread で行う (フォルダを開くのは重い。回線の知らせの thread を止めない) */
  private val continuous = Executors.newSingleThreadExecutor()

  @JvmStatic private external fun nativeInit(context: Context, dataDir: String)

  @JvmStatic private external fun nativeRunOnce(maxMillis: Long): String

  @JvmStatic private external fun nativeStartContinuous(): String

  @JvmStatic private external fun nativeStopContinuous(): String

  /** ライブラリを読み、アプリの context とデータのディレクトリ (Tauri の app_local_data_dir と同じ) を渡す。読めなければ false */
  fun load(context: Context): Boolean =
    try {
      System.loadLibrary("nomie_lib")
      nativeInit(context.applicationContext, context.applicationContext.dataDir.absolutePath)
      true
    } catch (e: UnsatisfiedLinkError) {
      Log.w(TAG, "the native library is not available", e)
      false
    }

  override suspend fun runOnce(maxMillis: Long): RunResult =
    withContext(Dispatchers.IO) {
      Log.i(TAG, "periodic run started")
      val code = nativeRunOnce(maxMillis)
      Log.i(TAG, "periodic run: $code")
      RunResult.of(code)
    }

  override fun startContinuous(onResult: (RunResult) -> Unit) {
    continuous.execute {
      val code = nativeStartContinuous()
      Log.i(TAG, "continuous start: $code")
      onResult(RunResult.of(code))
    }
  }

  override fun stopContinuous() {
    continuous.execute { nativeStopContinuous() }
  }
}

object SyncEngines {
  @Volatile private var engine: SyncEngine? = null

  /** 本体の口。最初の呼び出しで Rust のライブラリを読む (画面の無いプロセスでも、WorkManager・サービス・起動の知らせから呼ばれる) */
  @Synchronized
  fun get(context: Context): SyncEngine =
    engine ?: (if (NativeSyncEngine.load(context)) NativeSyncEngine else NotConnectedEngine).also { engine = it }
}
