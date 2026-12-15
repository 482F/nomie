<template>
  <div class="main">
    <TagSample v-if="sampleId !== null" />
  </div>
</template>

<script setup lang="ts">
import { TerminalClosedError } from '@nomie/client-core/errors.ts'
import { workspaceKey } from '@nomie/client-core/workspace-key.ts'
import { ref } from 'vue'
import TagSample from './TagSample.vue'
import { sample, sampleDefs } from './sample.ts'
import { provideWorkspaceId, useTerminal } from './workspace/use-workspace.ts'

// 動作確認: 見本のワークスペースを探すか開いて、その識別子を部品の木に渡す。ui-shell で置き換える
const terminal = useTerminal()
const sampleId = ref<string | null>(null)
provideWorkspaceId(sampleId)

terminal.addEventListener('closed', () => {
  console.info('the terminal was closed (another tab took it over)')
})

/**
 * 見本のワークスペースの識別子。一覧に同じワークスペースの項目があればそれを使い (再読み込みの後は登録済み)、無ければ開く。
 * 開けなかった項目なら、理由をコンソールに出して null を返す
 */
async function findOrOpenSample() {
  const key = workspaceKey(sample.server.url, sample.workspace.name)
  const entry = terminal
    .list()
    .find((e) => workspaceKey(e.serverUrl, e.workspaceName) === key)
  if (entry?.status === 'failed') {
    console.warn('the sample workspace could not be opened', entry.reason)
    return null
  }
  if (entry) {
    return entry.id
  }
  const { handle } = await terminal.open(sample, sampleDefs)
  return handle.id
}

findOrOpenSample().then(
  (id) => {
    sampleId.value = id
  },
  (e: unknown) => {
    if (e instanceof TerminalClosedError) {
      console.info('the terminal is closed (another tab took it over)', e)
    } else {
      console.error(e)
    }
  }
)
</script>

<style scoped>
.main {
  height: 100vh;
  width: 100vw;
}
</style>

<style>
#app {
  padding: 0;
  margin: 0;
}
</style>
