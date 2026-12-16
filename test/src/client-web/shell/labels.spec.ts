import { connectionLabel } from '@nomie/client-web/src/shell/labels.ts'
import { describe, expect, test } from 'vitest'

describe('接続の状態の文言', () => {
  test('接続し直す予定のある失敗は、段階の文言に、接続し直すことを添える', () => {
    expect(
      connectionLabel({ status: 'failed', stage: 'connect', retrying: true })
    ).toBe('サーバに接続できません。自動で接続し直します')
  })

  test('接続し直す予定の無い失敗は、段階の文言だけ', () => {
    expect(
      connectionLabel({
        status: 'failed',
        stage: 'serverLogin',
        retrying: false,
      })
    ).toBe('サーバのログインに失敗しました')
  })

  test('切断は、接続し直すことを添える', () => {
    expect(connectionLabel({ status: 'disconnected' })).toBe(
      '接続が切れました。自動で接続し直します'
    )
  })
})
