import { describe, expect, test } from 'vitest'
import { uuidv7Timestamp } from '@my/util/id/uuidv7.ts'
import { createTableDef } from '@my/util/sql-store/interface.ts'
import { searchableIndexDef } from '@nomie/client-core/plugin/builtin/searchable/index.ts'
import * as searchableTable from '@nomie/client-core/plugin/builtin/searchable/table.ts'
import { tagPluginDef } from '@nomie/client-core/plugin/builtin/tag/index.ts'
import { definePlugin } from '@nomie/client-core/plugin/definer/index.ts'
import { setupPlugins } from '../../../helper/client-core.ts'

const memos = createTableDef('memos', ({ string }) => ({
  id: { type: string(), notNull: true },
}))

/** consume で searchable の書き口を呼ぶだけのプラグイン */
const memoPluginDef = definePlugin()
  .name('memo')
  .indexes({ searchable: searchableIndexDef })
  .table({ memos })
  .schema(({ string, integer, nullable }) => ({
    put: {
      version: 1,
      body: { id: string(), createdAt: nullable(integer()) },
    },
    putOther: { version: 1, body: { id: string() } },
    remove: { version: 1, body: { id: string() } },
  }))
  .consumer(({ derived }) => ({
    async put(_meta, { id, createdAt }) {
      await derived.searchable.put(
        memos,
        id,
        createdAt === null ? undefined : { createdAt }
      )
    },
    async putOther(_meta, { id }) {
      // memo の table に無いテーブル定義
      await derived.searchable.put(tagPluginDef.table.tags, id)
    },
    async remove(_meta, { id }) {
      await derived.searchable.remove(id)
    },
  }))
  .operation(() => ({
    put: (id: string, createdAt: number | null) => [{ id, createdAt }],
    putOther: (id: string) => [{ id }],
    remove: (id: string) => [{ id }],
  }))
  .define()

async function setup() {
  const { plugins, pluginRuntime, sqlStore } = await setupPlugins({
    memo: memoPluginDef,
  })
  const operator = pluginRuntime.expose(plugins).memo.operator
  return {
    operator,
    selectRecords: () => sqlStore.table(searchableTable.records).select``,
    /** 記録した operation の id (記録した順) */
    operationIds: async () =>
      (
        await sqlStore.sql`
          SELECT id FROM operations ORDER BY lamport
        `.fetch<{ id: string }>()
      ).map(({ id }) => id),
  }
}

describe('searchable', () => {
  test('作成時刻の既定は consume している operation の作成時刻', async () => {
    const { operator, selectRecords, operationIds } = await setup()

    await operator.put('m1', null)

    const [id] = await operationIds()
    expect(await selectRecords()).toStrictEqual([
      {
        id: 'm1',
        source: 'memo',
        type: 'memos',
        createdAt: uuidv7Timestamp(id!),
      },
    ])
  })

  test('作成時刻は opt.createdAt で上書きできる', async () => {
    const { operator, selectRecords } = await setup()

    await operator.put('m1', 1_000)

    expect(await selectRecords()).toMatchObject([
      { id: 'm1', createdAt: 1_000 },
    ])
  })

  test('同じ ID で再び put すると上書きする', async () => {
    const { operator, selectRecords } = await setup()

    await operator.put('m1', 1_000)
    await operator.put('m1', 2_000)

    expect(await selectRecords()).toMatchObject([
      { id: 'm1', createdAt: 2_000 },
    ])
  })

  test('元のプラグインの table に無いテーブル定義を渡すとエラーになり、行は保存されない', async () => {
    const { operator, selectRecords } = await setup()

    await expect(operator.putOther('m1')).rejects.toThrowError(
      'tags is not a table declared in memo plugin'
    )
    expect(await selectRecords()).toStrictEqual([])
  })

  test('保存した行を消す', async () => {
    const { operator, selectRecords } = await setup()

    await operator.put('m1', null)
    await operator.put('m2', null)
    await operator.remove('m1')

    expect((await selectRecords()).map(({ id }) => id)).toEqual(['m2'])
  })

  test('無い行を消してもエラーにならず、テーブルは変わらない', async () => {
    const { operator, selectRecords } = await setup()

    await operator.put('m1', 1_000)
    await operator.remove('unknown')

    expect(await selectRecords()).toMatchObject([
      { id: 'm1', createdAt: 1_000 },
    ])
  })
})
