import type { ConnectedTerminal } from '@nomie/client-core/terminal-channel/connect.ts'
import { provideTerminal } from '@nomie/client-web/src/workspace/use-workspace.ts'
import {
  createRenderer,
  defineComponent,
  h,
  type Component,
  type Plugin,
} from 'vue'

/*
 * 部品を DOM を使わずに mount する (node の環境のまま)。
 * Vue の部品の仕組み (runtime-core) は描く先に依らないので、描く先だけを、親と子の配列を持つ最小の木に替える。
 * happy-dom などの DOM の環境は大域 (EventTarget・WebSocket・MessagePort など) を差し替え、同じプロセスで動く本体の側を本番と違う形で動かすので使わない
 */

/** 描く先の木の節。要素・テキスト・コメントを区別しない (部品の仕組みを試すだけで、描いたものは見ない) */
export type TestNode = {
  parent: TestNode | null
  children: TestNode[]
  text?: string
}

function createNode(text?: string): TestNode {
  return { parent: null, children: [], ...(text === undefined ? {} : { text }) }
}

const renderer = createRenderer<TestNode, TestNode>({
  createElement: () => createNode(),
  createText: (text) => createNode(text),
  createComment: (text) => createNode(text),
  setText: (node, text) => {
    node.text = text
  },
  setElementText: (node, text) => {
    for (const child of node.children) {
      child.parent = null
    }
    node.children = []
    node.text = text
  },
  insert: (child, parent, anchor) => {
    child.parent?.children.splice(child.parent.children.indexOf(child), 1)
    child.parent = parent
    const index = anchor ? parent.children.indexOf(anchor) : -1
    if (index < 0) {
      parent.children.push(child)
    } else {
      parent.children.splice(index, 0, child)
    }
  },
  remove: (child) => {
    const parent = child.parent
    if (parent) {
      parent.children.splice(parent.children.indexOf(child), 1)
      child.parent = null
    }
  },
  parentNode: (node) => node.parent,
  nextSibling: (node) => {
    const parent = node.parent
    if (!parent) {
      return null
    }
    return parent.children[parent.children.indexOf(node) + 1] ?? null
  },
  patchProp: () => {},
})

/**
 * 部品を、DOM の代わりの最小の木に mount する。`terminal` を渡すと、部品を包む部品で `provideTerminal` してから描く (外枠と同じ渡し方)。
 * `plugins` は mount の前にアプリに入れる (vue-router など)。
 * 部品の setup や描画で投げた例外は、mount から投げずに `errors` に集める (Vue の errorHandler)。
 * 返す `unmount` でアプリを外す (部品の `onScopeDispose` が走る)
 */
export function mountComponent(
  component: Component,
  options: { terminal?: ConnectedTerminal; plugins?: readonly Plugin[] } = {}
) {
  const { terminal, plugins = [] } = options
  const root = terminal
    ? defineComponent({
        setup() {
          provideTerminal(terminal)
          return () => h(component)
        },
      })
    : component
  const app = renderer.createApp(root)
  for (const plugin of plugins) {
    app.use(plugin)
  }
  const errors: unknown[] = []
  app.config.errorHandler = (error) => {
    errors.push(error)
  }
  app.mount(createNode())
  return { app, errors, unmount: () => app.unmount() }
}
