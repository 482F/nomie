import type {
  BlobWant,
  DeviceContext,
  DevicePart,
  LoadedPlugin,
} from '../plugin/type.ts'

/** 端末の部分を持つプラグイン 1 つ */
export type DevicePartEntry = {
  plugin: string
  part: DevicePart
  /** 最後に成功した、この端末に要る中身の一覧。1 度も成功していなければ undefined */
  wants: readonly BlobWant[] | undefined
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

/** 読み込んだプラグインの端末の部分を作る。書いていないプラグインは含めない */
export function createDeviceParts(
  plugins: Iterable<LoadedPlugin<any>>,
  contextOf: (plugin: LoadedPlugin<any>) => DeviceContext
): Map<string, DevicePartEntry> {
  return new Map(
    [...plugins].flatMap((plugin) =>
      plugin.device
        ? [
            [
              plugin.name,
              {
                plugin: plugin.name,
                part: plugin.device(contextOf(plugin)),
                wants: undefined,
              },
            ] as const,
          ]
        : []
    )
  )
}

/** 要る中身の一覧を作り直す。失敗したら、前に成功した一覧のままにして reject する */
export async function refreshWants(entry: DevicePartEntry): Promise<void> {
  const wants: unknown = await entry.part.wants()
  if (!isBlobWants(wants)) {
    throw new Error('wants must return a list of { blob, allowMetered }')
  }
  entry.wants = wants
}

/**
 * プラグインごとの一覧を、先頭から交互に並べた 1 つの一覧にする (番号 → 従量制でも取るか)。
 * 同じ中身は先に現れた位置に置き、どれか 1 つでも従量制でも取るとしていれば、そうする
 */
export function mergeWants(
  lists: readonly (readonly BlobWant[])[]
): Map<string, boolean> {
  const merged = new Map<string, boolean>()
  const longest = Math.max(0, ...lists.map(({ length }) => length))
  for (let i = 0; i < longest; i++) {
    for (const list of lists) {
      const want = list[i]
      if (want) {
        merged.set(
          want.blob,
          want.allowMetered || merged.get(want.blob) === true
        )
      }
    }
  }
  return merged
}
