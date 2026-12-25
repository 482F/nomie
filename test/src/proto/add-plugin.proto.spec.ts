// 試作 (使い捨て): 登録のプラグインの名前を足して用意し直すと、足したプラグインの過去の operation をほかの端末から受け取るか
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { messagePluginDef } from '@nomie/client-core/plugin/builtin/message/index.ts'
import { tagPluginDef } from '@nomie/client-core/plugin/builtin/tag/index.ts'
import { startRelayServer, type RelayServer } from '../helper/c2c.ts'
import { setupFileTerminal, setupTerminal } from '../helper/terminal.ts'

let server: RelayServer
beforeAll(async () => {
  server = await startRelayServer(48795)
})
afterAll(() => server.close())

test('足したプラグインの過去の operation が届く', async () => {
  const a = await setupTerminal()
  const b = await setupFileTerminal()
  const settings = {
    server: { url: server.url, pass: server.pass },
    workspace: { name: crypto.randomUUID(), pass: 'pass' },
  }
  await a.terminal.createWorkspaceOnServer(settings)
  const opened = await a.terminal.open(settings, {
    tag: tagPluginDef,
    message: messagePluginDef,
  })
  const bOpened = await b.terminal.open(settings, { tag: tagPluginDef })
  await opened.plugins.message.operator.post('before', [])
  await opened.plugins.tag.operator.saveTag('t1', '')
  await vi.waitFor(
    async () => expect(await bOpened.plugins.tag.core.getTagByName('t1')).not.toBeNull(),
    { timeout: 10_000 }
  )
  await b.host().close()
  const store = await b.storage.openDbFile({ localOf: bOpened.handle.id })
  const [row] = await store.sql`SELECT plugins FROM registration`.fetch<{ plugins: string }>()
  console.log('plugins before', row!.plugins)
  const plugins = [...new Set([...JSON.parse(row!.plugins), 'message'])]
  await store.sql`UPDATE registration SET plugins = ${JSON.stringify(plugins)}`.execute()
  await store.close()
  const restarted = await b.restart()
  const message = restarted.get(bOpened.handle.id)!.select({ message: messagePluginDef })!.plugins.message
  await vi.waitFor(
    async () =>
      expect((await message.core.getTimeline({ limit: 10 })).map(({ text }) => text)).toEqual(['before']),
    { timeout: 10_000 }
  )
  await opened.plugins.message.operator.post('after', [])
  await vi.waitFor(
    async () =>
      expect((await message.core.getTimeline({ limit: 10 })).map(({ text }) => text).sort()).toEqual(['after', 'before']),
    { timeout: 10_000 }
  )
  await a.dispose()
  await b.dispose()
})
