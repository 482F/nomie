<template>
  <div class="main">
    <!-- <WorkspaceSession /> -->
    <!-- <WorkspaceSession /> -->
  </div>
</template>

<script setup lang="ts">
import { useNomie } from './usable';

// import WorkspaceSession from './WorkspaceSession.vue'

// 動作確認: プラグインを読み込んで operator を呼ぶ (接続していなくても使える)
useNomie()
  .then(async ({ plugins }) => {
    await plugins.tag.operator.saveTag('tagSample', 'lightblue')
    console.log(await plugins.tag.core.getTagByName('tagSample'))
  })
  .catch((e: unknown) => console.error(e))
</script>

<style scoped>
.main {
  height: 100vh;
  width: 100vw;

  display: flex;
  > * {
    flex-grow: 1;
    min-width: 0;
  }
}
</style>

<style>
#app {
  padding: 0;
  margin: 0;
}
</style>
