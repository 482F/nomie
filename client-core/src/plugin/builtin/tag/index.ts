import { compareOperations } from '../../../operation-order.ts'
import { definePlugin, WaitingError } from '../../definer/index.ts'
import type { OperationMeta } from '../../type.ts'
import { searchableIndexDef } from '../searchable/index.ts'
import * as table from './table.ts'

export const tagPluginDef = definePlugin()
  .name('tag')
  .indexes({ searchable: searchableIndexDef })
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
      async fetchTagById(tagId: table.Tag['id']) {
        return await store.table(table.tags).select`WHERE id = ${tagId}`.then(
          (r) => r[0]
        )
      },
      /** (タグ, record) の組の行。付けたことも外したことも無ければ undefined */
      async fetchTagRecord(tagId: table.Tag['id'], recordId: string) {
        return await store.table(table.tagsRecords)
          .select`WHERE record_id = ${recordId} AND tag_id = ${tagId}`.then(
          (r) => r[0]
        )
      },
      /** record に付いているタグ (外した組は含めない)。タグの名前の順 */
      async fetchTagsByRecordId(recordId: string) {
        return await store.sql`
          SELECT t.id, t.name, t.color
          FROM tag_records AS r
          INNER JOIN tags AS t ON t.id = r.tag_id
          WHERE r.record_id = ${recordId} AND r.attached = 1
          ORDER BY t.name, t.id
        `.fetch<table.Tag>()
      },
    }),
    write: ({ store }) => ({
      /** タグの行を upsert する */
      saveTag: (tag: table.TagRow) => store.table(table.tags).saveAll([tag]),
      /** 組の行を upsert する */
      saveTagRecord: (row: table.TagRecord) =>
        store.table(table.tagsRecords).saveAll([row]),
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
    attach: {
      version: 1,
      body: { tagId: ref(table.tags.columns.id), recordId: string() },
    },
    detach: {
      version: 1,
      body: { tagId: ref(table.tags.columns.id), recordId: string() },
    },
  }))
  .consumer(({ repo, derived }) => {
    /**
     * (タグ, record) の組の付け外しを、組ごとの後勝ちで適用する。
     * その組に適用済みの operation より前か、同じ operation (再試行や replay) なら何も書かない
     */
    const setAttached = async (
      meta: OperationMeta,
      { tagId, recordId }: { tagId: table.Tag['id']; recordId: string },
      attached: boolean
    ) => {
      // タグが未着のまま書くと外部キーの違反 (broken) になり、受信では再試行されない
      if (!(await repo.fetchTagById(tagId))) {
        throw new WaitingError(`tag ${tagId} has not arrived`)
      }
      const current = await repo.fetchTagRecord(tagId, recordId)
      if (
        current &&
        compareOperations(meta, {
          lamport: current.lamport,
          id: current.operationId,
        }) <= 0
      ) {
        return
      }
      await repo.saveTagRecord({
        tagId,
        recordId,
        attached,
        lamport: meta.lamport,
        operationId: meta.id,
      })
    }
    return {
      /**
       * タグを保存する。同じタグ ID のタグが既にあれば、それを作った saveTag とログの順で比べ、前のものを残す
       * (タグの有無は、どちらの saveTag でも変わらないので、付け外しの判定は届く順によらず、作り直さない)
       */
      async saveTag({ id, lamport }, { tagId, name, color }) {
        const existing = await repo.fetchTagById(tagId)
        if (
          existing &&
          compareOperations(
            { lamport: existing.lamport, id: existing.operationId },
            { lamport, id }
          ) <= 0
        ) {
          return
        }
        await repo.saveTag({ id: tagId, name, color, operationId: id, lamport })
        // 検索対象への登録は派生データなので、operation にせず書き口で手元に作る
        await derived.searchable.put(table.tags, tagId)
      },
      attach: (meta, body) => setAttached(meta, body, true),
      detach: (meta, body) => setAttached(meta, body, false),
    }
  })
  .operation(() => ({
    saveTag(name: string, color: string) {
      // TODO: uuidv7 の生成
      const uuid = crypto.randomUUID()
      const tagId = table.tags.columns.id.as(uuid)
      return [{ tagId, name, color }]
    },
    /** record にタグを付ける。record の存在は検査しない。複数のタグを付けるときは、組の数だけ呼んで並べる */
    attach: (tagId: table.Tag['id'], recordId: string) => [{ tagId, recordId }],
    /** record からタグを外す */
    detach: (tagId: table.Tag['id'], recordId: string) => [{ tagId, recordId }],
  }))
  .core(({ repo }) => ({
    /** 名前が name のタグ。無ければ null */
    async getTagByName(name: string): Promise<table.Tag | null> {
      const row = await repo.fetchTagByName(name)
      return row ? { id: row.id, name: row.name, color: row.color } : null
    },
    /** record に付いているタグ (タグの名前の順)。外したタグは含めない */
    async getTagsByRecordId(recordId: string) {
      return await repo.fetchTagsByRecordId(recordId)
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
          // 外した組も行に残るので、付いている行に限る
          condition: {
            connection: 'and',
            conditions: [
              {
                column: table.tagsRecords.columns.tagId,
                operator: 'in',
                value: [...descendantIdSet],
              },
              {
                column: table.tagsRecords.columns.attached,
                operator: 'equal',
                value: true,
              },
            ],
          },
        },
      ]
    },
  }))
  .define()
