import type { EntryTargets, IngestError, ProposedVoice, QueueSet, SetMatch, SyncPages } from "./external-sync"
import { needsEntryChoice } from "./external-sync"
import { CHECK_FAILED_SHOWN_MS, readChecking } from "./sync-check-model"
import type { SyncQueueItem } from "./sync-queue-model"

/**
 * A bulk upload to Styreportalen ("Last opp alle godkjente", or the ticked
 * sets) before its sets are in the sync queue, as it is stored for the org
 * (`external_bulk_syncs.run`) and shown on `/notesett` and in the header's
 * activity pill. One check and one question cover every set of the run, so
 * the run is stored by itself and not on a set. The server runs the check
 * and keeps the question, so leaving the page loses nothing
 * (docs/spec.md, *Synchronization* → *The stored bulk run*).
 *
 * No React and no server code, so the routes, the pages and the tests share it.
 */

/** A set of the run, with the title it had when the run started. */
export interface BulkSet {
  id: string
  title: string
}

interface RunBase {
  /** Names one run: only that run may write its result, and an answer names it. */
  id: string
  /** When the director pressed upload (ISO). */
  startedAt: string
  /** Which pages they chose to send. */
  pages: SyncPages
  /** The sets, in upload order. */
  sets: BulkSet[]
}

export type BulkSyncRun =
  /**
   * Waiting for the sync machine (no `takenAt`), or it is reading the portal,
   * once for all the sets (`takenAt`: when it took the run, ISO).
   */
  | (RunBase & { state: "checking"; takenAt?: string })
  /** The director has to answer before the sets are queued. */
  | (RunBase & {
      state: "confirm"
      /** Voices the band's portal lacks, across every set, each once. */
      voices: ProposedVoice[]
      /** For each first upload: the entries to choose between, or the earlier set it follows. */
      matches: SetMatch[]
    })
  /** The check could not finish. */
  | (RunBase & { state: "failed"; endedAt: string; error: Pick<IngestError, "code" | "message"> })

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

/**
 * Read a stored run as it stands at `now`, forgiving shape drift: null for no
 * run or one that failed long ago, and a check that never finished reads as
 * failed (the same limits as a single set's check, sync-check-model.ts).
 */
export function readBulkRun(value: unknown, now: number): BulkSyncRun | null {
  if (!isRecord(value) || typeof value.id !== "string" || typeof value.startedAt !== "string") return null
  const sets = (Array.isArray(value.sets) ? value.sets : []).flatMap((s): BulkSet[] =>
    isRecord(s) && typeof s.id === "string" ? [{ id: s.id, title: typeof s.title === "string" ? s.title : "" }] : [],
  )
  if (sets.length === 0) return null
  const base: RunBase = {
    id: value.id,
    startedAt: value.startedAt,
    pages: value.pages === "approved" ? "approved" : "all",
    sets,
  }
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
        matches: Array.isArray(value.matches) ? (value.matches as SetMatch[]) : [],
      }
    case "failed": {
      const endedAt = typeof value.endedAt === "string" ? value.endedAt : base.startedAt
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
    default:
      return null
  }
}

/** Whether the run still has work or a question open (not failed). */
export function isBulkRunOpen(run: BulkSyncRun | null): run is BulkSyncRun & { state: "checking" | "confirm" } {
  return run?.state === "checking" || run?.state === "confirm"
}

/**
 * Whether the director has to answer before the sets are queued: a voice to
 * create, or an entry to choose for some set. With neither, every set gets a
 * new entry (or follows its `sameAs`) and the server queues them itself.
 */
export function needsBulkAnswer(voices: ProposedVoice[], matches: SetMatch[]): boolean {
  return voices.length > 0 || matches.some(needsEntryChoice)
}

/**
 * The upload queue's input for a run and the director's answer to it. Only
 * what the stored question offered counts: a voice key it proposed, and for a
 * set's entry one of that set's candidates (anything else is a new entry).
 * Which set follows which (`sameAs`) comes from the stored matches, never
 * from the answer.
 */
export function bulkAnswer(
  run: { sets: BulkSet[]; voices: ProposedVoice[]; matches: SetMatch[] },
  keys: string[],
  targets: EntryTargets,
): { sets: QueueSet[]; createVoices: string[] } {
  const offered = new Set(run.voices.map((v) => v.key))
  const matchOf = new Map(run.matches.map((m) => [m.noteSetId, m]))
  return {
    createVoices: [...new Set(keys.filter((k) => offered.has(k)))],
    sets: run.sets.map(({ id }) => {
      const match = matchOf.get(id)
      const chosen = targets[id] ?? null
      const allowed = !!match && !match.sameAs && match.candidates.some((c) => c.externalId === chosen)
      return { noteSetId: id, targetExternalId: allowed ? chosen : null, sameAs: match?.sameAs ?? null }
    }),
  }
}

/**
 * The run as one row of the header's queue (sync-queue-model.ts): its id is
 * the run's, and `bulk` tells the popover it stands for several sets.
 */
export function bulkQueueItem(run: BulkSyncRun): SyncQueueItem {
  const base = {
    id: run.id,
    title: run.sets.length === 1 ? "1 notesett" : `${run.sets.length} notesett`,
    progress: null,
    externalUrl: null,
    leftOut: 0,
    bulk: { sets: run.sets, matches: run.state === "confirm" ? run.matches : [] },
  }
  switch (run.state) {
    case "checking":
      return { ...base, status: "checking", waiting: !run.takenAt, error: null, finishedAt: null }
    case "confirm":
      return {
        ...base,
        status: "confirm",
        error: null,
        finishedAt: null,
        confirm: { pages: run.pages, voices: run.voices, changes: null, match: null },
      }
    case "failed":
      return {
        ...base,
        status: "failed",
        error: { ...run.error, sessionExpired: run.error.code === "SESSION_EXPIRED" },
        finishedAt: run.endedAt,
      }
  }
}
