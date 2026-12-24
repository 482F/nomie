import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { vi } from 'vitest'
import { uuidv7 } from '@my/util/id/uuidv7.ts'
import type { Json } from '@my/util/json/index.ts'
import type { SchemaNode } from '@my/util/json/schema.ts'
import {
  serializeTableDef,
  sqlTableName,
  type TableDef,
} from '@my/util/sql-store/interface.ts'
import type { OperationStatus } from '@nomie/client-core/operation-log.ts'
import { compareOperations } from '@nomie/client-core/operation-order.ts'
import * as blobRefsTable from '@nomie/client-core/plugin/builtin/blobRefs/table.ts'
import { collectDefinitions } from '@nomie/client-core/plugin-manager.ts'
import type {
  ExposedFace,
  IndexDefinition,
  LoadedPluginOf,
  Operation,
  PluginDefinition,
  PluginSchema,
  StampedOperation,
} from '@nomie/client-core/plugin/type.ts'
import { setupPlugins } from './client-core.ts'
import { writeJson } from './format-lock.ts'

/*
 * 収束のテスト。プラグインごとの fixture (operator を呼ぶ手順) から operation を作り、届く順・waiting からの再試行・
 * ログの順の replay によらず、各端末が同じ状態と同じテーブルになることを確かめる。
 * ビルトインのプラグインは、結果を収束の固定ファイル (`<プラグイン名>/convergence.json`) に固定する。
 * 違反は値の一覧で返し、`describeViolation` で文にする (形式の固定と同じ形)。
 */

export type AnyPluginDefs = { [key in string]: PluginDefinition<any> }

/** fixture の端末の公開面 (operator / can / core / table)。キーは fixture の定義のキー */
export type FixturePlugins<Defs extends AnyPluginDefs> = {
  [key in keyof Defs]: ExposedFace<LoadedPluginOf<Defs[key]>>
}

/** fixture の端末 */
export interface FixtureTerminal<Defs extends AnyPluginDefs> {
  readonly plugins: FixturePlugins<Defs>
  /** operation を作る関数 (記録も consume もしない。依存先面の operation と同じ)。`forge` に渡す operation を作る */
  readonly operation: {
    [key in keyof Defs]: LoadedPluginOf<Defs[key]>['operation']
  }
  /** この端末のログイン中のユーザ (次から生成する operation の user) を変える。既定は null。規則に合わない handle は throw する */
  setUser(user: string | null): void
}

/** fixture が受け取るもの */
export interface FixtureContext<Defs extends AnyPluginDefs> {
  readonly a: FixtureTerminal<Defs>
  readonly b: FixtureTerminal<Defs>
  /** a と b が互いに持っていない operation を、ログの順に受信させる。呼んだあとは 2 つの端末が同じ operation を持つ */
  sync(): Promise<void>
  /**
   * a でも b でもない端末が user として作ったことにした operation を、a と b に受信させる。
   * 受信なので allow で拒否されても記録され (ignored)、operator では作れない operation (他人の record の編集、
   * 不正な ally が作るもの) を含む収束を確かめられる。lamport は a のログの最大値の次から付ける
   */
  forge(user: string | null, operations: readonly Operation[]): Promise<void>
}

/** 収束のテストの fixture。読み込むプラグインの定義と、2 つの端末で operator を呼ぶ手順 */
export interface Fixture<Defs extends AnyPluginDefs = AnyPluginDefs> {
  readonly pluginDefs: Defs
  run(context: FixtureContext<Defs>): Promise<void>
}

/**
 * 収束のテストの fixture を作る。`run` の実行中は、乱数と時刻が決定的なものに差し替わる。
 * `run` が終わると最後に同期し、2 つの端末のログを合わせたものが確かめる operation の集合になる
 *
 * @param pluginDefs 読み込むプラグインの定義 (`setupPlugins` と同じ形)。依存先は定義からたどって読み込む
 */
export function defineFixture<const Defs extends AnyPluginDefs>(
  pluginDefs: Defs,
  run: (context: FixtureContext<Defs>) => Promise<void>
): Fixture<Defs> {
  return { pluginDefs, run }
}

/** 違反を指す operation */
export type OperationRef = { plugin: string; type: string; id: string }

/** 収束のテストで見つかった違反 */
export type ConvergenceViolation =
  | { kind: 'nondeterministic'; plugin: string }
  | {
      kind: 'unapplied'
      order: string
      operation: OperationRef
      status: OperationStatus | null
      /** broken になったときのエラー */
      error?: string
    }
  | {
      kind: 'statusMismatch'
      order: string
      operation: OperationRef
      status: OperationStatus | null
      expected: OperationStatus | null
    }
  | {
      kind: 'tableMismatch'
      order: string
      plugin: string
      table: string
      rows: Json[]
      expected: Json[]
    }
  | {
      kind: 'missingBlobRef'
      plugin: string
      type: string
      /** body の中の `lazy` の位置 (配列の要素は `[]`) */
      path: string
      /** fixture の operation に、その位置の値があったか */
      hasValue: boolean
    }
  | { kind: 'missingSnapshot'; plugin: string }
  | { kind: 'outdatedSnapshot'; plugin: string }
  | { kind: 'changedConsume'; plugin: string }
  | { kind: 'unknownSnapshot'; plugin: string }

