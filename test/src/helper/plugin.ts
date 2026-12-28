import { createTableDef } from '@my/util/sql-store/interface.ts'
import { compareOperations } from '@nomie/client-core/operation-order.ts'
import { tagPluginDef } from '@nomie/client-core/plugin/builtin/tag/index.ts'
import {
  definePlugin,
  RebuildRequiredError,
  WaitingError,
} from '@nomie/client-core/plugin/definer/index.ts'
import type { PluginDefinition } from '@nomie/client-core/plugin/type.ts'

// テスト用のプラグイン

/** consume が必ず失敗するプラグイン。allow は user が `'guest'` の operation を拒否する (混ざった operation の拒否を試す) */
export const failingPluginDef = definePlugin()
  .name('failing')
  .schema(() => ({ fail: { version: 1, body: {} } }))
  .consumer(() => ({
    async fail() {
      throw new Error('consume failed')
    },
  }))
  .allow(() => ({ fail: ({ user }) => user !== 'guest' }))
  .operation(() => ({ fail: () => [{}] }))
  .define()

const itemTable = {
  // 参照先のテーブル名は SQL のテーブル名と同じ形 (1 語) にする (外部キーは定義の名前で参照先を書くため)
  items: createTableDef('items', ({ string, integer }) => ({
    id: { type: string(), notNull: true },
    name: { type: string(), notNull: true },
    // item を作った operation の user
    createdBy: { type: string() },
    // item を作った addItem の operation の id と lamport (重なった addItem のうち、ログの順で前のものを残す)
    createdOperationId: { type: string(), notNull: true },
    createdLamport: { type: integer(), notNull: true },
  })),
}
const noteTable = {
  // 外部キーの制約により、参照先の item が無いと note を保存できない
  notes: createTableDef('itemNotes', ({ string }) => ({
    id: { type: string(), notNull: true },
    itemId: { notNull: true, references: itemTable.items.columns.id },
    text: { type: string(), notNull: true },
  })),
}
const table = { ...itemTable, ...noteTable }

/**
 * item と、item を参照する note を持つプラグイン。
 * - `addItem` は item を作った user を保存する。同じ ID の `addItem` が重なれば、ログの順で前のものを残し、
 *   前のものが後から届いたら `RebuildRequiredError` を投げる (`addNote` の allow が読む、作った user を変えないため)
 * - `addNote` の allow は、参照先の item が無いと `WaitingError` を投げ (waiting)、item を作った user と operation の user が同じときだけ許可する
 * - `addUncheckedNote` の consume は、item の有無を確かめずに保存し、参照先が無いと外部キーの違反で失敗する (broken)
 * - `addItem(name, true)` は、item の operation のあとに failing の operation を生成する (false なら item の operation だけ)
 * - `addBrokenItem` の consume は、item を保存したあとで失敗する
 *
 * @param addItemVersion `addItem` の版。body の形は版によらず同じ (新しい版のプラグインを読み込んだ端末を模す)
 */
