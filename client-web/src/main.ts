import { isTauri } from '@tauri-apps/api/core'
import { importBlobModule } from '@nomie/client-core/user-plugin/blob-module.ts'
import { createApp } from 'vue'
import { createWebHashHistory } from 'vue-router'
import './style.css'
import {
  backgroundSyncKey,
  connectBackgroundSync,
} from './shell/background-sync.ts'
import { createShellRouter } from './shell/router.ts'
import ShellRoot from './shell/ShellRoot.vue'
import { addUserUiPlugins } from './shell/ui-plugins.ts'
import DataFolderRoot from './tauri/DataFolderRoot.vue'
import { resetRegistrationSecret, startTerminal } from './terminal.ts'
import { userPluginsEnabled } from './user-plugins/enabled.ts'
import {
  addStyleElement,
  loadPageUserPlugins,
} from './user-plugins/page-load.ts'
import { pageShelf, setPageLoadResults } from './user-plugins/page-state.ts'

// アプリをすぐに作って描き、端末の層をつなぐ処理を外枠に渡す (つなぐ間と失敗の表示は外枠が出す)
// 保管庫の鍵を作り直す口は Tauri の中だけ (ブラウザ版は平文で、保管庫を使わない)
// Tauri 版は、データのフォルダを開いてから端末の層につなぐ (change tauri-data-folder。PC は見えない本体のウィンドウ、Android はこのページの Worker)。
// ブラウザ版は、このページの Worker が OPFS の本体を持つ。
// ブラウザ版は、本体の用意を始めてから、mount の前にユーザーのプラグインの写しの ui を読む (change user-plugins。URL の `safe` で開いたら読まない)
// CSP の違反をコンソールのエラーにする (web 版のビルドしたものだけが CSP を持つ。browser-check は console.error で失敗する)
document.addEventListener('securitypolicyviolation', (event) => {
  console.error(
    `CSP violation: ${event.violatedDirective} ${event.blockedURI}`,
    event.sourceFile,
    event.lineNumber
  )
})
const router = createShellRouter(createWebHashHistory())
if (isTauri()) {
  // Android 版だけにある裏での同期の口は、外枠の設定の部品が使う (ほかの版では null)
  createApp(DataFolderRoot, { resetSecret: resetRegistrationSecret })
    .provide(backgroundSyncKey, connectBackgroundSync())
    .use(router)
    .mount('#app')
} else {
  const terminal = startTerminal()
  if (userPluginsEnabled()) {
    setPageLoadResults(
      await loadPageUserPlugins({
        shelf: pageShelf(),
        importModule: importBlobModule,
        register: addUserUiPlugins,
        addStyle: addStyleElement,
      }).catch((error: unknown) => {
        console.error('failed to load the user plugins in the page', error)
        return new Map()
      })
    )
  }
  createApp(ShellRoot, { terminal, resetSecret: null })
    .use(router)
    .mount('#app')
}
