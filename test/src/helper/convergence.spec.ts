import { randomBytes } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test, vi } from 'vitest'
import { createTableDef } from '@my/util/sql-store/interface.ts'
import { blobRefsIndexDef } from '@nomie/client-core/plugin/builtin/blobRefs/index.ts'
import { tagPluginDef } from '@nomie/client-core/plugin/builtin/tag/index.ts'
import {
  definePlugin,
  WaitingError,
} from '@nomie/client-core/plugin/definer/index.ts'
import {
  checkConvergence,
  checkSnapshotPlugins,
  defineFixture,
  type ConvergenceViolation,
  describeViolation,
  generateOperations,
} from './convergence.ts'
import { itemPluginDefs, labelPluginDefs } from './plugin.ts'

/** 違反の順の名前。順を持たない違反は undefined */
const orderOf = (violation: ConvergenceViolation) =>
  'order' in violation ? violation.order : undefined

const noteTable = {
  notes: createTableDef('notes', ({ string }) => ({
    id: { type: string(), notNull: true },
    text: { type: string(), notNull: true },
  })),
}

/** operation の関数が、差し替えない乱数 (node の crypto.randomBytes) で note の ID を作る (誤用) */
const unstubbedRandomPluginDef = definePlugin()
  .name('unstubbedRandom')
  .table(noteTable)
  .repository({
    write: ({ store }) => ({
      async saveNote(id: string, text: string) {
        await store
          .table(noteTable.notes)
          .saveAll([{ id: noteTable.notes.columns.id.as(id), text }])
      },
    }),
  })
  .schema(({ string }) => ({
    addNote: { version: 1, body: { id: string(), text: string() } },
  }))
  .consumer(({ repo }) => ({
    async addNote(_meta, { id, text }) {
      await repo.saveNote(id, text)
    },
  }))
  .operation(() => ({
    addNote: (text: string) => [{ id: randomBytes(8).toString('hex'), text }],
  }))
  .define()

const familyTable = {
  parents: createTableDef('parents', ({ string }) => ({
    id: { type: string(), notNull: true },
    name: { type: string(), notNull: true },
  })),
  children: createTableDef('children', ({ string }) => ({
    id: { type: string(), notNull: true },
    parentId: { type: string(), notNull: true },
    name: { type: string(), notNull: true },
  })),
}

/** 子の consume が、親の行が無いと WaitingError ではなく普通の例外を投げる (誤用) */
const plainErrorPluginDef = definePlugin()
  .name('plainError')
  .table(familyTable)
  .repository({
    read: ({ store }) => ({
      async fetchParentId(name: string) {
        const [row] = await store.table(familyTable.parents)
          .select`WHERE name = ${name}`
        return row?.id
      },
      async hasParent(id: string) {
        const rows = await store.table(familyTable.parents)
          .select`WHERE id = ${id}`
        return 0 < rows.length
      },
    }),
    write: ({ store }) => ({
      async saveParent(id: string, name: string) {
        await store
          .table(familyTable.parents)
          .saveAll([{ id: familyTable.parents.columns.id.as(id), name }])
      },
      async saveChild(id: string, parentId: string, name: string) {
        await store
          .table(familyTable.children)
          .saveAll([
            { id: familyTable.children.columns.id.as(id), parentId, name },
          ])
      },
    }),
  })
  .schema(({ string }) => ({
    addParent: { version: 1, body: { id: string(), name: string() } },
    addChild: { version: 1, body: { parentId: string(), name: string() } },
  }))
  .consumer(({ repo }) => ({
    async addParent(_meta, { id, name }) {
      await repo.saveParent(id, name)
    },
    async addChild({ id }, { parentId, name }) {
      if (!(await repo.hasParent(parentId))) {
        throw new Error(`parent ${parentId} is missing`)
      }
      await repo.saveChild(id, parentId, name)
    },
  }))
  .operation(() => ({
    addParent: (name: string) => [{ id: crypto.randomUUID(), name }],
    addChild: (parentId: string, name: string) => [{ parentId, name }],
  }))
  .core(({ repo }) => ({
    getParentId: async (name: string) =>
      (await repo.fetchParentId(name)) ?? null,
  }))
  .define()

