/**
 * The server-side queue for Styreportalen syncs, so an upload goes on after
 * the director closes the page (docs/spec.md, *Synchronization* → *Sync
 * queue*).
 *
 * The director's browser does the parts that need them (login, the voice and
 * entry check, the confirmation) and then queues the set with what they
 * confirmed (`SyncRequest`). On Fly the `sync` machine takes the oldest
 * queued set and runs it with the same `BrowserSink` as before (or the local
 * fake, `fake-portal.ts`), so the
 * Chromium never slows the web machine that serves pages:
 *
 * - **One at a time per org.** The portal login is shared, so an org's sets
 *   run one after another, in the order they were queued.
 * - **The sync machine wakes on a kick and stops itself.** Other machines
 *   forward a kick to it over flycast (`SYNC_URL`), which makes Fly start it.
 *   It stays up while it has work and exits once the queue has been empty
 *   for `idleExitMs()`, so no open request has to keep it alive.
 * - **A dead run is taken again.** The run writes a heartbeat; a `running` set
 *   whose heartbeat is older than `STALE_SECONDS` lost its machine, and the
 *   next claim picks it up. That is safe because the sink saves the entry and
 *   each uploaded part as it goes, so the new run carries on where the old one
 *   stopped. Anything that may find such a set kicks the queue: boot, a new
 *   upload, and the pages that poll a sync's progress.
 * - **A hung run is failed.** The heartbeat only says the machine is alive. A
 *   run that reports no step for `stallMs()` is stopped and fails as `STALLED`.
 * - **Cancel is a status change.** "Avbryt" puts the set back to `idle`; the
 *   heartbeat sees the run no longer owns the set and aborts it.
 */
import { cleanCreditNames } from "@notegruva/core/credit-names"
import { randomUUID } from "node:crypto"
import { and, asc, eq, gt, inArray, isNotNull, or, sql } from "drizzle-orm"
import { db, rowsOf } from "@/db/index"
import { noteSets } from "@/db/schema"
import {
  EMPTY_TRAIL,
  trackProgress,
  type SyncProgressState,
} from "@/app/_components/sync-steps"
import type { IngestError, IngestWarning, SyncStoppedAt } from "@/app/_components/external-sync"
import type { SyncQueueItem } from "@/app/_components/sync-queue-model"
import { CHECK_STALE_MS, CHECK_UNTAKEN_MS, readSyncCheck, type SyncCheck } from "@/app/_components/sync-check-model"
import { logger } from "@/lib/log"
import { recordExternalSync, SyncStepClock, type ExternalSyncOutcome } from "@/lib/metrics/external"
import { countPendingImageEdits } from "@/lib/image-edits"
import { refreshVoiceSummary, voiceSummaryOf } from "@/lib/voice-summary"
import { portalSink } from "./browser-sink"
import {
  ExternalIngestError,
  IngestAbortedError,
  SessionExpiredError,
  SyncStalledError,
} from "./errors"
import { hasPartToSend, loadIngestFiles } from "./ingest-files"
import { isShuttingDown } from "../shutdown"
import { acquire, JOB_BROWSER } from "./mutex"
import { voicesComplete } from "./styreportalen/complete-flag"
import { partsSentSince, readExternalParts } from "./styreportalen/notefil-plan"
import { readSyncPages, type IngestPayload, type IngestProgress, type SyncPages } from "./types"
import { readVoiceNames } from "@/lib/voice-names"

const log = logger("sync-queue")
/** A failed sync's alert goes to the same area as the sink's step trail. */
const syncLog = logger("external-sync")

const PORTAL = "styreportalen"

/** How often a run writes its heartbeat (and checks it was not cancelled). */
const HEARTBEAT_MS = 10_000
/** A `running` set with no heartbeat for this long lost its machine. */
export const STALE_SECONDS = 60
/** At most one progress write per this many ms; the last one always lands. */
const PROGRESS_WRITE_MS = 1_000
/** A kick that finds nothing to do waits this long before it looks again. */
const IDLE_KICK_MS = 10_000
/**
 * The sync machine stops itself once the queue has been empty this long
 * (`SYNC_IDLE_EXIT_MS` overrides it).
 */
function idleExitMs(): number {
  return Number(process.env.SYNC_IDLE_EXIT_MS) || 2 * 60_000
}

/**
 * A run that reports no step for this long hangs and is failed
 * (`SYNC_STALL_MS` overrides it). The heartbeat can't tell: it is a timer of
 * its own and ticks on while the sink waits on a call that never returns. The
 * longest single step seen in a sync that worked is under 4 min (`read-back`
 * on a slow portal), and every wait inside a step has its own shorter limit.
 */
function stallMs(): number {
  return Number(process.env.SYNC_STALL_MS) || 6 * 60_000
}
/**
 * Storing a failed sync's debug bundle gets this many times `stallMs()`: it
 * reports no step, and took 3.6 min after a 15 min sync (the trace grows with
 * the sync). Cut short, the set would say `STALLED` instead of what broke.
 */
const CAPTURE_STALL_FACTOR = 3

/** The route a forwarded kick reaches on the sync machine. */
export const SYNC_KICK_PATH = "/api/external/sync/kick"