function defineItemPlugin(addItemVersion: number) {
  return definePlugin()
    .name('item')
    .dependencies({ failing: failingPluginDef })
    .table(table)
    .repository({
      read: ({ store }) => ({
        /** item を作った addItem の operation の id と lamport。item が無ければ undefined */
        async fetchCreatedOperation(id: string) {
          const [row] = await store.sql`
            SELECT created_operation_id, created_lamport FROM items WHERE id = ${id}
          `.fetch<{ createdOperationId: string; createdLamport: number }>()
          return (
            row && { id: row.createdOperationId, lamport: row.createdLamport }
          )
        },
        /** item を作った user。item が無ければ undefined */
        async fetchCreator(id: string) {
          const [row] = await store.sql`
            SELECT created_by FROM items WHERE id = ${id}
          `.fetch<{ createdBy: string | null }>()
          return row?.createdBy
        },
        /** 名前が name の item の ID。無ければ undefined */
        async fetchItemIdByName(name: string) {
          const [row] = await store.table(table.items)
            .select`WHERE name = ${name} ORDER BY id`
          return row?.id
        },
        async fetchItemNames() {
          const rows = await store.sql`
            SELECT name FROM items ORDER BY name
          `.fetch<{ name: string }>()
          return rows.map(({ name }) => name)
        },
        async fetchNotes() {
          return await store.sql`
            SELECT item_id, text FROM item_notes ORDER BY text
          `.fetch<{ itemId: string; text: string }>()
        },
      }),
      write: ({ store }) => ({
        async saveItem(
          id: string,
          name: string,
          createdBy: string | null,
          created: { id: string; lamport: number }
        ) {
          await store.table(table.items).saveAll([
            {
              id: table.items.columns.id.as(id),
              name,
              createdBy,
              createdOperationId: created.id,
              createdLamport: created.lamport,
            },
          ])
        },
        async saveNote(id: string, itemId: string, text: string) {
          await store.table(table.notes).saveAll([
            {
              id: table.notes.columns.id.as(id),
              itemId: table.items.columns.id.as(itemId),
              text,
            },
          ])
        },
      }),
    })
    .schema(({ string }) => ({
      addItem: {
        version: addItemVersion,
        body: { id: string(), name: string() },
      },
      addNote: { version: 1, body: { itemId: string(), text: string() } },
      addUncheckedNote: {
        version: 1,
        body: { itemId: string(), text: string() },
      },
      addBrokenItem: { version: 1, body: { id: string(), name: string() } },
    }))
    .consumer(({ repo }) => ({
      async addItem({ id: operationId, lamport, user }, { id, name }) {
        const created = await repo.fetchCreatedOperation(id)
        if (created) {
          if (compareOperations(created, { id: operationId, lamport }) <= 0) {
            return
          }
          throw new RebuildRequiredError(
            `an earlier addItem of item ${id} has arrived`
          )
        }
        await repo.saveItem(id, name, user, { id: operationId, lamport })
      },
      async addNote({ id }, { itemId, text }) {
        await repo.saveNote(id, itemId, text)
      },
      async addUncheckedNote({ id }, { itemId, text }) {
        await repo.saveNote(id, itemId, text)
      },
      async addBrokenItem({ id: operationId, lamport, user }, { id, name }) {
        await repo.saveItem(id, name, user, { id: operationId, lamport })
        throw new Error('broken item')
      },
    }))
    .allow(({ repo }) => ({
      async addNote({ user }, { itemId }) {
        const creator = await repo.fetchCreator(itemId)
        if (creator === undefined) {
          throw new WaitingError(`item ${itemId} has not arrived`)
        }
        return creator === user
      },
    }))
    // 送り手が送ってよい type (spec plugin の「送り手が送ってよい type の宣言」のテスト)
    .sendable({ addItem: true })
    .operation(({ plugins }) => ({
      async addItem(name: string, thenFail: boolean) {
        return [
          { id: crypto.randomUUID(), name },
          ...(thenFail ? await plugins.failing.operation.fail() : []),
        ]
      },
      addNote: (itemId: string, text: string) => [{ itemId, text }],
      addUncheckedNote: (itemId: string, text: string) => [{ itemId, text }],
      addBrokenItem: (name: string) => [{ id: crypto.randomUUID(), name }],
    }))
    .core(({ repo }) => ({
      /** 名前が name の item の ID。無ければ null */
      getItemIdByName: async (name: string) =>
        (await repo.fetchItemIdByName(name)) ?? null,
      getItemNames: () => repo.fetchItemNames(),
      getNotes: () => repo.fetchNotes(),
    }))
    .define()
}

export const itemPluginDef = defineItemPlugin(1)

/** `addItem` の版が 2 の item プラグイン (同じ名前の、新しい版の定義) */
export const itemV2PluginDef = defineItemPlugin(2)

function omitKey<T extends {}>(object: T, key: string): T {
  const { [key]: _, ...rest } = object as { [key in string]: unknown }
  return rest as T
}

/** `addNote` を持たない item プラグイン (type を消した定義を模す) */
export const itemWithoutNotePluginDef: PluginDefinition<any> = {
  ...itemPluginDef,
  schema: omitKey(itemPluginDef.schema, 'addNote'),
  consumer: (context) =>
    omitKey(itemPluginDef.consumer(context as any), 'addNote'),
  allow: () => ({}),
  operation: (context) =>
    omitKey(itemPluginDef.operation(context as any), 'addNote'),
}

