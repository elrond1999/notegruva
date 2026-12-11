"use client"

import { useState } from "react"
import { unstable_rethrow, useRouter } from "next/navigation"
import { undoGatheredPages } from "@/app/gather/actions"
import { errorMessage } from "@/lib/error-message"
import type { UndoableGather } from "@/lib/text-gather-types"
import { GatheredBanner } from "./gathered-banner"

/** The banner with the real action; the page refreshes after it. */
export function GatheredItem({ noteSetId, gather }: { noteSetId: string; gather: UndoableGather }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const undo = async () => {
    setBusy(true)
    setError(null)
    try {
      const result = await undoGatheredPages(noteSetId, gather.id)
      if ("error" in result) setError(result.error)
      else router.refresh()
    } catch (err) {
      // The set only held gathered pages: the action goes to the staging area.
      unstable_rethrow(err)
      setError(errorMessage(err, "Kunne ikke angre"))
    } finally {
      setBusy(false)
    }
  }
  return <GatheredBanner gather={gather} busy={busy} error={error} onUndo={undo} />
}
