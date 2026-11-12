import { isDeepStrictEqual } from 'node:util'
import { describe, expect, test } from 'vitest'
import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import { setupPlugins } from '../../../helper/client-core.ts'
import {
  builtinPluginDir,
  checkLockedPlugins,
  checkPluginFormat,
  describePluginFormat,
  describeViolation,
  readPluginFormatLocks,
  updatePluginLock,
  writePluginFormatLock,
} from '../../../helper/format-lock.ts'

// 形式の固定 (m2)。通常の実行は固定ファイルを読んで比べるだけで、
// `UPDATE_FORMAT=1` のときだけ、固定されていない (type, 版) の追加・固定ファイルの作成・テーブル定義の上書きを書く
const update = process.env['UPDATE_FORMAT'] === '1'

const { plugins } = await setupPlugins(builtinPluginDefs)
const locks = await readPluginFormatLocks(builtinPluginDir)

describe('ビルトインのプラグインの形式の固定', () => {
  test.each(Object.keys(builtinPluginDefs))('%s', async (name) => {
    const plugin = plugins[name as keyof typeof plugins]
    const current = describePluginFormat(plugin)
    let lock = locks.get(name)
    if (update) {
      const updated = updatePluginLock(current, lock)
      if (!isDeepStrictEqual(updated, lock)) {
        await writePluginFormatLock(builtinPluginDir, name, updated)
        lock = updated
      }
    }

    expect(
      checkPluginFormat(name, current, lock).map(describeViolation)
    ).toEqual([])
  })

  test('tag の固定ファイルは saveTag の版 1 と 4 つのテーブルを持つ', async () => {
    const tag = (await readPluginFormatLocks(builtinPluginDir)).get('tag')
    expect(Object.keys(tag?.bodies ?? {})).toEqual(['saveTag'])
    expect(Object.keys(tag?.bodies['saveTag'] ?? {})).toEqual(['1'])
    expect(Object.keys(tag?.tables ?? {}).sort()).toEqual([
      'tag_aliases',
      'tag_records',
      'tag_relations',
      'tags',
    ])
  })

  test('固定ファイルのあるプラグインは、ビルトインの一覧にある', () => {
    expect(
      checkLockedPlugins(Object.keys(builtinPluginDefs), [...locks.keys()]).map(
        describeViolation
      )
    ).toEqual([])
  })
})
