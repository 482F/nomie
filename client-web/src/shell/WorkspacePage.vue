<script setup lang="ts">
import UiButton from '@my/vue/components/button/UiButton.vue'
import type { WorkspaceEntry } from '@nomie/client-core/terminal-channel/connect.ts'
import { computed, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { provideWorkspaceId, useEntries } from '../workspace/use-workspace.ts'
import ScreenHost from './ScreenHost.vue'
import WorkspaceForm from './WorkspaceForm.vue'
import WorkspaceHeader from './WorkspaceHeader.vue'
import {
  findWorkspace,
  isLocalSegment,
  screenLocation,
  segmentOf,
  serverUrlOfSegment,
  type Addressed,
} from './url.ts'

/*
 * ワークスペースの画面の route。URL から登録を探し、見つかったらその識別子を、そうでなければ null を下に渡す
 * (この部品は useWorkspace を呼ばない)。名前だけで見つかっても URL は書き換えない。
 * つながない項目の URL でつないだ後の項目が見つかったら、今の URL に置き換える
 */

const route = useRoute()
const router = useRouter()
const entries = useEntries()

const address = computed(() => ({
  server: String(route.params.server),
  ws: String(route.params.ws),
}))
const found = computed(() => findWorkspace(entries.value, address.value))
provideWorkspaceId(() =>
  found.value.kind === 'found' ? found.value.entry.id : null
)

/** 項目の、同じ画面と query の URL */
function locationOf(entry: Addressed<WorkspaceEntry>) {
  return screenLocation(segmentOf(entry), entry.workspaceName, {
    ui: String(route.params.ui),
    screen: String(route.params.screen),
    query: route.query,
  })
}

// つながない項目の区間 (`~<フォルダの ID>`) で、つないだ後の項目が当たったら、今の URL に置き換える (履歴を増やさない)
watch(
  found,
  (result) => {
    if (
      result.kind === 'found' &&
      !result.entry.local &&
      isLocalSegment(address.value.server)
    ) {
      void router.replace(locationOf(result.entry))
    }
  },
  { immediate: true }
)

/** 候補を選ぶと、その項目の URL (同じ画面と query) に移る */
function choose(entry: Addressed<WorkspaceEntry>) {
  void router.push(locationOf(entry))
}
</script>

<template>
  <main class="workspace" :data-found="found.kind">
    <template v-if="found.kind === 'found'">
      <WorkspaceHeader />
      <ScreenHost />
    </template>
    <section v-else-if="found.kind === 'choose'">
      <p>同じ名前のワークスペースが複数あります</p>
      <ul class="candidates">
        <li v-for="entry in found.entries" :key="entry.id">
          <UiButton
            variant="secondary"
            class="candidate"
            @click="choose(entry)"
          >
            {{ entry.serverUrl }}
          </UiButton>
        </li>
      </ul>
    </section>
    <section v-else-if="isLocalSegment(address.server)" data-local-missing>
      <p>
        このサーバにつながないワークスペースは、この端末にありません
        (外したか、別の端末の URL です)
      </p>
    </section>
    <section v-else>
      <p>このワークスペースは開いていません</p>
      <WorkspaceForm
        mode="open"
        :navigate="false"
        :initial-server-url="serverUrlOfSegment(address.server)"
        :initial-name="address.ws"
      />
    </section>
  </main>
</template>
