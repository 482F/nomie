import type { Json } from '@my/util/json/index.ts'
import { dropTable, raw, type SqlStore } from '@my/util/sql-store/interface.ts'
import {
  formatsOwner,
  internalOwners,
  tableFormatsTableDef,
} from './internal-tables.ts'
import { isSameJson } from './plugin-format.ts'

/*
 * DB ごとの、テーブルの持ち主ごとの形式の記録と、今の形式との照合
 */

/** DB を新しく作ったか (`create`)、既存の DB を開いたか (`open`)。開く経路では、内部の表を作らない */
export type DbOpenMode = 'create' | 'open'

/**
 * テーブルの持ち主の種類。
 * - `formats`: 形式の記録の表自身
 * - `log`: ログ (`operations` の表と索引)
 * - `identity`: ワークスペースの識別子の表 (ワークスペース DB だけ)
 * - `plugin` / `index`: プラグインと索引の提供者
 * - `local`: 端末固有の DB の登録の表
 * - `blob`: 中身の DB の、中身とかたまりの表
 * - `device`: 端末固有の DB の、プラグインの端末固有の値の表
 * - `sender`: 送り手 (`@nomie/sender`) の DB の表
 */
export type FormatOwnerKind =
  | 'formats'
  | 'log'
  | 'identity'
  | 'plugin'
  | 'index'
  | 'local'
  | 'blob'
  | 'device'
  | 'sender'

/** テーブルの持ち主。形式の記録の鍵 (種類と名前) */
export type FormatOwner = { kind: FormatOwnerKind; name: string }

/** 内部の持ち主 (プラグインと索引の提供者でない持ち主) の種類 */
export type InternalOwnerKind = Exclude<FormatOwnerKind, 'plugin' | 'index'>

/** 記録する形式。JSON のオブジェクト (記録の表の列は NULL を持たないので、JSON の null を含めない) */
export type RecordedFormat = { [key in string]: Json }

/** 照合する持ち主: 持ち主・今の形式・テーブルの作り方 */
export type OwnerFormat<Kind extends FormatOwnerKind = FormatOwnerKind> = {
  owner: { kind: Kind; name: string }
  /** 記録する今の形式 */
  format: RecordedFormat
  /** 表と索引を作る (照合の関数が、照合のトランザクションの中で呼ぶ) */
  create(store: SqlStore): Promise<void>
  /**
   * 内部の持ち主だけ。開く経路でも、記録も表と索引 (形式の `names`) も無ければ作る (ほかの持ち主に違いが無いときだけ)。
   * 後から端末固有の DB に足した表に付ける (端末の外に出ない DB に空の表を足しても、失うものが無いため)。
   * 記録があって表と索引が無いことも、違いにする
   */
  addableOnOpen?: true
}

/** DB の形式の記録が今の形式と違うので、その DB を開かなかったことを表すエラー */
export class FormatChangedError extends Error {
  override name = 'FormatChangedError'
  /** 違った持ち主 (違った持ち主のうち、種類と名前の順で最初のもの) */
  readonly owner: FormatOwner

  constructor(owner: FormatOwner) {
    super(`the format of ${owner.kind} '${owner.name}' in the DB has changed`)
    this.owner = owner
  }
}

/**
 * プラグインの作り直しの途中の印。作り直しの始めで、プラグインの記録をこれに書き換え、終わりで今の形式に書き換える。
 * 今の形式と等しくないので、終わりの前で止まった DB は、次に開くときにそのプラグインを作り直す。
 * - `bodies`: 書き換える前の記録の `bodies` (前の記録も印なら、その `bodies`)。古い版の operation の検査に使う
 * - `tables`: 捨てた表と作った表の SQL の名前 (次に開くときに捨てる表)
 * - `indexes`: 書き換える前の記録と今の宣言の、索引の提供者の名前 (次に開くときに行を消す提供者)
 */
export type RebuildMarker = {
  rebuilding: { bodies: Json; tables: string[]; indexes: string[] }
}

/** 記録が作り直しの途中の印か */
export function isRebuildMarker(
  format: RecordedFormat | undefined
): format is RebuildMarker {
  const rebuilding = format?.['rebuilding']
  return (
    typeof rebuilding === 'object' &&
    rebuilding !== null &&
    !Array.isArray(rebuilding)
  )
}

