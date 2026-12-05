import os from "node:os"
import { getMetricsSink, recordTiming } from "@notegruva/telemetry"
// Relative with no extension: server.ts loads this module under tsx, and Next
// bundles it for the app too. tsx resolves it either way, but next build cannot
// resolve "./headroom.js" to headroom.ts.
import { lifeHeadroom } from "./headroom"

/**
 * The machine this process runs on, as the cost report needs it: Fly bills a
 * Machine per second it is running, priced by CPU kind, vCPU count and RAM, so
 * every compute timing carries these so seconds can be turned into money
 * later, with whatever price list applies then. Outside Fly (dev, CI) the
 * values describe the local host and `group` is `local`, which the report
 * prices at zero.
 */
export interface MachineInfo {
  id: string
  /** Fly process group: `worker` (performance-4x burst pool) or `web`. */
  group: string
  region: string
  cpus: number
  memoryMb: number
}

export function machineInfo(): MachineInfo {
  const memoryMb = Number(process.env.FLY_VM_MEMORY_MB)
  return {
    id: process.env.FLY_MACHINE_ID ?? os.hostname(),
    group: process.env.FLY_PROCESS_GROUP ?? "local",
    region: process.env.FLY_REGION ?? "local",
    cpus: os.cpus().length,
    memoryMb: Number.isFinite(memoryMb) && memoryMb > 0 ? memoryMb : Math.round(os.totalmem() / 1048576),
  }
}

/**
 * Counters for the lifetime row: how much work this boot of the machine did,
 * and why it stopped when it stopped itself. On `globalThis`: `server.ts`
 * writes the row from its own copy of this module, while the drain counts in
 * the routes' copy. Until 2026-11-09 they were module variables, so every row
 * said 0 pages and 0 drains.
 */
const LIFE_KEY = Symbol.for("@notegruva/web#machine-life")

interface LifeCounters {
  pagesProcessed: number
  drains: number
  stopReason: string | null
}

function life(): LifeCounters {
  const g = globalThis as { [LIFE_KEY]?: LifeCounters }
  g[LIFE_KEY] ??= { pagesProcessed: 0, drains: 0, stopReason: null }
  return g[LIFE_KEY]
}

export function countPageProcessed(): void {
  life().pagesProcessed++
}

export function countDrain(): void {
  life().drains++
}

/** The process is stopping itself, for this reason (`idle`, `stalled`). */
export function noteStopReason(reason: string): void {
  life().stopReason = reason
}

/**
 * Record how long this process lived, called from the shutdown hook. An idle
 * Machine stops a few minutes after its last work (Fly's auto-stop for `web`,
 * the process itself for `worker` and `sync`), so the lifetime is the
 * billed time: it covers boot, the pages worked, and the idle tail, where the
 * per-page rows cover only the work. The gap between the two is the overhead
 * the cost report measures. Returns once the sink has flushed (bounded), so
 * the caller can exit without losing the row.
 */
export async function recordMachineLife(signal: string, flushTimeoutMs = 3000): Promise<void> {
  recordTiming({
    stage: "machine.life",
    durationMs: Math.round(process.uptime() * 1000),
    success: true,
    detail: {
      machine: machineInfo(),
      signal,
      pagesProcessed: life().pagesProcessed,
      drains: life().drains,
      // The boot's highest RSS and lowest MemAvailable over its pages.
      headroom: lifeHeadroom(),
      ...(life().stopReason ? { stopReason: life().stopReason } : {}),
    },
  })
  const flush = getMetricsSink().flush?.()
  if (!flush) return
  await Promise.race([
    flush.catch(() => undefined),
    new Promise<void>((resolve) => setTimeout(resolve, flushTimeoutMs).unref()),
  ])
}
