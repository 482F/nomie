import {
  deleteSqliteWasmOpfs,
  openSqliteWasm,
  SqliteWasmAlreadyExistsError,
  SqliteWasmNotFoundError,
} from '@my/util/sql-store/sqlite-wasm.ts'
import { readHostStart, type HostStart } from '@nomie/client-core/host-start.ts'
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
 * - ページは、Worker を作った直後に、通り道より前の最初のメッセージで起動の引数 (`host-start.ts`) を送る。
 *   受けるまで端末の層を用意しない。形に合わなければ、用意の失敗を通り道に知らせる
 */

/** 起動の引数 (ページの最初のメッセージ) */
const hostStart = Promise.withResolvers<HostStart>()

/** origin で 1 つの本体のロックの名前 (保存されないが、変えるときは古い版と新しい版で同じ名前を使う期間を置く) */
const hostLockName = 'nomie:host'
/**
 * 本体が用意から閉じ終わるまで持つロックの名前 (`steal` で取らない)。引き継いだ本体は、これを待ってからフォルダを読む
 * (フォルダの一覧はロックを取らないので、待たないと前の本体の途中の `open` を取りこぼす)
 */
const hostClosedLockName = 'nomie:host-closed'

/** 引き継がれたら、開く処理の待ちを `TerminalClosedError` で取り下げる */
const abort = new AbortController()

/** この本体が閉じ終わったら resolve する (ロック `nomie:host-closed` を手放す) */
const closedLock = Promise.withResolvers<void>()

/*
 * 保存先 (OPFS) の置き場所の規則。ここの 1 か所にだけ書く。ワークスペースごとのフォルダを、フォルダの ID で置く。
 * 名前は OPFS に残るので、変えると今の登録が見えなくなる。前の版の端末 DB (`/nomie/terminal`) は読まない
 */
const workspacesDirectory = '/nomie/workspaces'
/** ワークスペース DB は、フォルダのディレクトリそのものに置く */
const workspaceDirectory = (folder: string) =>
  `${workspacesDirectory}/${folder}`
/** 端末固有の DB (登録とプラグインの端末固有の値) */
const localDirectory = (folder: string) => `${workspaceDirectory(folder)}/local`
/** 中身の DB */
const blobsDirectory = (folder: string) => `${workspaceDirectory(folder)}/blobs`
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

/** `/nomie/workspaces` のディレクトリ。無ければ null */
async function workspacesHandle(): Promise<FileSystemDirectoryHandle | null> {
  let directory = await navigator.storage.getDirectory()
  try {
    for (const name of workspacesDirectory.split('/').slice(1)) {
      directory = await directory.getDirectoryHandle(name)
    }
  } catch (e) {
    if (isNotFound(e)) {
      return null
    }
    throw e
  }
  return directory
}

/** フォルダの ID の一覧 (`/nomie/workspaces` の下のディレクトリの名前) */
async function listFolders(): Promise<string[]> {
  const directory = await workspacesHandle()
  const folders: string[] = []
  if (directory) {
    for await (const [name, handle] of directory.entries()) {
      if (handle.kind === 'directory') {
        folders.push(name)
      }
    }
  }
  return folders
}

/**
 * DB の 1 つも無いフォルダのディレクトリを消す。再帰なしの `removeEntry` は、中が空でなければ失敗するので、それを「何もしない」にする
 * (tsutil の `deleteSqliteWasmOpfs` は、そのディレクトリの DB を消してしまうので使わない)
 */
async function deleteFolderIfEmpty(folder: string): Promise<void> {
  const directory = await workspacesHandle()
  await directory?.removeEntry(folder).catch((e: unknown) => {
    if (
      !isNotFound(e) &&
      !(e instanceof DOMException && e.name === 'InvalidModificationError')
    ) {
      throw e
    }
  })
}

/** DB を開く。無ければ null */
async function openIfExists(directory: string) {
  try {
    return await openSqliteWasm(
      { type: 'opfs', directory, mode: 'open' },
      waitUnlessTakenOver
    )
  } catch (e) {
    if (e instanceof SqliteWasmNotFoundError) {
      return null
    }
    throw e
  }
}

/*
 * 作る口は、新しいフォルダなので待つことは無い。中止の signal は渡さない
 * (ロックを取った後に中止が届くと、DB のファイルを作り終えてから失敗し、誰も指さない空の DB が残る)。
 * 消す口は、閉じた直後に呼ばれる。接続を持つ DB の Worker が失われた後の close はロックが手放される前に解決するので、待ってから消す。
 * 引き継がれても取り下げない (この本体が持っていたロックなので、長くは待たない)
 */
const createAt = (directory: string) =>
  openSqliteWasm(
    { type: 'opfs', directory, mode: 'create' },
    { ifOpen: 'wait' }
  )
const deleteAt = (directory: string) =>
  deleteSqliteWasmOpfs(directory, { ifOpen: 'wait' })

/** 保存先の口 (OPFS の上の sqlite-wasm。DB ごとに、この Worker の中に入れ子の Worker を作る) */
const opfsStorage: TerminalStorage = {
  listFolders,
  createLocalDb: (folder) => createAt(localDirectory(folder)),
  openLocalDb: (folder) => openIfExists(localDirectory(folder)),
  deleteLocalDb: (folder) => deleteAt(localDirectory(folder)),
  createWorkspaceDb: (folder) => createAt(workspaceDirectory(folder)),
  openWorkspaceDb: (folder) => openIfExists(workspaceDirectory(folder)),
  deleteWorkspaceDb: (folder) => deleteAt(workspaceDirectory(folder)),
  // 引き継がれても取り下げない: 捨てて作り直す途中なら、消した後に開けないと、中身の口が使えないままになる
  // (ワークスペース DB を開いた後に開くので、前の本体はもう持っていない。長くは待たない)
  openBlobDb: (folder) =>
    openOrCreate(blobsDirectory(folder), { ifOpen: 'wait' }),
  deleteBlobDb: (folder) => deleteAt(blobsDirectory(folder)),
  deleteFolderIfEmpty,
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
  const start = await hostStart.promise
  const terminal = await createTerminal({
    plugins: Object.values(builtinPluginDefs),
    storage: opfsStorage,
    // 開発時だけ、プラグインの読む範囲を検査する
    checkReadScope: import.meta.env.DEV,
    // ブラウザには、従量制の回線かを確かに知る手段が無い
    metering: 'unknown',
    deviceMark: start.deviceMark,
    passwords: start.passwords,
    // ビルトインのプラグインは、どの登録でも開く (コードの更新で足したビルトインを、今の登録にも足す)
    ensurePlugins: Object.keys(builtinPluginDefs),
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
      // 前の本体が閉じ終わるまで待つ。待つ間に引き継がれたら取り下げる (`signal`)。取ったら、この本体が閉じ終わるまで持つ
      navigator.locks
        .request(hostClosedLockName, { signal: abort.signal }, () => {
          resolve()
          return closedLock.promise
        })
        .catch(() => {
          reject(new TerminalClosedError())
        })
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
  closedLock.resolve()
  self.close()
}

let startReceived = false
self.addEventListener('message', ({ data }: MessageEvent) => {
  if (data instanceof MessagePort) {
    served.connect(data)
    return
  }
  // 最初の、通り道でないメッセージが起動の引数。2 つ目以降は無視する
  if (!startReceived) {
    startReceived = true
    try {
      hostStart.resolve(readHostStart(data))
    } catch (error) {
      hostStart.reject(error)
    }
  }
})

// 一番外のコードの最後の文 (これより前の失敗は、ページの Worker の error になる)
self.postMessage('started')
