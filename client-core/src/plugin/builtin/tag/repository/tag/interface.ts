import { defineInjectable } from '@my/util/di/injectable.ts'
import { type Tag } from '../../table.ts'

export interface TagRepository {
  saveAll(tags: Tag[]): Promise<Tag[]>
  fetchTagByName(name: string): Promise<Tag | undefined>
  fetchTagByAlias(alias: string): Promise<Tag | undefined>
  fetchRelationsByParentId(parentIds: Tag['id'][]): Promise<{
    parentId: Tag['id']
    childId: Tag['id']
  }[]>
}

export const tagRepositoryI = defineInjectable({
  adapt({}, internal: TagRepository) {
    return internal
  },
})