/** 親を作り、子を 3 つ作る */
const plainErrorFixture = defineFixture(
  { plainError: plainErrorPluginDef },
  async ({ a, b, sync }) => {
    await a.plugins.plainError.operator.addParent('parent')
    await sync()
    const parentId = (await b.plugins.plainError.core.getParentId('parent'))!
    await b.plugins.plainError.operator.addChild(parentId, 'child-1')
    await a.plugins.plainError.operator.addChild(parentId, 'child-2')
    await b.plugins.plainError.operator.addChild(parentId, 'child-3')
  }
)

/** consume が、乱数の値を行に書く (誤用) */
const randomConsumePluginDef = definePlugin()
  .name('randomConsume')
  .table(noteTable)
  .repository({
    write: ({ store }) => ({
      async saveNote(id: string, text: string) {
        await store
          .table(noteTable.notes)
          .saveAll([{ id: noteTable.notes.columns.id.as(id), text }])
      },
    }),
  })
  .schema(({ string }) => ({
    addNote: { version: 1, body: { text: string() } },
  }))
  .consumer(({ repo }) => ({
    async addNote({ id }, { text }) {
      await repo.saveNote(id, `${text}-${crypto.randomUUID()}`)
    },
  }))
  .operation(() => ({ addNote: (text: string) => [{ text }] }))
  .define()

/** consumer が、適用した operation を DB の外に覚えて、2 度目は何もしない (誤用)。表を作り直すと、行が戻らない */
const rememberingPluginDef = definePlugin()
  .name('remembering')
  .table(noteTable)
  .repository({
    write: ({ store }) => ({
      async saveNote(id: string, text: string) {
        await store
          .table(noteTable.notes)
          .saveAll([{ id: noteTable.notes.columns.id.as(id), text }])
      },
    }),
  })
  .schema(({ string }) => ({
    addNote: { version: 1, body: { text: string() } },
  }))
  .consumer(({ repo }) => {
    const consumed = new Set<string>()
    return {
      async addNote({ id }, { text }) {
        if (consumed.has(id)) {
          return
        }
        consumed.add(id)
        await repo.saveNote(id, text)
      },
    }
  })
  .operation(() => ({ addNote: (text: string) => [{ text }] }))
  .define()

const copyTable = {
  copies: createTableDef('tagCopies', ({ string }) => ({
    id: { type: string(), notNull: true },
    name: { type: string(), notNull: true },
  })),
}

/** tag に依存し、consume で依存先の tags を生の SQL で読む。行が無ければ WaitingError を投げる (誤用) */
const smugglingPluginDef = definePlugin()
  .name('smuggling')
  .dependencies({ tag: tagPluginDef })
  .table(copyTable)
  .repository({
    read: ({ store }) => ({
      async fetchTagName(tagId: string) {
        const [row] = await store.sql`
          SELECT name FROM tags WHERE id = ${tagId}
        `.fetch<{ name: string }>()
        return row?.name
      },
    }),
    write: ({ store }) => ({
      async saveCopy(id: string, name: string) {
        await store
          .table(copyTable.copies)
          .saveAll([{ id: copyTable.copies.columns.id.as(id), name }])
      },
    }),
  })
  .schema(({ string }) => ({
    copyTag: { version: 1, body: { tagId: string() } },
  }))
  .consumer(({ repo }) => ({
    async copyTag({ id }, { tagId }) {
      const name = await repo.fetchTagName(tagId)
      if (name === undefined) {
        throw new WaitingError(`tag ${tagId} has not arrived`)
      }
      await repo.saveCopy(id, name)
    },
  }))
  .operation(() => ({ copyTag: (tagId: string) => [{ tagId }] }))
  .define()

/** a がタグを作って同期し、a と b がそれぞれ付け外しする */
const concurrentTagFixture = defineFixture(
  { tag: tagPluginDef },
  async ({ a, b, sync }) => {
    await a.plugins.tag.operator.saveTag('todo', 'red')
    await sync()
    const tag = (await b.plugins.tag.core.getTagByName('todo'))!
    await a.plugins.tag.operator.attach(tag.id, 'record-1')
    b.setUser('bob')
    await b.plugins.tag.operator.detach(tag.id, 'record-1')
  }
)

