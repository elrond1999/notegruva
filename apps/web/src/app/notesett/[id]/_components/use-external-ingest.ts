"use client"

import { errorMessage } from "@/lib/error-message"
import { useCallback, useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import {
  cancelSync,
  fetchSyncStatus,
  queueSync,
  startSyncCheck,
  SYNC_POLL_MS,
  waitForLogin,
  type EntryTargets,
  type IngestError,
  type IngestProgress,
  type IngestWarning,
  type LoginResult,
  type ProposedVoice,
  type SetMatch,
  type SyncChanges,
  type SyncPages,
  type SyncState,
} from "@/app/_components/external-sync"
import { afterSaves } from "@/app/_components/use-save-queue"
import { EMPTY_TRAIL, syncSteps, type SyncPlan, type SyncProgressState } from "@/app/_components/sync-steps"
import { showSyncInQueue } from "@/app/_components/sync-queue-model"
import type { SyncCheck } from "@/app/_components/sync-check-model"

export type { IngestError, IngestProgress, IngestWarning, ProposedVoice, SyncChanges, SyncPages }

export type ExternalIngestStatus = SyncState

export type IngestPhase =
  | "idle"
  | "logging-in"
  | "checking-voices"
  | "confirm"
  /** Confirmed and waiting for the server's sync queue. */
  | "queued"
  /** A server is uploading it. */
  | "running"
  | "done"
  | "failed"

/** Phases where the sync owns the button: started and not yet finished. */
export function isIngestBusy(phase: IngestPhase): boolean {
  return (
    phase === "logging-in" ||
    phase === "checking-voices" ||
    phase === "confirm" ||
    phase === "queued" ||
    phase === "running"
  )
}

/** The server has the upload: queued or running. */
export function isIngestOnServer(phase: IngestPhase): boolean {
  return phase === "queued" || phase === "running"
}

/** What the page shows of a set's upload: the phase and what belongs to it. */
export interface IngestView {
  phase: IngestPhase
  error: IngestError | null
  /** While the director decides: voices the band's portal lacks. */
  voices: ProposedVoice[]
  /** While the director decides: what the upload would send. */
  changes: SyncChanges | null
  /** While the director decides, on a first upload: the entry it may go into. */
  match: SetMatch | null
  /** The last check found nothing to send since the previous sync. */
  upToDate: boolean
  /** The check waits its turn: the sync machine runs another job first. */
  waiting: boolean
}

const NO_VIEW: Omit<IngestView, "phase"> = {
  error: null,
  voices: [],
  changes: null,
  match: null,
  upToDate: false,
  waiting: false,
}

/**
 * The view of a set as the server has it: its upload status, and the stored
 * check before the upload (sync-check-model.ts) while it is not queued yet.
 * The login is the only phase the server does not know.
 */
export function ingestView(
  status: SyncState,
  statusError: IngestError | null,
  check: SyncCheck | null,
): IngestView {
  if (status === "queued" || status === "running") return { ...NO_VIEW, phase: status }
  switch (check?.state) {
    case "checking":
      return { ...NO_VIEW, phase: "checking-voices", waiting: !check.takenAt }
    case "confirm":
      return { ...NO_VIEW, phase: "confirm", voices: check.voices, changes: check.changes, match: check.match }
    case "failed":
      return {
        ...NO_VIEW,
        phase: "failed",
        error: { ...check.error, sessionExpired: check.error.code === "SESSION_EXPIRED" },
      }
    case "unchanged":
      return { ...NO_VIEW, phase: "done", upToDate: true }
    default:
      return { ...NO_VIEW, phase: status, error: status === "failed" ? statusError : null }
  }
}

function failedView(error: IngestError): IngestView {
  return { ...NO_VIEW, phase: "failed", error }
}

interface UseExternalIngestArgs {
  noteSetId: string
  initialStatus: ExternalIngestStatus
  /** The stored check before the upload, when one is open or just ended. */
  initialCheck: SyncCheck | null
  initialExternalUrl: string | null
  initialIngestedAt: string | null
  initialError: IngestError | null
  initialWarnings: IngestWarning[]
  /** A running sync's progress as the server last stored it. */
  initialProgress: SyncProgressState | null
  initialSessionCapturedAt: string | null
}

/**
 * Drives the Styreportalen ingest flow on a set's page. The server owns
 * everything but the login, so the director may leave the page at any point
 * and nothing is lost:
 *  - `start` logs in when no session is stored (the login form,
 *    `PortalLogin`, rendered by the status row), then starts the stored check
 *    (`POST /api/ingest/external/check`). The server runs it and keeps the
 *    result on the set.
 *  - The check's result: on a first upload, an existing entry it may go
 *    into; on a re-sync, which parts are new or changed (only those are
 *    sent); and voices the band's portal lacks. With nothing to choose the
 *    server queues the upload itself. Else it waits for `confirmVoices`,
 *    here or in the header's activity pill.
 *  - The hook follows the server by polling the set's status while anything
 *    is open: the check, the wait for an answer, the queue, the upload. The
 *    stored progress becomes the steps `SyncProgressView` shows. A page
 *    opened later (or another tab) starts from the same stored state.
 *  - External URL + ingestedAt once done, and captured-session bookkeeping.
 *
 * The hero renders the primary "Last opp" button (calls `start()`) while the
 * status row underneath renders the login form / check / confirm / done line
 * based on phase.
 */
export function useExternalIngest({
  noteSetId,
  initialStatus,
  initialCheck,
  initialExternalUrl,
  initialIngestedAt,
  initialError,
  initialWarnings,
  initialProgress,
  initialSessionCapturedAt,
}: UseExternalIngestArgs) {
  const router = useRouter()
  // What the server has, as last read.
  const [view, setView] = useState<IngestView>(() => ingestView(initialStatus, initialError, initialCheck))
  // What only this tab knows: the login form is up, a request that changes
  // the server's state is on its way. The poll rests meanwhile, so an answer
  // read before the change can't put the old state back.
  const [loggingIn, setLoggingIn] = useState(false)
  const [starting, setStarting] = useState(false)
  const [acting, setActing] = useState(false)
  const phase: IngestPhase = loggingIn ? "logging-in" : starting ? "checking-voices" : view.phase

  const [externalUrl, setExternalUrl] = useState<string | null>(initialExternalUrl)
  const [ingestedAt, setIngestedAt] = useState<string | null>(initialIngestedAt)
  // What the upload plans, as this tab expects it before the server's first
  // report, and the progress the server reports.
  const [plan, setPlan] = useState<SyncPlan | null>(null)
  const [progress, setProgress] = useState<SyncProgressState | null>(initialProgress)
  const [warnings, setWarnings] = useState<IngestWarning[]>(initialWarnings)
  // Which pages the director chose to send: `start` sets it, and a check
  // found on the server brings its own.
  const pagesRef = useRef<SyncPages>(initialCheck?.pages ?? "all")
  // This tab started the upload that is open now: it goes to the list when
  // the upload is queued, and logs in again if the check finds the login expired.
  const followRef = useRef(false)
  const reloggedRef = useRef(false)
  // Set while the login form is up; the form's `onDone` calls it.
  const loginWaiter = useRef<((result: LoginResult) => void) | null>(null)
  const [abortCtrl, setAbortCtrl] = useState<AbortController | null>(null)
  const [sessionCapturedAt, setSessionCapturedAt] = useState<string | null>(
    initialSessionCapturedAt,
  )

  const sessionMissing = !sessionCapturedAt
  const needsLogin = sessionMissing || !!view.error?.sessionExpired

  const runLogin = useCallback(async (signal: AbortSignal): Promise<boolean> => {
    setLoggingIn(true)
    try {
      const login = await waitForLogin(signal, (done) => {
        loginWaiter.current = done
      })
      loginWaiter.current = null
      if (signal.aborted) return false
      if (login.ok) {
        setSessionCapturedAt(login.capturedAt)
        return true
      }
      setView(failedView({ message: login.message }))
      return false
    } finally {
      setLoggingIn(false)
    }
  }, [])

  /** Go to the list and show the upload in the header's queue, so nobody
   *  thinks they must wait on this page. The set's page still shows the full
   *  progress when opened from the queue. */
  const showInQueue = useCallback(() => {
    followRef.current = false
    router.push("/notesett")
    showSyncInQueue(noteSetId)
  }, [router, noteSetId])

  /** Run `work` with a fresh abort controller and the shared error handling. */
  const withAbort = useCallback(async (work: (signal: AbortSignal) => Promise<void>) => {
    const ctrl = new AbortController()
    setAbortCtrl(ctrl)
    try {
      await work(ctrl.signal)
    } catch (err) {
      // Only `cancel` aborts, and it already put the view back.
      if (ctrl.signal.aborted) return
      setView(failedView({ message: errorMessage(err, "Ukjent feil") }))
    } finally {
      setAbortCtrl(null)
    }
  }, [])

  /** Log in when needed (or asked), then start the stored check. */
  const begin = useCallback(
    (pages: SyncPages, login: boolean) =>
      withAbort(async (signal) => {
        pagesRef.current = pages
        followRef.current = true
        if (login && !(await runLogin(signal))) return
        setStarting(true)
        try {
          // What was just approved or renamed is what the archive must get.
          const started = await afterSaves(() => startSyncCheck(noteSetId, pages))
          setView(started.ok ? { ...NO_VIEW, phase: "checking-voices" } : failedView(started.error))
        } finally {
          setStarting(false)
        }
      }),
    [withAbort, runLogin, noteSetId],
  )
  const beginRef = useRef(begin)
  beginRef.current = begin

  /**
   * Start an upload of `pages`: `approved` sends only the voices whose every
   * page is approved, `all` every voice.
   */
  const start = useCallback(
    (pages: SyncPages = "all") => {
      reloggedRef.current = false
      return begin(pages, needsLogin)
    },
    [begin, needsLogin],
  )

  // Follow the server while anything is open there: the check, the wait for
  // an answer (it may be given in the header or another tab), the queue, the
  // upload.
  const following =
    !loggingIn &&
    !starting &&
    !acting &&
    (view.phase === "checking-voices" || view.phase === "confirm" || isIngestOnServer(view.phase))
  useEffect(() => {
    if (!following) return
    let stopped = false
    const poll = async () => {
      const status = (await fetchSyncStatus([noteSetId]))?.[0]
      if (stopped || !status) return
      const check = status.check ?? null
      // The stored login turned out to be expired: log in and check again,
      // once, when it was this tab that asked.
      if (
        check?.state === "failed" &&
        check.error.code === "SESSION_EXPIRED" &&
        followRef.current &&
        !reloggedRef.current
      ) {
        reloggedRef.current = true
        void beginRef.current(pagesRef.current, true)
        return
      }
      if (check) pagesRef.current = check.pages
      const next = ingestView(status.status, status.error, check)
      setView(next)
      if (isIngestOnServer(next.phase)) {
        if (status.progress) setProgress(status.progress)
        // The check found nothing to choose and queued it.
        if (followRef.current) showInQueue()
        return
      }
      if (next.phase === "checking-voices" || next.phase === "confirm") return
      // It ended: done, failed, nothing new to send, or cancelled (here, in
      // the header or in another tab).
      followRef.current = false
      setPlan(null)
      setProgress(null)
      if (status.status === "done") {
        setExternalUrl(status.externalUrl)
        setIngestedAt(status.externalIngestedAt)
        setWarnings(status.warnings)
      }
      router.refresh()
    }
    const timer = setInterval(() => void poll(), SYNC_POLL_MS)
    return () => {
      stopped = true
      clearInterval(timer)
    }
  }, [following, noteSetId, router, showInQueue])

  /**
   * Upload, creating the voices in `keys` first (empty: create none), into the
   * entry chosen in `targets` on a first upload.
   */
  const confirmVoices = useCallback(
    async (keys: string[], targets: EntryTargets) => {
      const target = targets[noteSetId] ?? null
      setActing(true)
      try {
        setPlan({ createVoices: keys.length, newEntry: externalUrl === null && target === null })
        setProgress(null)
        setWarnings([])
        const result = await queueSync(
          [{ noteSetId, targetExternalId: target }],
          keys,
          pagesRef.current,
        )
        if (!result.ok) {
          setPlan(null)
          setView(failedView(result.error))
          return
        }
        // The polling follows it from here.
        setView({ ...NO_VIEW, phase: "queued" })
        showInQueue()
      } catch (err) {
        setView(failedView({ message: errorMessage(err, "Ukjent feil") }))
      } finally {
        setActing(false)
      }
    },
    [noteSetId, externalUrl, showInQueue],
  )

  const loginDone = useCallback((result: LoginResult) => loginWaiter.current?.(result), [])

  /** Stop wherever it is: the login, the check, the wait for an answer, the queue or the upload. */
  const cancel = useCallback(async () => {
    abortCtrl?.abort()
    followRef.current = false
    setActing(true)
    try {
      // Drops a stored check, takes the set out of the queue, stops its upload.
      await cancelSync([noteSetId])
      const status = (await fetchSyncStatus([noteSetId]))?.[0]
      setView(
        status
          ? ingestView(status.status, status.error, status.check ?? null)
          : { ...NO_VIEW, phase: externalUrl ? "done" : "idle" },
      )
      setPlan(null)
      setProgress(null)
    } finally {
      setActing(false)
    }
    router.refresh()
  }, [abortCtrl, externalUrl, noteSetId, router])

  // Before the server's first report, the steps come from what this tab
  // planned (or, for an upload started elsewhere, a plain guess).
  const steps = isIngestOnServer(phase)
    ? syncSteps(
        progress?.plan ?? plan ?? { createVoices: 0, newEntry: externalUrl === null },
        progress?.trail ?? EMPTY_TRAIL,
      )
    : null

  return {
    phase,
    steps,
    externalUrl,
    ingestedAt,
    error: view.error,
    warnings,
    proposedVoices: view.voices,
    changes: view.changes,
    match: view.match,
    upToDate: view.upToDate,
    waiting: view.waiting,
    sessionCapturedAt,
    start,
    confirmVoices,
    cancel,
    loginDone,
  }
}