function stringsOf(value: Json | undefined): string[] {
  return Array.isArray(value)
    ? value.filter((v): v is string => typeof v === 'string')
    : []
}

function keysOf(value: Json | undefined): string[] {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? Object.keys(value)
    : []
}

/** プラグインの記録 (印なら印) にある表の SQL の名前 */
function recordTables(format: RecordedFormat | undefined): string[] {
  return isRebuildMarker(format)
    ? stringsOf(format.rebuilding.tables)
    : keysOf(format?.['tables'])
}

/** プラグインの記録 (印なら印) にある、宣言した索引の提供者の名前 */
function recordIndexes(format: RecordedFormat | undefined): string[] {
  return isRebuildMarker(format)
    ? stringsOf(format.rebuilding.indexes)
    : stringsOf(format?.['indexes'])
}

/** プラグインの記録 (印なら印) の、type ごとの版と body のスキーマ */
function recordBodies(format: RecordedFormat | undefined): Json {
  const bodies = isRebuildMarker(format)
    ? format.rebuilding.bodies
    : format?.['bodies']
  return bodies ?? {}
}

/** type ごとの版。形式の `bodies` から読む (版の無い type は含めない) */
function versionsOf(bodies: Json): Map<string, number> {
  const versions = new Map<string, number>()
  if (typeof bodies !== 'object' || bodies === null || Array.isArray(bodies)) {
    return versions
  }
  for (const [type, entry] of Object.entries(bodies)) {
    if (typeof entry === 'object' && entry !== null && !Array.isArray(entry)) {
      const { version } = entry
      if (typeof version === 'number') {
        versions.set(type, version)
      }
    }
  }
  return versions
}

/** 記録と今の形式で、版が等しいのに body のスキーマが違う type (change user-plugins の design の Decision 9) */
function sameVersionChangedTypes(recorded: Json, current: Json): string[] {
  const entryOf = (bodies: Json, type: string) => {
    if (
      typeof bodies !== 'object' ||
      bodies === null ||
      Array.isArray(bodies)
    ) {
      return undefined
    }
    const entry = bodies[type]
    return typeof entry === 'object' && entry !== null && !Array.isArray(entry)
      ? entry
      : undefined
  }
  return [...versionsOf(current).keys()].filter((type) => {
    const before = entryOf(recorded, type)
    const after = entryOf(current, type)
    return (
      before !== undefined &&
      after !== undefined &&
      before['version'] === after['version'] &&
      !isSameJson(before['body'], after['body'])
    )
  })
}

function union(...lists: readonly string[][]): string[] {
  return [...new Set(lists.flat())]
}

function quoteIdentifier(name: string) {
  return `"${name.replaceAll('"', '""')}"`
}

/** 内部の表と索引の名前 (作り直しで捨ててはいけない) */
const internalNames = new Set(
  Object.values(internalOwners).flatMap((owners) =>
    owners.flatMap(({ names }) => names)
  )
)

/** 表を捨てる (全文索引の仮想表を含む)。外部キーで参照し合う表を、どの順でも捨てられるように、トランザクションの終わりまで外部キーの検査を遅らせる */
async function dropTables(store: SqlStore, names: readonly string[]) {
  const internal = names.filter((name) => internalNames.has(name))
  if (0 < internal.length) {
    throw new Error(`cannot drop the internal tables: ${internal.join(', ')}`)
  }
  await store.sql`PRAGMA defer_foreign_keys = ON`.execute()
  for (const name of names) {
    // 全文索引を持つ表は、仮想表 (影の表を含む) も一緒に捨てる (DROP TABLE だけでは残る)
    await dropTable(store, name)
  }
}

/** 記録を書く (持ち主ごとに 1 行) */
async function saveRecord(
  store: SqlStore,
  owner: FormatOwner,
  format: RecordedFormat
) {
  await store.table(tableFormatsTableDef).saveAll([{ ...owner, format }])
}

/** 持ち主の記録を読む。無ければ undefined */
export async function readFormatRecord(
  store: SqlStore,
  owner: FormatOwner
): Promise<RecordedFormat | undefined> {
  const [record] = await store.table(tableFormatsTableDef)
    .select`WHERE kind = ${owner.kind} AND name = ${owner.name}`
  return record?.format
}