/** item の表に列を 1 つ足しただけの item プラグイン (テーブル定義だけを変えた定義を模す) */
export const itemWithExtraColumnPluginDef: PluginDefinition<any> = {
  ...itemPluginDef,
  table: {
    ...table,
    items: createTableDef('items', ({ string, integer }) => ({
      id: { type: string(), notNull: true },
      name: { type: string(), notNull: true },
      createdBy: { type: string() },
      createdOperationId: { type: string(), notNull: true },
      createdLamport: { type: integer(), notNull: true },
      extra: { type: string() },
    })),
  },
}

/** item プラグインと、その依存 (failing) */
export const itemPluginDefs = {
  item: itemPluginDef,
  failing: failingPluginDef,
}

/** `addItem` の版が 2 の item プラグインと、その依存 (failing) */
export const itemV2PluginDefs = {
  item: itemV2PluginDef,
  failing: failingPluginDef,
}

const labelTable = {
  labels: createTableDef('labels', ({ string }) => ({
    id: { type: string(), notNull: true },
    name: { type: string(), notNull: true },
  })),
}

/**
 * tag に依存し、label の operation のあとに tag の operation を生成するプラグイン。
 * 1 回の operator で 2 つのプラグインの operation が出る場合 (配布、未導入のプラグイン、summary) を試す
 */
export const labelPluginDef = definePlugin()
  .name('label')
  .dependencies({ tag: tagPluginDef })
  .table(labelTable)
  .repository({
    read: ({ store }) => ({
      fetchLabelNames: async () =>
        (await store.table(labelTable.labels).select`ORDER BY name`).map(
          ({ name }) => name
        ),
    }),
    write: ({ store }) => ({
      async saveLabel(id: string, name: string) {
        await store
          .table(labelTable.labels)
          .saveAll([{ id: labelTable.labels.columns.id.as(id), name }])
      },
    }),
  })
  .schema(({ string }) => ({
    saveLabel: { version: 1, body: { id: string(), name: string() } },
  }))
  .consumer(({ repo }) => ({
    async saveLabel(_meta, { id, name }) {
      await repo.saveLabel(id, name)
    },
  }))
  .operation(({ plugins }) => ({
    async saveLabel(name: string) {
      return [
        { id: crypto.randomUUID(), name },
        ...(await plugins.tag.operation.saveTag(name, 'red')),
      ]
    },
  }))
  .core(({ repo }) => ({
    getLabelNames: () => repo.fetchLabelNames(),
  }))
  .define()

/** label プラグインと、その依存 (tag) */
export const labelPluginDefs = {
  label: labelPluginDef,
  tag: tagPluginDef,
}

/** テーブル名が tag と重なるテスト用のプラグイン (tag と一緒に読み込むと失敗する) */
export const clashPluginDef = definePlugin()
  .name('clash')
  .table({
    tags: createTableDef('tags', ({ string }) => ({
      id: { type: string(), notNull: true },
    })),
  })
  .schema(() => ({ noop: { version: 1, body: {} } }))
  .consumer(() => ({ async noop() {} }))
  .operation(() => ({ noop: () => [{}] }))
  .define()

const actorTable = {
  records: createTableDef('actorRecords', ({ string }) => ({
    id: { type: string(), notNull: true },
    actor: { type: string(), notNull: true },
  })),
}

/** operation の actor を記録するプラグイン (`record(label)` の consume で actor を保存し、core の `getActor(label)` で返す。端末の actorId を確かめる) */
export const actorPluginDef = definePlugin()
  .name('actor')
  .table(actorTable)
  .repository({
    read: ({ store }) => ({
      async fetchActor(label: string) {
        const [row] = await store.table(actorTable.records)
          .select`WHERE id = ${label}`
        return row?.actor
      },
    }),
    write: ({ store }) => ({
      async saveActor(label: string, actor: string) {
        await store
          .table(actorTable.records)
          .saveAll([{ id: actorTable.records.columns.id.as(label), actor }])
      },
    }),
  })
  .schema(({ string }) => ({
    record: { version: 1, body: { label: string() } },
  }))
  .consumer(({ repo }) => ({
    async record({ actor }, { label }) {
      await repo.saveActor(label, actor)
    },
  }))
  .operation(() => ({ record: (label: string) => [{ label }] }))
  .core(({ repo }) => ({
    /** label を記録した operation の actor。無ければ null */
    getActor: async (label: string) => (await repo.fetchActor(label)) ?? null,
  }))
  .define()
