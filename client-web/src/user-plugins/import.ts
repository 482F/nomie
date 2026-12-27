import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import {
  admitUserPlugins,
  pluginsOf,
} from '@nomie/client-core/user-plugin/admit.ts'
import { assertNoSameVersionChange } from '@nomie/client-core/user-plugin/compat.ts'
import {
  hostSharedModules,
  hostSharedVersions,
} from '@nomie/client-core/user-plugin/host-load.ts'
import {
  createPluginLoader,
  type ImportModule,
} from '@nomie/client-core/user-plugin/load.ts'
import {
  filesOf,
  InvalidPluginError,
} from '@nomie/client-core/user-plugin/manifest.ts'
import {
  copyFilesOf,
  manifestFileName,
  parseManifestData,
  type CopyFiles,
  type CopySource,
  type PluginShelf,
} from '@nomie/client-core/user-plugin/shelf.ts'
import { createPageLoader } from './page-load.ts'

/*
 * プラグインの画面が写しを取り込む (change user-plugins の design の Decision 2・9)。
 * 取り込む前に、ページで core を読み込んで、本体と同じ照らし合わせ (名前の規則・ビルトインとの重なり) と、
 * 前の版との形式の比べ (同じ版で body のスキーマを変えていないか) をする (本体の用意を失敗させる写しを、置き場所に入れない)
 */

const decoder = new TextDecoder()

/** フォルダから選んだファイル (`webkitRelativePath` は `<フォルダ>/<ファイル名>`) から、フォルダの直下のファイルを読む */
export async function readFolderFiles(
  files: Iterable<{
    webkitRelativePath: string
    arrayBuffer(): Promise<ArrayBuffer>
  }>
): Promise<{ label: string; files: Map<string, Uint8Array> }> {
  const read = new Map<string, Uint8Array>()
  let label = ''
  for (const file of files) {
    const [folder = '', name, ...rest] = file.webkitRelativePath.split('/')
    if (name === undefined || rest.length > 0) {
      continue
    }
    label = folder
    read.set(name, new Uint8Array(await file.arrayBuffer()))
  }
  return { label, files: read }
}

/** https の manifest の URL から、manifest と入口のファイルを取得する。URL が https でなければ `InvalidPluginError` */
export async function fetchCopyFiles(
  manifestUrl: string,
  fetcher: typeof fetch = fetch
): Promise<Map<string, Uint8Array>> {
  let url: URL
  try {
    url = new URL(manifestUrl)
  } catch {
    throw new InvalidPluginError(`not a URL: ${manifestUrl}`)
  }
  if (url.protocol !== 'https:') {
    throw new InvalidPluginError(`the URL must be https: ${manifestUrl}`)
  }
  const get = async (target: URL) => {
    const response = await fetcher(target, { cache: 'no-store' })
    if (!response.ok) {
      throw new InvalidPluginError(
        `failed to fetch ${target.href}: ${response.status}`
      )
    }
    return new Uint8Array(await response.arrayBuffer())
  }
  const manifestData = await get(url)
  const manifest = parseManifestData(manifestData)
  const files = new Map([[manifestFileName, manifestData]])
  for (const file of filesOf(manifest)) {
    files.set(file, await get(new URL(file, url)))
  }
  return files
}

/** 写しの core を、本体と同じ共有のモジュールで読み込み、定義の配列を返す (core が無ければ空) */
async function loadCore(copy: CopyFiles, importModule: ImportModule) {
  const { core } = copy.manifest
  if (core === null) {
    return { module: null, plugins: [] }
  }
  const loader = createPluginLoader({
    shared: hostSharedModules,
    versions: hostSharedVersions,
    importModule,
  })
  const module = await loader.load(
    decoder.decode(copy.files.get(core)),
    copy.manifest.builtWith
  )
  return { module, plugins: pluginsOf(module) }
}

/**
 * ファイル (manifest を含む) を確かめて置き場所に取り込む。確かめに通らなければ、置き場所を変えずに例外 (`InvalidPluginError` か、core の評価の例外)
 *
 * @returns 写しの名前と、前の版から変わったファイルの名前
 */
export async function importCopy({
  shelf,
  files,
  source,
  importModule,
}: {
  shelf: PluginShelf
  files: ReadonlyMap<string, Uint8Array>
  source: CopySource
  importModule: ImportModule
}): Promise<{ name: string; changed: string[] }> {
  const copy = copyFilesOf(files)
  const { name, ui } = copy.manifest
  if (ui !== null) {
    // ui は評価せずに、ページの共有のモジュールと版で確かめる (change plugin-shared-libs の design の Decision 2・3)
    await createPageLoader(importModule).check(
      decoder.decode(copy.files.get(ui)),
      copy.manifest.builtWith
    )
  }
  const next = await loadCore(copy, importModule)
  if (next.module !== null) {
    const result = admitUserPlugins(Object.values(builtinPluginDefs), [
      { name, manifest: copy.manifest, module: next.module },
    ]).results.get(name)
    if (result?.status === 'failed') {
      throw new InvalidPluginError(result.error.message)
    }
  }
  const previous = await shelf.readCurrentIfAny(name)
  if (previous !== null) {
    assertNoSameVersionChange(
      (await loadCore(previous, importModule)).plugins,
      next.plugins
    )
  }
  return await shelf.install(copy, source, files.get(manifestFileName)!)
}
