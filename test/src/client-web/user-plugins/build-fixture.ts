/*
 * nomie の中のビルドのテストのソース (手本 nomie-plugin-sample と同じ形の、小さなプラグイン)
 */
const encoder = new TextEncoder()

/** 作者 f482 のメモのプラグインのソース (`src/` と `public/nomie-plugin.json`) */
export const memoSource: Record<string, string> = {
  'public/nomie-plugin.json': JSON.stringify({
    name: 'f482.memo',
    version: '1',
    apiVersion: 3,
    core: 'core.js',
    ui: 'ui.js',
    style: 'ui.css',
  }),
  'src/definition.ts': `
import { createTableDef, definePlugin } from '@nomie/plugin-api'
import { tableName } from './names'
export const memos = createTableDef(tableName, ({ string }) => ({ text: { type: string(), notNull: true } }), { primaryKey: ['text'] })
export const memoPlugin = definePlugin()
  .name('f482.memo')
  .table({ memos })
  .schema(({ string }) => ({ add: { version: 1, body: { text: string() } } }))
  .repository({
    read: ({ store }) => ({ list: async (): Promise<string[]> => (await store.table(memos).select\`ORDER BY text\`).map((row) => row.text) }),
    write: ({ store }) => ({ save: (text: string) => store.table(memos).saveAll([{ text }]) }),
  })
  .consumer(({ repo }) => ({ add: async (_meta, body) => { await repo.save(body.text) } }))
  .operation(() => ({ add: (text: string) => [{ text }] }))
  .core(({ repo }) => ({ list: () => repo.list() }))
  .define()
`,
  'src/names/index.ts': `export const tableName: string = 'f482__memos'\n`,
  'src/core.ts': `import { memoPlugin } from './definition'\nexport const plugins = [memoPlugin]\n`,
  'src/ui.ts': `
import { defineUi } from '@nomie/ui-api'
import { memoPlugin } from './definition'
import MemoScreen from './MemoScreen.vue'
import './extra.css'
export const memoUi = defineUi().name('f482.memo').plugins({ memo: memoPlugin }).screens({ list: { params: [] } }).define()
export const uiPlugins = [memoUi.implement({ list: MemoScreen })]
`,
  'src/MemoScreen.vue': `<script setup lang="ts">
import { UiButton } from '@nomie/ui-api'
import { shallowRef } from 'vue'
import Title from './Title.vue'
const count = shallowRef<number>(0)
</script>

<template>
  <section class="memo"><Title /><UiButton @click="count++">{{ count }}</UiButton></section>
</template>

<style scoped>
.memo { color: rgb(1, 2, 3); }
</style>
`,
  'src/Title.vue': `<template><h2>memo</h2></template>\n`,
  'src/extra.css': `.extra { margin: 0; }\n`,
}

/** ソースを、パス → 中身の表にする */
export function sourceFiles(
  source: Record<string, string>
): Map<string, Uint8Array> {
  return new Map(
    Object.entries(source).map(([path, text]) => [path, encoder.encode(text)])
  )
}
