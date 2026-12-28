import { InvalidPluginError } from '@nomie/client-core/user-plugin/manifest.ts'

/*
 * nomie の中でビルドするソース (change user-plugins の 2 段目・3 段目)。リポジトリの根からのパス (`/` 区切り) → 中身。
 * 手元のフォルダ (`<input webkitdirectory>`) か、GitHub のリポジトリかその中のフォルダ (api.github.com の木と raw.githubusercontent.com の中身。どちらも CORS を許す) から集める
 */

/** リポジトリの根からのパス → 中身 */
export type SourceFiles = ReadonlyMap<string, Uint8Array>

/** 集めないフォルダ (ビルドに使わず、大きいことがある) */
const skippedSegments: ReadonlySet<string> = new Set([
  'node_modules',
  '.git',
  'dist',
])

/** ビルドに使うファイルか (manifest と `src/` の下) */
export function isSourcePath(path: string): boolean {
  const segments = path.split('/')
  if (segments.some((segment) => skippedSegments.has(segment))) {
    return false
  }
  return (
    path === 'nomie-plugin.json' ||
    path === 'public/nomie-plugin.json' ||
    path.startsWith('src/')
  )
}

/** 集めるファイルの数と大きさの上限 (取り違えて大きなフォルダやリポジトリを選んだときに止める) */
export const sourceLimits = { files: 500, bytes: 10 * 1024 ** 2 } as const

function assertWithinLimits(count: number, bytes: number) {
  if (count > sourceLimits.files || bytes > sourceLimits.bytes) {
    throw new InvalidPluginError(
      `the source has more than ${sourceLimits.files} files or ${sourceLimits.bytes} bytes under src/`
    )
  }
}

/** フォルダから選んだファイル (`webkitRelativePath` は `<フォルダ>/<パス>`) から、ソースを集める */
export async function readSourceFolder(
  files: Iterable<{
    webkitRelativePath: string
    size: number
    arrayBuffer(): Promise<ArrayBuffer>
  }>
): Promise<{ label: string; files: Map<string, Uint8Array> }> {
  const picked: {
    path: string
    file: { arrayBuffer(): Promise<ArrayBuffer> }
  }[] = []
  let label = ''
  let bytes = 0
  for (const file of files) {
    const [folder = '', ...rest] = file.webkitRelativePath.split('/')
    const path = rest.join('/')
    if (!isSourcePath(path)) {
      continue
    }
    label = folder
    bytes += file.size
    picked.push({ path, file })
    assertWithinLimits(picked.length, bytes)
  }
  const read = new Map<string, Uint8Array>()
  for (const { path, file } of picked) {
    read.set(path, new Uint8Array(await file.arrayBuffer()))
  }
  return { label, files: read }
}

/**
 * GitHub のリポジトリの中の、ソースの根のフォルダ。`path` は根からのパス (`/` 区切り。空ならリポジトリの根)。
 * GitHub の URL の `/tree/<ref>/<フォルダ>` は ref が `/` を含みうるので、ref とフォルダの区切りを、取るときに ref が当たるまで決めない (`treePath`)
 */
export type GithubSource = {
  owner: string
  repo: string
  at: { ref: string | null; path: string } | { treePath: string }
}

const namePart = /^[A-Za-z0-9_.-]+$/

/**
 * フォルダのパスを読む (前と後ろの `/` を 1 つずつ外す)。`.`・`..`・空の区間を含むか、空白か `@` を含めば null
 * (空白と `@` は、取り込み元に残す短い形 `<owner>/<repo>/<フォルダ>@<ref>` を読み直せなくするため断る)
 */
function parseFolderPath(text: string): string | null {
  const trimmed = text.replace(/^\/|\/$/g, '')
  if (trimmed === '') {
    return ''
  }
  const segments = trimmed.split('/')
  return /[\s@]/.test(trimmed) ||
    segments.some(
      (segment) => segment === '' || segment === '.' || segment === '..'
    )
    ? null
    : trimmed
}

/**
 * `<owner>/<repo>[/<フォルダ>][@<ref>]`、`https://github.com/<owner>/<repo>` (後ろに `/tree/<ref>[/<フォルダ>]` があればその ref とフォルダ) を読む。
 * 読めなければ `InvalidPluginError`
 */
