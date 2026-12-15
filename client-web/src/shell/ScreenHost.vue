<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import NotFoundPage from './NotFoundPage.vue'
import ScreenFrame from './ScreenFrame.vue'
import { uiPlugins } from './ui-plugins.ts'

/*
 * ワークスペースの画面の置き場所。URL の UI プラグインと画面の名前で、登録から部品を選ぶ。登録に無ければ「この画面はありません」。
 * UI プラグインが替わると使う定義の組が替わるので、枠 (ScreenFrame) を UI プラグインの名前で付け直す
 */

const route = useRoute()
const plugin = computed(() => uiPlugins.get(String(route.params.ui)))
const component = computed(() => {
  const screen = String(route.params.screen)
  const components = plugin.value?.components
  // 画面の名前は URL から来るので、Object の prototype の名前 (constructor など) を拾わない
  return components && Object.hasOwn(components, screen)
    ? components[screen]
    : undefined
})
</script>

<template>
  <ScreenFrame
    v-if="plugin && component"
    :key="plugin.name"
    :plugin="plugin"
    :component="component"
  />
  <NotFoundPage v-else />
</template>
