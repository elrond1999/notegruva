"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type { NoteSetProgress } from "@/lib/note-set-progress"
import { useProcessingSteps, type StepView } from "@/app/_components/processing-steps"
import {
  EMPTY_SET_TICKS,
  PROGRESS_FAST_MS,
  applyProgress,
  isFinished,
  isTerminalPipeline,
  pagesToAsk,
  progressDelay,
  refreshReason,
  syncTrackedPages,
} from "./progress-poll-model"
import type {
  SplitJob,
  PageEntry,
  UploadStats,
} from "@/app/_components/types"

/** Per-file byte-upload record for the aggregate upload bar. Lives in its own
 *  map (not the pruned `jobs` array) so a finished file keeps contributing its
 *  full bytes and file count until the whole session resets. */
interface UploadBatchEntry {
  totalBytes: number
  sentBytes: number
  done: boolean
}

export type PipelineStatus =
  | "file_processing"
  | "deduping"
  | "analyzing"
  | "storing"
  | "done"
  | "failed"
  | null

export interface NoteSetMetaState {
  title: string | null
  composer: string[] | null
  lyricist: string[] | null
  arranger: string[] | null
  recordingArtist: string[] | null
  metadata: Record<string, string> | null
}

interface NoteSetState {
  jobs: SplitJob[]
  pages: PageEntry[]
  noteSetMeta: NoteSetMetaState | null
  pipelineStatus: PipelineStatus
  /** Total pages delivered across all jobs in the current upload session.
   *  Persists across individual job completions (which clear from the `jobs`
   *  array after a 3s grace), and resets to 0 once every job has cleared. */
  splitPagesAccumulated: number
  /** Aggregate byte-upload progress for the current drop, surviving the job
   *  prune so the file count/total don't shrink as files finish. */
  uploadStats: UploadStats
  addJob: (jobId: string, fileName: string, fileSize: number) => void
  startJob: (jobId: string) => void
  identifyJob: (
    jobId: string,
    fileType: "image" | "pdf",
    totalPages: number,
    totalBytes: number,
  ) => void
  setUploadProgress: (jobId: string, percentage: number) => void
  pageUploading: (jobId: string, page: number, total: number) => void
  pageQueued: (jobId: string, pageId: string, pageName: string) => void
  pageReady: (jobId: string, pageId: string, pageName: string) => void
  pageProcessing: (jobId: string, pageId: string, pageName: string, localPreviewUrl?: string) => void
  pageDone: (pageId: string) => void
  jobDone: (jobId: string) => void
  jobError: (jobId: string, message: string) => void
  resetPages: () => void
  startPipelinePolling: (initialStatus?: PipelineStatus) => void
  /** Mark a set of existing pages as re-entering the cleaning phase. Used by
   *  reextract to light up the per-file processing animation immediately. */
  markPagesReprocessing: (entries: Array<{ id: string; name: string }>) => void
}

