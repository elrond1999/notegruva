import type { SyncProgressState } from "./sync-steps"
import { nudgeSyncQueue } from "./sync-queue-model"
import type { PartChangeWhy, SyncPages } from "@/lib/external/types"
import type { SyncCheck } from "./sync-check-model"
import type { BulkSyncRun } from "./bulk-sync-model"

export type { SyncPages }

/**
 * Browser-side calls for the Styreportalen sync, shared by the sync on a set's
 * own page (notesett/[id]/_components/use-external-ingest.ts) and the bulk
 * upload of every approved set on the home page
 * (notesett/_components/use-bulk-sync.ts). Each call owns one request and
 * reports back; the hooks own the phases and the UI state.
 *
 * The browser logs in and confirms. Every check and every upload run on the
 * server, so the page only follows them and may be closed: a single set's
 * check is stored on the set (`startSyncCheck`, followed with
 * `fetchSyncStatus`), a bulk upload's check is stored for the org
 * (`startBulkCheck`, followed with `fetchBulkRun`), and the uploads are in
 * the sync queue (lib/external/sync-check.ts, bulk-sync.ts, sync-queue.ts).
 */

export interface IngestError {
  code?: string
  message?: string
  sessionExpired?: boolean
  /** The sync stopped in the upload loop; earlier parts may be in the portal. */
  stoppedAt?: SyncStoppedAt
}

/** Where a failed sync stopped (lib/external/sync-queue.ts). */
export interface SyncStoppedAt {
  /** The part it was sending: `"cover"` or the voice key. */
  voice: string
  /** Its place in the run, 1-based, of `total`. */
  index: number
  total: number
  /** Parts this run uploaded before it stopped. */
  sent: number
}

/**
 * How far a failed sync got, in the director's words: which part it stopped
 * at and how many files it had uploaded by then. Null when it stopped before
 * the upload started.
 */
export function stoppedAtSummary(at: SyncStoppedAt | undefined): string | null {
  if (!at) return null
  const voice = at.voice === "cover" ? "forsiden" : at.voice === "score" ? "partituret" : at.voice
  if (at.sent === 0) return `Stoppet ved ${voice} (fil ${at.index} av ${at.total})`
  return `${at.sent} av ${at.total} filer ble lastet opp før den stoppet ved ${voice}`
}

export interface IngestProgress {
  step: string
  fileIndex?: number
  total?: number
}

/** A voice the band's portal lacks, offered for creation (lib/external/styreportalen/voice-plan.ts). */
export interface ProposedVoice {
  key: string
  name: string
  gruppe: string
}

/** A part the last sync left out or could not finish (lib/external/types.ts `IngestWarning`). */
export interface IngestWarning {
  kind:
    | "missing-voice"
    | "create-failed"
    | "old-file-kept"
    | "kept-existing"
    | "not-approved"
    | "pages-left-out"
  voice: string
  message: string
}

/**
 * What a re-sync would send, by voice key (lib/external/styreportalen/
 * notefil-plan.ts `SyncChanges`): parts not uploaded before, parts whose
 * pages changed, how many are left alone, and (only when the director chose
 * approved pages) the parts held back and the parts sent without the pages
 * nobody approved.
 */
export interface SyncChanges {
  added: string[]
  changed: string[]
  unchanged: number
  held: string[]
  /** The held parts the entry already has a file of ours for (it stays). */
  heldInArchive?: string[]
  /** Part key → pages sent and pages in the voice, for a part sent without
   *  its pages nobody approved. */
  trimmed?: Record<string, { sent: number; total: number }>
  /** Part key → the band's own voice name, when the check read the voice list. */
  names?: Record<string, string>
  /** Changed part key → what is different in it. Absent on a check stored
   *  before 2026-12-15. */
  why?: Record<string, PartChangeWhy>
}

/** An existing archive entry a first upload can go into (lib/external/styreportalen/entry-match.ts). */
export interface ArchiveEntry {
  externalId: string
  title: string
  arranger: string | null
  archiveNumber: string | null
  fileCount: number | null
  noteSetId: string | null
}

/**
 * For one set's first upload: the entries the director chooses between
 * (nothing is added to an entry without asking), or the earlier set in the
 * same run whose entry it follows (`sameAs`). `suggested` is the choice shown
 * as selected: a candidate's `externalId`, or null for a new entry.
 */
export interface SetMatch {
  noteSetId: string
  candidates: ArchiveEntry[]
  suggested: string | null
  sameAs: string | null
}

/** Whether the director has to choose an entry for this set. */
export function needsEntryChoice(match: SetMatch): boolean {
  return !match.sameAs && match.candidates.length > 0
}

/** Where each set's first upload goes: an existing entry's id, or null for a new one. */
export type EntryTargets = Record<string, string | null>

export type LoginResult = { ok: true; capturedAt: string | null } | { ok: false; message: string }

