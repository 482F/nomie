import { appPluginDefs } from '@nomie/client-web/src/shell/plugins.ts'
import { describe, expect, test } from 'vitest'
import { mountShell, startHost, waitUntil } from '../../helper/dom.ts'

type Terminal = Awaited<Awaited<ReturnType<typeof startHost>>['terminal']>

/** 接続しないサーバの項目を開き、その画面の URL の前半と、開いた結果を返す */
async function openOffline<const Defs extends Parameters<Terminal['open']>[1]>(
  terminal: Promise<Terminal>,
  defs: Defs,
  name = 'ws1'
) {
  const settings = {
    server: { url: 'ws://localhost:1', pass: 'pass' },
    workspace: { name, pass: 'pass' },
  }
  const opened = await (await terminal).open(settings, defs)
  return { base: `/w/localhost:1/${name}`, ...opened }
}

describe('画面の置き場所 (ScreenHost)', () => {
  test('登録に無い UI プラグインや画面の名前 (prototype の名前を含む) では「この画面はありません」を出す', async () => {
    const host = await startHost()
    const { base } = await openOffline(host.terminal, appPluginDefs)
    for (const path of [
      `${base}/nope/timeline`,
      `${base}/message/nope`,
      `${base}/message/constructor`,
    ]) {
      const { wrapper } = await mountShell(host.terminal, path)
      await waitUntil(() => wrapper.find('.workspace-header').exists())
      await waitUntil(() => wrapper.find('.not-found').exists())
      expect(wrapper.find('.not-found').text()).toBe('この画面はありません')
      wrapper.unmount()
    }
  })

  test('ワークスペースが UI プラグインの定義の組を読み込んでいなければ「この画面は、このワークスペースでは使えません」を出す', async () => {
    const host = await startHost()
    const { base } = await openOffline(host.terminal, {})
    const { wrapper } = await mountShell(
      host.terminal,
      `${base}/message/timeline?q=@type:messages`
    )
    await waitUntil(() => wrapper.find('.screen-unavailable').exists())

    expect(wrapper.find('.screen-unavailable').text()).toBe(
      'この画面は、このワークスペースでは使えません'
    )
    expect(wrapper.find('.timeline').exists()).toBe(false)
  })

  test('読み込んでいれば画面の部品を描く', async () => {
    const host = await startHost()
    const { base } = await openOffline(host.terminal, appPluginDefs)
    const { wrapper } = await mountShell(
      host.terminal,
      `${base}/message/timeline?q=@type:messages`
    )
    await waitUntil(() => wrapper.find('.timeline').exists())
    expect(wrapper.find('.not-found').exists()).toBe(false)
  })

  test('別のワークスペースに移ると、画面の部品を付け直し、そのワークスペースの件を描く', async () => {
    const host = await startHost()
    const ws1 = await openOffline(host.terminal, appPluginDefs, 'ws1')
    const ws2 = await openOffline(host.terminal, appPluginDefs, 'ws2')
    await ws1.plugins.message.operator.post('in ws1', [])
    await ws2.plugins.message.operator.post('in ws2', [])
    const query = '/message/timeline?q=@type:messages'
    const { wrapper, router } = await mountShell(
      host.terminal,
      `${ws1.base}${query}`
    )
    await waitUntil(() => wrapper.find('.timeline-item').exists())
    expect(wrapper.find('.timeline-item .text').text()).toBe('in ws1')
    const before = wrapper.find('.timeline').element

    await router.push(`${ws2.base}${query}`)
    await waitUntil(
      () =>
        wrapper.find('.timeline-item .text').exists() &&
        wrapper.find('.timeline-item .text').text() === 'in ws2'
    )
    expect(wrapper.find('.timeline').element).not.toBe(before)
  })
})
