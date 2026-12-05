import { readFileSync, writeFileSync } from "node:fs"
import os from "node:os"

/**
 * How close a worker page came to the machine's limits, for the `worker.page`
 * row (`detail.headroom`) and the boot's `machine.life` row. Before this the
 * app had no memory figures: an out-of-memory kill showed up only as a dead
 * Machine, and nobody could say how much room a page left. See docs/spec.md,
 * *Cost telemetry*, and the diagnose skill, *Worker headroom*.
 *
 * - `peakRssMb`: this process's highest RSS while the page ran. On Linux it is
 *   the kernel's exact high-water mark (VmHWM, reset when the first page of a
 *   busy stretch starts); elsewhere the highest sample.
 * - `minAvailableMb` / `memTotalMb`: the machine's lowest MemAvailable while
 *   the page ran, out of its total. It counts child processes (tesseract) too,
 *   so it is the real headroom. Sampled, so a spike shorter than the interval
 *   can fall between samples.
 * - `cpuBusyPct`: how busy all the machine's CPUs were over the page,
 *   children included.
 *
 * With more than one page at a time the window is shared: a page's peak is
 * the highest point since the machine was last idle, which is what tells
 * whether the pages fit together. Linux-only values are left out elsewhere.
 */
export interface PageHeadroom {
  peakRssMb: number
  rssStartMb: number
  rssEndMb: number
  minAvailableMb?: number
  memTotalMb?: number
  cpuBusyPct?: number
  load1: number
}

/** The boot's worst moments, for `machine.life`. */
export interface LifeHeadroom {
  peakRssMb: number
  minAvailableMb?: number
}

/** What headroom reads from the system; swapped out in tests. */
export interface HeadroomProbe {
  /** RSS of this process, bytes. */
  rss(): number
  /** VmHWM of this process in bytes, or null where there is no /proc. */
  hwm(): number | null
  /** Reset VmHWM to the current RSS; false where that is not possible. */
  resetHwm(): boolean
  memInfo(): { totalMb: number; availableMb: number } | null
  /** Aggregate CPU time from /proc/stat, in ticks. */
  cpuTicks(): { busy: number; total: number } | null
  load1(): number
}

function readProc(path: string): string | null {
  try {
    return readFileSync(path, "utf8")
  } catch {
    return null
  }
}

export const procProbe: HeadroomProbe = {
  rss: () => process.memoryUsage().rss,
  hwm() {
    const m = readProc("/proc/self/status")?.match(/^VmHWM:\s+(\d+) kB/m)
    return m ? Number(m[1]) * 1024 : null
  },
  resetHwm() {
    try {
      writeFileSync("/proc/self/clear_refs", "5")
      return true
    } catch {
      return false
    }
  },
  memInfo() {
    const text = readProc("/proc/meminfo")
    const total = text?.match(/^MemTotal:\s+(\d+) kB/m)
    const available = text?.match(/^MemAvailable:\s+(\d+) kB/m)
    if (!total || !available) return null
    return {
      totalMb: Math.round(Number(total[1]) / 1024),
      availableMb: Math.round(Number(available[1]) / 1024),
    }
  },
  cpuTicks() {
    // "cpu  user nice system idle iowait irq softirq steal ..."
    const line = readProc("/proc/stat")?.split("\n", 1)[0]
    return line ? parseCpuLine(line) : null
  },
  load1: () => os.loadavg()[0],
}

/** Busy and total ticks from the aggregate `cpu` line of /proc/stat. */
export function parseCpuLine(line: string): { busy: number; total: number } | null {
  if (!line.startsWith("cpu ")) return null
  // user nice system idle iowait irq softirq steal; guest time is already in user.
  const ticks = line.trim().split(/\s+/).slice(1, 9).map(Number)
  if (ticks.length < 5 || ticks.some((n) => !Number.isFinite(n))) return null
  const total = ticks.reduce((a, b) => a + b, 0)
  const idle = ticks[3] + ticks[4]
  return { busy: total - idle, total }
}

