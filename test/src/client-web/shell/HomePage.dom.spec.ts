import { describe, expect, test } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import {
  currentPath,
  mountShell,
  startHost,
  waitUntil,
} from '../../helper/dom.ts'

/** 中継サーバの番号 (spec ファイルごとに分ける) */
const relayPort = 48706

const unreachableUrl = 'ws://localhost:1'

/** 到達できないサーバの、最初に作っておく登録 */
function unreachableEntry(name: string, missing = false) {
  return {
    server: { url: unreachableUrl, pass: 'pass' },
    workspace: { name, pass: 'pass' },
    missing,
  }
}

/** フォームに入れて送る */
async function submitForm(
  wrapper: VueWrapper,
  mode: 'open' | 'create',
  values: {
    serverUrl: string
    serverPass?: string
    name: string
    workspacePass?: string
  }
) {
  const form = wrapper.find(`form[data-form="${mode}"]`)
  await form.find('input[name="serverUrl"]').setValue(values.serverUrl)
  await form
    .find('input[name="serverPass"]')
    .setValue(values.serverPass ?? 'pass')
  await form.find('input[name="name"]').setValue(values.name)
  await form
    .find('input[name="workspacePass"]')
    .setValue(values.workspacePass ?? 'pass')
  await form.trigger('submit')
  return form
}

function entryNames(wrapper: VueWrapper) {
  return wrapper.findAll('li.entry').map((li) => li.attributes('data-entry'))
}

describe('一覧と外す', () => {
  test('登録が無ければ、まだ無いことを出す', async () => {
    const host = await startHost()
    const { wrapper } = await mountShell(host.terminal)
    await waitUntil(() => wrapper.find('.home').exists())

    expect(wrapper.text()).toContain('ワークスペースはまだありません')
  })

  test('外すには確認が要り、確認には失われるものが書かれ、やめると残り、外すと消える', async () => {
    const host = await startHost({ entries: [unreachableEntry('ws1')] })
    const { wrapper } = await mountShell(host.terminal)
    await waitUntil(() => entryNames(wrapper).length === 1)

    await wrapper.find('button.remove').trigger('click')
    expect(wrapper.find('.remove-confirm').text()).toContain(
      'ほかの端末が受け取っていない変更は失われます'
    )
    await wrapper.find('button.remove-cancel').trigger('click')
    expect(entryNames(wrapper)).toEqual(['ws1'])
    expect(wrapper.find('.remove-confirm').exists()).toBe(false)

    await wrapper.find('button.remove').trigger('click')
    await wrapper.find('button.remove-confirmed').trigger('click')
    await waitUntil(() => entryNames(wrapper).length === 0)
  })

  test('開けなかった項目は理由とともに描かれ、画面への link を持たない', async () => {
    const host = await startHost({
      entries: [unreachableEntry('a'), unreachableEntry('b', true)],
    })
    const { wrapper } = await mountShell(host.terminal)
    await waitUntil(() => entryNames(wrapper).length === 2)

    const failed = wrapper.find('li.entry[data-entry="b"]')
    expect(failed.find('[data-status="failed"]').text()).toContain(
      'ワークスペースのデータが見つからない'
    )
    expect(failed.find('a').exists()).toBe(false)
    expect(wrapper.find('li.entry[data-entry="a"] a').exists()).toBe(true)
  })

  test('名前が空の項目があっても一覧は描け、その項目には link を置かない', async () => {
    const host = await startHost({ entries: [unreachableEntry('')] })
    const { wrapper } = await mountShell(host.terminal)
    await waitUntil(() => entryNames(wrapper).length === 1)

    expect(wrapper.find('li.entry a').exists()).toBe(false)
  })
})

