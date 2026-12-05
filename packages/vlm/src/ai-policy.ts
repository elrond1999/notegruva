/**
 * Whether the running work may send data to an AI model vendor at all.
 *
 * Sheet music is licensed, so a customer's pages and OCR text go to a model
 * only when their organization has opted in. The host (the web app) wraps
 * each piece of work in `runWithAi(allowed, fn)`, and every model call in the
 * packages asks `aiAllowed()` first. Work that nobody wrapped gets the
 * default, and the default is "not allowed" everywhere: in the web app, in
 * the CLI, in a script and in a test. A code path someone forgot to wrap
 * sends nothing rather than leaking, and a developer (or a coding agent)
 * running the pipeline on real pages with an API key in the environment does
 * not send them to a vendor by accident (owner rule, 2026-11-20). A caller
 * that really means to call a model says so with `runWithAi(true, fn)`.
 *
 * The state is on `globalThis`, like the metrics sink in
 * `@notegruva/telemetry`: a bundler may load this module more than once, and
 * every copy must see the same policy.
 */
import { AsyncLocalStorage } from "node:async_hooks"

interface AiPolicyStore {
  __notegruvaAiPolicy?: { scope: AsyncLocalStorage<boolean>; defaultAllowed: boolean }
}

function policy(): { scope: AsyncLocalStorage<boolean>; defaultAllowed: boolean } {
  const store = globalThis as unknown as AiPolicyStore
  store.__notegruvaAiPolicy ??= { scope: new AsyncLocalStorage<boolean>(), defaultAllowed: false }
  return store.__notegruvaAiPolicy
}

/** What work outside any `runWithAi` gets. */
export function setAiDefault(allowed: boolean): void {
  policy().defaultAllowed = allowed
}

/** Run `fn`, and everything it awaits, with model calls allowed or not. */
export function runWithAi<T>(allowed: boolean, fn: () => T): T {
  return policy().scope.run(allowed, fn)
}

/** May the current work call a model? Checked right before every call. */
export function aiAllowed(): boolean {
  const p = policy()
  return p.scope.getStore() ?? p.defaultAllowed
}
