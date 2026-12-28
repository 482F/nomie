import { RuleTester } from 'eslint'
import { describe, it } from 'vitest'
import tseslint from 'typescript-eslint'
import { deviceLocalReasonRule } from '@nomie/eslint-rules/device-local-reason.ts'

// RuleTester が vitest の describe と it で各ケースを走らせる
RuleTester.describe = describe
RuleTester.it = it

const tester = new RuleTester({
  languageOptions: {
    parser: tseslint.parser,
    ecmaVersion: 'latest',
    sourceType: 'module',
  },
})

const error = { messageId: 'missing' }

tester.run('device-local-reason', deviceLocalReasonRule, {
  valid: [
    // 注記のある呼び出し
    `
// device-local: 端末ごとの取り方
await context.deviceLocal.get('policy')
`,
    `
// device-local: 走っているタイマー
await deviceLocal.update('runs', (runs) => runs)
`,
    // 複数行の呼び出しは、始まりの行の直前に書く
    `
// device-local: 走っているタイマー
await context.deviceLocal.update('runs', (runs) =>
  runs
)
`,
    // 1 行に 2 つの使用は、1 つのコメントで足りる
    `
// device-local: 比べる
const same = (await deviceLocal.get('a')) === (await deviceLocal.get('b'))
`,
    // 同じ名前のまま受け取る分割代入は見ない
    `const part = ({ deviceLocal }) => deviceLocal`,
    `const part = ({ deviceLocal = null }) => deviceLocal`,
    // 定義の builder と宣言の spread は使用でない
    `definePlugin().deviceLocal(() => ({ ...keepAll.deviceLocal }))`,
    `keepAll.deviceLocal = decls`,
    // ほかの名前のメンバー呼び出し
    `context.refs()`,
  ],
  invalid: [
    { code: `await context.deviceLocal.get('policy')`, errors: [error] },
    { code: `await deviceLocal.set('a', 1)`, errors: [error] },
    // 空の理由
    {
      code: `
// device-local:
await deviceLocal.set('a', 1)
`,
      errors: [error],
    },
    // 別の行のコメント (間に 1 行ある)
    {
      code: `
// device-local: 理由

await deviceLocal.set('a', 1)
`,
      errors: [error],
    },
    // 注記の無い 2 行目
    {
      code: `
// device-local: 理由
await deviceLocal.set('a', 1)
await deviceLocal.set('b', 1)
`,
      errors: [error],
    },
    // 別の名前に移す
    { code: `const local = context.deviceLocal`, errors: [error] },
    { code: `let local; local = deviceLocal`, errors: [error] },
    { code: `const { deviceLocal: local } = context`, errors: [error] },
    { code: `const { deviceLocal: local = null } = context`, errors: [error] },
    { code: `helper(context.deviceLocal)`, errors: [error] },
    { code: `call({ store: deviceLocal })`, errors: [error] },
  ],
})
