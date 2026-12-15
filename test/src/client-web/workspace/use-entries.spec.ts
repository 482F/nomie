import { tagPluginDef } from '@nomie/client-core/plugin/builtin/tag/index.ts'
import type {
  ConnectedTerminal,
  WorkspaceEntry,
} from '@nomie/client-core/terminal-channel/connect.ts'
import { useEntries } from '@nomie/client-web/src/workspace/use-workspace.ts'
import { afterEach, describe, expect, test } from 'vitest'
import { defineComponent, type ShallowRef } from 'vue'
import { setupTerminal, unreachableSettings } from '../../helper/terminal.ts'
import { mountComponent } from '../../helper/vue.ts'

let disposes: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const dispose of disposes.reverse()) {
    await dispose()
  }
  disposes = []
})

async function setup() {
  const setup = await setupTerminal()
  disposes.push(setup.dispose)
  return setup
}

const tagDefs = { tag: tagPluginDef }

/** 端末の層を渡した部品で `useEntries` を呼び、一覧の ref を返す */
function mountEntries(terminal: ConnectedTerminal) {
  let entries: Readonly<ShallowRef<WorkspaceEntry[]>> | undefined
  const Root = defineComponent({
    setup() {
      entries = useEntries()
      return () => null
    },
  })
  const mounted = mountComponent(Root, { terminal })
  disposes.push(mounted.unmount)
  return {
    ...mounted,
    get entries() {
      return entries!
    },
  }
}

/** 足したリスナと外したリスナを数える端末の層 */
function countListeners(terminal: ConnectedTerminal) {
  const counts = { added: 0, aborted: 0 }
  const counted: ConnectedTerminal = {
    ...terminal,
    addEventListener: ((
      ...args: Parameters<typeof terminal.addEventListener>
    ) => {
      counts.added++
      const listener = terminal.addEventListener(...args)
      return {
        ...listener,
        abort() {
          counts.aborted++
          listener.abort()
        },
      }
    }) as typeof terminal.addEventListener,
  }
  return { counted, counts }
}

describe('一覧を Vue の状態にする', () => {
  test('部品を作った時点の一覧を持ち、開くと一覧に加わり、外すと除かれる', async () => {
    const { terminal } = await setup()
    const first = await terminal.open(unreachableSettings('a'), tagDefs)
    const { entries, errors } = mountEntries(terminal)
    expect(errors).toEqual([])
    expect(entries.value.map((e) => e.id)).toEqual([first.handle.id])

    const second = await terminal.open(unreachableSettings('b'), tagDefs)
    expect(entries.value.map((e) => e.id)).toEqual([
      first.handle.id,
      second.handle.id,
    ])

    await terminal.remove(first.handle.id)
    expect(entries.value.map((e) => e.id)).toEqual([second.handle.id])
  })

  test('端末の層が閉じると求め直す (閉じた後の一覧は写しのまま)', async () => {
    const { terminal, host } = await setup()
    await terminal.open(unreachableSettings(), tagDefs)
    const { entries } = mountEntries(terminal)
    const before = entries.value
    const closed = new Promise<void>((resolve) => {
      terminal.addEventListener('closed', () => resolve())
    })

    await host().close()
    await closed

    expect(entries.value).not.toBe(before)
    expect(entries.value).toEqual(terminal.list())
  })

  test('部品が外れると、端末の層に足したリスナを外す', async () => {
    const { terminal } = await setup()
    const { counted, counts } = countListeners(terminal)
    const { entries, unmount } = mountEntries(counted)
    expect(counts.added).toBeGreaterThan(0)
    const before = entries.value

    unmount()
    await terminal.open(unreachableSettings(), tagDefs)

    expect(counts.aborted).toBe(counts.added)
    expect(entries.value).toBe(before)
  })
})