/**
 * プラグインの作り直しの始め (table-rebuild の「プラグインの作り直し」の手順 1)。トランザクションの中で呼ぶ。
 * 1. 書き換える前の記録 (印なら印) の `tables` の表と、今の定義の表を捨て、今の定義の表を作る
 * 2. 書き換える前の記録と今の宣言の索引の提供者のうち、`providers` にあるものの表から、`source` がそのプラグインの行を消す
 *    (`source` は `createIndexTableDef` が足す列)
 * 3. プラグインの記録を印に書き換える
 *
 * @param record 書き換える前の記録 (無ければ undefined)
 * @param providers 名前で引く、読み込んだ索引の提供者の形式 (表の名前は形式の `tables` のキー)
 */
export async function beginPluginRebuild(
  store: SqlStore,
  plugin: OwnerFormat,
  record: RecordedFormat | undefined,
  providers: ReadonlyMap<string, OwnerFormat>
): Promise<void> {
  const tables = union(recordTables(record), keysOf(plugin.format['tables']))
  const indexes = union(
    recordIndexes(record),
    stringsOf(plugin.format['indexes'])
  )
  await dropTables(store, tables)
  await plugin.create(store)
  for (const index of indexes) {
    const provider = providers.get(index)
    for (const table of keysOf(provider?.format['tables'])) {
      await store.sql`
        DELETE FROM ${raw(quoteIdentifier(table))} WHERE source = ${plugin.owner.name}
      `.execute()
    }
  }
  const marker: RebuildMarker = {
    rebuilding: { bodies: recordBodies(record), tables, indexes },
  }
  await saveRecord(store, plugin.owner, marker)
}

/** プラグインの作り直しの終わり (手順 4)。今の形式を記録する。トランザクションの中で呼ぶ */
export async function finishPluginRebuild(
  store: SqlStore,
  plugin: OwnerFormat
): Promise<void> {
  await saveRecord(store, plugin.owner, plugin.format)
}

/** ログを読む関数 (`loaded` の照合が、照合のトランザクションの store で呼ぶ。ログの列の知識は operation-log に閉じる) */
export type LogInspector = {
  /** ログにそのプラグインの operation があるか */
  hasOperations(store: SqlStore, plugin: string): Promise<boolean>
  /**
   * ログに、そのプラグインの、`versions` にある type でその版より小さい版の operation か、`removed` の type の operation があるか
   */
  hasStaleOperations(
    store: SqlStore,
    plugin: string,
    stale: { versions: ReadonlyMap<string, number>; removed: readonly string[] }
  ): Promise<boolean>
}

/** 開く経路で、DB に表が 1 つも無い (初期化していない DB) ので、何も作らなかったことを表すエラー */
export class DbMissingError extends Error {
  override name = 'DbMissingError'

  constructor() {
    super('the DB has no tables')
  }
}

function ownerKey({ kind, name }: FormatOwner): string {
  return JSON.stringify([kind, name])
}

function compareCodeUnits(a: string, b: string) {
  return a < b ? -1 : b < a ? 1 : 0
}

function compareOwners(a: FormatOwner, b: FormatOwner) {
  return compareCodeUnits(a.kind, b.kind) || compareCodeUnits(a.name, b.name)
}

function isInternal(owner: FormatOwner) {
  return owner.kind !== 'plugin' && owner.kind !== 'index'
}

/**
 * 照合の経路。
 * - `create` / `open`: DB の内部の持ち主の照合 (`DbOpenMode`)。内部の持ち主の表は `create` でだけ作る
 * - `createIfEmpty`: 表が 1 つも無ければ `create`、あれば `open` (端末 DB と中身の DB。初めての起動と DB を失ったことを区別しない)
 * - `loaded`: プラグインと索引の提供者の照合。同じ DB の内部の持ち主の照合が先に済んでいること (記録の表を作らず、無ければ例外を投げる)
 */
export type ReconcileRoute = DbOpenMode | 'createIfEmpty' | 'loaded'

