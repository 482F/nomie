import type { JsonPath } from '@my/util/json/index.ts'
import { formatSchemaPath } from '@my/util/json/schema.ts'
import type { OpenFailure } from './terminal-channel/type.ts'

/*
 * 画面と本体の両方が使うエラーのクラス。画面の側は、本体から種類を付けて受け取った失敗を、ここのクラスに作り直す
 * (種類とクラスの対応は、このファイルの末尾の表 `errorKinds`)
 */

/** 手元の operator が生成した operation が、allow で拒否されたことを表すエラー */
export class NotAllowedError extends Error {
  override name = 'NotAllowedError'
  readonly plugin: string
  readonly type: string

  constructor({ plugin, type }: { plugin: string; type: string }) {
    super(`the operation ${plugin}.${type} is not allowed`)
    this.plugin = plugin
    this.type = type
  }
}

/** 閉じた (か閉じている途中の) ワークスペースのハンドルやログを使ったことを表すエラー */
export class WorkspaceClosedError extends Error {
  override name = 'WorkspaceClosedError'

  constructor() {
    super('the workspace is closed')
  }
}

/** サーバに同じ名前のワークスペースがあるので作らなかったことを表すエラー (既存のワークスペースのパスワードは変えない) */
export class WorkspaceExistsError extends Error {
  override name = 'WorkspaceExistsError'

  constructor() {
    super('the workspace already exists on the server')
  }
}

/** 同じワークスペース (同じサーバの URL と、正規化すると同じ名前) が一覧にあるか開いている途中なので、開かなかったことを表すエラー */
export class AlreadyOpenError extends Error {
  override name = 'AlreadyOpenError'

  constructor() {
    super('the workspace is already open')
  }
}

/** 渡した定義の形式が、本体の開けるプラグインの定義の形式と違うので、開かなかったことを表すエラー */
export class FormatMismatchError extends Error {
  override name = 'FormatMismatchError'
  readonly plugin: string

  constructor({ plugin }: { plugin: string }) {
    super(
      `the format of the plugin ${plugin} does not match the one that can be opened`
    )
    this.plugin = plugin
  }
}

/** 画面と本体の境を越える値が JSON の値でないことを表すエラー。位置を持ち、値は持たない */
export class NotJsonError extends Error {
  override name = 'NotJsonError'
  readonly path: JsonPath

  constructor({ path }: { path: JsonPath }) {
    super(`the value at ${formatSchemaPath(path)} is not a JSON value`)
    this.path = path
  }
}

/**
 * 要求の途中で本体とサーバの接続が終わったので、要求の結果 (サーバで効いたかどうか) が分からないことを表すエラー。
 * 本体の側で、接続が終わったことによる失敗 (pinipi の `SessionEndedError`) を、境を越える前にこれに写す (元の失敗は `cause`)
 */
export class ResultUnknownError extends Error {
  override name = 'ResultUnknownError'

  constructor(options?: ErrorOptions) {
    super(
      'the result of the request is unknown because the connection ended',
      options
    )
  }
}

/**
 * 保存したパスワードを読めない登録 (保管庫の秘密が変わった、など) の `changeConnection` で、読めないパスワードに null を渡したことを表すエラー。
 * 読めないパスワードは補えないので、両方を渡す
 */
export class PasswordRequiredError extends Error {
  override name = 'PasswordRequiredError'

  constructor() {
    super('the saved password cannot be read; enter both passwords')
  }
}

/**
 * サーバにつながないワークスペース (change user-plugins) に接続の設定を渡したか、`local://` のサーバの URL で登録しようとしたことを表すエラー
 */
export class LocalWorkspaceError extends Error {
  override name = 'LocalWorkspaceError'

  constructor() {
    super(
      'a workspace that does not connect to a server has no connection settings'
    )
  }
}

/**
 * サーバにつながないワークスペースをサーバにつなぐ口 (`connectLocal`。change connect-local-workspace) を、既につながっている項目か、
 * ワークスペース DB が識別子を持つ (どれかのサーバのワークスペースのものになっている) 項目に呼んだことを表すエラー
 */
