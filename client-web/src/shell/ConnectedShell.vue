<script setup lang="ts">
import type { ConnectedTerminal } from '@nomie/client-core/terminal-channel/connect.ts'
import { RouterLink, RouterView } from 'vue-router'
import { provideTerminal } from '../workspace/use-workspace.ts'
import { homeLocation } from './url.ts'

/* つないだ端末の層を部品の木に渡し、route の画面を描く */

const props = defineProps<{ terminal: ConnectedTerminal }>()
provideTerminal(props.terminal)
</script>

<template>
  <nav class="shell-nav">
    <RouterLink :to="homeLocation()">ワークスペースの一覧</RouterLink>
  </nav>
  <RouterView />
</template>
