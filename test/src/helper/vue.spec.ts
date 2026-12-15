import { useTerminal } from '@nomie/client-web/src/workspace/use-workspace.ts'
import { describe, expect, test } from 'vitest'
import {
  computed,
  defineComponent,
  h,
  inject,
  nextTick,
  onScopeDispose,
  provide,
  ref,
  toValue,
  type InjectionKey,
  type MaybeRefOrGetter,
} from 'vue'
import { setupTerminal } from './terminal.ts'
import { mountComponent } from './vue.ts'

const key: InjectionKey<MaybeRefOrGetter<string>> = Symbol('value')

describe('mountComponent', () => {
  test('入れ子の provide/inject・ref の変化の反映・部品が外れたときの片付けが、DOM の無い node の環境で働く', async () => {
    const outer = ref('a')
    const show = ref(true)
    const seen: Record<string, string> = {}
    let disposed = 0
    const Leaf = defineComponent({
      props: { name: { type: String, required: true } },
      setup(props) {
        const value = inject(key, '')
        const current = computed(() => toValue(value))
        onScopeDispose(() => disposed++)
        return () => {
          seen[props.name] = current.value
          return null
        }
      },
    })
    const Middle = defineComponent({
      setup() {
        provide(key, 'b')
        return () => h(Leaf, { name: 'middle' })
      },
    })
    const Root = defineComponent({
      setup() {
        provide(key, outer)
        return () =>
          show.value ? [h(Leaf, { name: 'root' }), h(Middle)] : null
      },
    })

    const { unmount } = mountComponent(Root)
    expect(seen).toEqual({ root: 'a', middle: 'b' })

    outer.value = 'c'
    await nextTick()
    expect(seen).toEqual({ root: 'c', middle: 'b' })

    show.value = false
    await nextTick()
    expect(disposed).toBe(2)
    unmount()
    expect('document' in globalThis).toBe(false)
  })

  test('terminal を渡すと、部品が useTerminal でその端末の層を受け取れる', async () => {
    const { terminal, dispose } = await setupTerminal()
    let seen: unknown
    const Root = defineComponent({
      setup() {
        seen = useTerminal()
        return () => null
      },
    })
    const { errors, unmount } = mountComponent(Root, { terminal })
    expect(errors).toEqual([])
    expect(seen).toBe(terminal)
    unmount()
    await dispose()
  })
})

test('部品の setup で投げた例外を errors に集める', () => {
  const error = new Error('boom')
  const Root = defineComponent({
    setup() {
      throw error
    },
  })
  const { errors, unmount } = mountComponent(Root)
  expect(errors).toEqual([error])
  unmount()
})
