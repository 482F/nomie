/*
 * 競合のマージの案 (change note-screen の Decision 7)。Vue を知らない純粋な関数。
 * 行単位の 3-way マージ: 共通の祖先から片方だけが変えた所は変えた方を、両方が同じに変えた所はその内容を採り、
 * 両方が違って変えた所は、両方の行を印で囲んで残す。印の行は 3 種類とも「7 つの記号・空白・ラベル」の形にする
 * (`=======` だけの行は Markdown の見出しの下線と同じ形なので、印にしない)。印が残っている本文は保存させない (`hasConflictMarkers`)
 */

/** マージに使う版 (message の core の `getVersions` の 1 件) */
export type MergeVersion = {
  id: string
  text: string
  user: string | null
  lamport: number
  time: number
  bases: readonly string[]
}

/** 印の行の始まり (7 つの記号と空白) */
const markers = { ours: '<<<<<<< ', separator: '======= ', theirs: '>>>>>>> ' }

/** 本文に印の行 (3 種類のどれか) が残っているか */
export function hasConflictMarkers(text: string): boolean {
  return /^(<{7}|={7}|>{7}) /m.test(text)
}

/**
 * 2 つの行の並びで一致する行の組 (a の位置, b の位置) を、位置の順に返す (Myers の O(ND) の差分)。
 * 手数ごとに配列を写して残し、経路を後ろからたどる素直な形 (空間は O(D・(N+M))。D は変えた行の数。メモの長さなら足りる)
 */
export function matchLines(
  a: readonly string[],
  b: readonly string[]
): [number, number][] {
  const n = a.length
  const m = b.length
  const max = n + m
  // v[k + offset] は、対角線 k (= x - y) で届いた最も遠い x
  const offset = max + 1
  const v = new Int32Array(2 * max + 3)
  const trace: Int32Array[] = []
  let found = -1
  for (let d = 0; d <= max && found < 0; d++) {
    // 手数 d を始める前の v を残す (たどるときに、手数 d の 1 手の元を求める)
    trace.push(v.slice())
    for (let k = -d; k <= d; k += 2) {
      let x =
        k === -d || (k !== d && v[offset + k - 1]! < v[offset + k + 1]!)
          ? v[offset + k + 1]!
          : v[offset + k - 1]! + 1
      let y = x - k
      while (x < n && y < m && a[x] === b[y]) {
        x++
        y++
      }
      v[offset + k] = x
      if (x >= n && y >= m) {
        found = d
        break
      }
    }
  }
  // 経路を後ろからたどり、斜めに進んだ所 (一致した行) を集める
  const pairs: [number, number][] = []
  let x = n
  let y = m
  for (let d = found; d > 0; d--) {
    const prev = trace[d]!
    const k = x - y
    const prevK =
      k === -d || (k !== d && prev[offset + k - 1]! < prev[offset + k + 1]!)
        ? k + 1
        : k - 1
    const prevX = prev[offset + prevK]!
    const prevY = prevX - prevK
    // 1 手 (右か下) の後の斜めの区間
    while (x > prevX && y > prevY) {
      x--
      y--
      pairs.push([x, y])
    }
    x = prevX
    y = prevY
  }
  // 手数 0 の斜めの区間 (先頭から一致した行)
  while (x > 0 && y > 0) {
    x--
    y--
    pairs.push([x, y])
  }
  return pairs.reverse()
}

/** 行単位のマージの結果 */
export type MergeResult = {
  text: string
  /** 印で残した所の数 */
  conflicts: number
}

/** 印の行に添えるラベル */
export type MergeLabels = { ours: string; theirs: string }

function sameLines(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((line, i) => line === b[i])
}

/**
 * 行単位の 3-way マージ。`base` が null なら共通の祖先が無い (空の本文を祖先とする。差分は探さず、すべての行を両方が足したとみなす)
 */
