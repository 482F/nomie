<script setup lang="ts">
import UiTabBar from '@my/vue/components/tab-bar/UiTabBar.vue'
import {
  computed,
  inject,
  nextTick,
  onMounted,
  onScopeDispose,
  shallowRef,
  useTemplateRef,
  watch,
} from 'vue'
import type { RouteLocationNormalizedLoaded } from 'vue-router'
import TabPane from './TabPane.vue'
import { backKeyHostKey } from './back-key.ts'
import { quitHostKey } from './quit.ts'
import { tabSessionStoreKey } from './session.ts'
import {
  homeTabList,
  newTabId,
  parseTabList,
  selectedAfterClose,
  serializeTabList,
  type TabList,
} from './tab-list.ts'

/*
 * 画面の中のタブ (change tab-shell)。タブごとに別のワークスペースや画面を開き、同じ端末の層を使う。
 * - タブの中身はすべて描いたままにし、選んでいないタブは同じ場所に重ねて見えなくする (入力の途中や読み込んだ結果を、タブを替えても失わない)。
 *   display: none にしないのは、隠れたタブの寸法が 0 になり、寸法で読み足しと追従を決める timeline が誤るため (Decision 4)
 * - タブの中身はそれぞれ、ウィンドウの残りの高さのスクロールの容器にする (ページ全体はスクロールしない。タブごとの位置を残すため)
 * - タブの一覧は、provide された口で Rust に預け、次の起動に戻す (Decision 6)
 * - Ctrl・Cmd・Shift・Alt を押しながらのクリックと中クリックで、link を新しいタブで開く。素の `#/` の link は、そのタブの中で移す (Decision 2・5)
 */

const store = inject(tabSessionStoreKey, null)
const list = shallowRef<TabList | null>(store ? null : homeTabList())
if (store) {
  store.load().then(
    (saved) => (list.value = parseTabList(saved)),
    (error: unknown) => {
      console.warn('failed to load the saved tabs', error)
      list.value = homeTabList()
    }
  )
}
/** タブの名前 (位置から作る。まだ移っていないタブは「開いています」) */
const titles = shallowRef<Record<string, string>>({})
/** タブの id → そのタブが戻れるか */
const canGoBack = shallowRef<Record<string, boolean>>({})
/** タブの id → 中身の部品 (閉じる前の確かめと、素の link と戻るキーに使う) */
const panes = new Map<string, InstanceType<typeof TabPane>>()
function setPane(id: string, pane: unknown) {
  if (pane) {
    panes.set(id, pane as InstanceType<typeof TabPane>)
  } else {
    panes.delete(id)
  }
}

watch(list, (value) => {
  if (value && store) {
    store.save(serializeTabList(value))
  }
})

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

const barTabs = computed(() => {
  const current = list.value
  if (!current) {
    return []
  }
  return current.tabs.map((tab) => {
    const label = titles.value[tab.id] ?? '開いています'
    return {
      id: tab.id,
      label,
      ...(current.tabs.length > 1 ? { closeLabel: `${label} を閉じる` } : {}),
    }
  })
})

function update(change: (current: TabList) => TabList) {
  if (list.value) {
    list.value = change(list.value)
  }
}

function onNavigated(
  id: string,
  route: RouteLocationNormalizedLoaded,
  back: boolean
) {
  titles.value = { ...titles.value, [id]: titleOf(route) }
  canGoBack.value = { ...canGoBack.value, [id]: back }
  update((current) => ({
    ...current,
    tabs: current.tabs.map((tab) =>
      tab.id === id ? { ...tab, path: route.fullPath } : tab
    ),
  }))
}

const backKey = inject(backKeyHostKey, null)
if (backKey) {
  watch(
    () =>
      list.value ? (canGoBack.value[list.value.selected] ?? false) : false,
    (back) =>
      backKey.setCanGoBack(back, () => {
        if (list.value) {
          panes.get(list.value.selected)?.back()
        }
      }),
    { immediate: true }
  )
  onScopeDispose(() => backKey.dispose())
}

