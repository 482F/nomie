import { createTableDef } from '@my/util/sql-store/interface.ts'
import { blobRefsIndexDef } from '@nomie/client-core/plugin/builtin/blobRefs/index.ts'
import { searchableIndexDef } from '@nomie/client-core/plugin/builtin/searchable/index.ts'
import { definePlugin } from '@nomie/client-core/plugin/definer/index.ts'
import { keepAll } from '@nomie/client-core/plugin/device/keep-all.ts'
import type { BlobRef } from '@nomie/client-core/plugin/type.ts'

/*
 * 中身 (blob) を使うテスト用のプラグイン
 */

const files = createTableDef('testFiles', ({ string }) => ({
  id: { type: string(), notNull: true },
  name: { type: string(), notNull: true },
}))

/**
 * 参照するすべての中身を手元に置くプラグイン (続く change の file プラグインの代わり)。
 * 1 つの record が、いくつかの中身を使える。`names` は検索の条件
 */
export const filePluginDef = definePlugin()
  .name('testFile')
  .indexes({ blobRefs: blobRefsIndexDef, searchable: searchableIndexDef })
  .table({ files })
  .repository({
    write: ({ store }) => ({
      save: (id: string, name: string) =>
        store.table(files).saveAll([{ id: files.columns.id.as(id), name }]),
      remove: (id: string) => store.table(files).delete`WHERE id = ${id}`,
    }),
  })
  .schema(({ string, integer, array, object, lazy }) => ({
    save: {
      version: 1,
      body: {
        id: string(),
        name: string(),
        uses: array(
          object({ blob: lazy(), mediaType: string(), size: integer() })
        ),
      },
    },
    remove: { version: 1, body: { id: string() } },
  }))
  .consumer(({ repo, derived }) => ({
    async save(_, { id, name, uses }) {
      await repo.save(id, name)
      await derived.searchable.put(files, id)
      await derived.blobRefs.set(id, uses)
    },
    async remove(_, { id }) {
      await repo.remove(id)
      await derived.searchable.remove(id)
      await derived.blobRefs.set(id, [])
    },
  }))
  .operation(() => ({
    save: (
      id: string,
      name: string,
      uses: { blob: string; mediaType: string; size: number }[]
    ) => [{ id, name, uses }],
    remove: (id: string) => [{ id }],
  }))
  .query(() => ({
    /** 名前が `name` の record */
    named: (name: string) => [
      {
        idColumn: files.columns.id,
        condition: {
          column: files.columns.name,
          operator: 'equal' as const,
          value: name,
        },
      },
    ],
  }))
  .device(keepAll())
  .define()

const repositories = createTableDef('testRepositories', ({ string }) => ({
  id: { type: string(), notNull: true },
}))

/** 手元に置く record を画面で選ぶプラグイン (git の代わり)。選択は端末固有の値に持つ */
export const repositoryPluginDef = definePlugin()
  .name('testRepository')
  .indexes({ blobRefs: blobRefsIndexDef })
  .table({ repositories })
  .repository({
    read: ({ store }) => ({
      ids: async () =>
        (await store.table(repositories).select`ORDER BY id`).map(
          ({ id }) => id as string
        ),
    }),
    write: ({ store }) => ({
      save: (id: string) =>
        store
          .table(repositories)
          .saveAll([{ id: repositories.columns.id.as(id) }]),
    }),
  })
  .schema(({ string, array, lazy }) => ({
    save: { version: 1, body: { id: string(), blobs: array(lazy()) } },
  }))
  .consumer(({ repo, derived }) => ({
    async save(_, { id, blobs }) {
      await repo.save(id)
      await derived.blobRefs.set(
        id,
        blobs.map((blob) => ({
          blob,
          mediaType: 'application/x-pack',
          size: 1,
        }))
      )
    },
  }))
  .operation(() => ({
    save: (id: string, blobs: string[]) => [{ id, blobs }],
  }))
  .core(({ repo }) => ({ getIds: repo.ids }))
  .device(({ core, refs, values, drop }) => {
    const selected = async () => [...(await values.entries('')).keys()]
    const ofRecord = (all: readonly BlobRef[], id: string) =>
      all.filter(({ recordId }) => recordId === id).map(({ blob }) => blob)
    return {
      async wants() {
        const ids = new Set(await core.getIds())
        const all = await refs()
        return (await selected())
          .filter((id) => ids.has(id))
          .flatMap((id) => ofRecord(all, id))
          .map((blob) => ({ blob, allowMetered: false }))
      },
      actions: {
        getSelected: selected,
        async select(id: string) {
          await values.set(new Map([[id, true]]))
          return null
        },
        async unselect(id: string) {
          await values.set(new Map([[id, undefined]]))
          return await drop(ofRecord(await refs(), id))
        },
      },
    }
  })
  .define()
