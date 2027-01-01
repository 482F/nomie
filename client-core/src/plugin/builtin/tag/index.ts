import { compareOperations } from '../../../operation-order.ts'
import { definePlugin, WaitingError } from '../../definer/index.ts'
import type { OperationMeta } from '../../type.ts'
import { searchableIndexDef } from '../searchable/index.ts'
import {
  assertValidTagDisplayName,
  isWellFormedTagDisplayName,
  isWellFormedTagName,
  tagIdForLookup,
  tagIdOf,
  tagIdPrefix,
} from './name.ts'
import { matchTags, rankTags, type TagSuggestion } from './suggest.ts'
import * as table from './table.ts'

/** 付いている数を数えるタグ ID を `IN` に並べる数の上限。超えたら表全体を数える (1 つの文の値の上限を超えないように) */
const maxCountedTagIds = 500

/** 表の行から表示に要るものを取り出す。表示名は、変更 (後勝ち) があればそれ、無ければ最初の表示名 (先勝ち)、どちらも無ければ名前 */
function toTag(row: table.TagRow): table.Tag {
  return {
    id: row.id,
    name: row.name,
    displayName: row.renamedName ?? row.initialDisplayName ?? row.name,
    color: row.color,
  }
}

/**
 * タグ。ID は `tag:` + 名前 (同じ名前は同じタグ。名前と表示名の規則は name.ts)。
 * - `saveTag` は同じタグ ID のものを、ログの順で前のものを残す (名前は ID から決まるので、違いうるのは色だけ)
 * - 表示名は 2 段: `initDisplayName` は (lamport, id) が最も先のもの (先勝ち)、`rename` は最も後のもの (後勝ち) で、`initDisplayName` によらず勝つ。
 *   どちらも届いた operation の集合 (の最小と最大) だけで決まり、届く順によらない (user の register と rename と同じ形)
 * - 付け外しは (タグ, record) の組ごとの後勝ち
 */
