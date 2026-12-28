<script setup lang="ts">
import type { ConnectedTerminal } from '@nomie/client-core/terminal-channel/connect.ts'
import { RouterLink, RouterView } from 'vue-router'
import { provideTerminal } from '../workspace/use-workspace.ts'
import RingingBanner from './RingingBanner.vue'
import { provideSecretReset, type SecretReset } from './secret-store.ts'
import { homeLocation } from './url.ts'

/* つないだ端末の層を部品の木に渡し、route の画面を描く */

const props = defineProps<{
  terminal: ConnectedTerminal
  resetSecret: SecretReset | null
}>()
provideTerminal(props.terminal)
provideSecretReset(props.resetSecret)
</script>

<template>
  <nav class="shell-nav">
    <RouterLink :to="homeLocation()">ワークスペースの一覧</RouterLink>
  </nav>
  <RingingBanner />
  <RouterView />
</template>