describe('fixture', () => {
  test('同期したあとに a と b が 1 回ずつ呼ぶと、同じ lamport の operation が両方とも集合に入る', async () => {
    const operations = await generateOperations(concurrentTagFixture)

    expect(operations.map(({ type, actor }) => ({ type, actor }))).toEqual(
      expect.arrayContaining([
        { type: 'saveTag', actor: 'actor-a' },
        { type: 'attach', actor: 'actor-a' },
        { type: 'detach', actor: 'actor-b' },
      ])
    )
    expect(operations).toHaveLength(3)
    const attach = operations.find(({ type }) => type === 'attach')!
    const detach = operations.find(({ type }) => type === 'detach')!
    expect(attach.lamport).toBe(detach.lamport)
  })

  test('setUser で変えた user が、その端末の operation に付き、他の端末の operation は変わらない', async () => {
    const operations = await generateOperations(concurrentTagFixture)

    expect(operations.map(({ type, user }) => ({ type, user }))).toEqual(
      expect.arrayContaining([
        { type: 'saveTag', user: null },
        { type: 'attach', user: null },
        { type: 'detach', user: 'bob' },
      ])
    )
  })
})

describe('決定的な生成', () => {
  test('同じ fixture を 2 回実行すると、同じ operation の列ができる', async () => {
    const first = await generateOperations(concurrentTagFixture)
    const second = await generateOperations(concurrentTagFixture)

    expect(second).toStrictEqual(first)
    // operator を呼ぶたびに時計が進むので、operation の id (UUIDv7) は呼んだ順に増える
    expect(first.map(({ id }) => id)).toEqual(
      first.map(({ id }) => id).toSorted()
    )
  })

  test('fixture の実行のあとは、乱数と時刻が元に戻る', async () => {
    await generateOperations(concurrentTagFixture)

    expect(crypto.randomUUID()).not.toBe(crypto.randomUUID())
    expect(Math.random()).not.toBe(Math.random())
    // 偽の時計は 2026-01-01 から始まる。戻っていれば今の時刻になる
    expect(Date.now()).toBeGreaterThan(Date.UTC(2026, 0, 2))
    expect(new Date().getTime()).toBeGreaterThan(Date.UTC(2026, 0, 2))
  })
})

