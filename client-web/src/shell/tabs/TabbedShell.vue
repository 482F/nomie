<script setup lang="ts">
import UiTabBar from '@my/vue/components/tab-bar/UiTabBar.vue'
import { computed, inject, onScopeDispose, shallowRef, watch } from 'vue'
import { backKeyHostKey } from './back-key.ts'
import { useRouter, type RouteLocationNormalizedLoaded } from 'vue-router'
import TabPane from './TabPane.vue'
import {
  loadTabList,
  newTabId,
  saveTabList,
  selectedAfterClose,
  type TabList,
} from './tab-list.ts'

/*
 * タブを持つ外枠 (試作 tab-ui)。画面の中にタブを並べ、タブごとに別のワークスペースや画面を開く。
 * タブの中身はすべて描いたままにし、選んでいないタブは同じ場所に重ねて見えなくする (入力の途中や読み込んだ結果を、タブを替えても失わない)。
 * display: none にしないのは、隠れたタブの寸法が 0 になり、寸法で読み足しと追従を決める timeline が誤るため
 * アプリの router (hash) は選んでいるタブの位置を写すだけにし、最初の位置 (起動時の URL) を最初のタブにする。
 * Ctrl (Mac は Cmd) を押しながらのクリックと中クリックで、link を新しいタブで開く
 */

const appRouter = useRouter()
/** 起動時の URL の位置 (アプリの router の最初の移動を待たずに、hash から読む) */
const initialPath = location.hash.startsWith('#/')
  ? location.hash.slice(1)
  : '/'
const list = shallowRef<TabList>(loadTabList(sessionStorage, initialPath))
/** タブの名前 (位置から作る。まだ移っていないタブは「開いています」) */
const titles = shallowRef<Record<string, string>>({})
/** タブの id → そのタブが戻れるか */
const canGoBack = shallowRef<Record<string, boolean>>({})
/** タブの id → 中身の部品 (閉じる前の確かめに使う) */
const panes = new Map<string, InstanceType<typeof TabPane>>()
function setPane(id: string, pane: unknown) {
  if (pane) {
    panes.set(id, pane as InstanceType<typeof TabPane>)
  } else {
    panes.delete(id)
  }
}

watch(list, (value) => saveTabList(sessionStorage, value))
watch(
  () => list.value.tabs.find((tab) => tab.id === list.value.selected)?.path,
  (path) => {
    if (path !== undefined && path !== appRouter.currentRoute.value.fullPath) {
      void appRouter.replace(path)
    }
  },
  { immediate: true }
)

function titleOf(route: RouteLocationNormalizedLoaded): string {
  if (route.name === 'home') {
    return '一覧'
  }
  const { ws, ui, screen } = route.params
  if (typeof ws === 'string') {
    return `${ws} · ${String(ui)}/${String(screen)}`
  }
  return 'ありません'
}

const barTabs = computed(() =>
  list.value.tabs.map((tab) => {
    const label = titles.value[tab.id] ?? '開いています'
    return {
      id: tab.id,
      label,
      ...(list.value.tabs.length > 1
        ? { closeLabel: `${label} を閉じる` }
        : {}),
    }
  })
)

function onNavigated(
  id: string,
  route: RouteLocationNormalizedLoaded,
  back: boolean
) {
  titles.value = { ...titles.value, [id]: titleOf(route) }
  canGoBack.value = { ...canGoBack.value, [id]: back }
  list.value = {
    ...list.value,
    tabs: list.value.tabs.map((tab) =>
      tab.id === id ? { ...tab, path: route.fullPath } : tab
    ),
  }
}

const backKey = inject(backKeyHostKey, null)
if (backKey) {
  watch(
    () => canGoBack.value[list.value.selected] ?? false,
    (back) =>
      backKey.setCanGoBack(back, () => panes.get(list.value.selected)?.back()),
    { immediate: true }
  )
  onScopeDispose(() => backKey.dispose())
}

function select(id: string) {
  list.value = { ...list.value, selected: id }
}

/** 位置 (fullPath) を新しいタブで開き、そのタブを選ぶ */
function openTab(path: string) {
  const id = newTabId()
  list.value = { tabs: [...list.value.tabs, { id, path }], selected: id }
}

async function close(id: string) {
  const pane = panes.get(id)
  if (pane && !(await pane.leave())) {
    return
  }
  const selected = selectedAfterClose(list.value, id)
  list.value = {
    tabs: list.value.tabs.filter((tab) => tab.id !== id),
    selected,
  }
}

/** タブの中の link (`#/...`) を、Ctrl・Cmd を押しながらのクリックか中クリックで新しいタブに開く */
function openLinkInNewTab(event: MouseEvent) {
  const wantsNewTab =
    event.button === 1 ||
    (event.button === 0 && (event.ctrlKey || event.metaKey))
  if (!wantsNewTab || !(event.target instanceof Element)) {
    return
  }
  const href = event.target.closest('a')?.getAttribute('href')
  if (!href?.startsWith('#/')) {
    return
  }
  event.preventDefault()
  openTab(href.slice(1))
}
</script>

<template>
  <div class="tabbed-shell">
    <UiTabBar
      :tabs="barTabs"
      :model-value="list.selected"
      add-label="タブを足す"
      @update:model-value="select"
      @close="close"
      @add="openTab('/')"
    />
    <div class="tab-panes">
      <div
        v-for="tab in list.tabs"
        :key="tab.id"
        class="tab-pane"
        :class="{ 'tab-pane--hidden': tab.id !== list.selected }"
        :inert="tab.id !== list.selected"
        :data-tab-id="tab.id"
        role="tabpanel"
        @click.capture="openLinkInNewTab"
        @auxclick.capture="openLinkInNewTab"
      >
        <TabPane
          :ref="(pane) => setPane(tab.id, pane)"
          :path="tab.path"
          @navigated="(route, back) => onNavigated(tab.id, route, back)"
        />
      </div>
    </div>
  </div>
</template>

<style scoped>
.tab-panes {
  display: grid;
}
.tab-pane {
  grid-area: 1 / 1;
  min-width: 0;
}
.tab-pane--hidden {
  visibility: hidden;
  pointer-events: none;
}
</style>
