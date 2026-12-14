"use client"

import { useEffect } from "react"
import { BulkSyncView } from "./bulk-sync-view"
import type { BulkSyncRun } from "@/app/_components/bulk-sync-model"
import { resumeBulkRun, resumeBulkSync, useBulkSync, type BulkSyncSet } from "./use-bulk-sync"

/**
 * The home page's view of a bulk upload: the run the selection bar's "Last
 * opp til Styreportalen" started for the ticked sets (docs/use-cases.md,
 * *Workflow* → *5*), followed again after a reload or in another tab.
 * Director-only; the page leaves it out for members.
 */
export function BulkSync({
  syncing,
  run,
}: {
  /** Sets the server is uploading or has queued now, shown as a run in progress. */
  syncing: Array<BulkSyncSet & { queued: boolean }>
  /** The org's stored bulk upload, when one is checked or waits for an answer. */
  run: BulkSyncRun | null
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
  // the page at once.
  useEffect(() => {
    // Unless sets were left out as not approved: that note stays until closed.
    if (bulk.phase === "finished" && bulk.notApproved.length === 0) bulk.dismiss()
  }, [bulk.phase, bulk.dismiss, bulk.notApproved.length])
  return (
    <BulkSyncView
      state={bulk}
      onConfirmVoices={(keys, targets) => void bulk.confirmVoices(keys, targets)}
      onCancel={() => void bulk.cancel()}
      onDismiss={bulk.dismiss}
      onLoginDone={bulk.loginDone}
    />
  )
}
