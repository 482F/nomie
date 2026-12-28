import { definePlugin } from '@nomie/client-core/plugin/definer/index.ts'
import {
  groupDeviceLocal,
  useDeviceLocal,
} from '@nomie/client-web/src/shell/use-device-local.ts'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { defineComponent } from 'vue'
import { setupTerminal, unreachableSettings } from '../../helper/terminal.ts'
import { mountComponent } from '../../helper/vue.ts'

let disposes: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const dispose of disposes.reverse()) {
    await dispose()
  }
  disposes = []
})

const notePluginDef = definePlugin()
  .name('testNote')
  .deviceLocal(({ string }) => ({
    draft: { schema: string(), reason: '書きかけ (テスト用)' },
    mode: { schema: string(), reason: '表示の切り替え (テスト用)' },
  }))
  .schema(({ string }) => ({ a: { version: 1, body: { id: string() } } }))
  .consumer(() => ({ async a() {} }))
  .operation(() => ({ a: (id: string) => [{ id }] }))
  .device(() => ({
    actions: {
      async setDraft(context, draft: string) {
        // device-local: テスト用
        await context.deviceLocal.set('draft', draft)
        return null
      },
    },
  }))
  .define()

describe('「この端末だけの設定」の一覧', () => {
  test('プラグインごとに、鍵・理由・大きさと合計を出し、書くと読み直し、消すと値なしになる', async () => {
    const setup = await setupTerminal({ plugins: [notePluginDef] })
    disposes.push(setup.dispose)
    const { handle, plugins } = await setup.terminal.open(
      unreachableSettings(),
      { note: notePluginDef }
    )
    let local: ReturnType<typeof useDeviceLocal> | undefined
    const { unmount } = mountComponent(
      defineComponent({
        setup() {
          local = useDeviceLocal(handle)
          return () => null
        },
      })
    )
    disposes.push(unmount)
    await vi.waitFor(() => expect(local!.groups.value).not.toBeNull())
    const notes = () =>
      local!.groups.value!.find(({ plugin }) => plugin === 'testNote')!
    expect(notes()).toEqual({
      plugin: 'testNote',
      bytes: 0,
      entries: [
        {
          plugin: 'testNote',
          key: 'draft',
          reason: '書きかけ (テスト用)',
          bytes: null,
        },
        {
          plugin: 'testNote',
          key: 'mode',
          reason: '表示の切り替え (テスト用)',
          bytes: null,
        },
      ],
    })
    await plugins.note.device.setDraft('abc')
    await vi.waitFor(() => expect(notes().bytes).toBe('"abc"'.length))
    await local!.clear('testNote', 'draft')
    await vi.waitFor(() => expect(notes().entries[0]!.bytes).toBeNull())
    expect(local!.error.value).toBeNull()
  })

  test('まとめは一覧の順で、値のある鍵だけを合計する', () => {
    expect(
      groupDeviceLocal([
        { plugin: 'b', key: 'x', reason: 'r', bytes: 3 },
        { plugin: 'a', key: 'y', reason: 'r', bytes: null },
        { plugin: 'b', key: 'z', reason: 'r', bytes: 4 },
      ]).map(({ plugin, bytes }) => [plugin, bytes])
    ).toEqual([
      ['b', 7],
      ['a', 0],
    ])
  })
})
