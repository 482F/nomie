<script setup lang="ts">
import UiButton from '@my/vue/components/button/UiButton.vue'
import { shallowRef } from 'vue'
import { useTerminal } from '../workspace/use-workspace.ts'
import { ringingKey, useRinging } from './use-ringing.ts'

/*
 * 鳴っている予約 (タイマーやアラーム) と、止めるボタン。音を鳴らせなかったときと、通知の許可がまだのときは、その旨を出す
 */

const ringing = useRinging(useTerminal())
const permission = shallowRef(
  typeof Notification === 'undefined' ? 'denied' : Notification.permission
)

async function allowNotifications() {
  permission.value = await Notification.requestPermission()
}
</script>

<template>
  <section
    v-if="ringing.items.value.length > 0"
    class="ringing-banner"
    role="alert"
  >
    <p v-if="ringing.soundBlocked.value" class="sound-blocked">
      音を鳴らせませんでした。ページを一度押すと、次から鳴らせます
    </p>
    <ul>
      <li v-for="item in ringing.items.value" :key="ringingKey(item)">
        <span class="ringing-title">{{ item.firing.title }}</span>
        <span v-if="item.firing.body" class="ringing-body">{{
          item.firing.body
        }}</span>
        <UiButton class="stop-ringing" @click="ringing.stop(item)"
          >止める</UiButton
        >
      </li>
    </ul>
    <UiButton
      v-if="permission === 'default'"
      variant="secondary"
      class="allow-notifications"
      @click="allowNotifications"
      >通知を許可する</UiButton
    >
  </section>
</template>

<style scoped>
.ringing-banner {
  padding: 0.5em 1em;
  border: 1px solid #d48a3b;
  background: #fff6ec;
}
.ringing-banner li {
  display: flex;
  gap: 1em;
  align-items: center;
}
.ringing-title {
  font-weight: bold;
}
</style>