export class AlreadyConnectedError extends Error {
  override name = 'AlreadyConnectedError'

  constructor() {
    super('the workspace is already tied to a workspace on a server')
  }
}

/**
 * 登録のパスワードの保管庫を使えない (起動の引数の扱いが「使えない」) ので、パスワードを書く要求 (`open`・`createWorkspaceOnServer`) を行わなかったことを表すエラー。
 * 平文では書かない (design の Decision 5)
 */
export class SecretStoreUnavailableError extends Error {
  override name = 'SecretStoreUnavailableError'

  constructor() {
    super('the secret store for the passwords is unavailable')
  }
}

/** 本体の端末の層が閉じた (か閉じている途中な) ので、要求を行わなかったことを表すエラー */
export class TerminalClosedError extends Error {
  override name = 'TerminalClosedError'

  constructor() {
    super('the terminal is closed')
  }
}

/**
 * 本体の端末の層の用意に失敗したので、画面の側からつなげなかったことを表すエラー。
 * 原因は、開けなかった登録の理由と同じ規則で決めた値 (JSON の値)。用意では、ワークスペース DB が無いこと (`missing`) は起きない。
 * 要求の応答の失敗ではない (つなぐときの知らせで境を越える) ので、種類の表に載せない
 */
export class TerminalSetupFailedError extends Error {
  override name = 'TerminalSetupFailedError'
  readonly reason: OpenFailure

  constructor({ reason }: { reason: OpenFailure }) {
    super(`failed to set up the terminal: ${describeOpenFailure(reason)}`)
    this.reason = reason
  }
}

function describeOpenFailure(reason: OpenFailure): string {
  switch (reason.kind) {
    case 'formatChanged':
      return `the format of ${reason.owner.kind} '${reason.owner.name}' has changed`
    case 'missing':
      return 'the DB is missing'
    case 'localMissing':
      return 'the local DB of the workspace folder is missing'
    case 'missingPlugins':
      return `the plugins are not installed: ${reason.names.join(', ')}`
    case 'error':
      return `${reason.error.name}: ${reason.error.message}`
  }
}

/** 端末の空き容量が足りないので、中身 (blob) を取れなかったか、入れなかったことを表すエラー */
export class StorageFullError extends Error {
  override name = 'StorageFullError'

  constructor() {
    super('there is not enough free space on the device')
  }
}

/**
 * 中身の DB を開けなかったので、中身の口を使えないことを表すエラー。ワークスペースは開いたままで、
 * 理由が形式の変化か破損なら、`blobs.discard` で中身の DB だけを捨てて作り直せる
 */
export class BlobsUnavailableError extends Error {
  override name = 'BlobsUnavailableError'
  readonly reason: OpenFailure

  constructor({ reason }: { reason: OpenFailure }) {
    super(`the blob DB is unavailable: ${describeOpenFailure(reason)}`)
    this.reason = reason
  }
}

/** 境を越える失敗の、種類ごとの項目 (JSON の値) */
type ErrorFields = {
  notAllowed: { plugin: string; type: string }
  notJson: { path: JsonPath }
  formatMismatch: { plugin: string }
  workspaceClosed: {}
  workspaceExists: {}
  alreadyOpen: {}
  resultUnknown: {}
  terminalClosed: {}
  storageFull: {}
  blobsUnavailable: { reason: OpenFailure }
  passwordRequired: {}
  secretStoreUnavailable: {}
  localWorkspace: {}
  alreadyConnected: {}
}
type ErrorKind = keyof ErrorFields

/** 種類が K の失敗 */
type KindFailure<K extends ErrorKind = ErrorKind> = {
  [P in K]: { kind: P; message: string; fields: ErrorFields[P] }
}[K]

/** 境を越える失敗。表に無いクラスのエラーは `other` (message だけ。stack は越えない) */
export type Failure = KindFailure | { kind: 'other'; message: string }

type ErrorKindEntry<K extends ErrorKind> = {
  /** その種類のエラーなら失敗にし、そうでなければ undefined を返す */
  toFailure: (error: unknown) => KindFailure<K> | undefined
  /** 項目からエラーを作り直す */
  create: (fields: ErrorFields[K]) => Error
}

