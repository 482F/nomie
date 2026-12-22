import type { MessageView } from '@nomie/client-core/plugin/builtin/message/index.ts'
import { messages } from '@nomie/client-core/plugin/builtin/message/table.ts'
import type { Tag } from '@nomie/client-core/plugin/builtin/tag/table.ts'
import { recordTree } from '@nomie/client-core/query-language.ts'
import type {
  SearchCursor,
  SearchPage,
  SearchRecord,
  SearchResult,
  SearchTree,
} from '@nomie/client-core/terminal-channel/connect.ts'
import { computed, shallowRef, watch } from 'vue'
import {
  cursorAt,
  estimatedCursor,
  formatAnchor,
  parseAnchor,
} from './anchor.ts'
import { chatUi } from './ui.ts'

/*
 * timeline の振る舞い (message-timeline の design の Decision 4・5、note-screen の Decision 5、search-timeline の Decision 4)。
 * 検索の木に一致する件の、表示中の範囲・追従・読み足し・新着と、描く件の中身とタグを持ち、DOM を知らない。
 * 見た目 (部品) を作り直しても、この composable とそのテストは残る。
 *
 * 読む形は 3 つ:
 * - 追従している (下端にいる): 最新の `size` 件。`size` は 50 から始め、要素が埋まらないときだけ増やす
 * - 止めている (下端を離れた): 表示中の範囲 `{ from, to }` を、位置で読み直す (途中に後から届いた件も入る)。
 *   表示は `maxItems` 件までで、超えたら最後に読み足した側 (`grow`) と反対の側を描かない
 *   (上端で読み足していれば新しい側を描かずに新着として数え、下端で読み足していれば古い側を描かない。読んでいる端の件を消さない)
 * - その件の位置 (URL の `at` で開いた): その件の前後を読む。最初の結果が届いたら止めた形に移る (位置が求められなければ追従する)
 * 止めている間は、読んでいる位置 (画面の上端の件) を URL の `at` に書く。追従している間は `at` を外す。
 * 古い件があるかは、読み直すたびに確かめ直す (同期で古い件が後から増えるので、「先頭に届いた」を一度決めて戻さない形にしない)
 */

/** 1 回に読み足す件数と、開いたときの件数 */
export const pageSize = 50
/** 表示する件数の上限 (1 回の読み直しで 1 つの文に渡す値の数を抑える) */
export const maxItems = 500
/** 新着を数える上限 (これ以上は「新着 100 件以上」) */
export const newCountCap = 100
/** その件の位置で開くときに、その位置の前と後にそれぞれ読む件数 */
export const aroundSize = 25

/** 読む形 */
export type TimelineMode =
  | { kind: 'following'; size: number }
  | {
      kind: 'frozen'
      from: SearchCursor
      to: SearchCursor
      /** 最後に読み足した側 (上限を超えたら、反対の側を描かない) */
      grow: 'older' | 'newer'
    }
  | { kind: 'around'; at: string }

/** timeline の 1 件 */
export type TimelineEntry = {
  /** 件の識別 (`<type>/<id>`。URL の `at` と同じ形) */
  key: string
  record: SearchRecord
  /** message なら本文など。描き方を持たない type の件は null */
  message: MessageView | null
}

/** 1 回の読み直しの結果 */
export type TimelinePage = {
  /** 描く件 (古い順) */
  items: TimelineEntry[]
  /** 描いている最古の件より古い件があるか */
  hasOlder: boolean
  /** 描いている最後の件より後の件数 (`newCountCap` で打ち切る。追従している間は 0) */
  newCount: number
  /** 描く件に付いているタグ (件の ID → 名前の順のタグ。タグの無い件は持たない) */
  tags: { [recordId in string]?: Tag[] }
  /** 実行器が解決できなかった条件 (読み込んでいないプラグインの条件など) */
  unresolved: SearchResult['unresolved']
  /**
   * その件の位置で開いたときの結果だけが持つ。`located` は位置が求められたか (求められなければ `items` は最新の件)、
   * `found` は描く件にあるその件の識別 (削除済み・未着・検索に一致しないなら null)、`place` は位置を合わせる件の識別 (その件か、その位置の次の件)
   */
  anchor?: { located: boolean; found: string | null; place: string | null }
}

/** 描く件のタグを一度に読み、件の ID ごとに分ける */
async function readTags(
  tag: {
    core: {
      getTagsByRecordIds: (
        ids: string[]
      ) => Promise<(Tag & { recordId: string })[]>
    }
  },
  records: SearchRecord[]
): Promise<TimelinePage['tags']> {
  const tags: TimelinePage['tags'] = {}
  for (const { recordId, ...rest } of await tag.core.getTagsByRecordIds(
    records.map(({ id }) => id)
  )) {
    ;(tags[recordId] ??= []).push(rest)
  }
  return tags
}

