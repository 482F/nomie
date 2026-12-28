import { describe, expect, test, vi } from 'vitest'
import { uuidv7 } from '@my/util/id/uuidv7.ts'
import type { RawResult } from '@my/util/result/index.ts'
import {
  coreFormatVersion,
  type Messages,
} from '@nomie/client-core/core-format.ts'
import { createDropBody } from '@nomie/client-core/drop-body.ts'
import { senderPluginDef } from '@nomie/client-core/plugin/builtin/sender/index.ts'
import { tagPluginDef } from '@nomie/client-core/plugin/builtin/tag/index.ts'
import { UnsupportedOperationError } from '@nomie/client-core/plugin/definer/index.ts'
import type { StampedOperation } from '@nomie/client-core/plugin/type.ts'
import type { AllyId } from '@pinipi/client/type/ally-id.ts'
import { createWorkspace, startRelayServer } from '../helper/c2c.ts'
import {
  itemPluginDef,
  itemPluginDefs,
  itemV2PluginDefs,
  labelPluginDefs,
} from '../helper/plugin.ts'

const server = await startRelayServer(48701)
// label の operator は、label と tag の 2 つのプラグインの operation を生成する
const pluginDefs = labelPluginDefs

// 中継サーバを介するので、既定 (1 秒) より長く待つ
/** 同期を始めた端末が ally に送る要求。並べて送るので、届く順は決まらない */
const startOfSync = ['getOperationsAfter', 'getPluginNames']

function waitFor<T>(callback: () => T | Promise<T>) {
  return vi.waitFor(callback, { timeout: 5000, interval: 20 })
}

type TagClient = {
  plugins: {
    tag: {
      core: { getTagByName: (name: string) => Promise<unknown> }
    }
  }
}

/** 端末が tag を consume するまで待つ */
function waitForTag(client: TagClient, name: string) {
  return waitFor(async () =>
    expect(await client.plugins.tag.core.getTagByName(name)).toMatchObject({
      name,
    })
  )
}

/** probe (actor P) が生成した tag の operation */
function probeTagOperation(seq: number, name: string): StampedOperation {
  return {
    id: uuidv7(),
    plugin: 'tag',
    type: 'saveTag',
    version: 1,
    user: null,
    body: { tagId: `tag:${name}`, name, color: 'red' },
    actor: 'P',
    seq,
    lamport: seq,
  }
}

type OperationsAfterRequest = Messages['getOperationsAfter']['request']

/** probe の getPluginNames の応答 */
function pluginNamesResponse(
  ...plugins: string[]
): Messages['getPluginNames']['response'] {
  return { version: coreFormatVersion, plugins }
}

/** probe の getOperationsAfter の、operation を返さない応答 */
function noOperationsResponse(): Messages['getOperationsAfter']['response'] {
  return { version: coreFormatVersion, operations: [], hasMore: false }
}

/** probe の配布のメッセージ */
function operateRequest(
  operations: StampedOperation[]
): Messages['operate']['request'] {
  return { version: coreFormatVersion, operations }
}

/** probe の getOperationsAfter の応答。持っている operation のうち、相手が持っていないものを返す */
function respondFrom(
  operations: StampedOperation[],
  { plugins, summary }: OperationsAfterRequest
): Messages['getOperationsAfter']['response'] {
  const seqOf = (plugin: string, actor: string) => {
    const seqs = summary
      .filter((entry) => entry.plugin === plugin && entry.actor === actor)
      .map(({ seq }) => seq)
    return 0 < seqs.length ? Math.min(...seqs) : 0
  }
  return {
    version: coreFormatVersion,
    operations: operations.filter(
      ({ plugin, actor, seq }) =>
        plugins.includes(plugin) && seqOf(plugin, actor) < seq
    ),
    hasMore: false,
  }
}

describe('接続はアプリが行う', () => {
  test('接続していない端末でも operator を使える', async () => {
    const client = await createWorkspace(server).createClient(pluginDefs)

    await client.exposed.tag.operator.saveTag('todo', 'red')

    expect(await client.plugins.tag.core.getTagByName('todo')).toMatchObject({
      name: 'todo',
    })
    expect(await client.operationLog.getSummary(['tag'])).toEqual({
      tag: { [client.actorId]: 1 },
    })
  })

  test('切断して再び接続すると、ally が生成した operation を受信する', async () => {
    const workspace = createWorkspace(server)
    const [a, b] = await Promise.all([
      workspace.join(pluginDefs),
      workspace.join(pluginDefs),
    ])
    await workspace.waitForAllies()

    a.disconnect()
    await workspace.waitForAllies()
    await a.connect()
    await workspace.waitForAllies()
    await b.exposed.tag.operator.saveTag('after-reconnect', 'red')

    await waitForTag(a, 'after-reconnect')
  })
})

