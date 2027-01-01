<script setup lang="ts">
import UiButton from '@my/vue/components/button/UiButton.vue'
import UiCheckbox from '@my/vue/components/checkbox/UiCheckbox.vue'
import UiTextField from '@my/vue/components/text-field/UiTextField.vue'
import { useRouter } from 'vue-router'
import { askConfirm } from '../../shell/confirm.ts'
import TagListField from './TagListField.vue'
import { chatUi } from './ui.ts'
import { useChannelForm, type ChannelFormInit } from './use-channel-form.ts'

/*
 * チャンネルを作る・変えるフォームの見た目。手順は useChannelForm に置き、ここは描いて操作を呼ぶだけにする。
 * 保存したらそのチャンネルの画面に、消したらチャンネルの一覧に移る。プライベートかは作るときだけ選べる。
 * 部品は始め方ごとに作り直す (使う側が key を付ける)
 */

const props = defineProps<{ init: ChannelFormInit }>()
const router = useRouter()
const link = chatUi.useLink()
const plugins = chatUi.usePlugins()
const form = useChannelForm(props.init, (name) =>
  plugins.value.tag.core.getTagByName(name)
)
const { name, query, isPrivate } = form

async function save() {
  const id = await form.save()
  if (id !== null) {
    await router.push(link.screen(chatUi.target('channel', { id, at: '' })))
  }
}

async function remove() {
  if (!(await askConfirm('このチャンネルを消しますか？'))) {
    return
  }
  if (await form.remove()) {
    await router.push(link.screen(chatUi.target('channels', {})))
  }
}
</script>

<template>
  <form class="channel-form" @submit.prevent="save">
    <h2>
      {{ form.mode === 'create' ? 'チャンネルを作る' : 'チャンネルの設定' }}
    </h2>
    <UiTextField
      v-model="name"
      name="name"
      label="名前"
      autocomplete="off"
      :readonly="form.saving.value"
    />
    <UiTextField
      v-model="query"
      name="query"
      label="検索"
      autocomplete="off"
      :readonly="form.saving.value"
    />
    <p v-if="form.queryError.value" class="query-error">
      {{ form.queryError.value }}
    </p>
    <p class="tags-label">投稿するときに付けるタグ</p>
    <TagListField
      :tag-list="form.tagList"
      :disabled="form.saving.value"
      @send="save"
    />
    <UiCheckbox
      v-if="form.mode === 'create'"
      v-model="isPrivate"
      name="private"
      label="自分だけに見せる"
      :disabled="form.saving.value"
    />
    <UiButton type="submit" :disabled="!form.canSave.value">保存する</UiButton>
    <UiButton
      v-if="form.mode === 'edit'"
      type="button"
      variant="warning"
      class="delete-channel"
      :disabled="form.saving.value"
      @click="remove"
    >
      消す
    </UiButton>
    <p v-if="form.error.value" class="channel-form-error">
      {{ form.error.value }}
    </p>
  </form>
</template>
