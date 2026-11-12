import { definePlugin } from '../../definer/index.ts'
import { searchablePluginDef } from '../searchable/index.ts'
import { tagRepositoryDef } from './repository/tag/index.ts'
import * as table from './table.ts'

export const tagPluginDef = definePlugin({
  dependencies: {
    plugins: {
      searchable: searchablePluginDef,
    },
    repositories: {
      tag: tagRepositoryDef,
    },
  },
  definer: async (createDefiner, { plugins, repositories }) => {
    return createDefiner()
      .name('tag')
      .table(table)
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
      .consumer({
        async saveTag(_meta, { tagId, name, color }) {
          await repositories.tag.saveAll([{ id: tagId, name, color }])
        },
      })
      .operation({
        async saveTag(name: string, color: string) {
          // TODO: uuidv7 の生成
          const uuid = crypto.randomUUID()
          const tagId = table.tags.columns.id.as(uuid)
          return [
            { tagId, name, color },
            ...(await plugins.searchable.operator.saveRecord(
              tagId,
              'tag',
              Date.now()
            )),
          ]
        },
      })
      .core({
        async getTagByName(name: string) {
          return await repositories.tag.fetchTagByName(name)
        },
      })
      .query({
        async hasTag(tagName: string) {
          const root =
            (await repositories.tag.fetchTagByName(tagName)) ??
            (await repositories.tag.fetchTagByAlias(tagName))
          if (!root) {
            return []
          }
          const descendantIdSet = new Set<table.Tag['id']>([root.id])
          for (
            let prevIds = [...descendantIdSet];
            0 < prevIds.length;
            prevIds = await repositories.tag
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
      })
      .define()
  },
})
