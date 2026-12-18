/**
 * Tiny in-memory FIFO mutex. Each Chromium the app starts holds one of the
 * two browser slots, so a machine runs at most one of each: the queue's job
 * (`JOB_BROWSER`: a check or an upload, one at a time), and a portal login
 * (`LOGIN_BROWSER`), where a person waits at the form and which so never
 * waits for an upload that can take an hour. Cross-VM concurrency is handled
 * separately via Postgres advisory locks.
 * See `docs/spec/external-sync.md`, *Sync queue* → *Browsers on the sync machine*.
 */

/** The slot the sync queue's job holds: a check before an upload, or an upload. */
export const JOB_BROWSER = "browser"
/** The slot a portal login holds. */
export const LOGIN_BROWSER = "browser-login"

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
