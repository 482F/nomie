import { init, parse } from 'es-module-lexer/js'
import { InvalidPluginError } from './manifest.ts'

/*
 * ユーザーのプラグインの入口のテキストを、共有のモジュールへ書き換えて評価する (change user-plugins の design の Decision 2)。
 * 指定子が共有のモジュールの名前と完全に一致すれば、そのモジュールの名前空間を再 export する module の URL に書き換える。
 * 一致しない指定子 (相対・ほかの bare・subpath・URL・文字列でない動的な import) があれば、評価せずに失敗する (入口は 1 つのファイルにまとめてある)。
 * module のテキストから URL を作る関数 (`importModule`) は呼ぶ側が渡す (ブラウザは blob:、Node のテストは data:)
 */

/** 共有のモジュール (指定子の名前 → 名前空間のオブジェクト) */
export type SharedModules = ReadonlyMap<string, object>

/** module のテキストを評価して名前空間を返す */
export type ImportModule = (text: string) => Promise<object>

/** 再 export の module が名前空間を引く大域の表の鍵 */
const registryKey = Symbol.for('nomie.shared-modules')

type Registry = Map<string, object>

function registry(): Registry {
  const holder = globalThis as { [registryKey]?: Registry }
  holder[registryKey] ??= new Map()
  return holder[registryKey]
}

const identifierPattern = /^[A-Za-z_$][A-Za-z0-9_$]*$/

/** 共有のモジュールの名前空間を再 export する module のテキスト */
function reexportText(id: string, namespace: object): string {
  const names = Object.keys(namespace).filter(
    (name) => name !== 'default' && identifierPattern.test(name)
  )
  const lines = [
    `const m = globalThis[Symbol.for('nomie.shared-modules')].get(${JSON.stringify(id)});`,
  ]
  if (names.length > 0) {
    lines.push(`export const { ${names.join(', ')} } = m;`)
  }
  if ('default' in namespace) {
    lines.push('export default m.default;')
  }
  return lines.join('\n')
}

/**
 * 共有のモジュールを使う読み込み手。共有のモジュールごとの再 export の module は、読み込み手ごとに 1 回だけ作る。
 * 大域の表には、読み込み手ごとの鍵で名前空間を置く (同じ文脈の別の読み込み手と混ざらない)
 */
export function createPluginLoader({
  shared,
  importModule,
}: {
  shared: SharedModules
  importModule: ImportModule
}) {
  const scope = crypto.randomUUID()
  const urls = new Map<string, Promise<string>>()

  /** 共有のモジュールの再 export の module の URL (import.meta.url で受け取る) */
  function urlOf(specifier: string, namespace: object): Promise<string> {
    let url = urls.get(specifier)
    if (url === undefined) {
      const id = `${scope}:${specifier}`
      registry().set(id, namespace)
      url = importModule(
        `${reexportText(id, namespace)}\nexport const __nomieSharedUrl = import.meta.url;`
      ).then(
        (module) => (module as { __nomieSharedUrl: string }).__nomieSharedUrl
      )
      urls.set(specifier, url)
    }
    return url
  }

  return {
    /**
     * 入口のテキストを書き換えて評価し、名前空間を返す。共有に無い指定子があれば `InvalidPluginError` で、評価せずに失敗する。
     * 評価の例外はそのまま投げる
     */
    async load(text: string): Promise<{ [name in string]?: unknown }> {
      await init
      let imports
      try {
        ;[imports] = parse(text)
      } catch (error) {
        throw new InvalidPluginError(
          `failed to parse the module: ${String(error)}`
        )
      }
      const replacements: { start: number; end: number; text: string }[] = []
      for (const entry of imports) {
        if (entry.type === 'import-meta') {
          continue
        }
        const { specifier } = entry
        if (specifier === undefined) {
          throw new InvalidPluginError(
            'the module has a dynamic import whose specifier is not a string'
          )
        }
        const namespace = shared.get(specifier)
        if (namespace === undefined) {
          throw new InvalidPluginError(
            `the module imports '${specifier}', which is not a shared module (${[...shared.keys()].join(', ')})`
          )
        }
        const url = await urlOf(specifier, namespace)
        // 静的な import の範囲は引用符の内側、動的な import の範囲は引用符を含む
        replacements.push({
          start: entry.start,
          end: entry.end,
          text: entry.type === 'dynamic' ? JSON.stringify(url) : url,
        })
      }
      let rewritten = text
      for (const { start, end, text: replacement } of replacements.toSorted(
        (a, b) => b.start - a.start
      )) {
        rewritten =
          rewritten.slice(0, start) + replacement + rewritten.slice(end)
      }
      return (await importModule(rewritten)) as { [name in string]?: unknown }
    },
  }
}

export type PluginLoader = ReturnType<typeof createPluginLoader>
