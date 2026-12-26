import { describePluginFormat, isSameJson } from '../plugin-format.ts'
import type { PluginDefinition } from '../plugin/type.ts'
import { InvalidPluginError } from './manifest.ts'

/*
 * 写しを取り込み直すときに、前の版と形式を比べる (change user-plugins の design の Decision 9)。
 * 同じ type の版が等しいのに body のスキーマが違えば、作り直しの replay で前の版の operation が壊れるので、取り込みを断る
 */

/** 同じ type の版が等しいのに body のスキーマが違う (プラグインの名前, type) の組 */
export function findSameVersionChanges(
  previous: readonly PluginDefinition<any>[],
  next: readonly PluginDefinition<any>[]
): { plugin: string; type: string }[] {
  const before = new Map(
    previous.map((def) => [def.name, describePluginFormat(def)])
  )
  const changes: { plugin: string; type: string }[] = []
  for (const def of next) {
    const old = before.get(def.name)
    if (old === undefined) {
      continue
    }
    for (const [type, { version, body }] of Object.entries(
      describePluginFormat(def).bodies
    )) {
      const oldBody = old.bodies[type]
      if (oldBody?.version === version && !isSameJson(oldBody.body, body)) {
        changes.push({ plugin: def.name, type })
      }
    }
  }
  return changes
}

/** 同じ版で body を変えた type があれば `InvalidPluginError` を投げる */
export function assertNoSameVersionChange(
  previous: readonly PluginDefinition<any>[],
  next: readonly PluginDefinition<any>[]
) {
  const changes = findSameVersionChanges(previous, next)
  if (changes.length > 0) {
    throw new InvalidPluginError(
      `the body schema changed without raising the version: ${changes.map(({ plugin, type }) => `${plugin}.${type}`).join(', ')}`
    )
  }
}
