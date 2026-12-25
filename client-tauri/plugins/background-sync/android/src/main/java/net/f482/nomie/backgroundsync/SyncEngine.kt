package net.f482.nomie.backgroundsync

/**
 * 同期の本体 (端末の層) への口。定期の処理とサービスがこれを呼ぶ。
 * 本体をどこで動かすか (WebView の外のどこか) が決まっていないので、今は何もしない `NotConnectedEngine` だけがある。
 * 本体の置き場所が決まったら、それを呼ぶ実装を `SyncEngines.current` に入れる
 */
interface SyncEngine {
  val state: EngineState

  /** 定期の処理から呼ぶ。つないで、追いつくか maxMillis が経つまで同期し、切る */
  suspend fun runOnce(maxMillis: Long): RunResult

  /** 常時のサービスから呼ぶ。止めるまでつなぎ続ける */
  fun startContinuous()

  fun stopContinuous()
}

enum class EngineState(val wire: String) {
  NOT_CONNECTED("not-connected"),
  READY("ready"),
}

/** 1 回の同期の結果。画面に最後の結果として出す */
enum class RunResult(val wire: String) {
  /** 本体がまだつながっていないので、何もしなかった */
  NOT_CONNECTED("not-connected"),
  SYNCED("synced"),
  FAILED("failed"),
}

object NotConnectedEngine : SyncEngine {
  override val state = EngineState.NOT_CONNECTED

  override suspend fun runOnce(maxMillis: Long) = RunResult.NOT_CONNECTED

  override fun startContinuous() {}

  override fun stopContinuous() {}
}

object SyncEngines {
  @Volatile var current: SyncEngine = NotConnectedEngine
}
