<template>
  <div class="main"></div>
</template>

<script setup lang="ts">
import {
  TerminalClosedError,
  TerminalSetupFailedError,
} from '@nomie/client-core/errors.ts'
import { tagPluginDef } from '@nomie/client-core/plugin/builtin/tag/index.ts'
import type { ConnectedTerminal } from '@nomie/client-core/terminal-channel/connect.ts'
import { workspaceKey } from '@nomie/client-core/workspace-key.ts'
import { terminal } from './terminal.ts'

// 動作確認: 画面の側の端末の層でワークスペースを開き、operator を呼んで core で読む (接続していなくても使える)。ui-shell で置き換える
const sample = {
  server: { url: 'ws://localhost:25891', pass: 'asdf' },
  workspace: { name: 'sample', pass: 'sample' },
}
const sampleDefs = { tag: tagPluginDef }

/**
 * 見本のワークスペースの公開面。一覧に同じワークスペースの開いた項目があればそれを使い (再読み込みの後は登録済み)、無ければ開く。
 * 開けなかった項目なら、理由をコンソールに出して null を返す
 */
async function sampleWorkspace(terminal: ConnectedTerminal) {
  const key = workspaceKey(sample.server.url, sample.workspace.name)
  const entry = terminal
    .list()
    .find((e) => workspaceKey(e.serverUrl, e.workspaceName) === key)
  if (entry?.status === 'failed') {
    console.warn('the sample workspace could not be opened', entry.reason)
    return null
  }
  if (entry?.status === 'opened') {
    const selected = entry.handle.select(sampleDefs)
    if (!selected) {
      throw new Error('the tag plugin is not loaded in the sample workspace')
    }
    return selected
  }
  return terminal.open(sample, sampleDefs)
}

terminal
  .then(async (terminal) => {
    terminal.addEventListener('closed', () => {
      console.info('the terminal was closed (another tab took it over)')
    })
    const workspace = await sampleWorkspace(terminal)
    if (!workspace) {
      return
    }
    const { tag } = workspace.plugins
    await tag.operator.saveTag('tagSample', 'lightblue')
    console.log('tagSample', await tag.core.getTagByName('tagSample'))
  })
  .catch((e: unknown) => {
    if (e instanceof TerminalClosedError) {
      console.info('the terminal is closed (another tab took it over)', e)
    } else if (e instanceof TerminalSetupFailedError) {
      console.error('failed to set up the terminal', e.reason)
    } else {
      console.error(e)
    }
  })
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
