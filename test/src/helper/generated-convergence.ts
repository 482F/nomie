import { NotAllowedError } from '@nomie/client-core/errors.ts'
import type {
  Operation,
  StampedOperation,
} from '@nomie/client-core/plugin/type.ts'
import {
  type AnyPluginDefs,
  checkOrders,
  type ConvergenceViolation,
  createRandom,
  describeViolation,
  envInteger,
  type FixtureTerminal,
  maxLamport,
  pluginDefinitionsByName,
  rebuildPlugin,
  runSession,
} from './convergence.ts'

/*
 * 操作の列を自動で作る収束のテスト。プラグインごとの commands (今の状態を読んで、ランダムな操作を 1 つ行う関数の一覧) を、
 * 3 つの端末で seed から決まる順に行い、できた operation の集合を `convergence.ts` の届ける順にかける。
 * 手書きの fixture に無い入力を確かめるためのもので、固定ファイルは作らない。
 */

/** seed から決まる乱数の口 */
export interface CommandRandom {
  /** 0 以上 max 未満の整数 */
  integer(max: number): number
  /** 1 つ選ぶ。空なら undefined */
  pick<T>(items: readonly T[]): T | undefined
  /** ランダムな部分集合 (元の順)。空のこともある */
  subset<T>(items: readonly T[]): T[]
}

/** command が受け取るもの */
export interface CommandContext<Defs extends AnyPluginDefs> {
  /** 操作を行う端末。ほかの端末の operation を、一部しか持っていないことがある */
  readonly terminal: Omit<FixtureTerminal<Defs>, 'setUser'>
  /** その端末のログイン中のユーザ */
  readonly user: string | null
  readonly random: CommandRandom
  /**
   * 不正な ally が user として作ったことにした operation を、この端末に受信させる (ほかの端末には同期で届く)。
   * lamport は、ログの最大値の次か、それより前のランダムな値から付ける。
   * 参照先は、この端末にあるものにする (どの端末にも無いものを指すと waiting のまま残り、違反になる)
   */
  forge(user: string | null, operations: readonly Operation[]): Promise<void>
}

/** 今の状態を読んで、ランダムな操作を 1 つ行う。操作の対象がまだ無ければ何もしない */
export type Command<Defs extends AnyPluginDefs> = (
  context: CommandContext<Defs>
) => Promise<void>

/** 操作の列の自動生成に要るもの */
export interface Commands<Defs extends AnyPluginDefs = AnyPluginDefs> {
  readonly pluginDefs: Defs
  /** 端末のユーザを切り替える先 */
  readonly users: readonly (string | null)[]
  readonly commands: { readonly [name in string]: Command<Defs> }
}

/**
 * 操作の列の自動生成に使う commands を作る
 *
 * @param pluginDefs 読み込むプラグインの定義 (`defineFixture` と同じ)
 */
export function defineCommands<const Defs extends AnyPluginDefs>(
  pluginDefs: Defs,
  options: Omit<Commands<Defs>, 'pluginDefs'>
): Commands<Defs> {
  return { pluginDefs, ...options }
}

/** 既定の最初の seed と列の数 (`CONVERGENCE_SEQUENCE_SEED` / `CONVERGENCE_SEQUENCES`)。seed は最初の seed から 1 ずつ増やす */
export const defaultSequenceSeed = 1
export const defaultSequences = 20
/** 1 つの列の既定の手順の数 (`CONVERGENCE_STEPS`) */
export const defaultSteps = 100
/** 1 つの列にかけるランダムな届ける順の既定の数 (`CONVERGENCE_ROUNDS`)。同じ時間なら、順を増やすより列を増やす方が違う入力を試せる */
export const defaultSequenceRounds = 2

const terminalNames = ['a', 'b', 'c']

/** 手順 1 つの記録。text は行ったこと、operations はそこでできた operation */
type Step = { text: string; operations: StampedOperation[] }

