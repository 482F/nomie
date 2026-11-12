import { createTableDef } from '@my/util/sql-store/interface.ts'
import { tagPluginDef } from '@nomie/client-core/plugin/builtin/tag/index.ts'
import { definePlugin } from '@nomie/client-core/plugin/definer/index.ts'

// テスト用のプラグイン

/** consume が必ず失敗するプラグイン */
export const failingPluginDef = definePlugin()
  .name('failing')
  .schema(() => ({ fail: { version: 1, body: {} } }))
  .consumer(() => ({
    async fail() {
      throw new Error('consume failed')
    },
  }))
  .operation(() => ({ fail: () => [{}] }))
  .define()

const itemTable = {
  // 参照先のテーブル名は SQL のテーブル名と同じ形 (1 語) にする (外部キーは定義の名前で参照先を書くため)
  items: createTableDef('items', ({ string }) => ({
    id: { type: string(), notNull: true },
    name: { type: string(), notNull: true },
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
 * - note の consume は、参照先の item が無いと失敗する
 * - `addItem(name, true)` は、item の operation のあとに failing の operation を生成する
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
        async saveItem(id: string, name: string) {
          await store
            .table(table.items)
            .saveAll([{ id: table.items.columns.id.as(id), name }])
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
      addBrokenItem: { version: 1, body: { id: string(), name: string() } },
    }))
    .consumer(({ repo }) => ({
      async addItem(_meta, { id, name }) {
        await repo.saveItem(id, name)
      },
      async addNote({ id }, { itemId, text }) {
        await repo.saveNote(id, itemId, text)
      },
      async addBrokenItem(_meta, { id, name }) {
        await repo.saveItem(id, name)
        throw new Error('broken item')
      },
    }))
    .operation(({ plugins }) => ({
      async addItem(name: string, thenFail = false) {
        return [
          { id: crypto.randomUUID(), name },
          ...(thenFail ? await plugins.failing.operation.fail() : []),
        ]
      },
      addNote: (itemId: string, text: string) => [{ itemId, text }],
      addBrokenItem: (name: string) => [{ id: crypto.randomUUID(), name }],
    }))
    .core(({ repo }) => ({
      getItemNames: () => repo.fetchItemNames(),
      getNotes: () => repo.fetchNotes(),
    }))
    .define()
}

export const itemPluginDef = defineItemPlugin(1)

/** `addItem` の版が 2 の item プラグイン (同じ名前の、新しい版の定義) */
export const itemV2PluginDef = defineItemPlugin(2)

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
