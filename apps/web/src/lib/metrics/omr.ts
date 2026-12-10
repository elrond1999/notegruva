import { recordTiming } from "@notegruva/telemetry"
import type { MachineInfo } from "@/lib/metrics/machine"

/**
 * Cost rows for reading music (docs/spec, *Cost telemetry*). The OMR service
 * (`apps/omr`) has no database: it tells the web app how long each page took
 * and how long its machine lived, and the web app writes the rows.
 *
 * `omr.page` is the busy time, one row per page read. The machine's
 * `machine.life` row (group `omr`) is the billed time. The cost report
 * prices the first and scales it by the gap between the two, as it does for
 * the workers.
 */
export const OMR_PAGE_STAGE = "omr.page"
export const OMR_GROUP = "omr"

const text = (value: unknown, max: number, fallback: string) =>
  typeof value === "string" && /^[A-Za-z0-9_.-]+$/.test(value) && value.length <= max ? value : fallback
const count = (value: unknown, max: number, fallback: number) =>
  typeof value === "number" && Number.isFinite(value) && value > 0 && value <= max ? Math.round(value) : fallback

/**
 * The machine as the service names it, checked: the body comes from another
 * program. The group is always `omr`, whatever it says. Without a size the
 * app's own (`apps/omr/fly.toml`: performance-2x, 4 GB) is assumed.
 */
export function omrMachine(value: unknown): MachineInfo {
  const v = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>
  return {
    id: text(v.id, 40, "unknown"),
    group: OMR_GROUP,
    region: text(v.region, 12, "unknown"),
    cpus: count(v.cpus, 64, 2),
    memoryMb: count(v.memoryMb, 262_144, 4096),
  }
}

/** A duration a program reported, in ms: a whole number from 0 to a day, else 0. */
export function reportedMs(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 86_400_000 ? Math.round(value) : 0
}

export function recordOmrPage(input: {
  fileId: string
  noteSetId: string | null
  durationMs: number
  failed: boolean
  machine: MachineInfo
}): void {
  recordTiming({
    stage: OMR_PAGE_STAGE,
    fileId: input.fileId,
    ...(input.noteSetId ? { noteSetId: input.noteSetId } : {}),
    durationMs: input.durationMs,
    success: !input.failed,
    detail: { machine: input.machine, failed: input.failed },
  })
}

/** The OMR machine stopped: its whole uptime, as a worker writes for itself. */
export function recordOmrLife(input: { machine: MachineInfo; uptimeMs: number; pagesRead: number; stopReason: string }): void {
  recordTiming({
    stage: "machine.life",
    durationMs: input.uptimeMs,
    success: true,
    detail: {
      machine: input.machine,
      signal: "exit",
      pagesProcessed: input.pagesRead,
      drains: 0,
      stopReason: input.stopReason,
    },
  })
}