export function parseGithubSource(text: string): GithubSource {
  const trimmed = text.trim()
  const url =
    /^https:\/\/github\.com\/([^/]+)\/([^/#?]+?)(?:\.git)?(?:\/tree\/([^#?]+?))?\/?$/.exec(
      trimmed
    )
  const short = /^([^/@\s]+)\/([^/@\s]+)((?:\/[^@\s]*)?)(?:@(\S+))?$/.exec(
    trimmed
  )
  const fail = () =>
    new InvalidPluginError(
      `not a GitHub repository (<owner>/<repo>[/<folder>][@<ref>] or https://github.com/<owner>/<repo>[/tree/<ref>/<folder>]): ${text}`
    )
  const match = url ?? short
  const [, owner = '', repo = '', encoded = ''] = match ?? []
  // URL はパーセント符号化されている (日本語のフォルダ名など)
  let rest = encoded
  if (url !== null) {
    try {
      rest = decodeURIComponent(encoded)
    } catch {
      throw fail()
    }
  }
  if (match === null || !namePart.test(owner) || !namePart.test(repo)) {
    throw fail()
  }
  const path = parseFolderPath(rest)
  // `/tree/` の後には ref が要る
  if (path === null || (url?.[3] !== undefined && path === '')) {
    throw fail()
  }
  if (url !== null) {
    return {
      owner,
      repo,
      at: url[3] === undefined ? { ref: null, path: '' } : { treePath: path },
    }
  }
  return { owner, repo, at: { ref: match[4] ?? null, path } }
}

/** GitHub の指定の表示 (取り込み元に残し、作り直すときに読み直す)。`<owner>/<repo>[/<フォルダ>][@<ref>]` */
export function githubLabel(source: {
  owner: string
  repo: string
  ref: string | null
  path: string
}): string {
  return `${source.owner}/${source.repo}${source.path === '' ? '' : `/${source.path}`}${source.ref === null ? '' : `@${source.ref}`}`
}

/** 指定を commit とフォルダまで決めたもの */
export type ResolvedGithubSource = {
  owner: string
  repo: string
  /** 指定の ref (`/tree/` の URL なら区切りを決めたもの)。無ければ null (既定のブランチ) */
  ref: string | null
  /** ソースの根のフォルダ (リポジトリの根からのパス。空なら根) */
  path: string
  /** 取った commit の sha */
  commit: string
  /** ソースの根のフォルダの木の sha (フォルダの中身だけで決まる。`git rev-parse <commit>:<フォルダ>` と同じ) */
  tree: string
  /** 集めるファイル (リポジトリの根からのパス) */
  blobs: { path: string; size: number }[]
}

type GithubFetch = (url: string) => Promise<Response>

function githubFetcher(fetcher: typeof fetch): GithubFetch {
  return async (url) =>
    await fetcher(url, {
      headers: url.startsWith('https://api.github.com/')
        ? { Accept: 'application/vnd.github+json' }
        : {},
    })
}

async function okResponse(get: GithubFetch, url: string) {
  const response = await get(url)
  if (!response.ok) {
    throw new InvalidPluginError(`failed to fetch ${url}: ${response.status}`)
  }
  return response
}

/**
 * 指定を、commit の sha とフォルダの木の sha と、集めるファイルの一覧にする (中身は取らない)。
 * 鍵を使わない api.github.com は 1 時間に 60 回までなので、2〜3 回だけ呼ぶ (`/tree/` の URL は、ref の候補が外れるたびに 1 回足す)
 */
export async function resolveGithubSource(
  source: GithubSource,
  fetcher: typeof fetch = fetch
): Promise<ResolvedGithubSource> {
  const get = githubFetcher(fetcher)
  const repoPath = `${encodeURIComponent(source.owner)}/${encodeURIComponent(source.repo)}`
  /**
   * ref の commit の sha と、その commit の根の木の sha。無い ref (422 か 404) なら null。
   * 根の木の sha は commit の応答から取る (木の一覧の応答の `sha` は、引いた commit の sha をそのまま返す。2026-12-28 に本物の GitHub で確かめた)
   */
  const commitOf = async (ref: string) => {
    const url = `https://api.github.com/repos/${repoPath}/commits/${encodeURIComponent(ref)}`
    const response = await get(url)
    if (response.status === 422 || response.status === 404) {
      return null
    }
    if (!response.ok) {
      throw new InvalidPluginError(`failed to fetch ${url}: ${response.status}`)
    }
    const body = (await response.json()) as {
      sha: string
      commit: { tree: { sha: string } }
    }
    return { commit: body.sha, rootTree: body.commit.tree.sha }
  }
  /** `/tree/<ref>/<フォルダ>`: 短い ref から順に、当たるまで試す */
  const resolveTreePath = async (treePath: string) => {
    const segments = treePath.split('/')
    for (let i = 1; i <= segments.length; i++) {
      const ref = segments.slice(0, i).join('/')
      const found = await commitOf(ref)
      if (found !== null) {
        return { ref, path: segments.slice(i).join('/'), ...found }
      }
    }
    throw new InvalidPluginError(
      `${source.owner}/${source.repo} has no branch, tag or commit at the start of ${treePath} (or the repository is missing or private)`
    )
  }
  const resolveRefAndPath = async (at: {
    ref: string | null
    path: string
  }) => {
    const target =
      at.ref ??
      (
        (await (
          await okResponse(get, `https://api.github.com/repos/${repoPath}`)
        ).json()) as { default_branch: string }
      ).default_branch
    const found = await commitOf(target)
    if (found === null) {
      throw new InvalidPluginError(
        `${source.owner}/${source.repo} has no branch, tag or commit named ${target}`
      )
    }
    return { ref: at.ref, path: at.path, ...found }
  }
  const { ref, path, commit, rootTree } =
    'treePath' in source.at
      ? await resolveTreePath(source.at.treePath)
      : await resolveRefAndPath(source.at)
  const listing = (await (
    await okResponse(
      get,
      `https://api.github.com/repos/${repoPath}/git/trees/${commit}?recursive=1`
    )
  ).json()) as {
    truncated: boolean
    tree: { path: string; type: string; sha: string; size?: number }[]
  }
  if (listing.truncated) {
    throw new InvalidPluginError(
      'the repository is too large to list (the tree of GitHub was truncated)'
    )
  }
  const tree =
    path === ''
      ? rootTree
      : listing.tree.find(
          (entry) => entry.type === 'tree' && entry.path === path
        )?.sha
  if (tree === undefined) {
    throw new InvalidPluginError(
      `${source.owner}/${source.repo} has no folder named ${path} at ${commit.slice(0, 7)}`
    )
  }
  const prefix = path === '' ? '' : `${path}/`
  const blobs = listing.tree
    .filter(
      (entry) =>
        entry.type === 'blob' &&
        entry.path.startsWith(prefix) &&
        isSourcePath(entry.path.slice(prefix.length))
    )
    .map((entry) => ({ path: entry.path, size: entry.size ?? 0 }))
  assertWithinLimits(
    blobs.length,
    blobs.reduce((sum, entry) => sum + entry.size, 0)
  )
  return {
    owner: source.owner,
    repo: source.repo,
    ref,
    path,
    commit,
    tree,
    blobs,
  }
}

/** 決めた指定のファイルの中身を raw.githubusercontent.com から取る。パスはソースの根のフォルダからの相対 */
export async function downloadGithubSource(
  resolved: ResolvedGithubSource,
  fetcher: typeof fetch = fetch
): Promise<Map<string, Uint8Array>> {
  const get = githubFetcher(fetcher)
  const repoPath = `${encodeURIComponent(resolved.owner)}/${encodeURIComponent(resolved.repo)}`
  const prefix = resolved.path === '' ? '' : `${resolved.path}/`
  const files = new Map<string, Uint8Array>()
  for (const { path } of resolved.blobs) {
    const encoded = path.split('/').map(encodeURIComponent).join('/')
    const response = await okResponse(
      get,
      `https://raw.githubusercontent.com/${repoPath}/${resolved.commit}/${encoded}`
    )
    files.set(
      path.slice(prefix.length),
      new Uint8Array(await response.arrayBuffer())
    )
  }
  return files
}