/** 違反のあった列。seed・手順の数・ランダムな順の数で、同じ検査をもう一度できる */
export type SequenceFailure = {
  seed: number
  /** 違反の出る手順の数。1 つ減らすと出ない */
  steps: number
  rounds: number
  violations: ConvergenceViolation[]
  /** 手順の途中で投げられたエラー (`NotAllowedError` 以外)。違反は確かめていない */
  error?: unknown
  trace: Step[]
}

function createCommandRandom(seed: number): CommandRandom {
  const random = createRandom(seed)
  const integer = (max: number) => Math.floor(random() * max)
  return {
    integer,
    pick: (items) => items[integer(items.length)],
    subset: (items) => items.filter(() => integer(2) === 0),
  }
}

/**
 * seed から決まる手順を実行し、端末と operation の集合を返す。`trace` に、行った手順とできた operation を足す。
 * 手順は前から順に乱数で決めるので、`steps` を減らすと、同じ列の前の部分になる
 *
 * - command: 端末を 1 つ選び、command を 1 つ行う。allow が拒否したら (`NotAllowedError`) 飛ばす。ほかの例外はそのまま投げる
 * - 片方向の同期: 送る operation は、送り手が渡せるものの全部か、ランダムに選んだ一部 (参照先より先に届いた端末で、続けて操作するため)
 * - user の切り替え
 * - 作り直し: 端末のプラグインを 1 つ作り直す (未着や ignored のものを持つ途中の状態から)
 */
export async function runSequence(
  { pluginDefs, users, commands }: Commands<any>,
  seed: number,
  steps: number,
  trace: Step[] = []
) {
  const random = createCommandRandom(seed)
  return await runSession(pluginDefs, terminalNames, async (session) => {
    const states = session.terminals.map((terminal) => {
      const exposed = session.expose(terminal)
      const state = { terminal, exposed, user: null as string | null }
      terminal.context.pluginRuntime.addEventListener(
        'applied',
        ({ detail }) => {
          if (detail.origin === 'local') {
            trace.at(-1)?.operations.push(...detail.operations)
          }
        }
      )
      return state
    })
    for (let i = 0; i < steps; i++) {
      const state = random.pick(states)!
      const { terminal, exposed } = state
      const step: Step = { text: '', operations: [] }
      trace.push(step)
      const kind = random.integer(100)
      if (kind < 60) {
        const name = random.pick(Object.keys(commands))!
        step.text = `${terminal.name} (${state.user}): ${name}`
        try {
          await commands[name]!({
            terminal: exposed,
            user: state.user,
            random,
            async forge(user, operations) {
              const next = (await maxLamport(terminal)) + 1
              const forged = session.stampForged(operations, {
                // 端末ごとに別の actor にする。1 つの actor の operation が端末に散ると、欠番の後ろを同期で渡せない
                actor: `actor-forged-${terminal.name}`,
                user,
                lamport:
                  random.integer(2) === 0 ? next : 1 + random.integer(next),
              })
              step.operations.push(...forged)
              await terminal.context.pluginRuntime.applyReceived(forged)
            },
          })
        } catch (error) {
          if (!(error instanceof NotAllowedError)) {
            throw error
          }
          step.text += ' (拒否)'
        }
      } else if (kind < 85) {
        const from = random.pick(states.filter((other) => other !== state))!
        const partial = random.integer(2) === 0
        step.text = `${from.terminal.name} → ${terminal.name}: 同期`
        const received = await session.send(
          from.terminal,
          terminal,
          partial ? () => random.integer(2) === 0 : undefined
        )
        step.text += ` (${partial ? '一部、' : ''}${received.length} 件)`
      } else if (kind < 95) {
        state.user = random.pick(users) ?? null
        exposed.setUser(state.user)
        step.text = `${terminal.name}: user を ${state.user} にする`
      } else {
        const plugin = random.pick(
          terminal.context.pluginManager.getPluginNames()
        )!
        step.text = `${terminal.name}: ${plugin} を作り直す`
        await rebuildPlugin(terminal, plugin)
      }
    }
    trace.push({ text: 'すべての端末を同期する', operations: [] })
  })
}

