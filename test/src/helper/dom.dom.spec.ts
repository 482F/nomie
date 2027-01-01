import { messagePluginDef } from '@nomie/client-core/plugin/builtin/message/index.ts'
import { describe, expect, test } from 'vitest'
import { startHost, waitUntil } from './dom.ts'

const relayPort = 48708

/** 到達できないサーバの接続の設定 (helper/terminal.ts の unreachableSettings と同じ。DOM のテストはそれを import できない) */
function unreachable(name: string) {
  return {
    server: { url: 'ws://localhost:1', pass: 'pass' },
    workspace: { name, pass: 'pass' },
  }
}

describe('DOM のテストの本体の側を Worker で動かす', () => {
  test('Worker の本体の側につないだ画面の側で開いた項目が、一覧に出る', async () => {
    const host = await startHost()
    const terminal = await host.terminal

    const { handle } = await terminal.open(unreachable('ws1'), {})

    expect(terminal.list().map((e) => e.id)).toEqual([handle.id])
    expect(handle.workspaceName).toBe('ws1')
  })

  test('最初に作っておく登録は一覧にあり、ワークスペース DB を消した登録は開けなかった項目になる', async () => {
    const host = await startHost({
      entries: [
        { ...unreachable('a') },
        { ...unreachable('b'), missing: true },
      ],
    })
    const terminal = await host.terminal

    expect(terminal.list().map((e) => [e.workspaceName, e.status])).toEqual([
      ['a', 'opened'],
      ['b', 'failed'],
    ])
  })

  test.each(['close', 'end'] as const)(
    '%s の指示で、画面の側の端末の層が閉じる',
    async (command) => {
      const host = await startHost()
      const terminal = await host.terminal
      const closed = new Promise<void>((resolve) => {
        terminal.addEventListener('closed', () => resolve())
      })

      host[command]()
      await closed

      expect(terminal.isClosed()).toBe(true)
    }
  )

  test('作る要求で接続を切るサーバを立てて、その URL を返す', async () => {
    const host = await startHost({ droppingServer: true })
    expect(host.droppingUrl).toMatch(/^ws:\/\/localhost:\d+$/)
    expect(host.relay).toBeNull()
  })

  test('同じ中継サーバにつないだ 2 つ目の本体の側が同じワークスペースに参加し、投稿が同期される', async () => {
    const a = await startHost({ relayPort })
    const b = await startHost()
    const settings = {
      server: { url: a.relay!.url, pass: a.relay!.pass },
      workspace: { name: 'ws1', pass: 'pass' },
    }
    const terminalA = await a.terminal
    await terminalA.createWorkspaceOnServer(settings)
    const defs = { message: messagePluginDef }
    const openedA = await terminalA.open(settings, defs)
    const openedB = await (await b.terminal).open(settings, defs)

    await openedA.plugins.message.operator.post('hello', [], null)
    let texts: string[] = []
    const stop = openedB.watch(
      (p) => p.message.core.getTimeline({ limit: 10 }),
      { next: (views) => (texts = views.map((v) => v.text)), error: () => {} }
    )
    await waitUntil(() => texts.includes('hello'), 10000)
    stop()

    expect(texts).toEqual(['hello'])
  })
})
