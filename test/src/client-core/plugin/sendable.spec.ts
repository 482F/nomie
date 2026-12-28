import { describe, expect, test } from 'vitest'
import { definePlugin } from '@nomie/client-core/plugin/definer/index.ts'
import { describePluginFormat } from '@nomie/client-core/plugin-format.ts'
import { itemPluginDef } from '../../helper/plugin.ts'

/** 宣言だけを変えられる、小さなプラグイン */
function base() {
  return definePlugin()
    .name('memo')
    .schema(({ string }) => ({
      add: { version: 1, body: { text: string() } },
      edit: { version: 1, body: { text: string() } },
    }))
    .consumer(() => ({ add: async () => {}, edit: async () => {} }))
}

describe('送り手が送ってよい type の宣言', () => {
  test('宣言した type の名前を、名前の順に持つ', () => {
    expect(itemPluginDef.sendable).toStrictEqual(['addItem'])
    const def = base()
      .sendable({ edit: true, add: true })
      .operation(() => ({
        add: () => [{ text: '' }],
        edit: () => [{ text: '' }],
      }))
      .define()
    expect(def.sendable).toStrictEqual(['add', 'edit'])
  })

  test('宣言しなければ空', () => {
    const def = base()
      .operation(() => ({
        add: () => [{ text: '' }],
        edit: () => [{ text: '' }],
      }))
      .define()
    expect(def.sendable).toStrictEqual([])
  })

  test('宣言は DB の形式に入らない (変えても作り直さない)', () => {
    const without = base()
      .operation(() => ({
        add: () => [{ text: '' }],
        edit: () => [{ text: '' }],
      }))
      .define()
    const withSendable = base()
      .sendable({ add: true })
      .operation(() => ({
        add: () => [{ text: '' }],
        edit: () => [{ text: '' }],
      }))
      .define()
    expect(describePluginFormat(withSendable)).toStrictEqual(
      describePluginFormat(without)
    )
  })

  test('自分の type でない名前は型エラー', () => {
    expect(() =>
      base()
        // @ts-expect-error -- memo に type remove は無い
        .sendable({ remove: true })
        .operation(() => ({
          add: () => [{ text: '' }],
          edit: () => [{ text: '' }],
        }))
        .define()
    ).toThrow('sendable of memo plugin must be a subset')
  })

  test('値が true でない宣言は型エラー', () => {
    expect(() =>
      base()
        // @ts-expect-error -- 宣言の値は true だけ
        .sendable({ add: false })
        .operation(() => ({
          add: () => [{ text: '' }],
          edit: () => [{ text: '' }],
        }))
        .define()
    ).toThrow('sendable of memo.add must be true: false')
  })

  test('中身の番号を持つ type の宣言は、定義の時点で例外', async () => {
    const { blobRefsIndexDef } =
      await import('@nomie/client-core/plugin/builtin/blobRefs/index.ts')
    expect(() =>
      definePlugin()
        .name('album')
        .indexes({ blobRefs: blobRefsIndexDef })
        .schema(({ string, lazy }) => ({
          add: { version: 1, body: { title: string(), blob: lazy() } },
        }))
        .consumer(() => ({ add: async () => {} }))
        .sendable({ add: true })
        .operation(() => ({ add: () => [{ title: '', blob: '' }] }))
        .define()
    ).toThrow('album.add cannot be sendable because its body has a blob')
  })
})
