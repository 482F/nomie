import {
  deleteSqliteWasmOpfs,
  hasSqliteWasmOpfs,
  openSqliteWasm,
  SqliteWasmAlreadyExistsError,
  SqliteWasmNotFoundError,
} from '@my/util/sql-store/sqlite-wasm.ts'
import { TerminalClosedError } from '@nomie/client-core/errors.ts'
import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import { serveTerminal } from '@nomie/client-core/terminal-channel/serve.ts'
import {
  createTerminal,
  type TerminalHandle,
  type TerminalStorage,
} from '@nomie/client-core/terminal.ts'

/*
 * 本体の Worker の入口。ページ (`terminal.ts`) が `new Worker` で作る。
 * 本体 (端末の層・境の本体の側・保存先の口) を組み立てるのはこのファイルだけで、このファイルはどこからも import されず、
 * client-web の module を import しない (eslint と tsconfig.host.json が守る)。
 *
 * ページとの約束 (ページの側は `terminal.ts`):
 * - ページは、通り道 (MessagePort) をそのまま message として渡す (transfer する)。用意の前でもつなげる
 * - このファイルは、一番外のコードの最後の文で `'started'` を送る。それより前の失敗は、ページの Worker の `error` になる
 */

/** origin で 1 つの本体のロックの名前 (保存されないが、変えるときは古い版と新しい版で同じ名前を使う期間を置く) */
const hostLockName = 'nomie:host'

/** 引き継がれたら、開く処理の待ちを `TerminalClosedError` で取り下げる */
const abort = new AbortController()

/*
 * 保存先 (OPFS) の置き場所の規則。ここの 1 か所にだけ書く。端末 DB には actorId だけを保存する。
 * 名前は OPFS に残るので、変えると今の登録が見えなくなる
 */
const terminalDirectory = '/nomie/terminal'
const workspacesDirectory = '/nomie/workspaces'
const workspaceDirectory = (actorId: string) =>
  `${workspacesDirectory}/${actorId}`
/** 中身の DB は、ワークスペース DB のディレクトリの下に置く (1 ワークスペース = 1 ディレクトリ) */
const blobsDirectory = (actorId: string) =>
  `${workspaceDirectory(actorId)}/blobs`
/** 予備の場所のファイル (端末に 1 つ。保存領域が尽きたときに消して、中身を消す文を書けるようにする) */
const reserveFile = { directory: 'nomie', name: 'reserve' } as const
const reserveBytes = 32 * 1024 ** 2

/** 前の本体 (引き継ぐ前のタブ) が DB を閉じるまで待ち、引き継がれたら待ちを取り下げる */
const waitUnlessTakenOver = { ifOpen: 'wait', signal: abort.signal } as const

/**
 * DB を開き、無ければ作る。作るときに別の本体が先に作っていれば (2 つのタブがほぼ同時に開いた)、それを開く。
 * 3 回目の失敗はそのまま投げる (端末 DB はどこからも消さず、中身の DB は開いていないときにだけ消すので、作れなかった後の「開く」は「無い」にならない)
 */
async function openOrCreate(
  directory: string,
  options: typeof waitUnlessTakenOver | { ifOpen: 'wait' }
) {
  const target = { type: 'opfs', directory } as const
  try {
    return await openSqliteWasm({ ...target, mode: 'open' }, options)
  } catch (e) {
    if (!(e instanceof SqliteWasmNotFoundError)) {
      throw e
    }
  }
  try {
    return await openSqliteWasm({ ...target, mode: 'create' }, options)
  } catch (e) {
    if (!(e instanceof SqliteWasmAlreadyExistsError)) {
      throw e
    }
  }
  return openSqliteWasm({ ...target, mode: 'open' }, options)
}

/** 予備の場所のファイルを置くディレクトリ */
async function reserveDirectory() {
  const root = await navigator.storage.getDirectory()
  return root.getDirectoryHandle(reserveFile.directory, { create: true })
}

