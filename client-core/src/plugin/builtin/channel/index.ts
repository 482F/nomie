import { uuidv7 } from '@my/util/id/uuidv7.ts'
import { compareOperations } from '../../../operation-order.ts'
import { parseQuery } from '../../../query-language.ts'
import {
  definePlugin,
  RebuildRequiredError,
  WaitingError,
} from '../../definer/index.ts'
import {
  assertValidTagDisplayName,
  isValidTagDisplayName,
  isValidTagName,
  tagIdOf,
  type TagInput,
} from '../tag/name.ts'
import * as table from './table.ts'

type ChannelId = table.ChannelRow['id']

/** チャンネルの表示に要るもの */
export type Channel = {
  id: ChannelId
  name: string
  /** 検索の文字列 (query-language)。受信したものは読めないことがある */
  query: string
  /** 投稿時に付けるタグ。受信したものは規則に合わないことがある */
  tags: TagInput[]
  private: boolean
  /** 作った人 */
  owner: string | null
  /** 作成時刻 */
  createdAt: number
}

/** 新しいチャンネルの ID (UUIDv7)。画面が作る前に ID を知りたいときに作って `create` に渡す */
export function newChannelId(): ChannelId {
  return table.channels.columns.id.as(uuidv7())
}

/**
 * 設定の値を確かめ、タグの名前の重なりを除く (前のものを残す)。
 * 名前が空白だけか、query が読めないか、タグの名前か表示名が規則に合わなければ例外を投げる。
 * operation の関数だけが呼ぶ (規則は版で変わりうるので allow では確かめない。change channels の Decision 4)
 */
function checkSettings(name: string, query: string, tags: readonly TagInput[]) {
  if (name.trim() === '') {
    throw new Error('the name of a channel is empty')
  }
  const parsed = parseQuery(query)
  if (!parsed.succeeded) {
    throw new Error(
      `the query of a channel is invalid: ${JSON.stringify(query)}`
    )
  }
  const names = new Set<string>()
  const unique: TagInput[] = []
  for (const tag of tags) {
    // 名前は tagIdOf が検査する
    tagIdOf(tag.name)
    assertValidTagDisplayName(tag.displayName)
    if (!names.has(tag.name)) {
      names.add(tag.name)
      unique.push({ name: tag.name, displayName: tag.displayName })
    }
  }
  return { name, query, tags: unique }
}

/** 表の行から表示に要るものを取り出す (`tags` の JSON は body のスキーマで検査した値) */
function toChannel(row: table.ChannelRow): Channel {
  return {
    id: row.id,
    name: row.name,
    query: row.query,
    tags: JSON.parse(row.tags) as TagInput[],
    private: row.private,
    owner: row.owner,
    createdAt: row.createdAt,
  }
}

/**
 * viewer にチャンネルが見えるか: 削除されておらず、パブリックか、作った人が viewer (null どうしも等しい)。
 * 見える規則はここの 1 か所 (一覧と 1 つを読む core が使う。change channels の Decision 5)
 */
function isVisible(row: table.ChannelRow, viewer: string | null): boolean {
  return !row.deleted && (!row.private || row.owner === viewer)
}

/** 投稿欄のタグの初期値に使える (名前と表示名が今の規則に合う) タグか */
export function isUsableChannelTag(tag: TagInput): boolean {
  return isValidTagName(tag.name) && isValidTagDisplayName(tag.displayName)
}

/**
 * チャンネル = 名前・検索の文字列・投稿時に付けるタグ (architecture.md の「チャンネルは query と投稿時のタグ」、change channels)。
 * - 同じ ID の `create` は、ログの順で前のものを残す。前のものが後から届いたら作り直す (作った人は `update` と `delete` の allow が読む、変わらない事実)
 * - 設定 (名前・query・タグ) は `create` と `update` をまとめた後勝ち
 * - `update` と `delete` は作った人だけ。プライベートなチャンネルを隠すのは画面だけで、core の読む口が見る人で絞る
 */
