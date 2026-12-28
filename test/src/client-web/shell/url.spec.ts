import { createShellRouter } from '@nomie/client-web/src/shell/router.ts'
import { defaultScreen } from '@nomie/client-web/src/shell/ui-plugins.ts'
import { messages } from '@nomie/client-core/plugin/builtin/message/table.ts'
import {
  canLink,
  findWorkspace,
  isLocalSegment,
  segmentOf,
  serverUrlProblem,
  recordLocation,
  routeNames,
  serverSegment,
  workspaceLocation,
} from '@nomie/client-web/src/shell/url.ts'
import { describe, expect, test } from 'vitest'
import { createMemoryHistory } from 'vue-router'

function entry(
  serverUrl: string,
  workspaceName: string,
  id = crypto.randomUUID()
) {
  return { id, serverUrl, workspaceName, local: false } as const
}

/** つながない項目 */
function localEntry(workspaceName: string, id: string = crypto.randomUUID()) {
  return { id, serverUrl: null, workspaceName, local: true } as const
}

describe('URL の組み立てと解析', () => {
  test('サーバの URL と名前の区間は符号化して往復する (path は /w/ の後に区間を 4 つ持つ)', async () => {
    const router = createShellRouter(createMemoryHistory())
    const name = '日本語 ?#%2F/x'
    const location = workspaceLocation(
      entry('wss://relay.example.com:8443/nomie/a b', name),
      defaultScreen
    )

    const { fullPath } = router.resolve(location)
    const path = fullPath.split('?')[0]!
    expect(path.startsWith('/w/')).toBe(true)
    expect(path.slice('/w/'.length).split('/')).toHaveLength(4)

    await router.push(fullPath)
    const route = router.currentRoute.value
    expect(route.name).toBe(routeNames.screen)
    expect(route.params).toEqual({
      server: 'relay.example.com:8443/nomie/a b',
      ws: name,
      ui: 'chat',
      screen: 'timeline',
    })
    expect(route.query).toEqual({ q: '@type:messages' })
  })

  test('scheme を落とした区間を求める (scheme が無ければそのまま)', () => {
    expect(serverSegment('ws://localhost:25891')).toBe('localhost:25891')
    expect(serverSegment('wss://localhost:25891')).toBe('localhost:25891')
    expect(serverSegment('localhost:25891')).toBe('localhost:25891')
  })

  test('既定の画面に置き換え、どの route にも合わなければ notFound', async () => {
    const router = createShellRouter(createMemoryHistory())
    await router.push('/w/localhost:25891/ws1')
    expect(router.currentRoute.value.fullPath).toBe(
      router.resolve(
        workspaceLocation(entry('ws://localhost:25891', 'ws1'), defaultScreen)
      ).fullPath
    )

    await router.push('/nope')
    expect(router.currentRoute.value.name).toBe(routeNames.notFound)
  })

  test('1 件へのリンク r/<type>/<id> は、その type の既定の見方の画面に置き換える。知らない type は notFound', async () => {
    const router = createShellRouter(createMemoryHistory())
    const id = crypto.randomUUID()
    await router.push(
      recordLocation('localhost:25891', 'ws1', messages.name, id)
    )
    expect(router.currentRoute.value.name).toBe(routeNames.screen)
    expect(router.currentRoute.value.params).toMatchObject({
      server: 'localhost:25891',
      ws: 'ws1',
      ui: 'note',
      screen: 'view',
    })
    expect(router.currentRoute.value.query).toEqual({ id })

    // @ts-expect-error 知らない type は型で渡せない
    recordLocation('localhost:25891', 'ws1', 'nope', id)
    await router.push(`/w/localhost:25891/ws1/r/nope/${id}`)
    expect(router.currentRoute.value.name).toBe(routeNames.notFound)
  })

  test('サーバの区間か名前が空の項目には link を置けない', () => {
    expect(canLink(entry('ws://a:1', 'ws1'))).toBe(true)
    expect(canLink(entry('wss://', 'ws1'))).toBe(false)
    expect(canLink(entry('ws://a:1', ''))).toBe(false)
  })
})

