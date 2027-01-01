import { appPluginDefs } from '@nomie/client-web/src/shell/plugins.ts'
import { addUserUiPlugins } from '@nomie/client-web/src/shell/ui-plugins.ts'
import { messagePluginDef } from '@nomie/client-core/plugin/builtin/message/index.ts'
import type { PluginDefinition } from '@nomie/client-core/plugin/type.ts'
import { defineComponent, h } from 'vue'
import { describe, expect, test } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import {
  currentPath,
  mountShell,
  startHost,
  waitUntil,
} from '../../helper/dom.ts'

/** 中継サーバの番号 (spec ファイルごとに分ける) */
const relayPort = 48707

/** 最初に作っておく登録 (サーバの URL と名前) */
function entry(url: string, name: string) {
  return {
    server: { url, pass: 'pass' },
    workspace: { name, pass: 'pass' },
  }
}

function headerServer(wrapper: VueWrapper) {
  return wrapper.find('.workspace-server').text()
}

describe('ワークスペースの画面の外枠', () => {
  test('登録済みの項目の画面では、外枠に名前・サーバの URL・接続の状態を出し、画面の場所に UI プラグインの画面を描く', async () => {
    const host = await startHost({ relayPort })
    const terminal = await host.terminal
    const settings = {
      server: { url: host.relay!.url, pass: host.relay!.pass },
      workspace: { name: 'ws1', pass: 'pass' },
    }
    await terminal.createWorkspaceOnServer(settings)
    await terminal.open(settings, appPluginDefs)
    const server = host.relay!.url.replace('ws://', '')
    const { wrapper } = await mountShell(
      host.terminal,
      `/w/${server}/ws1/chat/timeline`
    )
    await waitUntil(() => wrapper.find('.workspace-header').exists())
    await waitUntil(
      () =>
        wrapper.find('.connection').attributes('data-connection') ===
        'connected'
    )

    expect(wrapper.find('.workspace-name').text()).toBe('ws1')
    expect(headerServer(wrapper)).toBe(host.relay!.url)
    expect(wrapper.find('.connection').text()).toBe('接続しました')
    // q の無い timeline は、すべての record の一覧 (record が無いので「一致するものはありません」)
    await waitUntil(() => wrapper.find('.no-results').exists())
  })

  test('登録に無ければ、開いていないことと、サーバと名前を入れた開くフォームを出す', async () => {
    const host = await startHost()
    const { wrapper } = await mountShell(
      host.terminal,
      '/w/a:1/ws9/chat/timeline'
    )
    await waitUntil(() => wrapper.find('.workspace[data-found]').exists())

    expect(wrapper.text()).toContain('このワークスペースは開いていません')
    const form = wrapper.find('form[data-form="open"]')
    expect(
      (form.find('input[name="serverUrl"]').element as HTMLInputElement).value
    ).toBe('wss://a:1')
    expect(
      (form.find('input[name="name"]').element as HTMLInputElement).value
    ).toBe('ws9')
  })

  test('開いていない画面のフォームで開いても URL は変わらず、名前だけで見つかって外枠を出す', async () => {
    const host = await startHost()
    const path = '/w/a:1/ws9/chat/timeline?q=x'
    const { wrapper } = await mountShell(host.terminal, path)
    await waitUntil(() => wrapper.find('form[data-form="open"]').exists())

    const form = wrapper.find('form[data-form="open"]')
    await form.find('input[name="serverUrl"]').setValue('ws://localhost:1')
    await form.find('input[name="serverPass"]').setValue('pass')
    await form.find('input[name="workspacePass"]').setValue('pass')
    await form.trigger('submit')
    await waitUntil(() => wrapper.find('.workspace-header').exists())

    expect(currentPath()).toBe(path)
    expect(wrapper.find('.workspace-name').text()).toBe('ws9')
    expect(headerServer(wrapper)).toBe('ws://localhost:1')
  })

  test('名前だけで複数合えば候補を並べ、選ぶとその項目の URL (同じ画面と query) に移る', async () => {
    const host = await startHost({
      entries: [entry('ws://b:1', 'ws1'), entry('ws://c:1', 'ws1')],
    })
    const { wrapper } = await mountShell(
      host.terminal,
      '/w/a:1/ws1/chat/timeline?q=x'
    )
    await waitUntil(() => wrapper.findAll('button.candidate').length === 2)

    expect(wrapper.text()).toContain('同じ名前のワークスペースが複数あります')
    const c = wrapper
      .findAll('button.candidate')
      .find((button) => button.text() === 'ws://c:1')!
    await c.trigger('click')
    await waitUntil(() => wrapper.find('.workspace-header').exists())

    expect(currentPath()).toBe('/w/c:1/ws1/chat/timeline?q=x')
    expect(headerServer(wrapper)).toBe('ws://c:1')
  })

  test('名前だけで 1 つに決まれば、URL を変えずに外枠を出す', async () => {
    const host = await startHost({ entries: [entry('ws://b:1', 'ws1')] })
    const path = '/w/a:1/ws1/chat/timeline'
    const { wrapper } = await mountShell(host.terminal, path)
    await waitUntil(() => wrapper.find('.workspace-header').exists())

    expect(currentPath()).toBe(path)
    expect(headerServer(wrapper)).toBe('ws://b:1')
  })

  test('見つかった画面を描いた後にその項目を外すと、開いていないになる', async () => {
    const host = await startHost({ entries: [entry('ws://b:1', 'ws1')] })
    const terminal = await host.terminal
    const { wrapper } = await mountShell(
      host.terminal,
      '/w/b:1/ws1/chat/timeline'
    )
    await waitUntil(() => wrapper.find('.workspace-header').exists())

    await terminal.remove(terminal.list()[0]!.id)
    await waitUntil(() =>
      wrapper.text().includes('このワークスペースは開いていません')
    )
    expect(wrapper.find('.workspace-header').exists()).toBe(false)
  })
})

