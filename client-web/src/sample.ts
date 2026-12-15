import { tagPluginDef } from '@nomie/client-core/plugin/builtin/tag/index.ts'

/** 動作確認の見本のワークスペースの接続の設定 (ui-shell で置き換える) */
export const sample = {
  server: { url: 'ws://localhost:25891', pass: 'asdf' },
  workspace: { name: 'sample', pass: 'sample' },
}

/** 見本のワークスペースで使う定義の組 */
export const sampleDefs = { tag: tagPluginDef }
