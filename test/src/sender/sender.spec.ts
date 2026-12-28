import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import {
  decodeSenderCredential,
  encodeSenderCredential,
  type SenderCredential,
} from '@nomie/client-core/sender-credential.ts'
import {
  initSender,
  openSender,
  SenderRevokedError,
  SendTooLargeError,
  type Sender,
} from '@nomie/sender/index.ts'
import { createWorkspace, startRelayServer } from '../helper/c2c.ts'
import { tagPluginDef } from '@nomie/client-core/plugin/builtin/tag/index.ts'
import { itemPluginDef } from '../helper/plugin.ts'

const port = 48726

let server: Awaited<ReturnType<typeof startRelayServer>>
let dir: string
let opened: Sender[] = []

beforeEach(async () => {
  server = await startRelayServer(port)
  dir = await mkdtemp(join(tmpdir(), 'nomie-sender-'))
})

afterEach(async () => {
  await Promise.all(opened.map((sender) => sender.close()))
  opened = []
  server.close()
  await rm(dir, { recursive: true, force: true })
})

const plugins = { item: itemPluginDef }

/** メンバーを 1 台つなぎ、投函者を登録して、送り手の資格を作る */
async function setup(
  overrides: Partial<SenderCredential> = {},
  dbName = 'sender.db'
) {
  const workspace = createWorkspace(server)
  const member = await workspace.joinProbe({})
  const dropper = await member.connection().registerDropper()
  const credential = encodeSenderCredential({
    url: server.url,
    dropper: dropper.credential,
    actor: 'sender-actor',
    handle: 'rss',
    allowed: [{ plugin: 'item', type: 'addItem' }],
    ...overrides,
  })
  const dbPath = join(dir, dbName)
  await initSender({ credential, dbPath })
  return { member, dropper, dbPath }
}

async function open(
  dbPath: string,
  defs: Parameters<typeof openSender>[0]['plugins'] = plugins
) {
  const sender = await openSender({ dbPath, plugins: defs })
  opened.push(sender)
  return sender
}

function readBodies(member: Awaited<ReturnType<typeof setup>>['member']) {
  return member
    .connection()
    .fetchDrops(0)
    .then(({ drops }) =>
      drops.map((drop) => ('body' in drop ? drop.body : drop))
    )
}

describe('送り手の資格', () => {
  test('書いた資格を読むと同じ中身になり、接頭辞か中身が違えば投げる', () => {
    const credential: SenderCredential = {
      url: 'ws://example.invalid',
      dropper: 'pinipi-dropper.1.x',
      actor: 'a',
      handle: 'rss',
      allowed: [{ plugin: 'item', type: 'addItem' }],
    }
    const text = encodeSenderCredential(credential)
    expect(text.startsWith('nomie-sender.1.')).toBe(true)
    expect(decodeSenderCredential(text)).toStrictEqual(credential)
    expect(() => decodeSenderCredential(text.replace('.1.', '.2.'))).toThrow()
    expect(() => decodeSenderCredential('nomie-sender.1.!!')).toThrow()
    expect(() =>
      decodeSenderCredential(
        'nomie-sender.1.' +
          Buffer.from(JSON.stringify({ ...credential, allowed: [1] })).toString(
            'base64url'
          )
      )
    ).toThrow()
  })
})

describe('送り手の DB', () => {
  test('作るときに DB が既にあれば失敗し、開くときに無ければ失敗する', async () => {
    const { dropper, dbPath } = await setup()
    const credential = encodeSenderCredential({
      url: server.url,
      dropper: dropper.credential,
      actor: 'a',
      handle: 'rss',
      allowed: [],
    })
    await expect(initSender({ credential, dbPath })).rejects.toThrow(
      'already exists'
    )
    await expect(
      openSender({ dbPath: join(dir, 'missing.db'), plugins })
    ).rejects.toThrow('does not exist')
  })
})

