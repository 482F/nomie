import { uuidv7, uuidv7Timestamp } from '@my/util/id/uuidv7.ts'
import { compareOperations } from '../../../operation-order.ts'
import {
  definePlugin,
  RebuildRequiredError,
  WaitingError,
} from '../../definer/index.ts'
import { searchableIndexDef } from '../searchable/index.ts'
import { tagPluginDef } from '../tag/index.ts'
import { attachTagByName } from '../tag/attach-by-name.ts'
import type { TagInput } from '../tag/name.ts'
import { textIndexDef } from '../text/index.ts'
import * as table from './table.ts'

type MessageId = table.Message['id']
type VersionId = table.MessageVersion['id']

/** message の表示に要るもの。本文は表示する版 (heads のうち (lamport, id) が最も後の版) のもの */
export type MessageView = {
  id: MessageId
  /** 投稿者 (post の operation の user) */
  author: string | null
  /** 作成時刻 (post の operation の作成時刻) */
  createdAt: number
  deleted: boolean
  /** 表示する版の ID */
  versionId: VersionId
  /** 表示する版の本文 */
  text: string
  /** heads (同じ message のどの版の bases にも入っていない版)。表示する版が先 */
  heads: VersionId[]
  /** heads が 2 つ以上か */
  conflicted: boolean
  /** 版が 2 つ以上か */
  edited: boolean
}

/** timeline のカーソル。message の (作成時刻, ID) の組 */
export type MessageCursor = Pick<MessageView, 'createdAt' | 'id'>

/**
 * timeline の読み方。`before` も `after` も無ければ最新の `limit` 件、`before` ならそれより前の最新の `limit` 件、
 * `after` ならそれより後の最古の `limit` 件 (`before` と `after` は同時に渡せない)
 */
export type TimelineOption = { limit: number } & (
  | { before?: MessageCursor; after?: never }
  | { after: MessageCursor; before?: never }
)

/** 新しい message の ID (UUIDv7)。画面が投稿の前に ID を知りたいときに作って `post` に渡す */
export function newMessageId(): MessageId {
  return table.messages.columns.id.as(uuidv7())
}

/** heads の 1 件 */
type Head = Pick<table.MessageVersion, 'id' | 'messageId' | 'text'>

