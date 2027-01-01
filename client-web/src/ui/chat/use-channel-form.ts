import {
  newChannelId,
  type Channel,
} from '@nomie/client-core/plugin/builtin/channel/index.ts'
import type { TagInput } from '@nomie/client-core/plugin/builtin/tag/name.ts'
import { parseQuery } from '@nomie/client-core/query-language.ts'
import { computed, shallowRef, watch } from 'vue'
import { errorLabel } from '../../shell/labels.ts'
import { firstTagName } from './first-tag.ts'
import { queryErrorLabel } from './query-label.ts'
import { chatUi } from './ui.ts'
import { useTagList, type FindTag } from './use-tag-list.ts'

/*
 * チャンネルを作る・変えるフォームの手順 (change channels の Decision 8・9)。DOM を知らない。
 * 作るときは、query の初期値が `q`、タグの初期値は query の最初のタグ。タグの並びに手で触れるまでは、query を書き換えるとタグの初期値も追う。
 * 変えるときは今の設定を初期値にし、追わない (保存済みのタグを黙って置き換えない)。
 * 値の検査は保存のときに operation の関数が行い、失敗したら理由を出して残す。query が読めなければ保存できない
 */

/** フォームの始め方。作る (`q` は query の初期値) か、変える (そのチャンネル) */
export type ChannelFormInit =
  | { mode: 'create'; query: string }
  | { mode: 'edit'; channel: Channel }

/** 初期値のタグ (名前だけを決め、表示名は手元のタグがあればそれに引き直す) */
function tagsFromQuery(query: string): TagInput[] {
  const name = firstTagName(query)
  return name === null ? [] : [{ name, displayName: name }]
}

/** フォームの setup で呼ぶ。保存できたら、そのチャンネルの ID で resolve する */
export function useChannelForm(init: ChannelFormInit, findTag: FindTag) {
  const plugins = chatUi.usePlugins()
  const name = shallowRef(init.mode === 'edit' ? init.channel.name : '')
  const query = shallowRef(
    init.mode === 'edit' ? init.channel.query : init.query
  )
  const isPrivate = shallowRef(false)
  const tagList = useTagList(findTag)
  const saving = shallowRef(false)
  const error = shallowRef<string | null>(null)
  void tagList.reset(
    init.mode === 'edit' ? init.channel.tags : tagsFromQuery(query.value)
  )
  if (init.mode === 'create') {
    watch(query, (text) => {
      if (!tagList.touched.value) {
        void tagList.reset(tagsFromQuery(text))
      }
    })
  }

  /** query が読めないときの理由 (読めれば null) */
  const queryError = computed(() => {
    const parsed = parseQuery(query.value)
    return parsed.succeeded ? null : queryErrorLabel(query.value, parsed.error)
  })
  const canSave = computed(
    () => !saving.value && name.value.trim() !== '' && queryError.value === null
  )

  /** 保存する。できたらチャンネルの ID、できなければ null (理由は `error`) */
  async function save(): Promise<string | null> {
    if (!canSave.value) {
      return null
    }
    saving.value = true
    error.value = null
    try {
      await tagList.commit()
      const tags = [...tagList.tags.value]
      const { channel } = plugins.value
      if (init.mode === 'create') {
        const id = newChannelId()
        await channel.operator.create(
          name.value,
          query.value,
          tags,
          isPrivate.value,
          id
        )
        return id
      }
      await channel.operator.update(
        init.channel.id,
        name.value,
        query.value,
        tags
      )
      return init.channel.id
    } catch (e) {
      error.value = errorLabel(e)
      return null
    } finally {
      saving.value = false
    }
  }

  /** チャンネルを消す (変えるときだけ。確かめは部品が出す)。できたら true */
  async function remove(): Promise<boolean> {
    if (init.mode !== 'edit') {
      return false
    }
    saving.value = true
    error.value = null
    try {
      await plugins.value.channel.operator.delete(init.channel.id)
      return true
    } catch (e) {
      error.value = errorLabel(e)
      return false
    } finally {
      saving.value = false
    }
  }

  return {
    mode: init.mode,
    name,
    query,
    isPrivate,
    tagList,
    queryError,
    saving: computed(() => saving.value),
    error: computed(() => error.value),
    canSave,
    save,
    remove,
  }
}
