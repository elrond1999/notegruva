import { describe, expect, it } from "vitest"
import {
  activityPill,
  canStopRun,
  finishedKeys,
  intakeLine,
  isBusy,
  NO_ACTIVITY,
  processingLine,
  type Activity,
  type IntakeItem,
} from "./activity-model"
import { finishedKey, type SyncQueueItem } from "./sync-queue-model"

const NOW = Date.parse("2026-11-28T12:00:00Z")

function batch(state: IntakeItem["state"], patch: Partial<IntakeItem> = {}): IntakeItem {
  return { id: `b-${state}`, channel: "sftp", state, files: 14, pages: 30, processed: 12, ...patch }
}

function sync(id: string, status: SyncQueueItem["status"], patch: Partial<SyncQueueItem> = {}): SyncQueueItem {
  return {
    id,
    title: id,
    status,
    progress: null,
    error: null,
    externalUrl: null,
    leftOut: 0,
    finishedAt: status === "done" || status === "failed" ? new Date(NOW - 5_000).toISOString() : null,
    ...patch,
  }
}

const reading = { id: "s1", title: "Libertango", pipelineStatus: "analyzing" }

function activity(patch: Partial<Activity>): Activity {
  return { ...NO_ACTIVITY, ...patch }
}

describe("activityPill", () => {
  it("is hidden when nothing runs", () => {
    expect(activityPill(NO_ACTIVITY, new Set(), NOW)).toBeNull()
  })

  it("says the printer is sending, with the files so far", () => {
    expect(activityPill(activity({ intake: [batch("receiving")] }), new Set(), NOW)).toEqual({
      kind: "intake",
      label: "Skriveren sender: 14 filer",
      count: 14,
    })
  })

  it("names e-mail and uploads, and adds up files from two channels", () => {
    expect(activityPill(activity({ intake: [batch("receiving", { channel: "email", files: 1 })] }), new Set(), NOW)?.label).toBe(
      "Tar imot e-post: 1 fil",
    )
    const two = activity({
      intake: [batch("receiving", { id: "a" }), batch("receiving", { id: "b", channel: "upload", files: 2 })],
    })
    expect(activityPill(two, new Set(), NOW)).toEqual({ kind: "intake", label: "Tar imot filer: 16 filer", count: 16 })
  })

  it("says sorting once the batch is closed", () => {
    expect(activityPill(activity({ intake: [batch("sorting")] }), new Set(), NOW)?.label).toBe("Sorterer 30 sider")
  })

  it("puts arriving files before reading, and reading before the upload", () => {
    const all = activity({ intake: [batch("receiving")], processing: [reading], sync: [sync("a", "running")] })
    expect(activityPill(all, new Set(), NOW)?.kind).toBe("intake")
    expect(activityPill({ ...all, intake: [] }, new Set(), NOW)).toEqual({
      kind: "processing",
      label: "Behandler 1 notesett",
      count: 1,
    })
    expect(activityPill({ ...all, intake: [], processing: [] }, new Set(), NOW)).toEqual({
      kind: "uploading",
      label: "Laster opp 1 notesett",
      count: 1,
    })
  })

  it("shows an unseen failure when nothing runs, and work under way before it", () => {
    const failed = sync("a", "failed")
    expect(activityPill(activity({ sync: [failed] }), new Set(), NOW)).toEqual({ kind: "failed", label: "1 feilet", count: 1 })
    expect(activityPill(activity({ sync: [failed] }), new Set([finishedKey(failed)]), NOW)).toBeNull()
    expect(activityPill(activity({ sync: [failed], processing: [reading] }), new Set(), NOW)?.kind).toBe("processing")
  })

  it("shows a fresh upload as published", () => {
    expect(activityPill(activity({ sync: [sync("a", "done")] }), new Set(), NOW)?.label).toBe("1 publisert")
  })
})

describe("isBusy", () => {
  it("is busy with any batch, any set being read, or an upload under way", () => {
    expect(isBusy(NO_ACTIVITY)).toBe(false)
    expect(isBusy(activity({ intake: [batch("sorting")] }))).toBe(true)
    expect(isBusy(activity({ processing: [reading] }))).toBe(true)
    expect(isBusy(activity({ sync: [sync("a", "queued")] }))).toBe(true)
    expect(isBusy(activity({ sync: [sync("a", "done")] }))).toBe(false)
  })
})

describe("finishedKeys", () => {
  it("keys only the uploads that ended", () => {
    const done = sync("a", "done")
    expect(finishedKeys(activity({ sync: [done, sync("b", "running")] }))).toEqual([finishedKey(done)])
  })
})

describe("intakeLine", () => {
  it("says a receiving batch waits for the quiet time", () => {
    expect(intakeLine(batch("receiving"))).toEqual({
      title: "Skriveren: 14 filer så langt",
      detail: "Sorteres når det har vært stille en stund",
      percent: null,
    })
  })

  it("says how far a sorting batch has read", () => {
    expect(intakeLine(batch("sorting", { channel: "upload" }))).toEqual({
      title: "Opplasting: 14 filer",
      detail: "Sorteres i notesett, 12 av 30 sider lest",
      percent: 40,
    })
  })
})

describe("processingLine and canStopRun", () => {
  it("names the step and falls back to Uten tittel", () => {
    expect(processingLine(reading)).toEqual({ title: "Libertango", detail: "Finner stemmene, steg 3 av 4" })
    expect(processingLine({ id: "x", title: " ", pipelineStatus: "file_processing" })).toEqual({
      title: "Uten tittel",
      detail: "Leser sidene, steg 1 av 4",
    })
  })

  it("says the stage when the step is not known", () => {
    expect(processingLine({ ...reading, pipelineStatus: "something-new" }).detail).toBe("Behandles")
  })

  it("lets a director stop a run, not per-page reading", () => {
    expect(canStopRun(reading)).toBe(true)
    expect(canStopRun({ ...reading, pipelineStatus: "file_processing" })).toBe(false)
  })
})
