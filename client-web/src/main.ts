import { isTauri } from '@tauri-apps/api/core'
import { createApp } from 'vue'
import { createWebHashHistory } from 'vue-router'
import './style.css'
import { createShellRouter } from './shell/router.ts'
import ShellRoot from './shell/ShellRoot.vue'
import { resetRegistrationSecret, terminal } from './terminal.ts'

// アプリをすぐに作って描き、端末の層をつなぐ処理を外枠に渡す (つなぐ間と失敗の表示は外枠が出す)
// 保管庫の鍵を作り直す口は Tauri の中だけ (ブラウザ版は平文で、保管庫を使わない)
createApp(ShellRoot, {
  terminal,
  resetSecret: isTauri() ? resetRegistrationSecret : null,
})
  .use(createShellRouter(createWebHashHistory()))
  .mount('#app')
