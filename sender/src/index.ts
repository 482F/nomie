// 送り手の実行の部品 (change sender の design の Decision 6、spec sender-runtime の「送り手の実行の部品」)。
// Node だけで動く。ワークスペースのデータを読まず、operation を作る関数も呼ばない。
// 送ってよいと宣言された type の body を、プラグインの body のスキーマで確かめて operation にし、pinipi の投函口に投函する
import { existsSync } from 'node:fs'
import * as di from '@my/util/di/injectable.ts'
import { uuidv7 } from '@my/util/id/uuidv7.ts'
import { findMismatch, formatSchemaPath } from '@my/util/json/schema.ts'
import type { Json } from '@my/util/json/index.ts'
import {
  sqlStoreI,
  type SqlConnection,
  type SqlStore,
} from '@my/util/sql-store/interface.ts'
import { createNodeSqliteStore } from '@my/util/sql-store/node-sqlite.ts'
import {
  createDropClient,
  type SealedDrop,
} from '@pinipi/client/drop-client.ts'
import { reconcileFormats } from '@nomie/client-core/db-format.ts'
import {
  internalOwners,
  senderConfigTableDef,
  senderOutboxTableDef,
  senderSeqTableDef,
} from '@nomie/client-core/internal-tables.ts'
import { createDropBody, senderMaxSeq } from '@nomie/client-core/drop-body.ts'
import { createQueue } from '@nomie/client-core/queue.ts'
import {
  decodeSenderCredential,
  type SenderAllowedType,
} from '@nomie/client-core/sender-credential.ts'
import type { StampedOperation } from '@nomie/client-core/core-format.ts'
import type { PluginDefinition } from '@nomie/client-core/plugin/type.ts'

/** 送り手が取り消された (投函口が `unknownDropper` を返した)。登録し直して、資格を配り直す */
export class SenderRevokedError extends Error {
  override name = 'SenderRevokedError'
  constructor() {
    super(
      'The relay server does not know this sender. It may have been revoked, or the workspace password may have been changed.'
    )
  }
}

/** 封をすると 1 件の投函の上限を超える。何も送らず、seq も振らない */
export class SendTooLargeError extends Error {
  override name = 'SendTooLargeError'
  constructor() {
    super('The items are too large for one drop.')
  }
}

/** 送る 1 件。`type` は資格の `allowed` にあり、渡した定義が送ってよいと宣言した type */
export type SendItem = { plugin: string; type: string; body: Json }

/** 投函の結果。`pending` は未送の列に残っている投函の数 (つながらない・量の上限のとき、次の `send` か `flush` で送り直す) */
export type SendResult = { pending: number }

export type Sender = {
  /** 1 回の `send` を 1 件の投函にする。`items` は 1 つのプラグインのものに限る */
  send(items: SendItem[]): Promise<SendResult>
  /** 未送の列を古い順に送る */
  flush(): Promise<SendResult>
  /** 送り手の DB の中継サーバの URL を書き換える (サーバの DB を写して移したとき) */
  setServerUrl(url: string): Promise<void>
  close(): Promise<void>
}

/** 開いた接続を DI のスコープの外で使う store にする */
function openSqlStore(connection: SqlConnection): Promise<SqlStore> {
  const init = sqlStoreI.register({
    createInternal({}, c: SqlConnection) {
      return c
    },
  })
  return new Promise((resolve, reject) =>
    di
      .main(
        {
          dependencies: { sqlStore: sqlStoreI },
          init(scope) {
            scope.init(init, connection)
          },
        },
        ({ sqlStore }) => resolve(sqlStore)
      )
      .catch(reject)
  )
}

async function openDb(dbPath: string, route: 'create' | 'open') {
  const connection = createNodeSqliteStore(dbPath)
  try {
    const store = await openSqlStore(connection)
    // 送り手の DB の形式を記録で照合する。形が違えば開かない (移し替えを書くか、登録し直す)
    await reconcileFormats(store, internalOwners.sender, { route })
    return { store, connection }
  } catch (error) {
    await connection.close()
    throw error
  }
}

/**
 * 送り手の DB を作り、資格を取り込む。DB が既にあれば失敗する。
 * 資格は署名の秘密鍵を含むので、取り込んだあとは安全に捨てる (DB を失ったら、登録し直す)
 */
export async function initSender(options: {
  credential: string
  dbPath: string
}): Promise<void> {
  const credential = decodeSenderCredential(options.credential)
  if (existsSync(options.dbPath)) {
    throw new Error(`The sender database already exists: ${options.dbPath}`)
  }
  const { store, connection } = await openDb(options.dbPath, 'create')
  try {
    await store.table(senderConfigTableDef).saveAll([
      {
        slot: 1,
        url: credential.url,
        dropper: credential.dropper,
        actor: credential.actor,
        handle: credential.handle,
        allowed: credential.allowed,
      },
    ])
  } finally {
    await connection.close()
  }
}

function key({ plugin, type }: SenderAllowedType) {
  return JSON.stringify([plugin, type])
}

/**
 * 送り手の DB を開く。無ければ失敗する (資格を取り込み直す口は無い)。
 * `plugins` は、送る type を宣言したプラグインの定義 (body のスキーマで確かめ、版を付ける)
 */
