/** 1 つずつ順に行う列。前の処理が失敗しても、次の処理は行う */
export function createQueue() {
  let tail: Promise<unknown> = Promise.resolve()
  return function enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const result = tail.then(fn)
    tail = result.catch(() => {})
    return result
  }
}