describe('アプリが許すまで同期しない', () => {
  test('許す前に ally から届いた配布はログに書かずに成功を応答し、許したあとの取り寄せで受け取って consume する', async () => {
    const workspace = createWorkspace(server)
    const operation = probeTagOperation(1, 'before-allow')
    const probe = await workspace.joinProbe({
      getPluginNames: () => pluginNamesResponse('label', 'tag'),
      getOperationsAfter: (_, request) => respondFrom([operation], request),
      operate: () => null,
    })
    const b = await workspace.createClient(pluginDefs)
    await b.connectWithoutSync()
    await workspace.waitForAllies()

    const { responses } = await probe
      .senderToSoleAlly()
      .operate(operateRequest([operation]))

    expect(Object.values(responses)).toEqual([{ succeeded: true, value: null }])
    expect(await b.operationLog.getSummary(['tag'])).toEqual({ tag: {} })

    b.operationSync.allowSync()

    await waitForTag(b, 'before-allow')
  })

  test('許す前は ally にプラグインの一覧の問い合わせも取り寄せの要求も送らず、ally からの取り寄せの要求には応答する。許したら送る', async () => {
    const workspace = createWorkspace(server)
    const received: string[] = []
    const probe = await workspace.joinProbe({
      getPluginNames() {
        received.push('getPluginNames')
        return pluginNamesResponse('label', 'tag')
      },
      getOperationsAfter() {
        received.push('getOperationsAfter')
        return noOperationsResponse()
      },
      operate: () => null,
    })
    const b = await workspace.createClient(pluginDefs)
    await b.connectWithoutSync()
    await workspace.waitForAllies()
    await b.exposed.tag.operator.saveTag('from-b', 'red')

    const { responses } = await probe.senderToSoleAlly().getOperationsAfter({
      version: coreFormatVersion,
      plugins: ['tag'],
      summary: [],
    })

    expect(Object.values(responses)).toMatchObject([
      {
        succeeded: true,
        value: {
          version: coreFormatVersion,
          operations: [{ plugin: 'tag', actor: b.actorId, seq: 1 }],
          hasMore: false,
        },
      },
    ])
    expect(received).toEqual([])

    b.operationSync.allowSync()

    await waitFor(() => expect(received.toSorted()).toEqual(startOfSync))
  })

  test('許す前に検知して、許す前に外れた ally には、許したあとも送らない。残った ally とは同期を始める', async () => {
    const workspace = createWorkspace(server)
    const b = await workspace.createClient(pluginDefs)
    await b.connectWithoutSync()
    const failed: AllyId[] = []
    b.operationSync.addEventListener('failed', ({ detail }) => {
      failed.push(detail.allyId)
    })
    // B は、残る probe、外れる probe の順に検知する
    const received: string[] = []
    await workspace.joinProbe({
      getPluginNames() {
        received.push('getPluginNames')
        return pluginNamesResponse('label', 'tag')
      },
      getOperationsAfter() {
        received.push('getOperationsAfter')
        return noOperationsResponse()
      },
      operate: () => null,
    })
    await waitFor(() => expect(b.allyIds.size).toBe(1))
    const leaving = await workspace.joinProbe({})
    await waitFor(() => expect(b.allyIds.size).toBe(2))
    leaving.disconnect()
    await waitFor(() => expect(b.allyIds.size).toBe(1))

    b.operationSync.allowSync()

    await waitFor(() => expect(received.toSorted()).toEqual(startOfSync))
    expect(failed).toEqual([])
  })

  test('接続が終わったあとで許しても、接続し直したあとは許すまで ally から届いた配布をログに書かない', async () => {
    const workspace = createWorkspace(server)
    const operation = probeTagOperation(1, 'after-reconnect')
    const probe = await workspace.joinProbe({
      getPluginNames: () => pluginNamesResponse('label', 'tag'),
      getOperationsAfter: (_, request) => respondFrom([], request),
      operate: () => null,
    })
    const b = await workspace.join(pluginDefs)
    await workspace.waitForAllies()

    b.disconnect()
    b.operationSync.allowSync()
    await b.connectWithoutSync()
    await workspace.waitForAllies()
    const { responses } = await probe
      .senderToSoleAlly()
      .operate(operateRequest([operation]))

    expect(Object.values(responses)).toEqual([{ succeeded: true, value: null }])
    expect(await b.operationLog.getSummary(['tag'])).toEqual({ tag: {} })
  })
})

