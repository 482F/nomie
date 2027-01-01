import { newMessageId } from '@nomie/client-core/plugin/builtin/message/index.ts'
import { messages } from '@nomie/client-core/plugin/builtin/message/table.ts'
import type { TagInput } from '@nomie/client-core/plugin/builtin/tag/name.ts'
import { recordTree } from '@nomie/client-core/query-language.ts'
import type { SearchTree } from '@nomie/client-core/terminal-channel/connect.ts'
import { computed, shallowRef } from 'vue'
import { chatUi } from './ui.ts'

/*
 * チャンネルの画面の投稿 (change channels の Decision 6・7)。message の ID を先に作って投稿し、
 * 投稿が済んだら、チャンネルの query の木とその件の `and` を 1 件だけ検索して、一覧に出るかを確かめる。
 * 出なければ、その件の ID を `mismatch` に置く (次に送り始めるまで残す)。query が読めない (木が無い) ときは、一覧を描かないので出ないとする。
 * 確かめは送る手順の外で行う (待たない。短い語の query では全件を読むので、投稿欄を止めない)。
 * 確かめの検索の失敗は投稿の失敗にしない (投稿は済んでいる)。送り始めるたびに世代を進め、前の投稿の確かめの結果は捨てる
 */

/** チャンネルの画面の setup で呼ぶ */
export function useChannelPost() {
  const plugins = chatUi.usePlugins()
  const search = chatUi.useSearch()
  const mismatch = shallowRef<string | null>(null)
  let generation = 0

  /** 一覧に出るかを確かめ、出なければ知らせる */
  async function check(id: string, tree: SearchTree, current: number) {
    try {
      const { records } = await search.value(
        { connection: 'and', children: [tree, recordTree(messages.name, id)] },
        { limit: 1 }
      )
      if (current === generation && records.length === 0) {
        mismatch.value = id
      }
    } catch (error) {
      console.warn(
        'could not check whether the post matches the channel',
        error
      )
    }
  }

  /** 投稿する。`tree` はチャンネルの query の木 (読めなければ null) */
  async function send(text: string, tags: TagInput[], tree: SearchTree | null) {
    generation += 1
    const current = generation
    mismatch.value = null
    const id = newMessageId()
    await plugins.value.message.operator.post(text, tags, id)
    if (tree === null) {
      mismatch.value = id
      return
    }
    void check(id, tree, current)
  }

  return {
    /** 一覧に出なかった投稿の message の ID (無ければ null) */
    mismatch: computed(() => mismatch.value),
    send,
  }
}
