import { onScopeDispose, watch, type ShallowRef } from 'vue'
import type { Timeline } from './use-timeline.ts'

/*
 * timeline のスクロールの振る舞い (message-timeline の design の Decision 5、note-screen の Decision 5)。スクロールする要素の寸法だけを見る。
 *
 * 配置の前提 (「ユーザーが判断する点」の 1。chromium でだけ確かめる):
 * - スクロールするのは渡した 1 つの要素
 * - 件は、その要素の中で上から古い順の通常の並び (`flex-direction: column-reverse` にしない)。各件は `data-record-key` (件の識別) を持つ
 * - その要素は `overflow-anchor: none` (ブラウザの位置合わせに任せず、ここで位置を保つ)
 */

/** 下端・上端とみなす幅 (px)。仮の値 */
export const edgeSize = 24
/** スクロールが止まったとみなすまでの時間 (ms)。止まったら読んでいる位置を URL に書く */
export const settleDelay = 300

/** 描き直しの前に見えていた最上の件と、それより新しい件の識別 (古い順)、最上の件の要素の上端からの位置 */
export type Anchor = { keys: string[]; offset: number }

function itemElements(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>('[data-record-key]')
  )
}

/**
 * 要素の上端に一部でも見えている最上の件を覚える (件が無ければ null)。`slack` (px) より少なくしか見えていない件は見えていないとみなす
 * (上端に置いた件の上の件が、小数の位置の丸めで見えているとみなされないように)
 */
export function findAnchor(container: HTMLElement, slack = 0): Anchor | null {
  const top = container.getBoundingClientRect().top + slack
  const items = itemElements(container)
  const index = items.findIndex(
    (item) => top < item.getBoundingClientRect().bottom
  )
  const first = items[index]
  if (!first) {
    return null
  }
  return {
    keys: items.slice(index).flatMap((item) => item.dataset.recordKey ?? []),
    offset: first.getBoundingClientRect().top - top,
  }
}

/**
 * その件を要素の上端に置くようにスクロールする (`at` で開いたとき)。読んでいる位置として書くのも上端の件なので、
 * 書いた `at` で開き直すと同じ件が同じ所に来る (開き直すたびに位置がずれない)。件が無ければ何もしない
 */
export function placeItem(container: HTMLElement, key: string) {
  const target = itemElements(container).find(
    (item) => item.dataset.recordKey === key
  )
  if (!target) {
    return
  }
  container.scrollTop +=
    target.getBoundingClientRect().top - container.getBoundingClientRect().top
}

/** 覚えた件 (消えていれば、その次に新しい件) を、覚えた位置に置くようにスクロールする */
export function restoreAnchor(container: HTMLElement, anchor: Anchor) {
  const byKey = new Map(
    itemElements(container).map((item) => [item.dataset.recordKey, item])
  )
  // 最上の件が消えていれば、その次に新しい件を同じ位置に置く
  const target = anchor.keys
    .map((key) => byKey.get(key))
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
 * スクロールが止まったら、読んでいる位置 (上端に見えている件) を timeline に知らせる (止めている間だけ URL に書かれる)。
 * 返す `onScroll` を、スクロールする要素の scroll の知らせに渡す
 */
export function useTimelineScroll(
  container: Readonly<ShallowRef<HTMLElement | null>>,
  timeline: Timeline
) {
  let anchor: Anchor | null = null
  let rendered = false
  let settleTimer: ReturnType<typeof setTimeout> | undefined
  onScopeDispose(() => clearTimeout(settleTimer))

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
      const place = timeline.pendingPlace.value
      if (place !== null) {
        // `at` で開いた最初の描画: その件を上端に置く
        rendered = true
        placeItem(element, place)
        timeline.placed()
        fillFrozen(element)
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
      fillFrozen(element)
    },
    { flush: 'post' }
  )

  /** 止めている間に描いた件でスクロールできなければ、下端にいるのと同じに扱う (後の件が少なければ追従に戻り、多ければ読み足す) */
  function fillFrozen(element: HTMLElement) {
    if (
      !timeline.following.value &&
      element.scrollHeight <= element.clientHeight
    ) {
      timeline.setFollowing(true)
    }
  }

  /** スクロールが止まった: 上端に一部でも見えている最上の件を、読んでいる位置として知らせる */
  function settled() {
    const element = container.value
    if (!element || timeline.following.value) {
      return
    }
    const key = findAnchor(element, 1)?.keys[0]
    if (key !== undefined) {
      timeline.writeAnchor(key)
    }
  }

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
    clearTimeout(settleTimer)
    settleTimer = setTimeout(settled, settleDelay)
  }

  return { onScroll }
}
