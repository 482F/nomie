/*
 * ユーザーのプラグインの写しの ui が、指定子 `@nomie/ui-api` で使う入口 (change user-plugins の design の Decision 3)。
 * ページだけの共有のモジュール。UI プラグインの宣言と、画面の部品 (部品は vueutil に置く決まりで、vueutil は root の入口を持たないので、ここでまとめて再 export する) と、検索の文字列の口を持つ。
 * 名前を外すと写しが読めなくなるので、名前の一覧はテストで固定する (足すのは自由。外すときは apiVersion を上げる)
 */
export {
  defineUi,
  WorkspaceNotReadyError,
  type LiveValue,
  type ScreenDecl,
  type ScreenDecls,
  type ScreenParams,
  type Tracked,
  type UiDefinition,
  type UiPlugin,
  type WatchState,
  type WorkspaceLink,
} from './define-ui.ts'
export { default as UiButton } from '@my/vue/components/button/UiButton.vue'
export { default as UiChip } from '@my/vue/components/chip/UiChip.vue'
export { default as UiConfirmDialog } from '@my/vue/components/confirm-dialog/UiConfirmDialog.vue'
export { default as UiFolderPicker } from '@my/vue/components/folder-picker/UiFolderPicker.vue'
export { default as UiIcon } from '@my/vue/components/icon/UiIcon.vue'
export { default as UiMenu } from '@my/vue/components/menu/UiMenu.vue'
export { default as UiRating } from '@my/vue/components/rating/UiRating.vue'
export { default as UiSlider } from '@my/vue/components/slider/UiSlider.vue'
export {
  default as UiTabBar,
  type UiTab,
} from '@my/vue/components/tab-bar/UiTabBar.vue'
export { default as UiTextArea } from '@my/vue/components/text-area/UiTextArea.vue'
export { default as UiTextField } from '@my/vue/components/text-field/UiTextField.vue'
export {
  useAsyncComputed,
  type AsyncComputed,
} from '@my/vue/composables/async-computed/use-async-computed.ts'
export {
  formatQuery,
  isSameQuery,
  parseQuery,
  recordTree,
  toSearchTree,
  type ParsedQuery,
  type Query,
  type QueryError,
  type QueryTerm,
} from '@nomie/client-core/query-language.ts'
