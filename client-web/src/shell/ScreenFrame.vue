<script setup lang="ts">
import type { WorkspaceHandle } from '@nomie/client-core/terminal-channel/connect.ts'
import { computed, type Component } from 'vue'
import type { UiPlugin } from '../ui/define-ui.ts'
import { useWorkspace } from '../workspace/use-workspace.ts'

/*
 * UI プラグインの画面の枠。今のワークスペースがその UI プラグインの定義の組を読み込んでいれば画面の部品を描き、
 * 読み込んでいなければ「この画面は、このワークスペースでは使えません」を出す。開けなかった項目では何も描かない (外枠のヘッダが理由を出す)。
 * 画面の部品はハンドルごとに付け直す (前のワークスペースの画面の状態 (範囲・スクロール・本文) を持ち越さない)
 */

const props = defineProps<{ plugin: UiPlugin; component: Component }>()

// 枠は UI プラグインの名前で付け直される (ScreenHost の key) ので、定義の組は setup の時点のものでよい
const workspace = useWorkspace(props.plugin.plugins)

/** ハンドルごとの番号 (ハンドルは部品の key にできないので、番号を振る) */
const handleKeys = new WeakMap<WorkspaceHandle, number>()
let nextKey = 0
const screenKey = computed(() => {
  const current = workspace.value
  if (current.status !== 'ready') {
    return -1
  }
  let key = handleKeys.get(current.handle)
  if (key === undefined) {
    key = nextKey++
    handleKeys.set(current.handle, key)
  }
  return key
})
</script>

<template>
  <component
    :is="props.component"
    v-if="workspace.status === 'ready'"
    :key="screenKey"
  />
  <p v-else-if="workspace.status === 'unavailable'" class="screen-unavailable">
    この画面は、このワークスペースでは使えません
  </p>
</template>
