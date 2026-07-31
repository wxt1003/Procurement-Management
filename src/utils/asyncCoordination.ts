export class LatestRequestGuard {
  private sequence = 0

  begin() {
    this.sequence += 1
    return this.sequence
  }

  isCurrent(requestId: number) {
    return requestId === this.sequence
  }

  invalidate() {
    this.sequence += 1
  }
}

/**
 * Capture an immutable snapshot at the JSON API boundary.
 *
 * Vue reactive values are Proxy objects, which structuredClone cannot clone.
 * Account save requests contain JSON data only, so serializing first both
 * removes Vue proxies and matches the representation sent to the backend.
 */
export function cloneJsonSnapshot<T>(value: T): T {
  if (value === undefined) return value
  return JSON.parse(JSON.stringify(value)) as T
}

export class KeyedSerialTaskQueue {
  private readonly running = new Map<string, Promise<void>>()

  run(key: string, task: () => Promise<void>, shouldRunAgain: () => boolean) {
    const current = this.running.get(key)
    if (current) return current

    const loop = (async () => {
      do {
        await task()
      } while (shouldRunAgain())
    })()
    this.running.set(key, loop)
    void loop.finally(() => {
      if (this.running.get(key) === loop) this.running.delete(key)
    }).catch(() => undefined)
    return loop
  }

  isRunning(key: string) {
    return this.running.has(key)
  }
}
