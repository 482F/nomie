import {
  TerminalClosedError,
  TerminalSetupFailedError,
} from '@nomie/client-core/errors.ts'
import { createApp } from 'vue'
import './style.css'
import App from './App.vue'
import { terminal } from './terminal.ts'
import { installTerminal } from './workspace/use-workspace.ts'

// 端末の層をつないでから、アプリを組み立てて渡す (部品は useTerminal・useWorkspace で受け取る)。
// つなぐ途中と失敗の画面は ui-shell で作る。今はコンソールに出すだけ
terminal.then(
  (connected) => {
    const app = createApp(App)
    installTerminal(app, connected)
    app.mount('#app')
  },
  (e: unknown) => {
    if (e instanceof TerminalClosedError) {
      console.info('the terminal is closed (another tab took it over)', e)
    } else if (e instanceof TerminalSetupFailedError) {
      console.error('failed to set up the terminal', e.reason)
    } else {
      console.error(e)
    }
  }
)