describe('URL から登録を探す', () => {
  test('サーバと名前で合う項目を、名前だけで合う項目より先に求める', () => {
    const a = entry('ws://a:1', 'ws1')
    const b = entry('ws://b:1', 'ws1')
    expect(findWorkspace([b, a], { server: 'a:1', ws: 'ws1' })).toEqual({
      kind: 'found',
      entry: a,
    })
  })

  test('サーバが合わなければ、名前だけで合う項目を求める', () => {
    const b = entry('ws://b:1', 'ws1')
    expect(findWorkspace([b], { server: 'a:1', ws: 'ws1' })).toEqual({
      kind: 'found',
      entry: b,
    })
  })

  test('名前だけで複数合えば、選ばせる', () => {
    const b = entry('ws://b:1', 'ws1')
    const c = entry('ws://c:1', 'ws1')
    expect(findWorkspace([b, c], { server: 'a:1', ws: 'ws1' })).toEqual({
      kind: 'choose',
      entries: [b, c],
    })
  })

  test('scheme だけが違う 2 つの登録は、選ばせる', () => {
    const plain = entry('ws://a:1', 'ws1')
    const secure = entry('wss://a:1', 'ws1')
    expect(
      findWorkspace([plain, secure], { server: 'a:1', ws: 'ws1' })
    ).toEqual({ kind: 'choose', entries: [plain, secure] })
  })

  test('名前は正規化 (NFKC) して比べる', () => {
    const wide = entry('ws://a:1', 'ｗｓ１')
    expect(findWorkspace([wide], { server: 'a:1', ws: 'ws1' })).toEqual({
      kind: 'found',
      entry: wide,
    })
  })

  test('合う項目が無ければ none', () => {
    expect(
      findWorkspace([entry('ws://a:1', 'ws2')], { server: 'a:1', ws: 'ws1' })
    ).toEqual({ kind: 'none' })
  })
})

describe('つながないワークスペースの URL', () => {
  test('区間は ~<フォルダの ID> で、URL から当てる', () => {
    const local = localEntry('w', 'folder-1')
    expect(segmentOf(local)).toBe('~folder-1')
    expect(
      findWorkspace([local], { server: '~folder-1', ws: 'w' })
    ).toStrictEqual({
      kind: 'found',
      entry: local,
    })
  })

  test('同じ名前の本物の URL', () => {
    expect(
      findWorkspace([localEntry('w')], { server: 'example.com', ws: 'w' })
    ).toStrictEqual({ kind: 'none' })
  })

  test('外したつながないワークスペースの URL', () => {
    const server = entry('wss://example.com', 'w')
    expect(
      findWorkspace([server], { server: '~folder-1', ws: 'w' })
    ).toStrictEqual({ kind: 'none' })
    expect(isLocalSegment('~folder-1')).toBe(true)
    expect(isLocalSegment('example.com')).toBe(false)
  })

  test('つないだ後の項目にも、~<フォルダの ID> の区間と名前が合えば当て、名前だけが合っても当てない', () => {
    const connected = entry('wss://example.com', 'w')
    const segment = `~${connected.id}`
    expect(
      findWorkspace([connected], { server: segment, ws: 'w' })
    ).toStrictEqual({ kind: 'found', entry: connected })
    expect(
      findWorkspace([connected], { server: segment, ws: 'other' })
    ).toStrictEqual({ kind: 'none' })
    expect(
      findWorkspace([entry('wss://example.com', 'w')], {
        server: segment,
        ws: 'w',
      })
    ).toStrictEqual({ kind: 'none' })
  })

  test('local:// はサーバの URL に使えない', () => {
    expect(serverUrlProblem('local://x')).not.toBeNull()
    expect(serverUrlProblem('wss://example.com')).toBeNull()
  })
})
