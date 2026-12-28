import {
  downloadGithubSource,
  githubLabel,
  isSourcePath,
  parseGithubSource,
  readSourceFolder,
  resolveGithubSource,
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
      {
        owner: '482f',
        repo: 'nomie-plugin-sample',
        at: { ref: null, path: '' },
      },
    ],
    ['a/b@v1.2', { owner: 'a', repo: 'b', at: { ref: 'v1.2', path: '' } }],
    [
      '482f/nomie-plugins/plugins/bookmark',
      {
        owner: '482f',
        repo: 'nomie-plugins',
        at: { ref: null, path: 'plugins/bookmark' },
      },
    ],
    [
      'a/b/plugins/x/@claude-duet/y',
      {
        owner: 'a',
        repo: 'b',
        at: { ref: 'claude-duet/y', path: 'plugins/x' },
      },
    ],
    ['a/b/', { owner: 'a', repo: 'b', at: { ref: null, path: '' } }],
    [
      ' https://github.com/a/b ',
      { owner: 'a', repo: 'b', at: { ref: null, path: '' } },
    ],
    [
      'https://github.com/a/b.git',
      { owner: 'a', repo: 'b', at: { ref: null, path: '' } },
    ],
    [
      'https://github.com/a/b/tree/feature/x/plugins/y/',
      { owner: 'a', repo: 'b', at: { treePath: 'feature/x/plugins/y' } },
    ],
  ])('%s を読む', (text, expected) => {
    expect(parseGithubSource(text)).toStrictEqual(expected)
  })

  test('URL のパーセント符号化を戻す', () => {
    expect(
      parseGithubSource(
        'https://github.com/a/b/tree/main/%E3%83%97%E3%83%A9%E3%82%B0'
      )
    ).toStrictEqual({ owner: 'a', repo: 'b', at: { treePath: 'main/プラグ' } })
  })

  test.each([
    ['a'],
    ['https://github.com/a/b/tree/main/%E3'],
    ['https://github.com/a/b/tree/main/my%20plugin'],
    ['https://github.com/a/b/tree/main/x%40y'],
    ['a/b/../c'],
    ['a/b//c'],
    ['a/b/./c'],
    ['a/b/c@'],
    ['https://github.com/a/b/tree/'],
    ['https://github.com/a/b/tree//'],
    ['https://github.com/a/b/blob/main/x'],
    ['http://github.com/a/b'],
    ['a b/c'],
    ['https://example.com/a/b'],
  ])('%s は断る', (text) => {
    expect(() => parseGithubSource(text)).toThrow('not a GitHub repository')
  })

  test('表示は読み直すと同じ指定になる', () => {
    const cases = [
      { owner: 'a', repo: 'b', ref: null, path: '' },
      { owner: 'a', repo: 'b', ref: 'main', path: '' },
      { owner: 'a', repo: 'b', ref: 'claude-duet/y', path: 'plugins/x' },
    ]
    expect(cases.map(githubLabel)).toStrictEqual([
      'a/b',
      'a/b@main',
      'a/b/plugins/x@claude-duet/y',
    ])
    for (const { owner, repo, ref, path } of cases) {
      expect(
        parseGithubSource(githubLabel({ owner, repo, ref, path }))
      ).toStrictEqual({ owner, repo, at: { ref, path } })
    }
  })
})

/** 決めてから取る (画面と同じ順) */
async function fetchGithubSource(
  source: Parameters<typeof resolveGithubSource>[0],
  fetcher: typeof fetch
) {
  const resolved = await resolveGithubSource(source, fetcher)
  return { files: await downloadGithubSource(resolved, fetcher), resolved }
}

