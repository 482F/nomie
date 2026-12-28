import { SessionEndedError } from '@pinipi/client/communicator/interface.ts'
import {
  FormatMismatchError,
  ResultUnknownError,
  TerminalClosedError,
  toFailure,
  WorkspaceClosedError,
} from '../errors.ts'
import { isSamePluginFormat } from '../plugin-format.ts'
import type { JsonValue } from '../plugin/type.ts'
import { failureOf } from '../open-failure.ts'
import type { Terminal, TerminalEntry, TerminalHandle } from '../terminal.ts'
import { assertJsonValue, decodeMessage, encodeMessage } from './message.ts'
import type {
  EntryState,
  HandleState,
  HostMessage,
  Notification,
  Request,
  RequestMessage,
  Result,
  Ringer,
  TerminalPort,
} from './type.ts'

/**
 * 要求の失敗を、境を越える失敗にする。接続が終わったことによる失敗 (pinipi の `SessionEndedError`) は、要求の種類によらず
 * 「結果が分からない」(`ResultUnknownError`。cause に元の失敗) に写してから種類を付ける
 */
function toRequestFailure(error: unknown) {
  return toFailure(
    error instanceof SessionEndedError
      ? new ResultUnknownError({ cause: error })
      : error
  )
}

/**
 * 本体の端末の層を、通り道につなげるようにする (本体の側)。端末の層の用意の promise を受け取り、用意の前から通り道をつなげる。
 * 用意が resolve したら、端末の層と各ハンドルに 1 回だけリスナを足し、つないだ通り道に今の状態を送り、以後は通り道の集合に知らせを配る。
 * reject したら、理由が `TerminalClosedError` なら閉じたことを、それ以外なら用意の失敗を、つないだ通り道とその後につないだ通り道に知らせる。
 * 通り道ごとのリスナや購読は足さない (購読は画面の側で行う)。1 つの本体に複数の通り道をつなげる
 */