/**
 * DB の形式の記録を、照合する持ち主の今の形式と照合し、止める違いが無ければ、記録の無い持ち主の表を作って記録し、
 * 作り直す持ち主の作り直しを始める。すべて 1 つのトランザクションで行い、作り直しを始めたプラグインの名前を返す (`loaded` だけ)。
 *
 * 1. 記録の表の有無と、記録の表自身の記録を確かめる (どの経路も最初に行う)。
 *    記録の表が無ければ、`create` は作って記録の表自身を記録し、`open` は表が 1 つも無ければ `DbMissingError`、ほかの表があれば記録の表自身の `FormatChangedError` を投げる。
 *    `loaded` は例外を投げる
 * 2. 照合する持ち主の記録をすべて読んで比べる。止める違いとするのは、記録が今の形式と等しくない内部の持ち主、`create` でない経路で記録の無い内部の持ち主、
 *    `loaded` で、記録にあって照合する持ち主にも `known` にも無いプラグインと提供者 (持ち主が減った)、
 *    `loaded` で記録の無いプラグインのうち、ログにその operation があるもの (記録の無い持ち主のデータは、ログにまだ無い operation からしか生じない前提の検査)、
 *    `loaded` で作り直すプラグインのうち、記録が今の形式と等しくなく、ログに古い版の operation か、記録にあって今の schema に無い type の operation があるもの
 *    (upcaster が無く、作り直すと broken になるため)。
 *    `loaded` で作り直すのは、記録が今の形式と等しくないプラグイン (作り直しの途中の印を含む) と、記録が今の形式と等しくない提供者を宣言したプラグイン
 *    (`known` を含む。今の宣言か記録にある宣言)
 * 3. 止める違いが 1 つでもあれば、何も作らずに、違った持ち主のうち種類と名前の順で最初のものの `FormatChangedError` を投げる
 * 4. 無ければ、記録の無い持ち主の表を、渡した順に作って記録し、記録の違う提供者の表 (記録の `tables` の表と今の定義の表) を捨てて作って記録し、
 *    作り直すプラグインの作り直しを始める (`beginPluginRebuild`)
 *
 * トランザクションは接続全体にかかるので、ほかの文と重ならない時点 (開く途中で、公開面を出す前) にだけ呼ぶ。この約束を守る仕組みは無い
 *
 * @param options.known `loaded` で、照合する持ち主のほかに、それまでに読み込んだ持ち主 (減ったと見なさない。提供者の記録の違いで作り直すことがある)
 * @param options.log `loaded` で、ログを読む関数
 */