/** 検索の結果から、描く件を組み立てる。message の本文はまとめて読む。検索の後に無くなった message は描かない (その変化で読み直される) */
async function readEntries(
  message: {
    core: { getMessages: (ids: MessageView['id'][]) => Promise<MessageView[]> }
  },
  records: SearchRecord[]
): Promise<TimelineEntry[]> {
  const ids = records.flatMap(({ type, id }) =>
    type === messages.name ? messages.columns.id.as(id) : []
  )
  const views = new Map<string, MessageView>(
    (await message.core.getMessages(ids)).map((view) => [view.id, view])
  )
  return records.flatMap((record): TimelineEntry[] => {
    const key = formatAnchor(record.type, record.id)
    if (record.type !== messages.name) {
      return [{ key, record, message: null }]
    }
    const view = views.get(record.id)
    return view ? [{ key, record, message: view }] : []
  })
}

function cursorOf({ createdAt, id, source }: SearchRecord): SearchCursor {
  return { createdAt, id, source }
}

function frozenOf(
  items: TimelineEntry[],
  grow: 'older' | 'newer'
): TimelineMode | null {
  const first = items[0]
  const last = items.at(-1)
  return first && last
    ? {
        kind: 'frozen',
        from: cursorOf(first.record),
        to: cursorOf(last.record),
        grow,
      }
    : null
}

/** 開いたときの読む形 (`at` が空なら追従) */
function initialMode(at: string): TimelineMode {
  return at === ''
    ? { kind: 'following', size: pageSize }
    : { kind: 'around', at }
}

/**
 * timeline の画面の setup で呼ぶ。`tree` は描く検索の木 (替えるときは部品を作り直す。前の検索の範囲と位置を持ち越さないため)。`at` は今の URL の `at` の値 (読んでいる位置)、
 * `writeAt` は URL の `at` を書き換える関数 (履歴を増やさない。空なら `at` を外す)
 */
