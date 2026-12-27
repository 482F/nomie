/*
 * タブの一覧の状態 (試作 tab-ui)。タブは id と、そのタブが見ている位置 (router の fullPath) を持つ。
 * 一覧と選んでいるタブは sessionStorage に書く (ウィンドウを読み込み直しても残り、ウィンドウを閉じると消える。
 * ウィンドウごとに別なので、PC 版で画面のウィンドウを 2 つ開いても互いのタブを上書きしない)
 */

export type TabState = { id: string; path: string }
export type TabList = { tabs: TabState[]; selected: string }

const storageKey = 'nomie:tabs'

function isTabList(value: unknown): value is TabList {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const { tabs, selected } = value as Record<string, unknown>
  return (
    typeof selected === 'string' &&
    Array.isArray(tabs) &&
    tabs.length > 0 &&
    tabs.every(
      (tab: unknown) =>
        typeof tab === 'object' &&
        tab !== null &&
        typeof (tab as TabState).id === 'string' &&
        typeof (tab as TabState).path === 'string'
    ) &&
    tabs.some((tab: TabState) => tab.id === selected)
  )
}

export function newTabId(): string {
  return crypto.randomUUID()
}

/** 書いておいた一覧を読む。無い・読めなければ、最初の位置のタブ 1 つ */
export function loadTabList(storage: Storage, initialPath: string): TabList {
  try {
    const value: unknown = JSON.parse(storage.getItem(storageKey) ?? 'null')
    if (isTabList(value)) {
      return value
    }
  } catch {
    // 読めなければ作り直す
  }
  const id = newTabId()
  return { tabs: [{ id, path: initialPath }], selected: id }
}

export function saveTabList(storage: Storage, list: TabList) {
  storage.setItem(storageKey, JSON.stringify(list))
}

/** タブを閉じた後に選ぶタブ (閉じたのが選んでいるタブなら右隣、無ければ左隣) */
export function selectedAfterClose(list: TabList, closed: string): string {
  if (list.selected !== closed) {
    return list.selected
  }
  const index = list.tabs.findIndex((tab) => tab.id === closed)
  const next = list.tabs[index + 1] ?? list.tabs[index - 1]
  return next?.id ?? list.selected
}