export async function reconcileFormats(
  store: SqlStore,
  owners: readonly OwnerFormat[],
  options:
    | { route: DbOpenMode | 'createIfEmpty' }
    | {
        route: 'loaded'
        known: readonly OwnerFormat[]
        log: LogInspector
      }
): Promise<{ rebuilding: string[] }> {
  return await store.transaction(async (tx) => {
    const formats = tx.table(tableFormatsTableDef)
    // 1. 記録の表の有無と、記録の表自身の記録
    const names = (
      await tx.sql`
        SELECT name FROM sqlite_schema
        WHERE type IN ('table', 'index') AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'
      `.fetch<{ name: string }>()
    ).map(({ name }) => name)
    const route =
      options.route === 'createIfEmpty'
        ? names.length <= 0
          ? 'create'
          : 'open'
        : options.route
    if (!names.includes(formatsOwner.owner.name)) {
      switch (route) {
        case 'loaded':
          throw new Error(
            `${formatsOwner.owner.name} does not exist: reconcile the internal owners of the DB first`
          )
        case 'open':
          throw names.length <= 0
            ? new DbMissingError()
            : new FormatChangedError(formatsOwner.owner)
        case 'create':
          await formatsOwner.create(tx)
          await formats.saveAll([
            { ...formatsOwner.owner, format: formatsOwner.format },
          ])
      }
    }
    const records = new Map(
      (await formats.select``).map((record) => [ownerKey(record), record])
    )

    // 2. 照合する持ち主 (記録の表自身を必ず含める) の記録と比べる
    const compared = owners.some(
      ({ owner }) => ownerKey(owner) === ownerKey(formatsOwner.owner)
    )
      ? owners
      : [formatsOwner, ...owners]
    const changed: FormatOwner[] = []
    const missing: OwnerFormat[] = []
    // 記録が今の形式と等しくないプラグインと提供者
    const differed: OwnerFormat[] = []
    for (const spec of compared) {
      const record = records.get(ownerKey(spec.owner))
      if (record !== undefined) {
        if (
          spec.addableOnOpen &&
          !stringsOf(spec.format['names']).every((name) => names.includes(name))
        ) {
          // 開く経路で作る持ち主は、記録があって表が無いことも違いにする (記録の有無で作るかを決めるため)
          changed.push(spec.owner)
        } else if (!isSameJson(record.format, spec.format)) {
          if (isInternal(spec.owner) || options.route !== 'loaded') {
            changed.push(spec.owner)
          } else {
            differed.push(spec)
          }
        }
      } else if (
        isInternal(spec.owner) &&
        route !== 'create' &&
        !(
          route === 'open' &&
          spec.addableOnOpen &&
          stringsOf(spec.format['names']).every((name) => !names.includes(name))
        )
      ) {
        changed.push(spec.owner)
      } else {
        missing.push(spec)
      }
    }
    if (options.route !== 'loaded') {
      const [first] = changed.toSorted(compareOwners)
      if (first !== undefined) {
        throw new FormatChangedError(first)
      }
      for (const spec of missing) {
        await spec.create(tx)
        await formats.saveAll([{ ...spec.owner, format: spec.format }])
      }
      return { rebuilding: [] }
    }

    const all = [...compared, ...options.known]
    const expected = new Set(all.map(({ owner }) => ownerKey(owner)))
    for (const record of records.values()) {
      if (!isInternal(record) && !expected.has(ownerKey(record))) {
        changed.push({ kind: record.kind, name: record.name })
      }
    }
    for (const { owner } of missing) {
      if (
        owner.kind === 'plugin' &&
        (await options.log.hasOperations(tx, owner.name))
      ) {
        changed.push(owner)
      }
    }
    // 作り直すプラグイン: 記録の違うプラグインと、記録の違う提供者を宣言したプラグイン
    const recordOf = (spec: OwnerFormat) =>
      records.get(ownerKey(spec.owner))?.format
    const differedProviders = new Set(
      differed.flatMap(({ owner }) =>
        owner.kind === 'index' ? [owner.name] : []
      )
    )
    const rebuilt = all.filter(
      (spec) =>
        spec.owner.kind === 'plugin' &&
        // 記録の無いプラグインは、ログに operation が無い (あれば止める) ので、作り直さない
        !missing.includes(spec) &&
        (differed.includes(spec) ||
          union(
            stringsOf(spec.format['indexes']),
            recordIndexes(recordOf(spec))
          ).some((index) => differedProviders.has(index)))
    )
    // 記録の違うプラグインのうち、古い版か無くなった type の operation、または同じ版のまま body のスキーマが変わった type の operation がログにあるもの
    for (const spec of differed) {
      if (spec.owner.kind !== 'plugin') {
        continue
      }
      const currentBodies = spec.format['bodies'] ?? {}
      const recordedBodies = recordBodies(recordOf(spec))
      const versions = versionsOf(currentBodies)
      const removed = [...versionsOf(recordedBodies).keys()].filter(
        (type) => !versions.has(type)
      )
      // 同じ版で body が違う type は、今の版の operation も古いとみなす (作り直しの replay で今のスキーマに合わない)
      for (const type of sameVersionChangedTypes(
        recordedBodies,
        currentBodies
      )) {
        versions.set(type, (versions.get(type) ?? 0) + 1)
      }
      if (
        await options.log.hasStaleOperations(tx, spec.owner.name, {
          versions,
          removed,
        })
      ) {
        changed.push(spec.owner)
      }
    }

    // 3. 止める違いが 1 つでもあれば、何も作らない (トランザクションごと取り消す)
    const [first] = changed.toSorted(compareOwners)
    if (first !== undefined) {
      throw new FormatChangedError(first)
    }

    // 4. 記録の無い持ち主の表を作って記録し、記録の違う提供者を作り直し、作り直すプラグインの作り直しを始める
    for (const spec of missing) {
      await spec.create(tx)
      await saveRecord(tx, spec.owner, spec.format)
    }
    for (const spec of differed) {
      if (spec.owner.kind === 'index') {
        await dropTables(
          tx,
          union(recordTables(recordOf(spec)), keysOf(spec.format['tables']))
        )
        await spec.create(tx)
        await saveRecord(tx, spec.owner, spec.format)
      }
    }
    const providers = new Map(
      all.flatMap((spec) =>
        spec.owner.kind === 'index' ? [[spec.owner.name, spec] as const] : []
      )
    )
    for (const spec of rebuilt) {
      await beginPluginRebuild(tx, spec, recordOf(spec), providers)
    }
    return { rebuilding: rebuilt.map(({ owner }) => owner.name) }
  })
}
