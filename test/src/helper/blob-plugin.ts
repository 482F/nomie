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
  .deviceLocal(() => ({ ...keepAll.deviceLocal }))
  .device(keepAll())
  .define()

const repositories = createTableDef('testRepositories', ({ string }) => ({
  id: { type: string(), notNull: true },
}))

/** 手元に置く record を画面で選ぶプラグイン (git の代わり)。選択は端末固有の設定に持つ */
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
  .deviceLocal(({ array, string }) => ({
    selected: {
      schema: array(string()),
      reason: 'この端末に置く record (テスト用)',
    },
  }))
  .device(({ core }) => {
    const ofRecord = (all: readonly BlobRef[], id: string) =>
      all.filter(({ recordId }) => recordId === id).map(({ blob }) => blob)
    return {
      async wants(context) {
        const ids = new Set(await core.getIds())
        const all = await context.refs()
        // device-local: この端末に置く record を読む (テスト用)
        const selected = (await context.deviceLocal.get('selected')) ?? []
        return selected
          .filter((id) => ids.has(id))
          .flatMap((id) => ofRecord(all, id))
          .map((blob) => ({ blob, allowMetered: false }))
      },
      actions: {
        async select(context, id: string) {
          // device-local: この端末に置く record を足す (テスト用)
          await context.deviceLocal.update('selected', (selected) => [
            ...new Set([...(selected ?? []), id]),
          ])
          return null
        },
        async unselect(context, id: string) {
          // device-local: この端末に置く record から外す (テスト用)
          await context.deviceLocal.update('selected', (selected) =>
            (selected ?? []).filter((selectedId) => selectedId !== id)
          )
          return await context.drop(ofRecord(await context.refs(), id))
        },
      },
      reads: {
        async getSelected(context) {
          // device-local: この端末に置く record を読む (テスト用)
          return (await context.deviceLocal.get('selected')) ?? []
        },
      },
    }
  })
  .define()
