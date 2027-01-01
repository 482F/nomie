import {
  toTagInput,
  type TagInput,
} from '@nomie/client-core/plugin/builtin/tag/name.ts'
import { computed, shallowRef } from 'vue'

/*
 * タグの並びの入力の手順 (投稿欄とチャンネルの設定が使う。message-tags の Decision 5、change channels の Decision 9)。
 * タグは 1 つずつ確定して並べる (空白は区切りにしない)。確定は入力を名前と表示名に変え、名前が空か、同じ名前が並んでいれば足さない。
 * 並んだタグは、手元に同じ名前のタグがあればその表示名で出す (投稿した後に timeline に出る表示名と揃える)。初期値も同じく引き直して並べる
 */

/** 手元にある同じ名前のタグを引く関数 (無ければ null) */
export type FindTag = (name: string) => Promise<{ displayName: string } | null>

/** タグの並びの入力の setup で呼ぶ */
export function useTagList(findTag: FindTag) {
  const tags = shallowRef<readonly TagInput[]>([])
  const draft = shallowRef('')
  /** 手で足すか外したか (設定の画面が、初期値を追うのをやめるのに使う) */
  const touched = shallowRef(false)
  /** 確定と置き換えの途中のもの (送るときに待つ)。置き換えのたびに世代を進め、古い世代の確定は捨てる */
  let pending: Promise<void> = Promise.resolve()
  let generation = 0

  const hasTag = (name: string) => tags.value.some((tag) => tag.name === name)

  /** 手元のタグがあればその表示名にする */
  async function localized(input: TagInput): Promise<TagInput> {
    const local = await findTag(input.name).catch(() => null)
    return local ? { ...input, displayName: local.displayName } : input
  }

  /** 入力中のタグを確定する。入力欄はすぐに空にし、手元のタグの表示名を引いてから並びに足す */
  function commit(): Promise<void> {
    const input = toTagInput(draft.value)
    draft.value = ''
    if (!input || hasTag(input.name)) {
      return pending
    }
    touched.value = true
    const current = generation
    const committed = pending.then(async () => {
      const tag = await localized(input)
      if (current !== generation || hasTag(input.name)) {
        return
      }
      tags.value = [...tags.value, tag]
    })
    pending = committed
    return committed
  }

  /** 並んだタグを外す */
  function remove(name: string) {
    touched.value = true
    tags.value = tags.value.filter((tag) => tag.name !== name)
  }

  /**
   * 並びを置き換える (初期値にする・戻す)。名前の重なりは前のものを残し、手元のタグの表示名を引いてから並べる。
   * 途中の確定は捨て、手で触れた印を消す
   */
  function reset(initial: readonly TagInput[]): Promise<void> {
    generation += 1
    const current = generation
    touched.value = false
    const unique = initial.filter(
      (tag, i) => initial.findIndex(({ name }) => name === tag.name) === i
    )
    tags.value = unique
    if (unique.length === 0) {
      return pending
    }
    const replaced = pending.then(async () => {
      const localizedTags = await Promise.all(unique.map(localized))
      if (current === generation) {
        tags.value = localizedTags
      }
    })
    pending = replaced
    return replaced
  }

  return {
    /** 確定したタグの並び */
    tags: computed(() => tags.value),
    /** タグの入力欄の文字列 */
    draft,
    touched: computed(() => touched.value),
    commit,
    remove,
    reset,
  }
}

export type TagList = ReturnType<typeof useTagList>