/** SQL のテーブル名 -> 行 (キーを並べ、行を決まった順に並べたもの) */
type Rows = { [table in string]: Json[] }

/** 収束の固定ファイル (`convergence.json`) の中身 */
export type ConvergenceSnapshot = {
  /** 固定したときの、各 type の版と、テーブル定義 (自分と宣言した索引の提供者のもの) の直列化のハッシュ */
  format: { versions: { [type in string]: number }; tables: string }
  /** そのプラグインの operation (ログの順) と、そのプラグインだけの replay での状態 */
  operations: (StampedOperation & { status: OperationStatus | null })[]
  /** そのプラグインだけの replay での、そのプラグインの分の行 */
  rows: Rows
}

/** 収束の固定ファイルの名前。プラグインの定義のディレクトリ (`<dir>/<プラグイン名>/`) に置く */
export const convergenceSnapshotFile = 'convergence.json'

/** 届ける順の既定の seed と、ランダムな順の既定の数 (`CONVERGENCE_SEED` / `CONVERGENCE_ROUNDS` で変えられる) */
export const defaultDeliverySeed = 20261112
export const defaultDeliveryRounds = 8

/** fixture の実行で、乱数を作る seed (届ける順の seed とは別。変えるとすべての固定ファイルが変わる) */
const generationSeed = 0x6e6f6d69
/** fixture の実行で、偽の時計が始まる時刻 */
const generationStartTime = Date.UTC(2026, 0, 1)
/** 1 つの端末のログから一度に読む operation の上限 */
const maxOperations = 100_000

/** seed から決まる [0, 1) の擬似乱数 (mulberry32) */
export function createRandom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * 乱数 (`crypto.randomUUID`、`crypto.getRandomValues`、`Math.random`) と時刻 (`Date`) を、seed から決まるものに差し替える。
 * 時計は固定の時刻で止まり、`tick` で 1 ms 進む。戻す関数を返す
 */
function stubRandomness(seed: number) {
  const random = createRandom(seed)
  const randomByte = () => Math.floor(random() * 256)
  vi.useFakeTimers({ toFake: ['Date'], now: generationStartTime })
  const spies = [
    vi.spyOn(Math, 'random').mockImplementation(random),
    vi
      .spyOn(crypto, 'getRandomValues')
      .mockImplementation((array: ArrayBufferView) => {
        const bytes = new Uint8Array(
          array.buffer,
          array.byteOffset,
          array.byteLength
        )
        for (let i = 0; i < bytes.length; i++) {
          bytes[i] = randomByte()
        }
        return array
      }),
    vi.spyOn(crypto, 'randomUUID').mockImplementation(() => {
      const bytes = Array.from({ length: 16 }, randomByte)
      // version: 0b0100、variant: 0b10
      bytes[6] = 0x40 | (bytes[6]! & 0x0f)
      bytes[8] = 0x80 | (bytes[8]! & 0x3f)
      const hex = bytes.map((b) => b.toString(16).padStart(2, '0')).join('')
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
    }),
  ]
  return {
    tick() {
      vi.setSystemTime(Date.now() + 1)
    },
    restore() {
      for (const spy of spies) {
        spy.mockRestore()
      }
      vi.useRealTimers()
    },
  }
}

/** 収束のテストの端末。`setupPlugins` の scope と、broken になった operation のエラー */
export interface Terminal {
  /** 違反の順の名前に出る端末の名前 */
  readonly name: string
  readonly context: Awaited<ReturnType<typeof setupPlugins<AnyPluginDefs>>>
  /** broken になった operation の id -> エラー (最後のもの) */
  readonly errors: Map<string, unknown>
  setUser(user: string | null): void
}

async function createTerminal(
  pluginDefs: AnyPluginDefs,
  name: string
): Promise<Terminal> {
  const context = await setupPlugins(pluginDefs, {
    actorId: `actor-${name}`,
    diffLimit: maxOperations,
  })
  const errors = new Map<string, unknown>()
  // 端末は検査の間だけ使うので、リスナは外さない
  context.pluginRuntime.addEventListener('broken', ({ detail }) => {
    errors.set(detail.operation.id, detail.error)
  })
  return {
    name,
    context,
    errors,
    setUser(value) {
      // 規則に合わない handle は throw する
      context.currentUser.set(value)
    },
  }
}

/** 端末のログの全件を、ログの順 (lamport, id) で返す */
async function readLog({ context }: Terminal): Promise<StampedOperation[]> {
  const { operationLog, pluginManager } = context
  const plugins = pluginManager.getPluginNames()
  const { operations, hasMore } = await operationLog.exclusive(() =>
    operationLog.getOperationsAfter({ plugins, summary: {} }, new Set(plugins))
  )
  if (hasMore) {
    throw new Error(`a terminal has more than ${maxOperations} operations`)
  }
  return operations.toSorted(compareOperations)
}

