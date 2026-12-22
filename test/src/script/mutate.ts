/**
 * 変異テスト。対象のファイルに小さな変異 (検査を外す、throw を消す、await を外す、など) を 1 つずつ入れてテストを走らせ、
 * どのテストも落ちなかった変異 (生き残り) を一覧にする。生き残りは「その行を壊しても気付けない」ことを表す。
 *
 * 使い方 (nomie のルートで):
 *   node test/src/script/mutate.ts --since HEAD                      # HEAD から変えた client-core の行だけ
 *   node test/src/script/mutate.ts client-core/src/operation-log.ts  # ファイルの全体
 *   node test/src/script/mutate.ts --since main client-core/src/plugin-runtime.ts
 *
 * - 作業ツリーは変えない。nomie を一時ディレクトリに複製し (兄弟の tsutil・pinipi・vueutil は symlink)、複製の上で変異させる
 * - 変異ごとにテストの全体を走らせる (最初の失敗で止める)。落ちなければ、1 拍待つ条件 (`SQL_YIELD=1`) でも走らせる
 * - 生き残りがあっても終了コードは 0 (等価な変異がありうる)。生き残りごとに、守るべき振る舞いならテストを足し、
 *   そうでなければ理由を言えるようにする (届かない防御、結果の変わらない変異、など)
 * - テストは localhost のポートを使うので、他のテストの実行と同時には走らせない
 */
import { execFileSync, spawnSync } from 'node:child_process'
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import ts from 'typescript'

type Mutation = {
  start: number
  end: number
  text: string
  kind: string
  line: number
}

const swap: { [kind in number]?: string } = {
  [ts.SyntaxKind.EqualsEqualsEqualsToken]: '!==',
  [ts.SyntaxKind.ExclamationEqualsEqualsToken]: '===',
  [ts.SyntaxKind.LessThanToken]: '<=',
  [ts.SyntaxKind.LessThanEqualsToken]: '<',
  [ts.SyntaxKind.GreaterThanToken]: '>=',
  [ts.SyntaxKind.GreaterThanEqualsToken]: '>',
  [ts.SyntaxKind.AmpersandAmpersandToken]: '||',
  [ts.SyntaxKind.BarBarToken]: '&&',
}

