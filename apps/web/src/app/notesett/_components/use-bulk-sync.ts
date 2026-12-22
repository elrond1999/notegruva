"use client"

import { errorMessage } from "@/lib/error-message"
import { useEffect, useSyncExternalStore } from "react"
import { useRouter } from "next/navigation"
import {
  answerBulkRun,
  cancelBulkRun,
  cancelSync,
  fetchBulkRun,
  fetchSyncStatus,
  startBulkCheck,
  SYNC_POLL_MS,
  waitForLogin,
  type EntryTargets,
  type IngestError,
  type IngestProgress,
  type IngestWarning,
  type LoginResult,
  type ProposedVoice,
  type QueueRejection,
  type SetMatch,
  type SyncPages,
  type SyncStatus,
} from "@/app/_components/external-sync"
import { afterSaves } from "@/app/_components/use-save-queue"
import { isBulkRunOpen, type BulkSyncRun } from "@/app/_components/bulk-sync-model"

/** An approved set the bulk upload will push. */
export interface BulkSyncSet {
  id: string
  title: string
}

export type BulkItemState = "waiting" | "running" | "done" | "failed" | "skipped"

export interface BulkItem extends BulkSyncSet {
  state: BulkItemState
  progress: IngestProgress | null
  error: IngestError | null
  /** Parts this set's upload left out. */
  warnings: IngestWarning[]
}

export type BulkPhase =
  | "idle"
  | "logging-in"
  | "checking-voices"
  | "confirm-voices"
  | "running"
  | "finished"
  | "failed"

export interface BulkSyncState {
  phase: BulkPhase
  items: BulkItem[]
  /** Voices the band's portal lacks, across every set, while the director decides. */
  proposedVoices: ProposedVoice[]
  /** First uploads that match an entry already in the archive. */
  matches: SetMatch[]
  /** Why the run as a whole stopped: login, voice check, an expired session. */
  error: IngestError | null
  /** The stored run on the server while it is checked, waits for an answer or has failed. */
  runId: string | null
  /** The run's check waits its turn: the sync machine runs another job first. */
  waiting: boolean
  /** Whether the server's sync queue holds the run's sets. */
  queued: boolean
  /** Sets left out because none of their voices has an approved page. */
  notApproved: BulkSyncSet[]
}

/** Phases where a run is under way and the start button is hidden. */
export function isBulkBusy(phase: BulkPhase): boolean {
  return (
    phase === "logging-in" ||
    phase === "checking-voices" ||
    phase === "confirm-voices" ||
    phase === "running"
  )
}

const IDLE: BulkSyncState = {
  phase: "idle",
  items: [],
  proposedVoices: [],
  matches: [],
  error: null,
  runId: null,
  waiting: false,
  queued: false,
  notApproved: [],
}

// The run's state lives outside React, so it is shown again when the director
// opens a set and comes back to the home page in the same tab. The check, the
// question and the upload all live on the server (lib/external/bulk-sync.ts,
// sync-queue.ts); this only follows them, and a page loaded later picks the
// run up again (`resumeBulkRun`).
let state: BulkSyncState = IDLE
// Which pages the run sends, as the director chose it on the start button.
let runPages: SyncPages = "all"
// The run this tab started, and whether it already asked for a new login for
// it: an expired login is asked for once, here, where the director is.
let ownRun: { id: string; relogged: boolean } | null = null
let abortCtrl: AbortController | null = null
let pollTimer: ReturnType<typeof setTimeout> | null = null
let runTimer: ReturnType<typeof setTimeout> | null = null
// Set while the login form is up; the form's `onDone` calls it.
let loginWaiter: ((result: LoginResult) => void) | null = null
const listeners = new Set<() => void>()

function update(patch: Partial<BulkSyncState>): void {
  state = { ...state, ...patch }
  for (const listener of listeners) listener()
}

