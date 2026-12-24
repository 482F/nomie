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
 * - 型検査に通らない変異は、テストを走らせずに「型検査が見つける」と数える (`check` の type-check で落ちる)。
 *   使われなくなった変数の検査は使わない (呼び出しを消した変異が、変数が余っただけで見つかった扱いになるため)
 * - 変異の前に、変異の箇所に印を付けて全テストを走らせ、どの spec がどの箇所を実行するかを記録する。
 *   変異ごとに走らせるのは、その箇所を実行する spec だけ (実行しない箇所の変異は、結果を変えない)。
 *   速い spec を先に走らせ、最初の失敗で止める
 * - 落ちなければ、1 拍待つ条件 (`SQL_YIELD=1`) でも走らせる (記録もこの条件で別に取る)
 * - 終わらない変異は、走らせる spec の普段の時間から決めた時間で打ち切り、見つかったと数える (件数を最後に出す)
 * - 生き残りがあっても終了コードは 0 (等価な変異がありうる)。生き残りごとに、守るべき振る舞いならテストを足し、
 *   そうでなければ理由を言えるようにする (届かない防御、結果の変わらない変異、など)
 * - 記録した回にたまたま実行しなかった spec と、実行せずにソースを読むテスト (補完のテスト) だけが見つける変異は、
 *   生き残りに出る (見つかったことにはならない)
 * - テストは localhost のポートを使うので、変異どうしを並べて走らせず、他のテストの実行と同時にも走らせない。
 *   並べるのは 1 回の実行の中の spec だけで、コアの半分まで (詰めると、時間切れの失敗を見つかったと数えてしまう)
 */
