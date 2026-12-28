import type { Promisable } from '@my/util/type/utility.ts'
import type { SearchPage, SearchResult, SearchTree } from './search.ts'

/**
 * 追跡用の面で読むプラグイン。追跡用の面のキーごとに、プラグインの名前と core の関数の名前。
 * 画面の側だけ、端末の部分の読むだけの関数 (`reads`) の名前も持つ (面の `device` に出る)
 */
export type WatchedPlugins = {
  readonly [key in string]: {
    readonly name: string
    readonly coreFns: readonly string[]
    readonly deviceReads?: readonly string[]
  }
}

/** 端末の部分の読むだけの関数を呼ぶのに要るもの (画面の側だけが渡す) */
export type WatchDeviceSource = {
  /** 端末の部分の読むだけの関数を呼ぶ */
  callRead: (plugin: string, fn: string, args: unknown[]) => Promise<unknown>
  /** 端末固有の設定の変化 (`deviceLocalChanged`) を購読し、止める関数を返す */
  subscribeDeviceLocalChanged: (
    listener: (plugin: string) => void
  ) => () => void
}

/** 依存のうち、端末固有の設定の変化を表す名前 (プラグインの名前と重ならない) */
const deviceLocalPrefix = '\u0000deviceLocal:'
const deviceLocalKey = (plugin: string) => deviceLocalPrefix + plugin

/** 読む関数を実行し直すのに要るもの。本体の側 (plugin-runtime) と画面の側 (境の向こう) がそれぞれ渡す */
export type WatchSource = {
  /** プラグインの core の関数を呼ぶ (本体では operationLog の列で、画面の側では境の要求で) */
  callCore: (plugin: string, fn: string, args: unknown[]) => Promise<unknown>
  /** プラグインの名前から、自分と推移的な依存先の名前 */
  getDependencies: (plugin: string) => Iterable<string>
  /**
   * 検索する (`pluginRuntime.search`)。画面の側では境の要求で。`signal` が中止されたら、検索を打ち切る
   * (遅い検索は区切りの間で打ち切り、中止の理由で reject する)
   */
  search: (
    tree: SearchTree,
    page: SearchPage,
    signal?: AbortSignal
  ) => Promise<SearchResult>
  /** 読み込んだすべてのプラグインの名前 */
  getPluginNames: () => Iterable<string>
  /** applied になったプラグインの名前の知らせ (`changed`) を購読し、止める関数を返す */
  subscribeChanged: (
    listener: (plugins: readonly string[]) => void
  ) => () => void
  /** 端末の部分の読むだけの関数 (画面の側だけ) */
  device?: WatchDeviceSource
}

/** 読む関数が追跡用の面の次に受け取る、検索の口。追跡用の面と同じく、読む関数の実行が終わるまでだけ使える */
export type WatchSearch = {
  search: (tree: SearchTree, page: SearchPage) => Promise<SearchResult>
}

/** 読む関数の結果と例外の受け取り手 */
export type WatchReceivers<T> = {
  next: (value: T) => void
  error: (error: unknown) => void
}

/**
 * 読む関数 `fn` をすぐに 1 回実行し、結果を `next` に (例外か reject なら `error` に) 渡す。その後、依存に当たる `changed` が出るたびに実行し直す。
 * 止める関数を返す (change-notification の `watch` の振る舞い。本体と画面の側の `watch` がこれを使う)。
 * - `fn` は追跡用の面 (`plugins` のキーごとに `core` だけを持つ) を受け取る。その core の関数は `source.callCore` で呼び、Promise を返す
 * - 依存は、その実行で追跡用の面を通して呼んだ core のプラグインと、その推移的な依存先 (例外の前に呼んだものを含む)。実行のたびに求め直す
 * - 検索した実行は、読み込んだすべてのプラグインを依存にする (結果は、葉のプラグインに限らず、searchable に登録するどのプラグインの変化でも変わる)
 * - 画面の側では、面の `device` の関数 (端末の部分の `reads`) も呼べる。呼んだ実行は、そのプラグインの端末固有の設定の変化 (`deviceLocalChanged`) と、
 *   そのプラグインと推移的な依存先の `changed` を依存にする
 * - 実行中に依存に当たる `changed` が出たら、その実行の結果 (と例外) を渡さずに捨て、実行し直す (実行中の複数の `changed` は 1 回にまとめる)。
 *   依存は実行が終わるまで決まらないので、終わってから突き合わせる。`changed` の購読は最初の実行より先に始める
 *   (core の応答と `changed` の届く順が入れ替わっても取りこぼさない。入れ替わると余分に実行し直すことはある)
 * - 結果が前と同じでも `next` を呼ぶ。`next` と `error` が投げた例外は、`queueMicrotask` で投げ直して続ける
 * - 追跡用の面は、`fn` の返した Promise が決着するまでだけ使える (後で core を呼ぶと reject する)
 * - 止めた後は、実行中だった `fn` の結果も含めて受け取り手を呼ばず、`changed` の購読を止める
 * - 実行中の検索は、結果を捨てると決まったとき (実行中に、検索した実行の依存に当たる `changed` が出たとき) と止めたときに打ち切る
 *   (遅い検索が、捨てる結果のために続かないように。design text-search の Decision 7)
 */
