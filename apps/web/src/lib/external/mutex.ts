/**
 * Tiny in-memory FIFO mutex. The ingest pipeline acquires the named lock
 * `'browser'` so that login capture and ingest serialise per VM. Cross-VM
 * concurrency is handled separately via Postgres advisory locks.
 * See `docs/specs/third-party-ingest.md#concurrency`.
 */

type Resolver = () => void

const queues = new Map<string, Resolver[]>()
const held = new Set<string>()

export interface MutexHandle {
  release: () => void
}

export async function acquire(name: string): Promise<MutexHandle> {
  if (!held.has(name)) {
    held.add(name)
    return { release: () => release(name) }
  }
  await new Promise<void>((resolve) => {
    const queue = queues.get(name) ?? []
    queue.push(resolve)
    queues.set(name, queue)
  })
  return { release: () => release(name) }
}

export function isHeld(name: string): boolean {
  return held.has(name)
}

export async function tryAcquire(name: string): Promise<MutexHandle | null> {
  if (held.has(name)) return null
  held.add(name)
  return { release: () => release(name) }
}

function release(name: string): void {
  const queue = queues.get(name)
  const next = queue?.shift()
  if (next) {
    if (queue && queue.length === 0) queues.delete(name)
    next()
    return
  }
  held.delete(name)
}
