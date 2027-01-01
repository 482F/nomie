<script setup lang="ts">
import UiMarkdown from '@my/vue/components/markdown/UiMarkdown.vue'
import { isTauri } from '@tauri-apps/api/core'

/*
 * message の本文 (timeline の各件と 1 件の画面の閲覧)。Markdown として描く (書き方・リンク・画像の扱いは vueutil の render-markdown.ts)。
 * リンクは web 版では新しいタブで開く。Tauri 版は既定のブラウザで開く口がまだ無く、webview が開いた先で nomie の画面を置き換えうるので、
 * 押しても何もしない (title に先の URL が出る)。開く口を足すまでの形 (change markdown-render の design の Decision 3)
 */
defineProps<{ text: string }>()
const openLink = isTauri() ? () => {} : undefined
</script>

<template>
  <UiMarkdown class="text" :source="text" :open-link="openLink" />
</template>
