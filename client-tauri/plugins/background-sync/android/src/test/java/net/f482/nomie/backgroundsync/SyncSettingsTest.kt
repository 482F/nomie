package net.f482.nomie.backgroundsync

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SyncSettingsTest {
  @Test
  fun 既定は定期で従量制でも同期する() {
    assertEquals(SyncSettings(SyncMode.PERIODIC, unmeteredOnly = false), SyncSettings.DEFAULT)
  }

  @Test
  fun 画面との名前を往復できて知らない名前はnull() {
    for (mode in SyncMode.entries) assertEquals(mode, SyncMode.fromWire(mode.wire))
    assertNull(SyncMode.fromWire("sometimes"))
    assertNull(SyncMode.fromWire(null))
  }

  @Test
  fun オフは定期の予約もサービスも外す() {
    val plan = SyncPlan.of(SyncSettings(SyncMode.OFF, unmeteredOnly = true))
    assertNull(plan.periodic)
    assertFalse(plan.foregroundService)
  }

  @Test
  fun 定期は15分ごとで従量制の設定を条件にしサービスは止める() {
    val metered = SyncPlan.of(SyncSettings(SyncMode.PERIODIC, unmeteredOnly = false))
    assertEquals(SyncPlan.PeriodicPlan(15, requireUnmetered = false), metered.periodic)
    assertFalse(metered.foregroundService)
    val unmetered = SyncPlan.of(SyncSettings(SyncMode.PERIODIC, unmeteredOnly = true))
    assertEquals(SyncPlan.PeriodicPlan(15, requireUnmetered = true), unmetered.periodic)
  }

  @Test
  fun 常時はサービスだけで定期の予約を外す() {
    val plan = SyncPlan.of(SyncSettings(SyncMode.ALWAYS, unmeteredOnly = false))
    assertNull(plan.periodic)
    assertTrue(plan.foregroundService)
  }

  @Test
  fun 常時のサービスを始められないときは従量制の設定を保って定期の予約に切り替える() {
    val plan = SyncPlan.serviceBlocked(SyncSettings(SyncMode.ALWAYS, unmeteredOnly = true))
    assertEquals(SyncPlan.PeriodicPlan(15, requireUnmetered = true), plan.periodic)
    assertFalse(plan.foregroundService)
  }

  @Test
  fun 従量制の回線で止めるのは設定がそうで今が従量制のときだけ() {
    assertTrue(shouldConnect(SyncSettings(SyncMode.ALWAYS, unmeteredOnly = false), metered = true))
    assertTrue(shouldConnect(SyncSettings(SyncMode.ALWAYS, unmeteredOnly = true), metered = false))
    assertFalse(shouldConnect(SyncSettings(SyncMode.ALWAYS, unmeteredOnly = true), metered = true))
  }

  @Test
  fun 通知の本文は止めた理由と本体の状態で変わる() {
    assertEquals("従量制の回線なので同期を止めています", serviceNotificationText(false, EngineState.READY))
    assertEquals("同期の本体がまだつながっていません (開発中)", serviceNotificationText(true, EngineState.NOT_CONNECTED))
    assertEquals("裏で同期しています", serviceNotificationText(true, EngineState.READY))
  }
}