import { type ChildProcess, execFileSync, spawn } from 'node:child_process'
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { availableParallelism, tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import ts from 'typescript'

/** 変異が効くなら必ず実行される文か式。ここに印を付けて、どの spec が実行するかを記録する */
type Site = {
  id: string
  start: number
  end: number
  isStatement: boolean
  /** 文の先頭にある (前の行の終わりにセミコロンが無いので、`(` で始めると前の行とつながる) */
  startsStatement: boolean
}

type Mutation = {
  start: number
  end: number
  text: string
  kind: string
  line: number
  site: Site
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
  const toSite = (node: ts.Node): Site => {
    const start = node.getStart(sourceFile)
    const end = node.getEnd()
    const isStatement = ts.isStatement(node)
    const statement = ts.findAncestor(node, ts.isStatement)
    return {
      id: `${file}:${start}-${end}${isStatement ? 's' : ''}`,
      start,
      end,
      isStatement,
      startsStatement:
        statement !== undefined &&
        statement.getStart(sourceFile) === start &&
        (ts.isBlock(statement.parent) ||
          ts.isSourceFile(statement.parent) ||
          ts.isCaseOrDefaultClause(statement.parent)),
    }
  }
  const add = (
    node: ts.Node,
    text: string,
    kind: string,
    site = toSite(node)
  ) => {
    const start = node.getStart(sourceFile)
    mutations.push({
      start,
      end: node.getEnd(),
      text: site.startsStatement && text.startsWith('(') ? `;${text}` : text,
      kind,
      line: sourceFile.getLineAndCharacterOfPosition(start).line + 1,
      site,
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
        add(node.operatorToken, to, `op ${to}`, toSite(node))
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

/** 変異の箇所ごとに、`globalThis.__mark` の呼び出しを付けたソース */
function markSites(source: string, mutations: Mutation[]): string {
  const sites = [...new Map(mutations.map(({ site }) => [site.id, site]))]
    .map(([, site]) => site)
    // 同じ位置で始まるものは外側から
    .sort(
      (a, b) =>
        a.start - b.start ||
        b.end - a.end ||
        Number(b.isStatement) - Number(a.isStatement)
    )
  let result = ''
  let position = 0
  const open: Site[] = []
  const closeUntil = (limit: number) => {
    for (
      let site = open.at(-1);
      site && site.end <= limit;
      site = open.at(-1)
    ) {
      result +=
        source.slice(position, site.end) + (site.isStatement ? '}' : ')')
      position = site.end
      open.pop()
    }
  }
  for (const site of sites) {
    closeUntil(site.start)
    const mark = `globalThis.__mark(${JSON.stringify(site.id)})`
    const between = source.slice(position, site.start)
    // 同じ位置で外側が開いているときは、`;` は外側に付いている
    const isOutermost = open.at(-1)?.start !== site.start
    result +=
      between +
      (site.isStatement
        ? `{${mark};`
        : `${site.startsStatement && isOutermost ? ';' : ''}(${mark},`)
    position = site.start
    open.push(site)
  }
  closeUntil(source.length)
  return result + source.slice(position)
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

/** 変異を入れたソースが、そのファイルの型検査に通るか (使う側のファイルは見ない。見つからない分はテストを走らせる) */
function createTypeChecker(copy: string) {
  const configPath = join(copy, 'client-core/tsconfig.json')
  const config = ts.parseJsonConfigFileContent(
    ts.readConfigFile(configPath, ts.sys.readFile).config,
    ts.sys,
    dirname(configPath)
  )
  let current: { path: string; source: string; version: number } | undefined
  let version = 0
  const service = ts.createLanguageService({
    getCompilationSettings: () => ({
      ...config.options,
      noUnusedLocals: false,
      noUnusedParameters: false,
    }),
    getScriptFileNames: () => config.fileNames,
    getScriptVersion: (path) =>
      path === current?.path ? String(current.version) : '0',
    getScriptSnapshot: (path) => {
      const source =
        path === current?.path ? current.source : ts.sys.readFile(path)
      return source === undefined
        ? undefined
        : ts.ScriptSnapshot.fromString(source)
    },
    getCurrentDirectory: () => dirname(configPath),
    getDefaultLibFileName: ts.getDefaultLibFilePath,
    fileExists: ts.sys.fileExists,
    readFile: ts.sys.readFile,
    readDirectory: ts.sys.readDirectory,
    directoryExists: ts.sys.directoryExists,
    getDirectories: ts.sys.getDirectories,
    ...(ts.sys.realpath && { realpath: ts.sys.realpath }),
  })
  return (path: string, source: string) => {
    current = { path, source, version: ++version }
    return (
      service.getSyntacticDiagnostics(path).length === 0 &&
      service.getSemanticDiagnostics(path).length === 0
    )
  }
}

/** spec のパス → テストの時間 (ミリ秒) */
type Durations = Map<string, number>
/** 印の ID → 実行した spec のパス */
type Coverage = Map<string, Set<string>>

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
let running: ChildProcess | undefined
/** 走っている vitest を、その子のプロセス (終わらない変異を実行している spec) ごと止める */
const killRunning = () => {
  if (running?.pid !== undefined) {
    try {
      process.kill(-running.pid, 'SIGKILL')
    } catch {
      // もう終わっている
    }
  }
}
process.on('exit', () => {
  killRunning()
  rmSync(work, { recursive: true, force: true })
})
process.on('SIGINT', () => process.exit(130))
process.on('SIGTERM', () => process.exit(143))

cpSync(root, copy, {
  recursive: true,
  verbatimSymlinks: true,
  filter: (source) => !['.git', '.direnv'].includes(basename(source)),
})
for (const sibling of ['tsutil', 'pinipi', 'vueutil']) {
  symlinkSync(resolve(root, '..', sibling), join(work, sibling))
}

const plain: NodeJS.ProcessEnv = { SQL_YIELD: undefined }
const yielding: NodeJS.ProcessEnv = { SQL_YIELD: '1' }

let timedOutCount = 0
/** vitest を走らせる。`specs` を省くとすべて。`timeout` ミリ秒で終わらなければ、子のプロセスごと止めて失敗にする */
async function runTests(
  env: NodeJS.ProcessEnv,
  args: string[],
  timeout?: number
): Promise<boolean> {
  const child = spawn(
    process.execPath,
    [
      'node_modules/vitest/vitest.mjs',
      'run',
      `--maxWorkers=${Math.max(1, Math.floor(availableParallelism() / 2))}`,
      ...args,
    ],
    {
      cwd: join(copy, 'test'),
      env: { ...process.env, ...env },
      stdio: 'ignore',
      // 子のプロセスごと止められるように、プロセスのグループを分ける
      detached: true,
    }
  )
  running = child
  const timer =
    timeout === undefined
      ? undefined
      : setTimeout(() => {
          timedOutCount++
          killRunning()
        }, timeout)
  const code = await new Promise((done, fail) => {
    child.on('error', fail)
    child.on('exit', done)
  })
  clearTimeout(timer)
  // 失敗で止めたときに残った子も片付ける (次の実行とポートが重ならないように)
  killRunning()
  running = undefined
  return code === 0
}

/** 印を付けた複製で全テストを走らせ、spec ごとの時間と、箇所ごとの実行した spec を記録する */
async function record(name: string, env: NodeJS.ProcessEnv) {
  const marks = join(work, name)
  mkdirSync(marks)
  const report = join(work, `${name}.json`)
  const passed = await runTests({ ...env, NOMIE_MUTATE_MARKS: marks }, [
    '--reporter=json',
    `--outputFile=${report}`,
  ])
  const { testResults } = JSON.parse(readFileSync(report, 'utf8')) as {
    testResults: {
      name: string
      status: string
      startTime: number
      endTime: number
    }[]
  }
  if (!passed) {
    const failed = testResults
      .filter(({ status }) => status !== 'passed')
      .map((result) => result.name)
    throw new Error(
      `変異を入れる前のテストが落ちる (他のテストの実行と重なっていないかも確かめる): ${failed.join(', ')}`
    )
  }
  const durations: Durations = new Map(
    testResults.map((result) => [
      result.name,
      result.endTime - result.startTime,
    ])
  )
  // vitest は spec ファイルごとにプロセスを分けるので、プロセスの番号で印と spec を結びつける
  const coverage: Coverage = new Map()
  for (const pid of readdirSync(marks)) {
    const lines = new Set(readFileSync(join(marks, pid), 'utf8').split('\n'))
    const specs = [...lines].filter((line) => durations.has(line))
    if (specs.length === 0) {
      throw new Error('印を記録したプロセスの spec が分からない')
    }
    for (const id of lines) {
      const covering = coverage.get(id) ?? new Set()
      specs.forEach((spec) => covering.add(spec))
      coverage.set(id, covering)
    }
  }
  return { env, durations, coverage }
}

/** spec を、速いものから 2 回に分ける (たいていの変異は、速い spec で見つかる) */
function toStages(specs: Set<string>, durations: Durations): string[][] {
  const sorted = [...specs].sort(
    (a, b) => durations.get(a)! - durations.get(b)!
  )
  let total = 0
  const quick = sorted.filter((spec) => (total += durations.get(spec)!) < 3000)
  return [quick, sorted.slice(quick.length)].filter((stage) => 0 < stage.length)
}

const targets = files.map((file) => {
  const original = readFileSync(join(copy, file), 'utf8')
  const lines = since === undefined ? undefined : changedLines(since, file)
  return {
    file,
    path: join(copy, file),
    original,
    mutations: collectMutations(original, file).filter(
      ({ line }) => lines === undefined || lines.has(line)
    ),
  }
})
const mutate = (original: string, { start, end, text }: Mutation) =>
  original.slice(0, start) + text + original.slice(end)

const startedAt = Date.now()
const log = (message: string) => {
  const seconds = Math.round((Date.now() - startedAt) / 1000)
  console.log(`[${seconds} 秒] ${message}`)
}

const passesTypeCheck = createTypeChecker(copy)
const remaining = targets.map((target) => {
  const { file, path, original } = target
  if (!passesTypeCheck(path, original)) {
    throw new Error(`変異を入れる前の型検査が落ちる: ${file}`)
  }
  const mutations = target.mutations.filter((mutation) =>
    passesTypeCheck(path, mutate(original, mutation))
  )
  log(
    `${file}: ${target.mutations.length} 件の変異。型検査が見つける ${target.mutations.length - mutations.length} 件を除いて ${mutations.length} 件`
  )
  return { ...target, mutations }
})

// 印: 初めて通った箇所の ID を、プロセスの番号のファイルに足す。spec は自分のパスを同じファイルに足す
const prelude = `globalThis.__mark ??= ((seen) => (id) => { if (!seen.has(id)) { seen.add(id); process.getBuiltinModule('node:fs').appendFileSync(process.env.NOMIE_MUTATE_MARKS + '/' + process.pid, id + '\\n') } })(new Set());`
const specs = readdirSync(join(copy, 'test/src'), { recursive: true })
  .filter((path) => String(path).endsWith('.spec.ts'))
  .map((path) => join(copy, 'test/src', String(path)))
const originals = new Map([
  ...specs.map((path) => [path, readFileSync(path, 'utf8')] as const),
  ...remaining.map(({ path, original }) => [path, original] as const),
])
for (const path of specs) {
  writeFileSync(
    path,
    `${prelude} globalThis.__mark(${JSON.stringify(path)});${originals.get(path)}`
  )
}
for (const { path, original, mutations } of remaining) {
  writeFileSync(path, prelude + markSites(original, mutations))
}
const conditions = [
  await record('plain', plain),
  await record('yielding', yielding),
]
for (const [path, original] of originals) {
  writeFileSync(path, original)
}
log('変異の箇所を実行する spec を記録した')

/** 変異を入れた複製で、箇所を実行する spec がすべて通るか */
async function survives({ site }: Mutation): Promise<boolean> {
  for (const { env, durations, coverage } of conditions) {
    for (const stage of toStages(
      coverage.get(site.id) ?? new Set(),
      durations
    )) {
      const usual = stage.reduce((sum, spec) => sum + durations.get(spec)!, 0)
      if (!(await runTests(env, ['--bail=1', ...stage], 10_000 + usual * 3))) {
        return false
      }
    }
  }
  return true
}

let survivedCount = 0
let uncoveredCount = 0
for (const { file, path, original, mutations } of remaining) {
  for (const mutation of mutations) {
    const from = original
      .slice(mutation.start, mutation.end)
      .replaceAll(/\s+/g, ' ')
      .slice(0, 80)
    const place = `${file}:${mutation.line} ${mutation.kind} | ${from}`
    if (!conditions.some(({ coverage }) => coverage.has(mutation.site.id))) {
      uncoveredCount++
      console.log(`  実行するテストが無い ${place}`)
      continue
    }
    writeFileSync(path, mutate(original, mutation))
    if (await survives(mutation)) {
      survivedCount++
      console.log(`  生き残り ${place}`)
    }
  }
  writeFileSync(path, original)
  log(`${file}: 終わり`)
}
console.log(
  `生き残り: ${survivedCount + uncoveredCount} 件 (うち、実行するテストが無い ${uncoveredCount} 件)。時間で打ち切った変異: ${timedOutCount} 件`
)
