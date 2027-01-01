<script setup lang="ts">
import UiButton from '@my/vue/components/button/UiButton.vue'
import UiCheckbox from '@my/vue/components/checkbox/UiCheckbox.vue'
import UiConfirmDialog from '@my/vue/components/confirm-dialog/UiConfirmDialog.vue'
import UiTextArea from '@my/vue/components/text-area/UiTextArea.vue'
import UiTextField from '@my/vue/components/text-field/UiTextField.vue'
import type { WorkspaceHandle } from '@nomie/client-core/terminal-channel/connect.ts'
import { computed, reactive, shallowRef } from 'vue'
import { sendableKey, useSenders } from './use-senders.ts'

/*
 * 送り手 (change sender): 一覧 (投函口に登録が残っているか)・登録 (handle・表示名・送ってよい type)・資格の表示 (1 度だけ、コピー)・取り消し
 */

const props = defineProps<{ handle: WorkspaceHandle }>()
const emit = defineEmits<{ close: [] }>()
const senders = useSenders(props.handle)

const form = reactive({ handle: '', displayName: '' })
/** 選んだ type (sendableKey) */
const checked = reactive<Record<string, boolean>>({})
const formMessage = shallowRef<string | null>(null)
const copyMessage = shallowRef<string | null>(null)
/** 取り消すのを確かめている送り手 */
const confirming = shallowRef<{ senderId: string; label: string } | null>(null)

/** 取り消していない送り手 (取り消したものは一覧の後ろに薄く出す) */
const activeSenders = computed(
  () => senders.listing.value?.senders.filter(({ revoked }) => !revoked) ?? []
)
const revokedSenders = computed(
  () => senders.listing.value?.senders.filter(({ revoked }) => revoked) ?? []
)

function serverLabel(onServer: boolean | null): string {
  if (onServer === null) {
    return '投函口の登録は、つないでいないので分かりません'
  }
  return onServer ? '投函口に登録があります' : '投函口の登録が外れています'
}

async function submit() {
  formMessage.value = await senders.register({
    handle: form.handle,
    displayName: form.displayName,
    allowed: senders.sendableTypes.filter((t) => checked[sendableKey(t)]),
  })
  if (formMessage.value === null) {
    form.handle = ''
    form.displayName = ''
    for (const key of Object.keys(checked)) {
      checked[key] = false
    }
  }
}

async function copy() {
  copyMessage.value = (await senders.copyIssued())
    ? 'コピーしました'
    : 'コピーできないので、欄から写してください'
}

function closeIssued() {
  copyMessage.value = null
  senders.dismissIssued()
}

async function confirmRevoke() {
  const target = confirming.value
  if (!target) {
    return
  }
  await senders.revoke(target.senderId)
  confirming.value = null
}
</script>

