import {
  fetchGithubSource,
  githubLabel,
  isSourcePath,
  parseGithubSource,
  readSourceFolder,
  sourceLimits,
} from '@nomie/client-web/src/user-plugins/build/source.ts'
import { describe, expect, test } from 'vitest'

/*
 * nomie の中でビルドするソースを集める (spec の user-plugin の「ソースからビルドする」)
 */

const encoder = new TextEncoder()
const decoder = new TextDecoder()

function file(path: string, text = 'x') {
  const data = encoder.encode(text)
  return {
    webkitRelativePath: path,
    size: data.length,
    arrayBuffer: async () => data.buffer,
  }
}

describe('手元のフォルダ', () => {
  test('manifest と src の下だけを集め、node_modules と dist は除く', async () => {
    const { label, files } = await readSourceFolder([
      file('repo/public/nomie-plugin.json', '{}'),
      file('repo/src/core.ts', 'c'),
      file('repo/src/parts/A.vue', 'a'),
      file('repo/src/node_modules/x.js'),
      file('repo/node_modules/vue/index.js'),
      file('repo/dist/core.js'),
      file('repo/package.json'),
      file('repo/readme.md'),
    ])
    expect(label).toBe('repo')
    expect([...files.keys()]).toStrictEqual([
      'public/nomie-plugin.json',
      'src/core.ts',
      'src/parts/A.vue',
    ])
    expect(decoder.decode(files.get('src/core.ts'))).toBe('c')
  })

  test('上限を超えたら断る', async () => {
    const many = Array.from({ length: sourceLimits.files + 1 }, (_, i) =>
      file(`repo/src/f${i}.ts`)
    )
    await expect(readSourceFolder(many)).rejects.toThrow(
      `more than ${sourceLimits.files} files`
    )
    await expect(
      readSourceFolder([
        { ...file('repo/src/big.ts'), size: sourceLimits.bytes + 1 },
      ])
    ).rejects.toThrow('bytes under src/')
  })

  test.each([
    ['nomie-plugin.json', true],
    ['public/nomie-plugin.json', true],
    ['src/a/b.ts', true],
    ['src/.git/x', false],
    ['public/other.json', false],
    ['srcx/a.ts', false],
  ])('%s を集めるのは %s', (path, expected) => {
    expect(isSourcePath(path)).toBe(expected)
  })
})

describe('GitHub の指定', () => {
  test.each([
    [
      '482f/nomie-plugin-sample',
      { owner: '482f', repo: 'nomie-plugin-sample', ref: null },
    ],
    ['a/b@v1.2', { owner: 'a', repo: 'b', ref: 'v1.2' }],
    [' https://github.com/a/b ', { owner: 'a', repo: 'b', ref: null }],
    ['https://github.com/a/b.git', { owner: 'a', repo: 'b', ref: null }],
    [
      'https://github.com/a/b/tree/feature/x',
      { owner: 'a', repo: 'b', ref: 'feature/x' },
    ],
  ])('%s を読む', (text, expected) => {
    expect(parseGithubSource(text)).toStrictEqual(expected)
  })

  test.each([
    ['a'],
    ['a/b/c'],
    ['http://github.com/a/b'],
    ['a b/c'],
    ['https://example.com/a/b'],
  ])('%s は断る', (text) => {
    expect(() => parseGithubSource(text)).toThrow('not a GitHub repository')
  })

  test('表示', () => {
    expect(githubLabel({ owner: 'a', repo: 'b', ref: null })).toBe('a/b')
    expect(githubLabel({ owner: 'a', repo: 'b', ref: 'main' })).toBe('a/b@main')
  })
})

describe('GitHub から集める', () => {
  const sha = 'c0ffee'
  function fakeFetch(options: { truncated?: boolean; size?: number } = {}) {
    const requested: string[] = []
    const responses: { [url in string]: unknown } = {
      'https://api.github.com/repos/a/b': { default_branch: 'trunk' },
      'https://api.github.com/repos/a/b/commits/trunk': { sha },
      'https://api.github.com/repos/a/b/commits/v1': { sha },
      [`https://api.github.com/repos/a/b/git/trees/${sha}?recursive=1`]: {
        truncated: options.truncated ?? false,
        tree: [
          { path: 'public/nomie-plugin.json', type: 'blob', size: 2 },
          { path: 'src', type: 'tree' },
          { path: 'src/my file.ts', type: 'blob', size: options.size ?? 1 },
          { path: 'readme.md', type: 'blob', size: 1 },
        ],
      },
    }
    const raw: { [url in string]: string } = {
      [`https://raw.githubusercontent.com/a/b/${sha}/public/nomie-plugin.json`]:
        '{}',
      [`https://raw.githubusercontent.com/a/b/${sha}/src/my%20file.ts`]: 'c',
    }
    const fetcher = (async (input: URL | RequestInfo) => {
      const url = String(input)
      requested.push(url)
      if (url in responses) {
        return Response.json(responses[url])
      }
      const text = raw[url]
      return text === undefined
        ? new Response('', { status: 404 })
        : new Response(text)
    }) as typeof fetch
    return { fetcher, requested }
  }

  test('既定のブランチの commit の、manifest と src の下を取る', async () => {
    const { fetcher, requested } = fakeFetch()
    const { files, commit } = await fetchGithubSource(
      { owner: 'a', repo: 'b', ref: null },
      fetcher
    )
    expect(commit).toBe(sha)
    expect([...files.keys()]).toStrictEqual([
      'public/nomie-plugin.json',
      'src/my file.ts',
    ])
    expect(
      requested.filter((url) => url.startsWith('https://api.'))
    ).toHaveLength(3)
  })

  test('ref があれば既定のブランチを引かない', async () => {
    const { fetcher, requested } = fakeFetch()
    await fetchGithubSource({ owner: 'a', repo: 'b', ref: 'v1' }, fetcher)
    expect(requested[0]).toBe('https://api.github.com/repos/a/b/commits/v1')
  })

  test.each([
    [{ truncated: true }, 'too large to list'],
    [{ size: sourceLimits.bytes }, 'bytes under src/'],
  ])('%j なら断る', async (options, message) => {
    await expect(
      fetchGithubSource(
        { owner: 'a', repo: 'b', ref: null },
        fakeFetch(options).fetcher
      )
    ).rejects.toThrow(message)
  })

  test('無い ref は名前を出して断る', async () => {
    await expect(
      fetchGithubSource(
        { owner: 'a', repo: 'b', ref: 'main' },
        fakeFetch().fetcher
      )
    ).rejects.toThrow('a/b has no branch, tag or commit named main')
  })

  test('取れなければ断る', async () => {
    await expect(
      fetchGithubSource(
        { owner: 'x', repo: 'y', ref: null },
        fakeFetch().fetcher
      )
    ).rejects.toThrow('failed to fetch https://api.github.com/repos/x/y: 404')
  })
})
