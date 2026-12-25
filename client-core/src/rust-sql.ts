/**
 * Rust の DB (sqlcipher) の実行役 (change tauri-data-folder の design の Decision 2)。
 * 値は印を付けて送る: 整数は `{"$int": "<10 進>"}`、実数は `{"$real": <数 | "Infinity" | "-Infinity" | "NaN">}`、
 * `Uint8Array` は `{"$bytes": "<base64>"}`、文字列と null はそのまま。結果の行も同じ形で受け取り、ほかの実装と同じ値に戻す
 * (整数は安全な範囲なら number、外なら bigint)。変換はここと Rust の `db.rs` の 1 か所ずつに置く。
 *
 * 送る手段 (Tauri の invoke か、テストの標準入出力) は `RustSqlTransport` で受け取る。
 * Tauri の非同期のコマンドは、待たずに続けて呼ぶと Rust に着く順が入れ替わるので、前の文の決着を待ってから次を送る
 */
import {
  createSqlConnection,
  type SqlConnection,
  type SqlValue,
} from '@my/util/sql-store/interface.ts'

export type RustSqlTransport = {
  all(
    connection: number,
    sql: string,
    values: unknown[],
    requireTransaction: boolean
  ): Promise<unknown[]>
  run(
    connection: number,
    sql: string,
    values: unknown[],
    requireTransaction: boolean
  ): Promise<void>
  close(connection: number): Promise<void>
}

function toBase64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(s)
}

function fromBase64(text: string): Uint8Array {
  const s = atob(text)
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) {
    out[i] = s.charCodeAt(i)
  }
  return out
}

/** 文に渡す値を、印を付けた形にする。文字列は対になっていないサロゲートを置き換える (Rust の JSON が断るため。node:sqlite と同じ形) */
export function encodeSqlValue(value: SqlValue): unknown {
  if (typeof value === 'bigint') {
    return { $int: value.toString() }
  }
  if (typeof value === 'number') {
    return {
      $real: Number.isFinite(value)
        ? value
        : Number.isNaN(value)
          ? 'NaN'
          : value > 0
            ? 'Infinity'
            : '-Infinity',
    }
  }
  if (typeof value === 'string') {
    return value.toWellFormed()
  }
  if (value instanceof Uint8Array) {
    return { $bytes: toBase64(value) }
  }
  return null
}

/** 結果の値を戻す */
export function decodeSqlValue(value: unknown): unknown {
  if (value === null || typeof value === 'string') {
    return value
  }
  if (typeof value === 'object') {
    if ('$int' in value && typeof value.$int === 'string') {
      const n = BigInt(value.$int)
      return n >= BigInt(Number.MIN_SAFE_INTEGER) &&
        n <= BigInt(Number.MAX_SAFE_INTEGER)
        ? Number(n)
        : n
    }
    if ('$real' in value) {
      const r = value.$real
      return typeof r === 'number'
        ? r
        : r === 'Infinity'
          ? Infinity
          : r === '-Infinity'
            ? -Infinity
            : NaN
    }
    if ('$bytes' in value && typeof value.$bytes === 'string') {
      return fromBase64(value.$bytes)
    }
  }
  throw new Error('an unknown value from the Rust database')
}

function decodeRows(rows: unknown[]): { [column in string]: unknown }[] {
  return rows.map((row) =>
    Object.fromEntries(
      Object.entries(row as object).map(([k, v]) => [k, decodeSqlValue(v)])
    )
  )
}

/**
 * 開いた (か、開いている途中の) Rust の接続を、tsutil の接続にする。
 * `opening` が決着するまで文を送らない (同期的に接続を返す呼び手のため)。
 * `beforeCall` は文を送る直前に、その文を受け取って待つ関数 (テスト)
 */
export function createRustSqlConnection(
  transport: RustSqlTransport,
  opening: Promise<number> | number,
  { beforeCall }: { beforeCall?: (sql: string) => Promise<void> } = {}
): SqlConnection {
  const id = Promise.resolve(opening)
  /** 前の文の決着を待ってから次を送る */
  let previous: Promise<unknown> = id.catch(() => undefined)
  function inCallOrder<T>(
    sql: string,
    execute: (connection: number) => Promise<T>
  ) {
    const result = previous
      .then(() => id)
      .then(async (c) => {
        await beforeCall?.(sql)
        return execute(c)
      })
    previous = Promise.allSettled([result])
    return result
  }
  return createSqlConnection({
    all(sql, values, { requireTransaction }) {
      return inCallOrder(sql, async (c) =>
        decodeRows(
          await transport.all(
            c,
            sql,
            values.map(encodeSqlValue),
            requireTransaction
          )
        )
      )
    },
    run(sql, values, { requireTransaction }) {
      return inCallOrder(sql, (c) =>
        transport.run(c, sql, values.map(encodeSqlValue), requireTransaction)
      )
    },
    async close() {
      await previous
      const c = await id.catch(() => null)
      if (c !== null) {
        await transport.close(c)
      }
    },
  })
}