/** fixture に渡す端末を作る。operator は、呼ぶたびに時計を 1 ms 進めてから記録する */
function toFixtureTerminal(
  terminal: Terminal,
  tick: () => void
): FixtureTerminal<AnyPluginDefs> {
  const { pluginRuntime, plugins } = terminal.context
  const exposed = pluginRuntime.expose(plugins)
  return {
    plugins: Object.fromEntries(
      Object.entries(exposed).map(([key, face]) => [
        key,
        {
          ...face,
          operator: Object.fromEntries(
            Object.entries(face.operator).map(([type, operator]) => [
              type,
              (...args: unknown[]) => {
                tick()
                return operator(...args)
              },
            ])
          ),
        },
      ])
    ) as FixturePlugins<AnyPluginDefs>,
    operation: Object.fromEntries(
      Object.entries(plugins).map(([key, plugin]) => [key, plugin.operation])
    ),
    setUser: terminal.setUser,
  }
}

/** `forge` の operation を作ったことにする端末の actor */
const forgedActor = 'actor-forged'

/** 手順を実行する端末の組 (fixture と、操作の列の自動生成が使う) */
export interface Session {
  /** 端末。`runSession` に渡した名前の順 */
  readonly terminals: readonly Terminal[]
  /** 端末の公開面。operator は、呼ぶたびに時計を 1 ms 進めてから記録する */
  expose(terminal: Terminal): FixtureTerminal<AnyPluginDefs>
  /**
   * `from` のログの operation を、ログの順に `to` に受信させる (片方向の同期)。`select` を渡すと、選んだものだけを送る。
   * `to` に新しく記録されたものを返す
   */
  send(
    from: Terminal,
    to: Terminal,
    select?: (operation: StampedOperation) => boolean
  ): Promise<StampedOperation[]>
  /**
   * どの端末でもない端末 (`actor`) が `user` として作ったことにした operation を作る (受信はさせない)。
   * seq は actor とプラグインごとに 1 から、lamport は `lamport` から 1 つずつ増える
   */
  stampForged(
    operations: readonly Operation[],
    meta: { actor: string; user: string | null; lamport: number }
  ): StampedOperation[]
}

/** 端末のログの lamport の最大値。空なら 0 */
export async function maxLamport(terminal: Terminal): Promise<number> {
  return (await readLog(terminal)).at(-1)?.lamport ?? 0
}

/**
 * 端末を作って手順 `run` を、乱数と時刻を差し替えて実行する。最後にすべての端末を同期し、端末と operation の集合 (ログの順) を返す。
 *
 * @param names 端末の名前。actor は `actor-<名前>`
 */
export async function runSession(
  pluginDefs: AnyPluginDefs,
  names: readonly string[],
  run: (session: Session) => Promise<void>
): Promise<{ operations: StampedOperation[]; terminals: Terminal[] }> {
  const stub = stubRandomness(generationSeed)
  try {
    const terminals: Terminal[] = []
    for (const name of names) {
      terminals.push(await createTerminal(pluginDefs, name))
    }
    const forgedSeqs = new Map<string, number>()
    const session: Session = {
      terminals,
      expose: (terminal) => toFixtureTerminal(terminal, stub.tick),
      async send(from, to, select = () => true) {
        return await to.context.pluginRuntime.applyReceived(
          (await readLog(from)).filter(select)
        )
      },
      stampForged(operations, { actor, user, lamport }) {
        stub.tick()
        const { pluginManager } = terminals[0]!.context
        return operations.map((operation, index): StampedOperation => {
          const plugin = pluginManager.getPluginByName(operation.plugin)
          const entry =
            plugin && Object.hasOwn(plugin.schema, operation.type)
              ? plugin.schema[operation.type]
              : undefined
          if (!entry) {
            throw new Error(
              `cannot forge ${operation.plugin}.${operation.type}: the type is not loaded`
            )
          }
          const seqKey = `${actor} ${operation.plugin}`
          const seq = (forgedSeqs.get(seqKey) ?? 0) + 1
          forgedSeqs.set(seqKey, seq)
          return {
            id: uuidv7(),
            plugin: operation.plugin,
            actor,
            seq,
            lamport: lamport + index,
            type: operation.type,
            version: entry.version,
            user,
            // ログを介す場合と同じく、JSON で往復させた body にする
            body: JSON.parse(
              JSON.stringify(operation.body)
            ) as Operation['body'],
          }
        })
      },
    }
    await run(session)
    await syncAll(session)
    return { operations: await readLog(terminals[0]!), terminals }
  } finally {
    stub.restore()
  }
}

