import {
  contentSecurityPolicy,
  cspApplies,
  cspMetaTag,
} from '@nomie/client-web/csp.ts'
import { describe, expect, test } from 'vitest'

/*
 * web 版の CSP (spec の web-host の「ビルドしたものの CSP」)。中身を変えるときは、browser-check をビルドしたもので走らせてから一覧を直す
 */
describe('web 版の CSP', () => {
  test('中身', () => {
    expect(contentSecurityPolicy.split('; ')).toStrictEqual([
      "default-src 'self'",
      "script-src 'self' blob: 'wasm-unsafe-eval'",
      "worker-src 'self' blob:",
      "connect-src 'self' https: wss: ws:",
      "img-src 'self' blob: data: https:",
      "media-src 'self' blob:",
      "style-src 'self' 'unsafe-inline'",
      "object-src 'none'",
      "base-uri 'none'",
      "frame-src 'none'",
      "form-action 'none'",
    ])
    expect(cspMetaTag()).toStrictEqual({
      tag: 'meta',
      attrs: {
        'http-equiv': 'Content-Security-Policy',
        'content': contentSecurityPolicy,
      },
      injectTo: 'head-prepend',
    })
  })

  test.each([
    ['build', undefined, true],
    ['build', 'windows', false],
    ['build', 'android', false],
    ['serve', undefined, false],
  ])(
    'command %s・TAURI_ENV_PLATFORM %s なら入れるのは %s',
    (command, tauriPlatform, expected) => {
      expect(cspApplies({ command, tauriPlatform })).toBe(expected)
    }
  )
})
