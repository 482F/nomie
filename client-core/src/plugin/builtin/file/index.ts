import { uuidv7 } from '@my/util/id/uuidv7.ts'
import { compareOperations } from '../../../operation-order.ts'
import {
  definePlugin,
  RebuildRequiredError,
  WaitingError,
} from '../../definer/index.ts'
import { keepAll } from '../../device/keep-all.ts'
import type { OperationMeta } from '../../type.ts'
import { blobRefsIndexDef } from '../blobRefs/index.ts'
import { searchableIndexDef } from '../searchable/index.ts'
import { mediaTypeOfName } from './media-type.ts'
import * as table from './table.ts'

type FileId = table.FileRow['id']

/** 足すファイルの情報。名前と日時は画面が元の File から取る。中身は先に入れて番号を得る */
export type FileInput = {
  name: string
  /** 中身の大きさ (バイト) */
  size: number
  /** 元のファイルの更新日時 (ミリ秒) */
  lastModified: number
  /** 元のファイルの作成日時 (ミリ秒)。取れなければ null */
  created: number | null
  /** 中身の番号 */
  blob: string
}

/** ファイル */
export type FileEntry = FileInput & {
  id: FileId
  removed: false
  /** 足した人 */
  addedBy: string | null
  /** 登録日時 (ミリ秒) */
  addedAt: number
}

/** 消したファイル。ID と消した印だけを持つ */
export type RemovedFile = { id: FileId; removed: true }

/** 大きさの規則。0 以上の整数 */
const isValidSize = (size: number) => Number.isSafeInteger(size) && 0 <= size

function toFile(row: table.FileRow): FileEntry | RemovedFile {
  if (row.removed) {
    return { id: row.id, removed: true }
  }
  return {
    id: row.id,
    removed: false,
    name: row.name!,
    size: row.size!,
    lastModified: row.lastModified!,
    created: row.created,
    blob: row.blob!,
    addedBy: row.addedBy,
    addedAt: row.addedAt,
  }
}

/**
 * ファイル。中身のバイト列から取れない情報 (名前・更新日時・作成日時) と中身の番号を持ち、任意の record に付け外しできる。
 * プレビューや画像の情報は持たない (image か media のプラグインが扱う)。
 * - 同じ ID の `add` が重なったら、ログの順で前のものを残す。前のものが後から届いたら作り直す (足した人は `remove` の allow が読む、変わらない事実)
 * - 付け外しは (ファイル, record) の組ごとの後勝ち。`add` で付けた組は、その `add` で比べる。消したファイルの組も記録し、読む口が絞る
 * - `remove` は足した人だけ。中身の列を空にし、中身を使わなくなる (中身は blob の規則で各端末から消える)
 */
