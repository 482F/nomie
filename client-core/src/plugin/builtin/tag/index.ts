import { definePlugin } from '../../definer/index.ts'
import { searchablePluginDef } from '../searchable/index.ts'
import * as table from './table.ts'

export const tagPluginDef = definePlugin()
  .name('tag')
  .dependencies({ searchable: searchablePluginDef })
  .table(table)
  .repository({
    read: ({ store }) => ({
      async fetchTagByName(name: string) {
        return await store.table(table.tags).select`WHERE name = ${name}`.then(
          (r) => r[0]
        )
      },
      async fetchTagByAlias(alias: string) {
        const [record] = await store.table(table.aliases)
          .select`WHERE alias = ${alias}`
        if (!record) {
          return
        }
        return await store.table(table.tags)
          .select`WHERE id = ${record.tagId}`.then((r) => r[0])
      },
      async fetchRelationsByParentId(parentIds: table.Tag['id'][]) {
        return await store.table(table.tagsTags)
          .select`WHERE parent_id IN ${parentIds}`
      },
    }),
    write: ({ store }) => ({
      saveTags: (tags: table.Tag[]) => store.table(table.tags).saveAll(tags),
    }),
  })
  .schema(({ string, ref }) => ({
    saveTag: {
      version: 1,
      body: {
        tagId: ref(table.tags.columns.id),
        name: string(),
        color: string(),
      },
    },
  }))
  .consumer(({ repo }) => ({
    async saveTag(_meta, { tagId, name, color }) {
      await repo.saveTags([{ id: tagId, name, color }])
    },
  }))
  .operation(({ plugins }) => ({
    async saveTag(name: string, color: string) {
      // TODO: uuidv7 の生成
      const uuid = crypto.randomUUID()
      const tagId = table.tags.columns.id.as(uuid)
      return [
        { tagId, name, color },
        ...(await plugins.searchable.operation.saveRecord(
          tagId,
          'tag',
          Date.now()
        )),
      ]
    },
  }))
  .core(({ repo }) => ({
    async getTagByName(name: string) {
      return await repo.fetchTagByName(name)
    },
  }))
  .query(({ repo }) => ({
    async hasTag(tagName: string) {
      const root =
        (await repo.fetchTagByName(tagName)) ??
        (await repo.fetchTagByAlias(tagName))
      if (!root) {
        return []
      }
      const descendantIdSet = new Set<table.Tag['id']>([root.id])
      for (
        let prevIds = [...descendantIdSet];
        0 < prevIds.length;
        prevIds = await repo
          .fetchRelationsByParentId(prevIds)
          .then((recs) => recs.map(({ childId }) => childId))
          .then((ids) => ids.filter((id) => !descendantIdSet.has(id)))
      ) {
        prevIds.forEach((id) => descendantIdSet.add(id))
      }
      return [
        {
          idColumn: table.tagsRecords.columns.recordId,
          condition: {
            column: table.tags.columns.id,
            operator: 'in',
            value: [...descendantIdSet],
          },
        },
      ]
    },
  }))
  .define()
