import type { IngestError, ProposedVoice, SetMatch, SyncChanges, SyncPages } from "./external-sync"
import { syncSteps, type SyncProgressState } from "./sync-steps"

/**
 * The Styreportalen part of the header's activity pill (activity-model.ts)
 * as data: what the server says is in the org's queue (part of
 * `GET /api/activity`), and the pure rules that turn it into the pill and
 * its rows. No React and no server code, so
 * the route, the pill and the tests share it.
 */

/** One set in the queue, or one that left it lately. */
export interface SyncQueueItem {
  id: string
  title: string | null
  /**
   * `checking` and `confirm` come before the queue: the server is checking
   * the set against the portal, or the check waits for the director's answer
   * (sync-check-model.ts).
   */
  status: "checking" | "confirm" | "queued" | "running" | "done" | "failed"
  /**
   * On `checking`: no machine took the check yet. It waits its turn behind
   * the job that runs (the sync machine does one at a time), so it reads
   * "Venter på tur", not "Sjekker".
   */
  waiting?: boolean
  /** While running: how far it is. */
  progress: SyncProgressState | null
  error: Pick<IngestError, "code" | "message" | "sessionExpired"> | null
  externalUrl: string | null
  /** On a done sync: voices it left out (the portal lacks them, or creating them failed). */
  leftOut: number
  /** When a done or failed sync ended (ISO). */
  finishedAt: string | null
  /** On `confirm`: what the director answers, and the pages they chose to send. */
  confirm?: {
    pages: SyncPages
    voices: ProposedVoice[]
    changes: SyncChanges | null
    match: SetMatch | null
  }
  /** On `done`: the check found nothing new to send, so nothing was uploaded. */
  unchanged?: boolean
  /**
   * A bulk upload before its sets are queued (bulk-sync-model.ts): one row
   * for the whole run, `id` is the run's id. On `confirm` the question covers
   * every set: `matches` holds each set's entry choice, `sets` names them.
   */
  bulk?: { sets: Array<{ id: string; title: string }>; matches: SetMatch[] }
}

/** What the pill says, or null when it is hidden. */
export type SyncQueuePill =
  | { kind: "confirm"; count: number }
  | { kind: "active"; count: number }
  | { kind: "failed"; count: number }
  /** `unchanged`: how many of them were checks that found nothing new to send. */
  | { kind: "done"; count: number; unchanged: number }

/** How long a finished upload keeps the pill up when nobody opens it. A failure stays until opened. */
export const DONE_SHOWN_MS = 60_000

/** Identifies one ending of one set's sync, so a later sync of the same set is new again. */
export function finishedKey(item: SyncQueueItem): string {
  return `${item.id}@${item.finishedAt ?? ""}`
}

/** The server is working on it: checking, waiting its turn or uploading. */
export function isActive(item: SyncQueueItem): boolean {
  return item.status === "checking" || item.status === "queued" || item.status === "running"
}

/** Not ended yet: active, or waiting for the director's answer. */
function isOpen(item: SyncQueueItem): boolean {
  return isActive(item) || item.status === "confirm"
}

/**
 * The pill: an upload that waits for an answer first, since it goes nowhere
 * until someone gives it; then uploads under way; else failures the director
 * has not seen; else uploads that finished in the last minute and were not seen.
 */
export function queuePill(items: SyncQueueItem[], seen: ReadonlySet<string>, now: number): SyncQueuePill | null {
  const confirm = items.filter((i) => i.status === "confirm").length
  if (confirm > 0) return { kind: "confirm", count: confirm }
  // A bulk run being checked counts with every set it holds.
  const active = items.filter(isActive).reduce((sum, i) => sum + (i.bulk?.sets.length ?? 1), 0)
  if (active > 0) return { kind: "active", count: active }
  const unseen = items.filter((i) => !isOpen(i) && !seen.has(finishedKey(i)))
  const failed = unseen.filter((i) => i.status === "failed").length
  if (failed > 0) return { kind: "failed", count: failed }
  const done = unseen.filter(
    (i) => i.status === "done" && i.finishedAt !== null && now - Date.parse(i.finishedAt) < DONE_SHOWN_MS,
  )
  if (done.length > 0) {
    return { kind: "done", count: done.length, unchanged: done.filter((i) => i.unchanged).length }
  }
  return null
}

