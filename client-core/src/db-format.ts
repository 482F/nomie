import type { Json } from '@my/util/json/index.ts'
import type { SqlStore } from '@my/util/sql-store/interface.ts'
import { formatsOwner, tableFormatsTableDef } from './internal-tables.ts'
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
 * - `terminal`: 端末 DB の表
 */
export type FormatOwnerKind =
  | 'formats'
  | 'log'
  | 'identity'
  | 'plugin'
  | 'index'
  | 'terminal'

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
 * - `createIfEmpty`: 表が 1 つも無ければ `create`、あれば `open` (端末 DB。初めての起動と端末 DB を失ったことを区別しない)
 * - `loaded`: プラグインと索引の提供者の照合。同じ DB の内部の持ち主の照合が先に済んでいること (記録の表を作らず、無ければ例外を投げる)
 */
export type ReconcileRoute = DbOpenMode | 'createIfEmpty' | 'loaded'

/**
 * DB の形式の記録を、照合する持ち主の今の形式と照合し、違いが無ければ記録の無い持ち主の表を作って記録する。すべて 1 つのトランザクションで行う。
 *
 * 1. 記録の表の有無と、記録の表自身の記録を確かめる (どの経路も最初に行う)。
 *    記録の表が無ければ、`create` は作って記録の表自身を記録し、`open` は表が 1 つも無ければ `DbMissingError`、ほかの表があれば記録の表自身の `FormatChangedError` を投げる。
 *    `loaded` は例外を投げる
 * 2. 照合する持ち主の記録をすべて読んで比べる。違いとするのは、記録が今の形式と等しくない持ち主、`create` でない経路で記録の無い内部の持ち主、
 *    `loaded` で、記録にあって照合する持ち主にも `known` にも無いプラグインと提供者 (持ち主が減った)、
 *    `loaded` で記録の無いプラグインのうち、`hasOperations` が真のもの (記録の無い持ち主のデータは、ログにまだ無い operation からしか生じない前提の検査)
 * 3. 違いが 1 つでもあれば、何も作らずに、違った持ち主のうち種類と名前の順で最初のものの `FormatChangedError` を投げる
 * 4. 無ければ、記録の無い持ち主の表を、渡した順に作って記録する
 *
 * トランザクションは接続全体にかかるので、ほかの文と重ならない時点 (開く途中で、公開面を出す前) にだけ呼ぶ。この約束を守る仕組みは無い
 *
 * @param options.known `loaded` で、照合する持ち主のほかに、それまでに読み込んだ持ち主 (減ったと見なさない)
 * @param options.hasOperations `loaded` で、照合のトランザクションの store とプラグインの名前を受け取り、ログにそのプラグインの operation があるかを返す
 */
export async function reconcileFormats(
  store: SqlStore,
  owners: readonly OwnerFormat[],
  options:
    | { route: DbOpenMode | 'createIfEmpty' }
    | {
        route: 'loaded'
        known: readonly FormatOwner[]
        hasOperations: (store: SqlStore, plugin: string) => Promise<boolean>
      }
): Promise<void> {
  await store.transaction(async (tx) => {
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
    for (const spec of compared) {
      const record = records.get(ownerKey(spec.owner))
      if (record !== undefined) {
        if (!isSameJson(record.format, spec.format)) {
          changed.push(spec.owner)
        }
      } else if (isInternal(spec.owner) && route !== 'create') {
        changed.push(spec.owner)
      } else {
        missing.push(spec)
      }
    }
    if (options.route === 'loaded') {
      const expected = new Set(
        [...compared.map(({ owner }) => owner), ...options.known].map(ownerKey)
      )
      for (const record of records.values()) {
        if (!isInternal(record) && !expected.has(ownerKey(record))) {
          changed.push({ kind: record.kind, name: record.name })
        }
      }
      for (const { owner } of missing) {
        if (
          owner.kind === 'plugin' &&
          (await options.hasOperations(tx, owner.name))
        ) {
          changed.push(owner)
        }
      }
    }

    // 3. 違いが 1 つでもあれば、何も作らない (トランザクションごと取り消す)
    const [first] = changed.toSorted(compareOwners)
    if (first !== undefined) {
      throw new FormatChangedError(first)
    }

    // 4. 記録の無い持ち主の表を作って記録する
    for (const spec of missing) {
      await spec.create(tx)
      await formats.saveAll([{ ...spec.owner, format: spec.format }])
    }
  })
}
