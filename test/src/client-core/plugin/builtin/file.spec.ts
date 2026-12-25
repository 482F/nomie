import { describe, expect, test } from 'vitest'
import { uuidv7, uuidv7Timestamp } from '@my/util/id/uuidv7.ts'
import { NotAllowedError } from '@nomie/client-core/errors.ts'
import * as blobRefsTable from '@nomie/client-core/plugin/builtin/blobRefs/table.ts'
import type { FileInput } from '@nomie/client-core/plugin/builtin/file/index.ts'
import {
  mediaTypeOfName,
  unknownMediaType,
} from '@nomie/client-core/plugin/builtin/file/media-type.ts'
import * as fileTable from '@nomie/client-core/plugin/builtin/file/table.ts'
import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import * as searchableTable from '@nomie/client-core/plugin/builtin/searchable/table.ts'
import type {
  OperationBody,
  StampedOperation,
} from '@nomie/client-core/plugin/type.ts'
import { setupPlugins } from '../../../helper/client-core.ts'

type FileId = fileTable.FileRow['id']

const blob = (n: number) => `b1-${String(n).padStart(64, '0')}`

const photo: FileInput = {
  name: 'photo.JPG',
  size: 10,
  lastModified: 1_700_000_000_000,
  created: 1_600_000_000_000,
  blob: blob(1),
}

/** ビルトインのプラグインを読み込んだ端末 */
async function setup({ user = null }: { user?: string | null } = {}) {
  const context = await setupPlugins(builtinPluginDefs, { user })
  const exposed = context.pluginRuntime.expose(context.plugins)
  return {
    ...context,
    exposed,
    /** ログの operation を (lamport, id) の順に返す */
    async fetchOperations(): Promise<StampedOperation[]> {
      const rows = await context.sqlStore.sql`
        SELECT id, plugin, actor, seq, lamport, type, version, user, body
        FROM operations ORDER BY lamport, id
      `.fetch<Omit<StampedOperation, 'body'> & { body: string }>()
      return rows.map((row) => ({
        ...row,
        body: JSON.parse(row.body) as OperationBody,
      }))
    },
    /** ファイルを足し、その ID と add の operation の id を返す */
    async add(file: FileInput, recordId: string | null = null) {
      const fileId = fileTable.files.columns.id.as(uuidv7())
      await exposed.file.operator.add(file, recordId, fileId)
      const operation = (await this.fetchOperations()).at(-1)!
      return { fileId, addId: operation.id }
    },
    /** その record に付いているファイルの ID */
    async attachedIds(recordId: string) {
      return (await context.plugins.file.core.getAttached([recordId])).map(
        ({ file }) => file.id
      )
    },
    async blobRefs() {
      return await context.sqlStore.table(blobRefsTable.refs)
        .select`ORDER BY record_id, blob`
    },
    async searchable() {
      return await context.sqlStore.table(searchableTable.records)
        .select`WHERE source = ${'file'} ORDER BY id`
    },
  }
}

type Terminal = Awaited<ReturnType<typeof setup>>

/** 2 つの端末に、互いに持っていない operation を受信させる */
async function sync(a: Terminal, b: Terminal) {
  await b.pluginRuntime.applyReceived(await a.fetchOperations())
  await a.pluginRuntime.applyReceived(await b.fetchOperations())
}

/** 他の端末 (actor Y) で生成された file の operation。lamport は省略すると seq と同じ */
function remote(
  props: Pick<StampedOperation, 'type' | 'body' | 'seq'> &
    Partial<StampedOperation>
): StampedOperation {
  return {
    id: uuidv7(),
    plugin: 'file',
    actor: 'Y',
    lamport: props.seq,
    version: 1,
    user: null,
    ...props,
  }
}

/** remote の add の body */
const addBody = (
  fileId: string,
  overrides: Partial<OperationBody> = {}
): OperationBody => ({
  fileId,
  name: 'a.txt',
  size: 1,
  lastModified: 0,
  created: null,
  blob: blob(1),
  recordId: null,
  ...overrides,
})

