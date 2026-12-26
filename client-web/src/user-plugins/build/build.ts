import {
  InvalidPluginError,
  type PluginManifest,
} from '@nomie/client-core/user-plugin/manifest.ts'
import {
  manifestFileName,
  parseManifestData,
} from '@nomie/client-core/user-plugin/shelf.ts'
import type { SourceFiles } from './source.ts'

/*
 * nomie の中でソースから写しをビルドする (change user-plugins の 2 段目)。
 * 約束 (手本 nomie-plugin-sample と同じ形): manifest は `public/nomie-plugin.json` (無ければ根の `nomie-plugin.json`)、
 * core の入口は `src/core.ts` (か `.js`)、ui の入口は `src/ui.ts` (か `.js`)。
 * import できるのは相対のパスと、nomie の共有のモジュール (external にする) だけ (npm のパッケージの解決はしない)。
 * `.vue` は Vue の SFC のコンパイラで、`.css` と SFC の style は集めて manifest の `style` のファイルにする
 */

/** esbuild の口のうち使うもの (ブラウザは esbuild-wasm、テストは Node の esbuild-wasm) */
export type EsbuildApi = {
  build(options: {
    entryPoints: string[]
    bundle: true
    write: false
    format: 'esm'
    platform: 'browser'
    target: string
    outdir: string
    logLevel: 'silent'
    plugins: EsbuildPlugin[]
  }): Promise<{ outputFiles: { path: string; text: string }[] }>
}

/** esbuild の plugin (使う口だけ) */
export type EsbuildPlugin = {
  name: string
  setup(build: {
    onResolve(
      options: { filter: RegExp },
      callback: (args: { path: string; importer: string; kind: string }) => {
        path: string
        namespace?: string
        external?: boolean
      }
    ): void
    onLoad(
      options: { filter: RegExp; namespace: string },
      callback: (args: {
        path: string
      }) => Promise<{ contents: string; loader: 'ts' | 'js' | 'json' }>
    ): void
  }): void
}

/** Vue の SFC を JS と CSS にする口 (`compileSfc` を `@vue/compiler-sfc` で作る) */
export type CompileSfc = (
  source: string,
  filename: string
) => { code: string; lang: 'ts' | 'js'; css: string[] }

/** ビルドで external にする、nomie の共有のモジュール */
export const sharedSpecifiers: readonly string[] = [
  '@nomie/plugin-api',
  '@nomie/ui-api',
  'vue',
  'vue-router',
]

const decoder = new TextDecoder()
const encoder = new TextEncoder()
const namespace = 'nomie-source'

/** `dir` からの相対のパスを、根からのパスにする (`..` で根の外に出たら null) */
function join(dir: string, relative: string): string | null {
  const segments = dir === '' ? [] : dir.split('/')
  for (const segment of relative.split('/')) {
    if (segment === '..') {
      if (segments.length === 0) {
        return null
      }
      segments.pop()
    } else if (segment !== '.' && segment !== '') {
      segments.push(segment)
    }
  }
  return segments.join('/')
}

function dirOf(path: string) {
  return path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''
}

const candidates = ['', '.ts', '.js', '.vue', '/index.ts', '/index.js']

/** ソースのファイルだけを読む esbuild の plugin。読んだ CSS を `css` に足す */
function sourcePlugin(
  files: SourceFiles,
  compileSfc: CompileSfc,
  css: string[]
): EsbuildPlugin {
  return {
    name: 'nomie-source',
    setup(build) {
      build.onResolve({ filter: /.*/ }, ({ path, importer, kind }) => {
        if (sharedSpecifiers.includes(path)) {
          return { path, external: true }
        }
        const base = kind === 'entry-point' ? '' : dirOf(importer)
        const isRelative = path.startsWith('./') || path.startsWith('../')
        const target =
          kind === 'entry-point' ? path : isRelative ? join(base, path) : null
        if (target === null) {
          throw new InvalidPluginError(
            `${importer} imports '${path}': the build in nomie only resolves relative paths and the shared modules (${sharedSpecifiers.join(', ')})`
          )
        }
        const found = candidates
          .map((suffix) => target + suffix)
          .find((candidate) => files.has(candidate))
        if (found === undefined) {
          throw new InvalidPluginError(
            `${importer} imports '${path}', which is not in the source`
          )
        }
        return { path: found, namespace }
      })
      build.onLoad({ filter: /.*/, namespace }, async ({ path }) => {
        const text = decoder.decode(files.get(path))
        if (path.endsWith('.vue')) {
          const compiled = compileSfc(text, path)
          css.push(...compiled.css)
          return { contents: compiled.code, loader: compiled.lang }
        }
        if (path.endsWith('.css')) {
          css.push(text)
          return { contents: '', loader: 'js' }
        }
        if (path.endsWith('.json')) {
          return { contents: text, loader: 'json' }
        }
        return { contents: text, loader: path.endsWith('.ts') ? 'ts' : 'js' }
      })
    },
  }
}

/** 入口の候補 (`src/<名前>.ts` か `.js`) からソースにあるもの */
function entryOf(files: SourceFiles, name: 'core' | 'ui'): string {
  const entry = [`src/${name}.ts`, `src/${name}.js`].find((path) =>
    files.has(path)
  )
  if (entry === undefined) {
    throw new InvalidPluginError(
      `the manifest has '${name}' but the source has no src/${name}.ts`
    )
  }
  return entry
}

/** ソースの manifest (`public/nomie-plugin.json` か `nomie-plugin.json`) */
export function sourceManifestOf(files: SourceFiles): {
  manifest: PluginManifest
  data: Uint8Array
} {
  const data =
    files.get(`public/${manifestFileName}`) ?? files.get(manifestFileName)
  if (data === undefined) {
    throw new InvalidPluginError(
      `the source has neither public/${manifestFileName} nor ${manifestFileName}`
    )
  }
  return { manifest: parseManifestData(data), data }
}

/**
 * ソースから写しのファイル (manifest と入口) をビルドする。ビルドの誤りは `InvalidPluginError` (esbuild の誤りの文を含む)
 */
export async function buildCopy({
  files,
  esbuild,
  compileSfc,
}: {
  files: SourceFiles
  esbuild: EsbuildApi
  compileSfc: CompileSfc
}): Promise<Map<string, Uint8Array>> {
  const { manifest, data } = sourceManifestOf(files)
  const output = new Map<string, Uint8Array>([[manifestFileName, data]])
  const css: string[] = []
  for (const name of ['core', 'ui'] as const) {
    const file = manifest[name]
    if (file === null) {
      continue
    }
    let result
    try {
      result = await esbuild.build({
        entryPoints: [entryOf(files, name)],
        bundle: true,
        write: false,
        format: 'esm',
        platform: 'browser',
        target: 'es2022',
        outdir: 'out',
        logLevel: 'silent',
        plugins: [sourcePlugin(files, compileSfc, name === 'ui' ? css : [])],
      })
    } catch (error) {
      if (error instanceof InvalidPluginError) {
        throw error
      }
      throw new InvalidPluginError(
        `failed to build ${name}: ${error instanceof Error ? error.message : String(error)}`
      )
    }
    const js = result.outputFiles.find((out) => out.path.endsWith('.js'))
    if (js === undefined) {
      throw new InvalidPluginError(`the build of ${name} has no output`)
    }
    output.set(file, encoder.encode(js.text))
  }
  if (manifest.style !== null) {
    output.set(manifest.style, encoder.encode(css.join('\n')))
  }
  return output
}
