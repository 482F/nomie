import { searchablePluginDef } from './searchable/index.ts'
import { tagPluginDef } from './tag/index.ts'

/**
 * ビルトインのプラグインの定義の一覧。キーはプラグインの名前と等しい
 * (形式の検査は、固定ファイルの置き場所をプラグインの名前で決める)。
 * 画面、テスト、形式の検査はここからビルトインのプラグインを得る
 */
export const builtinPluginDefs = {
  searchable: searchablePluginDef,
  tag: tagPluginDef,
}
