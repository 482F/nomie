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

  test('install でアプリに provide したものを部品が inject できる', () => {
    let seen: MaybeRefOrGetter<string> | undefined
    const Root = defineComponent({
      setup() {
        seen = inject(key)
        return () => null
      },
    })
    const { unmount } = mountComponent(Root, (app) => app.provide(key, 'x'))
    expect(seen).toBe('x')
    unmount()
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
