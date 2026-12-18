import { db, rowsOf } from "@/db/index"
import { logger } from "@/lib/log"
import { stageTimings } from "@/db/schema"
import { sql } from "drizzle-orm"

/**
 * Cost alerts (docs/spec.md, *Operational alerting* → *Cost alerts*). Worker
 * machines (performance-4x, the expensive ones) stop themselves when idle and
 * Fly's auto-stop no longer watches them, so a bug that keeps them running, or
 * starts and stops them in a loop, would cost money quietly. This check reads
 * the last 24 hours of two kinds of rows: the worker lifetimes (`machine.life`,
 * written when a machine stops, the billed time) and the page work
 * (`worker.page`, the time a worker spent on each page). It reports an error,
 * so Sentry alerts, in two cases:
 *
 * - **Idle**: the workers were alive without working on a page for more than
 *   `WORKER_IDLE_HOURS_ALERT` hours, and that was more than half of the time
 *   they were alive. This is the waste a loop or a stuck worker makes.
 * - **Total**: the workers were alive for more than `WORKER_HOURS_ALERT` hours,
 *   busy or not. A backstop far above any real day, for work that repeats
 *   (the same pages read again and again look busy, not idle).
 *
 * Until 2026-11-20 the check looked at the total only, with a limit of 12
 * hours. That is about 1,700 pages, so it fired on a healthy day of printer
 * scanning (13.2 hours alive, 10 of them on 1,830 pages).
 *
 * A lifetime counts only for the part of it inside the 24 hours, since its
 * row holds the whole uptime but is written when the machine stops.
 *
 * A worker that never stops writes no row; it reports itself instead
 * (lib/worker-loop.ts, uptime alert and cap). A worker killed by the kernel
 * (out of memory) writes no row either, so a crash-heavy day counts low; Fly's
 * restart limit bounds that per machine, and the external check
 * (.github/workflows/fly-cost-watch.yml) sees a machine that stays up.
 *
 * Normal use since workers stop themselves (2026-11-09): up to 13 worker hours
 * a day, with at most 3.2 of them idle.
 */

const log = logger("cost")

/** Idle worker hours in 24 hours above which the operator is alerted. */
export function workerIdleHoursAlert(): number {
  return Number(process.env.WORKER_IDLE_HOURS_ALERT) || 4
}

/**
 * Idle time counts as waste only above this share of the alive time. Every
 * lifetime ends with the idle wait before the worker stops itself (2 minutes),
 * so idle hours grow with the number of uploads; on a healthy day they stay
 * around a quarter of the alive time.
 */
const IDLE_SHARE_ALERT = 0.5

/** Worker machine hours in 24 hours above which the operator is alerted, busy or not. */
export function workerHoursAlert(): number {
  return Number(process.env.WORKER_HOURS_ALERT) || 48
}

/** At most one alert per process per this long; Sentry groups them anyway. */
const ALERT_EVERY_MS = 60 * 60_000

let lastAlertAt = 0

export type WorkerHoursAlert = "idle" | "total"

export interface WorkerHoursLimits {
  idleHours: number
  totalHours: number
}

/**
 * Which alert these hours call for, if any. Idle is asked first: when both
 * hold, "the workers did nothing" says more than "the workers ran a lot".
 */
export function judgeWorkerHours(
  hours: number,
  busyHours: number,
  limits: WorkerHoursLimits = { idleHours: workerIdleHoursAlert(), totalHours: workerHoursAlert() },
): WorkerHoursAlert | null {
  const idleHours = Math.max(0, hours - busyHours)
  if (idleHours > limits.idleHours && idleHours > IDLE_SHARE_ALERT * hours) return "idle"
  if (hours > limits.totalHours) return "total"
  return null
}

export interface WorkerHours {
  /** Hours the workers were alive: the billed time. */
  hours: number
  /** Hours of that spent on pages. */
  busyHours: number
  /** The rest, never below zero. */
  idleHours: number
  lives: number
  pages: number
  /** The alert this call reported, if any. */
  alert: WorkerHoursAlert | null
}

/**
 * Worker machine hours over the last 24 hours, alive and busy, alerting on
 * waste. The OMR machine (group `omr`, reading music) counts with the
 * workers: it stops itself in the same way, and costs money in the same way
 * when that fails.
 */
export async function checkWorkerHours(now = Date.now()): Promise<WorkerHours> {
  const since = new Date(now - 24 * 60 * 60_000)
  // A page's wall time is machine time only when it had the machine alone, so
  // it is divided by how many pages shared the machine (`detail.concurrency`),
  // like the cost report does (scripts/cost-report.mts).
  //
  // A lifetime row is written when the machine stops and holds its whole
  // uptime, while each page row covers only its own page. So only the part of
  // a lifetime inside the window counts: at most the time from the window
  // start to the stop. Without that, a 4 hour OMR run that stopped just inside
  // the window brought 4 hours of alive time whose pages were counted before
  // it, and that alone read as idle (a false alert on 2026-12-12).
  const result = await db.execute(sql`
    SELECT
      coalesce(
        sum(least(duration_ms, extract(epoch FROM recorded_at - ${sql.param(since, stageTimings.recordedAt)}) * 1000))
          FILTER (WHERE stage = 'machine.life'),
        0
      )::float8 / 3600000 AS hours,
      (count(*) FILTER (WHERE stage = 'machine.life'))::int AS lives,
      coalesce(
        sum(duration_ms / greatest(coalesce((detail->>'concurrency')::float8, 1), 1))
          FILTER (WHERE stage IN ('worker.page', 'omr.page')),
        0
      )::float8 / 3600000 AS busy_hours,
      (count(*) FILTER (WHERE stage IN ('worker.page', 'omr.page')))::int AS pages
    FROM stage_timings
    WHERE stage IN ('machine.life', 'worker.page', 'omr.page')
      AND recorded_at > ${sql.param(since, stageTimings.recordedAt)}
      AND detail->'machine'->>'group' IN ('worker', 'omr')
  `)
  const row = rowsOf<Record<"hours" | "lives" | "busy_hours" | "pages", number | string>>(result)[0]
  const hours = Number(row?.hours ?? 0)
  const busyHours = Number(row?.busy_hours ?? 0)
  const idleHours = Math.max(0, hours - busyHours)
  const measured = { hours, busyHours, idleHours, lives: Number(row?.lives ?? 0), pages: Number(row?.pages ?? 0) }

  const alert = judgeWorkerHours(hours, busyHours)
  if (!alert || now - lastAlertAt < ALERT_EVERY_MS) return { ...measured, alert: null }

  lastAlertAt = now
  const round = (n: number) => Math.round(n * 10) / 10
  log.error(
    alert === "idle"
      ? "worker machines were idle most of the time they ran in the last 24 hours"
      : "worker machines ran far more than usual in the last 24 hours",
    undefined,
    {
      hours: round(hours),
      busyHours: round(busyHours),
      idleHours: round(idleHours),
      lives: measured.lives,
      pages: measured.pages,
      threshold: alert === "idle" ? workerIdleHoursAlert() : workerHoursAlert(),
    },
  )
  return { ...measured, alert }
}

/** Test seam: forget the last alert. */
export function __resetCostAlertsForTests(): void {
  lastAlertAt = 0
}
