import { createApp } from 'vue'
import { createWebHashHistory } from 'vue-router'
import './style.css'
import {
  backgroundSyncKey,
  connectBackgroundSync,
} from './shell/background-sync.ts'
import { createShellRouter } from './shell/router.ts'
import ShellRoot from './shell/ShellRoot.vue'
import { terminal } from './terminal.ts'

// アプリをすぐに作って描き、端末の層をつなぐ処理を外枠に渡す (つなぐ間と失敗の表示は外枠が出す)
// Android 版だけにある裏での同期の口は、外枠の設定の部品が使う (ほかの版では null)
createApp(ShellRoot, { terminal })
  .provide(backgroundSyncKey, connectBackgroundSync())
  .use(createShellRouter(createWebHashHistory()))
  .mount('#app')
