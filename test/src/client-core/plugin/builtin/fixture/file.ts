import { filePluginDef } from '@nomie/client-core/plugin/builtin/file/index.ts'
import { files } from '@nomie/client-core/plugin/builtin/file/table.ts'
import { defineFixture } from '../../../../helper/convergence.ts'

const blob = (n: number) => `b1-${String(n).padStart(64, '0')}`

/**
 * file の収束のテストの fixture。
 * record に付けて足す (add で付ける)・付けずに足す、同じ組への並行な付け外し (同じ lamport) と、add で付けた組への detach、
 * 2 つのファイルが同じ中身を使う、足した人による消す、消したファイルへの並行な付け、
 * 足していない人 (mallory) の remove と、負の大きさの add の偽造 (allow が拒否して ignored になる)、
 * 既にある ID の add の偽造 (ログの順で前になるものは作り直しを起こす) を含む。
 * 逆順やランダムな順では、add より先に付け外しと remove が届き、waiting から applied か ignored になる
 */
export const fileFixture = defineFixture(
  { file: filePluginDef },
  async ({ a, b, sync, forge }) => {
    a.setUser('alice')
    b.setUser('bob')
    // record に付けて足す・付けずに足す。2 つのファイルが同じ中身を使う
    await a.plugins.file.operator.add(
      {
        name: 'photo.jpg',
        size: 10,
        lastModified: 1_700_000_000_000,
        created: 1_600_000_000_000,
        blob: blob(1),
      },
      'record-1',
      null
    )
    // 付けずに足す (ID を渡す)
    const notes = files.columns.id.as('notes')
    await b.plugins.file.operator.add(
      {
        name: 'notes.txt',
        size: 3,
        lastModified: 1_700_000_001_000,
        created: null,
        blob: blob(2),
      },
      null,
      notes
    )
    await b.plugins.file.operator.add(
      {
        name: 'copy.jpg',
        size: 10,
        lastModified: 1_700_000_002_000,
        created: null,
        blob: blob(1),
      },
      'record-2',
      null
    )
    await sync()
    const photo = (await a.plugins.file.core.getAttached(['record-1']))[0]!.file
    const copy = (await a.plugins.file.core.getAttached(['record-2']))[0]!.file

    // 同じ組への並行な付け外し (同じ lamport なので、id の後の方が勝つ) と、add で付けた組への detach
    await a.plugins.file.operator.attach(notes, 'record-1')
    await b.plugins.file.operator.detach(notes, 'record-1')
    await b.plugins.file.operator.detach(photo.id, 'record-1')
    await a.plugins.file.operator.attach(photo.id, 'record-2')
    await sync()

    // 足した人による消すと、並行な付け (消したファイルの組も記録し、読む口は出さない)
    await b.plugins.file.operator.remove(copy.id)
    await a.plugins.file.operator.attach(copy.id, 'record-1')
    await sync()

    // 足していない人 (mallory) の remove と、負の大きさの add。どちらも ignored になる
    const [negative] = await a.operation.file.add(
      { name: 'bad', size: 1, lastModified: 0, created: null, blob: blob(3) },
      null,
      null
    )
    await forge('mallory', [
      ...(await a.operation.file.remove(photo.id)),
      { ...negative!, body: { ...negative!.body, size: -1 } },
    ])

    // 既にある photo の ID で add を偽造し、続けて消す。ログの順では alice の add が前なので偽造した add は効かず、消すも ignored になる。
    // 逆順やランダムな順では偽造した add が先に届き、あとから alice の add が届いた時点で作り直す
    const [forgedAdd] = await a.operation.file.add(
      {
        name: 'forged',
        size: 1,
        lastModified: 0,
        created: null,
        blob: blob(4),
      },
      'record-3',
      null
    )
    await forge('mallory', [
      { ...forgedAdd!, body: { ...forgedAdd!.body, fileId: photo.id } },
      ...(await a.operation.file.remove(photo.id)),
    ])
  }
)
