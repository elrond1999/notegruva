import type { IngestError, ProposedVoice, SetMatch, SyncChanges, SyncPages } from "./external-sync"
import { needsEntryChoice } from "./external-sync"

/**
 * The check before a Styreportalen upload, as it is stored on the note set
 * (`note_sets.external_sync_check`) and shown on the set's page and in the
 * header's activity pill. The check runs on the server and its result waits
 * there, so leaving the page loses nothing: the answer can be given from any
 * page (docs/spec.md, *Synchronization* → *The stored check*).
 *
 * No React and no server code, so the routes, the pages and the tests share it.
 */

interface CheckBase {
  /** Names one run of the check: only that run may write its result. */
  id: string
  /** When the director pressed upload (ISO). */
  startedAt: string
  /** Which pages they chose to send. */
  pages: SyncPages
}

export type SyncCheck =
  /**
   * Waiting for the sync machine (no `takenAt`), or the sync machine is
   * reading the portal (`takenAt`: when it took the check, ISO). While it
   * waits behind another job, the drain stamps `waitSeenAt` now and then.
   */
  | (CheckBase & { state: "checking"; takenAt?: string; waitSeenAt?: string })
  /** The director has to answer before the upload is queued. */
  | (CheckBase & {
      state: "confirm"
      /** Voices the band's portal lacks. */
      voices: ProposedVoice[]
      /** What a re-sync (or an upload of approved pages only) would send. */
      changes: SyncChanges | null
      /** On a first upload, the existing entries it may go into. */
      match: SetMatch | null
    })
  /** The check could not finish, or found nothing it may send. */
  | (CheckBase & { state: "failed"; endedAt: string; error: Pick<IngestError, "code" | "message"> })
  /** A re-sync with nothing new to send. */
  | (CheckBase & { state: "unchanged"; endedAt: string })

/** A check still `checking` this long after the sync machine took it lost that machine (the read's own limit is 120 s). */
export const CHECK_STALE_MS = 3 * 60_000
/**
 * A check no sync machine took for this long was lost (a kick that never
 * arrived). Longer than a boot of the sync machine plus a check before it.
 * Counted from the last `waitSeenAt`, so waiting behind an upload (the drain
 * runs one job at a time) does not count.
 */
export const CHECK_UNTAKEN_MS = 10 * 60_000

const CHECK_STOPPED = { code: "CHECK_STOPPED", message: "Sjekken mot Styreportalen stoppet. Prøv igjen." }

/**
 * A stored check or bulk run that is still `checking`, as it stands at `now`:
 * still running (with `takenAt` when a machine took it), or stopped, with
 * the time it counts as stopped. Shared by the single-set check and the bulk
 * run (bulk-sync-model.ts).
 */
export function readChecking(
  value: Record<string, unknown>,
  startedAt: string,
  now: number,
): { takenAt?: string } | { stoppedAt: string; error: typeof CHECK_STOPPED } {
  const takenAt = typeof value.takenAt === "string" ? value.takenAt : undefined
  const waitSeenAt = typeof value.waitSeenAt === "string" ? value.waitSeenAt : undefined
  const from = takenAt ? Date.parse(takenAt) : Math.max(Date.parse(startedAt), Date.parse(waitSeenAt ?? startedAt) || 0)
  const limit = takenAt ? CHECK_STALE_MS : CHECK_UNTAKEN_MS
  if (now - from < limit) return takenAt ? { takenAt } : {}
  return { stoppedAt: new Date(from + limit).toISOString(), error: CHECK_STOPPED }
}
/** How long an ended check is kept in view: nothing new briefly, a failure for the day. */
export const CHECK_UNCHANGED_SHOWN_MS = 10 * 60_000
export const CHECK_FAILED_SHOWN_MS = 24 * 60 * 60_000

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

/**
 * Read a stored check as it stands at `now`, forgiving shape drift: null for
 * no check or one that ended long ago, and a check that never finished reads
 * as failed.
 */
export function readSyncCheck(value: unknown, now: number): SyncCheck | null {
  if (!isRecord(value) || typeof value.id !== "string" || typeof value.startedAt !== "string") return null
  const base: CheckBase = {
    id: value.id,
    startedAt: value.startedAt,
    pages: value.pages === "approved" ? "approved" : "all",
  }
  const endedAt = typeof value.endedAt === "string" ? value.endedAt : base.startedAt
  switch (value.state) {
    case "checking": {
      const checking = readChecking(value, base.startedAt, now)
      if (!("stoppedAt" in checking)) return { ...base, state: "checking", ...checking }
      return { ...base, state: "failed", endedAt: checking.stoppedAt, error: checking.error }
    }
    case "confirm":
      return {
        ...base,
        state: "confirm",
        voices: Array.isArray(value.voices) ? (value.voices as ProposedVoice[]) : [],
        changes: isRecord(value.changes) ? (value.changes as unknown as SyncChanges) : null,
        match: isRecord(value.match) ? (value.match as unknown as SetMatch) : null,
      }
    case "failed": {
      if (now - Date.parse(endedAt) > CHECK_FAILED_SHOWN_MS) return null
      const error = isRecord(value.error) ? value.error : {}
      return {
        ...base,
        state: "failed",
        endedAt,
        error: {
          code: typeof error.code === "string" ? error.code : undefined,
          message: typeof error.message === "string" ? error.message : undefined,
        },
      }
    }
    case "unchanged":
      if (now - Date.parse(endedAt) > CHECK_UNCHANGED_SHOWN_MS) return null
      return { ...base, state: "unchanged", endedAt }
    default:
      return null
  }
}

/**
 * Whether the stored check holds the set right now: the server is reading the
 * portal, or the director has not answered yet. Such a set is already on its
 * way up, so the home page's bulk upload leaves it out.
 */
export function isSyncCheckOpen(value: unknown, now: number): boolean {
  const state = readSyncCheck(value, now)?.state
  return state === "checking" || state === "confirm"
}

/** What the check read, before anyone decided what it means. */
export interface CheckFindings {
  voices: ProposedVoice[]
  changes: SyncChanges
  match: SetMatch | null
}

export type CheckOutcome =
  /** Nothing may go up: every part is held back for pages nobody approved. */
  | { kind: "nothing-approved"; message: string }
  /** A re-sync with nothing new. */
  | { kind: "unchanged" }
  /** The director decides. `changes` is shown only when it says something. */
  | { kind: "confirm"; voices: ProposedVoice[]; changes: SyncChanges | null; match: SetMatch | null }
  /** Nothing to choose: queue it as a new entry. */
  | { kind: "queue" }

/**
 * What follows from a finished check. `resync`: the set is in the portal
 * already, so only the difference is sent.
 */
export function checkOutcome(found: CheckFindings, resync: boolean): CheckOutcome {
  const held = found.changes.held.length
  const toSend = found.changes.added.length + found.changes.changed.length
  if (toSend === 0 && held > 0) {
    return {
      kind: "nothing-approved",
      message:
        held === 1
          ? "Ingen stemmer å laste opp: 1 stemme holdes tilbake fordi sidene ikke er godkjent."
          : `Ingen stemmer å laste opp: ${held} stemmer holdes tilbake fordi sidene ikke er godkjent.`,
    }
  }
  if (resync && toSend === 0) return { kind: "unchanged" }
  if (resync || held > 0 || found.voices.length > 0 || (found.match && needsEntryChoice(found.match))) {
    return {
      kind: "confirm",
      voices: found.voices,
      changes: resync || held > 0 ? found.changes : null,
      match: found.match,
    }
  }
  return { kind: "queue" }
}