describe('GitHub から集める', () => {
  const sha = 'c0ffee'
  const rootTree = 'r00t'
  const folderTree = 'f01der'
  const commitBody = { sha, commit: { tree: { sha: rootTree } } }
  function fakeFetch(options: { truncated?: boolean; size?: number } = {}) {
    const requested: string[] = []
    const responses: { [url in string]: unknown } = {
      'https://api.github.com/repos/a/b': { default_branch: 'trunk' },
      'https://api.github.com/repos/a/b/commits/trunk': commitBody,
      'https://api.github.com/repos/a/b/commits/v1': commitBody,
      'https://api.github.com/repos/a/b/commits/claude-duet%2Fy': commitBody,
      // 本物の GitHub は、木の一覧の `sha` に、引いた commit の sha をそのまま返す (根の木の sha ではない)
      [`https://api.github.com/repos/a/b/git/trees/${sha}?recursive=1`]: {
        sha,
        truncated: options.truncated ?? false,
        tree: [
          { path: 'public/nomie-plugin.json', type: 'blob', sha: 'm', size: 2 },
          { path: 'src', type: 'tree', sha: 's' },
          {
            path: 'src/my file.ts',
            type: 'blob',
            sha: 'c',
            size: options.size ?? 1,
          },
          { path: 'readme.md', type: 'blob', sha: 'r', size: 1 },
          { path: 'plugins', type: 'tree', sha: 'p' },
          { path: 'plugins/x', type: 'tree', sha: folderTree },
          {
            path: 'plugins/x/nomie-plugin.json',
            type: 'blob',
            sha: 'n',
            size: 2,
          },
          { path: 'plugins/x/src', type: 'tree', sha: 'xs' },
          { path: 'plugins/x/src/core.ts', type: 'blob', sha: 'xc', size: 1 },
          { path: 'plugins/x/readme.md', type: 'blob', sha: 'xr', size: 1 },
          { path: 'plugins/xy/src/core.ts', type: 'blob', sha: 'yc', size: 1 },
          { path: 'plugins/z.ts', type: 'blob', sha: 'z', size: 1 },
        ],
      },
    }
    const raw: { [url in string]: string } = {
      [`https://raw.githubusercontent.com/a/b/${sha}/public/nomie-plugin.json`]:
        '{}',
      [`https://raw.githubusercontent.com/a/b/${sha}/src/my%20file.ts`]: 'c',
      [`https://raw.githubusercontent.com/a/b/${sha}/plugins/x/nomie-plugin.json`]:
        '{"x":1}',
      [`https://raw.githubusercontent.com/a/b/${sha}/plugins/x/src/core.ts`]:
        'xc',
    }
    const fetcher = (async (input: URL | RequestInfo) => {
      const url = String(input)
      requested.push(url)
      if (url in responses) {
        return Response.json(responses[url])
      }
      if (url.startsWith('https://api.github.com/repos/a/b/commits/')) {
        return new Response('', { status: 422 })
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
    const { files, resolved } = await fetchGithubSource(
      parseGithubSource('a/b'),
      fetcher
    )
    expect(resolved).toMatchObject({
      ref: null,
      path: '',
      commit: sha,
      tree: rootTree,
    })
    expect([...files.keys()]).toStrictEqual([
      'public/nomie-plugin.json',
      'src/my file.ts',
    ])
    expect(
      requested.filter((url) => url.startsWith('https://api.'))
    ).toHaveLength(3)
  })

  test('フォルダの下だけを、フォルダからのパスで取り、フォルダの木の sha を返す', async () => {
    const { fetcher, requested } = fakeFetch()
    const { files, resolved } = await fetchGithubSource(
      parseGithubSource('a/b/plugins/x@v1'),
      fetcher
    )
    expect(resolved).toMatchObject({
      ref: 'v1',
      path: 'plugins/x',
      commit: sha,
      tree: folderTree,
    })
    expect(
      [...files].map(([path, data]) => [path, decoder.decode(data)])
    ).toStrictEqual([
      ['nomie-plugin.json', '{"x":1}'],
      ['src/core.ts', 'xc'],
    ])
    // 名前の始まりが同じ隣のフォルダ (plugins/xy) の中身は取らない
    expect(requested.some((url) => url.includes('plugins/xy'))).toBe(false)
  })

  test('木の sha を決めるだけなら中身を取らない', async () => {
    const { fetcher, requested } = fakeFetch()
    const resolved = await resolveGithubSource(
      parseGithubSource('a/b/plugins/x@v1'),
      fetcher
    )
    expect(resolved.tree).toBe(folderTree)
    expect(requested.some((url) => url.startsWith('https://raw.'))).toBe(false)
  })

  test('/tree/ の URL は、短い ref から当たるまで試して、残りをフォルダにする', async () => {
    const { fetcher, requested } = fakeFetch()
    const resolved = await resolveGithubSource(
      parseGithubSource('https://github.com/a/b/tree/claude-duet/y/plugins/x'),
      fetcher
    )
    expect(resolved).toMatchObject({
      ref: 'claude-duet/y',
      path: 'plugins/x',
      tree: folderTree,
    })
    expect(requested.filter((url) => url.includes('/commits/'))).toStrictEqual([
      'https://api.github.com/repos/a/b/commits/claude-duet',
      'https://api.github.com/repos/a/b/commits/claude-duet%2Fy',
    ])
    expect(githubLabel(resolved)).toBe('a/b/plugins/x@claude-duet/y')
  })

  test('/tree/ の URL の ref がどの候補にも当たらなければ断る', async () => {
    await expect(
      resolveGithubSource(
        parseGithubSource('https://github.com/a/b/tree/no/such'),
        fakeFetch().fetcher
      )
    ).rejects.toThrow(
      'a/b has no branch, tag or commit at the start of no/such'
    )
  })

  test.each([['plugins/none'], ['plugins/z.ts'], ['plugins/x/src/core.ts']])(
    '無いフォルダ (%s) は断る',
    async (path) => {
      await expect(
        resolveGithubSource(
          parseGithubSource(`a/b/${path}@v1`),
          fakeFetch().fetcher
        )
      ).rejects.toThrow(`a/b has no folder named ${path}`)
    }
  )

  test('ref があれば既定のブランチを引かない', async () => {
    const { fetcher, requested } = fakeFetch()
    await fetchGithubSource(parseGithubSource('a/b@v1'), fetcher)
    expect(requested[0]).toBe('https://api.github.com/repos/a/b/commits/v1')
  })

  test.each([
    [{ truncated: true }, 'too large to list'],
    [{ size: sourceLimits.bytes }, 'bytes under src/'],
  ])('%j なら断る', async (options, message) => {
    await expect(
      fetchGithubSource(parseGithubSource('a/b'), fakeFetch(options).fetcher)
    ).rejects.toThrow(message)
  })

  test('フォルダの上限はフォルダの中だけで数える', async () => {
    // フォルダの外の src/my file.ts は上限を超える大きさだが、plugins/x には入らない
    await expect(
      resolveGithubSource(
        parseGithubSource('a/b/plugins/x@v1'),
        fakeFetch({ size: sourceLimits.bytes }).fetcher
      )
    ).resolves.toMatchObject({ tree: folderTree })
  })

  test('無い ref は名前を出して断る', async () => {
    await expect(
      fetchGithubSource(parseGithubSource('a/b@main'), fakeFetch().fetcher)
    ).rejects.toThrow('a/b has no branch, tag or commit named main')
  })

  test('取れなければ断る', async () => {
    await expect(
      fetchGithubSource(parseGithubSource('x/y'), fakeFetch().fetcher)
    ).rejects.toThrow('failed to fetch https://api.github.com/repos/x/y: 404')
  })
})