export const messagePluginDef = definePlugin()
  .name('message')
  .dependencies({ tag: tagPluginDef })
  .indexes({ searchable: searchableIndexDef, text: textIndexDef })
  .table(table)
  .repository({
    read: ({ store }) => {
      /** message ごとの heads。message ごとに、表示する版 ((lamport, id) が最も後の版) が先 */
      async function fetchHeads(messageIds: MessageId[]) {
        if (messageIds.length <= 0) {
          return []
        }
        return await store.sql`
        SELECT v.id, v.message_id, v.text
        FROM message_versions AS v
        WHERE v.message_id IN ${messageIds}
          AND NOT EXISTS (
            SELECT 1 FROM message_version_bases AS b
            WHERE b.message_id = v.message_id AND b.base_id = v.id
          )
        ORDER BY v.message_id, v.lamport DESC, v.id DESC
      `.fetch<Head>()
      }
      /** message ごとの、(lamport, id) が最も後の版。heads が 0 件の message で heads の代わりにする */
      async function fetchLatestVersions(messageIds: MessageId[]) {
        if (messageIds.length <= 0) {
          return []
        }
        return await store.sql`
        SELECT v.id, v.message_id, v.text
        FROM message_versions AS v
        WHERE v.message_id IN ${messageIds}
          AND NOT EXISTS (
            SELECT 1 FROM message_versions AS w
            WHERE w.message_id = v.message_id
              AND (w.lamport, w.id) > (v.lamport, v.id)
          )
      `.fetch<Head>()
      }
      return {
        async fetchMessage(messageId: MessageId) {
          return await store.table(table.messages)
            .select`WHERE id = ${messageId}`.then((r) => r[0])
        },
        async fetchMessages(messageIds: MessageId[]) {
          if (messageIds.length <= 0) {
            return []
          }
          return await store.table(table.messages).select`
          WHERE id IN ${messageIds}
        `
        },
        /** 削除されていない message の 1 ページ。返す順は (作成時刻, ID) の古い順 */
        async fetchTimelinePage({ limit, before, after }: TimelineOption) {
          const messages = store.table(table.messages)
          if (after) {
            return await messages.select`
            WHERE deleted = 0 AND (created_at, id) > (${after.createdAt}, ${after.id})
            ORDER BY created_at, id
            LIMIT ${limit}
          `
          }
          // 新しい方から limit 件を読んで、古い順に並べ直す
          const rows = before
            ? await messages.select`
              WHERE deleted = 0 AND (created_at, id) < (${before.createdAt}, ${before.id})
              ORDER BY created_at DESC, id DESC
              LIMIT ${limit}
            `
            : await messages.select`
              WHERE deleted = 0
              ORDER BY created_at DESC, id DESC
              LIMIT ${limit}
            `
          return rows.reverse()
        },
        /** 投稿者 (post の operation の user)。message が無ければ undefined */
        async fetchAuthor(messageId: MessageId) {
          const [row] = await store.sql`
          SELECT author FROM messages WHERE id = ${messageId}
        `.fetch<{ author: string | null }>()
          return row?.author
        },
        /**
         * message ごとの heads と表示する版。表示する版を決める規則はここだけに置く (画面の本文と本文の索引が同じ版を使う):
         * heads (同じ message のどの版の bases にも入っていない版) のうち (lamport, id) が最も後の版。
         * heads が 0 件の message は、版のうち (lamport, id) が最も後の版を heads とみなす。
         * 手元で作る版の bases は手元にある版だけなので、bases が循環した受信分 (悪意のある ally) でだけ起きる。
         * throw すると、その message を含む timeline のページ全体が読めなくなる。
         * その heads を bases にした edit は、どの bases にも入っていない版になるので、heads が元に戻る。
         * 返す Map の値は、表示する版が先の heads。版の無い message は含めない
         */
        async fetchShownVersions(messageIds: MessageId[]) {
          const headsByMessage = Map.groupBy(
            await fetchHeads(messageIds),
            ({ messageId }) => messageId
          )
          const headless = messageIds.filter((id) => !headsByMessage.has(id))
          for (const head of await fetchLatestVersions(headless)) {
            headsByMessage.set(head.messageId, [head])
          }
          return headsByMessage
        },
        /** ids のうち、その message の版であるものの ID */
        async fetchVersionIdsOf(messageId: MessageId, ids: string[]) {
          if (ids.length <= 0) {
            return new Set<string>()
          }
          const rows = await store.sql`
          SELECT id FROM message_versions
          WHERE message_id = ${messageId} AND id IN ${ids}
        `.fetch<{ id: VersionId }>()
          return new Set<string>(rows.map(({ id }) => id))
        },
        /** message のすべての版。(lamport, id) の順 */
        async fetchVersions(messageId: MessageId) {
          return await store.table(table.messageVersions)
            .select`WHERE message_id = ${messageId} ORDER BY lamport, id`
        },
        /** message のすべての版の bases。(版, 元にした版) の順 */
        async fetchBases(messageId: MessageId) {
          return await store.table(table.messageVersionBases)
            .select`WHERE message_id = ${messageId} ORDER BY version_id, base_id`
        },
        /** message ごとの版の数 */
        async fetchVersionCounts(messageIds: MessageId[]) {
          if (messageIds.length <= 0) {
            return []
          }
          return await store.sql`
          SELECT message_id, COUNT(*) AS count
          FROM message_versions
          WHERE message_id IN ${messageIds}
          GROUP BY message_id
        `.fetch<{ messageId: MessageId; count: number }>()
        },
      }
    },
    write: ({ store }) => ({
      saveMessage: (message: table.Message) =>
        store.table(table.messages).saveAll([message]),
      saveVersion: (version: table.MessageVersion) =>
        store.table(table.messageVersions).saveAll([version]),
      saveBases: (bases: table.MessageVersionBase[]) =>
        store.table(table.messageVersionBases).saveAll(bases),
    }),
  })
  .schema(({ string, array, ref }) => ({
    post: {
      version: 1,
      body: { messageId: ref(table.messages.columns.id), text: string() },
    },
    edit: {
      version: 1,
      body: {
        messageId: ref(table.messages.columns.id),
        bases: array(ref(table.messageVersions.columns.id)),
        text: string(),
      },
    },
    delete: {
      version: 1,
      body: { messageId: ref(table.messages.columns.id) },
    },
  }))
  .consumer(({ repo, derived }) => ({
    async post({ id, lamport, user, time }, { messageId, text }) {
      // 同じ messageId の post が重なれば、ログの順で前のものを残す (投稿者は allow が読む、変わらない事実)
      const existing = await repo.fetchMessage(messageId)
      if (existing) {
        if (
          compareOperations(
            { lamport: existing.postLamport, id: existing.postId },
            { lamport, id }
          ) <= 0
        ) {
          return
        }
        // 前の post が後から届いた: 投稿者が変わり、評価済みの edit と delete の許可が変わりうるので作り直す
        throw new RebuildRequiredError(
          `an earlier post of message ${messageId} has arrived`
        )
      }
      await repo.saveMessage({
        id: messageId,
        author: user,
        createdAt: time,
        deleted: false,
        postId: id,
        postLamport: lamport,
      })
      // 版の ID は、版を作った operation の id
      await repo.saveVersion({
        id: table.messageVersions.columns.id.as(id),
        messageId,
        text,
        user,
        lamport,
      })
      // 検索対象と本文の索引への登録は派生データなので、operation にせず書き口で手元に作る (作成時刻の既定は operation の作成時刻)
      await derived.searchable.put(table.messages, messageId)
      await derived.text.put(messageId, text)
    },
    async edit({ id, lamport, user }, { messageId, bases, text }) {
      const versionId = table.messageVersions.columns.id.as(id)
      // message の行と searchable は変えない (削除済みなら削除済みのまま)
      await repo.saveVersion({ id: versionId, messageId, text, user, lamport })
      // 元にした版の存在は確かめない (他の端末の版は、まだ届いていないことがある)。同じ ID が重なっても 1 行にする
      await repo.saveBases(
        [...new Set(bases)].map((baseId) => ({ messageId, versionId, baseId }))
      )
      // 本文の索引は表示する版の本文。表示する版が変わらない edit でも書き直す (判定を省かない)。
      // message がまだ無い (post が届いていない) か削除済みなら書かない
      const message = await repo.fetchMessage(messageId)
      if (!message || message.deleted) {
        return
      }
      const [shown] =
        (await repo.fetchShownVersions([messageId])).get(messageId) ?? []
      if (shown) {
        await derived.text.put(messageId, shown.text)
      }
    },
    /** 削除済みにして、検索対象から外す。取り消しは無く、既に削除済みでも同じ結果になる */
    async delete(_meta, { messageId }) {
      const message = await repo.fetchMessage(messageId)
      // allow が投稿者を読むので、ここに届く時点で message はある
      if (!message) {
        throw new WaitingError(`message ${messageId} has not arrived`)
      }
      await repo.saveMessage({ ...message, deleted: true })
      await derived.searchable.remove(messageId)
      await derived.text.remove(messageId)
    },
  }))
  .allow(({ repo }) => {
    /**
     * operation の user が message の投稿者と等しいか (null どうしも等しい)。
     * 判定に投稿者が要るので、message が無ければ WaitingError を投げる (受信したものは post を待つ)
     */
    const isAuthor = async (user: string | null, messageId: MessageId) => {
      const author = await repo.fetchAuthor(messageId)
      if (author === undefined) {
        throw new WaitingError(`message ${messageId} has not arrived`)
      }
      return author === user
    }
    // 投稿者は、ログの順で最初の post のもので変わらない (前の post が後から届いたら作り直す) ので、判定の結果は届く順によらない。post は誰でもできる
    return {
      edit: ({ user }, { messageId }) => isAuthor(user, messageId),
      delete: ({ user }, { messageId }) => isAuthor(user, messageId),
    }
  })
  .operation(({ repo, plugins }) => ({
    /**
     * message を投稿する。tags の順に、名前でタグを付ける operation を続ける (attach の recordId に message の ID を使う)。
     * message の ID は、null なら UUIDv7 で作る (画面が投稿した件を後で引くときは、`newMessageId()` で作って渡す。change channels の Decision 6)。
     * 手元に同じ ID の message があれば例外を投げる。
     * 手元に無いタグは作り、最初の表示名を付ける。同じ名前が重なれば前のものだけを使う。名前か表示名が規則に合わなければ例外を投げる (変換は画面の役目)。
     * タグを付けないときは空の配列を渡す
     */
    async post(
      text: string,
      tags: readonly TagInput[],
      messageId: MessageId | null
    ) {
      if (messageId !== null && (await repo.fetchMessage(messageId))) {
        // 既にある ID で投稿すると、件は増えずにタグだけが既にある件に付く (画面の誤り)
        throw new Error(`message ${messageId} already exists`)
      }
      messageId ??= newMessageId()
      const names = new Set<string>()
      const tagOperations = []
      for (const tag of tags) {
        if (names.has(tag.name)) {
          continue
        }
        names.add(tag.name)
        tagOperations.push(
          ...(await attachTagByName(plugins.tag, tag, messageId))
        )
      }
      return [{ messageId, text }, ...tagOperations]
    },
    /**
     * message の本文の新しい版を作る。bases は元にした版 (ふつうは表示した message の heads)。
     * bases が空か、手元にあるその message の版でない ID を含めば reject する
     * (空の bases は heads から外せない新しい根になり、届いていない版や他の message の版は画面の誤り)
     */
    async edit(messageId: MessageId, bases: VersionId[], text: string) {
      if (bases.length <= 0) {
        throw new Error(`bases of an edit of message ${messageId} is empty`)
      }
      const found = await repo.fetchVersionIdsOf(messageId, bases)
      const unknown = bases.filter((id) => !found.has(id))
      if (0 < unknown.length) {
        throw new Error(
          `bases of an edit of message ${messageId} has ids which are not versions of the message: [${unknown.join(', ')}]`
        )
      }
      return [{ messageId, bases, text }]
    },
    /** message を論理削除する。取り消しは無い */
    delete: (messageId: MessageId) => [{ messageId }],
  }))
  .core(({ repo }) => {
    /** message の行から表示に要るものを組み立てる。heads と版の数は、行の ID でまとめて 1 回ずつ読む */
    async function toViews(messages: table.Message[]): Promise<MessageView[]> {
      const messageIds = messages.map(({ id }) => id)
      const headsByMessage = await repo.fetchShownVersions(messageIds)
      const counts = new Map(
        (await repo.fetchVersionCounts(messageIds)).map(
          ({ messageId, count }) => [messageId, count]
        )
      )
      return messages.map((message) => {
        const heads = headsByMessage.get(message.id) ?? []
        const [shown] = heads
        if (!shown) {
          // post の consume は message と最初の版を同じトランザクションで保存するので、版の無い message は無い
          throw new Error(`message ${message.id} has no version`)
        }
        return {
          id: message.id,
          author: message.author,
          createdAt: message.createdAt,
          deleted: message.deleted,
          versionId: shown.id,
          text: shown.text,
          heads: heads.map(({ id }) => id),
          conflicted: 1 < heads.length,
          edited: 1 < (counts.get(message.id) ?? 0),
        }
      })
    }

    return {
      /** 1 件の message。無ければ null。削除済みの message も返す */
      async getMessage(messageId: MessageId) {
        const message = await repo.fetchMessage(messageId)
        if (!message) {
          return null
        }
        return (await toViews([message]))[0] ?? null
      },
      /**
       * 削除されていない message を (作成時刻, ID) の順で読む。返す順はどの読み方でも古い順 (chat の下に新着が来る並び)。
       * 作成時刻は投稿した端末の時計によるので、時計のずれた端末の投稿は前後する
       */
      async getTimeline(opt: TimelineOption) {
        return await toViews(await repo.fetchTimelinePage(opt))
      },
      /**
       * 渡した ID の message を、渡した順に返す (一覧に出す件の本文をまとめて読む)。削除済みの message も返し、無い ID のものは含めない
       */
      async getMessages(messageIds: MessageId[]) {
        const rows = new Map(
          (await repo.fetchMessages(messageIds)).map((row) => [row.id, row])
        )
        return await toViews(messageIds.flatMap((id) => rows.get(id) ?? []))
      },
      /**
       * message のすべての版 ((lamport, id) の順)。各版は作った operation の user・作成時刻・lamport と bases を持つ。
       * message が無ければ空の配列
       */
      async getVersions(messageId: MessageId) {
        const basesByVersion = Map.groupBy(
          await repo.fetchBases(messageId),
          ({ versionId }) => versionId
        )
        return (await repo.fetchVersions(messageId)).map(
          ({ id, text, user, lamport }) => ({
            id,
            text,
            user,
            lamport,
            time: uuidv7Timestamp(id),
            bases: (basesByVersion.get(id) ?? []).map(({ baseId }) =>
              table.messageVersions.columns.id.as(baseId)
            ),
          })
        )
      },
    }
  })
  .define()
