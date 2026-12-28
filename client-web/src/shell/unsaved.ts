import { inject, onScopeDispose, type InjectionKey } from 'vue'

/*
 * 保存していない編集を、画面の外 (タブの外枠) から確かめられるようにする口 (change tab-shell)。
 * 画面は `useUnsavedChanges` で「今、保存していない編集があるか」と確かめの文を届ける。
 * タブの外枠は、アプリを終える前に、編集のあるタブを見せて確かめる (移動の guard を走らせずに。移ると画面を描き直すため)。
 * provide が無ければ (web 版) 何もしない
 */

export type UnsavedEntry = {
  /** 今、保存していない編集があるか */
  isDirty(): boolean
  /** 捨ててよいかを聞く文 */
  question: string
}

export type UnsavedRegistry = {
  /** 届ける。外す関数を返す */
  add(entry: UnsavedEntry): () => void
}

export const unsavedRegistryKey: InjectionKey<UnsavedRegistry> =
  Symbol('unsavedRegistry')

/** 保存していない編集の口を作る (タブごと) */
export function createUnsavedRegistry() {
  const entries = new Set<UnsavedEntry>()
  return {
    registry: {
      add(entry: UnsavedEntry) {
        entries.add(entry)
        return () => {
          entries.delete(entry)
        }
      },
    } satisfies UnsavedRegistry,
    /** 保存していない編集があるか */
    isDirty: () => [...entries].some((entry) => entry.isDirty()),
    /** 編集のあるものごとに捨ててよいかを 1 つずつ聞き、すべて良ければ true */
    async confirmDiscard(confirm: (question: string) => Promise<boolean>) {
      for (const entry of [...entries].filter((e) => e.isDirty())) {
        if (!(await confirm(entry.question))) {
          return false
        }
      }
      return true
    },
  }
}

/** 画面が、保存していない編集をタブの外枠に届ける。部品が外れたら外す */
export function useUnsavedChanges(isDirty: () => boolean, question: string) {
  const registry = inject(unsavedRegistryKey, null)
  if (registry) {
    onScopeDispose(registry.add({ isDirty, question }))
  }
}