describe('リアルタイムの配布', () => {
  test('先に接続していた ally に、あとで expose した operator の operation を配布する', async () => {
    const workspace = createWorkspace(server)
    const a = await workspace.join(pluginDefs)
    const getOperationsAfter = vi.spyOn(a.operationLog, 'getOperationsAfter')
    const b = await workspace.join(pluginDefs)
    await workspace.waitForAllies()
    // B が A を検知したときの取り寄せに、A が応答し終えるのを待つ
    await waitFor(() => expect(getOperationsAfter).toHaveBeenCalledTimes(1))
    await getOperationsAfter.mock.results[0]?.value

    const exposed = a.pluginRuntime.expose(a.plugins)
    await exposed.tag.operator.saveTag('todo', 'red')

    await waitForTag(b, 'todo')
    // 取り寄せではなく、配布で届いた
    expect(getOperationsAfter).toHaveBeenCalledTimes(1)
  })

  test('受信した operation は、他の ally に配り直さない', async () => {
    const workspace = createWorkspace(server)
    // probe に配布された operation の作り手 (actor) を、届いた順に記録する
    const distributed: string[] = []
    await workspace.joinProbe({
      getPluginNames: () => pluginNamesResponse('label', 'tag'),
      getOperationsAfter: noOperationsResponse,
      operate: (_, { operations }) => {
        distributed.push(...operations.map(({ actor }) => actor))
        return null
      },
    })
    const a = await workspace.join(pluginDefs)
    const b = await workspace.join(pluginDefs)
    await workspace.waitForAllies()

    await a.exposed.tag.operator.saveTag('from-a', 'red')
    await waitForTag(b, 'from-a')
    // B が配り直していれば、B 自身の operation より先に probe に届く
    await b.exposed.tag.operator.saveTag('from-b', 'red')

    await waitFor(() => expect(distributed).toContain(b.actorId))
    expect(distributed.sort()).toEqual([a.actorId, b.actorId].sort())
  })

  test('投函から取り込んで適用した operation は、ally に配る', async () => {
    const workspace = createWorkspace(server)
    const distributed: string[] = []
    await workspace.joinProbe({
      getPluginNames: () => pluginNamesResponse('item', 'sender', 'user'),
      getOperationsAfter: noOperationsResponse,
      operate: (_, { operations }) => {
        distributed.push(...operations.map(({ id }) => id))
        return null
      },
    })
    const a = await workspace.join(
      { item: itemPluginDef, sender: senderPluginDef },
      { user: 'alice' }
    )
    await workspace.waitForAllies()
    const dropperId = '0190f4a2-0000-7000-8000-00000000000a'
    const publicKey = 'P'.repeat(43)
    const exposed = a.pluginRuntime.expose(a.plugins)
    await exposed.sender.operator.register({
      senderId: dropperId,
      publicKey,
      actor: 'sender-actor',
      handle: 'feed',
      displayName: 'Feed',
      allowed: [{ plugin: 'item', type: 'addItem' }],
    })
    const operation: StampedOperation = {
      id: uuidv7(),
      plugin: 'item',
      actor: 'sender-actor',
      seq: 1,
      lamport: 1,
      type: 'addItem',
      version: 1,
      user: 'feed',
      body: { id: 'i1', name: 'dropped' },
    }

    expect(
      await a.pluginRuntime.applyDropped([
        {
          seq: 1,
          dropperId,
          dropperPublicKey: publicKey,
          dropId: crypto.randomUUID(),
          body: createDropBody('item', [operation]),
        },
      ])
    ).toStrictEqual([{ result: 'accepted' }])
    await waitFor(() => expect(distributed).toContain(operation.id))
  })

  test('ally が読み込んでいないプラグインの operation は送らない', async () => {
    const workspace = createWorkspace(server)
    const received: StampedOperation[][] = []
    await workspace.joinProbe({
      getPluginNames: () => pluginNamesResponse('tag'),
      getOperationsAfter: noOperationsResponse,
      operate(_, { operations }) {
        received.push(operations)
        return null
      },
    })
    const a = await workspace.join(pluginDefs)
    await workspace.waitForAllies()

    await a.exposed.label.operator.saveLabel('todo')

    await waitFor(() => expect(received).toHaveLength(1))
    expect(received[0]?.map(({ plugin, type }) => ({ plugin, type }))).toEqual([
      { plugin: 'tag', type: 'saveTag' },
    ])
  })

  test('プラグインの一覧の応答の前に生成した operation は、応答のあとで送る', async () => {
    const workspace = createWorkspace(server)
    const pluginNames =
      Promise.withResolvers<Messages['getPluginNames']['response']>()
    const received: StampedOperation[][] = []
    await workspace.joinProbe({
      getPluginNames: () => pluginNames.promise,
      getOperationsAfter: noOperationsResponse,
      operate(_, { operations }) {
        received.push(operations)
        return null
      },
    })
    const a = await workspace.join(pluginDefs)
    await workspace.waitForAllies()

    await a.exposed.label.operator.saveLabel('todo')
    expect(received).toEqual([])
    pluginNames.resolve(pluginNamesResponse('label', 'tag'))

    await waitFor(() => expect(received).toHaveLength(1))
    expect(received[0]?.map(({ plugin, type }) => ({ plugin, type }))).toEqual([
      { plugin: 'label', type: 'saveLabel' },
      { plugin: 'tag', type: 'saveTag' },
    ])
  })
})

