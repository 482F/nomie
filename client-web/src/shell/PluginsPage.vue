<script setup lang="ts">
import { importBlobModule } from '@nomie/client-core/user-plugin/blob-module.ts'
import { RouterLink } from 'vue-router'
import {
  userPluginsAvailable,
  userPluginsEnabled,
} from '../user-plugins/enabled.ts'
import { pageLoadResults, pageShelf } from '../user-plugins/page-state.ts'
import { buildCopy } from '../user-plugins/build/build.ts'
import {
  loadCompileSfc,
  loadEsbuild,
  loadIcons,
} from '../user-plugins/build/esbuild-browser.ts'
import { pageSharedVersions } from '../user-plugins/page-load.ts'
import type { SourceFiles } from '../user-plugins/build/source.ts'
import PluginsPanel from './PluginsPanel.vue'
import { routeNames } from './url.ts'

/* `#/plugins`: 端末のユーザーのプラグイン (Tauri 版は写しの置き場所を持たない) */

/** ソースをビルドする (esbuild-wasm と SFC のコンパイラは、初めてのときにだけ読み込む) */
async function buildSource(files: SourceFiles) {
  const [esbuild, compileSfc] = await Promise.all([
    loadEsbuild(),
    loadCompileSfc(),
  ])
  return await buildCopy({
    files,
    esbuild,
    compileSfc,
    loadIcons,
    builtWith: pageSharedVersions,
  })
}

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
      :build-source="buildSource"
    />
    <p v-else>この版 (アプリ) では、まだユーザーのプラグインを使えません</p>
  </main>
</template>
