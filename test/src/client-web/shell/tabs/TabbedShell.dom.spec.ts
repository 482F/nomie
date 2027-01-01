import { appPluginDefs } from '@nomie/client-web/src/shell/plugins.ts'
import { afterEach, describe, expect, test, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import {
  memoryQuitHost,
  memoryTabSession,
  mountTabbedShell,
  startHost,
  waitUntil,
} from '../../../helper/dom.ts'

/*
 * 画面の中のタブ (change tab-shell)。サーバにはつながない (到達できないサーバの登録で、外枠の画面だけを見る)。
 * タブの外枠は本番と同じくアプリに router を入れずに mount する (タブが provide し忘れた値は、ここで表に出る)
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

function saved(paths: string[], selected = 0) {
  return JSON.stringify({ tabs: paths.map((path) => ({ path })), selected })
}

function tabLabels(wrapper: VueWrapper) {
  return wrapper.findAll('[role="tab"]').map((tab) => tab.text())
}

function selectedLabel(wrapper: VueWrapper) {
  return wrapper.find('[role="tab"][aria-selected="true"]').text()
}

/** 見えているタブの中身 (選んでいないタブは tab-pane--hidden) */
function visiblePane(wrapper: VueWrapper) {
  const panes = wrapper.findAll('.tab-pane:not(.tab-pane--hidden)')
  expect(panes).toHaveLength(1)
  return panes[0]!
}

function workspaceNames(wrapper: VueWrapper) {
  return wrapper.findAll('.workspace-name').map((name) => name.text())
}

async function mountTabs(
  entries: string[],
  session = memoryTabSession()
): Promise<VueWrapper> {
  const host = await startHost({ entries: entries.map(entry) })
  const { wrapper } = await mountTabbedShell(host.terminal, session)
  await waitUntil(() => wrapper.find('[role="tab"]').exists())
  return wrapper
}

describe('画面の中のタブ', () => {
  test('残したタブが無ければ一覧のタブ 1 つで始め、閉じるボタンは出さない', async () => {
    const wrapper = await mountTabs(['ws1'])
    await waitUntil(() => wrapper.find('.home').exists())

    expect(tabLabels(wrapper)).toEqual(['一覧'])
    expect(wrapper.find('.ui-tab-bar__close').exists()).toBe(false)
  })

  test('タブを足して別のワークスペースを開くと、2 つの画面を同時に持ち、タブを替えても前のタブの画面は残る', async () => {
    const wrapper = await mountTabs(
      ['ws1', 'ws2'],
      memoryTabSession(saved([screenPath('ws1')]))
    )
    await waitUntil(() => wrapper.find('.workspace-name').exists())

    await wrapper.find('button[aria-label="タブを足す"]').trigger('click')
    await waitUntil(() => visiblePane(wrapper).find('.home').exists())
    expect(selectedLabel(wrapper)).toBe('一覧')

    const ws2Link = visiblePane(wrapper)
      .findAll('li.entry a')
      .find((a) => a.text().includes('ws2'))
    expect(ws2Link).toBeDefined()
    await ws2Link!.trigger('click', { button: 0 })
    await waitUntil(() => workspaceNames(wrapper).length === 2)

    expect(workspaceNames(wrapper)).toEqual(['ws1', 'ws2'])
    expect(visiblePane(wrapper).find('.workspace-name').text()).toBe('ws2')

    await wrapper.find('[role="tab"]').trigger('click')
    await waitUntil(
      () => visiblePane(wrapper).find('.workspace-name').text() === 'ws1'
    )
    expect(workspaceNames(wrapper)).toEqual(['ws1', 'ws2'])
  })

  test('修飾キーを押しながら link を押すと、今のタブは移らずに新しいタブで開く', async () => {
    for (const modifier of ['ctrlKey', 'metaKey', 'shiftKey', 'altKey']) {
      const wrapper = await mountTabs(['ws1'])
      await waitUntil(() => wrapper.find('li.entry a').exists())

      await wrapper.find('li.entry a').trigger('click', { [modifier]: true })
      await waitUntil(() => wrapper.find('.workspace-name').exists())

      expect(tabLabels(wrapper), modifier).toEqual([
        '一覧',
        'ws1 · chat/timeline',
      ])
      expect(selectedLabel(wrapper)).toBe('ws1 · chat/timeline')
      expect(wrapper.find('.home').exists()).toBe(true)
      wrapper.unmount()
    }
  })

  test('素の #/ の link は、そのタブの中で移る', async () => {
    const wrapper = await mountTabs(['ws1'])
    await waitUntil(() => wrapper.find('.home').exists())
    const link = document.createElement('a')
    link.setAttribute('href', `#${screenPath('ws1')}`)
    link.textContent = 'plain'
    visiblePane(wrapper).find('.home').element.append(link)

    link.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }))
    await waitUntil(() => wrapper.find('.workspace-name').exists())

    expect(tabLabels(wrapper)).toEqual(['ws1 · chat/timeline'])
  })

  test('選んでいるタブを閉じると右隣 (無ければ左隣) を選ぶ', async () => {
    const wrapper = await mountTabs(
      ['ws1'],
      memoryTabSession(saved(['/', screenPath('ws1')], 1))
    )
    await waitUntil(() => tabLabels(wrapper).length === 2)
    await waitUntil(() => selectedLabel(wrapper) === 'ws1 · chat/timeline')

    await wrapper
      .find('button[aria-label="ws1 · chat/timeline を閉じる"]')
      .trigger('click')
    await waitUntil(() => tabLabels(wrapper).length === 1)

    expect(selectedLabel(wrapper)).toBe('一覧')
    expect(wrapper.find('.workspace-name').exists()).toBe(false)
  })

  test('選んでいないタブを閉じるときは、先にそのタブを選ぶ', async () => {
    const wrapper = await mountTabs(
      ['ws1'],
      memoryTabSession(saved(['/', screenPath('ws1')], 0))
    )
    await waitUntil(() => tabLabels(wrapper).length === 2)
    await waitUntil(() => selectedLabel(wrapper) === '一覧')

    await wrapper
      .find('button[aria-label="ws1 · chat/timeline を閉じる"]')
      .trigger('click')
    await waitUntil(() => tabLabels(wrapper).length === 1)

    expect(selectedLabel(wrapper)).toBe('一覧')
  })

  test('残したタブを、選んでいたタブと一緒に戻し、変わるたびに送る', async () => {
    const session = memoryTabSession(
      saved([screenPath('ws1'), screenPath('ws2')], 1)
    )
    const wrapper = await mountTabs(['ws1', 'ws2'], session)
    await waitUntil(() => workspaceNames(wrapper).length === 2)

    expect(tabLabels(wrapper)).toEqual([
      'ws1 · chat/timeline',
      'ws2 · chat/timeline',
    ])
    expect(selectedLabel(wrapper)).toBe('ws2 · chat/timeline')

    await wrapper.find('[role="tab"]').trigger('click')
    await waitUntil(() => JSON.parse(session.saved ?? 'null')?.selected === 0)
    expect(
      JSON.parse(session.saved!).tabs.map(
        (tab: { path: string }) => tab.path.split('?')[0]
      )
    ).toEqual([screenPath('ws1'), screenPath('ws2')])
  })

  test('残したタブの形が合わなければ、一覧のタブ 1 つで始める', async () => {
    for (const bad of [
      '{"tabs":[{"path":"w/x"}],"selected":0}',
      saved(['/'], 3),
      'not json',
    ]) {
      const wrapper = await mountTabs(['ws1'], memoryTabSession(bad))
      await waitUntil(() => wrapper.find('.home').exists())
      expect(tabLabels(wrapper), bad).toEqual(['一覧'])
      wrapper.unmount()
    }
  })
})

