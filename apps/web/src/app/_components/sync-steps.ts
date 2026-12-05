import type { IngestProgress } from "./external-sync"

/**
 * The steps of one Styreportalen upload as the director sees them, built
 * from the `step` events the sync reports (lib/external/styreportalen/
 * portal-sink.ts `runIngestFlow`). The server folds them into a
 * `SyncProgressState` as the sync runs and stores it on the set
 * (lib/external/sync-queue.ts); the pages read it back to draw the rows. Several server steps fold into one row:
 * each voice's upload, voice assignment and old-file delete are all
 * "Laster opp stemmer".
 */

export type SyncStepKey =
  | "connect"
  | "create-voices"
  | "create-entry"
  | "read-entry"
  | "files"
  | "read-back"

export type SyncStepState = "pending" | "active" | "done"

export interface SyncStepRow {
  key: SyncStepKey
  label: string
  state: SyncStepState
  /** A count or sub-step under the label, e.g. "3 av 7". */
  detail: string | null
}

/** What the client knows before the upload starts. */
export interface SyncPlan {
  /** Voices the director chose to create first. */
  createVoices: number
  /** No entry to add to yet: the server makes one. */
  newEntry: boolean
}

/** What the stream has said so far. */
export interface SyncTrail {
  current: IngestProgress | null
  seen: SyncStepKey[]
  /** The last file count the server reported, kept after the files are done. */
  fileTotal: number | null
}

export const EMPTY_TRAIL: SyncTrail = { current: null, seen: [], fileTotal: null }

/** A running sync as the server stores it (`note_sets.external_ingest_progress`). */
export interface SyncProgressState {
  plan: SyncPlan
  trail: SyncTrail
}

const ORDER: SyncStepKey[] = [
  "connect",
  "create-voices",
  "create-entry",
  "read-entry",
  "files",
  "read-back",
]

/** The row a server step belongs to; null for a step we don't know. */
export function rowForStep(step: string): SyncStepKey | null {
  switch (step) {
    case "starting":
    case "rehydrate":
      return "connect"
    case "create-voices":
    case "create-entry":
    case "read-entry":
    case "read-back":
      return step
    case "upload":
    case "assign-voices":
    case "delete-old":
      return "files"
    default:
      return null
  }
}

/** Add one progress event to the trail. */
export function trackProgress(trail: SyncTrail, progress: IngestProgress): SyncTrail {
  const key = rowForStep(progress.step)
  return {
    current: progress,
    seen: key && !trail.seen.includes(key) ? [...trail.seen, key] : trail.seen,
    fileTotal: progress.total ?? trail.fileTotal,
  }
}

// How much of the bar each row takes. The files are most of the wait.
const WEIGHT: Record<SyncStepKey, number> = {
  connect: 1,
  "create-voices": 1,
  "create-entry": 1,
  "read-entry": 1,
  files: 8,
  "read-back": 0.5,
}

// How far into one voice each of its server steps is.
const FILE_SUBSTEP: Record<string, number> = {
  upload: 0.1,
  "assign-voices": 0.5,
  "delete-old": 0.85,
}

const FILE_SUBSTEP_LABEL: Record<string, string> = {
  "assign-voices": "tildeler stemme",
  "delete-old": "sletter gammel versjon",
}

/** The rows to show, top to bottom, and how far along the whole upload is (0 to 100). */
export function syncSteps(plan: SyncPlan, trail: SyncTrail): { rows: SyncStepRow[]; percent: number } {
  const keys = ORDER.filter((key) => {
    // The server can do a step the plan did not expect (an entry deleted in
    // the portal is made again), so a step it reports always gets a row.
    if (trail.seen.includes(key)) return true
    if (key === "create-voices") return plan.createVoices > 0
    if (key === "create-entry") return plan.newEntry
    // Only some re-syncs read the entry first; show it once it happens.
    if (key === "read-entry") return false
    return true
  })
  const step = trail.current?.step ?? "starting"
  const currentKey = rowForStep(step) ?? trail.seen[trail.seen.length - 1] ?? "connect"
  const currentIndex = keys.indexOf(currentKey)

  const rows = keys.map((key, i): SyncStepRow => {
    const state: SyncStepState = i < currentIndex ? "done" : i === currentIndex ? "active" : "pending"
    return { key, label: labelFor(key, plan), state, detail: detailFor(key, state, step, trail) }
  })

  const total = keys.reduce((sum, key) => sum + WEIGHT[key], 0)
  let done = 0
  for (const [i, key] of keys.entries()) {
    if (i < currentIndex) done += WEIGHT[key]
    else if (i === currentIndex) done += WEIGHT[key] * activeFraction(key, step, trail)
  }
  return { rows, percent: Math.round((done / total) * 100) }
}

function labelFor(key: SyncStepKey, plan: SyncPlan): string {
  switch (key) {
    case "connect":
      return "Kobler til Styreportalen"
    case "create-voices":
      return plan.createVoices === 1 ? "Oppretter 1 stemme" : `Oppretter ${plan.createVoices} stemmer`
    case "create-entry":
      return "Oppretter oppføring"
    case "read-entry":
      return "Sjekker hva oppføringen har fra før"
    case "files":
      return "Laster opp stemmer"
    case "read-back":
      return "Henter lenken"
  }
}

function detailFor(key: SyncStepKey, state: SyncStepState, step: string, trail: SyncTrail): string | null {
  if (key !== "files" || state === "pending" || !trail.fileTotal) return null
  if (state === "done") return `${trail.fileTotal} av ${trail.fileTotal}`
  const index = trail.current?.fileIndex ?? 0
  const sub = FILE_SUBSTEP_LABEL[step]
  return `${index} av ${trail.fileTotal}${sub ? `, ${sub}` : ""}`
}

function activeFraction(key: SyncStepKey, step: string, trail: SyncTrail): number {
  if (key !== "files") return 0.3
  const index = trail.current?.fileIndex
  if (!index || !trail.fileTotal) return 0
  return (index - 1 + (FILE_SUBSTEP[step] ?? 0)) / trail.fileTotal
}