export function serveTerminal(
  setup: Promise<Terminal>,
  { ringer }: { ringer?: Ringer } = {}
) {
  const ports = new Set<TerminalPort>()
  /** 用意の結果。決着するまでは undefined */
  let outcome:
    | { status: 'ready'; terminal: Terminal }
    | { status: 'failed'; notification: Notification }
    | undefined
  /** 本体の端末の層が閉じた (`closed` を受けた) */
  let closed = false
  /** `searchId` を付けた、走っている検索の打ち切り (`cancelSearch` が引く) */
  const searches = new Map<string, AbortController>()
  /** そろうのを待っている `openBlob` の打ち切り (`cancelOpenBlob` が引く) */
  const openings = new Map<string, AbortController>()
  /**
   * 通り道ごとの、その通り道が始めて決着していない処理 (検索・中身を開く待ちの打ち切りと、入れる途中の中身)。
   * 通り道が閉じたら (`disconnect`) 取り消す (terminal の spec の「通り道が閉じたことの知らせ」)
   */
  const started = new Map<
    TerminalPort,
    {
      aborts: Set<AbortController>
      imports: Map<string, { workspace: string; importId: string }>
    }
  >()
  function startedBy(port: TerminalPort) {
    let entry = started.get(port)
    if (!entry) {
      entry = { aborts: new Set(), imports: new Map() }
      started.set(port, entry)
    }
    return entry
  }
  /** 受けて応答し終えていない要求 (`end` が待つ) */
  const inflight = new Set<Promise<void>>()
  /** `end` を呼んだ。立っていれば、新しい要求を受けない */
  let ending: Promise<void> | undefined
  /** 識別子からハンドルを引く表。端末の層の一覧とは別に、ハンドルが閉じ終わるまで残す (閉じる途中の要求に、ハンドル自身が失敗を返すように) */
  const handles = new Map<string, TerminalHandle>()

  function stateOf(
    id: string,
    serverUrl: string | null,
    local: boolean,
    handle: TerminalHandle
  ): HandleState {
    return {
      id,
      serverUrl,
      local,
      workspaceName: handle.workspaceName,
      plugins: handle.plugins,
      user: handle.getUser(),
      connection: handle.getConnection(),
    }
  }

  function entryStateOf(entry: TerminalEntry): EntryState {
    const { id, serverUrl, workspaceName, local } = entry
    return entry.status === 'opened'
      ? {
          status: 'opened',
          ...stateOf(id, entry.serverUrl, local, entry.handle),
        }
      : {
          status: 'failed',
          id,
          serverUrl,
          workspaceName,
          local,
          reason: entry.reason,
        }
  }

  /**
   * 通り道ごとの、まだ送っていない知らせの列。知らせを出した時点でつないでいる通り道の列にだけ入れる
   * (後からつないだ通り道は、それを反映した状態を受け取るので、同じ変化を重ねて受け取らない)
   */
  const queues = new Map<TerminalPort, Notification[]>()

  /**
   * 知らせを、つないだ通り道のすべての列に溜める。列はマイクロタスクで 1 つのメッセージにして送る
   * (本体が同じ処理の中で続けて出した知らせを、画面の側が 1 回で写すため)。
   * JSON の値でなければ、その知らせだけを溜めずにコンソールに出す (リスナから投げない。同じメッセージの他の知らせを捨てない)
   */
  function broadcast(notification: Notification) {
    try {
      assertJsonValue(notification)
    } catch (error) {
      console.error(
        `failed to send the notification '${notification.type}'`,
        error
      )
      return
    }
    for (const port of ports) {
      const queue = queues.get(port)
      if (queue) {
        queue.push(notification)
        continue
      }
      queues.set(port, [notification])
      queueMicrotask(() => flush(port))
    }
  }

  /** 通り道の列を、1 つのメッセージにして送る。列が空なら何もしない */
  function flush(port: TerminalPort) {
    const queue = queues.get(port)
    if (!queue) {
      return
    }
    queues.delete(port)
    send(port, { kind: 'notifications', notifications: queue })
  }

  /**
   * ハンドルにリスナを足し、表に加える。閉じ終わったら表から除いてリスナを外す。
   * 閉じたことは、端末の層の `removed` で知らせる (端末の層は、ハンドルを閉じる前に一覧から除いて `removed` を出す)
   */
  function attach(id: string, handle: TerminalHandle) {
    handles.set(id, handle)
    const listeners = [
      handle.addEventListener('changed', ({ detail }) => {
        broadcast({ type: 'changed', workspace: id, plugins: detail.plugins })
      }),
      handle.addEventListener('userChanged', ({ detail }) => {
        broadcast({
          type: 'userChanged',
          workspace: id,
          user: detail.user,
          previous: detail.previous,
        })
      }),
      handle.addEventListener('connectionChanged', ({ detail }) => {
        if (detail.state.status !== 'closed') {
          broadcast({
            type: 'connectionChanged',
            workspace: id,
            state: detail.state,
          })
        }
      }),
      handle.addEventListener('broken', ({ detail }) => {
        broadcast({ type: 'broken', workspace: id, ...detail })
      }),
      handle.addEventListener('syncFailed', ({ detail }) => {
        broadcast({ type: 'syncFailed', workspace: id, ...detail })
      }),
      handle.addEventListener('incompatibleAlly', ({ detail }) => {
        broadcast({ type: 'incompatibleAlly', workspace: id, ...detail })
      }),
      handle.addEventListener('dropRejected', ({ detail }) => {
        broadcast({ type: 'dropRejected', workspace: id, ...detail })
      }),
      handle.addEventListener('dropsMissed', ({ detail }) => {
        broadcast({ type: 'dropsMissed', workspace: id, missed: detail })
      }),
      handle.addEventListener('deviceLocalChanged', ({ detail }) => {
        broadcast({ type: 'deviceLocalChanged', workspace: id, ...detail })
      }),
      handle.addEventListener('blobsChanged', ({ detail }) => {
        broadcast({ type: 'blobsChanged', workspace: id, ...detail })
      }),
    ]
    const forget = () => {
      handles.delete(id)
      for (const { abort } of listeners) {
        abort()
      }
    }
    handle.whenClosed().then(forget, forget)
  }

  /** 用意できた端末の層にリスナを足す */
  function listen(terminal: Terminal) {
    for (const entry of terminal.list()) {
      if (entry.status === 'opened') {
        attach(entry.id, entry.handle)
      }
    }
    /** 一覧の開いた項目 (加えたか変えた知らせを受けた時点で、一覧はその変化を反映している) */
    const openedEntry = (id: string) => {
      const entry = terminal.list().find((entry) => entry.id === id)
      return entry?.status === 'opened' ? entry : undefined
    }
    terminal.addEventListener('changed', ({ detail: { id, type } }) => {
      switch (type) {
        case 'removed':
          // 画面の側は、この知らせで開いた項目のハンドルを閉じたにして、一覧から除く
          broadcast({ type: 'removed', workspace: id })
          return
        case 'added': {
          const entry = openedEntry(id)
          if (entry) {
            // リスナを足してから今の状態を読む (開いてからここまでの変化を、写しが取りこぼさないため)
            attach(id, entry.handle)
            broadcast({
              type: 'added',
              workspace: stateOf(
                id,
                entry.serverUrl,
                entry.local,
                entry.handle
              ),
            })
          }
          return
        }
        case 'updated': {
          const entry = openedEntry(id)
          if (entry) {
            broadcast({
              type: 'updated',
              workspace: id,
              address: { serverUrl: entry.serverUrl, local: entry.local },
            })
          }
          return
        }
        default: {
          const neverType: never = type
          throw new Error(`invalid change: ${String(neverType)}`)
        }
      }
    })
    terminal.addEventListener('closed', () => {
      closed = true
      broadcast({ type: 'terminalClosed' })
    })
  }

  /** 通り道に、用意できた端末の層の今の状態を送る。閉じた後なら、同じメッセージで閉じたことを送る */
  function sendState(port: TerminalPort, terminal: Terminal) {
    flush(port)
    const state: Notification = {
      type: 'state',
      workspaces: terminal.list().map(entryStateOf),
      secretStore: terminal.secretStore(),
    }
    const ringing: Notification[] = ringer
      ? [{ type: 'ringing', ringing: ringer.ringing() }]
      : []
    send(port, {
      kind: 'notifications',
      notifications: closed
        ? [state, ...ringing, { type: 'terminalClosed' }]
        : [state, ...ringing],
    })
  }

  // 鳴っている予約が変わったら、つないだ通り道に知らせる
  const unsubscribeRinger = ringer?.subscribe(() => {
    if (outcome?.status === 'ready') {
      broadcast({ type: 'ringing', ringing: ringer.ringing() })
    }
  })

  setup.then(
    (terminal) => {
      outcome = { status: 'ready', terminal }
      listen(terminal)
      for (const port of ports) {
        sendState(port, terminal)
      }
    },
    (reason: unknown) => {
      const notification: Notification =
        reason instanceof TerminalClosedError
          ? { type: 'terminalClosed' }
          : { type: 'setupFailed', reason: failureOf(reason) }
      outcome = { status: 'failed', notification }
      broadcast(notification)
    }
  )

  /** 識別子のハンドル。表に無ければ `WorkspaceClosedError` */
  function handleOf(id: string) {
    const handle = handles.get(id)
    if (!handle) {
      throw new WorkspaceClosedError()
    }
    return handle
  }

  /** 要求を行い、値を返す要求ならその値を返す。`bytes` は、メッセージに添えたバイト列 */
  async function perform(
    port: TerminalPort,
    request: Request,
    bytes: Uint8Array | undefined
  ): Promise<{ value: unknown } | { bytes: Uint8Array } | undefined> {
    // 画面の側は状態を受け取ってから要求を送るので、ここでは用意が resolve している
    const terminal = await setup
    switch (request.type) {
      case 'open':
      case 'openLocal': {
        for (const { name, format } of request.plugins) {
          const own = terminal.formatOf(name)
          if (own === undefined) {
            throw new Error(
              `plugin '${name}' is not in the plugins that can be opened`
            )
          }
          if (!isSamePluginFormat(own, format)) {
            throw new FormatMismatchError({ plugin: name })
          }
        }
        const names = request.plugins.map(({ name }) => name)
        const { id } =
          request.type === 'open'
            ? await terminal.open(request.connection, names)
            : await terminal.openLocal(request.name, names)
        return { value: id }
      }
      case 'createWorkspaceOnServer':
        await terminal.createWorkspaceOnServer(request.connection)
        return undefined
      case 'connectLocal':
        await terminal.connectLocal(request.workspace, request.connection)
        return undefined
      case 'changeConnection':
        await terminal.changeConnection(request.workspace, request.change)
        return undefined
      case 'remove':
        await terminal.remove(request.workspace)
        return undefined
      case 'core':
        return {
          value: await handleOf(request.workspace).callCore(
            request.plugin,
            request.fn,
            request.args
          ),
        }
      case 'operator':
        await handleOf(request.workspace).operate(
          request.plugin,
          request.operation,
          request.args
        )
        return undefined
      case 'can':
        return {
          value: await handleOf(request.workspace).can(
            request.plugin,
            request.operation,
            request.args
          ),
        }
      case 'search': {
        const { searchId } = request
        const controller = new AbortController()
        if (searchId !== undefined) {
          searches.set(searchId, controller)
        }
        const aborts = startedBy(port).aborts
        aborts.add(controller)
        try {
          return {
            value: await handleOf(request.workspace).search(
              request.tree,
              request.page,
              controller.signal
            ),
          }
        } finally {
          aborts.delete(controller)
          if (searchId !== undefined && searches.get(searchId) === controller) {
            searches.delete(searchId)
          }
        }
      }
      case 'cancelSearch':
        searches
          .get(request.searchId)
          ?.abort(new Error('the search was cancelled'))
        return undefined
      case 'login':
        await handleOf(request.workspace).login(
          request.handle,
          request.displayName
        )
        return undefined
      case 'logout':
        await handleOf(request.workspace).logout()
        return undefined
      case 'registerSender':
        return {
          value: await handleOf(request.workspace).registerSender({
            handle: request.handle,
            displayName: request.displayName,
            allowed: request.allowed,
          }),
        }
      case 'revokeSender':
        await handleOf(request.workspace).revokeSender(request.senderId)
        return undefined
      case 'dropIntakeState':
        return { value: handleOf(request.workspace).getDropIntake() }
      case 'listSenders':
        return {
          value: await handleOf(request.workspace).listSenders(),
        }
      case 'setMetered':
        terminal.setMetered(request.metered)
        return undefined
      case 'stopFiring':
        if (!ringer) {
          throw new Error('this host has no ringer')
        }
        ringer.stop(request.scope, request.id, request.at)
        return undefined
      case 'device': {
        const { device } = handleOf(request.workspace)
        return {
          value: await (request.read ? device.read : device.call)(
            request.plugin,
            request.fn,
            request.args
          ),
        }
      }
      case 'describeDeviceLocal':
        return {
          value: await handleOf(request.workspace).deviceLocal.describe(),
        }
      case 'clearDeviceLocal':
        await handleOf(request.workspace).deviceLocal.clear(
          request.plugin,
          request.key
        )
        return undefined
      case 'beginBlobImport': {
        const importId = await handleOf(request.workspace).blobs.beginImport(
          request.size
        )
        if (ports.has(port)) {
          startedBy(port).imports.set(`${request.workspace}\u0000${importId}`, {
            workspace: request.workspace,
            importId,
          })
        } else {
          // 始める途中で通り道が閉じた
          await handleOf(request.workspace)
            .blobs.abortImport(importId)
            .catch(() => {})
        }
        return { value: importId }
      }
      case 'appendBlobImport':
        if (bytes === undefined) {
          throw new Error('the chunk is missing')
        }
        await handleOf(request.workspace).blobs.appendImport(
          request.importId,
          bytes
        )
        return undefined
      case 'finishBlobImport':
        started
          .get(port)
          ?.imports.delete(`${request.workspace}\u0000${request.importId}`)
        return {
          value: await handleOf(request.workspace).blobs.finishImport(
            request.importId
          ),
        }
      case 'abortBlobImport':
        started
          .get(port)
          ?.imports.delete(`${request.workspace}\u0000${request.importId}`)
        await handleOf(request.workspace).blobs.abortImport(request.importId)
        return undefined
      case 'openBlob': {
        const controller = new AbortController()
        openings.set(request.openId, controller)
        const aborts = startedBy(port).aborts
        aborts.add(controller)
        try {
          return {
            value: await handleOf(request.workspace).blobs.open(
              request.blob,
              controller.signal
            ),
          }
        } finally {
          aborts.delete(controller)
          openings.delete(request.openId)
        }
      }
      case 'cancelOpenBlob':
        openings
          .get(request.openId)
          ?.abort(new Error('opening the blob was cancelled'))
        return undefined
      case 'readBlob':
        return {
          bytes: await handleOf(request.workspace).blobs.readChunk(
            request.blob,
            request.index
          ),
        }
      case 'blobStates':
        return {
          value: await handleOf(request.workspace).blobs.states(request.blobs),
        }
      case 'listBlobs':
        return {
          value: await handleOf(request.workspace).blobs.list(
            request.target,
            request.filter
          ),
        }
      case 'blobProgress':
        return {
          value: await handleOf(request.workspace).blobs.progress(
            request.target,
            request.filter
          ),
        }
      case 'discardBlobs':
        await handleOf(request.workspace).blobs.discard()
        return undefined
      default: {
        const neverRequest: never = request
        throw new Error(`invalid request: ${JSON.stringify(neverRequest)}`)
      }
    }
  }

  /** 要求の結果と、応答に添えるバイト列。値は応答に包む前に調べる (一番外の undefined を、値の無い成功と区別するため) */
  async function resultOf(
    port: TerminalPort,
    request: Request,
    bytes: Uint8Array | undefined
  ): Promise<{ result: Result; bytes?: Uint8Array }> {
    try {
      const outcome = await perform(port, request, bytes)
      if (outcome === undefined) {
        return { result: { succeeded: true } }
      }
      if ('bytes' in outcome) {
        return { result: { succeeded: true }, bytes: outcome.bytes }
      }
      const value: unknown = outcome.value
      assertJsonValue(value)
      return { result: { succeeded: true, value: value satisfies JsonValue } }
    } catch (error) {
      return { result: { succeeded: false, failure: toRequestFailure(error) } }
    }
  }

  function send(port: TerminalPort, message: HostMessage, bytes?: Uint8Array) {
    port.postMessage(encodeMessage(message, bytes))
  }

  /** 要求を受けて応答する。`end` の後に着いた要求は、実行も応答もしない (画面の側は最後の知らせで reject する) */
  function receive(port: TerminalPort, data: unknown) {
    if (ending) {
      return
    }
    const responding = respond(port, data)
    inflight.add(responding)
    void responding.finally(() => inflight.delete(responding))
  }

  async function respond(port: TerminalPort, data: unknown) {
    let received: ReturnType<typeof decodeMessage<RequestMessage>>
    try {
      received = decodeMessage<RequestMessage>(data)
    } catch (error) {
      console.error('failed to read the message', error)
      return
    }
    const { message } = received
    const { result, bytes } = await resultOf(
      port,
      message.request,
      received.bytes
    )
    if (!ports.has(port)) {
      // 閉じた通り道には送らない
      return
    }
    // 応答より前に起きた知らせを、応答より前に届ける
    flush(port)
    try {
      send(port, { kind: 'response', id: message.id, result }, bytes)
    } catch (error) {
      // 結果は検査済みなので、届くのは失敗の項目が JSON の値でないときだけ
      send(port, {
        kind: 'response',
        id: message.id,
        result: { succeeded: false, failure: toFailure(error) },
      })
    }
  }

  return {
    /**
     * 通り道をつなぐ。用意できていれば今の状態の全体を (閉じた後なら続けて閉じたことを)、用意に失敗していればその知らせを送る。
     * 用意の途中なら、用意が決着したときに送る。以後、その通り道からの要求に応え、知らせを配る
     */
    connect(port: TerminalPort) {
      ports.add(port)
      port.onmessage = (event) => {
        receive(port, event.data)
      }
      if (outcome?.status === 'ready') {
        sendState(port, outcome.terminal)
      } else if (outcome?.status === 'failed') {
        send(port, {
          kind: 'notifications',
          notifications: [outcome.notification],
        })
      }
    },
    /**
     * 通り道が閉じた (画面のウィンドウが閉じたか、そのページが読み直された): 一覧から除き、以後その通り道に送らない。
     * その通り道が始めた検索と中身を開く待ちを打ち切り、入れる途中の中身を取り消す。ほかの通り道と端末の層はそのまま動く
     */
    disconnect(port: TerminalPort) {
      if (!ports.delete(port)) {
        return
      }
      queues.delete(port)
      port.onmessage = null
      const entry = started.get(port)
      started.delete(port)
      if (!entry) {
        return
      }
      for (const controller of entry.aborts) {
        controller.abort(new Error('the channel was closed'))
      }
      for (const { workspace, importId } of entry.imports.values()) {
        const handle = handles.get(workspace)
        void handle?.blobs.abortImport(importId).catch((error: unknown) => {
          console.warn('failed to abort the import of a closed channel', error)
        })
      }
    },
    /**
     * 終える: 新しい要求を受けるのをやめ、受けた要求に応答し終えてから、つないだすべての通り道に、溜めた知らせと最後の知らせを送り終えて resolve する
     * (本体の Worker が resolve の直後に閉じても、送り終えている)。
     * 端末の層は閉じない (閉じてから呼ぶ)。2 回目以降は 1 回目と同じ Promise を返す
     */
    end(): Promise<void> {
      ending ??= (async () => {
        await Promise.allSettled([...inflight])
        unsubscribeRinger?.()
        broadcast({ type: 'terminalEnded' })
        for (const port of ports) {
          flush(port)
        }
      })()
      return ending
    },
  }
}
