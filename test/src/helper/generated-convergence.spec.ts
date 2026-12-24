import { describe, expect, test, vi } from 'vitest'
import { createTableDef } from '@my/util/sql-store/interface.ts'
import { definePlugin } from '@nomie/client-core/plugin/definer/index.ts'
import { checkConvergence, defineFixture } from './convergence.ts'
import {
  checkGeneratedConvergence,
  defineCommands,
  describeSequenceFailure,
  runSequence,
} from './generated-convergence.ts'
import { itemPluginDefs } from './plugin.ts'

const settingTable = {
  settings: createTableDef('settings', ({ string, integer }) => ({
    id: { type: string(), notNull: true },
    value: { type: integer(), notNull: true },
  })),
}

/** 同じキーの値を、ログの順で比べずに、後から届いたもので上書きする (誤用) */
const lastArrivalPluginDef = definePlugin()
  .name('lastArrival')
  .table(settingTable)
  .repository({
    write: ({ store }) => ({
      async saveSetting(key: string, value: number) {
        await store
          .table(settingTable.settings)
          .saveAll([{ id: settingTable.settings.columns.id.as(key), value }])
      },
    }),
  })
  .schema(({ string, integer }) => ({
    setValue: { version: 1, body: { key: string(), value: integer() } },
  }))
  .consumer(({ repo }) => ({
    async setValue(_meta, { key, value }) {
      await repo.saveSetting(key, value)
    },
  }))
  .operation(() => ({
    setValue: (key: string, value: number) => [{ key, value }],
  }))
  .define()

const lastArrivalDefs = { lastArrival: lastArrivalPluginDef }

const lastArrivalCommands = defineCommands(lastArrivalDefs, {
  users: [null],
  commands: {
    async setValue({ terminal, random }) {
      await terminal.plugins.lastArrival.operator.setValue(
        random.pick(['x', 'y'])!,
        random.integer(100)
      )
    },
  },
})

/** item を作る・note を足す (他のユーザの item なら、手元で拒否される) */
const itemCommands = defineCommands(itemPluginDefs, {
  users: ['alice', 'bob'],
  commands: {
    async addItem({ terminal, random }) {
      await terminal.plugins.item.operator.addItem(
        random.pick(['apple', 'banana'])!,
        false
      )
    },
    async addNote({ terminal, random }) {
      const itemId = await terminal.plugins.item.core.getItemIdByName(
        random.pick(['apple', 'banana'])!
      )
      if (itemId !== null) {
        await terminal.plugins.item.operator.addNote(itemId, 'note')
      }
    },
    /** 既にある ID の item を、別のユーザが作ったことにする */
    async forgeItem({ terminal, random, forge }) {
      const itemId = await terminal.plugins.item.core.getItemIdByName('apple')
      if (itemId !== null) {
        const [item] = await terminal.operation.item.addItem('forged', false)
        await forge(random.pick(['alice', 'bob'])!, [
          { ...item!, body: { ...item!.body, id: itemId } },
        ])
      }
    },
  },
})

