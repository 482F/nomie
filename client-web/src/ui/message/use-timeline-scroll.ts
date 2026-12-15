import { watch, type ShallowRef } from 'vue'
import type { Timeline } from './use-timeline.ts'

/*
 * timeline のスクロールの振る舞い (design の Decision 5)。スクロールする要素の寸法だけを見る。
 *
 * 配置の前提 (「ユーザーが判断する点」の 1。chromium でだけ確かめる):
 * - スクロールするのは渡した 1 つの要素
 * - 件は、その要素の中で上から古い順の通常の並び (`flex-direction: column-reverse` にしない)。各件は `data-message-id` を持つ
 * - その要素は `overflow-anchor: none` (ブラウザの位置合わせに任せず、ここで位置を保つ)
 */

/** 下端・上端とみなす幅 (px)。仮の値 */
export const edgeSize = 24

/** 描き直しの前に見えていた最上の件と、それより新しい件の ID (古い順)、最上の件の要素の上端からの位置 */
export type Anchor = { ids: string[]; offset: number }

function itemElements(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>('[data-message-id]')
  )
}

/** 要素の上端に一部でも見えている最上の件を覚える (件が無ければ null) */
export function findAnchor(container: HTMLElement): Anchor | null {
  const top = container.getBoundingClientRect().top
  const items = itemElements(container)
  const index = items.findIndex(
    (item) => top < item.getBoundingClientRect().bottom
  )
  const first = items[index]
  if (!first) {
    return null
  }
  return {
    ids: items.slice(index).flatMap((item) => item.dataset.messageId ?? []),
    offset: first.getBoundingClientRect().top - top,
  }
}

/** 覚えた件 (消えていれば、その次に新しい件) を、覚えた位置に置くようにスクロールする */
export function restoreAnchor(container: HTMLElement, anchor: Anchor) {
  const byId = new Map(
    itemElements(container).map((item) => [item.dataset.messageId, item])
  )
  // 最上の件が消えていれば、その次に新しい件を同じ位置に置く
  const target = anchor.ids
    .map((id) => byId.get(id))
    .find((item) => item !== undefined)
  if (!target) {
    return
  }
  const offset =
    target.getBoundingClientRect().top - container.getBoundingClientRect().top
  container.scrollTop += offset - anchor.offset
}

/**
 * timeline の要素の寸法から、追従・読み足しを判定し、描き直しの後の位置を合わせる。
 * 返す `onScroll` を、スクロールする要素の scroll の知らせに渡す
 */
export function useTimelineScroll(
  container: Readonly<ShallowRef<HTMLElement | null>>,
  timeline: Timeline
) {
  let anchor: Anchor | null = null
  let rendered = false

  // 描き直しの前: 追従していなければ、見えている最上の件を覚える
  watch(
    () => timeline.latest.value,
    () => {
      const element = container.value
      anchor =
        element && rendered && !timeline.following.value
          ? findAnchor(element)
          : null
    },
    { flush: 'pre' }
  )

  // 描き直しの後: 追従しているなら下端へ、そうでなければ覚えた件を同じ位置に置く
  watch(
    () => timeline.latest.value,
    (latest) => {
      const element = container.value
      if (!element || !latest) {
        return
      }
      if (!rendered || timeline.following.value) {
        rendered = true
        element.scrollTop = element.scrollHeight
        if (element.scrollHeight <= element.clientHeight) {
          // 描いた件で埋まらない (スクロールできない) 間は、件数を増やす
          timeline.growLatest()
        }
        return
      }
      if (anchor) {
        restoreAnchor(element, anchor)
      }
    },
    { flush: 'post' }
  )

  /** スクロールの知らせ。下端から `edgeSize` 以内なら追従、離れたら止め、上端から `edgeSize` 以内なら読み足す */
  function onScroll() {
    const element = container.value
    if (!element) {
      return
    }
    const fromBottom =
      element.scrollHeight - element.scrollTop - element.clientHeight
    timeline.setFollowing(fromBottom <= edgeSize)
    if (element.scrollTop <= edgeSize && !timeline.following.value) {
      void timeline.loadOlder()
    }
  }

  return { onScroll }
}
