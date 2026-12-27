/*
 * 写しをビルドした共有のモジュールの版と、nomie の版を比べる (change plugin-shared-libs の design の Decision 2)。
 * 比べ方はここの 1 か所に書く
 */

/** `x.y.z` (後ろに pre-release と build の部分を付けてよい) の 3 つの数。書き方に合わなければ null */
export function parseVersion(text: string): [number, number, number] | null {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:[-+].*)?$/.exec(
    text
  )
  if (match === null) {
    return null
  }
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

/**
 * nomie の版 `running` で、版 `builtWith` でビルドした写しを動かせるか。
 * 1 つ目の桁が 0 でなければ、1 つ目の桁が同じで、nomie の 2 つ目の桁がそれ以上。0 なら 2 つ目の桁まで同じ。
 * 3 つ目の桁と pre-release は比べない (手本と nomie の lockfile が別で、patch はずれる。Vue は patch で template の helper を足さないという方針に頼る)
 */
export function isCompatibleVersion(
  running: readonly [number, number, number],
  builtWith: readonly [number, number, number]
): boolean {
  const [runMajor, runMinor] = running
  const [builtMajor, builtMinor] = builtWith
  if (runMajor !== builtMajor) {
    return false
  }
  return builtMajor === 0 ? runMinor === builtMinor : runMinor >= builtMinor
}