describe('file', () => {
  describe('ファイルを足す', () => {
    test('足したファイルの名前・大きさ・日時・番号・足した人・登録日時を読め、中身を使う record として登録し、検索対象にする', async () => {
      const context = await setup({ user: 'alice' })

      const { fileId, addId } = await context.add(photo)

      expect(await context.plugins.file.core.getFile(fileId)).toStrictEqual({
        id: fileId,
        removed: false,
        ...photo,
        addedBy: 'alice',
        addedAt: uuidv7Timestamp(addId),
      })
      expect(await context.blobRefs()).toEqual([
        expect.objectContaining({
          recordId: fileId,
          blob: blob(1),
          mediaType: 'image/jpeg',
          size: 10,
        }),
      ])
      expect(await context.searchable()).toStrictEqual([
        {
          id: fileId,
          source: 'file',
          type: 'files',
          createdAt: uuidv7Timestamp(addId),
        },
      ])
    })

    test('作成日時が取れないファイルは、作成日時が null で残る', async () => {
      const context = await setup()

      const { fileId } = await context.add({ ...photo, created: null })

      expect(await context.plugins.file.core.getFile(fileId)).toMatchObject({
        created: null,
      })
    })

    test('add は、ファイルの ID・名前・大きさ・日時・番号・付ける record の ID だけを body に持つ add を 1 つ返し、ID を渡さなければ作る', async () => {
      const { plugins } = await setup()

      const operations = await plugins.file.operation.add(
        photo,
        'record-1',
        null
      )

      expect(operations).toHaveLength(1)
      const [operation] = operations
      expect(operation!.type).toBe('add')
      expect(operation!.body).toStrictEqual({
        fileId: expect.any(String),
        ...photo,
        recordId: 'record-1',
      })
      expect(
        (await plugins.file.operation.add(photo, null, null))[0]!.body['fileId']
      ).not.toBe(operation!.body['fileId'])
    })

    test('record を渡して足すと、同じ operation でその record に付く', async () => {
      const context = await setup()

      const { fileId } = await context.add(photo, 'record-1')

      expect(await context.attachedIds('record-1')).toEqual([fileId])
      expect(await context.fetchOperations()).toHaveLength(1)
    })

    test('大きさ 0 のファイルは足せる', async () => {
      const context = await setup()

      const { fileId } = await context.add({ ...photo, size: 0 })

      expect(await context.plugins.file.core.getFile(fileId)).toMatchObject({
        size: 0,
      })
    })

    test('負の大きさの add は reject して何も記録せず、受信した負の大きさの add は ignored になる', async () => {
      const context = await setup()
      await expect(
        context.exposed.file.operator.add({ ...photo, size: -1 }, null, null)
      ).rejects.toThrow('invalid file size: -1')
      expect(await context.fetchOperations()).toEqual([])
      const fileId = 'remote-file'
      const add = remote({
        type: 'add',
        body: addBody(fileId, { size: -1 }),
        seq: 1,
      })

      await context.pluginRuntime.applyReceived([add])

      expect(await context.operationLog.getStatus(add.id)).toBe('ignored')
      expect(
        await context.plugins.file.core.getFile(fileId as FileId)
      ).toBeNull()
    })

    test('無いファイルの getFile は null', async () => {
      const { plugins } = await setup()

      expect(await plugins.file.core.getFile('none' as FileId)).toBeNull()
    })
  })

  describe('付け外し', () => {
    test('付けると付いたファイルとして返り、外すと返らない。外した組も行を残す', async () => {
      const context = await setup()
      const { fileId } = await context.add(photo)

      await context.exposed.file.operator.attach(fileId, 'record-1')
      expect(await context.attachedIds('record-1')).toEqual([fileId])
      await context.exposed.file.operator.detach(fileId, 'record-1')

      expect(await context.attachedIds('record-1')).toEqual([])
      expect(
        await context.sqlStore.table(fileTable.fileRecords).select``
      ).toEqual([
        expect.objectContaining({
          fileId,
          recordId: 'record-1',
          attached: false,
        }),
      ])
    })

    test('add で付けた組は、後の detach で外れる', async () => {
      const context = await setup()
      const { fileId } = await context.add(photo, 'record-1')

      await context.exposed.file.operator.detach(fileId, 'record-1')

      expect(await context.attachedIds('record-1')).toEqual([])
    })

    test('getAttached は、渡した record に付いたファイルを (record の ID, ファイル) の組で、record の ID と登録日時の順に返す', async () => {
      const context = await setup()
      const first = await context.add({ ...photo, name: 'first' }, 'record-2')
      const second = await context.add({ ...photo, name: 'second' }, 'record-2')
      const other = await context.add({ ...photo, name: 'other' }, 'record-1')
      await context.add({ ...photo, name: 'not asked' }, 'record-3')

      const attached = await context.plugins.file.core.getAttached([
        'record-2',
        'record-1',
      ])

      expect(
        attached.map(({ recordId, file }) => [recordId, file.id, file.name])
      ).toEqual([
        ['record-1', other.fileId, 'other'],
        ['record-2', first.fileId, 'first'],
        ['record-2', second.fileId, 'second'],
      ])
      expect(await context.plugins.file.core.getAttached([])).toEqual([])
    })

    test('2 つの端末で、ファイルより先に届いた付け外しは waiting になり、ファイルが届くと applied になる', async () => {
      const context = await setup()
      const fileId = 'remote-file'
      const add = remote({ type: 'add', body: addBody(fileId), seq: 1 })
      const attach = remote({
        type: 'attach',
        body: { fileId, recordId: 'record-1' },
        seq: 2,
      })

      await context.pluginRuntime.applyReceived([attach])
      expect(await context.operationLog.getStatus(attach.id)).toBe('waiting')
      await context.pluginRuntime.applyReceived([add])

      expect(await context.operationLog.getStatus(attach.id)).toBe('applied')
      expect(await context.attachedIds('record-1')).toEqual([fileId])
    })

    test('付け外しは、足していない人もできる', async () => {
      const context = await setup({ user: 'alice' })
      const { fileId } = await context.add(photo)
      context.currentUser.set('bob')

      await context.exposed.file.operator.attach(fileId, 'record-1')

      expect(await context.attachedIds('record-1')).toEqual([fileId])
    })
  })

  describe('消す', () => {
    test('消したファイルは ID と消した印だけを返し、付いたファイルにも検索対象にも出ず、中身を使う record から外れる', async () => {
      const context = await setup({ user: 'alice' })
      const { fileId, addId } = await context.add(photo, 'record-1')

      await context.exposed.file.operator.remove(fileId)

      expect(await context.plugins.file.core.getFile(fileId)).toStrictEqual({
        id: fileId,
        removed: true,
      })
      expect(await context.attachedIds('record-1')).toEqual([])
      expect(await context.searchable()).toEqual([])
      expect(await context.blobRefs()).toEqual([])
      expect(
        await context.sqlStore.table(fileTable.files).select``
      ).toStrictEqual([
        {
          id: fileId,
          name: null,
          size: null,
          lastModified: null,
          created: null,
          blob: null,
          addedBy: 'alice',
          addedAt: uuidv7Timestamp(addId),
          removed: true,
          operationId: addId,
          lamport: 1,
        },
      ])
    })

    test('足していない人の remove は NotAllowedError で reject し、受信したものは ignored になり、ファイルは残る', async () => {
      const context = await setup({ user: 'alice' })
      const { fileId } = await context.add(photo)
      context.currentUser.set('bob')
      expect(await context.exposed.file.can.remove(fileId)).toBe(false)
      await expect(
        context.exposed.file.operator.remove(fileId)
      ).rejects.toThrow(NotAllowedError)
      const remove = remote({
        type: 'remove',
        body: { fileId },
        seq: 1,
        lamport: 2,
        user: 'bob',
      })

      await context.pluginRuntime.applyReceived([remove])

      expect(await context.operationLog.getStatus(remove.id)).toBe('ignored')
      expect(await context.plugins.file.core.getFile(fileId)).toMatchObject({
        removed: false,
        name: photo.name,
      })
      context.currentUser.set('alice')
      expect(await context.exposed.file.can.remove(fileId)).toBe(true)
    })

    test('足した人が null のファイルは、user が null の remove で消せる', async () => {
      const context = await setup()
      const { fileId } = await context.add(photo)

      await context.exposed.file.operator.remove(fileId)

      expect(await context.plugins.file.core.getFile(fileId)).toMatchObject({
        removed: true,
      })
    })

    test('ファイルより先に受信した remove は waiting になり、ファイルが届くと applied になる', async () => {
      const context = await setup()
      const fileId = 'remote-file'
      const add = remote({
        type: 'add',
        body: addBody(fileId),
        seq: 1,
        user: 'alice',
      })
      const remove = remote({
        type: 'remove',
        body: { fileId },
        seq: 2,
        user: 'alice',
      })

      await context.pluginRuntime.applyReceived([remove])
      expect(await context.operationLog.getStatus(remove.id)).toBe('waiting')
      await context.pluginRuntime.applyReceived([add])

      expect(await context.operationLog.getStatus(remove.id)).toBe('applied')
      expect(await context.plugins.file.core.getFile(fileId as FileId)).toEqual(
        { id: fileId, removed: true }
      )
    })

    test('2 つの端末で、消した後に届いた前の attach は組に記録するが、付いたファイルに出ない', async () => {
      const a = await setup()
      const b = await setup()
      const { fileId } = await a.add(photo)
      await sync(a, b)

      await b.exposed.file.operator.attach(fileId, 'record-1')
      await a.exposed.file.operator.remove(fileId)
      await sync(a, b)

      for (const terminal of [a, b]) {
        expect(await terminal.attachedIds('record-1')).toEqual([])
        expect(
          await terminal.sqlStore.table(fileTable.fileRecords).select``
        ).toEqual([expect.objectContaining({ fileId, attached: true })])
      }
    })

    test('同じ中身を使う別のファイルがあれば、片方を消しても中身を使う record は残る', async () => {
      const context = await setup()
      const first = await context.add(photo)
      const second = await context.add({ ...photo, name: 'copy.jpg' })

      await context.exposed.file.operator.remove(first.fileId)

      expect(await context.blobRefs()).toEqual([
        expect.objectContaining({ recordId: second.fileId, blob: blob(1) }),
      ])
    })
  })

  describe('同じ ID の add', () => {
    test('後の add は何も変えず、組も付けない', async () => {
      const context = await setup({ user: 'alice' })
      const { fileId } = await context.add(photo)
      const later = remote({
        type: 'add',
        body: addBody(fileId, { name: 'later', recordId: 'record-1' }),
        seq: 1,
        lamport: 5,
        user: 'bob',
      })

      await context.pluginRuntime.applyReceived([later])

      expect(await context.operationLog.getStatus(later.id)).toBe('applied')
      expect(await context.plugins.file.core.getFile(fileId)).toMatchObject({
        name: photo.name,
        addedBy: 'alice',
      })
      expect(await context.attachedIds('record-1')).toEqual([])
    })

    test('ログの順で後の add・それへの remove・前の add の順に届くと、前の add で作り直し、remove の結果はログの順に受け取ったときと同じになる', async () => {
      const fileId = 'shared-file'
      const earlier = remote({
        type: 'add',
        body: addBody(fileId, { name: 'by alice' }),
        seq: 1,
        lamport: 1,
        user: 'alice',
      })
      const later = remote({
        type: 'add',
        body: addBody(fileId, { name: 'by mallory' }),
        actor: 'Z',
        seq: 1,
        lamport: 2,
        user: 'mallory',
      })
      const remove = remote({
        type: 'remove',
        body: { fileId },
        actor: 'Z',
        seq: 2,
        lamport: 3,
        user: 'mallory',
      })
      const inOrder = await setup()
      await inOrder.pluginRuntime.applyReceived([earlier, later, remove])
      const reversed = await setup()

      await reversed.pluginRuntime.applyReceived([later, remove])
      expect(await reversed.operationLog.getStatus(remove.id)).toBe('applied')
      await reversed.pluginRuntime.applyReceived([earlier])

      for (const terminal of [inOrder, reversed]) {
        expect(await terminal.operationLog.getStatus(remove.id)).toBe('ignored')
        expect(
          await terminal.plugins.file.core.getFile(fileId as FileId)
        ).toMatchObject({ removed: false, name: 'by alice', addedBy: 'alice' })
        expect(await terminal.blobRefs()).toEqual([
          expect.objectContaining({ recordId: fileId }),
        ])
      }
    })
  })

  describe('種類 (MIME)', () => {
    test.each([
      ['photo.jpg', 'image/jpeg'],
      ['PHOTO.JPEG', 'image/jpeg'],
      ['song.mp3', 'audio/mpeg'],
      ['movie.mp4', 'video/mp4'],
      ['report.pdf', 'application/pdf'],
      ['archive.tar.gz', 'application/gzip'],
      ['notes.txt', 'text/plain'],
    ])('%s は %s', (name, mediaType) => {
      expect(mediaTypeOfName(name)).toBe(mediaType)
    })

    test.each([
      'README',
      'png',
      '.png',
      '.bashrc',
      'file.unknown',
      'trailing.',
    ])('%s は分からない種類', (name) => {
      expect(mediaTypeOfName(name)).toBe(unknownMediaType)
    })
  })
})