// Any key: it serialises the claim across machines (see `claimNextSync`).
const CLAIM_LOCK = 0x5359_4e43 // "SYNC"

/** What the director confirmed for one set (`note_sets.external_sync_request`). */
export interface SyncRequest {
  /** Voice keys to create in the portal first (the whole confirmed list). */
  createVoices: string[]
  /** On a first upload, the existing entry to add to (null: a new one). */
  targetExternalId: string | null
  /**
   * In a bulk upload, an earlier set with the same title: this set goes into
   * the entry that one ends up in.
   */
  sameAs: string | null
  /**
   * Which pages to send. A request stored before this existed reads as
   * `all`, which is what every sync did until then.
   */
  pages: SyncPages
}

/** Read a stored request, forgiving shape drift. */
export function readSyncRequest(value: unknown): SyncRequest {
  const v = (value ?? {}) as Partial<Record<keyof SyncRequest, unknown>>
  return {
    createVoices: Array.isArray(v.createVoices)
      ? v.createVoices.filter((k): k is string => typeof k === "string")
      : [],
    targetExternalId: typeof v.targetExternalId === "string" ? v.targetExternalId : null,
    sameAs: typeof v.sameAs === "string" ? v.sameAs : null,
    pages: readSyncPages(v.pages),
  }
}

export interface SyncBlocker {
  code: "NOT_READY" | "MISSING_TITLE"
  error: string
}

/**
 * Why a set may not be synced now, or null. Checked when it is queued and
 * again when a server takes it, since the set can change in between.
 */
export async function syncBlocker(set: {
  id: string
  pipelineStatus: string
  title: string | null
  reviewReason: string | null
}): Promise<SyncBlocker | null> {
  if (set.pipelineStatus !== "done") {
    return { code: "NOT_READY", error: "Note set pipeline must be done before ingest" }
  }
  if (!set.title?.trim()) {
    return { code: "MISSING_TITLE", error: "Note set must have a title before ingest" }
  }
  // Pages edited by hand since the last analysis (lib/image-edits.ts): the
  // voices were worked out from the old images.
  if ((await countPendingImageEdits(set.id)) > 0) {
    return { code: "NOT_READY", error: "Note set must be re-analysed after image edits before ingest" }
  }
  // A review decision is open (*Trenger tilsyn*): the director has not said
  // yet where the pages belong. There is no sign-off on the set itself: the
  // page verdicts decide what goes up (docs/use-cases.md, *Workflow* → *5*).
  if (set.reviewReason) {
    return { code: "NOT_READY", error: "Note set has an open review decision" }
  }
  return null
}

/**
 * Put sets in the queue, in the order given. A set already queued or running
 * is left as it is. Returns the ids that were queued.
 */
export async function queueSyncs(
  orgId: string,
  items: ReadonlyArray<{ noteSetId: string; request: SyncRequest }>,
): Promise<string[]> {
  const queued: string[] = []
  const base = Date.now()
  for (const [i, { noteSetId, request }] of items.entries()) {
    const rows = await db
      .update(noteSets)
      .set({
        externalIngestStatus: "queued",
        externalSyncRequest: request,
        // The check that led here is answered.
        externalSyncCheck: null,
        // A millisecond apart, so the queue keeps the given order.
        externalIngestQueuedAt: new Date(base + i),
        externalIngestRunId: null,
        externalIngestHeartbeatAt: null,
        externalIngestProgress: null,
        externalIngestError: null,
        externalIngestWarnings: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(noteSets.id, noteSetId),
          eq(noteSets.orgId, orgId),
          sql`${noteSets.externalIngestStatus} NOT IN ('queued', 'running')`,
        ),
      )
      .returning({ id: noteSets.id })
    if (rows.length > 0) queued.push(noteSetId)
  }
  return queued
}

/** A set that was not queued, and why. */
export interface QueueRejection {
  noteSetId: string
  code: string
  error: string
}

/**
 * Why this set may not be uploaded now with these pages, or null: the set is
 * not the org's, something blocks it (`syncBlocker`), or only approved pages
 * were asked for and no part has any.
 */
export async function syncRejection(
  noteSetId: string,
  row: NoteSetRow | undefined,
  pages: SyncPages,
): Promise<QueueRejection | null> {
  if (!row) return { noteSetId, code: "NOT_FOUND", error: "Note set not found" }
  const blocker = await syncBlocker(row)
  if (blocker) return { noteSetId, ...blocker }
  if (pages === "approved" && !(await hasPartToSend(noteSetId, pages))) {
    return { noteSetId, code: "NOTHING_APPROVED", error: "Ingen sider er godkjent" }
  }
  return null
}

/**
 * Check each set and queue the ones that may be uploaded, in the order
 * given, then kick the queue. `createVoices` is the whole confirmed key
 * list: the sink creates only the keys a set needs and the portal still
 * lacks. A set already queued or running is rejected as `BUSY`.
 */