/** すべての端末が互いに持っていない operation を受信させる。呼んだあとは、どの端末も同じ operation を持つ */
async function syncAll({ terminals, send }: Session) {
  // 後ろの端末へ順に集め、最後の端末が全件を持ってから、前の端末へ戻す
  for (let i = 1; i < terminals.length; i++) {
    await send(terminals[i - 1]!, terminals[i]!)
  }
  for (let i = terminals.length - 2; 0 <= i; i--) {
    await send(terminals.at(-1)!, terminals[i]!)
  }
}

/** fixture を、乱数と時刻を差し替えて実行する。最後に同期し、2 つの端末と operation の集合 (ログの順) を返す */
async function runFixture(fixture: Fixture) {
  return await runSession(fixture.pluginDefs, ['a', 'b'], async (session) => {
    const [a, b] = session.terminals as [Terminal, Terminal]
    await fixture.run({
      a: session.expose(a),
      b: session.expose(b),
      sync: () => syncAll(session),
      async forge(user, operations) {
        const stamped = session.stampForged(operations, {
          actor: forgedActor,
          user,
          lamport: (await maxLamport(a)) + 1,
        })
        await a.context.pluginRuntime.applyReceived(stamped)
        await b.context.pluginRuntime.applyReceived(stamped)
      },
    })
  })
}

/** fixture を実行し、確かめる operation の集合 (ログの順) を返す */
export async function generateOperations(
  fixture: Fixture
): Promise<StampedOperation[]> {
  return (await runFixture(fixture)).operations
}

/** 届ける順。名前と、`applyReceived` に 1 回ずつ渡す区切り */
type Delivery = { name: string; batches: StampedOperation[][] }

/** ログの順の operation から、逆順とランダムな順 (順列と区切り) を作る */
function createDeliveries(
  operations: readonly StampedOperation[],
  seed: number,
  rounds: number
): Delivery[] {
  const deliveries: Delivery[] = [
    { name: 'reverse', batches: operations.toReversed().map((o) => [o]) },
  ]
  const random = createRandom(seed)
  for (let round = 1; round <= rounds; round++) {
    const shuffled = [...operations]
    for (let i = shuffled.length - 1; 0 < i; i--) {
      const j = Math.floor(random() * (i + 1))
      ;[shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!]
    }
    const batches: StampedOperation[][] = []
    for (let start = 0; start < shuffled.length; ) {
      const size = 1 + Math.floor(random() * (shuffled.length - start))
      batches.push(shuffled.slice(start, start + size))
      start += size
    }
    deliveries.push({ name: `random(seed=${seed})#${round}`, batches })
  }
  return deliveries
}

/** 新しい端末に、区切りごとに受信させる。broken の再試行 (`retryUnapplied`) は呼ばない */
async function deliver(
  pluginDefs: AnyPluginDefs,
  batches: readonly StampedOperation[][]
) {
  const terminal = await createTerminal(pluginDefs, 'receiver')
  for (const batch of batches) {
    await terminal.context.pluginRuntime.applyReceived(batch)
  }
  return terminal
}

/** 定義と、その依存先の定義をたどり、名前 -> 定義にする (索引の提供者は除く) */
export function pluginDefinitionsByName(
  pluginDefs: AnyPluginDefs
): Map<string, PluginDefinition<any>> {
  return new Map(
    [...collectDefinitions(Object.values(pluginDefs))].flatMap(
      ([name, entry]) =>
        entry.kind === 'plugin' ? [[name, entry.def] as const] : []
    )
  )
}

function compareCodeUnits(a: string, b: string) {
  return a < b ? -1 : b < a ? 1 : 0
}

/** 値のオブジェクトのキーを名前の順に並べる (JSON の文字列を比べられるようにする) */
function sortKeys(value: Json): Json {
  if (Array.isArray(value)) {
    return value.map(sortKeys)
  }
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.keys(value)
        .sort(compareCodeUnits)
        .map((key) => [key, sortKeys(value[key]!)])
    )
  }
  return value
}

/** 行のキーを並べ、行をその JSON の文字列の順に並べる (行の順は問わない) */
function canonicalRows(rows: readonly unknown[]): Json[] {
  return rows
    .map((row) => sortKeys(row as Json))
    .sort((a, b) => compareCodeUnits(JSON.stringify(a), JSON.stringify(b)))
}

function tableDefsOf(tables: object) {
  return Object.values(tables) as TableDef<string, any>[]
}

function indexDefsOf(def: PluginDefinition<any>) {
  return Object.values(def.indexes as object) as IndexDefinition<any>[]
}

/** プラグインの分のテーブル: 自分の `table` の全行と、宣言した索引の提供者のテーブルのうち元がそのプラグインの行 */
async function dumpPlugin(
  { context: { sqlStore } }: Terminal,
  def: PluginDefinition<any>
): Promise<Rows> {
  const rows: Rows = {}
  for (const tableDef of tableDefsOf(def.table)) {
    rows[sqlTableName(tableDef)] = canonicalRows(
      await sqlStore.table(tableDef).select``
    )
  }
  for (const index of indexDefsOf(def)) {
    for (const tableDef of tableDefsOf(index.table)) {
      rows[sqlTableName(tableDef)] = canonicalRows(
        await sqlStore.table(tableDef).select`WHERE source = ${def.name}`
      )
    }
  }
  return rows
}

