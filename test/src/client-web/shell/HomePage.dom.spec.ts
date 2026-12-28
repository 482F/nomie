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

  test('登録を読めない項目は「登録を読めないワークスペース」と理由で描かれ、link を持たず、確かめてから外すと消える', async () => {
    const host = await startHost({
      entries: [{ ...unreachableEntry('a'), localMissing: true }],
    })
    const { wrapper } = await mountShell(host.terminal)
    await waitUntil(() => entryNames(wrapper).length === 1)

    const entry = wrapper.find('li.entry')
    expect(entry.text()).toContain('登録を読めないワークスペース')
    expect(entry.find('[data-status="failed"]').text()).toContain(
      'この端末の登録のデータが見つからない'
    )
    expect(entry.find('a').exists()).toBe(false)

    await wrapper.find('button.remove').trigger('click')
    await wrapper.find('button.remove-confirmed').trigger('click')
    await waitUntil(() => entryNames(wrapper).length === 0)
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
      '/w/localhost:1/ws1/chat/timeline?q=@type:messages'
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

describe('接続の設定を変えるフォーム', () => {
  function entryOf(wrapper: VueWrapper, index = 0) {
    return wrapper.findAll('li.entry')[index]!
  }

  /** 項目の「接続の設定」を押し、出たフォームに入れて送る (省いた欄は触らない) */
  async function changeConnection(
    wrapper: VueWrapper,
    values: { serverUrl?: string; serverPass?: string; workspacePass?: string },
    index = 0
  ) {
    await entryOf(wrapper, index)
      .find('button.edit-connection')
      .trigger('click')
    const form = entryOf(wrapper, index).find('form.connection-form')
    for (const [name, value] of Object.entries(values)) {
      await form.find(`input[name="${name}"]`).setValue(value)
    }
    await form.trigger('submit')
  }

  function serverUrls(wrapper: VueWrapper) {
    return wrapper.findAll('.entry-server').map((span) => span.text())
  }

  function isConnected(wrapper: VueWrapper) {
    return entryOf(wrapper).find('[data-status="connected"]').exists()
  }

  test('URL だけを変えて送ると、フォームが閉じ、項目のサーバの URL が新しくなって接続済みになる。前のサーバの区間の URL でも、その項目が開く', async () => {
    const host = await startHost({ relayPort })
    const terminal = await host.terminal
    await terminal.createWorkspaceOnServer({
      server: { url: host.relay!.url, pass: host.relay!.pass },
      workspace: { name: 'ws1', pass: 'pass' },
    })
    const { wrapper, router } = await mountShell(host.terminal)
    await waitUntil(() => wrapper.find('.home').exists())
    await submitForm(wrapper, 'open', {
      serverUrl: unreachableUrl,
      serverPass: host.relay!.pass,
      name: 'ws1',
    })
    await waitUntil(() => wrapper.find('.workspace-header').exists())
    await router.push('/')
    await waitUntil(() => entryNames(wrapper).length === 1)

    await changeConnection(wrapper, { serverUrl: host.relay!.url })
    await waitUntil(() => !wrapper.find('form.connection-form').exists())
    await waitUntil(() => isConnected(wrapper), 10000)

    expect(serverUrls(wrapper)).toEqual([host.relay!.url])

    await router.push('/w/localhost:1/ws1/chat/timeline')
    await waitUntil(() => wrapper.find('.workspace-header').exists())
    expect(wrapper.find('.workspace-server').text()).toBe(host.relay!.url)

    // 開いている画面の外枠も、変えた URL に追従する
    await terminal.changeConnection(terminal.list()[0]!.id, {
      serverUrl: unreachableUrl,
      serverPass: null,
      workspacePass: null,
    })
    await waitUntil(
      () => wrapper.find('.workspace-server').text() === unreachableUrl
    )
  })

  test('ワークスペースのパスワードを間違えて開いた項目は、理由に 2 つの場合を書き、正しいパスワードを入れると接続済みになる', async () => {
    const host = await startHost({ relayPort })
    const terminal = await host.terminal
    const settings = {
      server: { url: host.relay!.url, pass: host.relay!.pass },
      workspace: { name: 'ws1', pass: 'pass' },
    }
    await terminal.createWorkspaceOnServer(settings)
    await terminal.open(
      { ...settings, workspace: { name: 'ws1', pass: 'wrong' } },
      {}
    )
    const { wrapper } = await mountShell(host.terminal)
    await waitUntil(
      () => entryOf(wrapper).find('[data-status="failed"]').exists(),
      10000
    )
    expect(entryOf(wrapper).find('[data-status="failed"]').text()).toContain(
      'パスワードが違うか、サーバにこのワークスペースがありません'
    )

    await changeConnection(wrapper, { workspacePass: 'pass' })

    await waitUntil(() => isConnected(wrapper), 10000)
  })

  test('フォームは今の URL と空のパスワードの欄を出し、何が変わるかを書く。やめると、入れた値を捨てて項目は変わらない', async () => {
    const host = await startHost({ entries: [unreachableEntry('ws1')] })
    const { wrapper } = await mountShell(host.terminal)
    await waitUntil(() => entryNames(wrapper).length === 1)
    const valuesOf = () =>
      wrapper
        .findAll('form.connection-form input')
        .map((input) => (input.element as HTMLInputElement).value)

    await wrapper.find('button.edit-connection').trigger('click')
    expect(valuesOf()).toEqual([unreachableUrl, '', ''])
    const text = wrapper.find('form.connection-form').text()
    expect(text).toContain('この端末に保存した設定だけを変えます')
    expect(text).toContain('前に保存したパスワードは残りません')
    expect(
      wrapper
        .findAll('form.connection-form input[type="password"]')
        .map((input) => input.attributes('autocomplete'))
    ).toEqual(['new-password', 'new-password'])
    for (const input of wrapper.findAll('form.connection-form input')) {
      await input.setValue('ws://localhost:2')
    }
    await wrapper.find('form.connection-form .cancel').trigger('click')
    expect(wrapper.find('form.connection-form').exists()).toBe(false)
    expect(serverUrls(wrapper)).toEqual([unreachableUrl])

    await wrapper.find('button.edit-connection').trigger('click')
    expect(valuesOf()).toEqual([unreachableUrl, '', ''])
  })

  test('URL の scheme の後が空なら送らずに理由を出し、別の項目と同じになるなら既にあることを出す', async () => {
    const host = await startHost({
      entries: [
        unreachableEntry('ws1'),
        {
          ...unreachableEntry('ws1'),
          server: { url: 'ws://localhost:2', pass: 'pass' },
        },
      ],
    })
    const { wrapper } = await mountShell(host.terminal)
    await waitUntil(() => entryNames(wrapper).length === 2)

    await changeConnection(wrapper, { serverUrl: 'wss://' })
    expect(entryOf(wrapper).find('.form-message').text()).toContain(
      'サーバの URL を入れてください'
    )

    const form = entryOf(wrapper).find('form.connection-form')
    await form.find('input[name="serverUrl"]').setValue('ws://localhost:2')
    await form.trigger('submit')
    await waitUntil(
      () =>
        form.find('.form-message').exists() &&
        form.find('.form-message').text().includes('一覧に既にあります')
    )
    expect(serverUrls(wrapper)).toEqual([unreachableUrl, 'ws://localhost:2'])
  })

  test('開けなかった項目には「接続の設定」を置かない', async () => {
    const host = await startHost({
      entries: [unreachableEntry('a'), unreachableEntry('b', true)],
    })
    const { wrapper } = await mountShell(host.terminal)
    await waitUntil(() => entryNames(wrapper).length === 2)

    expect(
      wrapper
        .findAll('li.entry')
        .map((entry) => entry.find('button.edit-connection').exists())
    ).toEqual([true, false])
  })
})

describe('つながないワークスペース', () => {
  test('名前だけで作って開き、一覧に「つながない」と出る', async () => {
    const host = await startHost()
    const { wrapper } = await mountShell(host.terminal)
    await waitUntil(() => wrapper.find('form[data-form="local"]').exists())

    const form = wrapper.find('form[data-form="local"]')
    expect(form.find('input[name="serverUrl"]').exists()).toBe(false)
    await form.trigger('submit')
    expect(form.text()).toContain('ワークスペースの名前を入れてください')

    await form.find('input[name="name"]').setValue('try')
    await form.trigger('submit')
    await waitUntil(() => currentPath().startsWith('/w/~'))
    expect(currentPath()).toMatch(/^\/w\/~[^/]+\/try\/chat\/timeline/)
    expect(wrapper.find('.workspace-server').text()).toBe('サーバにつながない')
  })

  /** つながない項目の「サーバに作ってつなぐ」を押し、フォームに入れて送る */
  async function connectLocal(
    wrapper: VueWrapper,
    values: { serverUrl: string; serverPass: string }
  ) {
    const entry = wrapper.findAll('li.entry')[0]!
    await entry.find('button.connect-local').trigger('click')
    const form = entry.find('form.connect-local-form')
    await form.find('input[name="serverUrl"]').setValue(values.serverUrl)
    await form.find('input[name="serverPass"]').setValue(values.serverPass)
    await form.find('input[name="workspacePass"]').setValue('pass')
    await form.trigger('submit')
    return form
  }

  test('一覧からサーバに作ってつなぐと、項目にサーバの URL と接続の状態が出て、控えた URL は今の URL に置き換わる', async () => {
    const host = await startHost({ relayPort })
    const terminal = await host.terminal
    const { handle } = await terminal.openLocal('local-ws', {})
    const { wrapper, router } = await mountShell(host.terminal)
    await waitUntil(() => wrapper.findAll('li.entry').length === 1)
    const entry = wrapper.findAll('li.entry')[0]!
    expect(entry.find('[data-local]').text()).toBe('サーバにつながない')
    const saved = `/w/~${handle.id}/local-ws/chat/timeline`

    await connectLocal(wrapper, {
      serverUrl: host.relay!.url,
      serverPass: host.relay!.pass,
    })
    await waitUntil(() => !wrapper.find('form.connect-local-form').exists())
    await waitUntil(
      () => wrapper.find('li.entry [data-status="connected"]').exists(),
      10000
    )
    expect(wrapper.find('li.entry .entry-server').text()).toBe(host.relay!.url)
    expect(wrapper.find('button.connect-local').exists()).toBe(false)

    await router.push(saved)
    await waitUntil(() => currentPath().startsWith('/w/localhost'))
    expect(currentPath()).toBe(
      `/w/localhost:${relayPort}/local-ws/chat/timeline`
    )
    await waitUntil(() => wrapper.find('.workspace-header').exists())
    expect(wrapper.find('.workspace-server').text()).toBe(host.relay!.url)
  })

  test('サーバに同じ名前があれば、つなげないことを出し、項目はつながないまま', async () => {
    const host = await startHost({ relayPort })
    const terminal = await host.terminal
    await terminal.createWorkspaceOnServer({
      server: { url: host.relay!.url, pass: host.relay!.pass },
      workspace: { name: 'taken', pass: 'pass' },
    })
    await terminal.openLocal('taken', {})
    const { wrapper } = await mountShell(host.terminal)
    await waitUntil(() => wrapper.findAll('li.entry').length === 1)

    const form = await connectLocal(wrapper, {
      serverUrl: host.relay!.url,
      serverPass: host.relay!.pass,
    })
    await waitUntil(() => form.find('.form-message').exists(), 10000)

    expect(form.find('.form-message').text()).toContain(
      'サーバに同じ名前のワークスペースがあります'
    )
    expect(wrapper.find('li.entry [data-local]').text()).toBe(
      'サーバにつながない'
    )
    expect(form.find('button[type="submit"]').attributes('disabled')).toBe(
      undefined
    )
  })

  test('つながない項目を外す確認は、すべて失われることを出す', async () => {
    const host = await startHost()
    const terminal = await host.terminal
    await terminal.openLocal('local-ws', {})
    const { wrapper } = await mountShell(host.terminal)
    await waitUntil(() => wrapper.findAll('li.entry').length === 1)

    await wrapper.find('li.entry button.remove').trigger('click')

    expect(wrapper.find('.remove-confirm').text()).toContain(
      'この端末にしか無いので、すべて失われます'
    )
  })
})