export async function openSender(options: {
  dbPath: string
  plugins: { readonly [name in string]: PluginDefinition<any> }
  /** 物理接続に使う WebSocket の実装 (省略すると大域の WebSocket) */
  WebSocketImpl?: typeof WebSocket
}): Promise<Sender> {
  if (!existsSync(options.dbPath)) {
    throw new Error(
      `The sender database does not exist: ${options.dbPath}. Register the sender again.`
    )
  }
  const { store, connection } = await openDb(options.dbPath, 'open')
  const config = (
    await store.table(senderConfigTableDef).select`WHERE slot = 1`
  )[0]
  if (!config) {
    await connection.close()
    throw new Error('The sender database has no configuration.')
  }
  const allowed = new Set(config.allowed.map(key))
  let url = config.url
  let client = createDropClient(url, config.dropper, {
    WebSocketImpl: options.WebSocketImpl,
  })
  let closed = false
  // 公開の口は 1 本の列に通す (トランザクションは接続全体にかかり、走っている間に 2 つ目を始められない)
  const enqueue = createQueue()

  function assertOpen() {
    if (closed) {
      throw new Error('The sender is closed.')
    }
  }

  /** items を確かめ、プラグインの名前と、type ごとの版を返す */
  function check(items: SendItem[]) {
    const plugin = items[0]?.plugin
    if (plugin === undefined) {
      throw new Error('There are no items to send.')
    }
    const def = Object.hasOwn(options.plugins, plugin)
      ? options.plugins[plugin]
      : undefined
    return items.map((item) => {
      if (item.plugin !== plugin) {
        throw new Error('One send can only carry items of one plugin.')
      }
      if (!allowed.has(key(item))) {
        throw new Error(
          `${item.plugin}.${item.type} is not allowed for this sender.`
        )
      }
      if (!def || !def.sendable.includes(item.type)) {
        throw new Error(
          `${item.plugin}.${item.type} is not declared as sendable by the given plugin definitions.`
        )
      }
      const entry = def.schema[item.type]
      if (!entry) {
        throw new Error(`${item.plugin} has no type ${item.type}.`)
      }
      const mismatch = findMismatch(entry.body, item.body)
      if (mismatch) {
        throw new Error(
          `invalid body of ${item.plugin}.${item.type} at ${formatSchemaPath(mismatch.path)}: expected ${mismatch.expected}`
        )
      }
      return { ...item, version: entry.version }
    })
  }

  /** 未送の列を古い順に送る。つながらない・量の上限なら残して止める */
  async function flushOutbox(): Promise<SendResult> {
    const outbox = store.table(senderOutboxTableDef)
    for (const row of await outbox.select`ORDER BY id`) {
      let result: Awaited<ReturnType<typeof client.send>>
      try {
        result = await client.send(row.sealed as SealedDrop)
      } catch {
        // 届いたか分からない。同じ投函 ID で送り直す
        break
      }
      if (result === 'stored' || result === 'duplicate') {
        await outbox.delete`WHERE id = ${row.id}`
        continue
      }
      if (result === 'unknownDropper') {
        throw new SenderRevokedError()
      }
      if (result === 'quotaExceeded') {
        break
      }
      // 1 件の上限は通信の形式の定数なので、封をした時点で確かめてある
      throw new Error(`The relay server responded to the drop with ${result}.`)
    }
    const [{ count } = { count: 0 }] = await store.sql`
      SELECT COUNT(*) AS count FROM sender_outbox
    `.fetch<{ count: number }>()
    return { pending: Number(count) }
  }

  return {
    send: (items) =>
      enqueue(async () => {
        assertOpen()
        const checked = check(items)
        const plugin = checked[0]!.plugin
        await store.transaction(async (tx) => {
          const [current] = await tx.table(senderSeqTableDef)
            .select`WHERE plugin = ${plugin}`
          const firstSeq = current?.nextSeq ?? 1
          if (senderMaxSeq < firstSeq + checked.length - 1) {
            throw new Error('The seq of this sender has reached its limit.')
          }
          const operations: StampedOperation[] = checked.map((item, i) => ({
            id: uuidv7(),
            plugin,
            actor: config.actor,
            seq: firstSeq + i,
            // 送り手の lamport は seq と等しくする (取り込む端末が確かめる)
            lamport: firstSeq + i,
            type: item.type,
            version: item.version,
            user: config.handle,
            body: item.body as StampedOperation['body'],
          }))
          const dropId = crypto.randomUUID()
          const sealed = await client.seal({
            dropId,
            body: createDropBody(plugin, operations) as unknown as Json,
          })
          if (sealed === 'tooLarge') {
            // 投げてトランザクションを取り消す (seq を振らない)
            throw new SendTooLargeError()
          }
          await tx.sql`
            INSERT INTO sender_outbox (drop_id, sealed)
            VALUES (${dropId}, ${JSON.stringify(sealed)})
          `.execute()
          await tx
            .table(senderSeqTableDef)
            .saveAll([{ plugin, nextSeq: firstSeq + checked.length }])
        })
        return await flushOutbox()
      }),
    flush: () =>
      enqueue(async () => {
        assertOpen()
        return await flushOutbox()
      }),
    setServerUrl: (next) =>
      enqueue(async () => {
        assertOpen()
        await store.sql`UPDATE sender_config SET url = ${next} WHERE slot = 1`.execute()
        url = next
        client = createDropClient(url, config.dropper, {
          WebSocketImpl: options.WebSocketImpl,
        })
      }),
    close: () =>
      enqueue(async () => {
        if (closed) {
          return
        }
        closed = true
        await connection.close()
      }),
  }
}
