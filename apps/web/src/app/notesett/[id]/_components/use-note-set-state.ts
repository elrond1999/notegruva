"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { getFileStatuses, getNoteSetStatus } from "../actions"
import type {
  SplitJob,
  PageEntry,
  PageCleanStatus,
  FileStageName,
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

const validStageNames = new Set<FileStageName>(["clean", "orient", "extract"])
function toFileStageName(value: string | null): FileStageName | null {
  if (value != null && validStageNames.has(value as FileStageName)) return value as FileStageName
  return null
}

const TERMINAL_PIPELINE_STATUSES = new Set(["done", "failed"])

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
    serverPipelineStatus != null && !TERMINAL_PIPELINE_STATUSES.has(serverPipelineStatus)
      ? serverPipelineStatus
      : null,
  )
  const [pipelineActive, setPipelineActive] = useState(() =>
    serverPipelineStatus != null && !TERMINAL_PIPELINE_STATUSES.has(serverPipelineStatus),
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

  // Poll for status updates on non-terminal pages OR while pipeline is active
  useEffect(() => {
    const nonTerminal = pages.filter(
      (p) => p.cleanStatus === "queued" || p.cleanStatus === "pending" || p.cleanStatus === "cleaning",
    )
    const hasFilesProcessing = nonTerminal.length > 0
    const shouldPoll = hasFilesProcessing || pipelineActive

    if (!shouldPoll) return

    const interval = setInterval(async () => {
      // During file processing: poll non-terminal pages
      // During pipeline settling: poll ALL pages to pick up duplicateOfId, extract
      const idsToCheck = hasFilesProcessing
        ? nonTerminal.map((p) => p.id)
        : pages.filter((p) => !p.id.startsWith("tmp-")).map((p) => p.id)

      if (idsToCheck.length > 0) {
        const statuses = await getFileStatuses(idsToCheck, noteSetId)
        const statusMap = new Map(statuses.map((s) => [s.id, s]))

        setPages((prev) =>
          prev.map((page) => {
            const fresh = statusMap.get(page.id)
            if (!fresh) return page

            const statusMapping: Record<string, PageCleanStatus> = {
              done: "done",
              failed: "failed",
              processing: "cleaning",
              pending: "queued",
            }

            const newStatus = statusMapping[fresh.status] ?? page.cleanStatus
            const isTerminal = newStatus === "done" || newStatus === "failed"

            return {
              ...page,
              cleanStatus: newStatus,
              activeStage: isTerminal ? null : toFileStageName(fresh.activeStage),
              analysis:
                fresh.status === "done"
                  ? (fresh.cleanAnalysis as PageEntry["analysis"])
                  : page.analysis,
              errorMessage:
                fresh.status === "failed"
                  ? (fresh.errorMessage ?? "Ukjent feil")
                  : page.errorMessage,
              duplicateOfId: fresh.duplicateOfId,
              ignoredAt: fresh.ignoredAt,
              rescanRequestedAt: fresh.rescanRequestedAt,
              pageApprovedAt: fresh.pageApprovedAt,
              hasOriginal: fresh.hasOriginal,
              scanCut: fresh.scanCut,
              extract: fresh.extract as PageEntry["extract"],
              pageCategory: fresh.pageCategory,
              pageCategorySource: fresh.pageCategorySource,
              assignedInstrument: fresh.assignedInstrument as PageEntry["assignedInstrument"],
              assignedInstrumentSource: fresh.assignedInstrumentSource,
            }
          }),
        )
      }

      // Poll note-set pipeline status when files are all done
      if (pipelineActive) {
        const nsStatus = await getNoteSetStatus(noteSetId)
        const serverStatus = nsStatus.pipelineStatus as PipelineStatus
        const serverTerminal = serverStatus != null && TERMINAL_PIPELINE_STATUSES.has(serverStatus)
        const inTriggerGuard = Date.now() < triggerGuardUntil.current

        if (serverTerminal && inTriggerGuard) {
          // Server hasn't reflected the user's reprocess trigger yet.
          // Hold the optimistic client status so the spinner doesn't flash
          // back to idle. We'll pick up the real state on the next poll.
        } else {
          // Once we've observed a non-terminal server state the trigger is
          // live — clear the guard so the eventual "done" can land.
          if (!serverTerminal) triggerGuardUntil.current = 0
          setPipelineStatus(serverStatus)
          setNoteSetMeta({
            title: nsStatus.title,
            composer: nsStatus.composer,
            lyricist: nsStatus.lyricist,
            arranger: nsStatus.arranger,
            recordingArtist: nsStatus.recordingArtist,
            metadata: nsStatus.metadata,
          })
          if (serverTerminal) {
            setPipelineActive(false)
            onPipelineComplete?.()
          }
        }
      }
    }, 3000)

    return () => clearInterval(interval)
  }, [pages, pipelineActive, noteSetId, onPipelineComplete])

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
