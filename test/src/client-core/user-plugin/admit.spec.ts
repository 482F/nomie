import { describe, expect, test } from 'vitest'
import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import {
  admitUserPlugins,
  type LoadedCopy,
} from '@nomie/client-core/user-plugin/admit.ts'
import {
  assertNoSameVersionChange,
  findSameVersionChanges,
} from '@nomie/client-core/user-plugin/compat.ts'
import {
  parseManifest,
  type PluginManifest,
} from '@nomie/client-core/user-plugin/manifest.ts'
import { definePlugin } from '@nomie/client-core/plugin/definer/index.ts'
import { setupTerminal } from '../../helper/terminal.ts'
import { coreEntry, createHostLoader } from '../../helper/user-plugin.ts'

const builtins = Object.values(builtinPluginDefs)

function manifestOf(name: string): PluginManifest {
  return parseManifest({
    name,
    version: '1',
    apiVersion: 1,
    core: 'core.js',
    ui: null,
  })
}

async function loadCopy(
  name: string,
  options: Parameters<typeof coreEntry>[0] = {}
): Promise<Extract<LoadedCopy, { module: unknown }>> {
  const module = await createHostLoader().load(
    coreEntry({ name, ...options }),
    {}
  )
  return { name, manifest: manifestOf(name), module }
}

describe('写しを本体に入れる前に照らし合わせる', () => {
  test('規則に合う写しを入れる', async () => {
    const { plugins, results } = admitUserPlugins(builtins, [
      await loadCopy('f482.bookmark'),
    ])
    expect(plugins.map(({ name }) => name)).toStrictEqual(['f482.bookmark'])
    expect(results.get('f482.bookmark')).toStrictEqual({ status: 'admitted' })
  })

  test('ビルトインと名前が重なる', async () => {
    const copy: LoadedCopy = {
      name: 'f482.tag',
      manifest: manifestOf('f482.tag'),
      module: await createHostLoader().load(
        coreEntry({ name: 'tag', table: 'tags_copy' }),
        {}
      ),
    }
    const { plugins, results } = admitUserPlugins(builtins, [copy])
    expect(plugins).toStrictEqual([])
    expect(results.get('f482.tag')?.status).toBe('failed')
    // 照らし合わせを通ったものだけで、端末の層の用意は成功する
    const setup = await setupTerminal({ plugins: [...builtins, ...plugins] })
    expect(setup.terminal.list()).toStrictEqual([])
  })

  test('テーブル名の規則', async () => {
    const { results } = admitUserPlugins(builtins, [
      await loadCopy('f482.bookmark', { table: 'bookmarks' }),
    ])
    expect(results.get('f482.bookmark')).toMatchObject({
      status: 'failed',
      error: { message: expect.stringMatching(/f482__/) },
    })
  })

  test('manifest の名前の定義が無い', async () => {
    const copy: LoadedCopy = {
      name: 'f482.other',
      manifest: manifestOf('f482.other'),
      module: (await loadCopy('f482.bookmark')).module,
    }
    expect(
      admitUserPlugins(builtins, [copy]).results.get('f482.other')
    ).toMatchObject({
      status: 'failed',
    })
  })

  test('同じ名前の写しは、名前の順で先のものだけ入る', async () => {
    const first = await loadCopy('f482.bookmark')
    const second: LoadedCopy = {
      ...(await loadCopy('f482.bookmark', { table: 'f482__other' })),
      name: 'f482.zzz',
      manifest: manifestOf('f482.zzz'),
    }
    const { plugins, results } = admitUserPlugins(builtins, [second, first])
    expect(plugins).toHaveLength(1)
    expect(results.get('f482.bookmark')?.status).toBe('admitted')
    expect(results.get('f482.zzz')?.status).toBe('failed')
  })

  test('写しがまとめた別の実体の定義は入れない', () => {
    const copy: LoadedCopy = {
      name: 'f482.bookmark',
      manifest: manifestOf('f482.bookmark'),
      module: {
        plugins: [
          {
            ...definePlugin()
              .name('f482.bookmark')
              .schema(() => ({}))
              .consumer(() => ({}))
              .operation(() => ({}))
              .define(),
          },
        ],
      },
    }
    expect(
      admitUserPlugins(builtins, [copy]).results.get('f482.bookmark')
    ).toMatchObject({
      status: 'failed',
    })
  })

  test('読み込めなかった写しは理由を持つ', () => {
    const { results } = admitUserPlugins(builtins, [
      { name: 'f482.broken', error: new RangeError('broken') },
    ])
    expect(results.get('f482.broken')).toStrictEqual({
      status: 'failed',
      error: { name: 'RangeError', message: 'broken' },
    })
  })
})

describe('同じ版で body を変えたかを比べる', () => {
  test('版を上げずに body を変えた版', async () => {
    const before = (await loadCopy('f482.bookmark')).module['plugins'] as never
    const after = (
      await loadCopy('f482.bookmark', {
        body: '{ url: string(), title: string() }',
      })
    ).module['plugins'] as never
    expect(findSameVersionChanges(before, after)).toStrictEqual([
      { plugin: 'f482.bookmark', type: 'add' },
    ])
    expect(() => assertNoSameVersionChange(before, after)).toThrow()
  })

  test('版を上げれば通る', async () => {
    const before = (await loadCopy('f482.bookmark')).module['plugins'] as never
    const after = (
      await loadCopy('f482.bookmark', {
        version: 2,
        body: '{ url: string(), title: string() }',
      })
    ).module['plugins'] as never
    expect(findSameVersionChanges(before, after)).toStrictEqual([])
  })
})
