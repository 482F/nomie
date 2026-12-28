import type { ShelfStorage } from './shelf.ts'

/*
 * web 版の写しの置き場所の保存先: OPFS の `/nomie/plugins/` (ワークスペースのフォルダの外。change user-plugins の design の Decision 4)。
 * 本体の Worker (読む・読み込みの結果を書く) とページ (取り込む) が使う。DB と接続を持たないので、画面の側も import してよい
 */

/** 置き場所の根 (OPFS の根からの区間) */
export const opfsShelfRoot = ['nomie', 'plugins'] as const

function isNotFound(error: unknown) {
  return (
    error instanceof DOMException &&
    (error.name === 'NotFoundError' || error.name === 'TypeMismatchError')
  )
}

/** OPFS の `/nomie/plugins/` の保存先 */
export function createOpfsShelfStorage(
  root: () => Promise<FileSystemDirectoryHandle> = () =>
    navigator.storage.getDirectory()
): ShelfStorage {
  /** 区間のフォルダ。`create` でなければ、無いときに null */
  async function directory(
    path: readonly string[],
    create: boolean
  ): Promise<FileSystemDirectoryHandle | null> {
    let current = await root()
    try {
      for (const name of [...opfsShelfRoot, ...path]) {
        current = await current.getDirectoryHandle(name, { create })
      }
    } catch (error) {
      if (!create && isNotFound(error)) {
        return null
      }
      throw error
    }
    return current
  }

  function split(path: readonly string[]) {
    const name = path.at(-1)
    if (name === undefined) {
      throw new Error('the path is empty')
    }
    return { parent: path.slice(0, -1), name }
  }

  return {
    async list(path) {
      const dir = await directory(path, false)
      if (dir === null) {
        return []
      }
      const names: string[] = []
      for await (const name of (
        dir as FileSystemDirectoryHandle & {
          keys(): AsyncIterable<string>
        }
      ).keys()) {
        names.push(name)
      }
      return names
    },
    async read(path) {
      const { parent, name } = split(path)
      const dir = await directory(parent, false)
      if (dir === null) {
        return null
      }
      try {
        const file = await (await dir.getFileHandle(name)).getFile()
        return new Uint8Array(await file.arrayBuffer())
      } catch (error) {
        if (isNotFound(error)) {
          return null
        }
        throw error
      }
    },
    async write(path, data) {
      const { parent, name } = split(path)
      const dir = (await directory(parent, true))!
      const handle = await dir.getFileHandle(name, { create: true })
      // createWritable は閉じたときに中身を置き換える (書く途中の中身を読ませない)
      const writable = await handle.createWritable()
      try {
        await writable.write(data as Uint8Array<ArrayBuffer>)
        await writable.close()
      } catch (error) {
        await writable.abort().catch(() => {})
        throw error
      }
    },
    async remove(path) {
      const { parent, name } = split(path)
      const dir = await directory(parent, false)
      if (dir === null) {
        return
      }
      try {
        await dir.removeEntry(name, { recursive: true })
      } catch (error) {
        if (!isNotFound(error)) {
          throw error
        }
      }
    },
  }
}
