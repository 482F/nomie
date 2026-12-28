package net.f482.nomie.backgroundsync

import org.junit.Assert.assertEquals
import org.junit.Test

/** Rust の答え (`RunOutcome::code`) の読み方 */
class RunResultTest {
  @Test
  fun readsTheRustAnswers() {
    assertEquals(RunResult.SYNCED, RunResult.of("synced"))
    assertEquals(RunResult.TIME_LIMIT, RunResult.of("time-limit"))
    assertEquals(RunResult.NO_FOLDER, RunResult.of("no-folder"))
    assertEquals(RunResult.NEEDS_PASSPHRASE, RunResult.of("needs-passphrase"))
  }

  @Test
  fun failuresAndUnknownAnswersAreFailed() {
    assertEquals(RunResult.FAILED, RunResult.of("failed:in-use"))
    assertEquals(RunResult.FAILED, RunResult.of("something-new"))
  }
}