describe('ally の検知時の取り寄せ', () => {
  test('切断中に生成した operation を、再び接続したときに双方向に受け渡す', async () => {
    const workspace = createWorkspace(server)
    const [a, b] = await Promise.all([
      workspace.join(pluginDefs),
      workspace.join(pluginDefs),
    ])
    await workspace.waitForAllies()

    a.disconnect()
    await workspace.waitForAllies()
    await a.exposed.tag.operator.saveTag('from-a', 'red')
    await b.exposed.tag.operator.saveTag('from-b', 'blue')
    await a.connect()

    await waitForTag(b, 'from-a')
    await waitForTag(a, 'from-b')
  })

  test('後から参加した端末は、読み込んでいるプラグインのすべての operation を受信する', async () => {
    const workspace = createWorkspace(server)
    const [a, b] = await Promise.all([
      workspace.join(pluginDefs),
      workspace.join(pluginDefs),
    ])
    await workspace.waitForAllies()
    await a.exposed.label.operator.saveLabel('from-a')
    await b.exposed.label.operator.saveLabel('from-b')
    await waitForTag(a, 'from-b')
    await waitForTag(b, 'from-a')

    const c = await workspace.join(pluginDefs)
    const tagOnly = await workspace.join({ tag: tagPluginDef })

    await waitForTag(c, 'from-a')
    await waitForTag(c, 'from-b')
    await waitForTag(tagOnly, 'from-a')
    await waitFor(async () =>
      expect(await tagOnly.operationLog.getSummary(['label', 'tag'])).toEqual({
        label: {},
        tag: { [a.actorId]: 1, [b.actorId]: 1 },
      })
    )
  })

  test('1 回の応答の上限より多い operation は、続きを繰り返し求めて受信する', async () => {
    const workspace = createWorkspace(server)
    const a = await workspace.join(pluginDefs, { diffLimit: 2 })
    // label と tag で 6 件
    for (const name of ['t1', 't2', 't3']) {
      await a.exposed.label.operator.saveLabel(name)
    }
    const getOperationsAfter = vi.spyOn(a.operationLog, 'getOperationsAfter')

    const b = await workspace.join(pluginDefs)

    for (const name of ['t1', 't2', 't3']) {
      await waitForTag(b, name)
    }
    expect(getOperationsAfter.mock.calls.length).toBeGreaterThanOrEqual(3)
    expect(await b.operationLog.getSummary(['label', 'tag'])).toEqual(
      await a.operationLog.getSummary(['label', 'tag'])
    )
  })

  test('応答しない ally からの取り寄せをタイムアウトで打ち切り、次の ally から取り寄せる', async () => {
    const workspace = createWorkspace(server)
    const requested = Promise.withResolvers<void>()
    await workspace.joinProbe({
      getPluginNames: () => pluginNamesResponse(),
      getOperationsAfter() {
        requested.resolve()
        return new Promise(() => {})
      },
    })
    const b = await workspace.join(pluginDefs, { responseTimeoutMs: 300 })
    const failed: string[] = []
    b.operationSync.addEventListener('failed', ({ detail }) => {
      failed.push(detail.method)
    })
    // B が probe への取り寄せの応答を待っている間に、A が参加する
    await requested.promise
    const a = await workspace.createClient(pluginDefs)
    await a.exposed.tag.operator.saveTag('from-a', 'red')
    await a.connect()

    await waitForTag(b, 'from-a')
    expect(failed).toContain('getOperationsAfter')
  })

  test('応答を待っている ally が離れたら打ち切り、次の ally から取り寄せる', async () => {
    const workspace = createWorkspace(server)
    const requested = Promise.withResolvers<void>()
    const probe = await workspace.joinProbe({
      getPluginNames: () => pluginNamesResponse(),
      getOperationsAfter() {
        requested.resolve()
        return new Promise(() => {})
      },
    })
    const b = await workspace.join(pluginDefs)
    await requested.promise
    const a = await workspace.createClient(pluginDefs)
    await a.exposed.tag.operator.saveTag('from-a', 'red')
    await a.connect()
    await workspace.waitForAllies()
    expect(await b.plugins.tag.core.getTagByName('from-a')).toBeNull()

    probe.disconnect()

    await waitForTag(b, 'from-a')
  })

  test('応答を待っている間に自身の接続が終わったら打ち切り、接続し直したときに次の ally から取り寄せる', async () => {
    const workspace = createWorkspace(server)
    const requested = Promise.withResolvers<void>()
    let requests = 0
    // 最初の取り寄せの要求にだけ応答しない
    await workspace.joinProbe({
      getPluginNames: () => pluginNamesResponse(),
      getOperationsAfter() {
        requests++
        if (requests === 1) {
          requested.resolve()
          return new Promise(() => {})
        }
        return noOperationsResponse()
      },
    })
    // 既定の応答の上限 (30 秒) で作るので、打ち切られなければテストの上限で落ちる
    const b = await workspace.join(pluginDefs)
    await requested.promise

    b.disconnect()
    const a = await workspace.join(pluginDefs)
    await a.exposed.tag.operator.saveTag('from-a', 'red')
    await b.connect()

    await waitForTag(b, 'from-a')
  })

  test('取り寄せの途中で自身が接続し直すと、前の接続で始めた取り寄せは要求を送らず、接続し直した後の取り寄せだけが要求する', async () => {
    const workspace = createWorkspace(server)
    const operation = probeTagOperation(1, 'from-p')
    let requests = 0
    await workspace.joinProbe({
      getPluginNames: () => pluginNamesResponse('tag'),
      getOperationsAfter(_, request) {
        requests++
        return respondFrom([operation], request)
      },
    })
    const b = await workspace.createClient(pluginDefs)
    // B の取り寄せを、summary の読み込みで止める
    const gate = Promise.withResolvers<void>()
    const held = b.operationLog.exclusive(() => gate.promise)
    await b.connect()
    await workspace.waitForAllies()

    b.disconnect()
    await b.connect()
    await workspace.waitForAllies()
    gate.resolve()
    await held

    await waitForTag(b, 'from-p')
    expect(requests).toBe(1)
  })
})

