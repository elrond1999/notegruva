"use client"

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import type { PageEntry } from "@/app/_components/types"
import type { ExpectedInstrument } from "./voice-validation-summary"
import { errorMessage } from "@/lib/error-message"
import {
  dismissError as dismissSavesError,
  emptySaves,
  failureOf,
  finishSave,
  pruneSaved,
  runningCount,
  startSave,
  type SavePatch,
  type SavesState,
} from "./background-saves"

/** What the set's page shows that a small change can patch before it is saved. */
export interface SetView {
  pages: PageEntry[]
  coverFileId: string | null
  expectedInstruments: ExpectedInstrument[] | null
}

export interface SaveRequest<R> {
  /** Said when the save fails and the server gave no words of its own. */
  failText: string
  /** The change as the page should show it now. */
  patch?: SavePatch<SetView>
  run: () => Promise<R>
  /** After the server has it, with its answer (a link to where pages went). */
  onSaved?: (result: R) => void
  /** After a failure, for what the patch does not cover (a banner hidden by hand). */
  onFailed?: () => void
}

export interface BackgroundSaves {
  save: <R>(request: SaveRequest<R>) => void
  /** Count a save something else started (the lightbox's verdicts). */
  track: (failText: string, saving: Promise<unknown>) => void
  running: number
  error: string | null
  dismissError: () => void
}

/** Provided by the set's page; the staging area has none and calls its actions as before. */
export const BackgroundSavesContext = createContext<BackgroundSaves | null>(null)

export function useBackgroundSavesContext(): BackgroundSaves | null {
  return useContext(BackgroundSavesContext)
}

const LEAVE_WHILE_SAVING = "Endringer lagres fortsatt. Vil du forlate siden?"

/**
 * The set page's queue of small changes. `serverData` is the page's data as
 * served: a new object means a new server render, which takes over every
 * change saved before it. When the last save is in, the page is refreshed
 * once, so what the server worked out (voice counts, order, status) replaces
 * the guess. Next.js runs one tab's server actions one at a time, so the
 * saves reach the server in the order they were made.
 */
export function useBackgroundSaves(serverData: unknown) {
  const router = useRouter()
  const [state, setState] = useState<SavesState<SetView>>(emptySaves)
  const running = runningCount(state)
  const hasSaved = state.saves.some((s) => s.state === "saved")

  useEffect(() => {
    setState((prev) => pruneSaved(prev))
  }, [serverData])

  // One refresh when the last save is in. Not again until a new save lands:
  // the refresh's render prunes the saved ones, so `hasSaved` goes false.
  const refreshed = useRef(false)
  useEffect(() => {
    if (running === 0 && hasSaved && !refreshed.current) {
      refreshed.current = true
      router.refresh()
    }
    if (running > 0 || !hasSaved) refreshed.current = false
  }, [running, hasSaved, router])

  // Saves go on when the member moves within the app; only closing the tab
  // or reloading would cut them off.
  useEffect(() => {
    if (running === 0) return
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = LEAVE_WHILE_SAVING
      return LEAVE_WHILE_SAVING
    }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [running])

  const nextId = useRef(1)
  const save = useCallback(<R,>(request: SaveRequest<R>) => {
    const id = nextId.current++
    setState((prev) => ({ ...startSave(prev, request.failText, request.patch, id).state, error: null }))
    request.run().then(
      (result) => {
        const failure = failureOf(result)
        setState((prev) => finishSave(prev, id, failure))
        if (failure === null) request.onSaved?.(result)
        else request.onFailed?.()
      },
      (err: unknown) => {
        setState((prev) => finishSave(prev, id, errorMessage(err, request.failText)))
        request.onFailed?.()
      },
    )
  }, [])

  const track = useCallback(
    (failText: string, saving: Promise<unknown>) => save({ failText, run: () => saving }),
    [save],
  )

  const dismissError = useCallback(() => setState((prev) => dismissSavesError(prev)), [])

  const api: BackgroundSaves = { save, track, running, error: state.error, dismissError }
  return { api, saves: state.saves }
}
