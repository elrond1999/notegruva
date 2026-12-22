"use client"

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react"
import { useRouter } from "next/navigation"
import {
  createSaveQueue,
  NOTHING_SAVING,
  type SavePatch,
  type SaveRequest,
  type SaveStatus,
  type SaveSubject,
} from "./save-queue"

/**
 * This tab's save queue (save-queue.ts). It lives outside React, so it goes on
 * when the page that started a save is left. On the server it stays empty:
 * only event handlers and effects touch it.
 */
export const saveQueue = createSaveQueue()

const nothingSaving = (): SaveStatus => NOTHING_SAVING

/** What is on its way, over every page, for an indicator. */
export function useSaveStatus(): SaveStatus {
  return useSyncExternalStore(saveQueue.subscribe, saveQueue.status, nothingSaving)
}

/**
 * Run `step` once everything on its way is saved. For a step that reads what
 * the changes before it stored (a new analysis, an upload, a merge): it does
 * not go through the queue itself, so it could overtake them.
 */
export async function afterSaves<R>(step: () => Promise<R>): Promise<R> {
  await saveQueue.settled()
  return step()
}

/** A page's way into the queue. The same object for as long as the page shows. */
export interface ViewSaves<T> {
  save: <R>(request: SaveRequest<T, R>) => void
  /** As `save`, for the one who asks and waits for the answer (a rename the
   *  server may question). Rejects with the message when it failed. */
  ask: <R>(request: Omit<SaveRequest<T, R>, "onSaved" | "onFailed">) => Promise<R>
  /** A lightbox opens over the page (`SaveQueue.hold`); call the answer when it closes. */
  hold: () => () => void
}

/**
 * The queue as one page uses it. `view` names the data the page shows
 * (`set:<id>`, `staging`), `about` is what an error elsewhere says it is
 * about, and `serverData` is that data as served: a new object means a new
 * server render, which takes over every change saved before it. When the
 * page's last save is in, the page is refreshed once, so what the server
 * worked out (voice counts, order, status) replaces the guess.
 */
export function useSaveView<T>(
  view: string,
  about: SaveSubject,
  serverData: unknown,
): { saves: ViewSaves<T>; patches: readonly SavePatch<T>[] } {
  const router = useRouter()
  // The same on the server, where the queue is always empty.
  const read = () => saveQueue.viewState<T>(view)
  const { patches, needsRefresh } = useSyncExternalStore(saveQueue.subscribe, read, read)

  // Before the paint, so the old change is never drawn over the new data.
  useLayoutEffect(() => saveQueue.show(view, serverData), [view, serverData])

  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    const leave = saveQueue.enter(view)
    return () => {
      mounted.current = false
      leave()
    }
  }, [view])

  useEffect(() => {
    // Asked again here: the data this render came with may have settled it.
    if (needsRefresh && saveQueue.viewState(view).needsRefresh) router.refresh()
  }, [needsRefresh, router, view])

  const aboutRef = useRef(about)
  aboutRef.current = about

  const save = useCallback(
    <R,>(request: SaveRequest<T, R>) =>
      saveQueue.add<T, R>(view, aboutRef.current, {
        ...request,
        // The page may be gone by then. Its error is then the queue's to show.
        onSaved: (result) => {
          if (mounted.current) request.onSaved?.(result)
        },
        onFailed: (message) => (mounted.current ? request.onFailed?.(message) : false),
      }),
    [view],
  )

  const saves = useMemo<ViewSaves<T>>(
    () => ({
      save,
      ask: <R,>(request: Omit<SaveRequest<T, R>, "onSaved" | "onFailed">) =>
        new Promise<R>((resolve, reject) =>
          save<R>({
            ...request,
            onSaved: resolve,
            onFailed: (message) => {
              reject(new Error(message))
              return true
            },
          }),
        ),
      hold: () => saveQueue.hold(view),
    }),
    [save, view],
  )

  return { saves, patches }
}
