import { InvalidPluginError } from '@nomie/client-core/user-plugin/manifest.ts'

/*
 * nomie の中でビルドするソース (change user-plugins の 2 段目・3 段目)。リポジトリの根からのパス (`/` 区切り) → 中身。
 * 手元のフォルダ (`<input webkitdirectory>`) か、GitHub のリポジトリ (api.github.com の木と raw.githubusercontent.com の中身。どちらも CORS を許す) から集める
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

/** GitHub のリポジトリの指定 */
export type GithubSource = { owner: string; repo: string; ref: string | null }

const namePart = /^[A-Za-z0-9_.-]+$/

/**
 * `<owner>/<repo>`、`<owner>/<repo>@<ref>`、`https://github.com/<owner>/<repo>` (後ろに `/tree/<ref>` があればその ref) を読む。読めなければ `InvalidPluginError`
 */
export function parseGithubSource(text: string): GithubSource {
  const trimmed = text.trim()
  const url =
    /^https:\/\/github\.com\/([^/]+)\/([^/#?]+?)(?:\.git)?(?:\/tree\/([^#?]+))?\/?$/.exec(
      trimmed
    )
  const short = /^([^/@\s]+)\/([^/@\s]+)(?:@(\S+))?$/.exec(trimmed)
  const match = url ?? short
  const [, owner = '', repo = '', ref] = match ?? []
  if (!match || !namePart.test(owner) || !namePart.test(repo)) {
    throw new InvalidPluginError(
      `not a GitHub repository (<owner>/<repo>[@<ref>] or https://github.com/<owner>/<repo>): ${text}`
    )
  }
  return { owner, repo, ref: ref ?? null }
}

/** GitHub の指定の表示 (取り込み元に残す) */
export function githubLabel(source: GithubSource): string {
  return `${source.owner}/${source.repo}${source.ref === null ? '' : `@${source.ref}`}`
}

/**
 * GitHub のリポジトリから、ソースを集める。ref が無ければ既定のブランチ。集めた commit の sha を返す。
 * 鍵を使わない api.github.com は 1 時間に 60 回までなので、1 回の取得で 2〜3 回だけ呼ぶ (中身は raw.githubusercontent.com から取る)
 */
export async function fetchGithubSource(
  source: GithubSource,
  fetcher: typeof fetch = fetch
): Promise<{ files: Map<string, Uint8Array>; commit: string }> {
  const repoPath = `${encodeURIComponent(source.owner)}/${encodeURIComponent(source.repo)}`
  const get = async (url: string) => {
    const response = await fetcher(url, {
      headers: url.startsWith('https://api.github.com/')
        ? { Accept: 'application/vnd.github+json' }
        : {},
    })
    if (!response.ok) {
      throw new InvalidPluginError(`failed to fetch ${url}: ${response.status}`)
    }
    return response
  }
  const ref =
    source.ref ??
    (
      (await (
        await get(`https://api.github.com/repos/${repoPath}`)
      ).json()) as {
        default_branch: string
      }
    ).default_branch
  const commitUrl = `https://api.github.com/repos/${repoPath}/commits/${encodeURIComponent(ref)}`
  const commitResponse = await fetcher(commitUrl, {
    headers: { Accept: 'application/vnd.github+json' },
  })
  // 無い ref は 422 (ブランチ・タグ・commit のどれにも当たらない) か 404
  if (commitResponse.status === 422 || commitResponse.status === 404) {
    throw new InvalidPluginError(
      `${source.owner}/${source.repo} has no branch, tag or commit named ${ref}`
    )
  }
  if (!commitResponse.ok) {
    throw new InvalidPluginError(
      `failed to fetch ${commitUrl}: ${commitResponse.status}`
    )
  }
  const commit = ((await commitResponse.json()) as { sha: string }).sha
  const tree = (await (
    await get(
      `https://api.github.com/repos/${repoPath}/git/trees/${commit}?recursive=1`
    )
  ).json()) as {
    truncated: boolean
    tree: { path: string; type: string; size?: number }[]
  }
  const blobs = tree.tree.filter(
    (entry) => entry.type === 'blob' && isSourcePath(entry.path)
  )
  if (tree.truncated) {
    throw new InvalidPluginError(
      'the repository is too large to list (the tree of GitHub was truncated)'
    )
  }
  assertWithinLimits(
    blobs.length,
    blobs.reduce((sum, entry) => sum + (entry.size ?? 0), 0)
  )
  const files = new Map<string, Uint8Array>()
  for (const { path } of blobs) {
    const encoded = path.split('/').map(encodeURIComponent).join('/')
    const response = await get(
      `https://raw.githubusercontent.com/${repoPath}/${commit}/${encoded}`
    )
    files.set(path, new Uint8Array(await response.arrayBuffer()))
  }
  return { files, commit }
}
