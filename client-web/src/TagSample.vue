<template>
  <div></div>
</template>

<script setup lang="ts">
import { watch } from 'vue'
import { sampleDefs } from './sample.ts'
import { useWorkspace } from './workspace/use-workspace.ts'

// 動作確認: 今のワークスペースで tag の operator を呼び、core で読んでコンソールに出す (接続していなくても使える)。ui-shell で置き換える
const workspace = useWorkspace(sampleDefs)
let done = false

watch(
  workspace,
  (state) => {
    if (done) {
      return
    }
    if (state.status === 'unavailable') {
      done = true
      console.error('the tag plugin is not loaded in the sample workspace')
      return
    }
    if (state.status !== 'ready') {
      return
    }
    done = true
    const { tag } = state.plugins
    tag.operator
      .saveTag('tagSample', 'lightblue')
      .then(() => tag.core.getTagByName('tagSample'))
      .then(
        (found) => console.log('tagSample', found),
        (e: unknown) => console.error(e)
      )
  },
  { immediate: true }
)
</script>
