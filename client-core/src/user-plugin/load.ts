import { init, parse } from 'es-module-lexer/js'
import { InvalidPluginError, type BuiltWith } from './manifest.ts'
import { isCompatibleVersion, parseVersion } from './version-range.ts'

/*
 * ユーザーのプラグインの入口のテキストを、共有のモジュールへ書き換えて評価する (change user-plugins の design の Decision 2)。
 * 指定子が共有のモジュールの名前と完全に一致すれば、そのモジュールの名前空間を再 export する module の URL に書き換える。
 * 一致しない指定子 (相対・ほかの bare・subpath・URL・文字列でない動的な import) があれば、評価せずに失敗する (入口は 1 つのファイルにまとめてある)。
 * module のテキストから URL を作って評価する関数 (`importModule`) は呼ぶ側が渡す (ブラウザは blob:、Node のテストは data:、
 * Android の本体の QuickJS は名前を付けて宣言した module。change tauri-user-plugins)
 */

/** 共有のモジュール (指定子の名前 → 名前空間のオブジェクト) */
export type SharedModules = ReadonlyMap<string, object>

/**
 * module のテキストに URL (ほかの module の import の指定子に書ける名前) を付けて評価し、URL と名前空間を返す。
 * 再 export の module の URL を写しの指定子に書くので、URL は評価した module をそのまま指す
 */
export type ImportModule = (
  text: string
) => Promise<{ url: string; module: object }>

/**
 * 版を持つ共有のモジュールの名前 (change plugin-shared-libs の design の Decision 2)。
 * 写しの manifest の `builtWith` のうち、この名前だけを照らす (ほかの名前は無視する)
 */
export const versionedSharedModules = ['vue', 'vue-router'] as const

export type VersionedSharedModule = (typeof versionedSharedModules)[number]

/** 読み込む文脈の、版を持つ共有のモジュールの版 */
export type SharedVersions = Partial<Record<VersionedSharedModule, string>>

function isVersioned(specifier: string): specifier is VersionedSharedModule {
  return (versionedSharedModules as readonly string[]).includes(specifier)
}

/** Vue の実体にだけある内部の名前 (reactivity の ref と `@vue/shared` の ref の見分け)。共有の Vue を使う写しは書かない */
const bundledVueMarker = '__v_isRef'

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
  versions,
  importModule,
}: {
  shared: SharedModules
  /** 共有のモジュールのうち版を持つものの、この文脈の版 */
  versions: SharedVersions
  importModule: ImportModule
}) {
  const scope = crypto.randomUUID()
  const urls = new Map<string, Promise<string>>()

  /** 共有のモジュールの再 export の module の URL */
  function urlOf(specifier: string, namespace: object): Promise<string> {
    let url = urls.get(specifier)
    if (url === undefined) {
      const id = `${scope}:${specifier}`
      registry().set(id, namespace)
      url = importModule(reexportText(id, namespace)).then(({ url }) => url)
      urls.set(specifier, url)
    }
    return url
  }

  /** 版を持つ共有のモジュールを、写しをビルドした版と照らす */
  function checkVersion(
    specifier: VersionedSharedModule,
    builtWith: BuiltWith
  ) {
    const running = versions[specifier]
    if (running === undefined) {
      return
    }
    const built = builtWith[specifier]
    if (built === undefined) {
      throw new InvalidPluginError(
        `the module imports '${specifier}', but 'builtWith' of the manifest has no version of it: write the version the plugin was built with (the sample's vite config writes it)`
      )
    }
    const builtVersion = parseVersion(built)
    if (builtVersion === null) {
      throw new InvalidPluginError(
        `'builtWith' of the manifest has '${specifier}': ${JSON.stringify(built)}, which is not x.y.z`
      )
    }
    const runningVersion = parseVersion(running)
    if (runningVersion === null) {
      throw new Error(`the version of '${specifier}' is not x.y.z: ${running}`)
    }
    if (!isCompatibleVersion(runningVersion, builtVersion)) {
      throw new InvalidPluginError(
        `the plugin was built with ${specifier} ${built}, which this nomie (${specifier} ${running}) cannot run: rebuild it with the same major version and a minor version not newer than nomie's`
      )
    }
  }

  /**
   * 評価せずに入口のテキストを確かめ、import の一覧を返す: 共有に無い指定子、`builtWith` と合わない版、
   * (vue を共有に持つ文脈で) Vue の実体を抱えていること。どれも `InvalidPluginError`
   */
  async function check(text: string, builtWith: BuiltWith) {
    await init
    let imports
    try {
      ;[imports] = parse(text)
    } catch (error) {
      throw new InvalidPluginError(
        `failed to parse the module: ${String(error)}`
      )
    }
    if (shared.has('vue') && text.includes(bundledVueMarker)) {
      throw new InvalidPluginError(
        `the module contains Vue itself: mark 'vue' external in the build (nomie supplies it)`
      )
    }
    const checked: {
      start: number
      end: number
      dynamic: boolean
      specifier: string
      namespace: object
    }[] = []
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
      if (isVersioned(specifier)) {
        checkVersion(specifier, builtWith)
      }
      checked.push({
        start: entry.start,
        end: entry.end,
        dynamic: entry.type === 'dynamic',
        specifier,
        namespace,
      })
    }
    return checked
  }

  return {
    /** 評価せずに確かめる (取り込みが ui に使う)。通らなければ `InvalidPluginError` */
    async check(text: string, builtWith: BuiltWith): Promise<void> {
      await check(text, builtWith)
    },

    /**
     * 入口のテキストを確かめ (`check` と同じ)、書き換えて評価し、名前空間を返す。確かめに通らなければ `InvalidPluginError` で、評価せずに失敗する。
     * 評価の例外はそのまま投げる
     */
    async load(
      text: string,
      builtWith: BuiltWith
    ): Promise<{ [name in string]?: unknown }> {
      const imports = await check(text, builtWith)
      const replacements: { start: number; end: number; text: string }[] = []
      for (const entry of imports) {
        const url = await urlOf(entry.specifier, entry.namespace)
        // 静的な import の範囲は引用符の内側、動的な import の範囲は引用符を含む
        replacements.push({
          start: entry.start,
          end: entry.end,
          text: entry.dynamic ? JSON.stringify(url) : url,
        })
      }
      let rewritten = text
      for (const { start, end, text: replacement } of replacements.toSorted(
        (a, b) => b.start - a.start
      )) {
        rewritten =
          rewritten.slice(0, start) + replacement + rewritten.slice(end)
      }
      return (await importModule(rewritten)).module as {
        [name in string]?: unknown
      }
    },
  }
}

export type PluginLoader = ReturnType<typeof createPluginLoader>