// アプリを終える前の確かめ (PC のトレイの「終了」): 保存していない編集のあるタブを 1 つずつ見せて聞く。移らないので、やめても画面はそのまま
const quitHost = inject(quitHostKey, null)
if (quitHost) {
  quitHost.setConfirmer({
    async confirm(reveal) {
      const dirty = (list.value?.tabs ?? []).filter((tab) =>
        panes.get(tab.id)?.isDirty()
      )
      if (dirty.length === 0) {
        return true
      }
      reveal()
      for (const tab of dirty) {
        select(tab.id)
        await nextTick()
        if (!((await panes.get(tab.id)?.confirmDiscard()) ?? true)) {
          return false
        }
      }
      return true
    },
    cancelled() {
      if (list.value && store) {
        store.save(serializeTabList(list.value))
      }
    },
  })
  onScopeDispose(() => quitHost.setConfirmer(null))
}
function select(id: string) {
  update((current) => ({ ...current, selected: id }))
}

/** 位置 (fullPath) を新しいタブで開き、そのタブを選ぶ */
function openTab(path: string) {
  const id = newTabId()
  update((current) => ({ tabs: [...current.tabs, { id, path }], selected: id }))
}

async function close(id: string) {
  // 見えていないタブの変更を、中身を見せずに捨てるか聞かないよう、先に選んで見せる
  select(id)
  await nextTick()
  const pane = panes.get(id)
  if (pane && !(await pane.leave())) {
    return
  }
  update((current) => ({
    tabs: current.tabs.filter((tab) => tab.id !== id),
    selected: selectedAfterClose(current, id),
  }))
}

function linkHref(event: MouseEvent): string | null {
  if (!(event.target instanceof Element)) {
    return null
  }
  const href = event.target.closest('a')?.getAttribute('href')
  return href?.startsWith('#/') ? href : null
}

/** 修飾キーか中クリックで、タブの中の link (`#/...`) を新しいタブに開く (capture。RouterLink はこれらのクリックを受けない) */
function openLinkInNewTab(event: MouseEvent) {
  const modified =
    event.ctrlKey || event.metaKey || event.shiftKey || event.altKey
  const wantsNewTab = event.button === 1 || (event.button === 0 && modified)
  const href = wantsNewTab ? linkHref(event) : null
  if (href === null) {
    return
  }
  event.preventDefault()
  openTab(href.slice(1))
}

/** 素の `#/` の link (RouterLink でない) を、そのタブの中で移す (バブル。RouterLink が受けたクリックは既定の動きが止められている) */
function movePlainLink(id: string, event: MouseEvent) {
  if (event.defaultPrevented || event.button !== 0) {
    return
  }
  const href = linkHref(event)
  if (href === null) {
    return
  }
  event.preventDefault()
  panes.get(id)?.go(href.slice(1))
}

/** タブの中身を、ウィンドウの残りの高さにする */
const panesElement = useTemplateRef<HTMLElement>('panesElement')
const panesTop = shallowRef(0)
function measure() {
  const element = panesElement.value
  if (element) {
    panesTop.value = element.getBoundingClientRect().top + window.scrollY
  }
}
let observer: ResizeObserver | null = null
onMounted(() => {
  measure()
  if (typeof ResizeObserver === 'function') {
    observer = new ResizeObserver(measure)
    observer.observe(document.body)
  }
})
onScopeDispose(() => observer?.disconnect())
</script>

<template>
  <div class="tabbed-shell" :data-tabs="list ? 'ready' : 'loading'">
    <p v-if="!list">タブを戻しています</p>
    <template v-else>
      <UiTabBar
        :tabs="barTabs"
        :model-value="list.selected"
        add-label="タブを足す"
        @update:model-value="select"
        @close="close"
        @add="openTab('/')"
      />
      <div
        ref="panesElement"
        class="tab-panes"
        :style="{ height: `calc(100dvh - ${panesTop}px)` }"
      >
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
          @click="(event: MouseEvent) => movePlainLink(tab.id, event)"
        >
          <TabPane
            :ref="(pane) => setPane(tab.id, pane)"
            :path="tab.path"
            @navigated="(route, back) => onNavigated(tab.id, route, back)"
          />
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.tab-panes {
  display: grid;
  min-height: 0;
}
.tab-pane {
  grid-area: 1 / 1;
  min-width: 0;
  min-height: 0;
  overflow: auto;
}
.tab-pane--hidden {
  visibility: hidden;
  pointer-events: none;
}
</style>
