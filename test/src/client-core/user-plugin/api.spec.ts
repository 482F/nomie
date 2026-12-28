import { describe, expect, test } from 'vitest'
import * as pluginApi from '@nomie/client-core/plugin-api.ts'

/*
 * 公開する API の入口の export の名前を固定する (change user-plugins の design の Decision 3)。
 * 名前を消すか変えたらここが落ちる。そのときは manifest の `apiVersion` (user-plugin/manifest.ts) を上げるかを決めてから、一覧を直す。
 * 名前を足すだけなら上げずに一覧に足す。型の変化はここでは落とせない
 */
describe('公開する API の入口', () => {
  test('@nomie/plugin-api の名前', () => {
    expect(Object.keys(pluginApi).toSorted()).toStrictEqual([
      'RebuildRequiredError',
      'UnsupportedOperationError',
      'WaitingError',
      'blobRefs',
      'compareOperations',
      'createIndexTableDef',
      'createTableDef',
      'defineIndex',
      'definePlugin',
      'file',
      'fileTable',
      'keepAll',
      'message',
      'messageTable',
      'raw',
      'searchable',
      'searchableTable',
      'tag',
      'tagTable',
      'text',
      'textTable',
      'user',
      'userTable',
    ])
  })
})
