import type {
  ConnectedTerminal,
  RingingItem,
} from '@nomie/client-core/terminal-channel/connect.ts'
import { onScopeDispose, shallowRef, type ShallowRef } from 'vue'

/*
 * 鳴っている予約 (鳴らす土台の web 版。本体の Worker の時計が鳴らす) を、ページで音と通知にする。
 * 音は `alarm` の予約だけで鳴らし、通知は (許可があれば) どの予約にも出す
 */

/** 音と通知の出し方 (テストでは差し替える) */
export type RingingAlerts = {
  /** 音を鳴らし始める。ブラウザに断られたら (自動再生の決まり) false */
  startSound(): Promise<boolean>
  stopSound(): void
  /** 通知を出す。許可が無ければ何もしない */
  notify(title: string, body: string | null): void
}

/** 鳴っている予約を見分ける鍵 */
export const ringingKey = ({ scope, firing }: RingingItem) =>
  JSON.stringify([
    scope.dataFolder,
    scope.workspace,
    scope.plugin,
    firing.id,
    firing.at,
  ])

/**
 * 端末の層の鳴っている予約を追う。新しく鳴った予約で通知を出し、`alarm` が 1 つでもあれば音を鳴らす。
 * 部品が外れたら音を止め、リスナを外す
 */
export function useRinging(
  terminal: ConnectedTerminal,
  alerts: RingingAlerts = browserAlerts()
): {
  items: Readonly<ShallowRef<RingingItem[]>>
  /** 音を鳴らせなかった (操作の無いページで、ブラウザに断られた) */
  soundBlocked: Readonly<ShallowRef<boolean>>
  stop(item: RingingItem): Promise<void>
} {
  const items = shallowRef<RingingItem[]>([])
  const soundBlocked = shallowRef(false)
  let known = new Set<string>()
  let sounding = false

  function update() {
    const next = terminal.firing.ringing()
    const keys = new Set(next.map(ringingKey))
    for (const item of next) {
      if (!known.has(ringingKey(item))) {
        alerts.notify(item.firing.title, item.firing.body)
      }
    }
    known = keys
    items.value = next
    const wantsSound = next.some(({ firing }) => firing.ring === 'alarm')
    if (wantsSound && !sounding) {
      sounding = true
      alerts.startSound().then(
        (started) => {
          soundBlocked.value = !started
        },
        () => {
          soundBlocked.value = true
        }
      )
    } else if (!wantsSound && sounding) {
      sounding = false
      soundBlocked.value = false
      alerts.stopSound()
    }
  }

  const { abort } = terminal.addEventListener('ringingChanged', update)
  update()
  onScopeDispose(() => {
    abort()
    if (sounding) {
      alerts.stopSound()
    }
  })

  return {
    items,
    soundBlocked,
    stop: ({ scope, firing }) =>
      terminal.firing.stop(scope, firing.id, firing.at),
  }
}

/** ブラウザの音 (Web Audio の短い音を繰り返す) と通知 (Notification) */
export function browserAlerts(): RingingAlerts {
  let context: AudioContext | undefined
  let timer: ReturnType<typeof setInterval> | undefined

  function beep(audio: AudioContext) {
    const oscillator = audio.createOscillator()
    const gain = audio.createGain()
    oscillator.frequency.value = 880
    gain.gain.value = 0.2
    oscillator.connect(gain).connect(audio.destination)
    oscillator.start()
    oscillator.stop(audio.currentTime + 0.3)
  }

  return {
    async startSound() {
      context ??= new AudioContext()
      await context.resume().catch(() => {})
      if (context.state !== 'running') {
        return false
      }
      const audio = context
      beep(audio)
      timer = setInterval(() => beep(audio), 1000)
      return true
    },
    stopSound() {
      clearInterval(timer)
      timer = undefined
    },
    notify(title, body) {
      if (typeof Notification === 'undefined') {
        return
      }
      if (Notification.permission === 'granted') {
        new Notification(title, body === null ? {} : { body })
      }
    },
  }
}