/** ファイルの変異の候補を、出てくる順に列挙する (型の位置は実行時に効かないので除く) */
function collectMutations(source: string, file: string): Mutation[] {
  const sourceFile = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    true
  )
  const mutations: Mutation[] = []
  const add = (node: ts.Node, text: string, kind: string) => {
    const start = node.getStart(sourceFile)
    mutations.push({
      start,
      end: node.getEnd(),
      text,
      kind,
      line: sourceFile.getLineAndCharacterOfPosition(start).line + 1,
    })
  }
  const visit = (node: ts.Node): void => {
    if (
      ts.isTypeNode(node) ||
      ts.isInterfaceDeclaration(node) ||
      ts.isTypeAliasDeclaration(node) ||
      ts.isImportDeclaration(node)
    ) {
      return
    }
    if (ts.isIfStatement(node)) {
      add(node.expression, 'false', 'if-false')
      add(node.expression, 'true', 'if-true')
    } else if (ts.isConditionalExpression(node)) {
      add(node.condition, 'false', 'cond-false')
      add(node.condition, 'true', 'cond-true')
    } else if (ts.isThrowStatement(node)) {
      add(node, ';', 'no-throw')
    } else if (ts.isAwaitExpression(node)) {
      add(node, `(${node.expression.getText(sourceFile)})`, 'no-await')
    } else if (
      ts.isExpressionStatement(node) &&
      (ts.isCallExpression(node.expression) ||
        (ts.isAwaitExpression(node.expression) &&
          ts.isCallExpression(node.expression.expression)))
    ) {
      add(node, ';', 'no-call')
    } else if (ts.isBinaryExpression(node)) {
      const to = swap[node.operatorToken.kind]
      if (to !== undefined) {
        add(node.operatorToken, to, `op ${to}`)
      }
    } else if (
      ts.isPrefixUnaryExpression(node) &&
      node.operator === ts.SyntaxKind.ExclamationToken
    ) {
      add(node, `(${node.operand.getText(sourceFile)})`, 'no-not')
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return mutations
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

function git(...args: string[]) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' })
}

/** ref から変わった行 (今のファイルでの行番号)。ref に無いファイルは undefined (全行が対象) */
function changedLines(ref: string, file: string): Set<number> | undefined {
  try {
    git('cat-file', '-e', `${ref}:${file}`)
  } catch {
    return undefined
  }
  const lines = new Set<number>()
  for (const [, start, count] of git('diff', '-U0', ref, '--', file).matchAll(
    /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/gm
  )) {
    for (let i = 0; i < Number(count ?? 1); i++) {
      lines.add(Number(start) + i)
    }
  }
  return lines
}

const { values, positionals } = parseArgs({
  options: { since: { type: 'string' } },
  allowPositionals: true,
})
const since = values.since

const files =
  0 < positionals.length
    ? positionals
    : since === undefined
      ? []
      : [
          ...git('diff', '--name-only', since, '--', 'client-core/src')
            .split('\n')
            .filter((file) => file !== ''),
          ...git(
            'ls-files',
            '--others',
            '--exclude-standard',
            '--',
            'client-core/src'
          )
            .split('\n')
            .filter((file) => file !== ''),
        ].filter((file) => file.endsWith('.ts'))
if (files.length <= 0) {
  console.error(
    '対象が無い。ファイルを渡すか、--since <ref> で変えたファイルを対象にする'
  )
  process.exit(2)
}

// 作業ツリーを変えないよう、複製の上で変異させる。兄弟の tsutil・pinipi・vueutil は link: の相対パスで引かれるので、同じ並びに symlink を置く
const work = mkdtempSync(join(tmpdir(), 'nomie-mutate-'))
const copy = join(work, basename(root))
let survivedCount = 0
try {
  cpSync(root, copy, {
    recursive: true,
    verbatimSymlinks: true,
    filter: (source) => !['.git', '.direnv'].includes(basename(source)),
  })
  for (const sibling of ['tsutil', 'pinipi', 'vueutil']) {
    symlinkSync(resolve(root, '..', sibling), join(work, sibling))
  }

  const runTests = (env: NodeJS.ProcessEnv) => {
    const result = spawnSync(
      process.execPath,
      ['node_modules/vitest/vitest.mjs', 'run', '--bail', '1'],
      {
        cwd: join(copy, 'test'),
        env: { ...process.env, ...env },
        stdio: 'ignore',
        timeout: 60_000,
      }
    )
    return result.status === 0 && result.signal === null
  }
  if (!runTests({})) {
    throw new Error(
      '変異を入れる前のテストが落ちる (他のテストの実行と重なっていないかも確かめる)'
    )
  }

  for (const file of files) {
    const path = join(copy, file)
    const original = readFileSync(path, 'utf8')
    const lines = since === undefined ? undefined : changedLines(since, file)
    const mutations = collectMutations(original, file).filter(
      ({ line }) => lines === undefined || lines.has(line)
    )
    console.log(`${file}: ${mutations.length} 件の変異`)
    try {
      for (const mutation of mutations) {
        writeFileSync(
          path,
          original.slice(0, mutation.start) +
            mutation.text +
            original.slice(mutation.end)
        )
        if (runTests({}) && runTests({ SQL_YIELD: '1' })) {
          survivedCount++
          const from = original
            .slice(mutation.start, mutation.end)
            .replaceAll(/\s+/g, ' ')
            .slice(0, 80)
          console.log(
            `  生き残り ${file}:${mutation.line} ${mutation.kind} | ${from}`
          )
        }
      }
    } finally {
      writeFileSync(path, original)
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true })
}
console.log(`生き残り: ${survivedCount} 件`)
