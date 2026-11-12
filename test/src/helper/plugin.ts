import { defineInjectable } from '@my/util/di/injectable.ts'
import { sqlStoreI } from '@my/util/sql-store/interface.ts'
import {
  definePlugin,
  type RepositoryDef,
} from '@nomie/client-core/plugin/definer/index.ts'

// テスト用のプラグイン

/** consume が必ず失敗するプラグイン */
export const failingPluginDef = definePlugin({
  definer: (createDefiner) =>
    createDefiner()
      .name('failing')
      .schema(() => ({ fail: { version: 1, body: {} } }))
      .consumer({
        async fail() {
          throw new Error('consume failed')
        },
      })
      .operation({ fail: () => [{}] })
      .define(),
})

interface ItemRepository {
  saveItem(id: string, name: string): Promise<void>
  saveNote(itemId: string, text: string): Promise<void>
  fetchItemNames(): Promise<string[]>
  fetchNotes(): Promise<{ itemId: string; text: string }[]>
}

const itemRepositoryI = defineInjectable({
  adapt({}, internal: ItemRepository) {
    return internal
  },
})

const itemRepositoryDef = {
  interface: itemRepositoryI,
  initters: {
    sql: itemRepositoryI.register({
      dependencies: { store: sqlStoreI },
      async createInternal({ store }): Promise<ItemRepository> {
        await store.sql`
          CREATE TABLE IF NOT EXISTS test_items (
            id TEXT PRIMARY KEY NOT NULL,
            name TEXT NOT NULL
          )
        `.execute()
        // 外部キーの制約により、参照先の item が無いと note を保存できない
        await store.sql`
          CREATE TABLE IF NOT EXISTS test_item_notes (
            item_id TEXT NOT NULL REFERENCES test_items (id),
            text TEXT NOT NULL
          )
        `.execute()
        return {
          async saveItem(id, name) {
            await store.sql`
              INSERT INTO test_items (id, name) VALUES (${id}, ${name})
            `.execute()
          },
          async saveNote(itemId, text) {
            await store.sql`
              INSERT INTO test_item_notes (item_id, text) VALUES (${itemId}, ${text})
            `.execute()
          },
          async fetchItemNames() {
            const rows = await store.sql`
              SELECT name FROM test_items ORDER BY name
            `.fetch<{ name: string }>()
            return rows.map(({ name }) => name)
          },
          async fetchNotes() {
            return await store.sql`
              SELECT item_id, text FROM test_item_notes ORDER BY text
            `.fetch<{ itemId: string; text: string }>()
          },
        }
      },
    }),
  },
} satisfies RepositoryDef

/**
 * item と、item を参照する note を持つプラグイン。
 * - note の consume は、参照先の item が無いと失敗する
 * - `addItem(name, true)` は、item の operation のあとに failing の operation を生成する
 * - `addBrokenItem` の consume は、item を保存したあとで失敗する
 *
 * @param addItemVersion `addItem` の版。body の形は版によらず同じ (新しい版のプラグインを読み込んだ端末を模す)
 */
function defineItemPlugin(addItemVersion: number) {
  return definePlugin({
    dependencies: {
      plugins: { failing: failingPluginDef },
      repositories: { item: itemRepositoryDef },
    },
    definer: (createDefiner, { plugins, repositories }) =>
      createDefiner()
        .name('item')
        .schema(({ string }) => ({
          addItem: {
            version: addItemVersion,
            body: { id: string(), name: string() },
          },
          addNote: { version: 1, body: { itemId: string(), text: string() } },
          addBrokenItem: { version: 1, body: { id: string(), name: string() } },
        }))
        .consumer({
          async addItem(_meta, { id, name }) {
            await repositories.item.saveItem(id, name)
          },
          async addNote(_meta, { itemId, text }) {
            await repositories.item.saveNote(itemId, text)
          },
          async addBrokenItem(_meta, { id, name }) {
            await repositories.item.saveItem(id, name)
            throw new Error('broken item')
          },
        })
        .operation({
          async addItem(name: string, thenFail = false) {
            return [
              { id: crypto.randomUUID(), name },
              ...(thenFail ? await plugins.failing.operator.fail() : []),
            ]
          },
          addNote: (itemId: string, text: string) => [{ itemId, text }],
          addBrokenItem: (name: string) => [{ id: crypto.randomUUID(), name }],
        })
        .core({
          getItemNames: () => repositories.item.fetchItemNames(),
          getNotes: () => repositories.item.fetchNotes(),
        })
        .define(),
  })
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