function entry<K extends ErrorKind, E extends Error>(
  kind: K,
  Class: abstract new (...args: never[]) => E,
  fieldsOf: (error: E) => ErrorFields[K],
  create: (fields: ErrorFields[K]) => E
): ErrorKindEntry<K> {
  return {
    toFailure: (error) =>
      error instanceof Class
        ? { kind, message: error.message, fields: fieldsOf(error) }
        : undefined,
    create,
  }
}

/**
 * 種類とクラスの対応の表。本体の側の「エラーから失敗へ」(`toFailure`) と、画面の側の「失敗からエラーへ」(`fromFailure`)、
 * 失敗の型 (`Failure`) を、すべてここから導く。クラスを足すときに表を直し忘れると、境を通したテストの `instanceof` で落ちる
 */
const errorKinds: { [K in ErrorKind]: ErrorKindEntry<K> } = {
  notAllowed: entry(
    'notAllowed',
    NotAllowedError,
    ({ plugin, type }) => ({ plugin, type }),
    (fields) => new NotAllowedError(fields)
  ),
  notJson: entry(
    'notJson',
    NotJsonError,
    ({ path }) => ({ path }),
    (fields) => new NotJsonError(fields)
  ),
  formatMismatch: entry(
    'formatMismatch',
    FormatMismatchError,
    ({ plugin }) => ({ plugin }),
    (fields) => new FormatMismatchError(fields)
  ),
  workspaceClosed: entry(
    'workspaceClosed',
    WorkspaceClosedError,
    () => ({}),
    () => new WorkspaceClosedError()
  ),
  workspaceExists: entry(
    'workspaceExists',
    WorkspaceExistsError,
    () => ({}),
    () => new WorkspaceExistsError()
  ),
  alreadyOpen: entry(
    'alreadyOpen',
    AlreadyOpenError,
    () => ({}),
    () => new AlreadyOpenError()
  ),
  resultUnknown: entry(
    'resultUnknown',
    ResultUnknownError,
    () => ({}),
    () => new ResultUnknownError()
  ),
  terminalClosed: entry(
    'terminalClosed',
    TerminalClosedError,
    () => ({}),
    () => new TerminalClosedError()
  ),
  storageFull: entry(
    'storageFull',
    StorageFullError,
    () => ({}),
    () => new StorageFullError()
  ),
  blobsUnavailable: entry(
    'blobsUnavailable',
    BlobsUnavailableError,
    ({ reason }) => ({ reason }),
    (fields) => new BlobsUnavailableError(fields)
  ),
  passwordRequired: entry(
    'passwordRequired',
    PasswordRequiredError,
    () => ({}),
    () => new PasswordRequiredError()
  ),
  secretStoreUnavailable: entry(
    'secretStoreUnavailable',
    SecretStoreUnavailableError,
    () => ({}),
    () => new SecretStoreUnavailableError()
  ),
  localWorkspace: entry(
    'localWorkspace',
    LocalWorkspaceError,
    () => ({}),
    () => new LocalWorkspaceError()
  ),
  alreadyConnected: entry(
    'alreadyConnected',
    AlreadyConnectedError,
    () => ({}),
    () => new AlreadyConnectedError()
  ),
}

/** エラーを、種類と種類ごとの項目を付けた失敗にする (本体の側) */
export function toFailure(error: unknown): Failure {
  for (const { toFailure } of Object.values(errorKinds)) {
    const failure = toFailure(error)
    if (failure) {
      return failure
    }
  }
  return {
    kind: 'other',
    message: error instanceof Error ? error.message : String(error),
  }
}

function createError<K extends ErrorKind>(failure: KindFailure<K>): Error {
  return errorKinds[failure.kind].create(failure.fields)
}

/** 失敗を、種類のクラスのエラーに作り直す (画面の側) */
export function fromFailure(failure: Failure): Error {
  return failure.kind === 'other'
    ? new Error(failure.message)
    : createError(failure)
}
