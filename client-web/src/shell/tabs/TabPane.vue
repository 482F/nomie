<script setup lang="ts">
import { onScopeDispose, provide } from 'vue'
import {
  RouterLink,
  RouterView,
  type RouteLocationNormalizedLoaded,
} from 'vue-router'
import { askConfirm } from '../confirm.ts'
import { createUnsavedRegistry, unsavedRegistryKey } from '../unsaved.ts'
import { homeLocation } from '../url.ts'
import {
  createTabHistory,
  createTabRouter,
  provideTabRouter,
} from './tab-router.ts'

/*
 * 1 つのタブの中身 (試作 tab-ui)。自分の router を持って provide し、最初の位置に移ってから route の画面を描く。
 * 位置が変わるたびに navigated を出す (一覧の書き込みとタブの名前のため)。
 * 閉じる前の確かめ (未保存の変更など、画面の離れる前の guard) は、外から `leave` を呼んで走らせる
 */

const props = defineProps<{ path: string }>()
const emit = defineEmits<{
  navigated: [route: RouteLocationNormalizedLoaded, canGoBack: boolean]
}>()

const unsaved = createUnsavedRegistry()
provide(unsavedRegistryKey, unsaved.registry)

const history = createTabHistory()
const router = createTabRouter(history)
provideTabRouter(router)
const removeAfterEach = router.afterEach((to, _from, failure) => {
  if (!failure) {
    emit('navigated', to, history.canGoBack())
  }
})
onScopeDispose(removeAfterEach)
router.replace(props.path).catch((error: unknown) => {
  console.warn('failed to open the tab', error)
})

/** 画面の離れる前の guard を走らせ、離れてよければ true (タブを閉じる前に呼ぶ) */
async function leave(): Promise<boolean> {
  const failure = await router.push(homeLocation())
  return failure === undefined || router.currentRoute.value.name === 'home'
}
/** タブの中で前の位置に戻る (Android の戻るキー) */
function back() {
  router.back()
}

/** タブの中で位置に移る (素の `#/` の link) */
function go(path: string) {
  router.push(path).catch((error: unknown) => {
    console.warn('failed to move in the tab', error)
  })
}
/** 保存していない編集があるか (アプリを終える前の確かめ) */
const isDirty = unsaved.isDirty
/** 保存していない編集を捨ててよいかを、移らずに聞く。すべて良ければ true */
function confirmDiscard(): Promise<boolean> {
  return unsaved.confirmDiscard(askConfirm)
}
defineExpose({ leave, back, go, isDirty, confirmDiscard })
</script>

<template>
  <nav class="shell-nav">
    <RouterLink :to="homeLocation()">ワークスペースの一覧</RouterLink>
  </nav>
  <RouterView />
</template>
