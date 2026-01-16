// テスト実装時、基本的に型に関する判定も行う。型チェックには `assertIsNotAny(v).is<Expect>()` を用いる。これにより、v が any 型でない、かつ Expect のサブタイプであることが確認できる
// また、関数の引数が動的に生成される場合、その引数の型が正常にチェックされているかは下記のように確認する。これにより、実際の実行は避けつつ、型エラーになることを確認できる
// expect(() =>
//   dynamicFn(
//     'correctValue',
//     // @ts-expect-error -- 不正な型の引数
//     'wrongValue'
//   )
// )
// TODO:

import { describe, test, expect } from 'vitest'
import { assertIsNotAny } from '@my/util/type/test.ts'
import { main } from '@my/util/di/injectable.ts'

main({ dependencies: {}, init: () => {} }, ({}) => {
  describe('normal', () => {
    test('normal', async () => {
      assertIsNotAny(expect(42).toBe(42))
    })
  })
})
