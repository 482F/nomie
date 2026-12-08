<template>
  <div class="main"></div>
</template>

<script setup lang="ts">
import { tagPluginDef } from '@nomie/client-core/plugin/builtin/tag/index.ts'
import { terminal } from './terminal.ts'

// 動作確認: 画面の側の端末の層でワークスペースを開き、operator を呼んで core で読む (接続していなくても使える)。ui-shell で置き換える
terminal
  .then(async (terminal) => {
    const { plugins } = await terminal.open(
      {
        server: { url: 'ws://localhost:25891', pass: 'asdf' },
        workspace: { name: 'sample', pass: 'sample' },
      },
      { tag: tagPluginDef }
    )
    await plugins.tag.operator.saveTag('tagSample', 'lightblue')
    console.log('tagSample', await plugins.tag.core.getTagByName('tagSample'))
  })
  .catch((e: unknown) => console.error(e))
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
