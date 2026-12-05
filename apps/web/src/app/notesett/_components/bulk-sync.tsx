"use client"

import { useEffect } from "react"
import { BulkSyncView } from "./bulk-sync-view"
import type { BulkSyncRun } from "@/app/_components/bulk-sync-model"
import { resumeBulkRun, resumeBulkSync, useBulkSync, type BulkSyncSet } from "./use-bulk-sync"

/**
 * The home page's bulk upload: every approved set to Styreportalen in one go,
 * so the director does not open them one by one after someone else approved
 * them (docs/use-cases.md, *Workflow* → *5*). Director-only; the page leaves
 * it out for members.
 */
export function BulkSync({
  sets,
  syncing,
  run,
  sessionCaptured,
}: {
  /** Sets that are approved and not yet uploaded, in page order. */
  sets: BulkSyncSet[]
  /** Sets the server is uploading or has queued now, shown as a run in progress. */
  syncing: Array<BulkSyncSet & { queued: boolean }>
  /** The org's stored bulk upload, when one is checked or waits for an answer. */
  run: BulkSyncRun | null
  /** Whether a Styreportalen login is stored; without one the run logs in first. */
  sessionCaptured: boolean
}) {
  const bulk = useBulkSync()
  const syncingKey = syncing.map((s) => s.id).join(",")
  useEffect(() => {
    resumeBulkSync(syncing)
    // Only when the set of syncing ids changes, not on every render's new array.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncingKey])
  // A run started before this page was loaded (the director left during the
  // check or before answering) is shown again, question and all.
  useEffect(() => {
    resumeBulkRun(run)
    // Only when the run or its state changes, not on every render's new object.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run?.id, run?.state])
  // The header's queue pill tells how the run ended, so a finished run leaves
  // the page at once and the start button comes back.
  useEffect(() => {
    // Unless sets were left out as not approved: that note stays until closed.
    if (bulk.phase === "finished" && bulk.notApproved.length === 0) bulk.dismiss()
  }, [bulk.phase, bulk.dismiss, bulk.notApproved.length])
  return (
    <BulkSyncView
      approvedCount={sets.length}
      state={bulk}
      onStart={(pages) => void bulk.start(sets, !sessionCaptured, pages)}
      onConfirmVoices={(keys, targets) => void bulk.confirmVoices(keys, targets)}
      onCancel={() => void bulk.cancel()}
      onDismiss={bulk.dismiss}
      onLoginDone={bulk.loginDone}
    />
  )
}