function isNotFound(e: unknown) {
  return e instanceof DOMException && e.name === 'NotFoundError'
}

async function releaseReserve() {
  await (await reserveDirectory())
    .removeEntry(reserveFile.name)
    .catch((e: unknown) => {
      if (!isNotFound(e)) {
        throw e
      }
    })
}

/** 予備の場所を取る。大きさだけを決めると場所を取らないことがあるので、中身を書く。途中で足りなくなったら、書いた分を消す */
async function reserve() {
  const directory = await reserveDirectory()
  const file = await directory.getFileHandle(reserveFile.name, { create: true })
  const access = await file.createSyncAccessHandle()
  try {
    const block = new Uint8Array(1024 ** 2)
    for (let at = access.getSize(); at < reserveBytes; ) {
      const written = access.write(
        block.subarray(0, Math.min(block.length, reserveBytes - at)),
        { at }
      )
      if (written <= 0) {
        throw new Error('no space for the reserve file')
      }
      at += written
    }
    access.flush()
  } catch (e) {
    access.close()
    await releaseReserve()
    throw e
  }
  access.close()
}

/** 保存領域の空きの見込み。ブラウザの答える上限は実際のディスクの空きと違うことがある (そのときは書き込みの失敗で分かる) */
async function freeBytes() {
  const { quota, usage } = await navigator.storage.estimate()
  return quota === undefined || usage === undefined ? null : quota - usage
}

/** ワークスペース DB の無いディレクトリに残った中身の DB を消す */
async function deleteOrphanBlobDbs() {
  let directory = await navigator.storage.getDirectory()
  try {
    for (const name of workspacesDirectory.split('/').slice(1)) {
      directory = await directory.getDirectoryHandle(name)
    }
  } catch (e) {
    if (isNotFound(e)) {
      return
    }
    throw e
  }
  const actorIds: string[] = []
  for await (const name of directory.keys()) {
    actorIds.push(name)
  }
  for (const actorId of actorIds) {
    if (
      !(await hasSqliteWasmOpfs(workspaceDirectory(actorId))) &&
      (await hasSqliteWasmOpfs(blobsDirectory(actorId)))
    ) {
      await deleteSqliteWasmOpfs(blobsDirectory(actorId), waitUnlessTakenOver)
      // 空になったワークスペースのディレクトリも消す
      await deleteSqliteWasmOpfs(
        workspaceDirectory(actorId),
        waitUnlessTakenOver
      )
    }
  }
}

/*
 * 消す処理は、閉じた直後に呼ばれる。接続を持つ DB の Worker が失われた後の close はロックが手放される前に解決するので、待ってから消す。
 * 引き継がれても取り下げない: 登録だけが消えて、誰も指さない DB が残るため (この本体が持っていたロックなので、長くは待たない)
 */
const deleteBlobDb = (actorId: string) =>
  deleteSqliteWasmOpfs(blobsDirectory(actorId), { ifOpen: 'wait' })

/** 保存先の口 (OPFS の上の sqlite-wasm。DB ごとに、この Worker の中に入れ子の Worker を作る) */
const opfsStorage: TerminalStorage = {
  openTerminalDb: () => openOrCreate(terminalDirectory, waitUnlessTakenOver),
  // 新しい actorId のディレクトリなので待つことは無い。中止の signal は渡さない
  // (ロックを取った後に中止が届くと、DB のファイルを作り終えてから失敗し、誰も指さない空の DB が残る)
  createWorkspaceDb: (actorId) =>
    openSqliteWasm(
      { type: 'opfs', directory: workspaceDirectory(actorId), mode: 'create' },
      { ifOpen: 'wait' }
    ),
  async openWorkspaceDb(actorId) {
    try {
      return await openSqliteWasm(
        { type: 'opfs', directory: workspaceDirectory(actorId), mode: 'open' },
        waitUnlessTakenOver
      )
    } catch (e) {
      if (e instanceof SqliteWasmNotFoundError) {
        return null
      }
      throw e
    }
  },
  deleteWorkspaceDb: (actorId) =>
    deleteSqliteWasmOpfs(workspaceDirectory(actorId), { ifOpen: 'wait' }),
  // 引き継がれても取り下げない: 捨てて作り直す途中なら、消した後に開けないと、プラグインの端末固有の値を書き戻せない
  // (ワークスペース DB を開いた後に開くので、前の本体はもう持っていない。長くは待たない)
  openBlobDb: (actorId) =>
    openOrCreate(blobsDirectory(actorId), { ifOpen: 'wait' }),
  deleteBlobDb,
  deleteOrphanBlobDbs,
  freeBytes,
  reserve,
  releaseReserve,
}