describe('欠番の検知', () => {
  test('seq の飛んだ operation を受信したら、取り逃した operation を ally から取り寄せる', async () => {
    const workspace = createWorkspace(server)
    const operations = [
      probeTagOperation(1, 'first'),
      probeTagOperation(2, 'second'),
    ]
    let available: StampedOperation[] = []
    const requests: OperationsAfterRequest[] = []
    const probe = await workspace.joinProbe({
      getPluginNames: () => pluginNamesResponse('label', 'tag'),
      getOperationsAfter(_, request) {
        requests.push(request)
        return respondFrom(available, request)
      },
      operate: () => null,
    })
    const b = await workspace.join(pluginDefs)
    await workspace.waitForAllies()
    // B が probe を検知したときの取り寄せ (この時点では何も返さない) を待つ
    await waitFor(() => expect(requests).toHaveLength(1))

    available = operations
    // seq 1 を飛ばして seq 2 だけを送る
    await probe.senderToSoleAlly().operate(operateRequest([operations[1]!]))

    await waitForTag(b, 'second')
    await waitForTag(b, 'first')
    expect(requests).toHaveLength(2)
  })

  describe('送り手の欠番', () => {
    const senderActor = 'sender-actor'
    const otherSenderActor = 'other-sender-actor'
    function itemOperation(actor: string, seq: number): StampedOperation {
      return {
        id: uuidv7(),
        plugin: 'item',
        type: 'addItem',
        version: 1,
        user: 'feed',
        body: { id: `${actor}-${seq}`, name: `${actor} ${seq}` },
        actor,
        seq,
        lamport: seq,
      }
    }
    /** 欠番の取り寄せの要求を数える probe と、送り手を登録した端末 B */
    async function setupGap(
      getOperationsAfter: (
        request: OperationsAfterRequest,
        count: number
      ) => Messages['getOperationsAfter']['response'] = () =>
        noOperationsResponse()
    ) {
      const workspace = createWorkspace(server)
      const requests: OperationsAfterRequest[] = []
      const probe = await workspace.joinProbe({
        getPluginNames: () => pluginNamesResponse('item', 'sender', 'user'),
        getOperationsAfter(_, request) {
          requests.push(request)
          return getOperationsAfter(request, requests.length)
        },
        operate: () => null,
      })
      const b = await workspace.join(
        { item: itemPluginDef, sender: senderPluginDef },
        { user: 'alice' }
      )
      await workspace.waitForAllies()
      await waitFor(() => expect(requests).toHaveLength(1))
      const exposed = b.pluginRuntime.expose(b.plugins)
      for (const [senderId, actor, handle] of [
        ['0190f4a2-0000-7000-8000-00000000000a', senderActor, 'feed'],
        ['0190f4a2-0000-7000-8000-00000000000b', otherSenderActor, 'news'],
      ] as const) {
        await exposed.sender.operator.register({
          senderId,
          publicKey: 'P'.repeat(43),
          actor,
          handle,
          displayName: handle,
          allowed: [{ plugin: 'item', type: 'addItem' }],
        })
      }
      const send = (...operations: StampedOperation[]) =>
        probe.senderToSoleAlly().operate(operateRequest(operations))
      /** 取り寄せの周が終わり、欠番を覚えるまで待つ */
      const settle = () => new Promise((resolve) => setTimeout(resolve, 300))
      return { requests, send, settle, b }
    }

    test('1 回の配布に、覚えた欠番と、ほかの送り手の新しい欠番があれば取り寄せる', async () => {
      const { requests, send, settle } = await setupGap()
      await send(itemOperation(otherSenderActor, 1))
      await settle()
      await send(itemOperation(senderActor, 2))
      await waitFor(() => expect(requests).toHaveLength(2))
      await settle()
      await send(
        itemOperation(senderActor, 3),
        itemOperation(otherSenderActor, 3)
      )
      await waitFor(() => expect(requests).toHaveLength(3))
    })

    test('途中まで持っている送り手の欠番も、埋まらなければ覚える', async () => {
      const { requests, send, settle } = await setupGap()
      await send(itemOperation(senderActor, 1))
      await settle()
      await send(itemOperation(senderActor, 3))
      await waitFor(() => expect(requests).toHaveLength(2))
      await settle()
      await send(itemOperation(senderActor, 4))
      await settle()
      expect(requests).toHaveLength(2)
    })

    test('接続し直すと、覚えた欠番を忘れる', async () => {
      const { requests, send, settle, b } = await setupGap()
      await send(itemOperation(senderActor, 2))
      await waitFor(() => expect(requests).toHaveLength(2))
      await settle()
      b.disconnect()
      await b.connect()
      // 接続し直したときの取り寄せ
      await waitFor(() => expect(requests).toHaveLength(3))
      await settle()
      await send(itemOperation(senderActor, 3))
      await waitFor(() => expect(requests).toHaveLength(4))
    })

    test('どの ally も持たない送り手の欠番は、接続中に 2 回配られても 1 回だけ取り寄せる', async () => {
      const { requests, send, settle } = await setupGap()
      await send(itemOperation(senderActor, 2))
      await waitFor(() => expect(requests).toHaveLength(2))
      await settle()
      await send(itemOperation(senderActor, 3))
      await settle()
      expect(requests).toHaveLength(2)
    })

    test('メンバーの actor の欠番は、受信のたびに取り寄せる', async () => {
      const { requests, send, settle } = await setupGap()
      await send(itemOperation('member', 2))
      await waitFor(() => expect(requests).toHaveLength(2))
      await settle()
      await send(itemOperation('member', 3))
      await waitFor(() => expect(requests).toHaveLength(3))
    })

    test('欠番の取り寄せが失敗したあとは、同じ欠番の後ろの operation でもう 1 度取り寄せる', async () => {
      const { requests, send, settle } = await setupGap((_, count) => {
        if (count === 2) {
          throw new Error('the ally timed out')
        }
        return noOperationsResponse()
      })
      await send(itemOperation(senderActor, 2))
      await waitFor(() => expect(requests).toHaveLength(2))
      await settle()
      await send(itemOperation(senderActor, 3))
      await waitFor(() => expect(requests).toHaveLength(3))
      // 3 回目は成功したので、そのあとは取り寄せない
      await settle()
      await send(itemOperation(senderActor, 4))
      await settle()
      expect(requests).toHaveLength(3)
    })

    test('取り寄せで埋まった欠番は覚えない', async () => {
      const filler = itemOperation(senderActor, 1)
      const { requests, send, settle, b } = await setupGap((request, count) =>
        count === 2 ? respondFrom([filler], request) : noOperationsResponse()
      )
      await send(itemOperation(senderActor, 2))
      await waitFor(async () =>
        expect(
          await b.plugins.item.core.getItemIdByName(`${senderActor} 1`)
        ).not.toBeNull()
      )
      await settle()
      // seq 3 を飛ばして 4 を送ると、新しい欠番なので取り寄せる
      await send(itemOperation(senderActor, 4))
      await waitFor(() => expect(requests).toHaveLength(3))
    })
  })

  test('外枠の不正な operation の seq では、取り寄せを起こさない', async () => {
    const workspace = createWorkspace(server)
    const requests: OperationsAfterRequest[] = []
    const probe = await workspace.joinProbe({
      getPluginNames: () => pluginNamesResponse('label', 'tag'),
      getOperationsAfter(_, request) {
        requests.push(request)
        return noOperationsResponse()
      },
      operate: () => null,
    })
    const b = await workspace.join(pluginDefs)
    const invalid: unknown[] = []
    b.pluginRuntime.addEventListener('invalidOperation', ({ detail }) => {
      invalid.push(detail.operation)
    })
    await workspace.waitForAllies()
    await waitFor(() => expect(requests).toHaveLength(1))
    const getSummary = vi.spyOn(b.operationLog, 'getSummary')

    // seq が文字列 (受け取った値で欠番を見ると、0 < '5' で欠番とみなす)
    const operation = { ...probeTagOperation(5, 'invalid'), seq: '5' }
    await probe
      .senderToSoleAlly()
      .operate(operateRequest([operation as unknown as StampedOperation]))
    // ログの処理は 1 本の列なので、次の配布の応答が返った時点で、取り寄せが起きていれば summary を求めている
    await probe.senderToSoleAlly().operate(operateRequest([]))

    expect(invalid).toEqual([operation])
    expect(getSummary).not.toHaveBeenCalled()
    expect(requests).toHaveLength(1)
  })
})

