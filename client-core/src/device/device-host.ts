import type { Json } from '@my/util/json/index.ts'
import { createQueue } from '../queue.ts'
import type {
  BlobRef,
  BlobWant,
  AnyDevicePart,
  FiringEvent,
  LoadedPlugin,
} from '../plugin/type.ts'
import type { DeviceLocalStore } from './device-local.ts'

/*
 * 端末の層の、プラグインの端末の部分 (`.device()`) を持つ所。端末の部分の関数は、プラグインごとの 1 本の列に通して呼ぶ。
 * 関数ごとに、呼び出しの間だけ使える context (端末固有の設定、中身を使うプラグインでは `refs`・`drop`) を渡す
 */

/** 中身の口のうち、端末の部分が使うもの。どれも中身の DB を待つ */
export type DeviceBlobsPort = {
  refs(plugin: string): Promise<BlobRef[]>
  drop(plugin: string, blobs: readonly string[]): Promise<{ kept: string[] }>
  /** 書く関数を呼び終えた (端末の部分の記憶が変わったかもしれないので、要る中身を作り直す) */
  afterAction(plugin: string): Promise<void>
}

/** 端末の部分を持つプラグイン 1 つ */
type Entry = {
  plugin: LoadedPlugin<any>
  part: AnyDevicePart
  /** 中身を使う (索引の提供者 `blobRefs` を宣言した) か */
  usesBlobs: boolean
  /** プラグインごとの 1 本の列 */
  queue: <T>(fn: () => Promise<T>) => Promise<T>
  /** 最後に成功した、この端末に要る中身の一覧。1 度も成功していなければ undefined */
  wants: BlobWant[] | undefined
}

/** 呼び出しが終わった後に context を使ったときのエラー */
export class DeviceContextEndedError extends Error {
  override name = 'DeviceContextEndedError'
  constructor() {
    super('the device context can only be used during the call')
  }
}

function isBlobWants(value: unknown): value is BlobWant[] {
  return (
    Array.isArray(value) &&
    value.every(
      (want: unknown) =>
        typeof want === 'object' &&
        want !== null &&
        typeof (want as BlobWant).blob === 'string' &&
        typeof (want as BlobWant).allowMetered === 'boolean'
    )
  )
}

export type DeviceHost = ReturnType<typeof createDeviceHost>

/**
 * 読み込んだプラグインの端末の部分を作る。`blobRefs` を宣言しないのに `wants` を返したプラグインは、
 * 端末の部分を使わずに (呼ぶと失敗する) 本体のコンソールに理由を出す
 *
 * @param options.usesBlobs プラグインが索引の提供者 `blobRefs` を宣言したか
 * @param options.coreOf 1 回の呼び出しごとに順に読む core
 * @param options.blobs 中身の口 (端末の部分を作った後で用意するので、呼ぶときに引く)
 */