/** 端末を受信させ終えた時点の、operation の状態とテーブル */
type Observation = {
  /** operation の id -> 状態 (ログに無ければ null) */
  statuses: Map<string, OperationStatus | null>
  errors: Map<string, unknown>
  /** プラグインの名前 -> そのプラグインの分のテーブル */
  tables: Map<string, Rows>
}

async function observe(
  terminal: Terminal,
  operations: readonly StampedOperation[],
  definitions: ReadonlyMap<string, PluginDefinition<any>>
): Promise<Observation> {
  const { operationLog } = terminal.context
  const statuses = new Map<string, OperationStatus | null>()
  for (const { id } of operations) {
    statuses.set(id, (await operationLog.getStatus(id)) ?? null)
  }
  const tables = new Map<string, Rows>()
  for (const [name, def] of definitions) {
    tables.set(name, await dumpPlugin(terminal, def))
  }
  return { statuses, errors: terminal.errors, tables }
}

function refOf({ plugin, type, id }: StampedOperation): OperationRef {
  return { plugin, type, id }
}

function describeError(error: unknown) {
  return error instanceof Error
    ? `${error.name}: ${error.message}`
    : String(error)
}

/**
 * 端末の状態とテーブルを、ログの順の replay の端末と比べる。
 * `operations` の各 operation が applied か ignored で、状態が replay と同じであることと、`plugins` のテーブルが replay と同じであることを求める。
 * `complete` が偽なら、`operations` は参照先の欠けた一部なので、replay と同じなら waiting のままでもよい
 */
function compareObservation(
  order: string,
  observation: Observation,
  reference: Observation,
  operations: readonly StampedOperation[],
  plugins: readonly string[],
  { complete = true }: { complete?: boolean } = {}
): ConvergenceViolation[] {
  const violations: ConvergenceViolation[] = []
  for (const operation of operations) {
    const status = observation.statuses.get(operation.id) ?? null
    const expected = reference.statuses.get(operation.id) ?? null
    if (complete && status !== 'applied' && status !== 'ignored') {
      const error = observation.errors.get(operation.id)
      violations.push({
        kind: 'unapplied',
        order,
        operation: refOf(operation),
        status,
        ...(status === 'broken' && error !== undefined
          ? { error: describeError(error) }
          : {}),
      })
    } else if (order !== 'replay' && status !== expected) {
      violations.push({
        kind: 'statusMismatch',
        order,
        operation: refOf(operation),
        status,
        expected,
      })
    }
  }
  if (order === 'replay') {
    return violations
  }
  for (const plugin of plugins) {
    const rows = observation.tables.get(plugin) ?? {}
    const expectedRows = reference.tables.get(plugin) ?? {}
    for (const table of Object.keys(expectedRows)) {
      if (!isDeepStrictEqual(rows[table], expectedRows[table])) {
        violations.push({
          kind: 'tableMismatch',
          order,
          plugin,
          table,
          rows: rows[table] ?? [],
          expected: expectedRows[table] ?? [],
        })
      }
    }
  }
  return violations
}

export function envInteger(name: string, fallback: number) {
  const value = process.env[name]
  if (value === undefined || value === '') {
    return fallback
  }
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed)) {
    throw new Error(`${name} must be an integer: ${value}`)
  }
  return parsed
}

/** プラグインの各 type の今の版と、テーブル定義 (自分と宣言した索引の提供者のもの) の直列化のハッシュ */
function formatOf(def: PluginDefinition<any>): ConvergenceSnapshot['format'] {
  const tableDefs = [
    ...tableDefsOf(def.table),
    ...indexDefsOf(def).flatMap((index) => tableDefsOf(index.table)),
  ]
  const tables = sortKeys(
    Object.fromEntries(
      tableDefs.map((tableDef) => [
        sqlTableName(tableDef),
        serializeTableDef(tableDef),
      ])
    )
  )
  return {
    versions: Object.fromEntries(
      Object.entries(def.schema)
        .map(([type, { version }]): [string, number] => [type, version])
        .sort(([a], [b]) => compareCodeUnits(a, b))
    ),
    tables: createHash('sha256').update(JSON.stringify(tables)).digest('hex'),
  }
}

/** プラグインの operation と、そのプラグインだけの replay の結果から、固定ファイルの中身を作る */
function snapshotOf(
  def: PluginDefinition<any>,
  operations: readonly StampedOperation[],
  observation: Observation
): ConvergenceSnapshot {
  return {
    format: formatOf(def),
    operations: operations.map((operation) => ({
      ...operation,
      status: observation.statuses.get(operation.id) ?? null,
    })),
    rows: observation.tables.get(def.name) ?? {},
  }
}