/**
 * Sign in to Styreportalen with email + password (`POST
 * /api/external/login/password`): the server fills the portal's form in a
 * headless browser and keeps the session. With `remember` the server also
 * saves the email and password (WorkOS Vault) to sign in again by itself.
 */
export async function loginWithPassword(
  email: string,
  password: string,
  remember: boolean,
  signal: AbortSignal,
): Promise<LoginResult> {
  const res = await fetch("/api/external/login/password", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, remember }),
    signal,
  })
  const body = (await res.json().catch(() => ({}))) as { capturedAt?: string; error?: string }
  if (!res.ok) return { ok: false, message: body.error ?? `HTTP ${res.status}` }
  return { ok: true, capturedAt: body.capturedAt ?? null }
}

/**
 * Wait for the login form (`PortalLogin`) to finish. `register` hands the
 * caller the function the form's `onDone` calls. A cancelled run resolves
 * as a failure, so the caller can check `signal.aborted` and step back.
 */
export function waitForLogin(
  signal: AbortSignal,
  register: (done: (result: LoginResult) => void) => void,
): Promise<LoginResult> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve({ ok: false, message: "Avbrutt" })
    signal.addEventListener("abort", () => resolve({ ok: false, message: "Avbrutt" }), { once: true })
    register(resolve)
  })
}

/**
 * Start the stored check before one set's upload (`POST
 * /api/ingest/external/check`). Returns at once: the server runs the check
 * and keeps the result on the set, so it is there after the page is left.
 * Follow it with {@link fetchSyncStatus}.
 */
export async function startSyncCheck(
  noteSetId: string,
  pages: SyncPages,
): Promise<{ ok: true } | { ok: false; error: IngestError }> {
  try {
    const res = await fetch("/api/ingest/external/check", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ noteSetId, pages }),
    })
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string; code?: string }
      return { ok: false, error: { code: body.code, message: body.error ?? `HTTP ${res.status}` } }
    }
  } catch (err) {
    return { ok: false, error: { message: err instanceof Error ? err.message : "Ukjent feil" } }
  }
  // The header's pill shows the check now, not at its next poll.
  nudgeSyncQueue()
  return { ok: true }
}

/** One set for the upload queue. */
export interface QueueSet {
  noteSetId: string
  /** On a first upload, the existing entry to add to (null: a new one). */
  targetExternalId: string | null
  /** In a bulk upload, an earlier set with the same title whose entry this one follows. */
  sameAs?: string | null
}

/** A set the server would not queue, and why. */
export interface QueueRejection {
  noteSetId: string
  code: string
  error: string
}

export type QueueResult =
  | { ok: true; queued: string[]; rejected: QueueRejection[] }
  | { ok: false; error: IngestError }

/**
 * Queue sets for upload (`POST /api/ingest/external`), in order, creating the
 * voices in `createVoices` first as each needs them, sending the parts
 * `pages` allows. Returns at once: the
 * server runs the upload whether or not this page stays open.
 */
export async function queueSync(
  sets: QueueSet[],
  createVoices: string[],
  pages: SyncPages = "all",
): Promise<QueueResult> {
  const res = await fetch("/api/ingest/external", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sets, createVoices, pages }),
  })
  const body = (await res.json().catch(() => ({}))) as {
    queued?: string[]
    rejected?: QueueRejection[]
    error?: string
    code?: string
  }
  if (!res.ok) {
    return { ok: false, error: { code: body.code, message: body.error ?? `HTTP ${res.status}` } }
  }
  // The header's queue pill shows the new sets now, not at its next poll.
  nudgeSyncQueue()
  return { ok: true, queued: body.queued ?? [], rejected: body.rejected ?? [] }
}

export type BulkStartResult =
  /** `rejected`: sets left out because they could not be uploaded anyway. */
  | { ok: true; run: BulkSyncRun; rejected: QueueRejection[] }
  /** `run`: the org already has an open bulk upload, which is this one. */
  | { ok: false; error: IngestError; run: BulkSyncRun | null }

/**
 * Start a stored bulk upload over `noteSetIds`, in order (`POST
 * /api/ingest/external/bulk`). Returns at once: the server checks every set
 * together and keeps the result, so it is there after the page is left.
 * Follow it with {@link fetchBulkRun}.
 */
export async function startBulkCheck(noteSetIds: string[], pages: SyncPages): Promise<BulkStartResult> {
  try {
    const res = await fetch("/api/ingest/external/bulk", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ noteSetIds, pages }),
    })
    const body = (await res.json().catch(() => ({}))) as {
      run?: BulkSyncRun | null
      rejected?: QueueRejection[]
      error?: string
      code?: string
    }
    if (!res.ok || !body.run) {
      return {
        ok: false,
        error: { code: body.code, message: body.error ?? `HTTP ${res.status}` },
        run: res.ok ? null : (body.run ?? null),
      }
    }
    // The header's pill shows the check now, not at its next poll.
    nudgeSyncQueue()
    return { ok: true, run: body.run, rejected: body.rejected ?? [] }
  } catch (err) {
    return { ok: false, error: { message: err instanceof Error ? err.message : "Ukjent feil" }, run: null }
  }
}

