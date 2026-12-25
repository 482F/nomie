// 試作: フォルダを複製した側が actorId を振り直したときに、同期が成り立つかを確かめる (change の設計の前提)
import { copyFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test, vi } from 'vitest'
import { tagPluginDef } from '@nomie/client-core/plugin/builtin/tag/index.ts'
import { createWorkspace, startRelayServer } from '../helper/c2c.ts'

const server = await startRelayServer(48791)
const pluginDefs = { tag: tagPluginDef }

function waitFor<T>(callback: () => T | Promise<T>) {
  return vi.waitFor(callback, { timeout: 5000, interval: 20 })
}

type Client = Awaited<
  ReturnType<ReturnType<typeof createWorkspace>['createClient']>
>

function watchProblems(client: Client) {
  const problems: unknown[] = []
  client.pluginRuntime.addEventListener('broken', ({ detail }) =>
    problems.push(['broken', detail])
  )
  client.pluginRuntime.addEventListener('invalidOperation', ({ detail }) =>
    problems.push(['invalid', detail])
  )
  return problems
}

async function summaryOf(client: Client) {
  return client.operationLog.exclusive(() =>
    client.operationLog.getSummary(['tag'])
  )
}

async function hasTag(client: Client, name: string) {
  return (
    (await (
      client.plugins as unknown as {
        tag: { core: { getTagByName: (n: string) => Promise<unknown> } }
      }
    ).tag.core.getTagByName(name)) != null
  )
}

const tmp = mkdtempSync(join(tmpdir(), 'actor-reassign-'))

describe('複製した側が actorId を振り直す', () => {
  test('元と複製の両方が書き続けても、3 台目に食い違いなく届く', async () => {
    const workspace = createWorkspace(server)
    const fileA = join(tmp, 'a1.db')
    const fileB = join(tmp, 'b1.db')
    const a = await workspace.createClient(pluginDefs, {
      fileName: fileA,
      actorId: 'X',
    })
    const problemsA = watchProblems(a)
    // まだ配っていない operation を 3 つ書いてから複製する
    for (const name of ['t1', 't2', 't3']) {
      await a.exposed.tag.operator.saveTag(name, '')
    }
    copyFileSync(fileA, fileB)
    const b = await workspace.createClient(pluginDefs, {
      fileName: fileB,
      actorId: 'Y',
      mode: 'open',
    })
    const problemsB = watchProblems(b)
    expect(await hasTag(b, 't3')).toBe(true)
    await b.exposed.tag.operator.saveTag('t4', '')
    await a.exposed.tag.operator.saveTag('t5', '')

    const c = await workspace.join(pluginDefs)
    const problemsC = watchProblems(c)
    await a.connect()
    await b.connect()
    await workspace.waitForAllies()

    for (const client of [a, b, c]) {
      await waitFor(async () => {
        for (const name of ['t1', 't2', 't3', 't4', 't5']) {
          expect(await hasTag(client, name)).toBe(true)
        }
      })
    }
    expect(await summaryOf(c)).toEqual({ tag: { X: 4, Y: 1 } })
    expect(await summaryOf(a)).toEqual({ tag: { X: 4, Y: 1 } })
    expect(await summaryOf(b)).toEqual({ tag: { X: 4, Y: 1 } })
    expect([...problemsA, ...problemsB, ...problemsC]).toEqual([])
  })

  test('元を使わなくなっても (引っ越し)、まだ配っていない元の operation が複製から届く', async () => {
    const workspace = createWorkspace(server)
    const fileA = join(tmp, 'a2.db')
    const fileB = join(tmp, 'b2.db')
    const a = await workspace.createClient(pluginDefs, {
      fileName: fileA,
      actorId: 'X',
    })
    for (const name of ['t1', 't2', 't3']) {
      await a.exposed.tag.operator.saveTag(name, '')
    }
    copyFileSync(fileA, fileB)
    // a は接続しない
    const b = await workspace.createClient(pluginDefs, {
      fileName: fileB,
      actorId: 'Y',
      mode: 'open',
    })
    await b.exposed.tag.operator.saveTag('t4', '')
    const c = await workspace.join(pluginDefs)
    const problemsC = watchProblems(c)
    await b.connect()
    await workspace.waitForAllies()
    await waitFor(async () => {
      for (const name of ['t1', 't2', 't3', 't4']) {
        expect(await hasTag(c, name)).toBe(true)
      }
    })
    expect(await summaryOf(c)).toEqual({ tag: { X: 3, Y: 1 } })
    // 後から元が戻ってきても重ならない
    await a.exposed.tag.operator.saveTag('t5', '')
    await a.connect()
    await workspace.waitForAllies()
    await waitFor(async () => {
      expect(await hasTag(c, 't5')).toBe(true)
    })
    expect(await summaryOf(c)).toEqual({ tag: { X: 4, Y: 1 } })
    expect(problemsC).toEqual([])
  })

  test('振り直さないと、3 台目は重なった (actor, seq) で片方を受け取れない (今の作りの確認)', async () => {
    const workspace = createWorkspace(server)
    const fileA = join(tmp, 'a3.db')
    const fileB = join(tmp, 'b3.db')
    const a = await workspace.createClient(pluginDefs, {
      fileName: fileA,
      actorId: 'X',
    })
    await a.exposed.tag.operator.saveTag('t1', '')
    copyFileSync(fileA, fileB)
    const b = await workspace.createClient(pluginDefs, {
      fileName: fileB,
      actorId: 'X',
      mode: 'open',
    })
    await a.exposed.tag.operator.saveTag('froma', '')
    await b.exposed.tag.operator.saveTag('fromb', '')
    const c = await workspace.join(pluginDefs)
    await a.connect()
    await b.connect()
    await workspace.waitForAllies()
    await waitFor(async () => {
      expect(await hasTag(c, 'froma') || await hasTag(c, 'fromb')).toBe(true)
    })
    await new Promise((r) => setTimeout(r, 500))
    const both = (await hasTag(c, 'froma')) && (await hasTag(c, 'fromb'))
    expect(both).toBe(false)
  })
})
