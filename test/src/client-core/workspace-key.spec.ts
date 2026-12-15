import {
  isSameWorkspaceName,
  workspaceKey,
} from '@nomie/client-core/workspace-key.ts'
import { describe, expect, test } from 'vitest'

describe('ワークスペースの名前を比べる', () => {
  test('全角と半角は、正規化 (NFKC) して同じ名前', () => {
    expect(isSameWorkspaceName('ｗｓ１', 'ws1')).toBe(true)
    expect(workspaceKey('ws://a:1', 'ｗｓ１')).toBe(
      workspaceKey('ws://a:1', 'ws1')
    )
  })

  test('正規化しても違う名前は、違う', () => {
    expect(isSameWorkspaceName('ws1', 'ws2')).toBe(false)
    expect(isSameWorkspaceName('ws1', 'WS1')).toBe(false)
  })
})
