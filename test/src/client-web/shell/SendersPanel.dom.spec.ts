import { appPluginDefs } from '@nomie/client-web/src/shell/plugins.ts'
import type { VueWrapper } from '@vue/test-utils'
import { describe, expect, test } from 'vitest'
import { mountShell, startHost, waitUntil } from '../../helper/dom.ts'
import { feedPluginDef } from '../../helper/sendable-plugin.ts'

/** 中継サーバの番号 (spec ファイルごとに分ける) */
const relayPort = 48731

/** 中継サーバに作ったワークスペースを、送り手に送らせてよい type を宣言したプラグインも入れて開き、外枠を mount する */
async function mountWorkspace(options: { login: boolean }) {
  const host = await startHost({ relayPort, sendablePlugin: true })
  const terminal = await host.terminal
  const settings = {
    server: { url: host.relay!.url, pass: host.relay!.pass },
    workspace: { name: 'ws1', pass: 'pass' },
  }
  await terminal.createWorkspaceOnServer(settings)
  const { handle } = await terminal.open(settings, {
    ...appPluginDefs,
    feed: feedPluginDef,
  })
  if (options.login) {
    await handle.login('alice', 'Alice')
  }
  const server = host.relay!.url.replace('ws://', '')
  const { wrapper } = await mountShell(
    host.terminal,
    `/w/${server}/ws1/chat/timeline`
  )
  await waitUntil(
    () =>
      wrapper.find('.connection').attributes('data-connection') === 'connected'
  )
  await wrapper.find('button.open-senders').trigger('click')
  await waitUntil(() => wrapper.find('.senders-panel').exists())
  return { wrapper, handle }
}

async function fillForm(wrapper: VueWrapper, handle: string, name: string) {
  const form = wrapper.find('form.register-sender')
  await form.find('input[name="senderHandle"]').setValue(handle)
  await form.find('input[name="senderDisplayName"]').setValue(name)
  return form
}

describe('送り手の画面', () => {
  test('登録すると資格を 1 度だけ出してコピーでき、閉じると消えて一覧に投函口の登録のある送り手が残る。取り消すと取り消した送り手に移る', async () => {
    const { wrapper } = await mountWorkspace({ login: true })
    await waitUntil(() => wrapper.find('.senders-empty').exists(), 10_000)
    expect(wrapper.find('.no-sendable').exists()).toBe(false)

    const form = await fillForm(wrapper, 'feed', 'Feed')
    await form.find('input[name="feed.addEntry"]').setValue(true)
    await form.trigger('submit')
    await waitUntil(() => wrapper.find('.senders-issued').exists(), 10_000)
    const credential = (
      wrapper.find('textarea[name="credential"]').element as HTMLTextAreaElement
    ).value
    expect(credential).toMatch(/^nomie-sender\.1\./)
    expect(wrapper.find('.senders-issued h3').text()).toBe('feed の資格')
    // 登録したあとはフォームを空に戻す
    expect(
      (form.find('input[name="senderHandle"]').element as HTMLInputElement)
        .value
    ).toBe('')

    // happy-dom のクリップボードに写る
    await wrapper.find('button.copy-credential').trigger('click')
    await waitUntil(() => wrapper.find('.copy-message').exists())
    expect(wrapper.find('.copy-message').text()).toBe('コピーしました')
    expect(await navigator.clipboard.readText()).toBe(credential)

    await wrapper.find('button.close-credential').trigger('click')
    await waitUntil(() => !wrapper.find('.senders-issued').exists())
    await waitUntil(() => wrapper.find('li.sender').exists(), 10_000)
    const sender = wrapper.find('li.sender')
    expect(sender.find('.sender-name').text()).toBe('Feed (feed)')
    expect(sender.find('.sender-allowed').text()).toBe('feed.addEntry')
    expect(sender.find('.sender-server').text()).toBe('投函口に登録があります')

    await sender.find('button.revoke-sender').trigger('click')
    await waitUntil(() => wrapper.find('dialog.ui-confirm-dialog').exists())
    expect(wrapper.find('dialog.ui-confirm-dialog').text()).toContain(
      'Feed (feed) を取り消します'
    )
    await wrapper
      .find('dialog.ui-confirm-dialog')
      .findAll('button')[0]!
      .trigger('click')
    await waitUntil(() => !wrapper.find('dialog.ui-confirm-dialog').exists())
    await waitUntil(() => !wrapper.find('li.sender').exists(), 10_000)
    expect(wrapper.find('.senders-revoked summary').text()).toBe(
      '取り消した送り手 (1)'
    )
    expect(wrapper.find('.revoked-sender').text()).toBe('Feed (feed)')
  })

  test('ログインしていなければ、登録を送らずに理由を出す。閉じるで消える', async () => {
    const { wrapper } = await mountWorkspace({ login: false })
    await waitUntil(() => wrapper.find('.senders-empty').exists(), 10_000)
    const form = await fillForm(wrapper, 'feed', 'Feed')
    await form.find('input[name="feed.addEntry"]').setValue(true)
    await form.trigger('submit')
    await waitUntil(() => wrapper.find('.register-message').exists())
    expect(wrapper.find('.register-message').text()).toBe(
      'ログインしてから登録してください'
    )
    expect(wrapper.find('.senders-issued').exists()).toBe(false)

    await wrapper.find('button.close-senders').trigger('click')
    await waitUntil(() => !wrapper.find('.senders-panel').exists())
  })
})
