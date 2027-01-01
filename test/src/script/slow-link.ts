/**
 * 遅い回線で、中身 (blob) を取り寄せている間に、接続が切れず、投稿が待たされないかを測る台。
 * 中継サーバを別のプロセスで立て、受け取る端末とサーバの間に、両方向の速さを絞った TCP の中継を挟む。
 * 同じサーバのいくつかのワークスペースで同時に大きい中身を取らせ、その間に相手の端末から投稿し、受け取る端末に届くまでの時間を測る。
 * 取り寄せの並べ方 (`client-core/src/blob/blob-device.ts`) か、かたまりの大きさを変えるときに回す。
 *
 * 使い方 (nomie のルートで):
 *   node test/src/script/slow-link.ts                      # 1 Mbps、ワークスペース 3 つ、60 秒
 *   node test/src/script/slow-link.ts --mbps 0.5 --workspaces 1 --seconds 120
 *
 * 切れるか、届くまでの時間の中央値が 3 秒を超えたら、終了コード 1
 */
import { spawn } from 'node:child_process'
import { createConnection, createServer, type Socket } from 'node:net'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { messagePluginDef } from '@nomie/client-core/plugin/builtin/message/index.ts'
import { filePluginDef } from '../helper/blob-plugin.ts'
import { setupFileTerminal } from '../helper/terminal.ts'

const { values: args } = parseArgs({
  options: {
    mbps: { type: 'string', default: '1' },
    workspaces: { type: 'string', default: '3' },
    seconds: { type: 'string', default: '60' },
  },
})
const bytesPerSecond = (Number(args.mbps) * 1_000_000) / 8
const seconds = Number(args.seconds)
const defs = { file: filePluginDef, message: messagePluginDef }

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function canConnect(port: number) {
  return new Promise<boolean>((resolve) => {
    const socket = createConnection({ host: 'localhost', port })
    socket.once('connect', () => {
      socket.destroy()
      resolve(true)
    })
    socket.once('error', () => resolve(false))
  })
}

/** 中継サーバ (データはメモリだけ)。hash は pass を salt / 2 回 / SHA-512 でハッシュ化した値 (test/src/helper/c2c.ts と同じ) */
async function startRelay(port: number) {
  const main = fileURLToPath(
    new URL('../../../../pinipi/server/src/main.ts', import.meta.url)
  )
  const child = spawn(process.execPath, [main], {
    env: {
      ...process.env,
      SERVER_HOST: 'localhost',
      SERVER_PORT: String(port),
      SERVER_HTTPS_ENABLED: '',
      SQLITE_PATH: ':memory:',
      SERVER_PASS_HASH_VALUE:
        'bfb2331151d805c5e7e7d737670239d74815fa655ccfb60a9bd1d8e66bdd39ea80045e3801f7ef494e1b990ee7426f52e32e5b354c7c1da649ccd81de15114df',
      SERVER_PASS_SALT: 'salt',
      SERVER_PASS_STRETCHING_NUM: '2',
      SERVER_PASS_HASH_ALGORITHM: 'SHA-512',
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  })
  while (!(await canConnect(port))) {
    await sleep(100)
  }
  return () => child.kill()
}

/** 両方向の速さを絞る TCP の中継。読む側を止めるので、送る側のバッファには TCP の窓の分しか溜まらない */
function startSlowProxy(port: number, targetPort: number) {
  async function pump(from: Socket, to: Socket) {
    for await (const data of from) {
      const bytes = data as Buffer
      for (let i = 0; i < bytes.length; i += 4096) {
        const part = bytes.subarray(i, i + 4096)
        to.write(part)
        await sleep((part.length / bytesPerSecond) * 1000)
      }
    }
    to.end()
  }
  const server = createServer((client) => {
    const target = createConnection({ host: 'localhost', port: targetPort })
    for (const [from, to] of [
      [client, target],
      [target, client],
    ] as const) {
      from.on('error', () => to.destroy())
      pump(from, to).catch(() => to.destroy())
    }
  })
  return new Promise<void>((resolve) =>
    server.listen(port, 'localhost', () => resolve())
  )
}

const relayPort = 48_791
const proxyPort = 48_792
const stopRelay = await startRelay(relayPort)
await startSlowProxy(proxyPort, relayPort)

const plugins = Object.values(defs)
const sender = await setupFileTerminal({ plugins })
const receiver = await setupFileTerminal({ plugins })
let disconnected = 0
const pairs = await Promise.all(
  Array.from({ length: Number(args.workspaces) }, async (_, i) => {
    const workspace = { name: crypto.randomUUID(), pass: crypto.randomUUID() }
    const settings = (port: number) => ({
      server: { url: `ws://localhost:${port}`, pass: 'pass' },
      workspace,
    })
    await sender.terminal.createWorkspaceOnServer(settings(relayPort))
    const from = await sender.terminal.open(settings(relayPort), defs)
    const content = new Uint8Array(
      Buffer.alloc((bytesPerSecond * seconds * 2) | 0, `${i} content `)
    )
    const { blob, size } = await from.handle.blobs.import(new Blob([content]))
    await from.plugins.file.operator.save('f', 'f', [
      { blob, mediaType: 'video/mp4', size },
    ])
    const to = await receiver.terminal.open(settings(proxyPort), defs)
    while (to.handle.getConnection().status !== 'connected') {
      await sleep(50)
    }
    to.handle.addEventListener('connectionChanged', () => {
      if (to.handle.getConnection().status !== 'connected') {
        disconnected++
      }
    })
    return { from, to, blob }
  })
)

const received = async () => {
  const progress = await Promise.all(
    pairs.map(({ to }) => to.handle.blobs.progress({ wanted: 'testFile' }))
  )
  return progress.reduce((sum, { stored }) => sum + stored.bytes, 0)
}
while ((await received()) <= 0) {
  await sleep(100)
}

const start = Date.now()
const waits: number[] = []
while (Date.now() - start < seconds * 1000) {
  const { from, to } = pairs[waits.length % pairs.length]!
  const text = `message ${waits.length}`
  const postedAt = Date.now()
  await from.plugins.message.operator.post(text, [], null)
  while (
    (await to.plugins.message.core.getTimeline({ limit: 1 }))[0]?.text !== text
  ) {
    await sleep(20)
  }
  waits.push(Date.now() - postedAt)
  await sleep(300)
}
const bytes = await received()
waits.sort((a, b) => a - b)
const median = waits[waits.length >> 1]!
console.log(
  `${args.mbps} Mbps、ワークスペース ${pairs.length} つ、${seconds} 秒: 切断 ${disconnected} 回、取れた量 ${Math.round(bytes / 1024)} KiB`
)
console.log(
  `投稿が届くまで (${waits.length} 件): 中央値 ${median} ms、最大 ${waits.at(-1)} ms`
)
const failed = 0 < disconnected || 3000 < median
await Promise.all([sender.dispose(), receiver.dispose()])
stopRelay()
process.exit(failed ? 1 : 0)
