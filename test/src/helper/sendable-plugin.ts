import { definePlugin } from '@nomie/client-core/plugin/definer/index.ts'

/*
 * 送り手に送らせてよい type を宣言したテスト用のプラグイン (change sender の画面のテスト)。
 * DOM のテストと、その本体の側の Worker (helper/host-worker.ts) の両方が読むので、本体の側の module を import しない
 */

export const feedPluginDef = definePlugin()
  .name('feed')
  .schema(({ string }) => ({
    addEntry: { version: 1, body: { id: string(), title: string() } },
    removeEntry: { version: 1, body: { id: string() } },
  }))
  .consumer(() => ({ async addEntry() {}, async removeEntry() {} }))
  .operation(() => ({
    addEntry: (id: string, title: string) => [{ id, title }],
    removeEntry: (id: string) => [{ id }],
  }))
  .sendable({ addEntry: true })
  .define()