export function useTimeline(
  tree: SearchTree,
  at: () => string = () => '',
  writeAt: (value: string) => void = () => {}
) {
  const search = chatUi.useSearch()
  const mode = shallowRef<TimelineMode>(initialMode(at()))
  /** `at` で開いた件の印 (無ければ null) と、その件が timeline に無いこと。`at` が外から替わるまで残す */
  const opened = shallowRef<{ highlighted: string | null; missing: boolean }>({
    highlighted: null,
    missing: false,
  })
  /** 位置を合わせる件 (`at` で開いた最初の描画で、scroll の composable が合わせて消す) */
  const pendingPlace = shallowRef<string | null>(null)
  /** 最後に自分で URL に書いた `at` (外から替わった `at` と見分ける) */
  let written: string | null = null

  const page = chatUi.useWatch(
    () => mode.value,
    async ({ message, tag }, current, { search }): Promise<TimelinePage> => {
      // 1 回の実行の検索はどれも同じ木なので、解決できない条件も同じになる
      let unresolved: TimelinePage['unresolved'] = []
      /** 検索して、古い順に返す */
      const find = async (page: SearchPage): Promise<SearchRecord[]> => {
        const result = await search(tree, page)
        unresolved = result.unresolved
        return result.records.reverse()
      }
      /** 描く件の中身とタグを読む */
      const fill = async (records: SearchRecord[]) => {
        const [items, tags] = await Promise.all([
          readEntries(message, records),
          readTags(tag, records),
        ])
        return { items, tags, unresolved }
      }
      const latestPage = async (size: number): Promise<TimelinePage> => {
        const rows = await find({ limit: size + 1 })
        const hasOlder = size < rows.length
        return {
          ...(await fill(hasOlder ? rows.slice(1) : rows)),
          hasOlder,
          newCount: 0,
        }
      }
      /** 描く件の前後を確かめてページにする。新着は `newAfter` より後を数える */
      const framedPage = async (
        records: SearchRecord[],
        newAfter: SearchCursor
      ): Promise<TimelinePage> => {
        const first = records[0]
        const [older, newer, filled] = await Promise.all([
          first ? find({ before: cursorOf(first), limit: 1 }) : [],
          find({ after: newAfter, limit: newCountCap, take: 'oldest' }),
          fill(records),
        ])
        return {
          ...filled,
          hasOlder: 0 < older.length,
          newCount: newer.length,
        }
      }
      /** 件の位置。検索の対象にある件と削除済みの message は作成時刻、手元に無い件は ID の時刻 */
      const locate = async (type: string, id: string) => {
        const {
          records: [record],
        } = await search(recordTree(type, id), { limit: 1 })
        if (record) {
          return cursorOf(record)
        }
        const [view] =
          type === messages.name
            ? await message.core.getMessages([messages.columns.id.as(id)])
            : []
        return view ? cursorAt(view.createdAt, view.id) : estimatedCursor(id)
      }

      if (current.kind === 'following') {
        return await latestPage(current.size)
      }
      if (current.kind === 'around') {
        const anchor = parseAnchor(current.at)
        const cursor =
          anchor.kind === 'record' ? await locate(anchor.type, anchor.id) : null
        if (cursor) {
          const [until, after] = await Promise.all([
            // その件が一致すれば、最後の 1 件になる
            find({ to: cursor, limit: aroundSize + 1 }),
            find({ after: cursor, limit: aroundSize, take: 'oldest' }),
          ])
          const last = until.at(-1)
          const shown =
            last && formatAnchor(last.type, last.id) === current.at
              ? last
              : null
          const records = [
            ...(shown ? until : until.slice(-aroundSize)),
            ...after,
          ]
          const newest = records.at(-1)
          const place = shown ?? after[0] ?? newest
          if (newest && place) {
            return {
              ...(await framedPage(records, cursorOf(newest))),
              anchor: {
                located: true,
                found: shown ? current.at : null,
                place: formatAnchor(place.type, place.id),
              },
            }
          }
        }
        // 位置が求められないか、その前後に件が無い
        return {
          ...(await latestPage(pageSize)),
          anchor: { located: false, found: null, place: null },
        }
      }
      const rows = await find({
        from: current.from,
        to: current.to,
        limit: maxItems + 1,
        take: current.grow === 'older' ? 'oldest' : 'newest',
      })
      if (current.grow === 'older') {
        const records = rows.slice(0, maxItems)
        const last = records.at(-1)
        // 上限で新しい側を落としたら、描いた最後の件より後を新着に数える
        return await framedPage(
          records,
          maxItems < rows.length && last ? cursorOf(last) : current.to
        )
      }
      // 下端で読み足した: 上限で古い側を落とす (落とした件は上端でまた読み足せる)
      return await framedPage(
        maxItems < rows.length ? rows.slice(rows.length - maxItems) : rows,
        current.to
      )
    }
  )

  /** 最後に読めた結果 (読み直しの間も前の結果を残す) */
  const latest = computed<TimelinePage | null>(() =>
    page.value.status === 'ready' ? page.value.value : null
  )
  const loadingOlder = shallowRef(false)
  const loadingNewer = shallowRef(false)
  /** 形の世代。読み足しの間に形が変わったら、届いた結果を捨てる */
  let generation = 0

  /** URL の `at` を書く。今の値と同じなら書かない */
  function setAt(value: string) {
    written = value
    if (value !== at()) {
      writeAt(value)
    }
  }

  function reset(next: TimelineMode) {
    generation++
    loadingOlder.value = false
    loadingNewer.value = false
    mode.value = next
  }

  // その件の位置で開いた最初の結果: 印と知らせを覚え、止めた形に移る (位置が求められなければ追従し、`at` を外す)
  watch(latest, (result) => {
    if (mode.value.kind !== 'around' || !result?.anchor) {
      return
    }
    const { located, found, place } = result.anchor
    opened.value = { highlighted: found, missing: found === null }
    const frozen = located ? frozenOf(result.items, 'older') : null
    if (frozen) {
      pendingPlace.value = place
      reset(frozen)
    } else {
      follow()
    }
  })

  // 外から替わった `at` (戻る・進む、URL を直した) で開き直す。自分で書いた値では開き直さない
  watch(at, (value) => {
    if (value === written) {
      return
    }
    written = null
    opened.value = { highlighted: null, missing: false }
    pendingPlace.value = null
    reset(initialMode(value))
  })

  function follow() {
    if (mode.value.kind !== 'following' || mode.value.size !== pageSize) {
      reset({ kind: 'following', size: pageSize })
    } else {
      generation++
      loadingOlder.value = false
      loadingNewer.value = false
    }
    // 追従している間は `at` を付けない
    setAt('')
  }

  /**
   * 下端に来た (true) か、離れた (false)。形が変わるときだけ替える。
   * 止めている間に下端に来たら、後の件が `pageSize` 件未満なら追従に戻り (追従は最新の `pageSize` 件を描くので間を飛ばさない)、
   * そうでなければ後の件を読み足す
   */
  function setFollowing(following: boolean) {
    const current = mode.value
    if (following) {
      if (current.kind === 'frozen') {
        const shown = latest.value
        // 範囲の件がすべて一致しなくなったら、読み足す起点が無いので最新に戻る
        if (!shown?.items.length || shown.newCount < pageSize) {
          follow()
        } else {
          void loadNewer()
        }
      }
      return
    }
    const frozen =
      current.kind === 'following'
        ? frozenOf(latest.value?.items ?? [], 'older')
        : null
    if (frozen) {
      mode.value = frozen
    }
  }

  /** 新着を描いて下端に移る (「新着 N 件」を押したとき・投稿したとき) */
  function showLatest() {
    follow()
  }

  /** 追従している間に要素が埋まらないとき、最新の件数を増やす (古い件がある間だけ) */
  function growLatest() {
    const current = mode.value
    if (
      current.kind === 'following' &&
      latest.value?.hasOlder &&
      current.size < maxItems
    ) {
      mode.value = { kind: 'following', size: current.size + pageSize }
    }
  }

  /** 止めている間に、描いている最古の件より前の `pageSize` 件を範囲に足す。読み足しの間は重ねて読まない */
  async function loadOlder() {
    const current = mode.value
    const shown = latest.value
    const first = shown?.items[0]
    const last = shown?.items.at(-1)
    if (
      current.kind !== 'frozen' ||
      loadingOlder.value ||
      !shown?.hasOlder ||
      !first ||
      !last
    ) {
      return
    }
    const started = ++generation
    loadingOlder.value = true
    try {
      const { records } = await search.value(tree, {
        before: cursorOf(first.record),
        limit: pageSize,
      })
      const oldest = records.at(-1)
      if (started !== generation || !oldest) {
        return
      }
      // `to` は描いている最後の件。範囲が上限を超えれば、読み直しが新しい側を描かずに新着に数える
      mode.value = {
        kind: 'frozen',
        from: cursorOf(oldest),
        to: current.grow === 'older' ? current.to : cursorOf(last.record),
        grow: 'older',
      }
    } finally {
      if (started === generation) {
        loadingOlder.value = false
      }
    }
  }

  /** 止めている間に、描いている最後の件より後の `pageSize` 件を範囲に足す。読み足しの間は重ねて読まない */
  async function loadNewer() {
    const current = mode.value
    const shown = latest.value
    const first = shown?.items[0]
    const last = shown?.items.at(-1)
    if (
      current.kind !== 'frozen' ||
      loadingNewer.value ||
      !shown ||
      shown.newCount === 0 ||
      !first ||
      !last
    ) {
      return
    }
    const started = ++generation
    loadingNewer.value = true
    try {
      const { records } = await search.value(tree, {
        after: cursorOf(last.record),
        limit: pageSize,
        take: 'oldest',
      })
      const newest = records[0]
      if (started !== generation || !newest) {
        return
      }
      // `from` は描いている最初の件。範囲が上限を超えれば、読み直しが古い側を描かない
      mode.value = {
        kind: 'frozen',
        from: cursorOf(first.record),
        to: cursorOf(newest),
        grow: 'newer',
      }
    } finally {
      if (started === generation) {
        loadingNewer.value = false
      }
    }
  }

  /** 読んでいる位置 (画面の上端に見えている件) を URL の `at` に書く。止めている間だけ書く */
  function writeAnchor(key: string) {
    if (mode.value.kind === 'frozen') {
      setAt(key)
    }
  }

  /** 位置を合わせた (scroll の composable が呼ぶ) */
  function placed() {
    pendingPlace.value = null
  }

  return {
    /** 読み直しの状態 (読み込み中・結果・失敗) */
    page,
    /** 最後に読めた結果 */
    latest,
    /** 今の読む形 */
    mode: computed(() => mode.value),
    following: computed(() => mode.value.kind === 'following'),
    loadingOlder: computed(() => loadingOlder.value),
    loadingNewer: computed(() => loadingNewer.value),
    /** `at` で開いた件 (印を付ける) */
    highlighted: computed(() => opened.value.highlighted),
    /** `at` の件が timeline に無い (削除済み・未着・検索に一致しない) */
    missing: computed(() => opened.value.missing),
    /** 位置を合わせる件 */
    pendingPlace: computed(() => pendingPlace.value),
    placed,
    setFollowing,
    showLatest,
    growLatest,
    loadOlder,
    loadNewer,
    writeAnchor,
  }
}

export type Timeline = ReturnType<typeof useTimeline>