export const channelPluginDef = definePlugin()
  .name('channel')
  .table(table)
  .repository({
    read: ({ store }) => ({
      async fetchChannel(channelId: ChannelId) {
        return await store.table(table.channels)
          .select`WHERE id = ${channelId}`.then((r) => r[0])
      },
      /** 削除されていないチャンネル。名前、ID の順 */
      async fetchChannels() {
        return await store.table(table.channels).select`
          WHERE deleted = 0
          ORDER BY name, id
        `
      },
    }),
    write: ({ store }) => ({
      saveChannel: (row: table.ChannelRow) =>
        store.table(table.channels).saveAll([row]),
    }),
  })
  .schema(({ string, boolean, array, object, ref }) => {
    const tags = array(object({ name: string(), displayName: string() }))
    return {
      create: {
        version: 1,
        body: {
          channelId: ref(table.channels.columns.id),
          name: string(),
          query: string(),
          tags,
          private: boolean(),
        },
      },
      update: {
        version: 1,
        body: {
          channelId: ref(table.channels.columns.id),
          name: string(),
          query: string(),
          tags,
        },
      },
      delete: {
        version: 1,
        body: { channelId: ref(table.channels.columns.id) },
      },
    }
  })
  .consumer(({ repo }) => ({
    async create(
      { id, lamport, user, time },
      { channelId, name, query, tags, private: isPrivate }
    ) {
      const existing = await repo.fetchChannel(channelId)
      if (existing) {
        if (
          compareOperations(
            { lamport: existing.createLamport, id: existing.createId },
            { lamport, id }
          ) <= 0
        ) {
          return
        }
        // 前の create が後から届いた: 作った人が変わり、評価済みの update と delete の許可が変わりうるので作り直す
        throw new RebuildRequiredError(
          `an earlier create of channel ${channelId} has arrived`
        )
      }
      await repo.saveChannel({
        id: channelId,
        owner: user,
        private: isPrivate,
        createdAt: time,
        createId: id,
        createLamport: lamport,
        name,
        query,
        tags: JSON.stringify(tags),
        settingsId: id,
        settingsLamport: lamport,
        deleted: false,
      })
    },
    /** 設定をまとめて置き換える。今の設定を書いた operation より後のときだけ (削除済みでも同じ規則で書く) */
    async update({ id, lamport }, { channelId, name, query, tags }) {
      const channel = await repo.fetchChannel(channelId)
      // allow が作った人を読むので、ここに届く時点でチャンネルはある
      if (!channel) {
        throw new WaitingError(`channel ${channelId} has not arrived`)
      }
      if (
        compareOperations(
          { lamport, id },
          { lamport: channel.settingsLamport, id: channel.settingsId }
        ) <= 0
      ) {
        return
      }
      await repo.saveChannel({
        ...channel,
        name,
        query,
        tags: JSON.stringify(tags),
        settingsId: id,
        settingsLamport: lamport,
      })
    },
    /** 削除済みにする。取り消しは無く、既に削除済みでも同じ結果になる */
    async delete(_meta, { channelId }) {
      const channel = await repo.fetchChannel(channelId)
      if (!channel) {
        throw new WaitingError(`channel ${channelId} has not arrived`)
      }
      await repo.saveChannel({ ...channel, deleted: true })
    },
  }))
  .allow(({ repo }) => {
    /**
     * operation の user がチャンネルを作った人と等しいか (null どうしも等しい)。
     * 判定に作った人が要るので、チャンネルが無ければ WaitingError を投げる (受信したものは create を待つ)
     */
    const isOwner = async (user: string | null, channelId: ChannelId) => {
      const channel = await repo.fetchChannel(channelId)
      if (!channel) {
        throw new WaitingError(`channel ${channelId} has not arrived`)
      }
      return channel.owner === user
    }
    // 作った人は、ログの順で最初の create のもので変わらない (前の create が後から届いたら作り直す) ので、判定の結果は届く順によらない。create は誰でもできる
    return {
      update: ({ user }, { channelId }) => isOwner(user, channelId),
      delete: ({ user }, { channelId }) => isOwner(user, channelId),
    }
  })
  .operation(({ repo }) => ({
    /**
     * チャンネルを作る。ID は、null なら UUIDv7 で作る (画面が作った後にそのチャンネルへ移るときは、`newChannelId()` で作って渡す)。
     * 手元に同じ ID のチャンネルがあるか、名前が空白だけか、query が読めないか、タグが規則に合わなければ例外を投げる。タグは名前の重なりを除く (前のものを残す)
     */
    async create(
      name: string,
      query: string,
      tags: readonly TagInput[],
      isPrivate: boolean,
      channelId: ChannelId | null
    ) {
      if (channelId !== null && (await repo.fetchChannel(channelId))) {
        // 既にある ID の create は、ログの順で後なので効かない (画面の誤り)
        throw new Error(`channel ${channelId} already exists`)
      }
      return [
        {
          channelId: channelId ?? newChannelId(),
          ...checkSettings(name, query, tags),
          private: isPrivate,
        },
      ]
    },
    /** チャンネルの名前・query・タグをまとめて変える。検査は create と同じ。作った人だけができる */
    update(
      channelId: ChannelId,
      name: string,
      query: string,
      tags: readonly TagInput[]
    ) {
      return [{ channelId, ...checkSettings(name, query, tags) }]
    },
    /** チャンネルを消す。取り消しは無い。作った人だけができる */
    delete: (channelId: ChannelId) => [{ channelId }],
  }))
  .core(({ repo }) => ({
    /** viewer に見えるチャンネル (削除されておらず、パブリックか、作った人が viewer)。名前、ID の順 */
    async getChannels(viewer: string | null): Promise<Channel[]> {
      return (await repo.fetchChannels())
        .filter((row) => isVisible(row, viewer))
        .map(toChannel)
    },
    /** viewer に見えるチャンネル 1 つ。無いか見えなければ null */
    async getChannel(
      channelId: ChannelId,
      viewer: string | null
    ): Promise<Channel | null> {
      const row = await repo.fetchChannel(channelId)
      return row && isVisible(row, viewer) ? toChannel(row) : null
    },
  }))
  .define()
