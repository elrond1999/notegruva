/**
 * Metrics-sink registry. `getMetricsSink()` resolves the sink named by the
 * `METRICS_SINK` env var (default `none`); `setMetricsSink()` installs an
 * explicit instance (e.g. an app's DB-backed sink) that wins over env
 * selection. Mirrors the `getOcrProvider`/`getVlmProvider` factory + registry
 * pattern so a third-party analytics backend can drop in the same way.
 *
 * The ACTIVE sink is stored on `globalThis`, not in a module-level `let`. Under
 * a bundler (Next) the same package can be instantiated more than once — the
 * bundled `instrumentation.ts` gets its own copy while `@notegruva/core` (an
 * external package) loads another from `node_modules`. A module-level singleton
 * then splits: `setMetricsSink` writes one copy's variable while the stage code
 * reads the other's, so every timing silently hits the Noop default and
 * `stage_timings` stays empty (observed in prod even with the package marked
 * external — Next compiles the instrumentation hook in its own module layer).
 * `globalThis` is per-process, shared across every copy, so all instances agree.
 * The registry Map below is per-instance, but that only feeds the env-default
 * construction; `setMetricsSink` (how apps install a custom sink) bypasses it.
 */
import type { MetricsSink } from "./types.js"
import { NoopMetricsSink } from "./sinks/noop.js"
import { ConsoleMetricsSink } from "./sinks/console.js"
import { FileMetricsSink } from "./sinks/file.js"

type SinkFactory = () => MetricsSink

const DEFAULT_SINK = "none"

const registry = new Map<string, SinkFactory>()
registry.set("none", () => new NoopMetricsSink())
registry.set("console", () => new ConsoleMetricsSink())
registry.set("file", () => new FileMetricsSink())

// Shared across all copies of this module in the process. Symbol.for() uses the
// global symbol registry, so even a second instantiation resolves the same key.
const ACTIVE_KEY = Symbol.for("@notegruva/telemetry#activeSink")
type GlobalStore = { [ACTIVE_KEY]?: MetricsSink | null }
const globalStore = globalThis as unknown as GlobalStore

function getActive(): MetricsSink | null {
  return globalStore[ACTIVE_KEY] ?? null
}

function setActive(sink: MetricsSink | null): void {
  globalStore[ACTIVE_KEY] = sink
}

/** Register (or replace) a sink factory under `name`. */
export function registerMetricsSink(name: string, factory: SinkFactory): void {
  registry.set(name, factory)
}

/**
 * Install a sink instance as the active destination, bypassing env selection.
 * Used by apps that wire a custom sink (e.g. a DB-backed sink) at startup.
 */
export function setMetricsSink(sink: MetricsSink): void {
  setActive(sink)
}

/**
 * Resolve the active metrics sink. An explicit {@link setMetricsSink} wins;
 * otherwise the sink named by `METRICS_SINK` is used (default `none`). The
 * resolved instance is cached on `globalThis` — but `setMetricsSink` overwrites
 * that slot unconditionally, so a default cached before startup installs the
 * real sink is still replaced.
 */
export function getMetricsSink(): MetricsSink {
  const existing = getActive()
  if (existing) return existing
  const name = process.env.METRICS_SINK?.trim() || DEFAULT_SINK
  const factory = registry.get(name) ?? registry.get(DEFAULT_SINK)!
  const sink = factory()
  setActive(sink)
  return sink
}

/** Clear the resolved/installed sink so the next resolve re-reads env. Test hook. */
export function resetMetricsSink(): void {
  setActive(null)
}
