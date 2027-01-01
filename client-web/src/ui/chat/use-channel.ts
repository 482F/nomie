import { useAsyncComputed } from '@my/vue/composables/async-computed/use-async-computed.ts'
import type { Channel } from '@nomie/client-core/plugin/builtin/channel/index.ts'
import { channels } from '@nomie/client-core/plugin/builtin/channel/table.ts'
import { computed } from 'vue'
import { chatUi } from './ui.ts'

/*
 * チャンネルの画面と設定の画面が読む、1 つのチャンネル (change channels の Decision 5・8)。
 * 見えるかはログイン中のユーザで core が決め、変えられるか (作った人か) は `can.delete` で読む
 * (`can.update` は設定の値の検査も走らせ、受信した不正な設定では reject するので使わない。
 * `update` と `delete` の許可が同じ規則であることは、channel の spec のテスト「ほかの人の変更」が両方の `can` を比べて守る)
 */

/** チャンネルの画面の setup で呼ぶ。`id` は画面の引数のチャンネルの ID */
export function useChannel(id: () => string) {
  const user = chatUi.useCurrentUser()
  const plugins = chatUi.usePlugins()
  const state = chatUi.useWatch(
    () => ({ id: channels.columns.id.as(id()), viewer: user.value }),
    ({ channel }, { id, viewer }) => channel.core.getChannel(id, viewer)
  )
  /** 読んだチャンネル。読み込み中は undefined、見えなければ null */
  const channel = computed((): Channel | null | undefined =>
    state.value.status === 'ready' ? state.value.value : undefined
  )
  /** 見えるチャンネルの ID (設定が変わっても同じ値なので、変えられるかを確かめ直さない) */
  const visibleId = computed(() => channel.value?.id ?? null)
  const canEdit = useAsyncComputed(async () => {
    const current = visibleId.value
    // ユーザを依存にする (await より前に読む)
    const viewer = user.value
    if (current === null || viewer === null) {
      return false
    }
    return await plugins.value.channel.can.delete(current)
  })
  return {
    state,
    channel,
    /** ログインしていて、作った人か。まだ 1 度も確かめ終えていなければ undefined (確かめ直す間は前の値) */
    canEdit: computed(() => canEdit.value.value),
  }
}
