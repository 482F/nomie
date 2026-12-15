import type {
  MessageCursor,
  MessageView,
} from '@nomie/client-core/plugin/builtin/message/index.ts'
import type { Tag } from '@nomie/client-core/plugin/builtin/tag/table.ts'
import { computed, shallowRef } from 'vue'
import { messageUi } from './ui.ts'

/*
 * timeline の振る舞い (design の Decision 4・5)。表示中の範囲・追従・読み足し・新着と、描く件のタグを持ち、DOM を知らない。
 * 見た目 (部品) を作り直しても、この composable とそのテストは残る。
 *
 * 読む形は 2 つ:
 * - 追従している (下端にいる): 最新の `size` 件。`size` は 50 から始め、要素が埋まらないときだけ増やす
 * - 止めている (下端を離れた): 表示中の範囲 `{ from, to }` を、位置で読み直す (途中に後から届いた件も入る)。
 *   表示は `maxItems` 件までで、超えたら新しい側を描かずに新着として数える (読んでいる件と、それより古い件を消さない)
 * 古い件があるかは、読み直すたびに確かめ直す (同期で古い件が後から増えるので、「先頭に届いた」を一度決めて戻さない形にしない)
 */

/** 1 回に読み足す件数と、開いたときの件数 */
export const pageSize = 50
/** 表示する件数の上限 (1 回の読み直しで 1 つの文に渡す値の数を抑える) */
export const maxItems = 500
/** 新着を数える上限 (これ以上は「新着 100 件以上」) */
export const newCountCap = 100

/** 読む形 */
export type TimelineMode =
  | { kind: 'following'; size: number }
  | { kind: 'frozen'; from: MessageCursor; to: MessageCursor }

/** 1 回の読み直しの結果 */
export type TimelinePage = {
  /** 描く件 (古い順) */
  items: MessageView[]
  /** 描いている最古の件より古い件があるか */
  hasOlder: boolean
  /** 描いている最後の件より後の件数 (`newCountCap` で打ち切る。追従している間は 0) */
  newCount: number
  /** 描く件に付いているタグ (message の ID → 名前の順のタグ。タグの無い件は持たない) */
  tags: { [messageId in string]?: Tag[] }
}

/** 描く件のタグを一度に読み、message の ID ごとに分ける */
async function readTags(
  tag: {
    core: {
      getTagsByRecordIds: (
        ids: string[]
      ) => Promise<(Tag & { recordId: string })[]>
    }
  },
  items: MessageView[]
): Promise<TimelinePage['tags']> {
  const tags: TimelinePage['tags'] = {}
  for (const { recordId, ...rest } of await tag.core.getTagsByRecordIds(
    items.map(({ id }) => id)
  )) {
    ;(tags[recordId] ??= []).push(rest)
  }
  return tags
}

function cursorOf(view: MessageView): MessageCursor {
  return { createdAt: view.createdAt, id: view.id }
}

/** timeline の画面の setup で呼ぶ */
export function useTimeline() {
  const plugins = messageUi.usePlugins()
  const mode = shallowRef<TimelineMode>({ kind: 'following', size: pageSize })

  const page = messageUi.useWatch(
    () => mode.value,
    async ({ message, tag }, current): Promise<TimelinePage> => {
      if (current.kind === 'following') {
        const rows = await message.core.getTimeline({ limit: current.size + 1 })
        const hasOlder = current.size < rows.length
        const items = hasOlder ? rows.slice(1) : rows
        return {
          items,
          hasOlder,
          newCount: 0,
          tags: await readTags(tag, items),
        }
      }
      const rows = await message.core.getTimelineRange({
        from: current.from,
        to: current.to,
        limit: maxItems + 1,
      })
      const items = rows.slice(0, maxItems)
      const last = items.at(-1)
      // 上限で新しい側を落としたら、描いた最後の件より後を新着に数える
      const newAfter =
        maxItems < rows.length && last ? cursorOf(last) : current.to
      const [older, newer, tags] = await Promise.all([
        message.core.getTimeline({ before: current.from, limit: 1 }),
        message.core.getTimeline({ after: newAfter, limit: newCountCap }),
        readTags(tag, items),
      ])
      return {
        items,
        hasOlder: 0 < older.length,
        newCount: newer.length,
        tags,
      }
    }
  )

  /** 最後に読めた結果 (読み直しの間も前の結果を残す) */
  const latest = computed<TimelinePage | null>(() =>
    page.value.status === 'ready' ? page.value.value : null
  )
  const loadingOlder = shallowRef(false)
  /** 形の世代。読み足しの間に形が変わったら、届いた結果を捨てる */
  let generation = 0

  function follow() {
    generation++
    loadingOlder.value = false
    if (mode.value.kind !== 'following' || mode.value.size !== pageSize) {
      mode.value = { kind: 'following', size: pageSize }
    }
  }

  /** 下端に来た (true) か、離れた (false)。形が変わるときだけ替える */
  function setFollowing(following: boolean) {
    if (following) {
      if (mode.value.kind !== 'following') {
        follow()
      }
      return
    }
    const items = latest.value?.items ?? []
    const first = items[0]
    const last = items.at(-1)
    if (mode.value.kind === 'following' && first && last) {
      mode.value = { kind: 'frozen', from: cursorOf(first), to: cursorOf(last) }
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
    if (
      current.kind !== 'frozen' ||
      loadingOlder.value ||
      !shown?.hasOlder ||
      !first
    ) {
      return
    }
    const started = ++generation
    loadingOlder.value = true
    try {
      const older = await plugins.value.message.core.getTimeline({
        before: cursorOf(first),
        limit: pageSize,
      })
      const oldest = older[0]
      if (started !== generation || !oldest) {
        return
      }
      // `to` はそのまま。範囲が上限を超えれば、読み直しが新しい側を描かずに新着に数える (範囲の途中に件が届いたときと同じ 1 か所で決める)
      mode.value = { kind: 'frozen', from: cursorOf(oldest), to: current.to }
    } finally {
      if (started === generation) {
        loadingOlder.value = false
      }
    }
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
    setFollowing,
    showLatest,
    growLatest,
    loadOlder,
  }
}

export type Timeline = ReturnType<typeof useTimeline>