describe('ログインのダイアログ', () => {
  async function mountFound() {
    const host = await startHost({ entries: [entry('ws://b:1', 'ws1')] })
    const path = '/w/b:1/ws1/chat/timeline'
    const mounted = await mountShell(host.terminal, path)
    await waitUntil(() => mounted.wrapper.find('.workspace-header').exists())
    return { ...mounted, path }
  }

  async function login(wrapper: VueWrapper, handle: string, name: string) {
    await wrapper.find('button.login').trigger('click')
    const dialog = wrapper.find('dialog.login-dialog')
    await dialog.find('input[name="userHandle"]').setValue(handle)
    await dialog.find('input[name="displayName"]').setValue(name)
    await dialog.find('form').trigger('submit')
    return dialog
  }

  test('規則に合う handle でログインすると、外枠にユーザとログアウトを出し、URL は変わらない', async () => {
    const { wrapper, path } = await mountFound()
    expect(wrapper.find('.user').text()).toBe('ログインしていません')

    await login(wrapper, 'alice', 'Alice')
    // ユーザの変化の知らせは login の応答より先に届くので、ダイアログが閉じる (login が resolve する) のも待つ
    await waitUntil(
      () =>
        wrapper.find('.user').text() === 'alice' &&
        !wrapper.find('dialog.login-dialog').exists()
    )

    expect(wrapper.find('button.logout').text()).toBe('ログアウト')
    expect(currentPath()).toBe(path)
  })

  test('規則に合わない handle では規則を出し、ログイン中のユーザは変わらない', async () => {
    const { wrapper } = await mountFound()

    const dialog = await login(wrapper, 'Alice!', 'Alice')

    expect(dialog.find('.dialog-message').text()).toContain('英小文字')
    expect(wrapper.find('.user').text()).toBe('ログインしていません')
  })

  test('ログアウトすると、ログインしていないことと「ログイン」を出す', async () => {
    const { wrapper } = await mountFound()
    await login(wrapper, 'alice', 'Alice')
    await waitUntil(() => wrapper.find('button.logout').exists())

    await wrapper.find('button.logout').trigger('click')
    await waitUntil(() => wrapper.find('button.login').exists())

    expect(wrapper.find('.user').text()).toBe('ログインしていません')
  })
})

describe('この端末だけの設定', () => {
  test('外枠のボタンで開くと、ビルトインの file の取り方の設定を値なしで並べ、閉じるで消える', async () => {
    const host = await startHost({ entries: [entry('ws://b:1', 'ws1')] })
    const { wrapper } = await mountShell(
      host.terminal,
      '/w/b:1/ws1/chat/timeline'
    )
    await waitUntil(() => wrapper.find('.workspace-header').exists())

    await wrapper.find('button.open-device-local').trigger('click')
    await waitUntil(() => wrapper.find('.device-local-plugin').exists())
    expect(wrapper.find('.device-local-panel h2').text()).toBe(
      'この端末だけの設定'
    )
    expect(wrapper.find('.device-local-empty').exists()).toBe(false)
    const policy = wrapper.find(
      '.device-local-entry[data-key="keep-all-policy"]'
    )
    expect(wrapper.find('.device-local-plugin h3').text()).toContain('file')
    expect(policy.find('.device-local-bytes').text()).toBe('値なし')

    await wrapper.find('button.close-device-local').trigger('click')
    await waitUntil(() => !wrapper.find('.device-local-panel').exists())
  })
})

describe('画面への link', () => {
  test('外枠に既定の画面・チャンネルの一覧と、このワークスペースが使う写しの UI プラグインの画面への link を出し、押すとその画面に移る', async () => {
    const screen = defineComponent(
      () => () => h('p', { class: 'copy-screen' }, '写しの画面')
    )
    addUserUiPlugins('f482.seen', [
      {
        name: 'f482.seen',
        plugins: { message: messagePluginDef },
        components: { main: screen },
      },
    ])
    // このワークスペースが読み込んでいないプラグインを使う UI プラグインの画面は出さない
    addUserUiPlugins('f482.unseen', [
      {
        name: 'f482.unseen',
        plugins: {
          absent: { name: 'f482.absent' } as unknown as PluginDefinition<any>,
        },
        components: { main: screen },
      },
    ])
    const host = await startHost({ entries: [entry('ws://b:1', 'ws1')] })
    const { wrapper } = await mountShell(
      host.terminal,
      '/w/b:1/ws1/chat/timeline'
    )
    await waitUntil(() => wrapper.find('.workspace-screens').exists())

    const links = wrapper.findAll('.workspace-screen')
    expect(links.map((link) => link.text())).toEqual([
      'タイムライン',
      'チャンネル',
      'f482.seen の main',
    ])
    await links[2]!.trigger('click')
    await waitUntil(() => wrapper.find('.copy-screen').exists())
    expect(currentPath()).toBe('/w/b:1/ws1/f482.seen/main')
  })
})
