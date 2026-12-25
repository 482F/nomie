import { describe, expect, test, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import { mountShell, startHost, waitUntil } from '../../helper/dom.ts'

/*
 * パスワードの保管庫を読めないときと、保存したパスワードを読めない項目の画面
 * (spec の ui-shell の「保管庫を使えないときの表示」「保存したパスワードを読めない項目の文言」「接続の設定を変えるフォーム」)
 */

/** 中継サーバの番号 (spec ファイルごとに分ける) */
const relayPort = 48725

const unreachableUrl = 'ws://localhost:1'

function entryOf(wrapper: VueWrapper) {
  return wrapper.findAll('li.entry')[0]!
}

describe('保管庫を使えないときの表示', () => {
  test('理由とボタンを描き、確かめのダイアログはパスワードの入れ直しを書き、やめると作り直さない', async () => {
    const host = await startHost({ secret: 'unavailable' })
    const resetSecret = vi.fn(() => Promise.resolve())
    const { wrapper } = await mountShell(host.terminal, '/', { resetSecret })
    await waitUntil(() => wrapper.find('.secret-store-notice').exists())
    const notice = wrapper.find('.secret-store-notice')
    expect(notice.text()).toContain('パスワードの保管庫を読めません')
    expect(notice.text()).toContain('the keyring is locked')

    await notice.find('button.reset-secret').trigger('click')
    const dialog = wrapper.find('dialog[aria-label="保管庫の鍵を作り直す"]')
    expect(dialog.text()).toContain('パスワードを入れ直す')
    expect(dialog.text()).toContain('起動し直すだけで直ることもあります')
    await dialog
      .findAll('button')
      .find((b) => b.text() === 'やめる')!
      .trigger('click')
    expect(resetSecret).not.toHaveBeenCalled()
    expect(wrapper.find('dialog').exists()).toBe(false)
  })

  test('確かめると作り直す口を呼び、失敗したら理由を描く', async () => {
    const host = await startHost({ secret: 'unavailable' })
    const resetSecret = vi.fn(() =>
      Promise.reject(new Error('the store is in use'))
    )
    const { wrapper } = await mountShell(host.terminal, '/', { resetSecret })
    await waitUntil(() => wrapper.find('.secret-store-notice').exists())
    await wrapper.find('button.reset-secret').trigger('click')
    await wrapper
      .find('dialog')
      .findAll('button')
      .find((b) => b.text() === '作り直す')!
      .trigger('click')
    await waitUntil(() => wrapper.find('.notice-message').exists())
    expect(resetSecret).toHaveBeenCalledTimes(1)
    expect(wrapper.find('.notice-message').text()).toContain(
      'the store is in use'
    )
  })

  test('作り直す口が無ければボタンを出さず、作るフォームは送らずに理由を出す', async () => {
    const host = await startHost({ secret: 'unavailable', relayPort })
    const { wrapper } = await mountShell(host.terminal)
    await waitUntil(() => wrapper.find('.secret-store-notice').exists())
    expect(wrapper.find('button.reset-secret').exists()).toBe(false)
    const form = wrapper.find('form[data-form="create"]')
    await form.find('input[name="serverUrl"]').setValue(host.relay!.url)
    await form.find('input[name="serverPass"]').setValue(host.relay!.pass)
    await form.find('input[name="name"]').setValue('ws1')
    await form.find('input[name="workspacePass"]').setValue('pass')
    await form.trigger('submit')
    await waitUntil(() => form.text().includes('パスワードの保管庫を読めない'))
    // サーバに作られていない (作れる)
    const terminal = await host.terminal
    expect(terminal.list()).toEqual([])
  })

  test('保管庫を使えないときがなければ、知らせを描かない', async () => {
    const host = await startHost()
    const { wrapper } = await mountShell(host.terminal)
    await waitUntil(() => wrapper.find('.home').exists())
    expect(wrapper.find('.secret-store-notice').exists()).toBe(false)
  })
})

describe('保存したパスワードを読めない項目', () => {
  test('文言を描き、片方だけ入れて送ると送らずに理由を出し、両方入れると接続済みになる', async () => {
    const host = await startHost({
      relayPort,
      secret: 'changed',
      entries: [
        {
          server: { url: unreachableUrl, pass: 'pass' },
          workspace: { name: 'ws1', pass: 'pass' },
        },
      ],
    })
    const terminal = await host.terminal
    await terminal.createWorkspaceOnServer({
      server: { url: host.relay!.url, pass: host.relay!.pass },
      workspace: { name: 'ws1', pass: 'pass' },
    })
    const { wrapper } = await mountShell(host.terminal)
    await waitUntil(() => wrapper.findAll('li.entry').length === 1)
    await waitUntil(() =>
      entryOf(wrapper).text().includes('保存したパスワードを読めません')
    )

    await entryOf(wrapper).find('button.edit-connection').trigger('click')
    const form = entryOf(wrapper).find('form.connection-form')
    expect(form.find('.passwords-required').exists()).toBe(true)
    await form.find('input[name="serverUrl"]').setValue(host.relay!.url)
    await form.find('input[name="workspacePass"]').setValue('pass')
    await form.trigger('submit')
    await waitUntil(() => form.text().includes('両方のパスワードを入れて'))
    expect(entryOf(wrapper).find('[data-status="failed"]').exists()).toBe(true)

    await form.find('input[name="serverPass"]').setValue(host.relay!.pass)
    await form.trigger('submit')
    await waitUntil(() => !wrapper.find('form.connection-form').exists())
    await waitUntil(
      () => entryOf(wrapper).find('[data-status="connected"]').exists(),
      10000
    )
  })
})