function updateItem(id: string, patch: Partial<BulkItem>): void {
  update({ items: state.items.map((item) => (item.id === id ? { ...item, ...patch } : item)) })
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

async function login(signal: AbortSignal): Promise<boolean> {
  update({ phase: "logging-in", error: null })
  const result = await waitForLogin(signal, (done) => {
    loginWaiter = done
  })
  loginWaiter = null
  if (signal.aborted) return false
  if (result.ok) return true
  update({ phase: "failed", error: { message: result.message } })
  return false
}

/** Run `work` with a fresh abort controller and the shared error handling. */
async function withAbort(work: (signal: AbortSignal) => Promise<void>): Promise<void> {
  const ctrl = new AbortController()
  abortCtrl = ctrl
  try {
    await work(ctrl.signal)
  } catch (err) {
    // Only `cancel` aborts, and it already put the phase back.
    if (ctrl.signal.aborted) return
    update({ phase: "failed", error: { message: errorMessage(err, "Ukjent feil") } })
  } finally {
    if (abortCtrl === ctrl) abortCtrl = null
  }
}

/** The sets are in the server's queue: mark the ones it turned down and follow the rest. */
function toQueue(rejected: QueueRejection[]): void {
  const byId = new Map(rejected.map((r) => [r.noteSetId, r]))
  update({
    phase: "running",
    proposedVoices: [],
    matches: [],
    error: null,
    runId: null,
    queued: true,
    notApproved: [...state.notApproved, ...state.items.filter((i) => byId.get(i.id)?.code === "NOTHING_APPROVED")],
    items: state.items.map((item) => {
      const r = byId.get(item.id)
      return r ? { ...item, state: "failed", error: { code: r.code, message: r.error } } : item
    }),
  })
  follow()
}

/** Show a run that is checked or waits for an answer, and keep following it. */
function showRun(run: BulkSyncRun & { state: "checking" | "confirm" }): void {
  // Sets the server left out at the start stay listed as failed.
  const inRun = new Set(run.sets.map((s) => s.id))
  const known = new Set(state.items.map((i) => i.id))
  update({
    phase: run.state === "checking" ? "checking-voices" : "confirm-voices",
    runId: run.id,
    waiting: run.state === "checking" && !run.takenAt,
    error: null,
    proposedVoices: run.state === "confirm" ? run.voices : [],
    matches: run.state === "confirm" ? run.matches : [],
    items: [
      ...state.items.filter((i) => inRun.has(i.id) || i.state === "failed"),
      ...run.sets
        .filter((s) => !known.has(s.id))
        .map((s): BulkItem => ({ ...s, state: "waiting", progress: null, error: null, warnings: [] })),
    ],
  })
  followRun()
}

/** What the server says about the run this tab follows. */
function applyRun(run: BulkSyncRun | null): void {
  // One open run per org: whichever is open is the one to show.
  if (isBulkRunOpen(run)) {
    const phase = run.state === "checking" ? "checking-voices" : "confirm-voices"
    // Nothing new: keep the state as it is, so the form is not drawn again.
    const waiting = run.state === "checking" && !run.takenAt
    if (run.id === state.runId && phase === state.phase && waiting === state.waiting) followRun()
    else showRun(run)
    return
  }
  if (run && run.id === state.runId) {
    const expired = run.error.code === "SESSION_EXPIRED"
    if (expired && ownRun?.id === run.id && !ownRun.relogged) {
      // The stored login no longer works: ask for it once, then check again.
      ownRun.relogged = true
      void withAbort(async (signal) => {
        if (await login(signal)) await startRun(signal)
      })
      return
    }
    update({
      phase: "failed",
      error: expired ? { sessionExpired: true } : { code: run.error.code, message: run.error.message },
    })
    return
  }
  // The run is gone: its sets are in the queue (the server queued them, or
  // someone answered in the header or another tab), or it was cancelled
  // there. Their statuses tell which.
  toQueue([])
}

/**
 * Poll the server's run while it is checked or waits for an answer. Keeps
 * going across client navigation in this tab; a reload starts it again from
 * the run the page says the org has (`resumeBulkRun`).
 */
function followRun(): void {
  if (runTimer) clearTimeout(runTimer)
  const open = () => state.phase === "checking-voices" || state.phase === "confirm-voices"
  const tick = async () => {
    runTimer = null
    const followed = state.runId
    if (!open() || !followed) return
    const answer = await fetchBulkRun()
    if (!open() || state.runId !== followed) return
    if (answer) applyRun(answer.run)
    // `applyRun` set a new timer if the run is still open.
    else runTimer = setTimeout(() => void tick(), SYNC_POLL_MS)
  }
  runTimer = setTimeout(() => void tick(), SYNC_POLL_MS)
}

/** Start the stored run over the sets in `state.items`. */
async function startRun(signal: AbortSignal): Promise<void> {
  update({ phase: "checking-voices", error: null, runId: null, waiting: false })
  const result = await afterSaves(() =>
    startBulkCheck(
      state.items.filter((i) => i.state !== "failed").map((i) => i.id),
      runPages,
    ),
  )
  if (signal.aborted) {
    // Cancelled while the request was out: the server started it, so stop it there.
    if (result.ok) await cancelBulkRun(result.run.id)
    return
  }
  if (!result.ok) {
    // The org already has an open bulk upload: that one is shown.
    if (isBulkRunOpen(result.run)) showRun(result.run)
    else update({ phase: "failed", error: result.error })
    return
  }
  ownRun = { id: result.run.id, relogged: ownRun?.relogged ?? false }
  const rejected = new Map(result.rejected.map((r) => [r.noteSetId, r]))
  update({
    notApproved: [
      ...state.notApproved,
      ...state.items.filter((i) => rejected.get(i.id)?.code === "NOTHING_APPROVED"),
    ],
    items: state.items.map((item) => {
      const r = rejected.get(item.id)
      return r ? { ...item, state: "failed", error: { code: r.code, message: r.error } } : item
    }),
  })
  if (isBulkRunOpen(result.run)) showRun(result.run)
}

/** The item a server status makes. */
function fromStatus(item: BulkItem, status: SyncStatus): BulkItem {
  switch (status.status) {
    case "queued":
      return { ...item, state: "waiting", progress: null }
    case "running":
      return { ...item, state: "running", progress: status.progress?.trail.current ?? { step: "starting" } }
    case "done":
      return { ...item, state: "done", progress: null, warnings: status.warnings }
    case "failed":
      return { ...item, state: "failed", progress: null, error: status.error }
    case "idle":
      // Cancelled (here, in another tab, or on the set's own page).
      return { ...item, state: "skipped", progress: null }
  }
}

/**
 * Poll the server for the run's sets until none is waiting or running. Keeps
 * going across client navigation in this tab; a reload starts it again from
 * the sets the page says are on the server (`resumeBulkSync`).
 */
function follow(): void {
  if (pollTimer) clearTimeout(pollTimer)
  const tick = async () => {
    pollTimer = null
    if (state.phase !== "running") return
    const ids = state.items.filter((i) => i.state === "waiting" || i.state === "running").map((i) => i.id)
    const statuses = ids.length > 0 ? await fetchSyncStatus(ids) : []
    if (state.phase !== "running") return
    if (statuses) {
      const byId = new Map(statuses.map((s) => [s.id, s]))
      update({
        items: state.items.map((item) => {
          const status = byId.get(item.id)
          return status && (item.state === "waiting" || item.state === "running")
            ? fromStatus(item, status)
            : item
        }),
      })
    }
    if (state.items.some((i) => i.state === "waiting" || i.state === "running")) {
      pollTimer = setTimeout(() => void tick(), SYNC_POLL_MS)
      return
    }
    // An expired login stops the server's queue for the org: say so once
    // for the run, so the director logs in again.
    const expired = state.items.find((i) => i.error?.sessionExpired)
    update(expired ? { phase: "failed", error: { sessionExpired: true } } : { phase: "finished" })
  }
  pollTimer = setTimeout(() => void tick(), SYNC_POLL_MS)
}

/**
 * Start a run over `sets`, logging in first when `needsLogin`, sending the
 * parts `pages` allows (`approved`: only voices whose every page is
 * approved; a set with none is left out). The server checks the sets and
 * keeps the question, so the page may be left at any point after this
 * returns. A no-op while a run is under way. Started by the home page's
 * selection bar (app/_components/set-selection.tsx) for the ticked sets.
 */
export function startBulkSync(
  sets: BulkSyncSet[],
  needsLogin: boolean,
  pages: SyncPages,
): Promise<void> {
  if (isBulkBusy(state.phase) || sets.length === 0) return Promise.resolve()
  runPages = pages
  ownRun = null
  update({
    ...IDLE,
    items: sets.map((s) => ({ ...s, state: "waiting", progress: null, error: null, warnings: [] })),
  })
  return withAbort(async (signal) => {
    if (needsLogin && !(await login(signal))) return
    await startRun(signal)
  })
}

/**
 * Show and follow the org's stored run (one started before a reload, on
 * another page of this tab's past, or by someone else). A no-op while this
 * tab shows a run already, and for a run that failed: the header's pill
 * tells about that one.
 */
export function resumeBulkRun(run: BulkSyncRun | null): void {
  if (state.phase !== "idle" || !isBulkRunOpen(run)) return
  showRun(run)
}

/**
 * Show and follow sets the server is already uploading (a run started before
 * a reload, or in another tab). A no-op while this tab has a run of its own.
 */
export function resumeBulkSync(sets: Array<BulkSyncSet & { queued: boolean }>): void {
  if (state.phase !== "idle" || sets.length === 0) return
  update({
    ...IDLE,
    phase: "running",
    queued: true,
    items: sets.map((s) => ({
      id: s.id,
      title: s.title,
      state: s.queued ? "waiting" : "running",
      progress: s.queued ? null : { step: "starting" },
      error: null,
      warnings: [],
    })),
  })
  follow()
}

/** The director's answer, given on this page: the server queues every set of the run. */
function confirmVoices(keys: string[], targets: EntryTargets): Promise<void> {
  const runId = state.runId
  if (state.phase !== "confirm-voices" || !runId) return Promise.resolve()
  if (runTimer) clearTimeout(runTimer)
  runTimer = null
  return withAbort(async () => {
    const result = await answerBulkRun(runId, keys, targets)
    if (state.runId !== runId) return
    // Answered or cancelled elsewhere meanwhile: the statuses tell which.
    if (result.ok || result.gone) toQueue(result.ok ? result.rejected : [])
    else {
      // The question is still on the server: keep it up.
      update({ error: result.error })
      followRun()
    }
  })
}

async function cancel(): Promise<void> {
  abortCtrl?.abort()
  abortCtrl = null
  if (state.phase !== "running") {
    // Nothing has changed in the portal yet: drop the server's run and step back.
    const runId = state.runId
    if (runTimer) clearTimeout(runTimer)
    runTimer = null
    ownRun = null
    update(IDLE)
    if (runId) await cancelBulkRun(runId)
    return
  }
  if (pollTimer) clearTimeout(pollTimer)
  pollTimer = null
  const active = state.items.filter((item) => item.state === "waiting" || item.state === "running")
  update({
    phase: "finished",
    items: state.items.map((item) =>
      item.state === "waiting" || item.state === "running"
        ? { ...item, state: "skipped", progress: null }
        : item,
    ),
  })
  await cancelSync(active.map((item) => item.id))
}

function loginDone(result: LoginResult): void {
  loginWaiter?.(result)
}

/** Clear a finished or failed run, back to the start button. */
function dismiss(): void {
  if (isBulkBusy(state.phase)) return
  // A check that failed is still stored: clear it, so the header forgets it too.
  if (state.runId) void cancelBulkRun(state.runId)
  ownRun = null
  update(IDLE)
}

/**
 * Follows the home page's bulk upload of the ticked sets (docs/use-cases.md,
 * *Workflow* → *5*): one login if needed, then the server's stored run
 * (lib/external/bulk-sync.ts): one check and one confirmation (the voices to
 * create, and the existing entries first uploads go into) for every ticked
 * set together, then every set into the server's sync queue at once. The
 * server uploads them one after the other, the same sync as the set's own
 * page. This only follows along, so the page may be left or the tab closed
 * at any point: the question waits, here and in the header's activity pill.
 * A failure on one set does not stop the rest, except an expired login,
 * which stops the org's queue.
 */
export function useBulkSync() {
  const router = useRouter()
  const snapshot = useSyncExternalStore(
    subscribe,
    () => state,
    () => IDLE,
  )

  // Once the server holds the sets, they move to "Laster opp" on the page,
  // and the page keeps refreshing while they upload (AutoRefresh).
  useEffect(() => {
    if (snapshot.queued) router.refresh()
  }, [snapshot.queued, router])

  // Each finished set moves on the page (to "Publisert", or shows its failure).
  const settled = snapshot.items.filter((i) => i.state === "done" || i.state === "failed").length
  useEffect(() => {
    if (settled > 0) router.refresh()
  }, [settled, router])

  return { ...snapshot, confirmVoices, cancel, dismiss, loginDone }
}

/** Whether a run is under way, for a caller that only needs to hold back a second one. */
export function useBulkSyncBusy(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => isBulkBusy(state.phase),
    () => false,
  )
}
