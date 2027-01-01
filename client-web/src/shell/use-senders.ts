import { isValidHandle } from '@nomie/client-core/handle.ts'
import { senderPluginDef } from '@nomie/client-core/plugin/builtin/sender/index.ts'
import type {
  SenderListing,
  WorkspaceHandle,
} from '@nomie/client-core/terminal-channel/connect.ts'
import { onScopeDispose, shallowRef, type ShallowRef } from 'vue'
import { errorLabel } from './labels.ts'

/*
 * 送り手の画面 (change sender の Decision 10) の振る舞い: 一覧 (投函口に登録が残っているか)・登録・資格の表示・取り消し。
 * 資格は署名の秘密鍵を含むので、登録した直後に 1 度だけ持ち、閉じたら捨てる (保存しない)
 */

/** 送ってよい type の 1 つ */
export type SendableType = { plugin: string; type: string }

/** 登録のフォームの値 */
export type SenderForm = {
  handle: string
  displayName: string
  allowed: SendableType[]
}

/** 登録した直後に 1 度だけ見せる資格 */
export type IssuedCredential = { handle: string; credential: string }

/** 投函を取り込めるかの状態 */
export type DropIntakeState = 'unknown' | 'supported' | 'unsupported'

/** type を 1 つの文字列にする (選ぶ部品の値に使う) */
export function sendableKey({ plugin, type }: SendableType): string {
  return `${plugin}.${type}`
}

/**
 * 登録を送る前に分かる、送れない理由。送れるなら null。
 * 本体も同じことを確かめるが、ここで分かるものは日本語で先に出す
 */
export function senderFormProblem(
  form: SenderForm,
  context: {
    user: string | null
    connected: boolean
    intake: DropIntakeState | null
    listing: SenderListing | null
  }
): string | null {
  if (context.intake === 'unsupported') {
    return 'この端末では投函を取り込めないので、送り手を登録できません'
  }
  if (context.user === null) {
    return 'ログインしてから登録してください'
  }
  if (!context.connected) {
    return 'サーバにつないでから登録してください'
  }
  if (!isValidHandle(form.handle)) {
    return 'handle は英小文字か数字で始め、英小文字・数字・_・- を続けた 32 文字までにしてください'
  }
  if (form.allowed.length <= 0) {
    return '送ってよい type を 1 つ以上選んでください'
  }
  if (
    context.listing?.senders.some(
      ({ handle, revoked }) => !revoked && handle === form.handle
    )
  ) {
    return 'この handle はほかの送り手が使っています'
  }
  return null
}

/**
 * ハンドルの送り手の一覧を読み、送り手の変化と接続の状態の変化で読み直す。部品が外れたらリスナと watch を外す。
 * sender のプラグインを読み込んでいないワークスペースでは `available` が false で、何も読まない
 */
export function useSenders(handle: WorkspaceHandle): {
  available: boolean
  /** 送り手が送ってよいと宣言された type (読み込んだプラグインのもの) */
  sendableTypes: readonly SendableType[]
  listing: Readonly<ShallowRef<SenderListing | null>>
  intake: Readonly<ShallowRef<DropIntakeState | null>>
  error: Readonly<ShallowRef<string | null>>
  /** 登録した直後の資格。閉じるまで持つ */
  issued: Readonly<ShallowRef<IssuedCredential | null>>
  busy: Readonly<ShallowRef<boolean>>
  /** 登録する。送れない理由か失敗の文言を返し、登録できれば null を返して `issued` に資格を置く */
  register(form: SenderForm): Promise<string | null>
  /** 送り手 (投函口だけにある投函者を含む) を取り消す */
  revoke(senderId: string): Promise<void>
  /** 資格をクリップボードに写す。写せれば true (クリップボードを使えない環境では false) */
  copyIssued(): Promise<boolean>
  /** 資格を閉じる (捨てる) */
  dismissIssued(): void
} {
  const listing = shallowRef<SenderListing | null>(null)
  const intake = shallowRef<DropIntakeState | null>(null)
  const error = shallowRef<string | null>(null)
  const issued = shallowRef<IssuedCredential | null>(null)
  const busy = shallowRef(false)
  const selected = handle.select({ sender: senderPluginDef })
  const sendableTypes = handle.getSendableTypes()
  let disposed = false
  /** 読み直しの番号 (古い読み直しの結果を捨てる) */
  let generation = 0

  async function reload() {
    const current = ++generation
    try {
      const [nextListing, nextIntake] = await Promise.all([
        handle.listSenders(),
        handle.dropIntakeState(),
      ])
      if (!disposed && current === generation) {
        listing.value = nextListing
        intake.value = nextIntake
        error.value = null
      }
    } catch (e) {
      if (!disposed && current === generation) {
        error.value = errorLabel(e)
      }
    }
  }

  if (selected) {
    // 送り手の一覧が変わったら読み直す (初めの 1 回もここで読む)
    const stop = selected.watch(({ sender }) => sender.core.listSenders(), {
      next: () => void reload(),
      error: (e) => {
        if (!disposed) {
          error.value = errorLabel(e)
        }
      },
    })
    // 投函口に残っているかと取り込めるかは、接続で変わる
    const { abort } = handle.addEventListener('connectionChanged', () => {
      void reload()
    })
    onScopeDispose(() => {
      disposed = true
      stop()
      abort()
    })
  }

  return {
    available: selected !== null,
    sendableTypes,
    listing,
    intake,
    error,
    issued,
    busy,
    async register(form) {
      const problem = senderFormProblem(form, {
        user: handle.getUser(),
        connected: handle.getConnection().status === 'connected',
        intake: intake.value,
        listing: listing.value,
      })
      if (problem !== null) {
        return problem
      }
      busy.value = true
      try {
        const credential = await handle.registerSender(form)
        issued.value = { handle: form.handle, credential }
        void reload()
        return null
      } catch (e) {
        return errorLabel(e)
      } finally {
        busy.value = false
      }
    },
    async revoke(senderId) {
      error.value = null
      busy.value = true
      try {
        await handle.revokeSender(senderId)
        // 投函口の登録が消えたことは changed に出ないので読み直す
        await reload()
      } catch (e) {
        error.value = errorLabel(e)
      } finally {
        busy.value = false
      }
    },
    async copyIssued() {
      const credential = issued.value?.credential
      const clipboard = globalThis.navigator?.clipboard
      if (credential === undefined || clipboard === undefined) {
        return false
      }
      try {
        await clipboard.writeText(credential)
        return true
      } catch {
        return false
      }
    },
    dismissIssued() {
      issued.value = null
    },
  }
}
