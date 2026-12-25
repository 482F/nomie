import { isTauri } from '@tauri-apps/api/core'
import { createApp } from 'vue'
import { createWebHashHistory } from 'vue-router'
import './style.css'
import {
  backgroundSyncKey,
  connectBackgroundSync,
} from './shell/background-sync.ts'
import { createShellRouter } from './shell/router.ts'
import ShellRoot from './shell/ShellRoot.vue'
import DataFolderRoot from './tauri/DataFolderRoot.vue'
import { resetRegistrationSecret, startTerminal } from './terminal.ts'

// アプリをすぐに作って描き、端末の層をつなぐ処理を外枠に渡す (つなぐ間と失敗の表示は外枠が出す)
// 保管庫の鍵を作り直す口は Tauri の中だけ (ブラウザ版は平文で、保管庫を使わない)
// Tauri 版は、データのフォルダを開いてから端末の層につなぐ (change tauri-data-folder。PC は見えない本体のウィンドウ、Android はこのページの Worker)。
// ブラウザ版は、このページの Worker が OPFS の本体を持つ
const router = createShellRouter(createWebHashHistory())
if (isTauri()) {
  // Android 版だけにある裏での同期の口は、外枠の設定の部品が使う (ほかの版では null)
  createApp(DataFolderRoot, { resetSecret: resetRegistrationSecret })
    .provide(backgroundSyncKey, connectBackgroundSync())
    .use(router)
    .mount('#app')
} else {
  createApp(ShellRoot, {
    terminal: startTerminal(),
    resetSecret: null,
  })
    .use(router)
    .mount('#app')
}
