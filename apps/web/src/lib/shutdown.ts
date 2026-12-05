/**
 * What this process does when its machine stops: on a deploy, on Fly's
 * auto-stop (`web`), on a scale-down, or when a `worker` or `sync` process
 * stops itself (docs/spec.md, *Deploys and shutdown*).
 *
 * `server.ts` calls `beginShutdown` on SIGINT/SIGTERM. From then on
 * `isShuttingDown()` is true, so work loops stop taking new work, and the
 * hooks registered with `onShutdown` get a bounded time to finish or hand
 * back what they hold (the drain puts its unfinished pages back in the queue).
 *
 * The state lives on `globalThis`: `server.ts` (run by tsx) and the routes
 * (bundled by Next) load separate copies of this module.
 *
 * Relative imports only: server.ts loads this file under tsx too.
 */

const STATE_KEY = Symbol.for("@notegruva/web#shutdown")

type ShutdownHook = (deadline: number) => Promise<void>

interface ShutdownState {
  shuttingDown: boolean
  hooks: Map<string, ShutdownHook>
}

function state(): ShutdownState {
  const g = globalThis as { [STATE_KEY]?: ShutdownState }
  g[STATE_KEY] ??= { shuttingDown: false, hooks: new Map() }
  return g[STATE_KEY]
}

/**
 * Register work to run when the machine stops. The hook gets the deadline
 * (epoch ms) it must be done by. Registering the same name again replaces
 * the hook, so a module that is loaded twice registers once.
 */
export function onShutdown(name: string, hook: ShutdownHook): void {
  state().hooks.set(name, hook)
}

/**
 * The process got its stop signal. Marks it as shutting down and runs every
 * hook; resolves when all are done or `graceMs` has passed. A hook that
 * throws does not stop the others.
 */
export async function beginShutdown(graceMs: number): Promise<void> {
  const s = state()
  s.shuttingDown = true
  const deadline = Date.now() + graceMs
  const hooks = [...s.hooks.values()].map((hook) => hook(deadline).catch(() => {}))
  await Promise.race([
    Promise.all(hooks),
    new Promise<void>((resolve) => setTimeout(resolve, graceMs).unref()),
  ])
}

/**
 * The process got its stop signal. Work cut short from here on is not a
 * failure: the machine is going away, and the work is taken again elsewhere.
 */
export function isShuttingDown(): boolean {
  return state().shuttingDown
}

/** Test seam: forget the stop signal. The hooks stay registered. */
export function __resetShutdownForTests(): void {
  state().shuttingDown = false
}
