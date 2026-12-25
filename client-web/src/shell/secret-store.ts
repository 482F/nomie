import { inject, provide, type InjectionKey } from 'vue'

/*
 * 登録のパスワードの保管庫の秘密を作り直す口 (change `os-secret-store` の design の Decision 5)。
 * アプリの組み立て (main.ts) がページの端末の層の `resetRegistrationSecret` を外枠に渡し、外枠が部品の木に渡す。
 * 渡さない組み立て (DOM のテスト) では null
 */

/** 作り直す口。成功したらページを読み込み直す (resolve しない)。失敗したら reject する */
export type SecretReset = () => Promise<void>

const secretResetKey: InjectionKey<SecretReset | null> = Symbol('secretReset')

/** 作り直す口を、この部品より下の木に渡す (部品の setup で呼ぶ) */
export function provideSecretReset(reset: SecretReset | null) {
  provide(secretResetKey, reset)
}

/** 上の木に渡した作り直す口。渡していなければ null */
export function useSecretReset(): SecretReset | null {
  return inject(secretResetKey, null)
}