/** 失敗の知らせをコンソールに出す (接続の失敗は、開いたワークスペースが出す) */
function reportFailures(handle: TerminalHandle) {
  handle.addEventListener('broken', ({ detail }) => {
    console.error('failed to consume the received operation', detail)
  })
  handle.addEventListener('syncFailed', ({ detail }) => {
    console.warn('failed to communicate with the ally', detail)
  })
  handle.addEventListener('incompatibleAlly', ({ detail }) => {
    console.warn('the ally has an incompatible core format', detail)
  })
}

/** 本体の端末の層を用意する。用意で開いた項目と、後で開いた項目の両方に、失敗の知らせのリスナを足す */
async function setupHost() {
  const terminal = await createTerminal({
    plugins: Object.values(builtinPluginDefs),
    storage: opfsStorage,
    // 開発時だけ、プラグインの読む範囲を検査する
    checkReadScope: import.meta.env.DEV,
    // ブラウザには、従量制の回線かを確かに知る手段が無い
    metering: 'unknown',
  })
  for (const entry of terminal.list()) {
    if (entry.status === 'opened') {
      reportFailures(entry.handle)
    }
  }
  terminal.addEventListener('changed', ({ detail }) => {
    const handle = detail.type === 'added' ? terminal.get(detail.id) : undefined
    if (handle) {
      reportFailures(handle)
    }
  })
  return terminal
}

/**
 * 本体のロックを `steal` で取ってから端末の層を用意する (前のタブが凍結されていても本体のロックで止まらない。止まるのは DB のロックの待ちだけ)。
 * ロックを取る前に引き継がれたら、`TerminalClosedError` で reject する
 */
const setup = new Promise<void>((resolve, reject) => {
  navigator.locks
    .request(hostLockName, { steal: true }, () => {
      resolve()
      // 引き継がれるまで持つ
      return new Promise<never>(() => {})
    })
    // 本体のロックの要求が reject するのは、後から開いたタブの本体に引き継がれた (steal された) ときだけ
    .catch(() => {
      reject(new TerminalClosedError())
      void stepDown()
    })
}).then(setupHost)

// 用意の結果 (失敗と、引き継がれたことを含む) は、境の本体の側がつないだ通り道に知らせる
const served = serveTerminal(setup)

/**
 * 引き継がれた本体を終える: 開く処理の待ちを取り下げ、用意が resolve していれば端末の層を閉じ、
 * 閉じる処理が決着したら (成否によらず) 境の本体の側を終えて (受けた要求に応答し、最後の知らせを送る)、Worker を終える。
 * Worker が終わると入れ子の DB の Worker も終わるので、閉じる処理が失敗しても DB のロックは手放される
 */
async function stepDown() {
  console.info('the host was taken over by another tab')
  abort.abort(new TerminalClosedError())
  try {
    const terminal = await setup.catch(() => undefined)
    await terminal?.close()
  } catch (e) {
    console.error('failed to close the terminal after being taken over', e)
  }
  await served.end()
  self.close()
}

self.addEventListener('message', ({ data }: MessageEvent) => {
  if (data instanceof MessagePort) {
    served.connect(data)
  }
})

// 一番外のコードの最後の文 (これより前の失敗は、ページの Worker の error になる)
self.postMessage('started')
