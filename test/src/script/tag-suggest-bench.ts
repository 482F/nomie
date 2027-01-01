/*
 * タグの候補 (tag の core の suggestTags) の 1 回の時間を測る台 (change tag-completion の Decision 1)。手で回す。
 *
 *   node test/src/script/tag-suggest-bench.ts [--tags 10000] [--pairs 100000]
 *
 * - node:sqlite と、sqlite-wasm (同じ wasm を Node のメモリで動かす。OPFS の読み書きは含まない) で測る
 * - タグの名前は、英字の 3〜8 文字と、半分はかなを混ぜたもの。表示名は 1 割を rename で変える。付け外しの組は、よく使うタグに偏らせる
 * - 1 回目 (そろえた形を覚える前) と、2 回目以降の中央値を出す
 */
import { parseArgs } from 'node:util'
import { openSqliteWasmInThisThread } from '@my/util/sql-store/sqlite-wasm.ts'
import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import * as tagTable from '@nomie/client-core/plugin/builtin/tag/table.ts'
import { setupPlugins } from '../helper/client-core.ts'

const { values } = parseArgs({
  options: {
    tags: { type: 'string', default: '10000' },
    pairs: { type: 'string', default: '100000' },
  },
})
const tagCount = Number(values.tags)
const pairCount = Number(values.pairs)

/** seed から決まる乱数 (mulberry32) */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const rand = random(1)
const letters = 'abcdefghijklmnopqrstuvwxyz'
const kana = 'アイウエオカキクケコサシスセソタチツテトナニヌネノ'
function word() {
  const length = 3 + Math.floor(rand() * 6)
  let text = ''
  for (let i = 0; i < length; i++) {
    const pool = rand() < 0.5 ? letters : kana
    text += pool[Math.floor(rand() * pool.length)]
  }
  return text
}

async function measure(engine: 'node-sqlite' | 'sqlite-wasm') {
  const context = await setupPlugins(
    builtinPluginDefs,
    engine === 'sqlite-wasm'
      ? { connection: await openSqliteWasmInThisThread({ type: 'memory' }) }
      : {}
  )
  const names = new Set<string>()
  while (names.size < tagCount) {
    names.add(word())
  }
  const tags = [...names].map((name, i) => ({
    id: tagTable.tags.columns.id.as(`tag:${name}`),
    name,
    color: '',
    operationId: `op-${i}`,
    lamport: i,
    initialDisplayName: null,
    initialLamport: null,
    initialOperationId: null,
    renamedName: i % 10 === 0 ? `Renamed ${word()}` : null,
    renameLamport: i % 10 === 0 ? i : null,
    renameOperationId: i % 10 === 0 ? `rn-${i}` : null,
  }))
  for (let i = 0; i < tags.length; i += 2000) {
    await context.sqlStore.table(tagTable.tags).saveAll(tags.slice(i, i + 2000))
  }
  const pairs = new Map<string, tagTable.TagRecord>()
  while (pairs.size < pairCount) {
    // よく使うタグに偏らせる (rand の 3 乗)
    const tag = tags[Math.floor(rand() ** 3 * tags.length)]!
    const recordId = `r${Math.floor(rand() * pairCount)}`
    pairs.set(`${tag.id} ${recordId}`, {
      tagId: tag.id,
      recordId,
      attached: rand() < 0.95,
      lamport: 0,
      operationId: 'x',
    })
  }
  const pairRows = [...pairs.values()]
  for (let i = 0; i < pairRows.length; i += 5000) {
    await context.sqlStore
      .table(tagTable.tagsRecords)
      .saveAll(pairRows.slice(i, i + 5000))
  }

  const exposed = context.pluginRuntime.expose(context.plugins)
  for (const input of ['', 'a', 'ab', 'abc', 'ア', 'zzzz']) {
    const times: number[] = []
    let found = 0
    for (let i = 0; i < 7; i++) {
      const start = performance.now()
      found = (await exposed.tag.core.suggestTags(input, [], 8)).length
      times.push(performance.now() - start)
    }
    const [first, ...rest] = times
    rest.sort((a, b) => a - b)
    console.log(
      `${engine} tags=${tagCount} pairs=${pairCount} input=${JSON.stringify(input)} found=${found} first=${first!.toFixed(1)}ms median=${rest[Math.floor(rest.length / 2)]!.toFixed(1)}ms`
    )
  }
}

await measure('node-sqlite')
await measure('sqlite-wasm')
