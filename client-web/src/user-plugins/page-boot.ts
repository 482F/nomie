import { importBlobModule } from '@nomie/client-core/user-plugin/blob-module.ts'
import { addUserUiPlugins } from '../shell/ui-plugins.ts'
import { addStyleElement, loadPageUserPlugins } from './page-load.ts'
import { pageShelf, setPageLoadResults } from './page-state.ts'

/*
 * ページが描く前に、写しの ui と見た目を 1 回だけ読む (change user-plugins の Decision 5、change tauri-user-plugins)。
 * web 版は本体の用意を始めてから、Tauri 版はデータのフォルダを開いてから呼ぶ。2 回目からは何もしない
 * (写しの UI プラグインはページの登録に残るので、読み直すにはページを読み直す)
 */

let loading: Promise<void> | null = null

export function loadPageUserPluginsOnce(): Promise<void> {
  loading ??= loadPageUserPlugins({
    shelf: pageShelf(),
    importModule: importBlobModule,
    register: addUserUiPlugins,
    addStyle: addStyleElement,
  }).then(setPageLoadResults, (error: unknown) => {
    console.error('failed to load the user plugins in the page', error)
    setPageLoadResults(new Map())
  })
  return loading
}
