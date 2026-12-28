import type { ConnectedTerminal } from '@nomie/client-core/terminal-channel/connect.ts'
import {
  useRinging,
  type RingingAlerts,
} from '@nomie/client-web/src/shell/use-ringing.ts'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { defineComponent } from 'vue'
import { createMemoryFiringPort } from '../../helper/firing.ts'
import { setupTerminal } from '../../helper/terminal.ts'
import { mountComponent } from '../../helper/vue.ts'

let disposes: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const dispose of disposes.reverse()) {
    await dispose()
  }
  disposes = []
})

const scope = { dataFolder: 'data', workspace: 'w', plugin: 'testAlarm' }
const firingAt = (at: number, ring: 'alarm' | 'notify' = 'alarm') => ({
  id: 'a',
  at,
  title: 'タイマー',
  body: null,
  ring,
  countdown: false,
})

/** 音と通知を記録する出し方 */
function recordingAlerts(allowSound = true) {
  const log: string[] = []
  const alerts: RingingAlerts = {
    async startSound() {
      log.push('start')
      return allowSound
    },
    stopSound() {
      log.push('stop')
    },
    notify(title) {
      log.push(`notify:${title}`)
    },
  }
  return { log, alerts }
}

async function setup(allowSound = true) {
  const port = createMemoryFiringPort()
  const terminalSetup = await setupTerminal({
    firing: { port: port.port, dataFolder: 'data' },
    ringer: port.ringer,
  })
  disposes.push(terminalSetup.dispose)
  const { log, alerts } = recordingAlerts(allowSound)
  let ringing: ReturnType<typeof useRinging> | undefined
  const { unmount } = mountComponent(
    defineComponent({
      setup() {
        ringing = useRinging(
          terminalSetup.terminal as ConnectedTerminal,
          alerts
        )
        return () => null
      },
    })
  )
  disposes.push(unmount)
  return { port, log, ringing: ringing! }
}

describe('鳴っている予約をページで音と通知にする', () => {
  test('鳴ると通知を出して音を鳴らし、止めると音を止めて一覧から消え、fired になる', async () => {
    const { port, log, ringing } = await setup()
    const at = port.now() + 1_000
    await port.port.replace(scope, [firingAt(at)])
    expect(ringing.items.value).toEqual([])
    port.advance(1_000)
    await vi.waitFor(() => expect(ringing.items.value).toHaveLength(1))
    expect(log).toEqual(['notify:タイマー', 'start'])
    await ringing.stop(ringing.items.value[0]!)
    await vi.waitFor(() => expect(ringing.items.value).toEqual([]))
    expect(log).toEqual(['notify:タイマー', 'start', 'stop'])
    expect(await port.port.peek(scope)).toEqual([
      { kind: 'fired', id: 'a', at },
    ])
  })

  test('通知だけの予約は音を鳴らさない', async () => {
    const { port, log, ringing } = await setup()
    await port.port.replace(scope, [firingAt(port.now(), 'notify')])
    await vi.waitFor(() => expect(ringing.items.value).toHaveLength(1))
    expect(log).toEqual(['notify:タイマー'])
  })

  test('音をブラウザに断られたら、鳴らせなかったことを出す', async () => {
    const { port, ringing } = await setup(false)
    await port.port.replace(scope, [firingAt(port.now())])
    await vi.waitFor(() => expect(ringing.soundBlocked.value).toBe(true))
  })
})