export async function queueCheckedSyncs(
  orgId: string,
  sets: ReadonlyArray<{ noteSetId: string; targetExternalId: string | null; sameAs?: string | null }>,
  createVoices: string[],
  pages: SyncPages,
): Promise<{ queued: string[]; rejected: QueueRejection[] }> {
  const rows =
    sets.length === 0
      ? []
      : await db.query.noteSets.findMany({
          where: and(
            inArray(
              noteSets.id,
              sets.map((s) => s.noteSetId),
            ),
            eq(noteSets.orgId, orgId),
          ),
        })
  const byId = new Map(rows.map((r) => [r.id, r]))

  const rejected: QueueRejection[] = []
  const accepted: Array<{ noteSetId: string; request: SyncRequest }> = []
  for (const set of sets) {
    const rejection = await syncRejection(set.noteSetId, byId.get(set.noteSetId), pages)
    if (rejection) {
      rejected.push(rejection)
      continue
    }
    accepted.push({
      noteSetId: set.noteSetId,
      request: {
        createVoices,
        targetExternalId: set.targetExternalId,
        // Only a set earlier in this same upload can lead.
        sameAs: set.sameAs && accepted.some((a) => a.noteSetId === set.sameAs) ? set.sameAs : null,
        pages,
      },
    })
  }

  const queued = await queueSyncs(orgId, accepted)
  for (const { noteSetId } of accepted) {
    if (!queued.includes(noteSetId)) {
      rejected.push({ noteSetId, code: "BUSY", error: "The note set is already being uploaded" })
    }
  }
  if (queued.length > 0) kickSyncQueue({ force: true })
  return { queued, rejected }
}

/**
 * Take sets out of the queue, or stop their running sync: back to `idle`. A
 * run on any machine notices at its next heartbeat and aborts. A set still at
 * the check before its upload loses the check and keeps its status.
 */
export async function cancelSyncs(orgId: string, noteSetIds: string[]): Promise<void> {
  if (noteSetIds.length === 0) return
  await db
    .update(noteSets)
    .set({
      externalIngestStatus: "idle",
      externalIngestRunId: null,
      externalIngestHeartbeatAt: null,
      externalIngestProgress: null,
      externalIngestError: null,
      externalIngestWarnings: null,
      updatedAt: new Date(),
    })
    .where(
      and(
        inArray(noteSets.id, noteSetIds),
        eq(noteSets.orgId, orgId),
        // `done`/`failed` keep their result; a stuck `running` from before the
        // queue (no run id) is reset too.
        sql`${noteSets.externalIngestStatus} IN ('queued', 'running')`,
      ),
    )
  // A check that runs or waits for an answer is dropped too (sync-check.ts):
  // its run finds the check gone and writes nothing.
  await db
    .update(noteSets)
    .set({ externalSyncCheck: null })
    .where(
      and(
        inArray(noteSets.id, noteSetIds),
        eq(noteSets.orgId, orgId),
        isNotNull(noteSets.externalSyncCheck),
      ),
    )
}

/** A set this run now owns. */
export interface ClaimedSync {
  noteSetId: string
  orgId: string
}

/**
 * Take the next set to sync, or null. A queued set, or a `running` one whose
 * run died (stale heartbeat), oldest first, from an org that has no live run.
 * The advisory lock makes claims one at a time across machines, so two
 * machines can't each start a set of the same org; the lock ends with the
 * transaction.
 */