describe('受信した operation の適用', () => {
  test('同じ operation を取り寄せと配布の両方で受信しても、consume は 1 回だけ行う', async () => {
    const workspace = createWorkspace(server)
    const operation = probeTagOperation(1, 'twice')
    const probe = await workspace.joinProbe({
      getPluginNames: () => pluginNamesResponse('label', 'tag'),
      getOperationsAfter: (_, request) => respondFrom([operation], request),
      operate: () => null,
    })
    const b = await workspace.createClient(pluginDefs)
    const consume = vi.spyOn(b.pluginManager.getPluginByName('tag')!, 'consume')
    await b.connect()
    await workspace.waitForAllies()

    // 取り寄せで届く
    await waitForTag(b, 'twice')
    // 配布でも届く (応答は、B が受信の処理を終えたあとで返る)
    await probe.senderToSoleAlly().operate(operateRequest([operation]))

    expect(
      consume.mock.calls.filter(([{ id }]) => id === operation.id)
    ).toHaveLength(1)
  })
})

describe('新しすぎる版の operation', () => {
  test('読み込んでいるスキーマより新しい版の operation は、未適用で残して中継し、その版を読み込んだ端末が適用する', async () => {
    const workspace = createWorkspace(server)
    // A と C は addItem の版 2、B は版 1
    const a = await workspace.join(itemV2PluginDefs)
    const b = await workspace.join(itemPluginDefs)
    const broken: { operation: StampedOperation; error: unknown }[] = []
    b.pluginRuntime.addEventListener('broken', ({ detail }) => {
      broken.push(detail)
    })
    await workspace.waitForAllies()

    await a.exposed.item.operator.addItem('new', false)

    await waitFor(() => expect(broken).toHaveLength(1))
    const [{ operation, error } = {}] = broken
    expect(operation).toMatchObject({
      plugin: 'item',
      type: 'addItem',
      version: 2,
    })
    expect(error).toBeInstanceOf(UnsupportedOperationError)
    expect(await b.operationLog.getUnapplied()).toEqual([operation])
    expect(await b.operationLog.getStatus(operation!.id)).toBe('broken')
    expect(await b.plugins.item.core.getItemNames()).toEqual([])

    // A がいない状態で C が参加し、B から取り寄せる
    a.disconnect()
    await workspace.waitForAllies()
    const c = await workspace.join(itemV2PluginDefs)
    await workspace.waitForAllies()

    await waitFor(async () =>
      expect(await c.plugins.item.core.getItemNames()).toEqual(['new'])
    )
    expect(await c.operationLog.getUnapplied()).toEqual([])
    // B では未適用のまま
    expect(await b.operationLog.getUnapplied()).toEqual([operation])
  })
})

/** probe から ally (1 台) に送った RPC の、その ally の結果 */
async function resultFrom<T>(
  probe: { soleAllyId: () => AllyId },
  call: Promise<{ responses: { [allyId in AllyId]: RawResult<T, string> } }>
) {
  const { responses } = await call
  return responses[probe.soleAllyId()]
}

describe('メッセージの版', () => {
  test('配布と取り寄せの要求は、最上位にコアの形式の版を持つ', async () => {
    const workspace = createWorkspace(server)
    const requests: unknown[] = []
    const received: unknown[] = []
    await workspace.joinProbe({
      getPluginNames: () => pluginNamesResponse('label', 'tag'),
      getOperationsAfter(_, request) {
        requests.push(request)
        return noOperationsResponse()
      },
      operate(_, request) {
        received.push(request)
        return null
      },
    })
    const a = await workspace.join(pluginDefs)
    await workspace.waitForAllies()

    await a.exposed.tag.operator.saveTag('todo', 'red')

    await waitFor(() => expect(received).toHaveLength(1))
    expect(received[0]).toMatchObject({ version: 1 })
    expect(Object.keys(received[0]!).sort()).toEqual(['operations', 'version'])
    // summary は組の配列で送る
    expect(requests[0]).toEqual({
      version: 1,
      plugins: expect.arrayContaining(['label', 'tag']),
      summary: [],
    })
  })

  test('取り寄せの要求の summary は組の配列で、同じ (plugin, actor) の組が重なれば最も小さい seq を使う', async () => {
    const workspace = createWorkspace(server)
    const b = await workspace.join(pluginDefs)
    for (const name of ['t1', 't2', 't3']) {
      await b.exposed.tag.operator.saveTag(name, 'red')
    }
    const probe = await workspace.joinProbe({
      getPluginNames: () => pluginNamesResponse(),
      getOperationsAfter: noOperationsResponse,
    })
    await workspace.waitForAllies()

    const result = await resultFrom(
      probe,
      probe.senderToSoleAlly().getOperationsAfter({
        version: coreFormatVersion,
        plugins: ['tag'],
        summary: [
          { plugin: 'tag', actor: b.actorId, seq: 2 },
          { plugin: 'tag', actor: b.actorId, seq: 1 },
        ],
      })
    )

    expect(result?.succeeded).toBe(true)
    expect(
      result?.succeeded && result.value.operations.map(({ seq }) => seq)
    ).toEqual([2, 3])
  })
})