export function pillLabel(pill: SyncQueuePill): string {
  switch (pill.kind) {
    case "confirm":
      return `${pill.count} venter på svar`
    case "active":
      return `Laster opp ${pill.count} notesett`
    case "failed":
      return `${pill.count} feilet`
    case "done":
      // Nothing was uploaded when every one of them was up to date already.
      return pill.unchanged === pill.count ? "Ingen endringer å laste opp" : `${pill.count} publisert`
  }
}

/** One row of the popover. */
export interface SyncQueueRow {
  item: SyncQueueItem
  /** The line under the title. */
  detail: string
  /** How far a running upload is, 0 to 100; null for the others. */
  percent: number | null
}

const ORDER: Record<SyncQueueItem["status"], number> = {
  confirm: 0,
  running: 1,
  checking: 2,
  queued: 3,
  failed: 4,
  done: 5,
}

/** The popover's rows: those that need an answer, then running, checking, waiting in queue order, failed, done. */
export function queueRows(items: SyncQueueItem[]): SyncQueueRow[] {
  return items
    .map((item, i) => ({ item, i }))
    .sort((a, b) => ORDER[a.item.status] - ORDER[b.item.status] || a.i - b.i)
    .map(({ item }) => ({ item, ...rowDetail(item) }))
}

/**
 * One line and a percent for a set the queue holds: the step a running sync
 * is on ("Laster opp stemmer, 3 av 7"), or that it waits its turn. The
 * popover rows and the home page's cards both use it.
 */
export function activeSyncLine(
  status: "queued" | "running",
  progress: SyncProgressState | null,
): { detail: string; percent: number | null } {
  if (status === "queued") return { detail: "Venter på tur", percent: null }
  if (!progress) return { detail: "Starter", percent: 0 }
  const { rows, percent } = syncSteps(progress.plan, progress.trail)
  const step = rows.find((r) => r.state === "active")
  return { detail: step ? (step.detail ? `${step.label}, ${step.detail}` : step.label) : "Starter", percent }
}

function rowDetail(item: SyncQueueItem): { detail: string; percent: number | null } {
  switch (item.status) {
    case "running":
    case "queued":
      return activeSyncLine(item.status, item.progress)
    case "checking":
      if (item.waiting) return { detail: "Venter på tur", percent: null }
      return { detail: "Sjekker stemmer og oppføringer i Styreportalen", percent: null }
    case "confirm":
      return {
        detail: item.bulk
          ? "Venter på svar før notesettene lastes opp"
          : "Venter på svar før opplastingen starter",
        percent: null,
      }
    case "done":
      if (item.unchanged) return { detail: "Ingen endringer siden forrige opplasting", percent: null }
      return {
        detail:
          item.leftOut === 0
            ? "Publisert"
            : `Publisert, men ${item.leftOut === 1 ? "1 stemme" : `${item.leftOut} stemmer`} ble ikke lastet opp`,
        percent: null,
      }
    case "failed":
      return {
        detail: item.error?.sessionExpired
          ? "Innloggingen gikk ut. Last opp på nytt."
          : (item.error?.message ?? "Opplastingen feilet"),
        percent: null,
      }
  }
}

/** The window event that makes the pill look again at once (a sync was just queued). */
export const SYNC_QUEUE_EVENT = "notegruva:sync-queue"

/** Ask the pill to look at the queue now instead of at its next poll. */
export function nudgeSyncQueue(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(SYNC_QUEUE_EVENT))
}

export const SHOW_SYNC_EVENT = "notegruva:show-sync"

/** Open the header's activity popover with this set's upload marked, once
 *  the pill has it. The set's page calls it after queueing an upload, so the
 *  director sees it go to the queue instead of waiting on a full page. */
export function showSyncInQueue(noteSetId: string): void {
  if (typeof window === "undefined") return
  window.dispatchEvent(new CustomEvent<string>(SHOW_SYNC_EVENT, { detail: noteSetId }))
}