export function watchReads<Face, T>(
  source: WatchSource,
  plugins: WatchedPlugins,
  fn: (face: Face, search: WatchSearch) => Promisable<T>,
  { next, error }: WatchReceivers<T>
): () => void {
  let state: 'waiting' | 'running' | 'stopped' = 'running'
  // 待機中の依存 (最後に結果を渡した実行の依存)
  let dependencies: ReadonlySet<string> = new Set()
  // 実行中に出た changed のプラグインの名前
  let changedWhileRunning = new Set<string>()
  // 実行中の検索を打ち切る (実行ごとに作り直す)
  let runAbort = new AbortController()
  // 実行中に検索したか
  let searched = false

  /** 受け取り手を呼ぶ。投げた例外は、未処理のエラーとして見えるように投げ直す */
  function deliver(receive: () => void) {
    try {
      receive()
    } catch (thrown) {
      queueMicrotask(() => {
        throw thrown
      })
    }
  }

  function run() {
    state = 'running'
    changedWhileRunning = new Set()
    runAbort = new AbortController()
    searched = false
    const { signal } = runAbort
    const touched = new Set<string>()
    let finished = false
    const search: WatchSource['search'] = async (tree, page) => {
      if (finished) {
        throw new Error(
          'search was called after the read function of watch finished'
        )
      }
      for (const name of source.getPluginNames()) {
        touched.add(name)
      }
      searched = true
      return await source.search(tree, page, signal)
    }
    const device = source.device
    const face = Object.fromEntries(
      Object.entries(plugins).map(([key, { name, coreFns, deviceReads }]) => [
        key,
        {
          ...(device && deviceReads
            ? {
                device: Object.fromEntries(
                  deviceReads.map((readFn) => [
                    readFn,
                    async (...args: unknown[]) => {
                      if (finished) {
                        throw new Error(
                          `${name}.device.${readFn} of the tracked face was called after the read function of watch finished`
                        )
                      }
                      touched.add(deviceLocalKey(name))
                      for (const dependency of source.getDependencies(name)) {
                        touched.add(dependency)
                      }
                      return await device.callRead(name, readFn, args)
                    },
                  ])
                ),
              }
            : {}),
          core: Object.fromEntries(
            coreFns.map((coreFn) => [
              coreFn,
              async (...args: unknown[]) => {
                if (finished) {
                  throw new Error(
                    `${name}.core.${coreFn} of the tracked face was called after the read function of watch finished`
                  )
                }
                for (const dependency of source.getDependencies(name)) {
                  touched.add(dependency)
                }
                return await source.callCore(name, coreFn, args)
              },
            ])
          ),
        },
      ])
    ) as Face

    function settle(receive: () => void) {
      finished = true
      if (state === 'stopped') {
        return
      }
      if ([...changedWhileRunning].some((name) => touched.has(name))) {
        run()
        return
      }
      dependencies = touched
      state = 'waiting'
      deliver(receive)
    }

    let result: Promise<T>
    try {
      result = Promise.resolve(fn(face, { search }))
    } catch (thrown) {
      result = Promise.reject(thrown)
    }
    result.then(
      (value) => settle(() => next(value)),
      (thrown: unknown) => settle(() => error(thrown))
    )
  }

  function onChanged(changed: readonly string[]) {
    if (state === 'running') {
      for (const name of changed) {
        changedWhileRunning.add(name)
      }
      // 検索した実行は読み込んだすべてのプラグインを依存にするので、この実行の結果は捨てると決まる
      if (
        searched &&
        changed.some((name) => !name.startsWith(deviceLocalPrefix))
      ) {
        runAbort.abort(new Error('the search was discarded by a change'))
      }
    } else if (
      state === 'waiting' &&
      changed.some((name) => dependencies.has(name))
    ) {
      run()
    }
  }
  const unsubscribes = [
    source.subscribeChanged(onChanged),
    ...(source.device
      ? [
          source.device.subscribeDeviceLocalChanged((plugin) =>
            onChanged([deviceLocalKey(plugin)])
          ),
        ]
      : []),
  ]
  run()

  return () => {
    if (state === 'stopped') {
      return
    }
    state = 'stopped'
    runAbort.abort(new Error('the watch was stopped'))
    // リスナは明示的に外す
    for (const unsubscribe of unsubscribes) {
      unsubscribe()
    }
  }
}