export const filePluginDef = definePlugin()
  .name('file')
  .indexes({ blobRefs: blobRefsIndexDef, searchable: searchableIndexDef })
  .table(table)
  .repository({
    read: ({ store }) => ({
      async fetchFile(fileId: FileId) {
        return await store.table(table.files).select`WHERE id = ${fileId}`.then(
          (r) => r[0]
        )
      },
      /** (ファイル, record) の組の行。付けたことも外したことも無ければ undefined */
      async fetchFileRecord(fileId: FileId, recordId: string) {
        return await store.table(table.fileRecords)
          .select`WHERE record_id = ${recordId} AND file_id = ${fileId}`.then(
          (r) => r[0]
        )
      },
      /** record に付いていて消していないファイルの行。record の ID、登録日時、ファイルの ID の順 */
      async fetchAttached(recordIds: string[]) {
        return await store.sql`
          SELECT r.record_id, f.*
          FROM file_records AS r
          INNER JOIN files AS f ON f.id = r.file_id
          WHERE r.record_id IN ${recordIds} AND r.attached = 1 AND f.removed = 0
          ORDER BY r.record_id, f.added_at, f.id
        `.fetch<table.FileRow & { recordId: string }>()
      },
    }),
    write: ({ store }) => ({
      saveFile: (row: table.FileRow) => store.table(table.files).saveAll([row]),
      saveFileRecord: (row: table.FileRecord) =>
        store.table(table.fileRecords).saveAll([row]),
    }),
  })
  .schema(({ string, integer, nullable, lazy, ref }) => ({
    add: {
      version: 1,
      body: {
        fileId: ref(table.files.columns.id),
        name: string(),
        size: integer(),
        lastModified: integer(),
        created: nullable(integer()),
        blob: lazy(),
        recordId: nullable(string()),
      },
    },
    attach: {
      version: 1,
      body: { fileId: ref(table.files.columns.id), recordId: string() },
    },
    detach: {
      version: 1,
      body: { fileId: ref(table.files.columns.id), recordId: string() },
    },
    remove: {
      version: 1,
      body: { fileId: ref(table.files.columns.id) },
    },
  }))
  .consumer(({ repo, derived }) => {
    /** ファイルの行。未着なら WaitingError (書くと外部キーの違反 (broken) になり、受信では再試行されない) */
    const fetchArrivedFile = async (fileId: FileId) => {
      const file = await repo.fetchFile(fileId)
      if (!file) {
        throw new WaitingError(`file ${fileId} has not arrived`)
      }
      return file
    }
    /**
     * (ファイル, record) の組の付け外しを、組ごとの後勝ちで適用する。消したファイルでも適用する (読む口が絞る)。
     * その組に適用済みの operation より前か、同じ operation (再試行や replay) なら何も書かない
     */
    const setAttached = async (
      meta: Pick<OperationMeta, 'id' | 'lamport'>,
      fileId: FileId,
      recordId: string,
      attached: boolean
    ) => {
      await fetchArrivedFile(fileId)
      const current = await repo.fetchFileRecord(fileId, recordId)
      if (
        current &&
        compareOperations(meta, {
          lamport: current.lamport,
          id: current.operationId,
        }) <= 0
      ) {
        return
      }
      await repo.saveFileRecord({
        fileId,
        recordId,
        attached,
        lamport: meta.lamport,
        operationId: meta.id,
      })
    }
    return {
      async add(
        { id, lamport, user, time },
        { fileId, name, size, lastModified, created, blob, recordId }
      ) {
        const existing = await repo.fetchFile(fileId)
        if (existing) {
          if (
            compareOperations(
              { lamport: existing.lamport, id: existing.operationId },
              { lamport, id }
            ) <= 0
          ) {
            return
          }
          // 前の add が後から届いた: 足した人が変わり、評価済みの remove の許可が変わりうるので作り直す
          throw new RebuildRequiredError(
            `an earlier add of file ${fileId} has arrived`
          )
        }
        await repo.saveFile({
          id: fileId,
          name,
          size,
          lastModified,
          created,
          blob,
          addedBy: user,
          addedAt: time,
          removed: false,
          operationId: id,
          lamport,
        })
        // 使う中身・検索対象への登録は派生データなので、operation にせず書き口で手元に作る
        await derived.blobRefs.set(fileId, [
          { blob, mediaType: mediaTypeOfName(name), size },
        ])
        await derived.searchable.put(table.files, fileId)
        if (recordId !== null) {
          await setAttached({ id, lamport }, fileId, recordId, true)
        }
      },
      attach: (meta, { fileId, recordId }) =>
        setAttached(meta, fileId, recordId, true),
      detach: (meta, { fileId, recordId }) =>
        setAttached(meta, fileId, recordId, false),
      /** 消した印を立て、中身の列を空にし、中身を使わなくする。取り消しは無く、既に消していても同じ結果になる */
      async remove(_meta, { fileId }) {
        // allow が足した人を読むので、ここに届く時点でファイルはある
        const file = await fetchArrivedFile(fileId)
        await repo.saveFile({
          ...file,
          name: null,
          size: null,
          lastModified: null,
          created: null,
          blob: null,
          removed: true,
        })
        await derived.blobRefs.set(fileId, [])
        await derived.searchable.remove(fileId)
      },
    }
  })
  .allow(({ repo }) => ({
    add: (_, { size }) => isValidSize(size),
    /**
     * operation の user が足した人と等しいか (null どうしも等しい)。判定に足した人が要るので、ファイルが無ければ WaitingError。
     * 足した人は、ログの順で最初の add のもので変わらない (前の add が後から届いたら作り直す) ので、判定の結果は届く順によらない
     */
    async remove({ user }, { fileId }) {
      const file = await repo.fetchFile(fileId)
      if (!file) {
        throw new WaitingError(`file ${fileId} has not arrived`)
      }
      return file.addedBy === user
    },
  }))
  .operation(() => ({
    /**
     * ファイルを足す。recordId を渡すと、同じ operation でその record に付ける。
     * ファイルの ID は、null なら UUIDv7 で作る (画面が記録の前に ID を知りたいときは、UUIDv7 で作って渡す)。
     * 中身は先にワークスペースの中身の口で入れて番号を得る。大きさが 0 以上の整数でなければ例外を投げる
     */
    add(file: FileInput, recordId: string | null, fileId: FileId | null) {
      if (!isValidSize(file.size)) {
        throw new Error(`invalid file size: ${file.size}`)
      }
      return [
        {
          fileId: fileId ?? table.files.columns.id.as(uuidv7()),
          name: file.name,
          size: file.size,
          lastModified: file.lastModified,
          created: file.created,
          blob: file.blob,
          recordId,
        },
      ]
    },
    /** record にファイルを付ける。record の存在は検査しない */
    attach: (fileId: FileId, recordId: string) => [{ fileId, recordId }],
    /** record からファイルを外す */
    detach: (fileId: FileId, recordId: string) => [{ fileId, recordId }],
    /** ファイルを消す。足した人だけができる */
    remove: (fileId: FileId) => [{ fileId }],
  }))
  .core(({ repo }) => ({
    /** ID のファイル。消したものは ID と消した印だけ。無ければ null */
    async getFile(fileId: FileId): Promise<FileEntry | RemovedFile | null> {
      const row = await repo.fetchFile(fileId)
      return row ? toFile(row) : null
    },
    /**
     * 渡した record に付いていて消していないファイルを、(record の ID, ファイル) の組の配列で返す。
     * record の ID、登録日時の順。1 回の文で読むので、渡せる数は 1 つの文の値の上限まで
     */
    async getAttached(
      recordIds: string[]
    ): Promise<{ recordId: string; file: FileEntry }[]> {
      return (await repo.fetchAttached(recordIds)).map((row) => ({
        recordId: row.recordId,
        file: toFile(row) as FileEntry,
      }))
    },
  }))
  .deviceLocal(() => ({ ...keepAll.deviceLocal }))
  // 既定では頼んだものだけを取る (大きいファイルを、知らない間に回線と容量を使って取らないため)
  .device(keepAll('manual'))
  .define()
