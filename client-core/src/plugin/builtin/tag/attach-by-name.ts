import type { DependencyFace, ExposedFace, LoadedPluginOf } from '../../type.ts'
import type { tagPluginDef } from './index.ts'
import { assertValidTagDisplayName, tagIdOf, type TagInput } from './name.ts'

type TagFace = DependencyFace<typeof tagPluginDef>
type TagOperations = Awaited<ReturnType<TagFace['operation']['attach']>>

/**
 * 名前でタグを付ける operation を返す (依存元の operation の関数が、自分の operation に続けて並べる)。
 * 手元にその名前のタグが無ければ、`saveTag` (色は空)・表示名が名前と違えば `initDisplayName` (最初の表示名。先勝ち)・`attach` をこの順に返す。
 * 手元にあれば `attach` だけ (手元のタグの表示名は変えない)。名前か表示名が規則に合わなければ例外を投げる (変換はしない。変換は画面の役目)。
 *
 * operation の関数は schema の type と 1 対 1 なので、この組み合わせは operation の関数にせず、依存元が呼ぶ関数にする。
 * 1 回の operator の中で並べた順に consume されるので、`attach` の consume は前の `saveTag` の結果を読める
 */
export async function attachTagByName(
  tag: TagFace,
  { name, displayName }: TagInput,
  recordId: string
): Promise<TagOperations> {
  // 名前は tagIdOf が検査する
  const tagId = tagIdOf(name)
  assertValidTagDisplayName(displayName)
  const attach = await tag.operation.attach(tagId, recordId)
  if (await tag.core.getTagByName(name)) {
    return attach
  }
  const created = [...(await tag.operation.saveTag(name, ''))]
  if (displayName !== name) {
    created.push(...(await tag.operation.initDisplayName(tagId, displayName)))
  }
  return [...created, ...attach] as TagOperations
}

/** tag の公開面のうち、`addTagByName` が使うもの */
type TagExposed = ExposedFace<LoadedPluginOf<typeof tagPluginDef>>
type TagAdder = {
  core: Pick<TagExposed['core'], 'getTagByName'>
  operator: Pick<
    TagExposed['operator'],
    'saveTag' | 'initDisplayName' | 'attach'
  >
}

/**
 * 公開面から名前でタグを付ける (`attachTagByName` の、画面が呼ぶ版。投稿の後に付けるとき)。
 * 手元にその名前のタグが無ければ `saveTag` (色は空)・表示名が名前と違えば `initDisplayName`・`attach` を、この順に別々の operator として呼ぶ。
 * 手元にあれば `attach` だけ (手元のタグの表示名は変えない)。名前か表示名が規則に合わなければ、何も呼ばずに例外を投げる。
 * 途中の operator が失敗したら、そこで reject し、後の operator を呼ばない。
 *
 * 公開面の operator は 1 回ずつ記録して consume するので、3 つは別々のトランザクションになる。途中で失敗すると、
 * どの record にも付いていないタグが残るが、次に同じ名前で付ければそのまま使う (change `note-tags` の Decision 1)
 */
export async function addTagByName(
  tag: TagAdder,
  { name, displayName }: TagInput,
  recordId: string
): Promise<void> {
  const tagId = tagIdOf(name)
  assertValidTagDisplayName(displayName)
  if (!(await tag.core.getTagByName(name))) {
    await tag.operator.saveTag(name, '')
    if (displayName !== name) {
      await tag.operator.initDisplayName(tagId, displayName)
    }
  }
  await tag.operator.attach(tagId, recordId)
}