// 何十もの端末を作るので、並行に走る他の spec の負荷で既定の時間切れ (5 秒) を超えないようにする
describe('checkGeneratedConvergence', { timeout: 60_000 }, () => {
  test('届く順で結果の変わる consumer を、手書きの fixture は見逃し、操作の列の自動生成は見つける', async () => {
    // 同じキーへの重なりが、fixture に無い
    const fixture = defineFixture(lastArrivalDefs, async ({ a, b, sync }) => {
      await a.plugins.lastArrival.operator.setValue('x', 1)
      await sync()
      await b.plugins.lastArrival.operator.setValue('y', 2)
    })
    expect(await checkConvergence('lastArrival', fixture)).toEqual([])

    const failure = await checkGeneratedConvergence(lastArrivalCommands)

    expect(failure!.violations).toContainEqual(
      expect.objectContaining({
        kind: 'tableMismatch',
        plugin: 'lastArrival',
        table: 'settings',
      })
    )
  })

  test('違反のあった列は、1 つ減らすと違反の出なくなる手順の数に縮めて、seed・手順・operation を文にする。同じ seed・手順の数・ランダムな順の数で、同じ違反がもう一度出る', async () => {
    const failure = (await checkGeneratedConvergence(lastArrivalCommands))!
    const { seed, steps, rounds, violations } = failure

    expect(
      await checkGeneratedConvergence(lastArrivalCommands, {
        seed,
        sequences: 1,
        steps: steps - 1,
        rounds,
      })
    ).toBeUndefined()
    expect(
      await checkGeneratedConvergence(lastArrivalCommands, {
        seed,
        sequences: 1,
        steps,
        rounds,
      })
    ).toMatchObject({ seed, steps, violations })

    const text = describeSequenceFailure(failure)
    expect(text).toContain(`CONVERGENCE_SEQUENCE_SEED=${seed}`)
    expect(text).toContain(`CONVERGENCE_STEPS=${steps}`)
    expect(text).toContain(`CONVERGENCE_ROUNDS=${rounds}`)
    expect(text).toMatch(/^1\. /m)
    const operations = failure.trace.flatMap((step) => step.operations)
    // 食い違うには、同じキーへの operation が 2 つ要る
    expect(operations.length).toBeGreaterThanOrEqual(2)
    for (const { id, body } of operations) {
      expect(text).toContain(id)
      expect(text).toContain(JSON.stringify(body))
    }
  })

  test('command が allow で拒否されたら飛ばし、ほかの違反が無ければ通る', async () => {
    const trace: Parameters<typeof runSequence>[3] = []
    await runSequence(itemCommands, 1, 100, trace)

    expect(trace.some(({ text }) => text.endsWith('(拒否)'))).toBe(true)
    expect(
      await checkGeneratedConvergence(itemCommands, { sequences: 4 })
    ).toBeUndefined()
  })

  test('command が拒否のほかの例外を投げたら、手順の記録を添えて失敗する', async () => {
    const failure = await checkGeneratedConvergence(
      defineCommands(itemPluginDefs, {
        users: [null],
        commands: {
          async addBrokenItem({ terminal }) {
            await terminal.plugins.item.operator.addBrokenItem('apple')
          },
        },
      })
    )

    expect(failure!.error).toMatchObject({ message: 'broken item' })
    const text = describeSequenceFailure(failure!)
    expect(text).toContain('broken item')
    expect(text).toContain(': addBrokenItem')
  })

  test('環境変数で、最初の seed・列の数・手順の数を変えられる', async () => {
    vi.stubEnv('CONVERGENCE_SEQUENCE_SEED', '50')
    vi.stubEnv('CONVERGENCE_SEQUENCES', '1')
    vi.stubEnv('CONVERGENCE_STEPS', '60')
    try {
      expect((await checkGeneratedConvergence(lastArrivalCommands))!.seed).toBe(
        50
      )
      vi.stubEnv('CONVERGENCE_STEPS', '0')
      expect(
        await checkGeneratedConvergence(lastArrivalCommands)
      ).toBeUndefined()
      vi.stubEnv('CONVERGENCE_STEPS', '60')
      vi.stubEnv('CONVERGENCE_SEQUENCES', '0')
      expect(
        await checkGeneratedConvergence(lastArrivalCommands)
      ).toBeUndefined()
    } finally {
      vi.unstubAllEnvs()
    }
  })
})

describe('runSequence', { timeout: 60_000 }, () => {
  test('同じ seed からは同じ手順と operation ができ、手順を減らすと同じ列の前の部分になる', async () => {
    const run = async (seed: number, steps: number) => {
      const trace: Parameters<typeof runSequence>[3] = []
      const { operations } = await runSequence(itemCommands, seed, steps, trace)
      // 最後の要素は、手順の後の全体の同期
      return { operations, steps: trace.slice(0, -1) }
    }
    const first = await run(1, 60)

    expect(await run(1, 60)).toStrictEqual(first)
    expect((await run(1, 30)).steps).toStrictEqual(first.steps.slice(0, 30))
    expect((await run(2, 60)).operations).not.toEqual(first.operations)
  })
})