describe('checkConvergence', () => {
  test('operation の関数が差し替えない乱数を使うと nondeterministic になる', async () => {
    const fixture = defineFixture(
      { unstubbedRandom: unstubbedRandomPluginDef },
      async ({ a }) => {
        await a.plugins.unstubbedRandom.operator.addNote('hello')
      }
    )

    const violations = await checkConvergence('unstubbedRandom', fixture)

    expect(violations).toEqual([
      { kind: 'nondeterministic', plugin: 'unstubbedRandom' },
    ])
    expect(describeViolation(violations[0]!)).toContain('乱数')
  })

  test('fixture の定義に主役のプラグインが無ければ例外になる', async () => {
    await expect(
      checkConvergence('unknown', concurrentTagFixture)
    ).rejects.toThrow("the fixture does not load the plugin 'unknown'")
  })

  test('参照先が未着のときに普通の例外を投げると、参照先より先に届く順で broken が残る', async () => {
    const violations = await checkConvergence('plainError', plainErrorFixture)

    // 逆順では子が親より先に届く。broken は受信では再試行されない
    const operations = await generateOperations(plainErrorFixture)
    const children = operations.filter(({ type }) => type === 'addChild')
    for (const child of children) {
      expect(violations).toContainEqual({
        kind: 'unapplied',
        order: 'reverse',
        operation: { plugin: 'plainError', type: 'addChild', id: child.id },
        status: 'broken',
        error: expect.stringContaining('is missing'),
      })
    }
    expect(violations).toContainEqual(
      expect.objectContaining({
        kind: 'tableMismatch',
        order: 'reverse',
        plugin: 'plainError',
        table: 'children',
      })
    )
    // ログの順の replay と、fixture を実行した端末では起きない
    expect(
      violations.filter((v) => ['replay', 'a', 'b'].includes(orderOf(v)!))
    ).toEqual([])
    expect(describeViolation(violations[0]!)).toContain('WaitingError')
  })

  test('consume で乱数を行に書くと、端末の間でテーブルが食い違う', async () => {
    const fixture = defineFixture(
      { randomConsume: randomConsumePluginDef },
      async ({ a }) => {
        await a.plugins.randomConsume.operator.addNote('hello')
      }
    )

    const violations = await checkConvergence('randomConsume', fixture)

    for (const order of ['a', 'b', 'reverse', 'replay:randomConsume']) {
      expect(violations).toContainEqual(
        expect.objectContaining({
          kind: 'tableMismatch',
          order,
          plugin: 'randomConsume',
          table: 'notes',
        })
      )
    }
    expect(violations.some(({ kind }) => kind === 'unapplied')).toBe(false)
  })

  test('consumer が DB の外に状態を持つと、プラグインを作り直した端末だけテーブルが食い違う', async () => {
    const fixture = defineFixture(
      { remembering: rememberingPluginDef },
      async ({ a }) => {
        await a.plugins.remembering.operator.addNote('hello')
      }
    )

    const violations = await checkConvergence('remembering', fixture)

    expect(violations).toContainEqual(
      expect.objectContaining({
        kind: 'tableMismatch',
        order: 'rebuild',
        plugin: 'remembering',
        table: 'notes',
        rows: [],
      })
    )
    // 作り直さない端末では起きない
    expect(violations.map(orderOf)).toEqual(
      violations.map(() => expect.stringMatching(/^rebuild/))
    )
  })

  test('seed を指定しなければ、毎回同じ順で受信させる', async () => {
    // 外から CONVERGENCE_SEED / CONVERGENCE_ROUNDS を与えて実行しても、既定の値を試す (空は指定なしとみなす)
    vi.stubEnv('CONVERGENCE_SEED', '')
    vi.stubEnv('CONVERGENCE_ROUNDS', '')
    try {
      const first = await checkConvergence('plainError', plainErrorFixture)
      const second = await checkConvergence('plainError', plainErrorFixture)

      expect(second).toEqual(first)
      expect(
        first.filter((v) => orderOf(v)?.startsWith('random(seed=20261112)#'))
      ).not.toEqual([])
    } finally {
      vi.unstubAllEnvs()
    }
  })

  test('CONVERGENCE_SEED で seed を、CONVERGENCE_ROUNDS で回数を変えられ、違反の順の名前に seed と番号が入る', async () => {
    vi.stubEnv('CONVERGENCE_SEED', '7')
    vi.stubEnv('CONVERGENCE_ROUNDS', '20')
    try {
      const violations = await checkConvergence('plainError', plainErrorFixture)

      const randomOrders = new Set(
        violations.map(orderOf).filter((order) => order?.startsWith('random'))
      )
      expect(randomOrders.size).toBeGreaterThan(0)
      for (const order of randomOrders) {
        expect(order).toMatch(/^random\(seed=7\)#([1-9]|1[0-9]|20)$/)
      }
    } finally {
      vi.unstubAllEnvs()
    }
  })

  test('consume が他のプラグインのテーブルを読むと、fixture の operator が読む範囲の検査で reject し、検査はそのエラーで失敗する', async () => {
    const fixture = defineFixture(
      { smuggling: smugglingPluginDef, tag: tagPluginDef },
      async ({ a, b, sync }) => {
        await a.plugins.tag.operator.saveTag('todo', 'red')
        await sync()
        const tag = (await b.plugins.tag.core.getTagByName('todo'))!
        await b.plugins.smuggling.operator.copyTag(tag.id)
      }
    )

    // プラグインごとの replay まで進まずに、読む範囲の検査が先に見つける
    await expect(checkConvergence('smuggling', fixture)).rejects.toThrowError(
      "smuggling plugin cannot read tags (owned by plugin 'tag') while consuming or allowing: it can read tag_copies"
    )
  })

  test('テスト用の item と label の fixture には、固定ファイルなしで違反が無い', async () => {
    const itemFixture = defineFixture(
      itemPluginDefs,
      async ({ a, b, sync }) => {
        a.setUser('alice')
        b.setUser('alice')
        await a.plugins.item.operator.addItem('apple', false)
        await sync()
        const appleId = (await b.plugins.item.core.getItemIdByName('apple'))!
        await b.plugins.item.operator.addNote(appleId, 'red')
        await a.plugins.item.operator.addNote(appleId, 'sweet')
        await b.plugins.item.operator.addItem('banana', false)
      }
    )
    const labelFixture = defineFixture(
      labelPluginDefs,
      async ({ a, b, sync }) => {
        // 1 回の operator で label と tag の operation が出る
        await a.plugins.label.operator.saveLabel('todo')
        await b.plugins.label.operator.saveLabel('done')
        await sync()
        const todo = (await b.plugins.tag.core.getTagByName('todo'))!
        await b.plugins.tag.operator.attach(todo.id, 'record-1')
        await a.plugins.tag.operator.detach(todo.id, 'record-1')
      }
    )

    expect(await checkConvergence('item', itemFixture)).toEqual([])
    expect(await checkConvergence('label', labelFixture)).toEqual([])
    const operations = await generateOperations(labelFixture)
    expect(new Set(operations.map(({ plugin }) => plugin))).toEqual(
      new Set(['label', 'tag'])
    )
  })

  test('tag の fixture には違反が無い', async () => {
    expect(await checkConvergence('tag', concurrentTagFixture)).toEqual([])
  })
})

const scoreTables = {
  plain: {
    scores: createTableDef('scores', ({ string, integer }) => ({
      id: { type: string(), notNull: true },
      value: { type: integer(), notNull: true },
    })),
  },
  withMemo: {
    scores: createTableDef('scores', ({ string, integer }) => ({
      id: { type: string(), notNull: true },
      value: { type: integer(), notNull: true },
      memo: { type: string() },
    })),
  },
}

/**
 * 点数を記録するプラグイン。固定の規則を試すため、addScore の版、consume が書く値の倍率、テーブルの列 (memo の有無) を変えられる
 */
function defineScorePlugin({
  version = 1,
  factor = 1,
  withMemo = false,
}: {
  version?: number
  factor?: number
  withMemo?: boolean
} = {}) {
  // 列を足した表も、型は足す前の表とみなす (書く行に memo: null を足す)
  const table = (
    withMemo ? scoreTables.withMemo : scoreTables.plain
  ) as typeof scoreTables.plain
  return definePlugin()
    .name('score')
    .table(table)
    .repository({
      write: ({ store }) => ({
        async saveScore(id: string, value: number) {
          const row = { id: table.scores.columns.id.as(id), value }
          await store
            .table(table.scores)
            .saveAll([withMemo ? Object.assign({ memo: null }, row) : row])
        },
      }),
    })
    .schema(({ integer }) => ({
      addScore: { version, body: { value: integer() } },
    }))
    .consumer(({ repo }) => ({
      async addScore({ id }, { value }) {
        await repo.saveScore(id, value * factor)
      },
    }))
    .operation(() => ({ addScore: (value: number) => [{ value }] }))
    .define()
}

/** a と b が点数を 1 つずつ記録し、extra を渡すと a がもう 1 つ記録する */
function scoreFixture(
  def: ReturnType<typeof defineScorePlugin>,
  extra?: number
) {
  return defineFixture({ score: def }, async ({ a, b, sync }) => {
    await a.plugins.score.operator.addScore(3)
    await sync()
    await b.plugins.score.operator.addScore(4)
    if (extra !== undefined) {
      await a.plugins.score.operator.addScore(extra)
    }
  })
}

const tempDirs: string[] = []
afterAll(async () => {
  for (const dir of tempDirs) {
    await rm(dir, { recursive: true, force: true })
  }
})

/** 固定ファイルを置く一時ディレクトリと、score の固定ファイルを読む関数 */
async function createSnapshotDir() {
  const dir = await mkdtemp(join(tmpdir(), 'nomie-convergence-'))
  tempDirs.push(dir)
  const readScoreSnapshot = () =>
    readFile(join(dir, 'score', 'convergence.json'), 'utf8').catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') {
          return undefined
        }
        throw error
      }
    )
  const check = (fixture: ReturnType<typeof scoreFixture>, update: boolean) =>
    checkConvergence('score', fixture, { snapshot: { dir, update } })
  return { dir, readScoreSnapshot, check }
}

