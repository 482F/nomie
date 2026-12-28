<script setup lang="ts">
import type { ConnectedTerminal } from '@nomie/client-core/terminal-channel/connect.ts'
import { RouterLink, RouterView } from 'vue-router'
import { provideTerminal } from '../workspace/use-workspace.ts'
import RingingBanner from './RingingBanner.vue'
import { provideSecretReset, type SecretReset } from './secret-store.ts'
import TabbedShell from './tabs/TabbedShell.vue'
import { homeLocation } from './url.ts'

/* つないだ端末の層を部品の木に渡し、route の画面を描く。tabbed なら画面の中にタブを持つ (試作 tab-ui) */

const props = defineProps<{
  terminal: ConnectedTerminal
  resetSecret: SecretReset | null
  tabbed: boolean
}>()
provideTerminal(props.terminal)
provideSecretReset(props.resetSecret)
</script>

<template>
  <RingingBanner />
  <TabbedShell v-if="tabbed" />
  <template v-else>
    <nav class="shell-nav">
      <RouterLink :to="homeLocation()">ワークスペースの一覧</RouterLink>
    </nav>
    <RouterView />
  </template>
</template>
