import { NOTE_SET_STATUS_TEXT, processingStep, stepCountText } from "@/lib/note-set-status"
import { finishedKey, isActive, pillLabel, queuePill, type SyncQueueItem } from "./sync-queue-model"

/**
 * The header's activity pill as data: everything the server is doing for the
 * org right now (`GET /api/activity`), and the pure rules that turn it into
 * one pill. Files arriving (from the printer, e-mail or an upload), note sets
 * being read and sorted, and the Styreportalen queue all show in the same
 * place, on every page, and only while they run (or just ended). No React and
 * no server code, so the route, the pill and the tests share it.
 */

/** A batch of files still arriving, or waiting to be sorted. */
export interface IntakeItem {
  id: string
  /** Where the files come from: "sftp" (the printer), "email" or "upload". */
  channel: string
  /** `receiving`: files still arrive. `sorting`: the batch is closed and being sorted into note sets. */
  state: "receiving" | "sorting"
  /** Files received so far. */
  files: number
  /** Pages in those files, and how many of them are read. */
  pages: number
  processed: number
}

/** A note set the pipeline is reading now. */
export interface ProcessingItem {
  id: string
  title: string | null
  pipelineStatus: string
}

/** What `GET /api/activity` answers. */
export interface Activity {
  intake: IntakeItem[]
  processing: ProcessingItem[]
  sync: SyncQueueItem[]
}

export const NO_ACTIVITY: Activity = { intake: [], processing: [], sync: [] }

/** What the pill says, or null when it is hidden. */
export interface ActivityPill {
  kind: "confirm" | "intake" | "processing" | "uploading" | "failed" | "done"
  /** The full text, for a wide screen and the screen reader. */
  label: string
  /** The number shown alone next to the mark on a phone. */
  count: number
}

/** The pill text for files that arrive, by channel. */
const RECEIVING_LABEL: Record<string, string> = {
  sftp: "Skriveren sender",
  email: "Tar imot e-post",
  upload: "Tar imot filer",
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`
}

/**
 * One pill for everything that runs. An upload that waits for the director's
 * answer comes first: it is the only thing here that needs them. Then work
 * under way wins over endings, in the
 * order the work moves: files arriving, then sorting, then reading, then the
 * upload to Styreportalen. When nothing runs, an upload that failed and was
 * not seen shows (until opened), then one that just finished
 * (`queuePill` in sync-queue-model.ts keeps those rules).
 */
export function activityPill(activity: Activity, seen: ReadonlySet<string>, now: number): ActivityPill | null {
  const waiting = activity.sync.filter((i) => i.status === "confirm").length
  if (waiting > 0) return { kind: "confirm", label: `${waiting} venter på svar`, count: waiting }
  const receiving = activity.intake.filter((b) => b.state === "receiving")
  if (receiving.length > 0) {
    const files = receiving.reduce((sum, b) => sum + b.files, 0)
    const channels = new Set(receiving.map((b) => b.channel))
    const only = channels.size === 1 ? [...channels][0] : undefined
    const label = (only && RECEIVING_LABEL[only]) || "Tar imot filer"
    return { kind: "intake", label: `${label}: ${plural(files, "fil", "filer")}`, count: files }
  }
  const sorting = activity.intake.filter((b) => b.state === "sorting")
  if (sorting.length > 0) {
    const pages = sorting.reduce((sum, b) => sum + b.pages, 0)
    return { kind: "intake", label: `Sorterer ${plural(pages, "side", "sider")}`, count: pages }
  }
  if (activity.processing.length > 0) {
    const count = activity.processing.length
    return { kind: "processing", label: `Behandler ${count} notesett`, count }
  }
  const sync = queuePill(activity.sync, seen, now)
  if (!sync) return null
  const kind = sync.kind === "active" ? "uploading" : sync.kind
  return { kind, label: pillLabel(sync), count: sync.count }
}

/** Whether anything runs, so the pill polls fast. */
export function isBusy(activity: Activity): boolean {
  return (
    activity.intake.length > 0 ||
    activity.processing.length > 0 ||
    activity.sync.some(isActive)
  )
}

/** Finished uploads in the activity, as keys to mark seen when the popover opens. */
export function finishedKeys(activity: Activity): string[] {
  return activity.sync.filter((i) => i.status === "done" || i.status === "failed").map(finishedKey)
}

/** The popover's line for a batch: where it is and how far. */
export function intakeLine(item: IntakeItem): { title: string; detail: string; percent: number | null } {
  const source = item.channel === "sftp" ? "Skriveren" : item.channel === "email" ? "E-post" : "Opplasting"
  const files = plural(item.files, "fil", "filer")
  if (item.state === "receiving") {
    return {
      title: `${source}: ${files} så langt`,
      detail: "Sorteres når det har vært stille en stund",
      percent: null,
    }
  }
  const percent = item.pages > 0 ? Math.round((item.processed / item.pages) * 100) : null
  return {
    title: `${source}: ${files}`,
    detail: `Sorteres i notesett, ${item.processed} av ${plural(item.pages, "side", "sider")} lest`,
    percent,
  }
}

/** The popover's line for a set being read: its step in the words the set's page uses (`processingStep`). */
export function processingLine(item: ProcessingItem): { title: string; detail: string } {
  const step = processingStep(item.pipelineStatus)
  const detail = step ? `${step.text}, ${stepCountText(step).toLowerCase()}` : NOTE_SET_STATUS_TEXT.processing.label
  return { title: item.title?.trim() || "Uten tittel", detail }
}

/** Whether a director can stop this run from the popover (the pipeline's abort; per-file reading is not a run). */
export function canStopRun(item: ProcessingItem): boolean {
  return item.pipelineStatus !== "file_processing"
}