/** 1 つの列を作って確かめる。違反が無ければ undefined */
async function checkSequence(
  commands: Commands<any>,
  seed: number,
  steps: number,
  rounds: number
): Promise<SequenceFailure | undefined> {
  const trace: Step[] = []
  try {
    const { violations } = await checkOrders(
      commands.pluginDefs,
      pluginDefinitionsByName(commands.pluginDefs),
      await runSequence(commands, seed, steps, trace),
      seed,
      rounds
    )
    return 0 < violations.length
      ? { seed, steps, rounds, violations, trace }
      : undefined
  } catch (error) {
    return { seed, steps, rounds, violations: [], error, trace }
  }
}

/** 列の数 (`CONVERGENCE_SEQUENCES` か既定) */
function sequenceCount(): number {
  return envInteger('CONVERGENCE_SEQUENCES', defaultSequences)
}

/** 1 つの列の手順の数 (`CONVERGENCE_STEPS` か既定) */
function stepCount(): number {
  return envInteger('CONVERGENCE_STEPS', defaultSteps)
}

/**
 * 環境変数で決まる列をすべて確かめるテストの、時間切れ (ミリ秒)。止まったことに気づくためのもので、ふだんはその数十分の 1 で終わる
 * (1 列は、100 手順で約 0.4 秒、1000 手順で約 15 秒)
 */
export function sequenceTimeout(): number {
  return Math.max(60_000, sequenceCount() * stepCount() * 100)
}

/**
 * seed ごとに操作の列を作り、できた operation が、届く順・作り直し・プラグインごとの replay によらず同じ状態と同じテーブルになるかを確かめる。
 * 最初に違反のあった列で止め、手順の数を、1 つ減らすと違反が出なくなるところまで二分探索で縮めて返す。無ければ undefined
 */
export async function checkGeneratedConvergence(
  commands: Commands<any>,
  options: {
    seed?: number
    sequences?: number
    steps?: number
    rounds?: number
  } = {}
): Promise<SequenceFailure | undefined> {
  const firstSeed =
    options.seed ?? envInteger('CONVERGENCE_SEQUENCE_SEED', defaultSequenceSeed)
  const sequences = options.sequences ?? sequenceCount()
  const steps = options.steps ?? stepCount()
  const rounds =
    options.rounds ?? envInteger('CONVERGENCE_ROUNDS', defaultSequenceRounds)

  for (let seed = firstSeed; seed < firstSeed + sequences; seed++) {
    let failure = await checkSequence(commands, seed, steps, rounds)
    if (failure) {
      // passed 手順では違反が無く、failure.steps 手順では違反が出る
      let passed = 0
      while (1 < failure.steps - passed) {
        const middle = Math.floor((passed + failure.steps) / 2)
        const shorter = await checkSequence(commands, seed, middle, rounds)
        if (shorter) {
          failure = shorter
        } else {
          passed = middle
        }
      }
      return failure
    }
  }
  return undefined
}

/** 違反のあった列を、もう一度作る方法・違反・手順と operation の一覧を含む文にする */
export function describeSequenceFailure({
  seed,
  steps,
  rounds,
  violations,
  error,
  trace,
}: SequenceFailure): string {
  return [
    `CONVERGENCE_SEQUENCE_SEED=${seed} CONVERGENCE_SEQUENCES=1 CONVERGENCE_STEPS=${steps} CONVERGENCE_ROUNDS=${rounds} で、同じ違反がもう一度出る。手順を手書きの fixture に写して、回帰のテストにする`,
    ...(error === undefined
      ? []
      : [
          `手順の途中で例外: ${error instanceof Error ? error.stack : String(error)}`,
        ]),
    ...violations.map(describeViolation),
    '手順 (operation は lamport、id、user、type、body):',
    ...trace.flatMap(({ text, operations }, index) => [
      `${index + 1}. ${text}`,
      ...operations.map(
        ({ lamport, id, user, plugin, type, body }) =>
          `     ${lamport} ${id} ${user} ${plugin}.${type} ${JSON.stringify(body)}`
      ),
    ]),
  ].join('\n')
}