describe('収束の固定ファイル', () => {
  test('固定ファイルが無ければ失敗して書かず、更新用の実行で作る', async () => {
    const { readScoreSnapshot, check } = await createSnapshotDir()
    const fixture = scoreFixture(defineScorePlugin())

    expect(await check(fixture, false)).toEqual([
      { kind: 'missingSnapshot', plugin: 'score' },
    ])
    expect(await readScoreSnapshot()).toBeUndefined()

    expect(await check(fixture, true)).toEqual([])
    expect(await check(fixture, false)).toEqual([])
    const snapshot = JSON.parse((await readScoreSnapshot())!)
    expect(snapshot.format.versions).toEqual({ addScore: 1 })
    expect(
      snapshot.operations.map(({ type, status }: any) => ({ type, status }))
    ).toEqual([
      { type: 'addScore', status: 'applied' },
      { type: 'addScore', status: 'applied' },
    ])
    expect(snapshot.rows.scores.map(({ value }: any) => value).sort()).toEqual([
      3, 4,
    ])
  })

  test('版もテーブルも変えずに consume を変えると、更新用の実行でも書かずに失敗する', async () => {
    const { readScoreSnapshot, check } = await createSnapshotDir()
    expect(await check(scoreFixture(defineScorePlugin()), true)).toEqual([])
    const before = await readScoreSnapshot()

    const changed = scoreFixture(defineScorePlugin({ factor: 2 }))
    expect(await check(changed, false)).toEqual([
      { kind: 'changedConsume', plugin: 'score' },
    ])
    expect(await check(changed, true)).toEqual([
      { kind: 'changedConsume', plugin: 'score' },
    ])
    expect(await readScoreSnapshot()).toBe(before)
    expect(
      describeViolation({ kind: 'changedConsume', plugin: 'score' })
    ).toContain('版を上げて')
  })

  test('版を上げて consume を変えると古い固定になり、更新用の実行で書き直す', async () => {
    const { readScoreSnapshot, check } = await createSnapshotDir()
    expect(await check(scoreFixture(defineScorePlugin()), true)).toEqual([])
    const before = await readScoreSnapshot()

    const changed = scoreFixture(defineScorePlugin({ version: 2, factor: 2 }))
    expect(await check(changed, false)).toEqual([
      { kind: 'outdatedSnapshot', plugin: 'score' },
    ])
    expect(await check(changed, true)).toEqual([])
    expect(await check(changed, false)).toEqual([])
    expect(await readScoreSnapshot()).not.toBe(before)
  })

  test('fixture を変えると、更新するまで失敗して書かない', async () => {
    const { readScoreSnapshot, check } = await createSnapshotDir()
    const def = defineScorePlugin()
    expect(await check(scoreFixture(def), true)).toEqual([])
    const before = await readScoreSnapshot()

    const changed = scoreFixture(def, 5)
    expect(await check(changed, false)).toEqual([
      { kind: 'outdatedSnapshot', plugin: 'score' },
    ])
    expect(await readScoreSnapshot()).toBe(before)
    expect(await check(changed, true)).toEqual([])
    expect(await check(changed, false)).toEqual([])
  })

  test('テーブルに列を足すと古い固定になり、更新用の実行で書き直す', async () => {
    const { check } = await createSnapshotDir()
    expect(await check(scoreFixture(defineScorePlugin()), true)).toEqual([])

    const changed = scoreFixture(defineScorePlugin({ withMemo: true }))
    expect(await check(changed, false)).toEqual([
      { kind: 'outdatedSnapshot', plugin: 'score' },
    ])
    expect(await check(changed, true)).toEqual([])
    expect(await check(changed, false)).toEqual([])
  })

  test('収束の違反があるときは、更新用の実行でも固定ファイルを書かない', async () => {
    const dir = (await createSnapshotDir()).dir

    const violations = await checkConvergence('plainError', plainErrorFixture, {
      snapshot: { dir, update: true },
    })

    expect(violations).toContainEqual({
      kind: 'missingSnapshot',
      plugin: 'plainError',
    })
    await expect(
      readFile(join(dir, 'plainError', 'convergence.json'))
    ).rejects.toThrow('ENOENT')
  })

  test('固定ファイルがあって一覧に無いプラグインは unknownSnapshot になる', async () => {
    const { dir, check } = await createSnapshotDir()
    expect(await check(scoreFixture(defineScorePlugin()), true)).toEqual([])

    expect(await checkSnapshotPlugins(['score'], dir)).toEqual([])
    expect(await checkSnapshotPlugins(['other'], dir)).toEqual([
      { kind: 'unknownSnapshot', plugin: 'score' },
    ])
  })
})

