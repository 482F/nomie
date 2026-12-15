import { TerminalSetupFailedError } from '@nomie/client-core/errors.ts'
import type { ConnectedTerminal } from '@nomie/client-core/terminal-channel/connect.ts'
import { describe, expect, test } from 'vitest'
import { mountShell, startHost, waitUntil } from '../../helper/dom.ts'

describe('端末の層につなぐ間と、つなげないときの表示', () => {
  test('つなぐ間は「本体を用意しています」を出し、route の画面を描かない', async () => {
    const pending = new Promise<ConnectedTerminal>(() => {})
    const { wrapper } = await mountShell(pending)

    expect(wrapper.text()).toContain('本体を用意しています')
    expect(wrapper.find('.home').exists()).toBe(false)
  })

  test('つないだ後に本体の端末の層が閉じると、一覧を消して、別のタブが使い始めたことと再読み込みのボタンを出す', async () => {
    const host = await startHost()
    const { wrapper } = await mountShell(host.terminal)
    await waitUntil(() => wrapper.find('.home').exists())

    host.close()
    await waitUntil(() => !wrapper.find('.home').exists())

    expect(wrapper.text()).toContain('別のタブがこの端末を使い始めました')
    expect(wrapper.find('button').text()).toBe('再読み込み')
  })

  test('つなぐ前に閉じた (TerminalClosedError) ときも、別のタブが使い始めたことを出す', async () => {
    const host = await startHost()
    host.end()
    const { wrapper } = await mountShell(host.terminal)
    await waitUntil(() => wrapper.text().includes('別のタブ'))

    expect(wrapper.find('.home').exists()).toBe(false)
  })

  test('端末 DB の形式が変わったための失敗では、形式の変わった持ち主と、サイトのデータを消すとすべてを失うことを出す', async () => {
    const failed = Promise.reject(
      new TerminalSetupFailedError({
        reason: {
          kind: 'formatChanged',
          owner: { kind: 'plugin', name: 'tag' },
        },
      })
    )
    const { wrapper } = await mountShell(failed)
    await waitUntil(() => wrapper.text().includes('形式'))

    const text = wrapper.text()
    expect(text).toContain('plugin tag')
    expect(text).toContain('サイトのデータを消します')
    expect(text).toContain('すべての登録とワークスペースのデータを失います')
  })
})