describe('送る', () => {
  test('1 回の send が 1 件の投函になり、seq と lamport は (プラグインごとに) 1 から続き、user は資格の handle', async () => {
    const { member, dbPath } = await setup()
    const sender = await open(dbPath)

    expect(
      await sender.send([
        { plugin: 'item', type: 'addItem', body: { id: 'i1', name: 'a' } },
        { plugin: 'item', type: 'addItem', body: { id: 'i2', name: 'b' } },
      ])
    ).toStrictEqual({ pending: 0 })
    expect(
      await sender.send([
        { plugin: 'item', type: 'addItem', body: { id: 'i3', name: 'c' } },
      ])
    ).toStrictEqual({ pending: 0 })

    const bodies = (await readBodies(member)) as {
      version: number
      coreVersion: number
      plugin: string
      operations: { [key in string]: unknown }[]
    }[]
    expect(
      bodies.map(({ version, coreVersion, plugin }) => ({
        version,
        coreVersion,
        plugin,
      }))
    ).toStrictEqual([
      { version: 1, coreVersion: 1, plugin: 'item' },
      { version: 1, coreVersion: 1, plugin: 'item' },
    ])
    const operations = bodies.flatMap(({ operations }) => operations)
    expect(
      operations.map(
        ({ plugin, actor, seq, lamport, type, version, user, body }) => ({
          plugin,
          actor,
          seq,
          lamport,
          type,
          version,
          user,
          body,
        })
      )
    ).toStrictEqual([
      {
        plugin: 'item',
        actor: 'sender-actor',
        seq: 1,
        lamport: 1,
        type: 'addItem',
        version: 1,
        user: 'rss',
        body: { id: 'i1', name: 'a' },
      },
      {
        plugin: 'item',
        actor: 'sender-actor',
        seq: 2,
        lamport: 2,
        type: 'addItem',
        version: 1,
        user: 'rss',
        body: { id: 'i2', name: 'b' },
      },
      {
        plugin: 'item',
        actor: 'sender-actor',
        seq: 3,
        lamport: 3,
        type: 'addItem',
        version: 1,
        user: 'rss',
        body: { id: 'i3', name: 'c' },
      },
    ])
    expect(new Set(operations.map(({ id }) => id)).size).toBe(3)
  })

  test('開き直しても seq は続く', async () => {
    const { member, dbPath } = await setup()
    const first = await open(dbPath)
    await first.send([
      { plugin: 'item', type: 'addItem', body: { id: 'i1', name: 'a' } },
    ])
    await first.close()
    const second = await open(dbPath)
    await second.send([
      { plugin: 'item', type: 'addItem', body: { id: 'i2', name: 'b' } },
    ])
    const bodies = (await readBodies(member)) as {
      operations: { seq: number }[]
    }[]
    expect(
      bodies.flatMap(({ operations }) => operations.map(({ seq }) => seq))
    ).toStrictEqual([1, 2])
  })

  test('資格に無い type・送ってよいと宣言していない type・スキーマに合わない body・2 つのプラグイン・空は、送らずに投げる', async () => {
    const { member, dbPath } = await setup({
      allowed: [
        { plugin: 'item', type: 'addItem' },
        { plugin: 'item', type: 'addNote' },
        { plugin: 'tag', type: 'saveTag' },
      ],
    })
    const sender = await open(dbPath, {
      item: itemPluginDef,
      tag: tagPluginDef,
    })

    await expect(
      sender.send([
        { plugin: 'item', type: 'addBrokenItem', body: { id: 'i', name: 'a' } },
      ])
    ).rejects.toThrow('not allowed')
    await expect(
      sender.send([
        { plugin: 'item', type: 'addNote', body: { itemId: 'i', text: 't' } },
      ])
    ).rejects.toThrow('not declared as sendable')
    await expect(
      sender.send([
        { plugin: 'item', type: 'addItem', body: { id: 1, name: 'a' } },
      ])
    ).rejects.toThrow('invalid body of item.addItem at id')
    await expect(
      sender.send([
        { plugin: 'item', type: 'addItem', body: { id: 'i', name: 'a' } },
        { plugin: 'tag', type: 'saveTag', body: {} },
      ])
    ).rejects.toThrow('one plugin')
    await expect(sender.send([])).rejects.toThrow('no items')

    // 何も送らず、seq も振っていない
    await sender.send([
      { plugin: 'item', type: 'addItem', body: { id: 'i1', name: 'a' } },
    ])
    const bodies = (await readBodies(member)) as {
      operations: { seq: number }[]
    }[]
    expect(
      bodies.flatMap(({ operations }) => operations.map(({ seq }) => seq))
    ).toStrictEqual([1])
  })

  test('封が大きすぎれば、送らず seq も振らずに SendTooLargeError', async () => {
    const { member, dbPath } = await setup()
    const sender = await open(dbPath)
    await expect(
      sender.send([
        {
          plugin: 'item',
          type: 'addItem',
          body: { id: 'i', name: 'x'.repeat(70 * 1024) },
        },
      ])
    ).rejects.toThrow(SendTooLargeError)
    expect(await sender.flush()).toStrictEqual({ pending: 0 })
    await sender.send([
      { plugin: 'item', type: 'addItem', body: { id: 'i1', name: 'a' } },
    ])
    const bodies = (await readBodies(member)) as {
      operations: { seq: number }[]
    }[]
    expect(
      bodies.flatMap(({ operations }) => operations.map(({ seq }) => seq))
    ).toStrictEqual([1])
  })

  test('つながらなければ未送の列に残し、URL を変えて flush すると古い順に送る', async () => {
    const { member, dbPath } = await setup({ url: 'ws://localhost:1' })
    const sender = await open(dbPath)
    expect(
      await sender.send([
        { plugin: 'item', type: 'addItem', body: { id: 'i1', name: 'a' } },
      ])
    ).toStrictEqual({ pending: 1 })
    expect(
      await sender.send([
        { plugin: 'item', type: 'addItem', body: { id: 'i2', name: 'b' } },
      ])
    ).toStrictEqual({ pending: 2 })
    expect(await readBodies(member)).toStrictEqual([])

    await sender.setServerUrl(server.url)
    expect(await sender.flush()).toStrictEqual({ pending: 0 })
    const bodies = (await readBodies(member)) as {
      operations: { body: { id: string } }[]
    }[]
    expect(
      bodies.flatMap(({ operations }) => operations.map(({ body }) => body.id))
    ).toStrictEqual(['i1', 'i2'])

    // URL は DB に残る
    await sender.close()
    const reopened = await open(dbPath)
    expect(
      await reopened.send([
        { plugin: 'item', type: 'addItem', body: { id: 'i3', name: 'c' } },
      ])
    ).toStrictEqual({ pending: 0 })
  })

  test('取り消された送り手は SenderRevokedError で、投函は未送の列に残る', async () => {
    const { member, dropper, dbPath } = await setup()
    const sender = await open(dbPath)
    await member.connection().revokeDropper(dropper.dropperId)
    await expect(
      sender.send([
        { plugin: 'item', type: 'addItem', body: { id: 'i1', name: 'a' } },
      ])
    ).rejects.toThrow(SenderRevokedError)
    await expect(sender.flush()).rejects.toThrow(SenderRevokedError)
  })

  test('閉じたあとの呼び出しは投げる', async () => {
    const { dbPath } = await setup()
    const sender = await open(dbPath)
    await sender.close()
    await expect(sender.flush()).rejects.toThrow('closed')
  })
})
