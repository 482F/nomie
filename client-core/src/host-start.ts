import { decideDeviceMark } from './device-mark.ts'
import {
  importRegistrationPasswordKey,
  type RegistrationPasswords,
} from './registration-password.ts'

/*
 * 本体の Worker の起動の引数 (change `os-secret-store` の design の Decision 2)。
 * ページは本体の Worker を作った直後に、通り道より前の最初のメッセージで送り、本体はそれを受けるまで端末の層を用意しない。
 * 型と決め方と読み方はここの 1 か所に置く (ページと本体が両方 import する)。Worker の名前には値を入れない (DevTools とクラッシュの記録に出る)
 */

/** 起動の引数。`passwords` の鍵は取り出せない `CryptoKey` (structured clone で Worker に渡る) */
export type HostStart = {
  kind: 'nomieHostStart'
  deviceMark: string
  passwords: RegistrationPasswords
  /** ユーザーのプラグインの写しを読むか (URL の `safe` で開いたら読まない。change user-plugins の design の Decision 5) */
  userPlugins: boolean
}

/** 登録のパスワードの秘密の、保管庫での名前 (戻せない。Rust の `PAGE_SECRETS` と同じ) */
export const registrationSecretName = 'registration-passwords-v1'

/** 誤りを、境を越える形 (名前と message) にする */
function summaryOf(error: unknown): { name: string; message: string } {
  return error instanceof Error
    ? { name: error.name, message: error.message }
    : { name: 'Error', message: String(error) }
}

/**
 * ページが起動の引数を決める。端末の印は `decideDeviceMark` (その誤りは reject)。
 * 登録のパスワードは、Tauri の外なら平文、Tauri の中なら保管庫の秘密 (`invokeSecret`) から作った鍵。
 * 保管庫の誤りと、長さ 32 の `ArrayBuffer` でない結果は「使えない」(誤りの名前と message) にする (アプリは起動する。design の Decision 5)
 *
 * @param environment.tauri Tauri の中で動いているか
 * @param environment.android Android か
 * @param environment.invokeDeviceMark Rust のコマンド `device_mark` を呼ぶ
 * @param environment.invokeSecret Rust のコマンド `secret_get_or_create` を `registrationSecretName` で呼ぶ
 */
export async function decideHostStart(environment: {
  tauri: boolean
  android: boolean
  invokeDeviceMark: () => Promise<unknown>
  invokeSecret: () => Promise<unknown>
  /** ユーザーのプラグインの写しを読むか */
  userPlugins: boolean
}): Promise<HostStart> {
  const deviceMark = await decideDeviceMark(environment)
  return {
    kind: 'nomieHostStart',
    deviceMark,
    userPlugins: environment.userPlugins,
    passwords: environment.tauri
      ? await sealedOrUnavailable(environment.invokeSecret)
      : { kind: 'plain' },
  }
}

async function sealedOrUnavailable(
  invokeSecret: () => Promise<unknown>
): Promise<RegistrationPasswords> {
  try {
    const secret = await invokeSecret()
    if (!(secret instanceof ArrayBuffer)) {
      throw new Error(
        `secret_get_or_create returned a value that is not an ArrayBuffer: ${Object.prototype.toString.call(secret)}`
      )
    }
    return { kind: 'sealed', key: await importRegistrationPasswordKey(secret) }
  } catch (error) {
    return { kind: 'unavailable', error: summaryOf(error) }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** 本体が起動の引数を読む。形に合わなければ例外を投げる (ページと本体の約束が破れている) */
export function readHostStart(data: unknown): HostStart {
  if (
    !isRecord(data) ||
    data['kind'] !== 'nomieHostStart' ||
    typeof data['deviceMark'] !== 'string' ||
    data['deviceMark'] === '' ||
    !isRecord(data['passwords'])
  ) {
    throw new Error('the host start message is malformed')
  }
  const passwords = data['passwords']
  // 無いか真でなければ読まない (読まない側に倒す)
  const userPlugins = data['userPlugins'] === true
  switch (passwords['kind']) {
    case 'plain':
      return {
        kind: 'nomieHostStart',
        deviceMark: data['deviceMark'],
        passwords: { kind: 'plain' },
        userPlugins,
      }
    case 'sealed':
      if (!(passwords['key'] instanceof CryptoKey)) {
        break
      }
      return {
        kind: 'nomieHostStart',
        deviceMark: data['deviceMark'],
        passwords: { kind: 'sealed', key: passwords['key'] },
        userPlugins,
      }
    case 'unavailable': {
      const error = passwords['error']
      if (
        !isRecord(error) ||
        typeof error['name'] !== 'string' ||
        typeof error['message'] !== 'string'
      ) {
        break
      }
      return {
        kind: 'nomieHostStart',
        deviceMark: data['deviceMark'],
        passwords: {
          kind: 'unavailable',
          error: { name: error['name'], message: error['message'] },
        },
        userPlugins,
      }
    }
  }
  throw new Error('the passwords of the host start message are malformed')
}
