import { describe, expect, test } from 'vitest'
import {
  currentPath,
  mountShell,
  startHost,
  waitUntil,
} from '../../helper/dom.ts'

describe('URL の組み立てと解析 (hash history)', () => {
  test('#/w/<server>/<ws> は既定の画面に置き換え、履歴の項目を 1 つしか増やさない', async () => {
    const host = await startHost()
    const { router } = await mountShell(host.terminal)
    const before = window.history.length

    await router.push('/w/localhost:25891/ws1')

    expect(currentPath()).toBe(
      '/w/localhost:25891/ws1/message/timeline?q=@type:messages'
    )
    expect(window.history.length).toBe(before + 1)
  })

  test('どの route にも合わない URL では「この画面はありません」を描く', async () => {
    const host = await startHost()
    const { wrapper } = await mountShell(host.terminal, '/nope')
    await waitUntil(() => wrapper.find('.not-found').exists())

    expect(wrapper.text()).toContain('この画面はありません')
  })

  test('/ を含むサーバの区間と名前は、hash history で往復する', async () => {
    const host = await startHost({
      entries: [
        {
          server: { url: 'ws://localhost:1/a b/c', pass: 'pass' },
          workspace: { name: '日本語 ?#%2F/x', pass: 'pass' },
        },
      ],
    })
    const { wrapper } = await mountShell(host.terminal)
    await waitUntil(() => wrapper.find('a.entry-name').exists())

    await wrapper.find('a.entry-name').trigger('click')
    await waitUntil(() => wrapper.find('.workspace-header').exists())

    // '' / 'w' / server / ws / ui / screen
    const path = currentPath()
    expect(path.split('?')[0]!.split('/')).toHaveLength(6)
    expect(wrapper.find('.workspace-name').text()).toBe('日本語 ?#%2F/x')

    // 同じ URL から外枠を作り直しても (再読み込みと同じく URL を解析し直す)、同じ項目を出す
    wrapper.unmount()
    const reloaded = await mountShell(host.terminal, path)
    await waitUntil(() => reloaded.wrapper.find('.workspace-header').exists())
    expect(currentPath()).toBe(path)
    expect(reloaded.wrapper.find('.workspace-name').text()).toBe(
      '日本語 ?#%2F/x'
    )
    expect(reloaded.wrapper.find('.workspace-server').text()).toBe(
      'ws://localhost:1/a b/c'
    )
  })
})
