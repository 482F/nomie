import { describe, expect, test } from 'vitest'
import { createCompletionService } from '../../helper/completion.ts'

// 書きかけの位置でも、文脈の型から補完の候補が出ることを確かめる (ui-plugin の spec の「補完」)。
// LanguageService の起動に時間がかかるので、このファイルの中で 1 つを使い回す
const { completionsAt } = createCompletionService()
const timeout = 60_000

/** message の UI プラグインの宣言を import し、`body` を書いた fixture */
function usingMessageUi(body: string) {
  return `
import { messageUi } from '@nomie/client-web/src/ui/message/ui.ts'

${body}
`
}

/** defineUi の宣言の途中に `chain` を書いた fixture */
function declaring(chain: string) {
  return `
import { messagePluginDef } from '@nomie/client-core/plugin/builtin/message/index.ts'
import { defineUi } from '@nomie/client-web/src/ui/define-ui.ts'

export const sampleUi = defineUi()
  .name('sample')
  ${chain}
`
}

describe('UI プラグインの宣言と composable の補完', () => {
  test('定義の組の後の screens', { timeout }, () => {
    expect(
      completionsAt(declaring(`.plugins({ message: messagePluginDef })./*|*/`))
    ).toEqual(expect.arrayContaining(['screens']))
  })

  test('画面の宣言の params', { timeout }, () => {
    expect(
      completionsAt(
        declaring(
          `.plugins({ message: messagePluginDef }).screens({ list: { /*|*/ } })`
        )
      )
    ).toEqual(expect.arrayContaining(['params']))
  })

  test('公開面の、宣言したキー', { timeout }, () => {
    expect(
      completionsAt(usingMessageUi(`messageUi.usePlugins().value./*|*/`))
    ).toEqual(expect.arrayContaining(['message', 'tag']))
  })

  test('公開面の operation の名前', { timeout }, () => {
    expect(
      completionsAt(
        usingMessageUi(`messageUi.usePlugins().value.message.operator./*|*/`)
      )
    ).toEqual(expect.arrayContaining(['post', 'edit', 'delete']))
  })

  test(
    'useWatch の読む関数の core の関数 (追跡用の面に operator と can は無い)',
    { timeout },
    () => {
      const fixture = (path: string) =>
        usingMessageUi(`messageUi.useWatch((p) => p.message.${path})`)
      expect(completionsAt(fixture('core./*|*/'))).toEqual(
        expect.arrayContaining(['getTimeline', 'getTimelineRange'])
      )
      expect(
        completionsAt(
          usingMessageUi(`messageUi.useWatch((p) => p.tag.core./*|*/)`)
        )
      ).toEqual(expect.arrayContaining(['getTagsByRecordIds']))
      const faces = completionsAt(fixture('/*|*/'))
      expect(faces).toContain('core')
      expect(faces).not.toContain('operator')
      expect(faces).not.toContain('can')
    }
  )

  test('URL の引数の名前', { timeout }, () => {
    expect(
      completionsAt(
        usingMessageUi(`messageUi.useParams('timeline').value./*|*/`)
      )
    ).toEqual(['q'])
  })

  test('行き先の画面の名前', { timeout }, () => {
    expect(completionsAt(usingMessageUi(`messageUi.target('/*|*/'`))).toEqual(
      expect.arrayContaining(['timeline'])
    )
  })
})