export const tagPluginDef = definePlugin()
  .name('tag')
  .indexes({ searchable: searchableIndexDef })
  .table(table)
  .repository({
    read: ({ store }) => ({
      /** 名前が name で、ID が tagId でないタグ (同じ名前のタグは 1 つという不変条件の検査に使う) */
      async fetchOtherTagByName(name: string, tagId: table.Tag['id']) {
        return await store.table(table.tags)
          .select`WHERE name = ${name} AND id <> ${tagId}`.then((r) => r[0])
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
      /** record に付いているタグの行 (外した組は含めない)。record の ID、タグの名前の順 */
      async fetchTagsByRecordIds(recordIds: string[]) {
        if (recordIds.length === 0) {
          return []
        }
        return await store.sql`
          SELECT r.record_id, t.*
          FROM tag_records AS r
          INNER JOIN tags AS t ON t.id = r.tag_id
          WHERE r.record_id IN ${recordIds} AND r.attached = 1
          ORDER BY r.record_id, t.name, t.id
        `.fetch<table.TagRow & { recordId: string }>()
      },
      /** すべてのタグの、表示に要る列 (候補に使う。表の読み方 (select) は列の変換が重いので、要る列だけを読む) */
      async fetchAllTagsForSuggestion() {
        return await store.sql`
          SELECT id, name, color, initial_display_name, renamed_name FROM tags
        `.fetch<
          Pick<
            table.TagRow,
            'id' | 'name' | 'color' | 'initialDisplayName' | 'renamedName'
          >
        >()
      },
      /**
       * タグ ID ごとの付いている record の数 (外した組を除く)。`tagIds` が null なら、すべてのタグ。
       * 付いていないタグは結果に含めない
       */
      async countAttached(tagIds: table.Tag['id'][] | null) {
        const rows =
          tagIds === null
            ? await store.sql`
                SELECT tag_id, COUNT(*) AS count FROM tag_records
                WHERE attached = 1 GROUP BY tag_id
              `.fetch<{ tagId: table.Tag['id']; count: number }>()
            : tagIds.length === 0
              ? []
              : await store.sql`
                  SELECT tag_id, COUNT(*) AS count FROM tag_records
                  WHERE tag_id IN ${tagIds} AND attached = 1 GROUP BY tag_id
                `.fetch<{ tagId: table.Tag['id']; count: number }>()
        return new Map(rows.map(({ tagId, count }) => [tagId, Number(count)]))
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
    initDisplayName: {
      version: 1,
      body: { tagId: ref(table.tags.columns.id), displayName: string() },
    },
    rename: {
      version: 1,
      body: { tagId: ref(table.tags.columns.id), displayName: string() },
    },
  }))
  .consumer(({ repo, derived }) => {
    /** タグの行。未着なら WaitingError (書くと外部キーの違反 (broken) になり、受信では再試行されない) */
    const fetchArrivedTag = async (tagId: table.Tag['id']) => {
      const tag = await repo.fetchTagById(tagId)
      if (!tag) {
        throw new WaitingError(`tag ${tagId} has not arrived`)
      }
      return tag
    }
    /**
     * (タグ, record) の組の付け外しを、組ごとの後勝ちで適用する。
     * その組に適用済みの operation より前か、同じ operation (再試行や replay) なら何も書かない
     */
    const setAttached = async (
      meta: OperationMeta,
      { tagId, recordId }: { tagId: table.Tag['id']; recordId: string },
      attached: boolean
    ) => {
      await fetchArrivedTag(tagId)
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
       * (タグの有無は、どちらの saveTag でも変わらないので、付け外しの判定は届く順によらず、作り直さない)。
       * 表示名の列は保つ。同じ名前で別の ID のタグがあれば、不変条件「同じ名前のタグは 1 つ」が破れているので例外にする
       * (allow が ID を名前から決まる形に限るので起きない。allow を外す・ID の決め方を変える間違いをここで表に出す)
       */
      async saveTag({ id, lamport }, { tagId, name, color }) {
        const other = await repo.fetchOtherTagByName(name, tagId)
        if (other) {
          throw new Error(
            `tag name ${JSON.stringify(name)} is already used by ${other.id}`
          )
        }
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
        await repo.saveTag({
          initialDisplayName: null,
          initialLamport: null,
          initialOperationId: null,
          renamedName: null,
          renameLamport: null,
          renameOperationId: null,
          ...existing,
          id: tagId,
          name,
          color,
          operationId: id,
          lamport,
        })
        // 検索対象への登録は派生データなので、operation にせず書き口で手元に作る
        await derived.searchable.put(table.tags, tagId)
      },
      attach: (meta, body) => setAttached(meta, body, true),
      detach: (meta, body) => setAttached(meta, body, false),
      /** 最初の表示名。今のものが無いか、この operation が今のものより先のときだけ置き換える (先勝ち) */
      async initDisplayName({ id, lamport }, { tagId, displayName }) {
        const current = await fetchArrivedTag(tagId)
        if (
          current.initialLamport !== null &&
          current.initialOperationId !== null &&
          0 <=
            compareOperations(
              { lamport, id },
              {
                lamport: current.initialLamport,
                id: current.initialOperationId,
              }
            )
        ) {
          return
        }
        await repo.saveTag({
          ...current,
          initialDisplayName: displayName,
          initialLamport: lamport,
          initialOperationId: id,
        })
      },
      /** 表示名の変更。今のものが無いか、この operation が今のものより後のときだけ置き換える (後勝ち) */
      async rename({ id, lamport }, { tagId, displayName }) {
        const current = await fetchArrivedTag(tagId)
        if (
          current.renameLamport !== null &&
          current.renameOperationId !== null &&
          compareOperations(
            { lamport, id },
            { lamport: current.renameLamport, id: current.renameOperationId }
          ) <= 0
        ) {
          return
        }
        await repo.saveTag({
          ...current,
          renamedName: displayName,
          renameLamport: lamport,
          renameOperationId: id,
        })
      },
    }
  })
  .allow(() => ({
    /**
     * ID が `tag:` + 名前で、名前が規則のうち Unicode の版によらない部分に合うものだけ。
     * 規則の残り (NFKC や大文字・小文字) は Unicode の版で判定が変わりうり、端末で判定が分かれると収束しないので検査しない
     */
    saveTag: (_, { tagId, name }) =>
      isWellFormedTagName(name) && tagId === `${tagIdPrefix}${name}`,
    initDisplayName: (_, { displayName }) =>
      isWellFormedTagDisplayName(displayName),
    rename: (_, { displayName }) => isWellFormedTagDisplayName(displayName),
  }))
  .operation(() => ({
    /** 名前のタグを作る。ID は `tag:` + 名前。名前が規則に合わなければ例外を投げる */
    saveTag(name: string, color: string) {
      return [{ tagId: tagIdOf(name), name, color }]
    },
    /** record にタグを付ける。record の存在は検査しない。複数のタグを付けるときは、組の数だけ呼んで並べる */
    attach: (tagId: table.Tag['id'], recordId: string) => [{ tagId, recordId }],
    /** record からタグを外す */
    detach: (tagId: table.Tag['id'], recordId: string) => [{ tagId, recordId }],
    /** タグの最初の表示名を出す (先勝ち。ふつうは投稿で手元に無いタグを作るときに attachTagByName が出す)。表示名が規則に合わなければ例外を投げる */
    initDisplayName(tagId: table.Tag['id'], displayName: string) {
      assertValidTagDisplayName(displayName)
      return [{ tagId, displayName }]
    },
    /** タグの表示名を変える (後勝ち。最初の表示名に勝つ)。表示名が規則に合わなければ例外を投げる */
    rename(tagId: table.Tag['id'], displayName: string) {
      assertValidTagDisplayName(displayName)
      return [{ tagId, displayName }]
    },
  }))
  .core(({ repo }) => ({
    /**
     * 名前が name のタグ。無ければ null。
     * 名前の規則は検査しない (検査は Unicode の版で変わりうるので、他の版の端末が作って手元にあるタグを引けなくなる)
     */
    async getTagByName(name: string): Promise<table.Tag | null> {
      const row = await repo.fetchTagById(tagIdForLookup(name))
      return row ? toTag(row) : null
    },
    /** record に付いているタグ (タグの名前の順)。外したタグは含めない */
    async getTagsByRecordId(recordId: string): Promise<table.Tag[]> {
      return (await repo.fetchTagsByRecordIds([recordId])).map(toTag)
    },
    /**
     * 渡した record に付いているタグを、(record の ID, タグ) の組の配列で返す。外した組は含めない。record の ID、タグの名前の順。
     * 1 回の文で読むので、渡せる数は 1 つの文の値の上限まで
     */
    async getTagsByRecordIds(
      recordIds: string[]
    ): Promise<(table.Tag & { recordId: string })[]> {
      return (await repo.fetchTagsByRecordIds(recordIds)).map((row) => ({
        recordId: row.recordId,
        ...toTag(row),
      }))
    },
    /**
     * 入力に合う手元のタグの候補を、最大 `limit` 件返す (builtin-tag の「タグの候補」)。名前が規則の形でないタグ・名前が `excludedNames` にあるタグは返さない。
     * 名前か表示名がそろえた入力で始まるタグ → 含むタグの順、それぞれ付いている数の多い順 → 名前の順。そろえた入力が空なら、すべてのタグを付いている数の多い順に
     */
    async suggestTags(
      input: string,
      excludedNames: string[],
      limit: number
    ): Promise<TagSuggestion[]> {
      const rows = await repo.fetchAllTagsForSuggestion()
      const matched = matchTags(
        input,
        rows.map((row) => ({
          id: row.id,
          name: row.name,
          displayName: row.renamedName ?? row.initialDisplayName ?? row.name,
          color: row.color,
        })),
        excludedNames
      )
      if (matched.length === 0) {
        return []
      }
      const counts = await repo.countAttached(
        matched.length <= maxCountedTagIds
          ? matched.map(({ tag }) => tag.id)
          : null
      )
      return rankTags(matched, counts, limit)
    },
  }))
  .query(({ repo }) => ({
    async hasTag(tagName: string) {
      // 名前の規則は検査しない (getTagByName と同じ)
      const root =
        (await repo.fetchTagById(tagIdForLookup(tagName))) ??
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