export function createDeviceHost({
  plugins,
  usesBlobs,
  coreOf,
  deviceLocal,
  blobs,
}: {
  plugins: readonly LoadedPlugin<any>[]
  usesBlobs: (plugin: string) => boolean
  coreOf: (plugin: LoadedPlugin<any>) => {}
  deviceLocal: DeviceLocalStore
  blobs: () => DeviceBlobsPort
}) {
  const entries = new Map<string, Entry>()
  for (const plugin of plugins) {
    if (!plugin.device) {
      continue
    }
    const part = plugin.device({ core: coreOf(plugin) })
    const blob = usesBlobs(plugin.name)
    if (!blob && part.wants !== undefined) {
      console.error(
        `device of ${plugin.name} plugin returns wants, but the plugin does not declare the index blobRefs: the device part is not used`
      )
      continue
    }
    entries.set(plugin.name, {
      plugin,
      part,
      usesBlobs: blob,
      queue: createQueue(),
      wants: undefined,
    })
  }

  function entryOf(plugin: string): Entry {
    const entry = entries.get(plugin)
    if (entry === undefined) {
      throw new Error(`${plugin} plugin has no device part`)
    }
    return entry
  }

  /**
   * 呼び出しの間だけ使える context を作って `fn` を呼ぶ。`write` なら端末固有の設定を書け、`drop` を持つ。
   * 中身を使うプラグインには `refs` を渡す
   */
  async function withContext<T>(
    entry: Entry,
    write: boolean,
    fn: (context: any) => Promise<T> | T
  ): Promise<T> {
    let active = true
    const guard =
      <Args extends unknown[], R>(f: (...args: Args) => R) =>
      (...args: Args): R => {
        if (!active) {
          throw new DeviceContextEndedError()
        }
        return f(...args)
      }
    const name = entry.plugin.name
    const reader = {
      get: guard((key: string) => deviceLocal.get(name, key)),
    }
    const context: { [key in string]: unknown } = {
      deviceLocal: write
        ? {
            ...reader,
            set: guard((key: string, value: unknown) =>
              deviceLocal.set(name, key, value)
            ),
            update: guard(
              (key: string, update: (value: Json | undefined) => unknown) =>
                deviceLocal.update(name, key, update)
            ),
          }
        : reader,
    }
    if (entry.usesBlobs) {
      context['refs'] = guard(() => blobs().refs(name))
      if (write) {
        context['drop'] = guard((list: readonly string[]) =>
          blobs().drop(name, list)
        )
      }
    }
    try {
      return await fn(context)
    } finally {
      active = false
    }
  }

  return {
    /** 端末の部分を持つプラグインの名前 */
    plugins: (): string[] => [...entries.keys()],
    /** 端末の部分の、画面から呼ぶ関数の名前 (書く関数と読むだけの関数) */
    fnsOf(plugin: string): { actions: string[]; reads: string[] } {
      const part = entries.get(plugin)?.part
      return {
        actions: Object.keys(part?.actions ?? {}),
        reads: Object.keys(part?.reads ?? {}),
      }
    },
    /** 書く関数 (`actions`) を呼ぶ */
    async call(
      plugin: string,
      fn: string,
      args: readonly unknown[]
    ): Promise<unknown> {
      const entry = entryOf(plugin)
      const actions = entry.part.actions
      const action = Object.hasOwn(actions, fn) ? actions[fn] : undefined
      if (action === undefined) {
        throw new Error(
          `there is no device function '${fn}' in ${plugin} plugin`
        )
      }
      try {
        return await entry.queue(() =>
          withContext(entry, true, (context) => action(context, ...args))
        )
      } finally {
        // 列を出た後で (列の中で `wants` を待つと止まる)
        if (entry.part.wants) {
          await blobs().afterAction(plugin)
        }
      }
    },
    /** 読むだけの関数 (`reads`) を呼ぶ */
    read(
      plugin: string,
      fn: string,
      args: readonly unknown[]
    ): Promise<unknown> {
      const entry = entryOf(plugin)
      const reads = entry.part.reads ?? {}
      const read = Object.hasOwn(reads, fn) ? reads[fn] : undefined
      if (read === undefined) {
        throw new Error(
          `there is no device read function '${fn}' in ${plugin} plugin`
        )
      }
      return entry.queue(() =>
        withContext(entry, false, (context) => read(context, ...args))
      )
    },

    // --- 中身の口が使う ---

    /** `wants` を持つプラグインの名前 */
    wantingPlugins: (): string[] =>
      [...entries].flatMap(([name, { part }]) => (part.wants ? [name] : [])),
    /** 最後に成功した、この端末に要る中身の一覧。1 度も成功していなければ undefined */
    cachedWants: (plugin: string): readonly BlobWant[] | undefined =>
      entries.get(plugin)?.wants,
    /** 要る中身の一覧を作り直す。失敗したら、前に成功した一覧のままにして reject する */
    refreshWants(plugin: string): Promise<void> {
      const entry = entryOf(plugin)
      const wants = entry.part.wants
      if (wants === undefined) {
        return Promise.resolve()
      }
      return entry.queue(async () => {
        const list: unknown = await withContext(entry, false, (context) =>
          wants(context)
        )
        if (!isBlobWants(list)) {
          throw new Error('wants must return a list of { blob, allowMetered }')
        }
        // 列の中で写しを替える (同じ列の `drop` が外した中身を、古い一覧で戻さないように)
        entry.wants = list
      })
    },
    /** 写しから中身を外す (`drop` が、消す前に、取り寄せの要る一覧から外すため) */
    forgetWants(plugin: string, blobs: readonly string[]) {
      const entry = entries.get(plugin)
      if (entry?.wants) {
        const removed = new Set(blobs)
        entry.wants = entry.wants.filter(({ blob }) => !removed.has(blob))
      }
    },

    // --- 鳴らす土台が使う ---

    /** この端末で鳴らすもの。`firings` を書いていなければ空 */
    firingsOf(plugin: string): Promise<unknown> {
      const entry = entryOf(plugin)
      const firings = entry.part.firings
      return entry.queue(async () =>
        firings ? await withContext(entry, false, (c) => firings(c)) : []
      )
    },
    /** 鳴らす土台の側で起きたことを渡す。`settle` を書いていなければ何もしない */
    settle(plugin: string, events: readonly FiringEvent[]): Promise<void> {
      const entry = entryOf(plugin)
      const settle = entry.part.settle
      return entry.queue(async () => {
        if (settle) {
          await withContext(entry, true, (c) => settle(c, events))
        }
      })
    },
    /** `firings` か `settle` を持つプラグインの名前 */
    firingPlugins: (): string[] =>
      [...entries].flatMap(([name, { part }]) =>
        part.firings || part.settle ? [name] : []
      ),
  }
}
