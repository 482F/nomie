import { appPluginDefs } from '@nomie/client-web/src/shell/plugins.ts'
import type { DOMWrapper, VueWrapper } from '@vue/test-utils'
import { describe, expect, test } from 'vitest'
import {
  currentPath,
  mountShell,
  startHost,
  waitUntil,
} from '../../helper/dom.ts'

/* タグの入力欄と検索欄の補完 (change tag-completion)。投稿欄・note の画面・検索欄で、候補を出して選ぶ */

async function openWorkspace() {
  const host = await startHost()
  const terminal = await host.terminal
  const settings = {
    server: { url: 'ws://localhost:1', pass: 'pass' },
    workspace: { name: 'ws1', pass: 'pass' },
  }
  const opened = await terminal.open(settings, appPluginDefs)
  await opened.handle.login('alice', 'Alice')
  // 表示名 ToDo のタグ todo は 2 件、today は 1 件に付ける
  const todo = { name: 'todo', displayName: 'ToDo' }
  const today = { name: 'today', displayName: 'today' }
  await opened.plugins.message.operator.post('first', [todo, today])
  await opened.plugins.message.operator.post('second', [todo])
  return { host, ...opened, base: '/w/localhost:1/ws1' }
}

/** 欄の候補の見出し (一覧が閉じていれば空) */
function optionLabels(wrapper: VueWrapper, scope: string) {
  const list = wrapper.find(`${scope} [role="listbox"]`)
  if (
    !list.exists() ||
    (list.element as HTMLElement).style.display === 'none'
  ) {
    return []
  }
  return list
    .findAll('[role="option"]')
    .map((option) => option.find('.ui-combo-box__option-label').text())
}

async function type(input: DOMWrapper<Element>, value: string) {
  await input.trigger('focus')
  await input.setValue(value)
}

const value = (input: DOMWrapper<Element>) =>
  (input.element as HTMLInputElement).value

describe('投稿欄のタグの補完', () => {
  test('打つと候補を欄の上に出し、↓ と Enter で選ぶとそのタグを手元の表示名で並べる。並んだタグは候補に出さない', async () => {
    const { host, base } = await openWorkspace()
    const { wrapper } = await mountShell(
      host.terminal,
      `${base}/chat/timeline?q=@type:messages`
    )
    await waitUntil(() => wrapper.find('.post-form').exists())
    const input = wrapper.find('.post-form input[name="tag"]')
    const chips = () =>
      wrapper.findAll('.post-tag-name').map((span) => span.text())

    expect(optionLabels(wrapper, '.post-form')).toEqual([])
    await type(input, 'to')
    await waitUntil(() => optionLabels(wrapper, '.post-form').length === 2)
    expect(optionLabels(wrapper, '.post-form')).toEqual(['#ToDo', '#today'])
    expect(wrapper.find('.post-form .ui-combo-box__list--top').exists()).toBe(
      true
    )

    await input.trigger('keydown', { key: 'ArrowDown' })
    await input.trigger('keydown', { key: 'Enter' })
    await waitUntil(() => chips().length === 1)
    expect(chips()).toEqual(['#ToDo'])
    expect(value(input)).toBe('')
    expect(optionLabels(wrapper, '.post-form')).toEqual([])
    // 何も送っていない
    expect(wrapper.findAll('.timeline-item')).toHaveLength(2)

    await type(input, 'to')
    await waitUntil(() => optionLabels(wrapper, '.post-form').length === 1)
    expect(optionLabels(wrapper, '.post-form')).toEqual(['#today'])
  })

  test('選ばずに Enter を押すと打った文字を確定し、候補を押しても確定する', async () => {
    const { host, base } = await openWorkspace()
    const { wrapper } = await mountShell(
      host.terminal,
      `${base}/chat/timeline?q=@type:messages`
    )
    await waitUntil(() => wrapper.find('.post-form').exists())
    const input = wrapper.find('.post-form input[name="tag"]')
    const chips = () =>
      wrapper.findAll('.post-tag-name').map((span) => span.text())

    await type(input, 'to')
    await waitUntil(() => optionLabels(wrapper, '.post-form').length === 2)
    await input.trigger('keydown', { key: 'Enter' })
    await waitUntil(() => chips().length === 1)
    expect(chips()).toEqual(['#to'])

    await type(input, 'tod')
    await waitUntil(() => optionLabels(wrapper, '.post-form').length === 2)
    const options = wrapper.findAll('.post-form [role="option"]')
    await options[1]!.trigger('click')
    await waitUntil(() => chips().length === 2)
    expect(chips()).toEqual(['#to', '#today'])
  })
})

describe('note の画面のタグの補完', () => {
  test('付いているタグを除いて候補を出し、押すとすぐ付ける', async () => {
    const opened = await openWorkspace()
    const [view] = await opened.plugins.message.core.getTimeline({ limit: 1 })
    // 最新の件 (second) には todo だけが付いている
    const { wrapper } = await mountShell(
      opened.host.terminal,
      `${opened.base}/note/view?id=${view!.id}`
    )
    await waitUntil(() => wrapper.find('.tag-adder input').exists())
    const input = wrapper.find('.tag-adder input')

    await type(input, 'to')
    await waitUntil(() => optionLabels(wrapper, '.tag-adder').length === 1)
    expect(optionLabels(wrapper, '.tag-adder')).toEqual(['#today'])
    await wrapper.find('.tag-adder [role="option"]').trigger('click')
    await waitUntil(() => wrapper.find('[data-tag-name="today"]').exists())
    expect(value(input)).toBe('')
    expect(
      (await opened.plugins.tag.core.getTagsByRecordId(view!.id)).map(
        ({ name }) => name
      )
    ).toEqual(['today', 'todo'])
  })
})

describe('検索欄の補完', () => {
  test('caret の語が # で始まるときだけ候補を出し、選ぶと語を置き換えて検索はしない。続けて Enter で検索する', async () => {
    const { host, base } = await openWorkspace()
    const { wrapper } = await mountShell(
      host.terminal,
      `${base}/chat/timeline?q=@type:messages`
    )
    await waitUntil(() => wrapper.find('.search-box input').exists())
    const box = wrapper.find('.search-box input')
    const queryOf = () =>
      new URLSearchParams(currentPath().split('?')[1] ?? '').get('q')

    await type(box, 'to')
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(optionLabels(wrapper, '.search-box')).toEqual([])

    await type(box, '@type:messages #to')
    await waitUntil(() => optionLabels(wrapper, '.search-box').length === 2)
    expect(optionLabels(wrapper, '.search-box')).toEqual(['#ToDo', '#today'])
    await wrapper.findAll('.search-box [role="option"]')[0]!.trigger('click')
    await waitUntil(() => value(box) === '@type:messages #todo ')
    expect(queryOf()).toBe('@type:messages')

    await box.trigger('keydown', { key: 'Enter' })
    await waitUntil(() => queryOf() === '@type:messages #todo ')
  })
})
