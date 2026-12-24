import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import {
  createBlobDevice,
  importMarginBytes,
  minFreeBytes,
  stepsPerSpaceCheck,
} from '@nomie/client-core/blob/blob-device.ts'
import { defaultBlobOptions } from '@nomie/client-core/blob/blob-options.ts'

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
})

/** いつも仕事のある取り寄せ 1 つを持つ端末。`calls` は予備の場所の口の呼び出し */
function setup(stepCount = 3) {
  const calls: string[] = []
  const space = {
    freeBytes: async (): Promise<number | null> => null,
    reserve: async () => {
      calls.push('reserve')
    },
    releaseReserve: async () => {
      calls.push('release')
    },
  }
  const device = createBlobDevice(
    {
      freeBytes: () => space.freeBytes(),
      reserve: () => space.reserve(),
      releaseReserve: () => space.releaseReserve(),
    },
    'unknown',
    { ...defaultBlobOptions, spaceCheckMs: 10 }
  )
  const blocked: boolean[] = []
  let steps = 0
  let rest = stepCount
  device.addSource({
    hasWork: () => 0 < rest,
    next: () =>
      0 < rest--
        ? async () => {
            steps++
            return { elapsedMs: 1, finished: false }
          }
        : undefined,
    onDeviceChanged() {
      blocked.push(device.isBlocked())
    },
  })
  return { device, space, calls, blocked, steps: () => steps }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe('ワークスペースの順番', () => {
  test('1 つの中身を取り終えるたびに、次のワークスペースに番を回す', async () => {
    const { space } = setup()
    const device = createBlobDevice(space, 'unknown', defaultBlobOptions)
    const order: string[] = []
    // 1 つの中身は 2 歩で取り終える。かたまりの往復が遅い (並べない) 回線とする
    const addSource = (name: string) => {
      let rest = 4
      device.addSource({
        hasWork: () => 0 < rest,
        next: () =>
          0 < rest
            ? async () => {
                order.push(name)
                return { elapsedMs: 10_000, finished: --rest % 2 === 0 }
              }
            : undefined,
        onDeviceChanged() {},
      })
    }
    addSource('a')
    addSource('b')
    device.pump()
    await vi.waitFor(() => expect(order).toHaveLength(8))
    expect(order.join('')).toBe('aabbaabb')
    device.close()
  })
})

describe('空きの調べと、書き込みの失敗', () => {
  test('空きを調べている間に書き込みが失敗したら、調べた結果で再開しない', async () => {
    const { device, space, calls, steps } = setup()
    const free = Promise.withResolvers<number | null>()
    space.freeBytes = () => free.promise
    device.pump()
    await device.reportWriteFailure(new Error('full'), async () => {})
    free.resolve(null)
    await sleep(30)
    expect(device.isBlocked()).toBe(true)
    expect(steps()).toBe(0)
    expect(calls).toEqual(['release'])
    device.close()
  })

  test('予備の場所を取っている間に書き込みが失敗したら、取った分を放す', async () => {
    const { device, space, calls } = setup()
    const reserving = Promise.withResolvers<void>()
    space.reserve = async () => {
      await reserving.promise
      calls.push('reserve')
    }
    device.pump()
    await sleep(0)
    const reported = device.reportWriteFailure(
      new Error('full'),
      async () => {}
    )
    reserving.resolve()
    await reported
    await sleep(30)
    expect(device.isBlocked()).toBe(true)
    expect(calls.at(-1)).toBe('release')
    device.close()
  })

  test('予備の場所を一時的に取れなくても、間をおいて調べ直して再開する', async () => {
    const { device, space, calls, blocked, steps } = setup()
    const { reserve } = space
    space.reserve = async () => {
      throw new Error('the file is in use')
    }
    device.pump()
    await vi.waitFor(() => expect(device.isBlocked()).toBe(true))
    // 途中まで取れているかもしれない分を、投稿のために放す
    expect(calls).toContain('release')
    space.reserve = reserve
    await vi.waitFor(() => expect(steps()).toBe(3))
    // 止まったときと再開したときに 1 回ずつ知らせる (待っている `open` を失敗させ、画面の状態を変えるため)
    expect(blocked).toEqual([true, false])
    device.close()
  })

  test('空きを調べている間に書き込みが失敗し、その間に操作しても、調べ直して再開する', async () => {
    const { device, space, steps } = setup()
    const free = Promise.withResolvers<number | null>()
    space.freeBytes = () => free.promise
    device.pump()
    await device.reportWriteFailure(new Error('full'), async () => {})
    const resuming = device.resume()
    free.resolve(null)
    await resuming
    await vi.waitFor(() => expect(steps()).toBe(3))
    device.close()
  })

  test('取っている間も空きを調べ直し、足りなくなったら止まる', async () => {
    const { device, space, steps } = setup(1000)
    const answers = [minFreeBytes, minFreeBytes]
    space.freeBytes = async () => answers.shift() ?? minFreeBytes - 1
    device.pump()
    await vi.waitFor(() => expect(device.isBlocked()).toBe(true))
    const taken = steps()
    // 2 回目に調べたときは足りていたので、その後も取っている
    expect(taken).toBeGreaterThanOrEqual(stepsPerSpaceCheck * 2)
    expect(taken).toBeLessThan(1000)
    await sleep(30)
    expect(steps()).toBe(taken)
    device.close()
  })

  test('書き込みの失敗の後は、時間がたっても再開せず、操作で再開する', async () => {
    const { device, steps } = setup()
    await device.reportWriteFailure(new Error('full'), async () => {})
    await sleep(50)
    device.pump()
    expect(steps()).toBe(0)
    await device.resume()
    await vi.waitFor(() => expect(steps()).toBe(3))
    device.close()
  })
})

describe('入れる前の空き', () => {
  test('中身の大きさに、予備と投稿の分を足した空きが要る。取り寄せの下限は当てない', async () => {
    const { device, space } = setup()
    const size = 1000
    space.freeBytes = async () => size + importMarginBytes - 1
    expect(await device.prepareImport(size)).toBe(false)
    space.freeBytes = async () => size + importMarginBytes
    expect(await device.prepareImport(size)).toBe(true)
    expect(size + importMarginBytes).toBeLessThan(minFreeBytes)
    device.close()
  })
})