describe('開くと作る', () => {
  test('開くと一覧に加わり、URL はその項目の既定の画面になる', async () => {
    const host = await startHost()
    const { wrapper } = await mountShell(host.terminal)
    await waitUntil(() => wrapper.find('.home').exists())

    await submitForm(wrapper, 'open', {
      serverUrl: unreachableUrl,
      name: 'ws1',
    })
    await waitUntil(() => wrapper.find('.workspace-header').exists())

    expect(currentPath()).toBe(
      '/w/localhost:1/ws1/message/timeline?q=@type:messages'
    )
    expect(wrapper.find('.workspace-name').text()).toBe('ws1')
  })

  test('名前が空か、サーバの URL の scheme の後が空なら、送らずに理由を出す', async () => {
    const host = await startHost()
    const { wrapper } = await mountShell(host.terminal)
    const terminal = await host.terminal
    await waitUntil(() => wrapper.find('.home').exists())

    const form = await submitForm(wrapper, 'open', {
      serverUrl: unreachableUrl,
      name: '',
    })
    expect(form.find('.form-message').text()).toContain('名前を入れてください')

    await submitForm(wrapper, 'open', { serverUrl: 'wss://', name: 'ws1' })
    expect(form.find('.form-message').text()).toContain(
      'サーバの URL を入れてください'
    )
    expect(terminal.list()).toEqual([])
    expect(entryNames(wrapper)).toEqual([])
  })

  test('同じワークスペースを開くと、一覧に既にあることとその項目への link を出し、項目の数は変わらない', async () => {
    const host = await startHost({ entries: [unreachableEntry('ｗｓ１')] })
    const { wrapper } = await mountShell(host.terminal)
    await waitUntil(() => entryNames(wrapper).length === 1)

    const form = await submitForm(wrapper, 'open', {
      serverUrl: unreachableUrl,
      name: 'ws1',
    })
    await waitUntil(() => form.find('.form-message').exists())

    expect(form.find('.form-message').text()).toContain('一覧に既にあります')
    expect(form.find('a.existing-link').exists()).toBe(true)
    expect(entryNames(wrapper)).toEqual(['ｗｓ１'])
    await form.find('a.existing-link').trigger('click')
    await waitUntil(() => wrapper.find('.workspace-header').exists())
    expect(wrapper.find('.workspace-name').text()).toBe('ｗｓ１')
  })

  test('作ってから開くと一覧に加わり、接続の状態が接続済みになる', async () => {
    const host = await startHost({ relayPort })
    const { wrapper } = await mountShell(host.terminal)
    await waitUntil(() => wrapper.find('.home').exists())

    await submitForm(wrapper, 'create', {
      serverUrl: host.relay!.url,
      serverPass: host.relay!.pass,
      name: 'created',
    })
    await waitUntil(() => wrapper.find('.workspace-header').exists())
    await waitUntil(
      () =>
        wrapper.find('.connection').attributes('data-connection') ===
        'connected'
    )

    expect(wrapper.find('.workspace-name').text()).toBe('created')
    expect(wrapper.find('.connection').text()).toBe('接続しました')
  })

  test('サーバに同じ名前があれば、そのことを出し、一覧は変わらない', async () => {
    const host = await startHost({ relayPort })
    const terminal = await host.terminal
    const settings = {
      server: { url: host.relay!.url, pass: host.relay!.pass },
      workspace: { name: 'exists', pass: 'pass' },
    }
    await terminal.createWorkspaceOnServer(settings)
    const { wrapper } = await mountShell(host.terminal)
    await waitUntil(() => wrapper.find('.home').exists())

    const form = await submitForm(wrapper, 'create', {
      serverUrl: host.relay!.url,
      serverPass: host.relay!.pass,
      name: 'exists',
    })
    await waitUntil(() => form.find('.form-message').exists())

    expect(form.find('.form-message').text()).toContain(
      'サーバに同じ名前のワークスペースがあります'
    )
    expect(entryNames(wrapper)).toEqual([])
  })

  test('作る要求の途中で接続が切れると、作れたか分からないことを出し、作るボタンを再び押せる', async () => {
    const host = await startHost({ droppingServer: true })
    const { wrapper } = await mountShell(host.terminal)
    await waitUntil(() => wrapper.find('.home').exists())

    const form = await submitForm(wrapper, 'create', {
      serverUrl: host.droppingUrl!,
      name: 'unknown',
    })
    await waitUntil(() => form.find('.form-message').exists(), 10000)

    expect(form.find('.form-message').text()).toContain(
      '作れたかどうか分かりません'
    )
    expect(form.find('button[type="submit"]').attributes('disabled')).toBe(
      undefined
    )
    expect(entryNames(wrapper)).toEqual([])
  })
})
