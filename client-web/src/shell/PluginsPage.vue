<script setup lang="ts">
import { importBlobModule } from '@nomie/client-core/user-plugin/blob-module.ts'
import { RouterLink } from 'vue-router'
import {
  userPluginsAvailable,
  userPluginsEnabled,
} from '../user-plugins/enabled.ts'
import { pageLoadResults, pageShelf } from '../user-plugins/page-state.ts'
import PluginsPanel from './PluginsPanel.vue'
import { routeNames } from './url.ts'

/* `#/plugins`: 端末のユーザーのプラグイン (Tauri 版は写しの置き場所を持たない) */

function reload() {
  window.location.reload()
}
</script>

<template>
  <main class="plugins">
    <p>
      <RouterLink :to="{ name: routeNames.home }">ワークスペース</RouterLink>
    </p>
    <h1>プラグイン</h1>
    <PluginsPanel
      v-if="userPluginsAvailable()"
      :shelf="pageShelf()"
      :import-module="importBlobModule"
      :loaded="userPluginsEnabled()"
      :page-results="pageLoadResults()"
      :reload="reload"
    />
    <p v-else>この版 (アプリ) では、まだユーザーのプラグインを使えません</p>
  </main>
</template>