describe('版の違う ally', () => {
  test('プラグインの一覧の応答の版が違う ally とは同期せず、1 回だけ通知する', async () => {
    const workspace = createWorkspace(server)
    const requests: unknown[] = []
    const received: unknown[] = []
    const probe = await workspace.joinProbe({
      // 版 2 の端末を模す (型の検査を迂回する)
      getPluginNames: () =>
        ({ version: 2, plugins: ['label', 'tag'] }) as never,
      getOperationsAfter(_, request) {
        requests.push(request)
        return {
          version: 2,
          operations: [probeTagOperation(1, 'from-v2')],
          hasMore: true,
        } as never
      },
      operate(_, request) {
        received.push(request)
        return null
      },
    })
    const a = await workspace.createClient(pluginDefs)
    const incompatible: { allyId: AllyId; version: unknown }[] = []
    const failed: string[] = []
    a.operationSync.addEventListener('incompatibleAlly', ({ detail }) => {
      incompatible.push(detail)
    })
    a.operationSync.addEventListener('failed', ({ detail }) => {
      failed.push(detail.method)
    })
    await a.connect()
    await workspace.waitForAllies()
    // プラグインの一覧と取り寄せの両方の応答で版の違いを知る
    await waitFor(() => expect(requests).toHaveLength(1))
    await waitFor(() => expect(incompatible).toHaveLength(1))

    await a.exposed.tag.operator.saveTag('todo', 'red')
    // A の送信の列が進む時間をとる (probe からの要求への応答が返った時点で、送るなら送っている)
    await resultFrom(
      probe,
      probe.senderToSoleAlly().getOperationsAfter({
        version: coreFormatVersion,
        plugins: [],
        summary: [],
      })
    )

    expect(incompatible).toEqual([{ allyId: [...a.allyIds][0], version: 2 }])
    expect(received).toEqual([])
    // 取り寄せの応答を適用せず、続きも求めない
    expect(requests).toHaveLength(1)
    expect(await a.plugins.tag.core.getTagByName('from-v2')).toBeNull()
    expect(failed).toEqual([])
  })

  test('版の違う ally を通知したあとで欠番を検知しても、その ally には取り寄せを求めない', async () => {
    const workspace = createWorkspace(server)
    const incompatibleRequests: unknown[] = []
    const incompatibleProbe = await workspace.joinProbe({
      // 版 2 の端末を模す (型の検査を迂回する)
      getPluginNames: () =>
        ({ version: 2, plugins: ['label', 'tag'] }) as never,
      getOperationsAfter(_, request) {
        incompatibleRequests.push(request)
        return { version: 2, operations: [], hasMore: false } as never
      },
    })
    const a = await workspace.createClient(pluginDefs)
    const incompatible: AllyId[] = []
    a.operationSync.addEventListener('incompatibleAlly', ({ detail }) => {
      incompatible.push(detail.allyId)
    })
    await a.connect()
    await workspace.waitForAllies()
    await waitFor(() => expect(incompatible).toHaveLength(1))
    // 版の違いを知る前に送った、検知したときの取り寄せ
    await waitFor(() => expect(incompatibleRequests).toHaveLength(1))
    const aId = incompatibleProbe.soleAllyId()

    const operations = [
      probeTagOperation(1, 'first'),
      probeTagOperation(2, 'second'),
    ]
    let available: StampedOperation[] = []
    const requests: OperationsAfterRequest[] = []
    const probe = await workspace.joinProbe({
      getPluginNames: () => pluginNamesResponse('label', 'tag'),
      getOperationsAfter(_, request) {
        requests.push(request)
        return respondFrom(available, request)
      },
      operate: () => null,
    })
    await workspace.waitForAllies()
    // A がこの probe を検知したときの取り寄せ (この時点では何も返さない) を待つ
    await waitFor(() => expect(requests).toHaveLength(1))

    available = operations
    // seq 1 を飛ばして seq 2 だけを送る。A は接続中の ally から、検知した順 (版の違う ally、この probe) に 1 台ずつ取り寄せる
    await probe
      .connection()
      .getSender([aId])
      .operate(operateRequest([operations[1]!]))

    await waitForTag(a, 'first')
    expect(requests).toHaveLength(2)
    expect(incompatibleRequests).toHaveLength(1)
  })

  test('プラグインの一覧の応答に版を持たない ally は、版の違う ally として扱う', async () => {
    const workspace = createWorkspace(server)
    const received: unknown[] = []
    const probe = await workspace.joinProbe({
      // この change より前の端末を模す (名前の配列を返す)
      getPluginNames: () => ['label', 'tag'] as never,
      getOperationsAfter: noOperationsResponse,
      operate(_, request) {
        received.push(request)
        return null
      },
    })
    const a = await workspace.createClient(pluginDefs)
    const incompatible: { allyId: AllyId; version: unknown }[] = []
    a.operationSync.addEventListener('incompatibleAlly', ({ detail }) => {
      incompatible.push(detail)
    })
    await a.connect()
    await workspace.waitForAllies()
    await waitFor(() => expect(incompatible).toHaveLength(1))

    await a.exposed.tag.operator.saveTag('todo', 'red')
    await resultFrom(
      probe,
      probe.senderToSoleAlly().getOperationsAfter({
        version: coreFormatVersion,
        plugins: [],
        summary: [],
      })
    )

    expect(incompatible).toEqual([
      { allyId: [...a.allyIds][0], version: undefined },
    ])
    expect(received).toEqual([])
  })
})

