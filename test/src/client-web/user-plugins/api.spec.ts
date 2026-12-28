import * as uiApi from '@nomie/client-web/src/ui/plugin-api.ts'
import { pageSharedModules } from '@nomie/client-web/src/user-plugins/page-load.ts'
import { describe, expect, test } from 'vitest'

/*
 * ページの共有のモジュールの名前と、`@nomie/ui-api` の export の名前を固定する (change user-plugins の design の Decision 3)。
 * 名前を消すか変えたらここが落ちる。そのときは manifest の `apiVersion` を上げるかを決めてから、一覧を直す (足すだけなら一覧に足す)
 */
describe('ページの共有のモジュール', () => {
  test('指定子の名前', () => {
    expect([...pageSharedModules.keys()]).toStrictEqual([
      '@nomie/plugin-api',
      '@nomie/ui-api',
      'vue',
      'vue-router',
    ])
  })

  test('@nomie/ui-api の名前', () => {
    expect(Object.keys(uiApi).toSorted()).toStrictEqual([
      'UiButton',
      'UiChip',
      'UiConfirmDialog',
      'UiFolderPicker',
      'UiIcon',
      'UiMenu',
      'UiRating',
      'UiSlider',
      'UiTabBar',
      'UiTextArea',
      'UiTextField',
      'WorkspaceNotReadyError',
      'defineUi',
      'formatQuery',
      'isSameQuery',
      'parseQuery',
      'recordTree',
      'toSearchTree',
      'useAsyncComputed',
    ])
  })
})
