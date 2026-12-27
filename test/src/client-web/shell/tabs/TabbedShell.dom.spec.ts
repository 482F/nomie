import { afterEach, describe, expect, test } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import {
  currentPath,
  mountShell,
  startHost,
  waitUntil,
} from '../../../helper/dom.ts'

/*
 * 画面の中のタブ (試作 tab-ui)。サーバにはつながない (到達できないサーバの登録で、外枠の画面だけを見る)
 */

const unreachableUrl = 'ws://localhost:1'

function entry(name: string) {
  return {
    server: { url: unreachableUrl, pass: 'pass' },
    workspace: { name, pass: 'pass' },
  }
}

function screenPath(ws: string) {
  return `/w/localhost:1/${ws}/chat/timeline`
}

afterEach(() => sessionStorage.clear())

function tabLabels(wrapper: VueWrapper) {
  return wrapper.findAll('[role="tab"]').map((tab) => tab.text())
}

function selectedLabel(wrapper: VueWrapper) {
  return wrapper.find('[role="tab"][aria-selected="true"]').text()
}

/** 見えているタブの中身 (選んでいないタブは display: none) */
function visiblePane(wrapper: VueWrapper) {
  const panes = wrapper
    .findAll('.tab-pane')
    .filter((pane) => (pane.element as HTMLElement).style.display !== 'none')
  expect(panes).toHaveLength(1)
  return panes[0]!
}

function workspaceNames(wrapper: VueWrapper) {
  return wrapper.findAll('.workspace-name').map((name) => name.text())
}

describe('画面の中のタブ', () => {
  test('起動時の URL が最初のタブになり、閉じるボタンは 1 つだけのときは出さない', async () => {
    const host = await startHost({ entries: [entry('ws1')] })
    const { wrapper } = await mountShell(host.terminal, screenPath('ws1'), {
      tabbed: true,
    })
    await waitUntil(() => wrapper.find('.workspace-name').exists())

    expect(tabLabels(wrapper)).toEqual(['ws1 · chat/timeline'])
    expect(wrapper.find('.ui-tab-bar__close').exists()).toBe(false)
  })

  test('タブを足して別のワークスペースを開くと、2 つの画面を同時に持ち、タブを替えても前のタブの画面は残る', async () => {
    const host = await startHost({ entries: [entry('ws1'), entry('ws2')] })
    const { wrapper } = await mountShell(host.terminal, screenPath('ws1'), {
      tabbed: true,
    })
    await waitUntil(() => wrapper.find('.workspace-name').exists())

    await wrapper.find('button[aria-label="タブを足す"]').trigger('click')
    await waitUntil(() => visiblePane(wrapper).find('.home').exists())
    expect(selectedLabel(wrapper)).toBe('一覧')
    expect(currentPath()).toBe('/')

    // 一覧から ws2 の画面へ (新しいタブの中で移る)
    const ws2Link = visiblePane(wrapper)
      .findAll('li.entry a')
      .find((a) => a.text().includes('ws2'))
    expect(ws2Link).toBeDefined()
    await ws2Link!.trigger('click', { button: 0 })
    await waitUntil(() => workspaceNames(wrapper).length === 2)

    expect(workspaceNames(wrapper)).toEqual(['ws1', 'ws2'])
    expect(visiblePane(wrapper).find('.workspace-name').text()).toBe('ws2')
    expect(tabLabels(wrapper)).toEqual([
      'ws1 · chat/timeline',
      'ws2 · chat/timeline',
    ])
    await waitUntil(() => currentPath().startsWith(screenPath('ws2')))

    // 最初のタブに戻ると ws1 が見え、アプリの URL も ws1 に替わる
    await wrapper.find('[role="tab"]').trigger('click')
    await waitUntil(() => currentPath().startsWith(screenPath('ws1')))
    expect(visiblePane(wrapper).find('.workspace-name').text()).toBe('ws1')
    expect(workspaceNames(wrapper)).toEqual(['ws1', 'ws2'])
  })

  test('Ctrl を押しながら link を押すと、今のタブは移らずに新しいタブで開く', async () => {
    const host = await startHost({ entries: [entry('ws1')] })
    const { wrapper } = await mountShell(host.terminal, '/', { tabbed: true })
    await waitUntil(() => wrapper.find('li.entry a').exists())

    await wrapper.find('li.entry a').trigger('click', { ctrlKey: true })
    await waitUntil(() => wrapper.find('.workspace-name').exists())

    expect(tabLabels(wrapper)).toEqual(['一覧', 'ws1 · chat/timeline'])
    expect(selectedLabel(wrapper)).toBe('ws1 · chat/timeline')
    expect(wrapper.find('.home').exists()).toBe(true)
  })

  test('選んでいるタブを閉じると右隣 (無ければ左隣) を選ぶ', async () => {
    const host = await startHost({ entries: [entry('ws1')] })
    const { wrapper } = await mountShell(host.terminal, '/', { tabbed: true })
    await waitUntil(() => wrapper.find('li.entry a').exists())
    await wrapper.find('li.entry a').trigger('click', { ctrlKey: true })
    await waitUntil(() => tabLabels(wrapper).length === 2)
    await waitUntil(() => selectedLabel(wrapper) === 'ws1 · chat/timeline')

    await wrapper
      .find('button[aria-label="ws1 · chat/timeline を閉じる"]')
      .trigger('click')
    await waitUntil(() => tabLabels(wrapper).length === 1)

    expect(selectedLabel(wrapper)).toBe('一覧')
    expect(wrapper.find('.workspace-name').exists()).toBe(false)
    await waitUntil(() => currentPath() === '/')
  })

  test('タブの一覧はウィンドウの sessionStorage に残り、外枠を描き直すと同じタブで始まる', async () => {
    const host = await startHost({ entries: [entry('ws1'), entry('ws2')] })
    const first = await mountShell(host.terminal, screenPath('ws1'), {
      tabbed: true,
    })
    await waitUntil(() => first.wrapper.find('.workspace-name').exists())
    await first.wrapper.find('button[aria-label="タブを足す"]').trigger('click')
    await waitUntil(() => tabLabels(first.wrapper).length === 2)
    await waitUntil(() => selectedLabel(first.wrapper) === '一覧')
    first.wrapper.unmount()

    const second = await mountShell(host.terminal, '/', { tabbed: true })
    await waitUntil(
      () =>
        second.wrapper.findAll('[role="tab"]').length === 2 &&
        second.wrapper.find('.workspace-name').exists()
    )
    expect(tabLabels(second.wrapper)).toEqual(['ws1 · chat/timeline', '一覧'])
    expect(selectedLabel(second.wrapper)).toBe('一覧')
  })
})