describe('版の違う要求', () => {
  test('版の違う配布は、記録も consume もしない', async () => {
    const workspace = createWorkspace(server)
    const b = await workspace.join(pluginDefs)
    const probe = await workspace.joinProbe({
      getPluginNames: () => pluginNamesResponse('label', 'tag'),
      getOperationsAfter: noOperationsResponse,
    })
    await workspace.waitForAllies()

    const result = await resultFrom(
      probe,
      probe.senderToSoleAlly().operate({
        version: 2,
        operations: [probeTagOperation(1, 'from-v2')],
      } as never)
    )

    expect(result).toEqual({ succeeded: true, value: null })
    expect(await b.operationLog.getSummary(['tag'])).toEqual({ tag: {} })
    expect(await b.plugins.tag.core.getTagByName('from-v2')).toBeNull()
  })

  test('版の違う取り寄せの要求には、自身の版と空の operation の並びを、続きが無いものとして応答する', async () => {
    const workspace = createWorkspace(server)
    const b = await workspace.join(pluginDefs)
    await b.exposed.tag.operator.saveTag('todo', 'red')
    const probe = await workspace.joinProbe({
      getPluginNames: () => pluginNamesResponse(),
      getOperationsAfter: noOperationsResponse,
    })
    await workspace.waitForAllies()

    const result = await resultFrom(
      probe,
      probe.senderToSoleAlly().getOperationsAfter({
        version: 2,
        plugins: ['label', 'tag'],
        summary: [],
      } as never)
    )

    expect(result).toEqual({
      succeeded: true,
      value: { version: 1, operations: [], hasMore: false },
    })
  })
})

describe('メッセージの検査', () => {
  test('operation の並びが配列でない配布は、何も記録せずに失敗を応答する', async () => {
    const workspace = createWorkspace(server)
    const b = await workspace.join(pluginDefs)
    const probe = await workspace.joinProbe({
      getPluginNames: () => pluginNamesResponse('label', 'tag'),
      getOperationsAfter: noOperationsResponse,
    })
    await workspace.waitForAllies()
    const operation = probeTagOperation(1, 'invalid')

    for (const request of [
      { version: 1, operations: { 0: operation } },
      { version: 1, operations: [operation], extra: 1 },
    ]) {
      const result = await resultFrom(
        probe,
        probe.senderToSoleAlly().operate(request as never)
      )
      expect(result?.succeeded).toBe(false)
    }

    expect(await b.operationLog.getSummary(['tag'])).toEqual({ tag: {} })
  })

  test('形の合わない取り寄せの要求には、失敗を応答する', async () => {
    const workspace = createWorkspace(server)
    await workspace.join(pluginDefs)
    const probe = await workspace.joinProbe({
      getPluginNames: () => pluginNamesResponse(),
      getOperationsAfter: noOperationsResponse,
    })
    await workspace.waitForAllies()

    const result = await resultFrom(
      probe,
      probe.senderToSoleAlly().getOperationsAfter({
        version: 1,
        plugins: ['tag'],
        summary: { tag: {} },
      } as never)
    )

    expect(result).toMatchObject({
      succeeded: false,
      error: expect.stringContaining(
        'invalid getOperationsAfter request at summary: expected array'
      ),
    })
  })

  test('取り寄せの応答に含まれる外枠の不正な operation だけを捨て、他の operation は記録・適用する', async () => {
    const workspace = createWorkspace(server)
    const valid = [
      probeTagOperation(1, 'first'),
      probeTagOperation(2, 'second'),
    ]
    const invalid = { ...probeTagOperation(3, 'invalid'), lamport: 0 }
    await workspace.joinProbe({
      getPluginNames: () => pluginNamesResponse('label', 'tag'),
      getOperationsAfter: () => ({
        version: coreFormatVersion,
        operations: [valid[0]!, invalid, valid[1]!],
        hasMore: false,
      }),
    })
    const b = await workspace.createClient(pluginDefs)
    const invalidOperations: unknown[] = []
    b.pluginRuntime.addEventListener('invalidOperation', ({ detail }) => {
      invalidOperations.push(detail.operation)
    })
    await b.connect()

    await waitForTag(b, 'first')
    await waitForTag(b, 'second')
    expect(invalidOperations).toEqual([invalid])
    expect(await b.operationLog.getSummary(['tag'])).toEqual({ tag: { P: 2 } })
  })

  test('形の合わない応答は、その ally とのやりとりの失敗にする', async () => {
    const workspace = createWorkspace(server)
    const received: unknown[] = []
    await workspace.joinProbe({
      getPluginNames: () => ({ version: 1, plugins: 'tag' }) as never,
      getOperationsAfter: () =>
        ({ version: 1, operations: {}, hasMore: false }) as never,
      operate(_, request) {
        received.push(request)
        return null
      },
    })
    const b = await workspace.createClient(pluginDefs)
    const failed: { method: string; error: unknown }[] = []
    const incompatible: unknown[] = []
    b.operationSync.addEventListener('failed', ({ detail }) => {
      failed.push(detail)
    })
    b.operationSync.addEventListener('incompatibleAlly', ({ detail }) => {
      incompatible.push(detail)
    })
    await b.connect()

    await waitFor(() => expect(failed).toHaveLength(2))
    expect(
      failed
        .map(({ method, error }) => [method, (error as Error).message])
        .sort()
    ).toEqual([
      [
        'getOperationsAfter',
        'invalid getOperationsAfter response at operations: expected array',
      ],
      [
        'getPluginNames',
        'invalid getPluginNames response at plugins: expected array',
      ],
    ])
    expect(incompatible).toEqual([])
    // プラグインの一覧が分からないので送らない
    await b.exposed.tag.operator.saveTag('todo', 'red')
    expect(received).toEqual([])
  })
})