async function readSnapshot(
  path: string
): Promise<ConvergenceSnapshot | undefined> {
  const text = await readFile(path, 'utf8')
    .then((text): string | undefined => text)
    .catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') {
        return undefined
      }
      throw error
    })
  return text === undefined
    ? undefined
    : (JSON.parse(text) as ConvergenceSnapshot)
}

/** 端末の読み込んだプラグインをすべて作り直す (table-rebuild。形式の違うプラグインを開いたときと同じ処理) */
async function rebuildAll(terminal: Terminal) {
  for (const name of terminal.context.pluginManager.getPluginNames()) {
    await rebuildPlugin(terminal, name)
  }
}

/** 端末のプラグインを 1 つ作り直す。待つ組に積み、排他に入る処理 (空の受信) に作り直させる */
export async function rebuildPlugin({ context }: Terminal, plugin: string) {
  context.pluginManager.requireRebuild(plugin)
  await context.pluginRuntime.applyReceived([])
}

/**
 * operation の集合 (ログの順) と、それを作った端末から、届く順・作り直し・プラグインごとの replay で同じ状態と同じテーブルになるかを確かめる。
 * 違反と、プラグインごとの replay の端末を観察したもの (固定ファイルの元) を返す
 */
export async function checkOrders(
  pluginDefs: AnyPluginDefs,
  definitions: ReadonlyMap<string, PluginDefinition<any>>,
  { operations, terminals }: Awaited<ReturnType<typeof runSession>>,
  seed: number,
  rounds: number
) {
  const allPlugins = [...definitions.keys()]
  const replayed = await deliver(pluginDefs, [operations])
  const reference = await observe(replayed, operations, definitions)
  const violations = compareObservation(
    'replay',
    reference,
    reference,
    operations,
    allPlugins
  )
  // 端末は 1 つずつ作って受信させる
  const orders: [string, () => Promise<Terminal>][] = [
    ...terminals.map((terminal): [string, () => Promise<Terminal>] => [
      terminal.name,
      async () => terminal,
    ]),
    [
      'rebuild',
      async () => {
        await rebuildAll(replayed)
        return replayed
      },
    ],
    ...createDeliveries(operations, seed, rounds).map(
      ({ name, batches }): [string, () => Promise<Terminal>] => [
        name,
        () => deliver(pluginDefs, batches),
      ]
    ),
  ]
  for (const [order, prepare] of orders) {
    violations.push(
      ...compareObservation(
        order,
        await observe(await prepare(), operations, definitions),
        reference,
        operations,
        allPlugins
      )
    )
  }

  // 参照先の欠けた端末 (waiting を持つ) の作り直し。全件の同期を待つと、受信の再試行が作り直しの誤りを直してしまうので、その場で比べる
  const random = createRandom(seed)
  for (let round = 1; round <= rounds; round++) {
    const part = operations.filter(() => random() < 0.5)
    const partial = await deliver(pluginDefs, [part])
    const partialReference = await observe(partial, part, definitions)
    await rebuildAll(partial)
    violations.push(
      ...compareObservation(
        `rebuild:partial(seed=${seed})#${round}`,
        await observe(partial, part, definitions),
        partialReference,
        part,
        allPlugins,
        { complete: false }
      )
    )
  }

  const pluginObservations = new Map<string, Observation>()
  for (const plugin of new Set(operations.map((o) => o.plugin))) {
    const own = operations.filter((o) => o.plugin === plugin)
    const observation = await observe(
      await deliver(pluginDefs, [own]),
      own,
      definitions
    )
    pluginObservations.set(plugin, observation)
    violations.push(
      ...compareObservation(`replay:${plugin}`, observation, reference, own, [
        plugin,
      ])
    )
  }
  return { violations, pluginObservations, reference }
}

/** スキーマの中の `lazy` の位置と、値のその位置にある番号を並べる。配列は要素をまとめて 1 つの位置にする */
function lazyPositions(
  schema: SchemaNode,
  values: readonly unknown[],
  path = ''
): { path: string; blobs: string[] }[] {
  switch (schema.kind) {
    case 'lazy':
      return [{ path, blobs: values as string[] }]
    case 'nullable':
      return lazyPositions(
        schema.of,
        values.filter((value) => value !== null),
        path
      )
    case 'array':
      return lazyPositions(
        schema.of,
        (values as unknown[][]).flat(),
        `${path}[]`
      )
    case 'object':
      return Object.entries(schema.entries).flatMap(([key, entry]) =>
        lazyPositions(
          entry,
          (values as { [key in string]: unknown }[]).map((value) => value[key]),
          path === '' ? key : `${path}.${key}`
        )
      )
    default:
      return []
  }
}

/**
 * schema の `lazy` の位置ごとに、fixture の operation のその位置の値のうち少なくとも 1 つが、replay の端末の `blob_refs` にあるかを確かめる。
 * 登録を忘れた中身は、使われていないものとして消されるため
 */
