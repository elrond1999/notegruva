/**
 * Whether a request is a server action (Next's `next-action` header, set by
 * server-action-reducer.js as a plain object).
 *
 * `ColdStartGuard` leaves these alone while the save queue has something on
 * its way: the queue sends a save again by itself, and the member goes on
 * with the page in front of them (docs/spec/architecture.md, *Offline
 * cold-start splash*).
 */
export function isServerAction(init: RequestInit | undefined): boolean {
  if (!init?.headers) return false
  return new Headers(init.headers).has("next-action")
}