export async function claimNextSync(runId: string): Promise<ClaimedSync | null> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${CLAIM_LOCK})`)
    const result = await tx.execute(sql`
      UPDATE note_sets
      SET external_ingest_status = 'running',
          external_ingest_run_id = ${runId},
          external_ingest_heartbeat_at = now(),
          updated_at = now()
      WHERE id = (
        SELECT n.id FROM note_sets n
        WHERE (
          n.external_ingest_status = 'queued'
          OR (
            n.external_ingest_status = 'running'
            AND n.external_ingest_run_id IS NOT NULL
            AND n.external_ingest_heartbeat_at < now() - make_interval(secs => ${STALE_SECONDS})
          )
        )
        AND NOT EXISTS (
          SELECT 1 FROM note_sets o
          WHERE o.org_id = n.org_id
            AND o.id <> n.id
            AND o.external_ingest_status = 'running'
            AND o.external_ingest_heartbeat_at >= now() - make_interval(secs => ${STALE_SECONDS})
        )
        ORDER BY n.external_ingest_queued_at ASC NULLS FIRST
        LIMIT 1
      )
      RETURNING id, org_id`)
    const row = rowsOf<{ id: string; org_id: string }>(result)[0]
    return row ? { noteSetId: row.id, orgId: row.org_id } : null
  })
}

/** Whether there is any set the queue would take: queued, or running with a dead run. */
async function hasClaimableSync(): Promise<boolean> {
  const result = await db.execute(sql`
    SELECT 1 FROM note_sets
    WHERE external_ingest_status = 'queued'
       OR (
         external_ingest_status = 'running'
         AND external_ingest_run_id IS NOT NULL
         AND external_ingest_heartbeat_at < now() - make_interval(secs => ${STALE_SECONDS})
       )
    LIMIT 1`)
  return rowsOf(result).length > 0
}

/**
 * SQL for when a check not taken yet last counted as alive (ISO text): when
 * the drain last saw it wait behind a job (`waitSeenAt`, check-queue.ts),
 * else when it was started. As `readChecking` reads it.
 */
export function waitedFrom(col: string) {
  const c = sql.raw(col)
  return sql`coalesce(${c}->>'waitSeenAt', ${c}->>'startedAt')`
}

/**
 * SQL that is true while some check before an upload is open for a machine
 * to see to (check-queue.ts): not taken and not lost yet, or taken and not
 * stale yet. ISO times in UTC sort as text.
 */
function openCheckSql(now = Date.now()) {
  const untaken = new Date(now - CHECK_UNTAKEN_MS).toISOString()
  const taken = new Date(now - CHECK_STALE_MS).toISOString()
  const open = (col: string) => {
    const c = sql.raw(col)
    return sql`(
      ${c}->>'state' = 'checking'
      AND (
        (${c}->>'takenAt' IS NULL AND ${waitedFrom(col)} > ${untaken})
        OR ${c}->>'takenAt' > ${taken}
      )
    )`
  }
  return sql`(
    EXISTS (SELECT 1 FROM note_sets WHERE ${open("external_sync_check")})
    OR EXISTS (SELECT 1 FROM external_bulk_syncs WHERE ${open("run")})
  )`
}

/**
 * Whether there is work the sync machine must see to: a set queued or
 * running, live or not, or an open check before an upload.
 */
async function hasPendingSync(): Promise<boolean> {
  const result = await db.execute(sql`
    SELECT 1 WHERE EXISTS (
      SELECT 1 FROM note_sets
      WHERE external_ingest_status = 'queued'
         OR (external_ingest_status = 'running' AND external_ingest_run_id IS NOT NULL)
    ) OR ${openCheckSql()}`)
  return rowsOf(result).length > 0
}

const STATE_KEY = Symbol.for("@notegruva/web#syncQueue")
type QueueState = {
  draining: boolean
  /** A forced kick came while the drain ran: it may have looked already, so look again after. */
  again: boolean
  lastIdleKick: number
  lastForward: number
  recheck: ReturnType<typeof setTimeout> | null
  idleExit: ReturnType<typeof setTimeout> | null
}
type GlobalWithQueue = { [STATE_KEY]?: QueueState }

// On `globalThis`: the boot hook and the routes load separate copies of this
// module, and there must be one drain per process.
function queueState(): QueueState {
  const g = globalThis as GlobalWithQueue
  g[STATE_KEY] ??= {
    draining: false,
    again: false,
    lastIdleKick: 0,
    lastForward: 0,
    recheck: null,
    idleExit: null,
  }
  return g[STATE_KEY]
}

/**
 * Cancel the queue's pending timers (the recheck and the idle exit). A timer
 * outlives whoever started the queue, and the idle-exit timer ends in a
 * SIGTERM to this process, so a test that kicks the queue calls this when it
 * ends. Without it the timer fired after the test had put the real
 * `process.kill` back, and killed the test worker.
 */
export function stopSyncQueueTimers(): void {
  const state = queueState()
  if (state.recheck) clearTimeout(state.recheck)
  if (state.idleExit) clearTimeout(state.idleExit)
  state.recheck = null
  state.idleExit = null
}

/** The sync machine's flycast address, or null (dev: drain in this process). */
function syncUrl(): string | null {
  const url = process.env.SYNC_URL?.trim()
  return url ? url.replace(/\/+$/, "") : null
}

/**
 * What a kick does in this process:
 * - `drain`: run the queue here. The `sync` machine, and any process off Fly
 *   (dev) or with no `SYNC_URL` to forward to.
 * - `forward`: wake the sync machine instead (the `web` group on Fly).
 * - `none`: the `worker` group, which only does OCR.
 */
function syncRole(): "drain" | "forward" | "none" {
  const group = process.env.FLY_PROCESS_GROUP
  if (!group || group === "sync") return "drain"
  if (group === "worker") return "none"
  return syncUrl() ? "forward" : "drain"
}

/**
 * Get the queue going, unless it already is. Cheap to call often: a kick that
 * recently found nothing waits a while before it looks again, unless `force`
 * (a set was just queued).
 */
export function kickSyncQueue(opts: { force?: boolean } = {}): void {
  const role = syncRole()
  if (role === "none") return
  const state = queueState()
  if (role === "forward") {
    forwardKick(state, opts)
    return
  }
  if (state.draining) {
    if (opts.force) state.again = true
    return
  }
  if (!opts.force && Date.now() - state.lastIdleKick < IDLE_KICK_MS) return
  state.draining = true
  state.again = false
  if (state.idleExit) clearTimeout(state.idleExit)
  state.idleExit = null
  void drain()
    .catch((err) => log.error("sync queue drain failed", err))
    .finally(() => {
      state.draining = false
      if (state.again) {
        kickSyncQueue({ force: true })
        return
      }
      scheduleIdleExit()
    })
}

/**
 * Pass the kick on to the sync machine, if there is anything for it to do.
 * Reaching its flycast service is what makes Fly start it. Fire and forget:
 * a lost kick is repeated by the next page that shows a waiting set.
 */
function forwardKick(state: QueueState, opts: { force?: boolean }): void {
  const url = syncUrl()
  if (!url) return
  if (!opts.force && Date.now() - state.lastForward < IDLE_KICK_MS) return
  state.lastForward = Date.now()
  void (async () => {
    if (!(await hasPendingSync())) return
    const headers: Record<string, string> = {}
    const token = process.env.INGEST_CLAIM_TOKEN?.trim()
    if (token) headers["x-ingest-claim-token"] = token
    const res = await fetch(`${url}${SYNC_KICK_PATH}`, { method: "POST", headers })
    await res.body?.cancel()
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
  })().catch((err) => log.warn("sync kick forward failed", { error: String(err) }))
}

/** How often the drain tells the checks that wait that it is alive (check-queue.ts). */
const WAIT_SEEN_MS = 60_000

/**
 * Run the queue's jobs one at a time until none is left (docs/spec/external-sync.md,
 * *Sync queue* → *One job at a time*): an open check first, since a person
 * waits for its answer, else the next upload. A check never runs beside an
 * upload, and never stops one that has started.
 */
async function drain(): Promise<void> {
  const state = queueState()
  const { markChecksWaiting, runNextCheck } = await import("./check-queue")
  const seen = setInterval(() => {
    markChecksWaiting().catch((err: unknown) => log.warn("could not mark waiting checks", { error: String(err) }))
  }, WAIT_SEEN_MS)
  seen.unref?.()
  try {
    for (;;) {
      if (await runNextCheck()) continue
      if (!(await hasClaimableSync())) break
      const runId = randomUUID()
      const claimed = await claimNextSync(runId)
      if (!claimed) break
      await runClaimedSync(claimed, runId)
    }
  } finally {
    clearInterval(seen)
  }
  state.lastIdleKick = Date.now()
  await scheduleRecheck()
}

/**
 * On the sync machine, stop once the queue stays empty. Fly's autostop is
 * disabled for it (fly.toml), since a sync can run for an hour with no
 * request open; the process exits through the normal shutdown path instead
 * (`server.ts`), and the restart policy leaves a clean exit stopped.
 */
function scheduleIdleExit(): void {
  if (process.env.FLY_PROCESS_GROUP !== "sync") return
  const state = queueState()
  if (state.idleExit) clearTimeout(state.idleExit)
  state.idleExit = setTimeout(() => {
    state.idleExit = null
    void exitIfIdle()
  }, idleExitMs())
}

async function exitIfIdle(): Promise<void> {
  // Checked again when the timer fires, not only when it was set: only the
  // sync machine may ever stop itself.
  if (process.env.FLY_PROCESS_GROUP !== "sync") return
  const state = queueState()
  if (state.draining) return
  // A failed lookup counts as an empty queue, as on a worker: a database that
  // stays down must not keep the machine up. What waits is kicked again by the
  // next page that shows it.
  const pending = await hasPendingSync().catch((err: unknown) => {
    log.warn("sync machine could not read the queue", { error: String(err) })
    return false
  })
  if (pending) {
    // A run another machine left (a deploy) that is not stale yet: look
    // again. The drain ends by scheduling the next idle check.
    kickSyncQueue({ force: true })
    return
  }
  log.info("sync queue empty, stopping the machine")
  process.kill(process.pid, "SIGTERM")
}

/**
 * A run on another machine may be dead without being stale yet (this machine
 * just booted after a deploy stopped the old one). Look again once it would
 * be stale, so its set is not left until someone opens the page.
 */
async function scheduleRecheck(): Promise<void> {
  const state = queueState()
  if (state.recheck) return
  const result = await db.execute(sql`
    SELECT min(external_ingest_heartbeat_at) AS at FROM note_sets
    WHERE external_ingest_status = 'running' AND external_ingest_run_id IS NOT NULL`)
  const at = rowsOf<{ at: Date | string | null }>(result)[0]?.at
  if (!at) return
  const due = new Date(at).getTime() + (STALE_SECONDS + 2) * 1000 - Date.now()
  state.recheck = setTimeout(() => {
    state.recheck = null
    kickSyncQueue({ force: true })
  }, Math.max(due, 1000))
  state.recheck.unref?.()
}

/** Only touch the set while this run still owns it. */
function owned(noteSetId: string, runId: string) {
  return and(
    eq(noteSets.id, noteSetId),
    eq(noteSets.externalIngestRunId, runId),
    eq(noteSets.externalIngestStatus, "running"),
  )
}

/** Run one claimed set to its end. Never throws: the outcome goes on the set. */
export async function runClaimedSync(claimed: ClaimedSync, runId: string): Promise<void> {
  const { noteSetId, orgId } = claimed
  const abort = new AbortController()

  // Heartbeat, and the cancel check: a set that is no longer ours (Avbryt put
  // it back to idle) stops the run.
  const beat = async () => {
    const rows = await db
      .update(noteSets)
      .set({ externalIngestHeartbeatAt: new Date() })
      .where(owned(noteSetId, runId))
      .returning({ id: noteSets.id })
    if (rows.length === 0) abort.abort()
  }
  const heartbeat = setInterval(() => {
    beat().catch((err) => log.warn("sync heartbeat failed", { noteSetId, error: String(err) }))
  }, HEARTBEAT_MS)

  const fail = async (code: string, message: string) => {
    await db
      .update(noteSets)
      .set({
        externalIngestStatus: "failed",
        externalIngestError: { code, message },
        externalIngestRunId: null,
        externalIngestProgress: null,
        updatedAt: new Date(),
      })
      .where(owned(noteSetId, runId))
  }

  try {
    const noteSet = await db.query.noteSets.findFirst({
      where: and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)),
    })
    if (!noteSet) return
    const blocker = await syncBlocker(noteSet)
    if (blocker) {
      await fail(blocker.code, blocker.error)
      return
    }
    const request = readSyncRequest(noteSet.externalSyncRequest)
    const target = noteSet.externalId ?? (await targetEntry(orgId, request))

    // The queue's Chromium, one job per machine. A login has a slot of its
    // own (`LOGIN_BROWSER`) and does not wait for this one.
    const mutex = await acquire(JOB_BROWSER)
    try {
      await runSink({ noteSet, request, target, runId, abort })
    } finally {
      mutex.release()
    }
  } catch (err) {
    if (isShuttingDown()) return
    log.error("sync run failed", err, { noteSetId })
    await fail("UNKNOWN", err instanceof Error ? err.message : "Unknown error").catch(() => {})
  } finally {
    clearInterval(heartbeat)
  }
}

/**
 * The entry a first upload goes into: the one the director chose, or for a
 * set that follows another in a bulk upload, the entry that one is in now
 * (or was going into).
 */
async function targetEntry(orgId: string, request: SyncRequest): Promise<string | null> {
  if (!request.sameAs) return request.targetExternalId
  const leader = await db.query.noteSets.findFirst({
    where: and(eq(noteSets.id, request.sameAs), eq(noteSets.orgId, orgId)),
    columns: { externalId: true, externalSyncRequest: true },
  })
  if (!leader) return request.targetExternalId
  return leader.externalId ?? readSyncRequest(leader.externalSyncRequest).targetExternalId
}

type NoteSetRow = NonNullable<Awaited<ReturnType<typeof db.query.noteSets.findFirst>>>

async function runSink(input: {
  noteSet: NoteSetRow
  request: SyncRequest
  target: string | null
  runId: string
  abort: AbortController
}): Promise<void> {
  const { noteSet, request, target, runId, abort } = input
  const noteSetId = noteSet.id

  // Cost telemetry: the sync's wall time from here (the browser is ours) to
  // the end, fetching the pages included.
  const syncStart = performance.now()
  const startedAt = new Date()
  const clock = new SyncStepClock()

  // Progress for the pages that show it, folded like they draw it.
  let progress: SyncProgressState = {
    plan: { createVoices: request.createVoices.length, newEntry: target === null },
    trail: EMPTY_TRAIL,
  }
  let lastWrite = 0
  let pending: ReturnType<typeof setTimeout> | null = null
  const writeProgress = () => {
    pending = null
    lastWrite = Date.now()
    void db
      .update(noteSets)
      .set({ externalIngestProgress: progress })
      .where(owned(noteSetId, runId))
      .catch((err) => log.warn("sync progress write failed", { noteSetId, error: String(err) }))
  }
  // The part the upload loop is on, so a failure can say how far it got.
  // (Cast so TS does not narrow it to null: only the callback assigns it.)
  let uploading = null as Omit<SyncStoppedAt, "sent"> | null
  // The stall watch: each step the sink reports gives the run `stallMs()`
  // more. Past that it loses the race below, so a call that never returns
  // can't hold the set and the org's queue for good.
  const stallLimit = stallMs()
  // Set when the run is over: a sink left hanging may still report a step.
  let ended = false
  let stallTimer: ReturnType<typeof setTimeout> | null = null
  let onStall: (err: SyncStalledError) => void = () => {}
  const stalled = new Promise<never>((_, reject) => {
    onStall = reject
  })
  const armStall = (limit = stallLimit) => {
    if (stallTimer) clearTimeout(stallTimer)
    stallTimer = setTimeout(() => {
      const step = progress.trail.current?.step ?? "starting"
      const minutes = Math.max(1, Math.round(limit / 60_000))
      onStall(
        new SyncStalledError(
          `Opplastingen sto stille i ${minutes} min (steg: ${step}) og ble stoppet. Prøv igjen.`,
        ),
      )
      // Closes the browser under whatever the sink is waiting on.
      abort.abort()
    }, limit)
  }
  const onProgress = (event: IngestProgress) => {
    if (ended) return
    armStall()
    clock.onProgress(event)
    if (event.step === "upload" && event.voice && event.fileIndex && event.total) {
      uploading = { voice: event.voice, index: event.fileIndex, total: event.total }
    }
    progress = { ...progress, trail: trackProgress(progress.trail, event) }
    if (pending) return
    const wait = PROGRESS_WRITE_MS - (Date.now() - lastWrite)
    if (wait <= 0) writeProgress()
    else pending = setTimeout(writeProgress, wait)
  }
  writeProgress()

  const payloadFiles = await loadIngestFiles(noteSetId, noteSet.storageMode)
  // Fresh, so the entry's `Komplett` reflects the pages as they are now.
  const summary = (await refreshVoiceSummary(noteSetId)) ?? voiceSummaryOf(noteSet)
  const payload: IngestPayload = {
    noteSetId,
    orgId: noteSet.orgId,
    externalId: target,
    entryCreated: noteSet.externalId ? noteSet.externalEntryCreated : null,
    voicesComplete: voicesComplete(summary),
    parts: noteSet.externalId ? readExternalParts(noteSet.externalParts) : [],
    voiceNames: readVoiceNames(noteSet.voiceNames),
    title: (noteSet.title ?? "").trim(),
    composer: cleanCreditNames(noteSet.composer ?? []),
    lyricist: cleanCreditNames(noteSet.lyricist ?? []),
    arranger: cleanCreditNames(noteSet.arranger ?? []),
    recordingArtist: cleanCreditNames(noteSet.recordingArtist ?? []),
    files: payloadFiles,
    pages: request.pages,
  }

  let outcome: ExternalSyncOutcome = "failed"
  let errorCode: string | undefined
  let warnings = 0
  try {
    armStall()
    const result = await Promise.race([
      portalSink(noteSet.orgId).ingest(payload, {
        signal: abort.signal,
        onProgress,
        onDebugCapture: () => {
          if (!ended) armStall(stallLimit * CAPTURE_STALL_FACTOR)
        },
        createVoices: request.createVoices,
      }),
      stalled,
    ])
    if (pending) clearTimeout(pending)
    await db
      .update(noteSets)
      .set({
        externalId: result.externalId,
        externalUrl: result.externalUrl,
        externalIngestedAt: result.ingestedAt,
        externalIngestStatus: "done",
        externalIngestError: null,
        externalIngestWarnings: result.warnings.length > 0 ? result.warnings : null,
        externalIngestRunId: null,
        externalIngestProgress: null,
        updatedAt: new Date(),
      })
      .where(owned(noteSetId, runId))
    outcome = "done"
    warnings = result.warnings.length
  } catch (err) {
    if (pending) clearTimeout(pending)
    if (err instanceof IngestAbortedError && abort.signal.aborted) {
      // Cancelled: the cancel already put the set back to idle.
      outcome = "aborted"
      return
    }
    if (isShuttingDown()) {
      // The machine is stopping (a deploy, say) and took the browser with
      // it. The set stays `running`; once its heartbeat is stale another
      // machine carries on from the last saved part.
      outcome = "aborted"
      errorCode = "SHUTDOWN"
      return
    }
    const code = err instanceof ExternalIngestError ? err.code : "UNKNOWN"
    errorCode = code
    const message = err instanceof Error ? err.message : "Unknown error"
    // Where it broke and the stored bundle (trace, screenshot, page tree):
    // `apps/web/scripts/sync-debug.mts <noteSetId>` reads it.
    const debug = err instanceof ExternalIngestError ? (err.debug ?? null) : null
    if (err instanceof SessionExpiredError) {
      syncLog.info("sync stopped: no valid portal login", { noteSetId, code })
    } else {
      syncLog.error("Styreportalen sync failed", err, {
        noteSetId,
        code,
        externalId: payload.externalId,
        ...debug,
      })
    }
    // The sink saves each part as it lands, so the director can be told
    // the entry holds some of the set and a new sync sends the rest.
    const stoppedAt: SyncStoppedAt | null = uploading
      ? { ...uploading, sent: await sentSince(noteSetId, startedAt) }
      : null
    await db
      .update(noteSets)
      .set({
        externalIngestStatus: "failed",
        externalIngestError: { code, message, ...debug, ...(stoppedAt ? { stoppedAt } : {}) },
        externalIngestRunId: null,
        externalIngestProgress: null,
        updatedAt: new Date(),
      })
      .where(owned(noteSetId, runId))
    // The login is shared, so every set still waiting would fail the same
    // way. They stop here, and the director logs in again and re-queues them.
    if (err instanceof SessionExpiredError) await expireQueued(noteSet.orgId)
  } finally {
    ended = true
    if (stallTimer) clearTimeout(stallTimer)
    recordExternalSync({
      noteSetId,
      portal: PORTAL,
      durationMs: performance.now() - syncStart,
      outcome,
      errorCode,
      files: payloadFiles.length,
      bytes: payloadFiles.reduce((sum, f) => sum + f.contentBuffer.length, 0),
      clock,
      warnings,
    })
  }
}

/** Parts the run that started at `since` saved on the set. */
async function sentSince(noteSetId: string, since: Date): Promise<number> {
  const row = await db.query.noteSets.findFirst({
    where: eq(noteSets.id, noteSetId),
    columns: { externalParts: true },
  })
  return partsSentSince(readExternalParts(row?.externalParts), since)
}

/** Fail an org's waiting sets after its login expired. */
async function expireQueued(orgId: string): Promise<void> {
  await db
    .update(noteSets)
    .set({
      externalIngestStatus: "failed",
      externalIngestError: {
        code: "SESSION_EXPIRED",
        message: "Innloggingen gikk ut før notesettet ble lastet opp",
      },
      updatedAt: new Date(),
    })
    .where(and(eq(noteSets.orgId, orgId), eq(noteSets.externalIngestStatus, "queued")))
}

/** How long a finished sync stays in `listSyncQueue`: done briefly, failed for the day. */
const QUEUE_DONE_WINDOW_MS = 10 * 60_000
const QUEUE_FAILED_WINDOW_MS = 24 * 60 * 60_000

/**
 * The org's queue for the header's activity pill (`GET /api/activity`, lib/activity.ts):
 * every set that is queued or running, the sets still at the check before
 * their upload (running, or waiting for the director's answer), plus the
 * ones that finished lately, in queue order. Kicks the queue when it has
 * work, like the status route.
 */
export async function listSyncQueue(orgId: string, now = Date.now()): Promise<SyncQueueItem[]> {
  // A failed sync keeps its last heartbeat; one that failed while still
  // waiting (an expired login) never had one, so its queue time stands in.
  const failedAt = sql<string>`coalesce(${noteSets.externalIngestHeartbeatAt}, ${noteSets.externalIngestQueuedAt})`
  const rows = await db
    .select({
      id: noteSets.id,
      title: noteSets.title,
      status: noteSets.externalIngestStatus,
      progress: noteSets.externalIngestProgress,
      error: noteSets.externalIngestError,
      warnings: noteSets.externalIngestWarnings,
      externalUrl: noteSets.externalUrl,
      ingestedAt: noteSets.externalIngestedAt,
      check: noteSets.externalSyncCheck,
      failedAt,
    })
    .from(noteSets)
    .where(
      and(
        eq(noteSets.orgId, orgId),
        or(
          inArray(noteSets.externalIngestStatus, ["queued", "running"]),
          and(
            eq(noteSets.externalIngestStatus, "done"),
            gt(noteSets.externalIngestedAt, new Date(now - QUEUE_DONE_WINDOW_MS)),
          ),
          and(
            eq(noteSets.externalIngestStatus, "failed"),
            sql`${failedAt} > ${new Date(now - QUEUE_FAILED_WINDOW_MS).toISOString()}`,
          ),
          isNotNull(noteSets.externalSyncCheck),
        ),
      ),
    )
    .orderBy(asc(noteSets.externalIngestQueuedAt))

  if (rows.some((r) => r.status === "queued" || r.status === "running")) kickSyncQueue()

  return rows.flatMap((r): SyncQueueItem[] => {
    const active = r.status === "queued" || r.status === "running"
    // An open check is what the set is at; it is cleared once queued.
    const check = active ? null : readSyncCheck(r.check, now)
    if (check) return [checkItem(r, check)]
    const failedLately =
      r.status === "failed" && r.failedAt && now - new Date(r.failedAt).getTime() < QUEUE_FAILED_WINDOW_MS
    const doneLately =
      r.status === "done" && r.ingestedAt && now - r.ingestedAt.getTime() < QUEUE_DONE_WINDOW_MS
    // In the list only for a check that has since left the view.
    if (!active && !failedLately && !doneLately) return []
    const error = r.error as IngestError | null
    const finishedAt = r.status === "done" ? r.ingestedAt : r.status === "failed" ? r.failedAt : null
    return [
      {
        id: r.id,
        title: r.title,
        status: r.status === "queued" || r.status === "running" || r.status === "done" ? r.status : "failed",
        progress: r.status === "running" ? (r.progress as SyncProgressState | null) : null,
        // Only the code and text, as in the status route.
        error:
          r.status === "failed" && error
            ? { code: error.code, message: error.message, sessionExpired: error.code === "SESSION_EXPIRED" }
            : null,
        externalUrl: r.externalUrl,
        leftOut:
          r.status === "done"
            ? ((r.warnings as IngestWarning[] | null) ?? []).filter(
                (w) => w.kind === "missing-voice" || w.kind === "create-failed",
              ).length
            : 0,
        finishedAt: finishedAt ? new Date(finishedAt).toISOString() : null,
      },
    ]
  })
}

/** A set that is at the check before its upload, as a row of the queue. */
function checkItem(
  r: { id: string; title: string | null; externalUrl: string | null },
  check: SyncCheck,
): SyncQueueItem {
  const base = { id: r.id, title: r.title, progress: null, externalUrl: r.externalUrl, leftOut: 0 }
  switch (check.state) {
    case "checking":
      return { ...base, status: "checking", waiting: !check.takenAt, error: null, finishedAt: null }
    case "confirm":
      return {
        ...base,
        status: "confirm",
        error: null,
        finishedAt: null,
        confirm: { pages: check.pages, voices: check.voices, changes: check.changes, match: check.match },
      }
    case "failed":
      return {
        ...base,
        status: "failed",
        error: { ...check.error, sessionExpired: check.error.code === "SESSION_EXPIRED" },
        finishedAt: check.endedAt,
      }
    case "unchanged":
      return { ...base, status: "done", error: null, finishedAt: check.endedAt, unchanged: true }
  }
}