function checkBlobRefs(
  def: PluginDefinition<any>,
  operations: readonly StampedOperation[],
  reference: Observation
): ConvergenceViolation[] {
  const rows = reference.tables.get(def.name)?.[
    sqlTableName(blobRefsTable.refs)
  ]
  const registered = new Set(
    (rows ?? []).map((row) => (row as { blob: string }).blob)
  )
  return Object.entries(def.schema as PluginSchema).flatMap(
    ([type, { body }]) =>
      lazyPositions(
        body,
        operations
          .filter((o) => o.plugin === def.name && o.type === type)
          .map((o) => o.body)
      )
        .filter(({ blobs }) => !blobs.some((blob) => registered.has(blob)))
        .map(({ path, blobs }) => ({
          kind: 'missingBlobRef' as const,
          plugin: def.name,
          type,
          path,
          hasValue: 0 < blobs.length,
        }))
  )
}

/**
 * fixture から作った operation が、届く順・waiting からの再試行・replay によらず、同じ状態と同じテーブルになるかを確かめ、違反を返す。
 *
 * - fixture を 2 回実行し、operation が違えば `nondeterministic` だけを返す
 * - 新しい端末に、ログの順の replay (基準)、逆順、seed から作ったランダムな順で受信させ、fixture を実行した 2 つの端末と、基準の端末のプラグインをすべて作り直したものをあわせて基準と比べる
 * - ランダムに選んだ一部だけを受信した端末で、プラグインをすべて作り直し、作り直す前と比べる
 * - 現れるプラグインごとに、そのプラグインの operation だけを replay し、そのプラグインの分を基準と比べる
 * - `name` のプラグインの schema の `lazy` の位置ごとに、中身の番号が索引の提供者 blobRefs に登録されたかを確かめる
 * - `snapshot` を渡すと、`name` のプラグインの収束の固定ファイル (`<dir>/<name>/convergence.json`) と比べ、`update` なら書き直す
 *   (収束の違反があるときと、版とテーブル定義が同じまま固定の operation の replay が変わったときは書かない)
 *
 * @param name 固定ファイルとプラグインごとの replay の主役になるプラグインの名前。fixture の定義 (依存先を含む) に無ければ例外
 * @param options.seed 届ける順の seed。既定は `CONVERGENCE_SEED` か `defaultDeliverySeed`
 * @param options.rounds ランダムな順の数。既定は `CONVERGENCE_ROUNDS` か `defaultDeliveryRounds`
 */
export async function checkConvergence(
  name: string,
  fixture: Fixture<any>,
  options: {
    snapshot?: { dir: string; update: boolean }
    seed?: number
    rounds?: number
  } = {}
): Promise<ConvergenceViolation[]> {
  const pluginDefs: AnyPluginDefs = fixture.pluginDefs
  const definitions = pluginDefinitionsByName(pluginDefs)
  const target = definitions.get(name)
  if (!target) {
    throw new Error(`the fixture does not load the plugin '${name}'`)
  }
  const seed =
    options.seed ?? envInteger('CONVERGENCE_SEED', defaultDeliverySeed)
  const rounds =
    options.rounds ?? envInteger('CONVERGENCE_ROUNDS', defaultDeliveryRounds)

  const generated = await runFixture(fixture)
  if (
    !isDeepStrictEqual(await generateOperations(fixture), generated.operations)
  ) {
    return [{ kind: 'nondeterministic', plugin: name }]
  }
  const { operations } = generated
  const { violations, pluginObservations, reference } = await checkOrders(
    pluginDefs,
    definitions,
    generated,
    seed,
    rounds
  )
  violations.push(...checkBlobRefs(target, operations, reference))
  const targetObservation = pluginObservations.get(name)

  if (!options.snapshot) {
    return violations
  }
  const own = operations.filter((o) => o.plugin === name)
  const current = snapshotOf(
    target,
    own,
    targetObservation ??
      (await observe(await deliver(pluginDefs, []), own, definitions))
  )
  const path = join(options.snapshot.dir, name, convergenceSnapshotFile)
  const stored = await readSnapshot(path)
  const snapshotViolation = await compareSnapshot(
    name,
    target,
    pluginDefs,
    definitions,
    current,
    stored
  )
  if (snapshotViolation === undefined) {
    return violations
  }
  if (
    options.snapshot.update &&
    snapshotViolation.kind !== 'changedConsume' &&
    violations.length <= 0
  ) {
    await mkdir(dirname(path), { recursive: true })
    await writeJson(path, current as Json)
    return violations
  }
  return [...violations, snapshotViolation]
}

/**
 * 今の結果を固定ファイルと比べる。
 * 版とテーブル定義の記録が今と同じなら、固定の operation を今のコードでそのプラグインだけ replay し、状態か行が固定と違えば `changedConsume`。
 * それ以外で違えば `outdatedSnapshot`、固定ファイルが無ければ `missingSnapshot`
 */