/**
 * The org's stored bulk upload (`GET /api/ingest/external/bulk`): `run` is
 * null when there is none (its sets are queued, or it was cancelled). Null
 * when the server could not say.
 */
export async function fetchBulkRun(): Promise<{ run: BulkSyncRun | null } | null> {
  try {
    const res = await fetch("/api/ingest/external/bulk")
    if (!res.ok) return null
    const body = (await res.json()) as { run?: BulkSyncRun | null }
    return { run: body.run ?? null }
  } catch {
    return null
  }
}

export type BulkAnswerResult =
  | { ok: true; queued: string[]; rejected: QueueRejection[] }
  /** `gone`: the run no longer waits, someone answered or cancelled it meanwhile. */
  | { ok: false; gone: boolean; error: IngestError }

/**
 * Answer a bulk upload that waits for one (`POST
 * /api/ingest/external/bulk/confirm`): create the voices in `createVoices`
 * and put each set in the entry `targets` names. The server queues every set
 * of the run and returns at once.
 */
export async function answerBulkRun(
  runId: string,
  createVoices: string[],
  targets: EntryTargets,
): Promise<BulkAnswerResult> {
  try {
    const res = await fetch("/api/ingest/external/bulk/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ runId, createVoices, targets }),
    })
    const body = (await res.json().catch(() => ({}))) as {
      queued?: string[]
      rejected?: QueueRejection[]
      error?: string
      code?: string
    }
    nudgeSyncQueue()
    if (!res.ok) {
      return {
        ok: false,
        gone: body.code === "GONE",
        error: { code: body.code, message: body.error ?? `HTTP ${res.status}` },
      }
    }
    return { ok: true, queued: body.queued ?? [], rejected: body.rejected ?? [] }
  } catch (err) {
    return { ok: false, gone: false, error: { message: err instanceof Error ? err.message : "Ukjent feil" } }
  }
}

/**
 * Drop a stored bulk upload (`DELETE /api/ingest/external/bulk`): cancel its
 * check or its question, or clear a failure. Best-effort.
 */
export async function cancelBulkRun(runId: string): Promise<void> {
  try {
    await fetch(`/api/ingest/external/bulk?runId=${encodeURIComponent(runId)}`, { method: "DELETE" })
  } catch {
    // best-effort
  }
  nudgeSyncQueue()
}

export type SyncState = "idle" | "queued" | "running" | "failed" | "done"

/** One set's upload as the server reports it (`GET /api/ingest/external/status`). */
export interface SyncStatus {
  id: string
  status: SyncState
  /** While running: how far it is. */
  progress: SyncProgressState | null
  /** When failed. */
  error: IngestError | null
  warnings: IngestWarning[]
  externalId: string | null
  externalUrl: string | null
  externalIngestedAt: string | null
  /** The stored check before the upload, while the set is not queued yet. */
  check?: SyncCheck | null
}

/** Whether the server still has work to do for this set. */
export function isSyncActive(state: SyncState): boolean {
  return state === "queued" || state === "running"
}

/** Where each set's upload stands, or null when the server could not say. */
export async function fetchSyncStatus(ids: string[]): Promise<SyncStatus[] | null> {
  try {
    const res = await fetch(`/api/ingest/external/status?ids=${ids.map(encodeURIComponent).join(",")}`)
    if (!res.ok) return null
    const body = (await res.json()) as { sets?: SyncStatus[] }
    return body.sets ?? null
  } catch {
    return null
  }
}

/** How often a page asks how a queued upload is going. */
export const SYNC_POLL_MS = 2_000

/**
 * Stop uploads (`POST /api/ingest/external/cancel`): queued sets leave the
 * queue, a running one stops at its next heartbeat, and a stored check
 * (running or waiting for an answer) is dropped. Best-effort.
 */
export async function cancelSync(noteSetIds: string[]): Promise<void> {
  try {
    await fetch("/api/ingest/external/cancel", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ noteSetIds }),
    })
  } catch {
    // best-effort
  }
  // The header's pill drops the set now, not at its next poll (which is slow
  // while a set only waits for an answer).
  nudgeSyncQueue()
}

/** The director's words for a sync step the server reports. */
export function labelForStep(step: string): string {
  switch (step) {
    case "starting":
      return "Starter"
    case "rehydrate":
      return "Verifiserer pålogging"
    case "create-voices":
      return "Oppretter stemmer"
    case "create-entry":
      return "Oppretter oppføring"
    case "read-entry":
      return "Sjekker hva oppføringen har fra før"
    case "upload":
      return "Laster opp filer"
    case "assign-voices":
      return "Tildeler stemmer"
    case "delete-old":
      return "Sletter gammel versjon"
    case "read-back":
      return "Henter URL"
    default:
      return step
  }
}