export function useNoteSetState(
  noteSetId: string,
  initialServerPages: PageEntry[],
  serverPipelineStatus: PipelineStatus,
  onPipelineComplete?: () => void,
  /** Render the page again on the server: pages were added, or the set moved to another phase. */
  onRefresh?: () => void,
  /** The set has a result, which it keeps while it is analyzed again. */
  hasResult = false,
): NoteSetState {
  const [jobs, setJobs] = useState<SplitJob[]>([])
  // Seed with non-terminal server pages so polling resumes after page reload
  const [pages, setPages] = useState<PageEntry[]>(() =>
    initialServerPages.filter(
      (p) => p.cleanStatus !== "done" && p.cleanStatus !== "failed",
    ),
  )
  const [noteSetMeta, setNoteSetMeta] = useState<NoteSetMetaState | null>(null)
  const [pipelineStatus, setPipelineStatus] = useState<PipelineStatus>(() =>
    serverPipelineStatus != null && !isTerminalPipeline(serverPipelineStatus)
      ? serverPipelineStatus
      : null,
  )
  const [pipelineActive, setPipelineActive] = useState(() =>
    serverPipelineStatus != null && !isTerminalPipeline(serverPipelineStatus),
  )
  const [splitPagesAccumulated, setSplitPagesAccumulated] = useState(0)
  // Byte-upload ledger for the current drop, keyed by jobId. Survives the
  // `jobs` prune so the aggregate bar's total never shrinks mid-batch.
  const [uploadBatch, setUploadBatch] = useState<Record<string, UploadBatchEntry>>({})
  // When the user triggers a reprocess, the server's pipeline_status write
  // may lag a few seconds behind the click (especially on the /reextract
  // route where the DB update is preceded by a bunch of resets). Without a
  // grace window the first poll reads a stale "done" and snaps the UI back
  // to idle. `triggerGuardUntil` marks a deadline before which we ignore
  // terminal statuses from the server.
  const triggerGuardUntil = useRef<number>(0)

  // Line the tracked pages up with each new server render: a finished copy
  // gives way to the server's (it carries what analysis wrote since), and
  // pages a split landed are tracked from now on.
  useEffect(() => {
    setPages((prev) => syncTrackedPages(prev, initialServerPages))
  }, [initialServerPages])

  // The one polling loop (docs/spec/processing-pipeline.md, *Client
  // safe-to-leave contract*): one small request per tick to
  // /api/ingest/progress, every 3 s for a minute and then every 10 s, nothing
  // while the tab is hidden. The page is rendered again only when pages were
  // added or the set moved to another phase.
  const pagesRef = useRef(pages)
  pagesRef.current = pages
  const jobsRef = useRef(jobs)
  jobsRef.current = jobs
  const knownPageCountRef = useRef(initialServerPages.length)
  knownPageCountRef.current = initialServerPages.length
  const pipelineActiveRef = useRef(pipelineActive)
  pipelineActiveRef.current = pipelineActive
  const onPipelineCompleteRef = useRef(onPipelineComplete)
  onPipelineCompleteRef.current = onPipelineComplete
  const hasResultRef = useRef(hasResult)
  hasResultRef.current = hasResult
  const onRefreshRef = useRef(onRefresh)
  onRefreshRef.current = onRefresh
  // A set with no pages that stays empty stops asking (see EMPTY_SET_TICKS);
  // the first page this tab adds starts the loop again.
  const [emptyStopped, setEmptyStopped] = useState(false)
  useEffect(() => {
    if (pages.length > 0) setEmptyStopped(false)
  }, [pages.length])

  // The phase as the server last said it, for the other places that show the
  // set's step (processing-steps.ts): not the optimistic status a click sets.
  const [serverStep, setServerStep] = useState<string | null>(serverPipelineStatus)
  useEffect(() => setServerStep(serverPipelineStatus), [serverPipelineStatus])
  // Another place saw this set at another step while this page was not
  // watching it (a run started in another tab, pages sorted in): ask once.
  const [checkOnce, setCheckOnce] = useState(false)
  const checkOnceRef = useRef(checkOnce)
  checkOnceRef.current = checkOnce
  // Ask now instead of at the next tick, while the loop runs.
  const pollNowRef = useRef<(() => void) | null>(null)

  const hasUnfinished = pages.some((p) => !isFinished(p.cleanStatus))
  const shouldPoll = (hasUnfinished || pipelineActive || checkOnce) && !(emptyStopped && pages.length === 0)

  useEffect(() => {
    if (!shouldPoll) return
    let cancelled = false
    let inFlight = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const startedAt = Date.now()
    let lastPhase: string | null = null
    let lastRefreshCount: number | null = null
    let emptyTicks = 0

    const poll = async (): Promise<boolean> => {
      const res = await fetch("/api/ingest/progress", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ noteSetId, ids: pagesToAsk(pagesRef.current) }),
      })
      if (!res.ok || cancelled) return true
      const progress = (await res.json()) as NoteSetProgress
      if (cancelled) return true

      if (progress.pages.length > 0) {
        const byId = new Map(progress.pages.map((p) => [p.id, p]))
        setPages((prev) =>
          prev.map((page) => {
            const fresh = byId.get(page.id)
            return fresh ? applyProgress(page, fresh) : page
          }),
        )
      }

      const uploading = jobsRef.current.some(
        (j) => j.status === "queued" || j.status === "uploading" || j.status === "splitting",
      )
      if (progress.pageCount === 0 && pagesRef.current.length === 0 && !uploading) {
        if (++emptyTicks >= EMPTY_SET_TICKS) {
          setEmptyStopped(true)
          return false
        }
      } else {
        emptyTicks = 0
      }

      const serverStatus = progress.pipelineStatus as PipelineStatus
      const serverTerminal = isTerminalPipeline(serverStatus)
      setServerStep(serverStatus)
      // Right after a reprocess click the server may still say "done" for a
      // few seconds; hold the optimistic status until it catches up.
      const inTriggerGuard = serverTerminal && Date.now() < triggerGuardUntil.current
      if (inTriggerGuard) return true
      if (!serverTerminal) triggerGuardUntil.current = 0
      // Asked because another place saw the set being processed: watch it from
      // here too. A set that turns out to be done is left as it is.
      const joining = checkOnceRef.current && !pipelineActiveRef.current && !serverTerminal
      if (checkOnceRef.current) setCheckOnce(false)
      if (joining) setPipelineActive(true)

      const reason = refreshReason({
        knownPageCount: knownPageCountRef.current,
        serverPageCount: progress.pageCount,
        uploading,
        lastPhase,
        phase: progress.pipelineStatus,
        hasResult: hasResultRef.current,
      })
      lastPhase = progress.pipelineStatus
      if (reason === "phase") {
        onRefreshRef.current?.()
      } else if (reason === "pages" && progress.pageCount !== lastRefreshCount) {
        lastRefreshCount = progress.pageCount
        onRefreshRef.current?.()
      }

      if (pipelineActiveRef.current || joining) {
        setPipelineStatus(serverStatus)
        setNoteSetMeta({
          title: progress.title,
          composer: progress.composer,
          lyricist: progress.lyricist,
          arranger: progress.arranger,
          recordingArtist: progress.recordingArtist,
          metadata: progress.metadata,
        })
        if (serverTerminal) {
          setPipelineActive(false)
          onPipelineCompleteRef.current?.()
          return false
        }
      }
      return true
    }

    const tick = async () => {
      if (cancelled || inFlight || document.hidden) return
      inFlight = true
      let again = true
      try {
        again = await poll()
      } catch {
        // Offline or a deploy: try again on the next tick.
      } finally {
        inFlight = false
      }
      if (again && !cancelled) timer = setTimeout(() => void tick(), progressDelay(Date.now() - startedAt))
    }

    // A hidden tab asks nothing; it catches up the moment it is shown.
    const onVisible = () => {
      if (document.hidden) return
      clearTimeout(timer)
      void tick()
    }
    document.addEventListener("visibilitychange", onVisible)
    pollNowRef.current = onVisible
    timer = setTimeout(() => void tick(), checkOnceRef.current ? 0 : PROGRESS_FAST_MS)
    return () => {
      cancelled = true
      clearTimeout(timer)
      pollNowRef.current = null
      document.removeEventListener("visibilitychange", onVisible)
    }
  }, [shouldPoll, noteSetId])

  // Keep the other places that show this set's step in step with this page
  // (the activity pill, the list pages): each asks at once when the other
  // sees another step. Left out while this tab still uploads into the set,
  // which the pill does not count as processing.
  const uploadingNow = jobs.some((j) => j.status === "queued" || j.status === "uploading" || j.status === "splitting")
  const stepView = useMemo<StepView>(
    () => (serverStep && !isTerminalPipeline(serverStep) && !uploadingNow ? { [noteSetId]: serverStep } : {}),
    [serverStep, uploadingNow, noteSetId],
  )
  const askNow = useCallback(() => {
    if (!pipelineActiveRef.current) {
      checkOnceRef.current = true
      setCheckOnce(true)
    }
    pollNowRef.current?.()
  }, [])
  const coversThisSet = useCallback((id: string) => id === noteSetId, [noteSetId])
  useProcessingSteps(stepView, askNow, coversThisSet)

  // When all pages transition to done, activate pipeline polling
  useEffect(() => {
    if (pages.length === 0) return
    const allDone = pages.every((p) => p.cleanStatus === "done" || p.cleanStatus === "failed")

    if (allDone) {
      setPipelineActive(true)
    }
  }, [pages])

  // Reset the accumulator once the upload session ends (every job has cleared
  // out of the array). The next upload starts fresh from 0.
  useEffect(() => {
    if (jobs.length === 0) {
      setSplitPagesAccumulated(0)
      setUploadBatch({})
    }
  }, [jobs.length])

  const addJob = useCallback((jobId: string, fileName: string, fileSize: number) => {
    setJobs((prev) => [
      ...prev,
      {
        jobId,
        fileName,
        fileType: "image" as const,
        totalPages: 0,
        // Seed from the dropped File's size so the aggregate upload bar has a
        // stable denominator across the whole batch from the first frame,
        // before each file is individually identified.
        totalBytes: fileSize,
        pagesUploaded: 0,
        currentPage: 0,
        status: "queued" as const,
      },
    ])
    setUploadBatch((prev) => {
      // A drop that lands after the previous batch already finished uploading
      // starts its own fresh 0→100% — don't accumulate onto the completed one
      // (whose jobs may still be lingering in the array pre-prune). Files
      // dropped together, or onto a batch still mid-upload, extend it.
      const entries = Object.values(prev)
      const priorBatchComplete =
        entries.length > 0 &&
        entries.every((e) => e.done || e.sentBytes >= e.totalBytes)
      const base = priorBatchComplete ? {} : prev
      return {
        ...base,
        [jobId]: { totalBytes: fileSize, sentBytes: 0, done: false },
      }
    })
  }, [])

  const startJob = useCallback((jobId: string) => {
    setJobs((prev) =>
      prev.map((j) =>
        j.jobId === jobId ? { ...j, status: "uploading" as const } : j,
      ),
    )
  }, [])

  const identifyJob = useCallback(
    (
      jobId: string,
      fileType: "image" | "pdf",
      totalPages: number,
      totalBytes: number,
    ) => {
      setJobs((prev) =>
        prev.map((j) =>
          j.jobId === jobId
            ? {
                ...j,
                fileType,
                totalPages,
                totalBytes,
                status: fileType === "pdf" ? "splitting" as const : "uploading" as const,
              }
            : j,
        ),
      )
    },
    [],
  )

  const setUploadProgress = useCallback((jobId: string, percentage: number) => {
    setJobs((prev) =>
      prev.map((j) =>
        j.jobId === jobId ? { ...j, uploadProgress: percentage } : j,
      ),
    )
    setUploadBatch((prev) => {
      const entry = prev[jobId]
      if (!entry || entry.done) return prev
      const clamped = Math.max(0, Math.min(100, percentage))
      return {
        ...prev,
        [jobId]: { ...entry, sentBytes: (entry.totalBytes * clamped) / 100 },
      }
    })
  }, [])

  const pageUploading = useCallback((jobId: string, page: number, total: number) => {
    setJobs((prev) =>
      prev.map((j) =>
        j.jobId === jobId
          ? { ...j, currentPage: page, totalPages: total }
          : j,
      ),
    )
  }, [])

  const pageReady = useCallback(
    (jobId: string, pageId: string, pageName: string) => {
      setPages((prev) => {
        // Remove first temp placeholder for this job (if any)
        let removedPlaceholder = false
        const filtered = prev.filter((p) => {
          if (!removedPlaceholder && p.jobId === jobId && p.id.startsWith("tmp-")) {
            removedPlaceholder = true
            if (p.localPreviewUrl) URL.revokeObjectURL(p.localPreviewUrl)
            return false
          }
          return true
        })
        return [
          ...filtered,
          {
            id: pageId,
            name: pageName,
            jobId,
            cleanStatus: "pending" as const,
            activeStage: null,
          },
        ]
      })
      setJobs((prev) =>
        prev.map((j) =>
          j.jobId === jobId
            ? { ...j, pagesUploaded: j.pagesUploaded + 1 }
            : j,
        ),
      )
      setSplitPagesAccumulated((n) => n + 1)
    },
    [],
  )

  const pageQueued = useCallback(
    (jobId: string, pageId: string, pageName: string) => {
      setPipelineStatus("file_processing")
      setPages((prev) => [
        ...prev,
        {
          id: pageId,
          name: pageName,
          jobId,
          cleanStatus: "queued",
          activeStage: null,
        },
      ])
      setJobs((prev) =>
        prev.map((j) =>
          j.jobId === jobId
            ? { ...j, pagesUploaded: j.pagesUploaded + 1 }
            : j,
        ),
      )
      setSplitPagesAccumulated((n) => n + 1)
    },
    [],
  )

  const pageProcessing = useCallback(
    (jobId: string, pageId: string, pageName: string, localPreviewUrl?: string) => {
      setPipelineStatus("file_processing")
      setPages((prev) => {
        const exists = prev.some((p) => p.id === pageId)
        if (exists) {
          // Transition existing queued page to cleaning
          return prev.map((p) =>
            p.id === pageId ? { ...p, cleanStatus: "cleaning" as const, activeStage: null } : p,
          )
        }
        // Add new page (single image path)
        return [
          ...prev,
          {
            id: pageId,
            name: pageName,
            jobId,
            cleanStatus: "cleaning" as const,
            activeStage: null,
            localPreviewUrl,
          },
        ]
      })
      setJobs((prev) =>
        prev.map((j) =>
          j.jobId === jobId
            ? { ...j, pagesUploaded: j.pagesUploaded + 1 }
            : j,
        ),
      )
    },
    [],
  )

  const pageDone = useCallback(
    (pageId: string) => {
      setPages((prev) =>
        prev.map((p) =>
          p.id === pageId ? { ...p, cleanStatus: "done", activeStage: null } : p,
        ),
      )
    },
    [],
  )

  // Mark a file's byte upload as fully accounted for in the ledger, so it keeps
  // contributing its full bytes + file count after the job prunes from `jobs`.
  const markBatchEntryDone = useCallback((jobId: string) => {
    setUploadBatch((prev) => {
      const entry = prev[jobId]
      if (!entry) return prev
      return { ...prev, [jobId]: { ...entry, sentBytes: entry.totalBytes, done: true } }
    })
  }, [])

  const jobDone = useCallback(
    (jobId: string) => {
      setJobs((prev) =>
        prev.map((j) =>
          j.jobId === jobId ? { ...j, status: "complete" as const } : j,
        ),
      )
      markBatchEntryDone(jobId)
      // Remove completed job after a brief delay
      setTimeout(() => {
        setJobs((prev) => prev.filter((j) => j.jobId !== jobId))
      }, 3000)
    },
    [markBatchEntryDone],
  )

  const jobError = useCallback(
    (jobId: string, message: string) => {
      setJobs((prev) =>
        prev.map((j) =>
          j.jobId === jobId
            ? { ...j, status: "error" as const, errorMessage: message }
            : j,
        ),
      )
      markBatchEntryDone(jobId)
    },
    [markBatchEntryDone],
  )

  /** Clear client-side page state so fresh server data takes over on next render. */
  const resetPages = useCallback(() => {
    setPages([])
    setPipelineStatus(null)
    setNoteSetMeta(null)
    setPipelineActive(false)
  }, [])

  /** Start polling for pipeline status updates (used after triggering a reprocess). */
  const startPipelinePolling = useCallback((initialStatus: PipelineStatus = "analyzing") => {
    // 10s covers the slowest observed gap between click and the server's
    // first pipeline_status write (e.g. the reextract route's reset block).
    triggerGuardUntil.current = Date.now() + 10_000
    setPipelineActive(true)
    setPipelineStatus(initialStatus)
  }, [])

  const markPagesReprocessing = useCallback(
    (entries: Array<{ id: string; name: string }>) => {
      if (entries.length === 0) return
      setPages((prev) => {
        // Anything already in client state gets bumped back to "cleaning";
        // anything not yet tracked (the common "done note-set" case, where
        // the hook's initial filter dropped all pages) gets inserted so the
        // polling loop will start querying it. Without this step the hook's
        // `pages` stays empty and polling has nothing to ask about, so the
        // per-file animation doesn't light up until a full page reload.
        const byId = new Map(prev.map((p) => [p.id, p]))
        for (const entry of entries) {
          const existing = byId.get(entry.id)
          if (existing) {
            byId.set(entry.id, { ...existing, cleanStatus: "cleaning", activeStage: null })
          } else {
            byId.set(entry.id, {
              id: entry.id,
              name: entry.name,
              jobId: "",
              cleanStatus: "cleaning",
              activeStage: null,
            })
          }
        }
        return Array.from(byId.values())
      })
    },
    [],
  )

  const uploadStats = useMemo<UploadStats>(() => {
    const entries = Object.values(uploadBatch)
    let uploadedBytes = 0
    let totalBytes = 0
    let filesUploaded = 0
    for (const entry of entries) {
      totalBytes += entry.totalBytes
      uploadedBytes += entry.sentBytes
      if (entry.done || entry.sentBytes >= entry.totalBytes) filesUploaded += 1
    }
    return {
      uploadedBytes,
      totalBytes,
      filesUploaded,
      totalFiles: entries.length,
      complete: entries.length > 0 && filesUploaded === entries.length,
    }
  }, [uploadBatch])

  return {
    jobs,
    pages,
    noteSetMeta,
    pipelineStatus,
    splitPagesAccumulated,
    uploadStats,
    addJob,
    startJob,
    identifyJob,
    setUploadProgress,
    pageUploading,
    pageQueued,
    pageReady,
    pageProcessing,
    pageDone,
    jobDone,
    jobError,
    resetPages,
    startPipelinePolling,
    markPagesReprocessing,
  }
}