async function compareSnapshot(
  name: string,
  def: PluginDefinition<any>,
  pluginDefs: AnyPluginDefs,
  definitions: ReadonlyMap<string, PluginDefinition<any>>,
  current: ConvergenceSnapshot,
  stored: ConvergenceSnapshot | undefined
): Promise<ConvergenceViolation | undefined> {
  if (!stored) {
    return { kind: 'missingSnapshot', plugin: name }
  }
  if (isDeepStrictEqual(stored.format, current.format)) {
    // 版が変わっていないので、固定の operation は今の consumer で consume できる
    const storedOperations = stored.operations.map(
      ({ status: _status, ...operation }) => operation
    )
    const replayed = snapshotOf(
      def,
      storedOperations,
      await observe(
        await deliver(pluginDefs, [storedOperations]),
        storedOperations,
        definitions
      )
    )
    if (
      !isDeepStrictEqual(replayed.operations, stored.operations) ||
      !isDeepStrictEqual(replayed.rows, stored.rows)
    ) {
      return { kind: 'changedConsume', plugin: name }
    }
  }
  if (!isDeepStrictEqual(stored, current)) {
    return { kind: 'outdatedSnapshot', plugin: name }
  }
  return undefined
}

/** 収束の固定ファイルがあって、ビルトインのプラグインの一覧 (`plugins`) に無いプラグインを列挙する */
export async function checkSnapshotPlugins(
  plugins: readonly string[],
  dir: string
): Promise<ConvergenceViolation[]> {
  const violations: ConvergenceViolation[] = []
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (
      entry.isDirectory() &&
      !plugins.includes(entry.name) &&
      (await readSnapshot(join(dir, entry.name, convergenceSnapshotFile)))
    ) {
      violations.push({ kind: 'unknownSnapshot', plugin: entry.name })
    }
  }
  return violations
}

/** 行の一覧のうち、もう一方に無いものを、先頭から `limit` 件まで JSON の文字列にする */
function rowsOnlyIn(rows: Json[], other: Json[], limit = 3) {
  const others = new Set(other.map((row) => JSON.stringify(row)))
  return rows
    .map((row) => JSON.stringify(row))
    .filter((row) => !others.has(row))
    .slice(0, limit)
}

/** 違反を、順の名前・operation・テーブルと直し方を含む文にする */
export function describeViolation(violation: ConvergenceViolation): string {
  const howToUpdate = '更新用の実行 (`UPDATE_FORMAT=1 pnpm run test`) をする'
  const operation = (ref: OperationRef) =>
    `${ref.plugin}.${ref.type} (${ref.id})`
  switch (violation.kind) {
    case 'nondeterministic':
      return `${violation.plugin} の fixture から作った operation が、実行のたびに違う。operation の関数か fixture が、差し替えていない乱数か時刻 (node の crypto、performance.now など) を使っていないかを確かめる`
    case 'unapplied':
      return `${violation.order}: ${operation(violation.operation)} が ${violation.status ?? 'ログに無い'} のまま残った${violation.error === undefined ? '' : ` (${violation.error})`}。参照先が未着なら、普通の例外ではなく WaitingError を投げる`
    case 'statusMismatch':
      return `${violation.order}: ${operation(violation.operation)} の状態が ${violation.status}で、replay の ${violation.expected} と違う`
    case 'tableMismatch':
      return `${violation.order}: ${violation.plugin} の ${violation.table} が replay と違う。この順にだけある行: [${rowsOnlyIn(violation.rows, violation.expected).join(', ')}]、replay にだけある行: [${rowsOnlyIn(violation.expected, violation.rows).join(', ')}]`
    case 'missingBlobRef':
      return violation.hasValue
        ? `${violation.plugin}.${violation.type} の ${violation.path} の中身が、どれも blobRefs に登録されていない (使われていないものとして消される)。consumer で derived.blobRefs.set に渡す`
        : `${violation.plugin}.${violation.type} の ${violation.path} に値を持つ operation が fixture に無く、blobRefs への登録を確かめられない。fixture に足す`
    case 'missingSnapshot':
      return `${violation.plugin} の収束の固定ファイルが無い。${howToUpdate}`
    case 'outdatedSnapshot':
      return `${violation.plugin} の収束の固定ファイルが古い (fixture、テーブル定義か版が変わった)。${howToUpdate}`
    case 'changedConsume':
      return `${violation.plugin} の固定した operation を replay した結果が固定と違うのに、テーブル定義と版が変わっていない (作り直しが走らない)。過去の operation にも新しい意味を及ぼすなら、その type の版を上げて中身を変えない upcaster を足し、及ぼさないなら版を上げて古い版の consumer を残す。索引の提供者の書き口だけを変えたなら、提供者のテーブル定義を変える`
    case 'unknownSnapshot':
      return `${violation.plugin} の収束の固定ファイルがあるが、ビルトインのプラグインの一覧に無い。一覧に戻すか、固定ファイルを消す`
  }
}
