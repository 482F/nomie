import { isTauri } from '@tauri-apps/api/core'
import { createApp } from 'vue'
import { createWebHashHistory } from 'vue-router'
import './style.css'
import { createShellRouter } from './shell/router.ts'
import ShellRoot from './shell/ShellRoot.vue'
import DataFolderRoot from './tauri/DataFolderRoot.vue'
import { resetRegistrationSecret, startTerminal } from './terminal.ts'

// アプリをすぐに作って描き、端末の層をつなぐ処理を外枠に渡す (つなぐ間と失敗の表示は外枠が出す)
// 保管庫の鍵を作り直す口は Tauri の中だけ (ブラウザ版は平文で、保管庫を使わない)
// Tauri の PC 版は、データのフォルダを開いてから、見えない本体のウィンドウに中継でつなぐ (change tauri-data-folder)。
// Android 版とブラウザ版は、このページの Worker が本体を持つ
const tauriDesktop = isTauri() && !/Android/.test(navigator.userAgent)
const router = createShellRouter(createWebHashHistory())
if (tauriDesktop) {
  createApp(DataFolderRoot, { resetSecret: resetRegistrationSecret })
    .use(router)
    .mount('#app')
} else {
  createApp(ShellRoot, {
    terminal: startTerminal(),
    resetSecret: isTauri() ? resetRegistrationSecret : null,
  })
    .use(router)
    .mount('#app')
}