/**
 * On `globalThis`, like the life counters in `machine.ts`: `server.ts` writes
 * `machine.life` from its own copy of these modules, while the drain runs in
 * the routes' copy.
 */
const STATE_KEY = Symbol.for("@notegruva/web#headroom")
interface HeadroomState {
  inFlight: number
  windowMaxRss: number
  windowMinAvailableMb: number | null
  lifePeakRss: number
  lifeMinAvailableMb: number | null
  timer: ReturnType<typeof setInterval> | null
}

function state(): HeadroomState {
  const g = globalThis as { [STATE_KEY]?: HeadroomState }
  g[STATE_KEY] ??= {
    inFlight: 0,
    windowMaxRss: 0,
    windowMinAvailableMb: null,
    lifePeakRss: 0,
    lifeMinAvailableMb: null,
    timer: null,
  }
  return g[STATE_KEY]
}

const toMb = (bytes: number): number => Math.round(bytes / 1048576)
const lower = (a: number | null, b: number | undefined): number | null =>
  b === undefined ? a : a === null ? b : Math.min(a, b)

function sample(probe: HeadroomProbe): void {
  const s = state()
  const rss = probe.rss()
  const available = probe.memInfo()?.availableMb
  s.windowMaxRss = Math.max(s.windowMaxRss, rss)
  s.lifePeakRss = Math.max(s.lifePeakRss, rss)
  s.windowMinAvailableMb = lower(s.windowMinAvailableMb, available)
  s.lifeMinAvailableMb = lower(s.lifeMinAvailableMb, available)
}

/**
 * Start measuring one page; call the returned function when the page is done
 * (or failed, or was handed back). It returns the page's headroom and is safe
 * to call more than once.
 */
export function startPageHeadroom(
  probe: HeadroomProbe = procProbe,
  sampleMs = 500,
): () => PageHeadroom {
  const s = state()
  if (s.inFlight === 0) {
    // A new busy stretch: its peak counts from here.
    probe.resetHwm()
    s.windowMaxRss = 0
    s.windowMinAvailableMb = null
    s.timer = setInterval(() => sample(probe), sampleMs)
    s.timer.unref?.()
  }
  s.inFlight++
  sample(probe)
  const rssStart = probe.rss()
  const cpuStart = probe.cpuTicks()

  let result: PageHeadroom | null = null
  return () => {
    if (result) return result
    sample(probe)
    const peak = Math.max(probe.hwm() ?? 0, s.windowMaxRss)
    s.lifePeakRss = Math.max(s.lifePeakRss, peak)
    const mem = probe.memInfo()
    const cpuEnd = probe.cpuTicks()
    const cpuSpan = cpuStart && cpuEnd ? cpuEnd.total - cpuStart.total : 0
    result = {
      peakRssMb: toMb(peak),
      rssStartMb: toMb(rssStart),
      rssEndMb: toMb(probe.rss()),
      ...(s.windowMinAvailableMb !== null ? { minAvailableMb: s.windowMinAvailableMb } : {}),
      ...(mem ? { memTotalMb: mem.totalMb } : {}),
      ...(cpuStart && cpuEnd && cpuSpan > 0
        ? { cpuBusyPct: Math.round(((cpuEnd.busy - cpuStart.busy) / cpuSpan) * 100) }
        : {}),
      load1: Math.round(probe.load1() * 100) / 100,
    }
    s.inFlight = Math.max(0, s.inFlight - 1)
    if (s.inFlight === 0 && s.timer) {
      clearInterval(s.timer)
      s.timer = null
    }
    return result
  }
}

/** The boot's highest RSS and lowest MemAvailable over its pages. */
export function lifeHeadroom(): LifeHeadroom {
  const s = state()
  return {
    peakRssMb: toMb(s.lifePeakRss),
    ...(s.lifeMinAvailableMb !== null ? { minAvailableMb: s.lifeMinAvailableMb } : {}),
  }
}

/** Tests only: forget all state between cases. */
export function resetHeadroomForTests(): void {
  const s = state()
  if (s.timer) clearInterval(s.timer)
  delete (globalThis as { [STATE_KEY]?: HeadroomState })[STATE_KEY]
}
