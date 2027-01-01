import { blobRefsIndexDef } from './blobRefs/index.ts'
import { channelPluginDef } from './channel/index.ts'
import { filePluginDef } from './file/index.ts'
import { messagePluginDef } from './message/index.ts'
import { searchableIndexDef } from './searchable/index.ts'
import { tagPluginDef } from './tag/index.ts'
import { textIndexDef } from './text/index.ts'
import { userPluginDef } from './user/index.ts'

/**
 * ビルトインのプラグインの定義の一覧。キーはプラグインの名前と等しい
 * (形式の検査は、固定ファイルの置き場所をプラグインの名前で決める)。
 * 画面、テスト、形式の検査はここからビルトインのプラグインを得る
 */
export const builtinPluginDefs = {
  tag: tagPluginDef,
  message: messagePluginDef,
  user: userPluginDef,
  file: filePluginDef,
  channel: channelPluginDef,
}

/**
 * ビルトインの索引の提供者の定義の一覧。キーは提供者の名前と等しい。
 * 提供者はプラグインが `.indexes` で宣言して読み込まれる。形式の検査はここから提供者を得る
 */
export const builtinIndexDefs = {
  searchable: searchableIndexDef,
  text: textIndexDef,
  blobRefs: blobRefsIndexDef,
}
