import { describe, expect, test } from 'vitest'
import { createBlobReferences } from '@nomie/client-core/blob/blob-references.ts'
import { blobRefsIndexDef } from '@nomie/client-core/plugin/builtin/blobRefs/index.ts'
import { messagePluginDef } from '@nomie/client-core/plugin/builtin/message/index.ts'
import { definePlugin } from '@nomie/client-core/plugin/definer/index.ts'
import { setupPlugins } from '../../helper/client-core.ts'

const blob = (n: number) => `b1-${String(n).padStart(64, '0')}`

/** consume が、`gate` の決着を待ってから参照を登録するプラグイン */
function defineGatedPlugin(gate: { wait: () => Promise<void> }) {
  return definePlugin()
    .name('gated')
    .indexes({ blobRefs: blobRefsIndexDef })
    .schema(({ string, lazy }) => ({
      save: { version: 1, body: { id: string(), blob: lazy() } },
    }))
    .consumer(({ derived }) => ({
      async save(_, { id, blob }) {
        await gate.wait()
        await derived.blobRefs.set(id, [
          { blob, mediaType: 'image/png', size: 1 },
        ])
      },
    }))
    .operation(() => ({ save: (id: string, blob: string) => [{ id, blob }] }))
    .define()
}

describe('参照を読む', () => {
  test('作り直しの途中では、終わるのを待って、作り直した後の参照を返す', async () => {
    const gate = { wait: async () => {} }
    const context = await setupPlugins({ gated: defineGatedPlugin(gate) })
    const references = createBlobReferences(context)
    await context.pluginRuntime
      .expose(context.plugins)
      .gated.operator.save('x', blob(1))
    const expected = [
      { recordId: 'x', blob: blob(1), mediaType: 'image/png', size: 1 },
    ]
    expect(await references.ofPlugin('gated')).toEqual(expected)

    const reached = Promise.withResolvers<void>()
    const released = Promise.withResolvers<void>()
    gate.wait = () => {
      reached.resolve()
      return released.promise
    }
    context.pluginManager.requireRebuild('gated')
    const reading = references.ofPlugin('gated')
    let settled = false
    void reading.then(() => {
      settled = true
    })
    await reached.promise
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(settled).toBe(false)
    released.resolve()
    expect(await reading).toEqual(expected)
  })

  test('使われていない中身の確かめ直しは、使っている record のあるものを除き、終わるまで新しい参照を記録させない', async () => {
    const context = await setupPlugins({
      gated: defineGatedPlugin({ wait: async () => {} }),
    })
    const references = createBlobReferences(context)
    const { operator } = context.pluginRuntime.expose(context.plugins).gated
    await operator.save('x', blob(1))
    const settling = Promise.withResolvers<void>()
    const reached = Promise.withResolvers<void>()
    const confirmed = references.confirmUnused(
      [{ blob: blob(1) }, { blob: blob(2) }],
      async (result) => {
        reached.resolve()
        await settling.promise
        return result
      }
    )
    await reached.promise
    let saved = false
    const saving = operator.save('y', blob(2)).then(() => {
      saved = true
    })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(saved).toBe(false)
    settling.resolve()
    expect(await confirmed).toEqual({
      unused: [{ blob: blob(2) }],
      used: [{ blob: blob(1) }],
    })
    await saving
  })

  test('blobRefs を宣言したプラグインが無ければ、表に触らずに空を返す', async () => {
    const context = await setupPlugins({ message: messagePluginDef })
    const references = createBlobReferences(context)
    expect(references.plugins.size).toBe(0)
    expect(await references.sizes()).toEqual(new Map())
    expect(await references.ofPlugin('message')).toEqual([])
    expect(await references.ofRecords(['x'])).toEqual([])
    expect(
      await references.confirmUnused(
        [{ blob: blob(1) }],
        async (result) => result
      )
    ).toEqual({ unused: [{ blob: blob(1) }], used: [] })
  })
})