/* happy-dom に window.confirm は無いので、確かめは差し替えて答えを決める */
let confirmAnswer = true
const confirm = vi.fn(() => confirmAnswer)
Object.defineProperty(window, 'confirm', {
  value: confirm,
  configurable: true,
  writable: true,
})
afterEach(() => {
  confirm.mockClear()
  confirmAnswer = true
})

describe('アプリを終える前の確かめ', () => {
  /** 1 つ目のタブで 1 件の画面を開いて本文を変え、2 つ目のタブ (一覧) を選んだところ */
  async function dirtyInHiddenTab() {
    const host = await startHost()
    const terminal = await host.terminal
    const opened = await terminal.open(entry('ws1'), appPluginDefs)
    await opened.plugins.message.operator.post('one', [], null)
    const [view] = await opened.plugins.message.core.getTimeline({ limit: 1 })
    const session = memoryTabSession(
      saved([`/w/localhost:1/ws1/note/view?id=${view!.id}`, '/'], 0)
    )
    const quit = memoryQuitHost()
    const { wrapper } = await mountTabbedShell(host.terminal, session, quit)
    await waitUntil(() => visiblePane(wrapper).find('.edit').exists())
    await visiblePane(wrapper).find('.edit').trigger('click')
    await visiblePane(wrapper).find('.note-editor textarea').setValue('changed')
    await wrapper.findAll('[role="tab"]')[1]!.trigger('click')
    expect(selectedLabel(wrapper)).toContain('一覧')
    return { wrapper, session, confirmer: quit.confirmer! }
  }

  test('保存していない編集が無ければ、聞かずに良いと答え、ウィンドウを出さない', async () => {
    const quit = memoryQuitHost()
    const host = await startHost({ entries: [entry('ws1')] })
    const { wrapper } = await mountTabbedShell(host.terminal, null, quit)
    await waitUntil(() => wrapper.find('[role="tab"]').exists())
    const reveal = vi.fn()
    expect(await quit.confirmer!.confirm(reveal)).toBe(true)
    expect(reveal).not.toHaveBeenCalled()
    expect(confirm).not.toHaveBeenCalled()
  })

  test('隠れたタブの保存していない編集は、そのタブを見せて聞き、やめれば移らずに編集欄を残す', async () => {
    const { wrapper, session, confirmer } = await dirtyInHiddenTab()
    const reveal = vi.fn()
    confirmAnswer = false
    expect(await confirmer.confirm(reveal)).toBe(false)
    expect(reveal).toHaveBeenCalledTimes(1)
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(selectedLabel(wrapper)).toContain('note/view')
    const textarea = visiblePane(wrapper).find('.note-editor textarea')
    expect((textarea.element as HTMLTextAreaElement).value).toBe('changed')

    // 終了がやめになったら、今の一覧を送り直す
    const saves = session.saves
    confirmer.cancelled()
    expect(session.saves).toBe(saves + 1)
  })

  test('捨ててよいと答えれば、良いと答える', async () => {
    const { confirmer } = await dirtyInHiddenTab()
    confirmAnswer = true
    expect(await confirmer.confirm(() => {})).toBe(true)
    expect(confirm).toHaveBeenCalledTimes(1)
  })
})
