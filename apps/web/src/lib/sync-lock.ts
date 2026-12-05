/**
 * The rule that a set the Styreportalen sync holds is left alone: while it
 * waits in the queue or uploads (lib/external/sync-queue.ts), no action and
 * no pipeline step may change it, or the archive gets a set that no longer
 * matches what the director approved. The lock ends when the sync does
 * (done, failed, or "Avbryt").
 *
 * Pure, so the pipeline can use it without the auth layer that
 * lib/note-set-access.ts (the actions' checks) brings in.
 */

/** The `note_sets.external_ingest_status` values that lock a set. */
export const SYNC_LOCKED_STATUSES = ["queued", "running"] as const

/** Whether a set with this sync status is held by the sync. */
export function isSyncLocked(status: string | null | undefined): boolean {
  return status === "queued" || status === "running"
}

export const SYNC_LOCKED_MESSAGE =
  "Notesettet lastes opp til Styreportalen. Vent til opplastingen er ferdig, eller avbryt den."
