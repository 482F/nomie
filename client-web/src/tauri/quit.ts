import { Channel, invoke } from '@tauri-apps/api/core'
import type { QuitConfirmer, QuitHost } from '../shell/tabs/quit.ts'

/*
 * アプリを終える前の確かめの Tauri 版 (PC。change tab-shell の Decision 6)。トレイの「終了」で、Rust がウィンドウに 1 つずつ確かめを頼む。
 * 確かめる関数が無い (タブの外枠を描いていない) か、保存していない編集が無ければ、すぐ良いと答える。
 * 確かめるときは先に `reveal` と答え、Rust にこのウィンドウを出してもらう
 */

type QuitMessage = { kind: 'confirm'; id: number } | { kind: 'cancelled' }
type QuitAnswer = 'ok' | 'cancel' | 'reveal'

function answer(id: number, value: QuitAnswer) {
  invoke('ui_quit_answer', { id, answer: value }).catch((error: unknown) => {
    console.warn('failed to answer the quit confirmation', error)
  })
}

export function createQuitHost(): QuitHost {
  let confirmer: QuitConfirmer | null = null
  const channel = new Channel<QuitMessage>()
  channel.onmessage = (message) => {
    if (message.kind === 'cancelled') {
      confirmer?.cancelled()
      return
    }
    const { id } = message
    const current = confirmer
    if (!current) {
      answer(id, 'ok')
      return
    }
    Promise.resolve(current.confirm(() => answer(id, 'reveal'))).then(
      (ok) => answer(id, ok ? 'ok' : 'cancel'),
      (error: unknown) => {
        console.warn('failed to confirm quitting', error)
        answer(id, 'cancel')
      }
    )
  }
  invoke('ui_quit_listen', { channel }).catch((error: unknown) => {
    console.warn('failed to listen for quitting', error)
  })
  return {
    setConfirmer(value) {
      confirmer = value
    },
  }
}
