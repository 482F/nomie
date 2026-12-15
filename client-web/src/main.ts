import { createApp } from 'vue'
import { createWebHashHistory } from 'vue-router'
import './style.css'
import { createShellRouter } from './shell/router.ts'
import ShellRoot from './shell/ShellRoot.vue'
import { terminal } from './terminal.ts'

// アプリをすぐに作って描き、端末の層をつなぐ処理を外枠に渡す (つなぐ間と失敗の表示は外枠が出す)
createApp(ShellRoot, { terminal })
  .use(createShellRouter(createWebHashHistory()))
  .mount('#app')