export function mergeLines(
  base: string | null,
  ours: string,
  theirs: string,
  labels: MergeLabels
): MergeResult {
  const o = base === null ? [] : base.split('\n')
  const a = ours.split('\n')
  const b = theirs.split('\n')
  // 祖先の行の位置 → 両方の一致した行の位置
  const toA = new Map(matchLines(o, a))
  const toB = new Map(matchLines(o, b))
  const out: string[] = []
  let conflicts = 0
  let io = 0
  let ia = 0
  let ib = 0
  for (;;) {
    if (io < o.length && toA.get(io) === ia && toB.get(io) === ib) {
      // 3 つとも同じ行 (動かない所)
      out.push(o[io]!)
      io++
      ia++
      ib++
      continue
    }
    // 次に 3 つとも一致する祖先の行 (無ければ終わり) までが、動いた所
    let end = io
    while (end < o.length && !(toA.has(end) && toB.has(end))) {
      end++
    }
    const endA = end < o.length ? toA.get(end)! : a.length
    const endB = end < o.length ? toB.get(end)! : b.length
    const chunkO = o.slice(io, end)
    const chunkA = a.slice(ia, endA)
    const chunkB = b.slice(ib, endB)
    if (sameLines(chunkA, chunkO)) {
      out.push(...chunkB)
    } else if (sameLines(chunkB, chunkO) || sameLines(chunkA, chunkB)) {
      out.push(...chunkA)
    } else {
      conflicts++
      out.push(
        markers.ours + labels.ours,
        ...chunkA,
        markers.separator + labels.theirs,
        ...chunkB,
        markers.theirs + labels.theirs
      )
    }
    if (end >= o.length) {
      break
    }
    io = end
    ia = endA
    ib = endB
  }
  return { text: out.join('\n'), conflicts }
}

/** 版の ID から版を引く表 */
function indexVersions(versions: readonly MergeVersion[]) {
  return new Map(versions.map((version) => [version.id, version]))
}

/** ids と、その bases をたどった祖先の ID (届いていない版の先と、たどった版はたどらない。届いていない版の ID は含めない) */
function ancestorsOf(
  byId: ReadonlyMap<string, MergeVersion>,
  ids: Iterable<string>
): Set<string> {
  const seen = new Set<string>()
  const stack = [...ids]
  for (let id = stack.pop(); id !== undefined; id = stack.pop()) {
    const version = byId.get(id)
    if (!version || seen.has(id)) {
      continue
    }
    seen.add(id)
    stack.push(...version.bases)
  }
  return seen
}

function isLater(a: MergeVersion, b: MergeVersion): boolean {
  return a.lamport !== b.lamport ? a.lamport > b.lamport : a.id > b.id
}

/**
 * `ours` (版の ID の集合。それまでに合わせた版) と `theirs` (版の ID) の共通の祖先。
 * 共通の祖先のうち、ほかの共通の祖先の祖先でないものを候補にし、(lamport, id) が最も後のものを返す。無ければ null
 */
export function findMergeBase(
  versions: readonly MergeVersion[],
  ours: Iterable<string>,
  theirs: string
): MergeVersion | null {
  const byId = indexVersions(versions)
  const ofTheirs = ancestorsOf(byId, [theirs])
  const common = [...ancestorsOf(byId, ours)].filter((id) => ofTheirs.has(id))
  let best: MergeVersion | null = null
  for (const id of common) {
    const shadowed = common.some(
      (other) =>
        other !== id && ancestorsOf(byId, byId.get(other)!.bases).has(id)
    )
    const version = byId.get(id)!
    if (!shadowed && (!best || isLater(version, best))) {
      best = version
    }
  }
  return best
}

/** heads の祖先のどれかが、届いていない版を bases に持つか */
export function hasMissingBases(
  versions: readonly MergeVersion[],
  heads: readonly string[]
): boolean {
  const byId = indexVersions(versions)
  for (const id of ancestorsOf(byId, heads)) {
    if (byId.get(id)!.bases.some((base) => !byId.has(base))) {
      return true
    }
  }
  return heads.some((id) => !byId.has(id))
}

/** マージの案と、各段で使った共通の祖先 (無ければ null) */
export type MergeProposal = MergeResult & {
  bases: (MergeVersion | null)[]
}

/**
 * heads を、表示する版 (先頭) から順に 1 つずつ合わせた案。2 つ目以降の祖先は、それまでに合わせた版の集合との共通の祖先。
 * `label` は印の行に添える版の説明 (投稿者と作成時刻など)。それまでに合わせた本文 (2 段目以降) は `merged` を添える
 */
export function proposeMerge(
  versions: readonly MergeVersion[],
  heads: readonly string[],
  label: (version: MergeVersion) => string,
  merged: string
): MergeProposal {
  const byId = indexVersions(versions)
  const [first, ...rest] = heads.map((id) => {
    const version = byId.get(id)
    if (!version) {
      throw new Error(`the head ${id} is not in the versions`)
    }
    return version
  })
  if (!first) {
    throw new Error('no heads to merge')
  }
  let text = first.text
  let conflicts = 0
  const bases: (MergeVersion | null)[] = []
  const done = [first.id]
  for (const head of rest) {
    const base = findMergeBase(versions, done, head.id)
    bases.push(base)
    const result = mergeLines(base?.text ?? null, text, head.text, {
      ours: done.length === 1 ? label(first) : merged,
      theirs: label(head),
    })
    text = result.text
    conflicts += result.conflicts
    done.push(head.id)
  }
  return { text, conflicts, bases }
}
