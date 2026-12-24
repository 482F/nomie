import { describe, expect, test } from 'vitest'
import * as table from '@nomie/client-core/plugin/builtin/blobRefs/table.ts'
import { filePluginDef } from '../../../helper/blob-plugin.ts'
import { setupPlugins } from '../../../helper/client-core.ts'

const blob = (n: number) => `b1-${String(n).padStart(64, '0')}`
const use = (n: number, mediaType = 'image/png') => ({
  blob: blob(n),
  mediaType,
  size: n,
})

async function setup() {
  const { plugins, pluginRuntime, sqlStore } = await setupPlugins({
    file: filePluginDef,
  })
  return {
    operator: pluginRuntime.expose(plugins).file.operator,
    refs: async () =>
      (await sqlStore.table(table.refs).select`ORDER BY record_id, blob`).map(
        ({ source, recordId, blob, mediaType, size }) => ({
          source,
          recordId,
          blob,
          mediaType,
          size,
        })
      ),
  }
}

describe('索引の提供者 blobRefs', () => {
  test('set は、その record の行を渡した一覧に置き換え、ほかの record の行は変えない', async () => {
    const { operator, refs } = await setup()
    const row = (recordId: string, n: number, mediaType = 'image/png') => ({
      source: 'testFile',
      recordId,
      ...use(n, mediaType),
    })
    await operator.save('x', 'x', [use(1), use(2)])
    await operator.save('y', 'y', [use(1)])
    expect(await refs()).toEqual([row('x', 1), row('x', 2), row('y', 1)])
    await operator.save('x', 'x', [use(2, 'image/jpeg'), use(3)])
    expect(await refs()).toEqual([
      row('x', 2, 'image/jpeg'),
      row('x', 3),
      row('y', 1),
    ])
    await operator.remove('x')
    expect(await refs()).toEqual([row('y', 1)])
  })

  test('1 つの一覧に同じ中身が 2 度あれば、後のものを 1 行にする', async () => {
    const { operator, refs } = await setup()
    await operator.save('x', 'x', [use(1), use(1, 'image/jpeg')])
    expect(await refs()).toMatchObject([
      { recordId: 'x', mediaType: 'image/jpeg' },
    ])
  })
})
