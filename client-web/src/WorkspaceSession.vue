<template>
  <div class="session">
    <label>serverUrl: <input type="text" v-model="serverUrl" /></label>
    <label>serverPass: <input type="text" v-model="serverPass" /></label>
    <label>wsName: <input type="text" v-model="wsName" /></label>
    <label>wsPass: <input type="text" v-model="wsPass" /></label>
    <label>connect: <input type="checkbox" v-model="enable" /></label>

    <button
      :disabled="!enable"
      @click="
        async () => {
          state.server = (await c2c?.loginServer()) ?? false
          if (!state.server) {
            enable = false
          }
        }
      "
    >
      loginServer
    </button>

    <button
      :disabled="!state.server"
      @click="
        async () => {
          await c2c?.createWorkspace()
        }
      "
    >
      createWorkspace
    </button>

    <button
      :disabled="!state.server"
      @click="
        async () => {
          state.workspace = (await c2c?.loginWorkspace()) ?? false
          if (!state.workspace) {
            enable = false
          }
        }
      "
    >
      loginWorkspace
    </button>

    <div class="ally-ids">
      {{ [...allyIds] }}
    </div>

    <div class="state">
      {{ state }}
    </div>

    <textarea
      v-model="msg"
      :disabled="!enable"
      @keydown.ctrl.enter="
        async () => {
          // tag として保存し、接続中の ally に配布する
          const { plugins } = await nomie
          await plugins.tag.operator.saveTag(msg, 'lightblue')
          messages.push({
            rdt: Date.now(),
            msg,
          })
        }
      "
    >
    </textarea>

    <div v-for="message of messages" :key="JSON.stringify(message)">
      {{ message }}
    </div>
  </div>
</template>

<script setup lang="ts">
import type { WorkspaceName } from '@pinipi/server/type/workspace-name.ts'
import { ref, watch } from 'vue'
import { useC2c } from './c2c-usable'
import { provideNewNomie } from './usable'

const enable = ref(false)

const state = ref({ server: false, workspace: false })

const serverUrl = ref('ws://localhost:25891')
const serverPass = ref('asdf')
const wsName = ref<WorkspaceName>('asdf' as WorkspaceName)
const wsPass = ref('asdf')

// セッションごとに別の端末 (DI スコープ) を作る
const nomie = provideNewNomie()
const messages = ref<{ rdt: number; msg: string }[]>([])

const { c2c, allyIds } = useC2c(
  nomie,
  enable,
  serverUrl,
  serverPass,
  wsName,
  wsPass
)

watch(c2c, (c2c) => {
  if (!c2c) {
    enable.value = false
    return
  }
})
watch(enable, (enable) => {
  if (!enable) {
    state.value.server = false
    state.value.workspace = false
    return
  }
})

const msg = ref('')
</script>

<style scoped>
.session {
  display: flex;
  flex-direction: column;
}
</style>
