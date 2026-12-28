/*
 * ユーザーのプラグインに公開する API の入口 (`@nomie/plugin-api`。change user-plugins の design の Decision 3)。
 * 写しの入口の `import ... from '@nomie/plugin-api'` は、読み込むときにこの module の名前空間に書き換えられる (user-plugin/load.ts)。
 * 同じオブジェクトを渡すので、同一性に頼るもの (`raw` の印・エラーのクラス・定義の登録) が本体と同じになる。
 * export の名前の一覧はテストで固定する。名前を消すか型を変えたら、manifest の `apiVersion` (user-plugin/manifest.ts) を上げる
 */

export {
  createIndexTableDef,
  defineIndex,
  definePlugin,
  RebuildRequiredError,
  UnsupportedOperationError,
  WaitingError,
} from './plugin/definer/index.ts'
export { keepAll } from './plugin/device/keep-all.ts'
export { compareOperations } from './operation-order.ts'
export { createTableDef, raw } from '@my/util/sql-store/interface.ts'
export type {
  ExtractRecordType,
  TableDef,
} from '@my/util/sql-store/interface.ts'
export type {
  AllowMeta,
  JsonValue,
  OperationMeta,
  PluginDefinition,
} from './plugin/type.ts'

// ビルトインのプラグインと索引の提供者 (依存先と宣言に使う) と、そのテーブル定義 (core と query が SQL で読む)
export { tagPluginDef as tag } from './plugin/builtin/tag/index.ts'
export { messagePluginDef as message } from './plugin/builtin/message/index.ts'
export { userPluginDef as user } from './plugin/builtin/user/index.ts'
export { searchableIndexDef as searchable } from './plugin/builtin/searchable/index.ts'
export { textIndexDef as text } from './plugin/builtin/text/index.ts'
export { blobRefsIndexDef as blobRefs } from './plugin/builtin/blobRefs/index.ts'
export { filePluginDef as file } from './plugin/builtin/file/index.ts'
export type {
  FileEntry,
  FileInput,
  RemovedFile,
} from './plugin/builtin/file/index.ts'
export * as tagTable from './plugin/builtin/tag/table.ts'
export * as messageTable from './plugin/builtin/message/table.ts'
export * as userTable from './plugin/builtin/user/table.ts'
export * as searchableTable from './plugin/builtin/searchable/table.ts'
export * as textTable from './plugin/builtin/text/table.ts'
export * as fileTable from './plugin/builtin/file/table.ts'
