import {
  decideHostStart,
  registrationSecretName,
} from '@nomie/client-core/host-start.ts'
import { rustError, startRustHost } from './rust-host.ts'

/*
 * Android の本体の入口 (change android-sync-engine の Decision 1・3)。Rust の中の QuickJS (crate `nomie-engine`) で動く。
 * esbuild で 1 つの JS にまとめ (`build:engine`)、`nomie-engine` が埋め込む。Web の API の足りない分は `nomie-engine` の polyfill が補う。
 *
 * Rust との約束 (`rust-host.ts` の約束を、native の `__nomie` で運ぶ):
 * - `__nomie.call(cmd, argsJson)` は Rust のコマンドを呼び、`{ ok }` か `{ error: { code, message } }` の JSON を返す
 * - `__nomie.recv()` は外からのメッセージ (JSON) を 1 つ待って返す。外が閉じたら undefined (Rust の None)
 * - `__nomie.post(json)` は外へ送る
 * - 起動の引数は Rust から受けず、ここで決める (端末の印と保管庫の秘密は Rust のコマンドで取る)
 */

declare const __nomie: {
  /** `android` か、Linux で確かめるときの `desktop` */
  platform: string
  call(cmd: string, args: string): Promise<string>
  recv(): Promise<string | undefined>
  post(message: string): void
  /**
   * module のテキストに名前を付けて宣言して評価する (ユーザーのプラグインの写し。change tauri-user-plugins)。
   * `done` は評価の終わり、`ns` は名前空間。ほかの module はこの名前で import できる
   */
  importModule(
    name: string,
    text: string
  ): { done: Promise<unknown>; ns: object }
}

async function call<T>(cmd: string, args: object = {}): Promise<T> {
  const result = JSON.parse(await __nomie.call(cmd, JSON.stringify(args))) as {
    ok?: unknown
    error?: { code: string; message: string }
  }
  if (result.error) {
    throw rustError(result.error)
  }
  return result.ok as T
}

const post = (message: unknown) => __nomie.post(JSON.stringify(message))

let nextModule = 0

const host = startRustHost({
  call,
  post,
  // 写しと再 export の module に名前を付けて評価する。写しの指定子はこの名前を指し、native の解決がそのまま引く
  importModule: async (text) => {
    const url = `nomie-module:${++nextModule}`
    const { done, ns } = __nomie.importModule(url, text)
    await done
    return { url, module: ns }
  },
})

/*
 * 確かめの試作 (枝 claude-duet/native-firing-spike): 本体が起きるたびに、:media の鳴らす予約の口を JNI で呼ぶ。
 * アプリのデータのディレクトリに firing-spike.json ([{ id, inSeconds, title }]) があれば、今からの秒数で予約し直す (読んだら消す)。
 * 本番の形は change「Android と PC の鳴らす土台」で決める
 */
async function spikeFiring() {
  if (__nomie.platform !== 'android') {
    return
  }
  try {
    await call('firing_watch')
    const plan = await call<string | null>('firing_spike_plan')
    if (plan !== null) {
      const entries = JSON.parse(plan) as {
        id: string
        inSeconds: number
        title: string
      }[]
      const list = entries.map((e) => ({
        id: e.id,
        at: Date.now() + e.inSeconds * 1000,
        title: e.title,
      }))
      console.info(
        'firing spike: replace',
        JSON.stringify(list),
        await call('firing_call', {
          method: 'replace',
          arg: JSON.stringify(list),
        })
      )
    }
    console.info(
      'firing spike: list',
      await call('firing_call', { method: 'list', arg: '' }),
      'events',
      await call('firing_call', { method: 'peek', arg: '' })
    )
  } catch (error) {
    console.error('firing spike failed', error)
  }
}

async function main() {
  spikeFiring().catch(() => {})
  // 起動の引数を最初に渡す (振り直しの知らせより前に来てもよい。用意は振り直しの知らせを待つ)
  host.receive(
    await decideHostStart({
      tauri: true,
      android: __nomie.platform === 'android',
      invokeDeviceMark: () => call('device_mark'),
      invokeSecret: async () =>
        new Uint8Array(
          await call<number[]>('secret_get_or_create', {
            name: registrationSecretName,
          })
        ).buffer,
      // プラグインの画面が写しを読まずに開き直したときは読まない (change tauri-user-plugins)
      userPlugins: !(await call<boolean>('host_safe')),
    })
  )
  for (;;) {
    const message = await __nomie.recv()
    if (message === undefined) {
      return
    }
    host.receive(JSON.parse(message))
  }
}

main().catch((error: unknown) => {
  console.error('the engine host failed', error)
  post({ kind: 'failed', message: String(error) })
})
post('started')