<template>
  <section class="senders-panel" aria-label="送り手">
    <h2>送り手</h2>
    <p>
      送り手は、このワークスペースにデータを送るだけの仕組みです (RSS
      の取り込みなど)。ほかの端末のデータは読めません
    </p>
    <p v-if="!senders.available" class="senders-unavailable">
      このワークスペースは送り手のプラグインを読み込んでいません
    </p>
    <template v-else>
      <p v-if="senders.error.value" class="senders-error">
        {{ senders.error.value }}
      </p>
      <p v-if="senders.intake.value === 'unsupported'" class="senders-intake">
        この端末は投函を取り込めません。ほかの端末が取り込んだものは同期で届きます
      </p>

      <section
        v-if="senders.issued.value"
        class="senders-issued"
        aria-label="送り手の資格"
      >
        <h3>{{ senders.issued.value.handle }} の資格</h3>
        <p>
          送り手に設定する文字列です。この画面を閉じると、もう見られません。秘密の鍵を含むので、ほかの人に見せないでください
        </p>
        <UiTextArea
          :model-value="senders.issued.value.credential"
          label="資格"
          name="credential"
          readonly
        />
        <UiButton class="copy-credential" @click="copy">コピー</UiButton>
        <UiButton
          variant="secondary"
          class="close-credential"
          @click="closeIssued"
        >
          閉じる
        </UiButton>
        <p v-if="copyMessage" class="copy-message">{{ copyMessage }}</p>
      </section>

      <p v-if="senders.listing.value === null">読んでいます</p>
      <template v-else>
        <p
          v-if="
            activeSenders.length <= 0 &&
            (senders.listing.value.serverOnly ?? []).length <= 0
          "
          class="senders-empty"
        >
          登録した送り手はありません
        </p>
        <ul class="senders-list">
          <li
            v-for="sender in activeSenders"
            :key="sender.senderId"
            class="sender"
            :data-sender="sender.senderId"
          >
            <span class="sender-name">
              {{ sender.displayName }} ({{ sender.handle }})
            </span>
            <span class="sender-allowed">
              {{ (sender.allowed ?? []).map(sendableKey).join(', ') }}
            </span>
            <span class="sender-server" :data-on-server="sender.onServer">
              {{ serverLabel(sender.onServer) }}
            </span>
            <UiButton
              variant="secondary"
              class="revoke-sender"
              :disabled="senders.busy.value"
              @click="
                confirming = {
                  senderId: sender.senderId,
                  label: `${sender.displayName} (${sender.handle})`,
                }
              "
            >
              取り消す
            </UiButton>
          </li>
          <li
            v-for="dropper in senders.listing.value.serverOnly ?? []"
            :key="dropper.dropperId"
            class="sender server-only"
            :data-sender="dropper.dropperId"
          >
            <span class="sender-name">投函口だけにある登録</span>
            <span class="sender-server">
              ほかの端末の登録がまだ届いていないだけのこともあります
            </span>
            <UiButton
              variant="secondary"
              class="revoke-sender"
              :disabled="senders.busy.value"
              @click="
                confirming = {
                  senderId: dropper.dropperId,
                  label: '投函口だけにある登録',
                }
              "
            >
              取り消す
            </UiButton>
          </li>
        </ul>
        <details v-if="revokedSenders.length > 0" class="senders-revoked">
          <summary>取り消した送り手 ({{ revokedSenders.length }})</summary>
          <ul>
            <li
              v-for="sender in revokedSenders"
              :key="sender.senderId"
              class="revoked-sender"
            >
              {{
                sender.registered
                  ? `${sender.displayName} (${sender.handle})`
                  : '登録の届いていない送り手'
              }}
            </li>
          </ul>
        </details>
      </template>

      <form class="register-sender" @submit.prevent="submit">
        <h3>送り手を登録する</h3>
        <UiTextField v-model="form.handle" label="handle" name="senderHandle" />
        <UiTextField
          v-model="form.displayName"
          label="表示名"
          name="senderDisplayName"
        />
        <fieldset class="sender-types">
          <legend>送ってよい type</legend>
          <p v-if="senders.sendableTypes.length <= 0" class="no-sendable">
            送り手に送らせてよいと宣言したプラグインがありません
          </p>
          <UiCheckbox
            v-for="t in senders.sendableTypes"
            :key="sendableKey(t)"
            v-model="checked[sendableKey(t)]"
            :label="sendableKey(t)"
            :name="sendableKey(t)"
          />
        </fieldset>
        <UiButton
          type="submit"
          class="submit-sender"
          :disabled="senders.busy.value"
        >
          登録する
        </UiButton>
        <p v-if="formMessage" class="register-message">{{ formMessage }}</p>
      </form>
    </template>

    <UiConfirmDialog
      v-if="confirming"
      aria-label="送り手を取り消す"
      confirm-label="取り消す"
      :busy="senders.busy.value"
      @confirm="confirmRevoke"
      @cancel="confirming = null"
    >
      {{ confirming.label }}
      を取り消します。その送り手が送ったものは、これから取り込まなくなります
    </UiConfirmDialog>
    <UiButton variant="secondary" class="close-senders" @click="emit('close')">
      閉じる
    </UiButton>
  </section>
</template>

<style scoped>
.senders-panel {
  border: 1px solid #ccc;
  border-radius: 6px;
  padding: 0.5em 1em;
}
.sender {
  display: flex;
  gap: 1em;
  align-items: center;
}
.sender-allowed,
.sender-server {
  color: #666;
}
.senders-issued textarea {
  font-family: monospace;
  width: 100%;
}
.sender-types {
  display: flex;
  flex-direction: column;
  gap: 0.25em;
}
</style>
