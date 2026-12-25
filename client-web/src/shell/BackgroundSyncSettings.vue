<script setup lang="ts">
import UiButton from '@my/vue/components/button/UiButton.vue'
import UiCheckbox from '@my/vue/components/checkbox/UiCheckbox.vue'
import UiRadioGroup from '@my/vue/components/radio-group/UiRadioGroup.vue'
import { computed } from 'vue'
import type { BackgroundSyncMode } from './background-sync.ts'
import { backgroundSyncModeOptions, backgroundSyncRunLabel } from './labels.ts'
import { useBackgroundSync } from './use-background-sync.ts'

/* Android 版だけ: アプリを閉じている間の同期の設定。ほかの版では何も描かない */

const sync = useBackgroundSync()

const mode = computed({
  get: () => sync.state.value?.mode ?? 'periodic',
  set: (value: BackgroundSyncMode) => void sync.setMode(value),
})
const unmeteredOnly = computed({
  get: () => sync.state.value?.unmeteredOnly ?? false,
  set: (value: boolean) => void sync.setUnmeteredOnly(value),
})
const lastRun = computed(() => {
  const last = sync.state.value?.lastRun
  if (last == null) return null
  return `${new Date(last.at).toLocaleString()} (${backgroundSyncRunLabel[last.result]})`
})
</script>

<template>
  <section
    v-if="sync.available.value && sync.state.value"
    class="background-sync"
  >
    <h2>アプリを閉じている間の同期</h2>
    <UiRadioGroup
      v-model="mode"
      label="同期の仕方"
      :options="backgroundSyncModeOptions"
      :disabled="sync.busy.value"
    />
    <UiCheckbox
      v-model="unmeteredOnly"
      label="従量制の回線 (モバイル回線など) では同期しない"
      :disabled="sync.busy.value"
    />
    <template v-if="sync.state.value.mode === 'always'">
      <p v-if="!sync.state.value.batteryOptimizationIgnored">
        電池の最適化から外さないと、省電力の間は同期が止まります
        <UiButton
          :disabled="sync.busy.value"
          @click="sync.requestBatteryExemption()"
        >
          電池の最適化から外す
        </UiButton>
      </p>
      <p v-if="!sync.state.value.notificationsAllowed">
        通知を許可しないと、同期していることを示す通知が出ません
        (同期は続きます)
        <UiButton
          :disabled="sync.busy.value"
          @click="sync.requestNotificationPermission()"
        >
          通知を許可する
        </UiButton>
      </p>
    </template>
    <p
      v-if="sync.state.value.engine === 'not-connected'"
      class="background-sync__note"
    >
      同期の本体はまだつながっていないので、今は予定と通知だけが動きます
      (開発中)
    </p>
    <p v-if="lastRun !== null" class="background-sync__note">
      最後に裏で動いた時刻: {{ lastRun }}
    </p>
    <p v-if="sync.error.value !== null" role="alert">
      設定を変えられませんでした: {{ sync.error.value }}
    </p>
  </section>
</template>

<style scoped>
.background-sync {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.5em;
}
.background-sync__note {
  font-size: 0.85em;
  opacity: 0.75;
}
</style>
