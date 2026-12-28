<script setup lang="ts">
import UiButton from '@my/vue/components/button/UiButton.vue'
import { importBlobModule } from '@nomie/client-core/user-plugin/blob-module.ts'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { RouterLink } from 'vue-router'
import { userPluginsEnabled } from '../user-plugins/enabled.ts'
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
import { reloadPage } from './reload.ts'
import { routeNames } from './url.ts'

/*
 * `#/plugins`: 端末のユーザーのプラグイン。web 版はこの origin の OPFS、Tauri 版は開いたデータのフォルダの置き場所 (change tauri-user-plugins)。
 * 写しを変えたら本体を始め直す: web 版は再読み込み (本体を引き継いで作り直す)、Tauri 版は本体を始め直してから読み直す
 */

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

const tauri = isTauri()

/** 本体を始め直して画面を読み直す。Tauri 版の `safe` は、次の本体と画面が写しを読まない */
async function restart(safe: boolean) {
  if (tauri) {
    await invoke('folder_restart_host', { safe })
  }
  reloadPage()
}

function reload() {
  void restart(false)
}
</script>

<template>
  <main class="plugins">
    <p>
      <RouterLink :to="{ name: routeNames.home }">ワークスペース</RouterLink>
    </p>
    <h1>プラグイン</h1>
    <p v-if="tauri" class="restart-actions">
      <UiButton variant="secondary" @click="restart(false)">
        写しを読んで開き直す
      </UiButton>
      <UiButton variant="secondary" @click="restart(true)">
        写しを読まずに開き直す
      </UiButton>
    </p>
    <PluginsPanel
      :shelf="pageShelf()"
      :import-module="importBlobModule"
      :loaded="userPluginsEnabled()"
      :page-results="pageLoadResults()"
      :reload="reload"
      :build-source="buildSource"
    />
  </main>
</template>
