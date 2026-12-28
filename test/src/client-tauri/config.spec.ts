import { readFileSync } from 'node:fs'
import { contentSecurityPolicy } from '@nomie/client-web/csp.ts'
import { describe, expect, test } from 'vitest'

/*
 * client-tauri の設定のうち、webview の保存場所 (= 登録とワークスペース DB の置き場所) と、
 * 端末固有の保存先を複製しないことを決める値を固定する (openspec の tauri-app、change client-tauri-base の design の Decision 3・5・8)。
 * どれも変えると、その端末のデータが見えなくなるか、actorId が複製されうる。変えるときは、データをどうするかを決めてから、ここを手で直す
 */

const identifier = 'net.f482.nomie'

function read(path: string) {
  return readFileSync(
    new URL(`../../../client-tauri/src-tauri/${path}`, import.meta.url),
    'utf8'
  )
}

/** Kotlin の DSL の文から、`<名前> = "<値>"` の値をすべて取る */
function assignments(source: string, name: string) {
  return [...source.matchAll(new RegExp(`${name}\\s*=\\s*"([^"]*)"`, 'g'))].map(
    (m) => m[1]
  )
}

describe('tauri.conf.json', () => {
  const conf = JSON.parse(read('tauri.conf.json')) as {
    identifier: unknown
    app: Record<string, unknown> & { windows: Record<string, unknown>[] }
  }

  test('識別子が決まった値である', () => {
    expect(conf.identifier).toBe(identifier)
  })

  test('ウィンドウは 1 つで、画面の scheme は http である', () => {
    expect(conf.app.windows).toHaveLength(1)
    expect(conf.app.windows[0]?.['useHttpsScheme']).toBe(false)
  })

  test('CSP は web 版と同じ中身に、Tauri の IPC の通り道を connect-src に足したもの (change tauri-user-plugins)', () => {
    const security = conf.app['security'] as {
      csp: Record<string, string>
      dangerousDisableAssetCspModification: unknown
    }
    const web = Object.fromEntries(
      contentSecurityPolicy.split('; ').map((directive) => {
        const [name = '', ...values] = directive.split(' ')
        return [name, values.join(' ')]
      })
    )
    expect(security.csp).toEqual({
      ...web,
      'connect-src': web['connect-src']?.replace(
        "'self'",
        "'self' ipc: http://ipc.localhost"
      ),
    })
    // Tauri が style-src に nonce を足すと、'unsafe-inline' が効かなくなる (Vue の style の束縛と、写しの style の要素が止まる)
    expect(security.dangerousDisableAssetCspModification).toEqual(['style-src'])
  })

  test('保存場所を変えるほかの設定が無い', () => {
    expect(conf.app).not.toHaveProperty('androidTauriProtocolHostname')
    expect(conf.app).not.toHaveProperty('appDirectoriesOverride')
    expect(conf.app.windows[0]).not.toHaveProperty('dataDirectory')
  })
})

describe('Android', () => {
  const gradle = read('gen/android/app/build.gradle.kts')
  const manifest = read('gen/android/app/src/main/AndroidManifest.xml')

  test('パッケージ名が識別子と同じである', () => {
    expect(assignments(gradle, 'applicationId')).toEqual([identifier])
    expect(assignments(gradle, 'namespace')).toEqual([identifier])
  })

  test('平文の通信を許し、どの build type も上書きしない', () => {
    expect(
      assignments(gradle, 'manifestPlaceholders\\["usesCleartextTraffic"\\]')
    ).toEqual(['true'])
    expect(manifest).toContain(
      'android:usesCleartextTraffic="${usesCleartextTraffic}"'
    )
  })

  test('バックアップと端末間の移行から外す', () => {
    expect(manifest).toContain('android:allowBackup="false"')
    expect(manifest).toContain(
      'android:dataExtractionRules="@xml/data_extraction_rules"'
    )
    const rules = read(
      'gen/android/app/src/main/res/xml/data_extraction_rules.xml'
    )
    const domains = [
      'root',
      'file',
      'database',
      'sharedpref',
      'external',
      'device_root',
      'device_file',
      'device_database',
      'device_sharedpref',
    ]
    for (const section of ['cloud-backup', 'device-transfer']) {
      const body = new RegExp(`<${section}>([\\s\\S]*?)</${section}>`).exec(
        rules
      )?.[1]
      expect(body, section).toBeDefined()
      const excluded = [
        ...(body ?? '').matchAll(/<exclude domain="([^"]+)" path="\." \/>/g),
      ].map((m) => m[1])
      expect(excluded.sort(), section).toEqual([...domains].sort())
      expect(body, section).not.toContain('<include')
    }
  })
})
