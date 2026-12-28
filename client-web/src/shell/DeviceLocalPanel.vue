<script setup lang="ts">
import UiButton from '@my/vue/components/button/UiButton.vue'
import UiConfirmDialog from '@my/vue/components/confirm-dialog/UiConfirmDialog.vue'
import type { WorkspaceHandle } from '@nomie/client-core/terminal-channel/connect.ts'
import { shallowRef } from 'vue'
import { useDeviceLocal } from './use-device-local.ts'

/*
 * 「この端末だけの設定」: プラグインがこの端末だけに持つ設定の、鍵・理由・今の値の大きさと、鍵ごとに消すボタン。
 * 値そのものは出さない
 */

const props = defineProps<{ handle: WorkspaceHandle }>()
const emit = defineEmits<{ close: [] }>()
const local = useDeviceLocal(props.handle)
/** 消すのを確かめている鍵 */
const confirming = shallowRef<{ plugin: string; key: string } | null>(null)
const busy = shallowRef(false)

async function confirmClear() {
  const target = confirming.value
  if (!target) {
    return
  }
  busy.value = true
  try {
    await local.clear(target.plugin, target.key)
  } finally {
    busy.value = false
    confirming.value = null
  }
}
</script>

<template>
  <section class="device-local-panel" aria-label="この端末だけの設定">
    <h2>この端末だけの設定</h2>
    <p>
      プラグインが、この端末だけに持つ設定です。ほかの端末には送りません。消すと、そのプラグインのこの端末での設定は初めの状態に戻ります
    </p>
    <p v-if="local.error.value" class="device-local-error">
      {{ local.error.value }}
    </p>
    <p v-if="local.groups.value === null">読んでいます</p>
    <p v-else-if="local.groups.value.length <= 0" class="device-local-empty">
      この端末だけに持つ設定を宣言したプラグインはありません
    </p>
    <section
      v-for="group in local.groups.value ?? []"
      :key="group.plugin"
      class="device-local-plugin"
    >
      <h3>
        {{ group.plugin }}
        <span class="device-local-total">合計 {{ group.bytes }} バイト</span>
      </h3>
      <ul>
        <li
          v-for="entry in group.entries"
          :key="entry.key"
          class="device-local-entry"
          :data-key="entry.key"
        >
          <span class="device-local-key">{{ entry.key }}</span>
          <span class="device-local-reason">{{ entry.reason }}</span>
          <span class="device-local-bytes">{{
            entry.bytes === null ? '値なし' : `${entry.bytes} バイト`
          }}</span>
          <UiButton
            variant="secondary"
            class="clear-device-local"
            :disabled="entry.bytes === null"
            @click="confirming = { plugin: entry.plugin, key: entry.key }"
          >
            消す
          </UiButton>
        </li>
      </ul>
    </section>
    <UiConfirmDialog
      v-if="confirming"
      aria-label="この端末だけの設定を消す"
      confirm-label="消す"
      :busy="busy"
      @confirm="confirmClear"
      @cancel="confirming = null"
    >
      {{ confirming.plugin }} の {{ confirming.key }} を、この端末から消します
    </UiConfirmDialog>
    <UiButton
      variant="secondary"
      class="close-device-local"
      @click="emit('close')"
    >
      閉じる
    </UiButton>
  </section>
</template>

<style scoped>
.device-local-panel {
  border: 1px solid #ccc;
  border-radius: 6px;
  padding: 0.5em 1em;
}
.device-local-entry {
  display: flex;
  gap: 1em;
  align-items: center;
}
.device-local-key {
  font-family: monospace;
}
.device-local-total,
.device-local-bytes {
  color: #666;
  font-weight: normal;
}
</style>
