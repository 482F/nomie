import { describe, expect, test } from 'vitest'
import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import {
  checkGeneratedConvergence,
  type Commands,
  defaultSequenceSeed,
  defaultSequences,
  defaultSteps,
  describeSequenceFailure,
  runSequence,
  sequenceTimeout,
} from '../../../helper/generated-convergence.ts'
import { builtinCommands } from './commands/index.ts'

// 操作の列を自動で作る収束のテスト。手書きの fixture と固定ファイルの検査 (convergence.spec.ts) とは別のファイルにして、並行に走らせる

const names = Object.keys(builtinCommands) as (keyof typeof builtinCommands)[]

describe('ビルトインのプラグインの、操作の列を自動で作る収束のテスト', () => {
  test('commands の一覧は、ビルトインのプラグインの一覧と同じ名前を持つ', () => {
    expect(names.toSorted()).toEqual(Object.keys(builtinPluginDefs).sort())
  })

  test.each(names)('%s', { timeout: sequenceTimeout() }, async (name) => {
    const failure = await checkGeneratedConvergence(builtinCommands[name])

    expect(failure && describeSequenceFailure(failure)).toBeUndefined()
  })

  // commands が何も作らなくなっても、上の検査は通ってしまうため
  test.each(names)(
    '%s の既定の列は、すべての type の applied と、allow を持つ type の ignored を含み、3 つの端末が operation を作る',
    { timeout: 60_000 },
    async (name) => {
      const commands: Commands<any> = builtinCommands[name]
      const def = builtinPluginDefs[name]
      // 判定の関数を作るだけで呼ばないので、読む口は要らない
      const allowed = Object.keys(def.allow({ repo: {} } as any))
      const missing = new Set([
        ...Object.keys(def.schema).map((type) => `${type}: applied`),
        ...allowed.map((type) => `${type}: ignored`),
        ...['a', 'b', 'c'].map((terminal) => `actor-${terminal}`),
      ])
      for (let i = 0; i < defaultSequences && 0 < missing.size; i++) {
        const { operations, terminals } = await runSequence(
          commands,
          defaultSequenceSeed + i,
          defaultSteps
        )
        const { operationLog } = terminals[0]!.context
        for (const { id, plugin, type, actor } of operations) {
          missing.delete(actor)
          if (plugin === name) {
            missing.delete(`${type}: ${await operationLog.getStatus(id)}`)
          }
        }
      }

      expect([...missing]).toEqual([])
    }
  )
})
