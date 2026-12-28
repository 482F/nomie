import type { Rule } from 'eslint'
import type * as ESTree from 'estree'

/*
 * 端末固有の設定 (`deviceLocal`) を使う箇所に、使う理由の注記を求める規則 (change device-local-timer の Decision 4)。
 *
 * `deviceLocal` (識別子か、メンバーの `.deviceLocal`) に対するメンバー呼び出し (`deviceLocal.get(...)`・`ctx.deviceLocal.update(...)`) と、
 * `deviceLocal` を別の名前に移す式 (`const x = ctx.deviceLocal`・`{ deviceLocal: x }`・`helper(deviceLocal)`・`x = deviceLocal`) の、
 * それぞれの行の直前の行に `// device-local: <理由>` (理由は空でない) が無ければエラーにする。
 * 1 つのコメントが覆うのは次の 1 行だけ (1 行に 2 つの使用があれば 1 つのコメントで足りる)。
 * 同じ名前のまま受け取る分割代入 (`({ deviceLocal }) => ...`) は、その後の呼び出しで見るので対象にしない。
 * 識別子の名前で見るので、別の名前に移した後の呼び出しは見逃す (移すことそのものはエラーになる)
 */

const name = 'deviceLocal'
const reasonPattern = /^\s*device-local:\s*\S/

/** `deviceLocal` を指す式か (識別子か、計算しないメンバーの `.deviceLocal`) */
function isDeviceLocalRef(node: ESTree.Node | null | undefined): boolean {
  if (!node) {
    return false
  }
  if (node.type === 'Identifier') {
    return node.name === name
  }
  return (
    node.type === 'MemberExpression' &&
    !node.computed &&
    node.property.type === 'Identifier' &&
    node.property.name === name
  )
}

export const deviceLocalReasonRule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        '端末固有の設定 (deviceLocal) を使う行の直前の行に、使う理由のコメント (// device-local: <理由>) を求める',
    },
    schema: [],
    messages: {
      missing:
        '端末固有の設定 (deviceLocal) を使う行の直前の行に、使う理由のコメント `// device-local: <理由>` を書く (端末固有の設定は、端末ごとに違うのが自然な小さな設定だけに使う)',
    },
  },
  create(context) {
    const sourceCode = context.sourceCode
    /** 理由のコメントがある行 (コメントの終わりの行) */
    const reasonLines = new Set(
      sourceCode
        .getAllComments()
        .filter(
          (comment) =>
            comment.type === 'Line' && reasonPattern.test(comment.value)
        )
        .flatMap((comment) => (comment.loc ? [comment.loc.end.line] : []))
    )
    /** 報告した行 (1 行に 2 つの使用があっても 1 回だけ報告する) */
    const reported = new Set<number>()

    function check(node: ESTree.Node) {
      const line = node.loc?.start.line
      if (
        line === undefined ||
        reasonLines.has(line - 1) ||
        reported.has(line)
      ) {
        return
      }
      reported.add(line)
      context.report({ node, messageId: 'missing' })
    }

    return {
      CallExpression(node) {
        // メンバー呼び出し: deviceLocal.get(...)・ctx.deviceLocal.update(...)
        if (
          node.callee.type === 'MemberExpression' &&
          isDeviceLocalRef(node.callee.object)
        ) {
          check(node)
        }
        // 関数の引数に渡す: helper(deviceLocal)
        for (const argument of node.arguments) {
          if (isDeviceLocalRef(argument)) {
            check(argument)
          }
        }
      },
      VariableDeclarator(node) {
        // 別の名前に移す: const x = ctx.deviceLocal
        if (isDeviceLocalRef(node.init)) {
          check(node)
        }
      },
      AssignmentExpression(node) {
        // 別の名前に移す: x = deviceLocal
        if (isDeviceLocalRef(node.right)) {
          check(node)
        }
      },
      Property(node: ESTree.Property & Rule.NodeParentExtension) {
        const keyName =
          node.key.type === 'Identifier' && !node.computed
            ? node.key.name
            : undefined
        if (node.parent.type === 'ObjectPattern') {
          // 分割代入で別の名前に移す: { deviceLocal: x }。同じ名前 ({ deviceLocal }・{ deviceLocal = d }) は見ない
          const target =
            node.value.type === 'AssignmentPattern'
              ? node.value.left
              : node.value
          if (
            keyName === name &&
            !(target.type === 'Identifier' && target.name === name)
          ) {
            check(node)
          }
        } else if (
          // オブジェクトに入れて渡す: { store: deviceLocal }・{ deviceLocal }
          node.parent.type === 'ObjectExpression' &&
          isDeviceLocalRef(node.value as ESTree.Node)
        ) {
          check(node)
        }
      },
    }
  },
}

export default {
  rules: { 'device-local-reason': deviceLocalReasonRule },
}
