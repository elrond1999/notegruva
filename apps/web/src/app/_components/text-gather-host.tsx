"use client"

import { useMemo, useRef, type ReactNode } from "react"
import { gatherCount, gatherIntoSet } from "@/app/gather/actions"
import type { GatherLine } from "@/lib/text-gather-types"
import { afterSaves } from "./use-save-queue"
import { TextGatherContext, type Gathered, type TextGatherHost } from "./use-text-gather"

/** Lets the lightboxes inside gather pages by a line of text, with the real
 *  server calls. `enabled` is the org's `gather` flag and, on a set, whether its
 *  pages can be moved now. */
export function TextGatherProvider({
  enabled,
  onSet,
  onGathered,
  children,
}: {
  enabled: boolean
  onSet: string | null
  onGathered: (result: Gathered) => void
  children: ReactNode
}) {
  const onGatheredRef = useRef(onGathered)
  onGatheredRef.current = onGathered
  const host = useMemo<TextGatherHost | null>(
    () =>
      enabled
        ? {
            onSet,
            loadLines: async (fileId, signal) => {
              const query = onSet ? `?set=${encodeURIComponent(onSet)}` : ""
              const res = await fetch(`/api/files/${fileId}/lines${query}`, { signal })
              return res.ok ? ((await res.json()) as GatherLine[]) : []
            },
            count: (fileId, texts) => gatherCount(fileId, onSet, texts),
            gather: (request) => afterSaves(() => gatherIntoSet(onSet, request)),
            onGathered: (result) => onGatheredRef.current(result),
          }
        : null,
    [enabled, onSet],
  )
  return <TextGatherContext.Provider value={host}>{children}</TextGatherContext.Provider>
}