describe('中身の参照の登録', () => {
  const blob = (n: number) => `b1-${String(n).padStart(64, '0')}`
  const use = (blob: string) => ({ blob, mediaType: 'image/png', size: 1 })

  /** 中身を `icon` と `images` の 2 か所に持つプラグイン。`registered` は登録する位置 */
  const defineAlbumPlugin = (registered: ('icon' | 'images')[]) =>
    definePlugin()
      .name('album')
      .indexes({ blobRefs: blobRefsIndexDef })
      .schema(({ string, nullable, array, object, lazy }) => ({
        save: {
          version: 1,
          body: {
            id: string(),
            icon: nullable(lazy()),
            images: array(object({ blob: lazy() })),
          },
        },
        rename: { version: 1, body: { id: string(), name: string() } },
      }))
      .consumer(({ derived }) => ({
        async save(_, { id, icon, images }) {
          await derived.blobRefs.set(id, [
            ...(registered.includes('icon') && icon !== null
              ? [use(icon)]
              : []),
            ...(registered.includes('images')
              ? images.map(({ blob }) => use(blob))
              : []),
          ])
        },
        async rename() {},
      }))
      .allow(() => ({ save: ({ user }) => user !== 'mallory' }))
      .operation(() => ({
        save: (id: string, icon: string | null, images: string[]) => [
          { id, icon, images: images.map((blob) => ({ blob })) },
        ],
        rename: (id: string, name: string) => [{ id, name }],
      }))
      .define()

  const check = (
    registered: ('icon' | 'images')[],
    icon: string | null,
    images: string[]
  ) => {
    const def = defineAlbumPlugin(registered)
    return checkConvergence(
      'album',
      defineFixture({ album: def }, async ({ a, b, sync, forge }) => {
        await a.plugins.album.operator.save('x', icon, images)
        await sync()
        await b.plugins.album.operator.save('y', null, [])
        await b.plugins.album.operator.rename('y', 'name')
        // allow が拒否する operation の中身は、登録されなくてよい
        await forge(
          'mallory',
          await b.operation.album.save('z', blob(8), [blob(9)])
        )
      }),
      { rounds: 1 }
    )
  }

  test('すべての位置の中身を登録すれば、違反は無い', async () => {
    expect(
      await check(['icon', 'images'], blob(1), [blob(2), blob(3)])
    ).toEqual([])
  })

  test('片方の位置の登録を忘れると、その位置の違反になる', async () => {
    const violations = await check(['images'], blob(1), [blob(2)])
    expect(violations).toEqual([
      {
        kind: 'missingBlobRef',
        plugin: 'album',
        type: 'save',
        path: 'icon',
        hasValue: true,
      },
    ])
    expect(describeViolation(violations[0]!)).toContain('album.save の icon')
    expect(await check(['icon'], blob(1), [blob(2)])).toMatchObject([
      { kind: 'missingBlobRef', path: 'images[].blob', hasValue: true },
    ])
  })

  test('fixture にその位置の値を持つ operation が無いと、違反になる', async () => {
    const def = defineAlbumPlugin(['icon', 'images'])
    const violations = await checkConvergence(
      'album',
      defineFixture({ album: def }, async ({ a }) => {
        await a.plugins.album.operator.save('x', blob(1), [])
      }),
      { rounds: 1 }
    )
    expect(violations).toEqual([
      {
        kind: 'missingBlobRef',
        plugin: 'album',
        type: 'save',
        path: 'images[].blob',
        hasValue: false,
      },
    ])
    expect(describeViolation(violations[0]!)).toContain('fixture に足す')
  })
})
