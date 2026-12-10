import {
  FormatMismatchError,
  toFailure,
  WorkspaceClosedError,
} from '../errors.ts'
import { isSamePluginFormat } from '../plugin-format.ts'
import type { JsonValue } from '../plugin/type.ts'
import type { Terminal, TerminalEntry, TerminalHandle } from '../terminal.ts'
import { createWorkspaceOnServer } from '../workspace.ts'
import { assertJsonValue, decodeMessage, encodeMessage } from './message.ts'
import type {
  EntryState,
  HandleState,
  HostMessage,
  Notification,
  Request,
  RequestMessage,
  Result,
  TerminalPort,
} from './type.ts'

/**
 * 本体の端末の層を、通り道につなげるようにする (本体の側)。
 * 端末の層と各ハンドルに 1 回だけリスナを足し、つないだ通り道の集合に知らせを配る。
 * 通り道ごとのリスナや購読は足さない (購読は画面の側で行う)。1 つの本体に複数の通り道をつなげる
 */
export function serveTerminal(terminal: Terminal) {
  const ports = new Set<TerminalPort>()
  /** 識別子からハンドルを引く表。端末の層の一覧とは別に、ハンドルが閉じ終わるまで残す (閉じる途中の要求に、ハンドル自身が失敗を返すように) */
  const handles = new Map<string, TerminalHandle>()

  function stateOf(id: string, handle: TerminalHandle): HandleState {
    return {
      id,
      serverUrl: handle.serverUrl,
      workspaceName: handle.workspaceName,
      plugins: handle.plugins,
      user: handle.getUser(),
      connection: handle.getConnection(),
    }
  }

  function entryStateOf(entry: TerminalEntry): EntryState {
    const { id, serverUrl, workspaceName } = entry
    return entry.status === 'opened'
      ? { status: 'opened', ...stateOf(id, entry.handle) }
      : { status: 'failed', id, serverUrl, workspaceName, reason: entry.reason }
  }

  /** 知らせを、つないだ通り道のすべてに送る。JSON の値でなければ送らずにコンソールに出す (リスナから投げない) */
  function broadcast(notification: Notification) {
    let text: string
    try {
      text = encodeMessage({ kind: 'notification', notification })
    } catch (error) {
      console.error(
        `failed to send the notification '${notification.type}'`,
        error
      )
      return
    }
    for (const port of ports) {
      port.postMessage(text)
    }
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
    ]
    const forget = () => {
      handles.delete(id)
      for (const { abort } of listeners) {
        abort()
      }
    }
    handle.whenClosed().then(forget, forget)
  }

  for (const entry of terminal.list()) {
    if (entry.status === 'opened') {
      attach(entry.id, entry.handle)
    }
  }
  terminal.addEventListener('changed', ({ detail }) => {
    if (detail.type === 'removed') {
      // 画面の側は、この知らせで開いた項目のハンドルを閉じたにして、一覧から除く
      broadcast({ type: 'removed', workspace: detail.id })
      return
    }
    const handle = terminal.get(detail.id)
    if (!handle) {
      return
    }
    // リスナを足してから今の状態を読む (開いてからここまでの変化を、写しが取りこぼさないため)
    attach(detail.id, handle)
    broadcast({ type: 'added', workspace: stateOf(detail.id, handle) })
  })

  /** 識別子のハンドル。表に無ければ `WorkspaceClosedError` */
  function handleOf(id: string) {
    const handle = handles.get(id)
    if (!handle) {
      throw new WorkspaceClosedError()
    }
    return handle
  }

  /** 要求を行い、値を返す要求ならその値を返す */
  async function perform(
    request: Request
  ): Promise<{ value: unknown } | undefined> {
    switch (request.type) {
      case 'open': {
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
        const { id } = await terminal.open(
          request.connection,
          request.plugins.map(({ name }) => name)
        )
        return { value: id }
      }
      case 'createWorkspaceOnServer':
        await createWorkspaceOnServer(request.connection)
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
      case 'login':
        await handleOf(request.workspace).login(
          request.handle,
          request.displayName
        )
        return undefined
      case 'logout':
        await handleOf(request.workspace).logout()
        return undefined
      default: {
        const neverRequest: never = request
        throw new Error(`invalid request: ${JSON.stringify(neverRequest)}`)
      }
    }
  }

  /** 要求の結果。値は応答に包む前に調べる (一番外の undefined を、値の無い成功と区別するため) */
  async function resultOf(request: Request): Promise<Result> {
    try {
      const outcome = await perform(request)
      if (outcome === undefined) {
        return { succeeded: true }
      }
      const value: unknown = outcome.value
      assertJsonValue(value)
      return { succeeded: true, value: value satisfies JsonValue }
    } catch (error) {
      return { succeeded: false, failure: toFailure(error) }
    }
  }

  function send(port: TerminalPort, message: HostMessage) {
    port.postMessage(encodeMessage(message))
  }

  async function receive(port: TerminalPort, data: unknown) {
    let message: RequestMessage
    try {
      message = decodeMessage<RequestMessage>(data)
    } catch (error) {
      console.error('failed to read the message', error)
      return
    }
    const result = await resultOf(message.request)
    try {
      send(port, { kind: 'response', id: message.id, result })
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
    /** 通り道をつなぎ、今の状態の全体を送る。以後、その通り道からの要求に応え、知らせを配る */
    connect(port: TerminalPort) {
      ports.add(port)
      port.onmessage = (event) => {
        void receive(port, event.data)
      }
      send(port, {
        kind: 'notification',
        notification: {
          type: 'state',
          workspaces: terminal.list().map(entryStateOf),
        },
      })
    },
  }
}
