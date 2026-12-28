/*
 * タブの一覧の状態 (change tab-shell の Decision 3・6)。タブは id と、そのタブが見ている位置 (router の fullPath) を持つ。
 * 残すのは位置の並びと選んでいるタブの番号だけ (id はページの中だけのもの)
 */

export type TabState = { id: string; path: string }
export type TabList = { tabs: TabState[]; selected: string }

/** 残す形 */
type SavedTabs = { tabs: { path: string }[]; selected: number }

export function newTabId(): string {
  return crypto.randomUUID()
}

/** 一覧のタブ 1 つ */
export function homeTabList(): TabList {
  const id = newTabId()
  return { tabs: [{ id, path: '/' }], selected: id }
}

function isSavedTabs(value: unknown): value is SavedTabs {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const { tabs, selected } = value as Record<string, unknown>
  return (
    Array.isArray(tabs) &&
    tabs.length > 0 &&
    tabs.every(
      (tab: unknown) =>
        typeof tab === 'object' &&
        tab !== null &&
        typeof (tab as { path: unknown }).path === 'string' &&
        (tab as { path: string }).path.startsWith('/')
    ) &&
    typeof selected === 'number' &&
    Number.isInteger(selected) &&
    selected >= 0 &&
    selected < tabs.length
  )
}

/** 残した state から一覧を作る。無い・形が合わなければ、一覧のタブ 1 つ */
export function parseTabList(saved: string | null): TabList {
  if (saved !== null) {
    try {
      const value: unknown = JSON.parse(saved)
      if (isSavedTabs(value)) {
        const tabs = value.tabs.map((tab) => ({
          id: newTabId(),
          path: tab.path,
        }))
        return { tabs, selected: tabs[value.selected]!.id }
      }
    } catch {
      // 読めなければ作り直す
    }
    console.warn('the saved tabs are not in the expected shape')
  }
  return homeTabList()
}

export function serializeTabList(list: TabList): string {
  const saved: SavedTabs = {
    tabs: list.tabs.map((tab) => ({ path: tab.path })),
    selected: Math.max(
      0,
      list.tabs.findIndex((tab) => tab.id === list.selected)
    ),
  }
  return JSON.stringify(saved)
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
