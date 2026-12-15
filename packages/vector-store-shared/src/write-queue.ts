export class IndexWriteQueue {
  readonly #tails = new Map<string, Promise<void>>()

  enqueue<T>(indexName: string, task: () => Promise<T>): Promise<T> {
    const previous = this.#tails.get(indexName) ?? Promise.resolve()
    const queued = previous.then(task)
    const tail = queued.then(
      () => undefined,
      () => undefined,
    )
    this.#tails.set(indexName, tail)
    void tail.then(() => {
      if (this.#tails.get(indexName) === tail) this.#tails.delete(indexName)
    })
    return queued
  }
}
