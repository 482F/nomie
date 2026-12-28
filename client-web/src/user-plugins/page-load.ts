import * as pluginApi from '@nomie/client-core/plugin-api.ts'
import type { CopyResult } from '@nomie/client-core/user-plugin/admit.ts'
import {
  loadTimeoutMs,
  withTimeout,
} from '@nomie/client-core/user-plugin/host-load.ts'
import {
  createPluginLoader,
  type ImportModule,
  type VersionedSharedModule,
} from '@nomie/client-core/user-plugin/load.ts'
import type { PluginShelf } from '@nomie/client-core/user-plugin/shelf.ts'
import * as vue from 'vue'
import * as vueRouter from 'vue-router'
import { version as vueRouterVersion } from 'vue-router/package.json'
import type { UiPlugin } from '../ui/define-ui.ts'
import * as uiApi from '../ui/plugin-api.ts'
import { uiPluginsOf } from '../shell/ui-plugins.ts'

/*
 * ページが mount の前に、写しの ui と見た目 (style) を読む (change user-plugins の design の Decision 5)。
 * 読めない写しと、UI プラグインの名前が重なる写しは登録せず、その写しの失敗とする (プラグインの画面に出す)
 */

/** ページの共有のモジュール */
export const pageSharedModules: ReadonlyMap<string, object> = new Map<
  string,
  object
>([
  ['@nomie/plugin-api', pluginApi],
  ['@nomie/ui-api', uiApi],
  ['vue', vue],
  ['vue-router', vueRouter],
])

/**
 * ページの共有のモジュールのうち版を持つものの版 (change plugin-shared-libs の design の Decision 2)。
 * 写しの manifest の `builtWith` と照らす。nomie の中のビルドは、写しの `builtWith` をこの版で書く
 */
export const pageSharedVersions: Record<VersionedSharedModule, string> = {
  'vue': vue.version,
  'vue-router': vueRouterVersion,
}

/** ページの写しの読み込み手 */
export function createPageLoader(importModule: ImportModule) {
  return createPluginLoader({
    shared: pageSharedModules,
    versions: pageSharedVersions,
    importModule,
  })
}

const decoder = new TextDecoder()

function summaryOf(error: unknown): { name: string; message: string } {
  return error instanceof Error
    ? { name: error.name, message: error.message }
    : { name: 'Error', message: String(error) }
}

/**
 * 写しの一覧の ui と style を読む。写しごとの結果 (ui も style も無い写しは読まずに成功) を返す
 *
 * @param register 写しの UI プラグインを登録に加える (加えられなければ例外)
 * @param addStyle 写しの style の CSS をページに足す
 */
export async function loadPageUserPlugins({
  shelf,
  importModule,
  register,
  addStyle,
  timeoutMs = loadTimeoutMs,
}: {
  shelf: PluginShelf
  importModule: ImportModule
  register: (copyName: string, plugins: readonly UiPlugin[]) => void
  addStyle: (copyName: string, css: string) => void
  timeoutMs?: number
}): Promise<Map<string, CopyResult>> {
  const loader = createPageLoader(importModule)
  const results = new Map<string, CopyResult>()
  for (const { name, manifest } of await shelf.list()) {
    try {
      if (manifest.ui !== null || manifest.style !== null) {
        const copy = await shelf.read(name)
        if (manifest.ui !== null) {
          const text = decoder.decode(copy.files.get(manifest.ui))
          const module = await withTimeout(
            loader.load(text, manifest.builtWith),
            timeoutMs,
            name
          )
          register(name, uiPluginsOf(module))
        }
        if (manifest.style !== null) {
          addStyle(name, decoder.decode(copy.files.get(manifest.style)))
        }
      }
      results.set(name, { status: 'admitted' })
    } catch (error) {
      console.error(`failed to load the ui of the plugin ${name}`, error)
      results.set(name, { status: 'failed', error: summaryOf(error) })
    }
  }
  return results
}

/** `<style>` の要素に CSS を入れて `<head>` に足す (CSP の style-src の unsafe-inline で通る) */
export function addStyleElement(copyName: string, css: string): void {
  const element = document.createElement('style')
  element.dataset['nomiePlugin'] = copyName
  element.textContent = css
  document.head.append(element)
}
