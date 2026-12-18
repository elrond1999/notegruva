import { describe, it, expect } from "vitest"
import { bulkAnswer, bulkQueueItem, isBulkRunOpen, needsBulkAnswer, readBulkRun, type BulkSyncRun } from "./bulk-sync-model"
import type { ArchiveEntry, SetMatch } from "./external-sync"
import { CHECK_FAILED_SHOWN_MS, CHECK_STALE_MS, CHECK_UNTAKEN_MS } from "./sync-check-model"
import { pillLabel, queuePill, queueRows } from "./sync-queue-model"

const NOW = Date.parse("2026-12-04T12:00:00Z")
const ago = (ms: number) => new Date(NOW - ms).toISOString()

const SETS = [
  { id: "a", title: "Loch Lomond" },
  { id: "b", title: "Stille natt" },
  { id: "c", title: "Loch Lomond" },
]
const ENTRY: ArchiveEntry = {
  externalId: "abcdefghij12",
  title: "Loch Lomond",
  arranger: null,
  archiveNumber: "112",
  fileCount: 14,
  noteSetId: null,
}
const VOICE = { key: "flugelhorn:2", name: "Flygelhorn 2", gruppe: "Messing" }
const MATCHES: SetMatch[] = [
  { noteSetId: "a", candidates: [ENTRY], suggested: ENTRY.externalId, sameAs: null },
  { noteSetId: "b", candidates: [], suggested: null, sameAs: null },
  { noteSetId: "c", candidates: [], suggested: null, sameAs: "a" },
]
const base = { id: "run-1", startedAt: ago(10_000), pages: "approved" as const, sets: SETS }
const confirm: BulkSyncRun = { ...base, state: "confirm", voices: [VOICE], matches: MATCHES }

describe("readBulkRun", () => {
  it("reads a stored run back as it was written", () => {
    expect(readBulkRun(JSON.parse(JSON.stringify(confirm)), NOW)).toEqual(confirm)
    expect(readBulkRun({ ...base, state: "checking" }, NOW)).toEqual({ ...base, state: "checking" })
  })

  it("reads nothing from no run, a run with no sets or an unknown state", () => {
    expect(readBulkRun(null, NOW)).toBeNull()
    expect(readBulkRun({ ...base, state: "checking", sets: [] }, NOW)).toBeNull()
    expect(readBulkRun({ ...base, state: "queued" }, NOW)).toBeNull()
  })

  it("reads a check that never finished as failed", () => {
    const run = readBulkRun({ ...base, state: "checking", takenAt: ago(CHECK_STALE_MS + 1) }, NOW)
    expect(run?.state === "failed" && run.error.code).toBe("CHECK_STOPPED")
    const lost = readBulkRun({ ...base, state: "checking", startedAt: ago(CHECK_UNTAKEN_MS + 1) }, NOW)
    expect(lost?.state === "failed" && lost.error.code).toBe("CHECK_STOPPED")
    // Not taken yet: it waits for the sync machine to boot.
    const waiting = readBulkRun({ ...base, state: "checking", startedAt: ago(CHECK_STALE_MS + 1) }, NOW)
    expect(waiting?.state).toBe("checking")
  })

  it("keeps a question for as long as it takes", () => {
    const old = { ...confirm, startedAt: ago(7 * 24 * 60 * 60_000) }
    expect(readBulkRun(old, NOW)?.state).toBe("confirm")
  })

  it("forgets a failure after a day", () => {
    const failed = { ...base, state: "failed", endedAt: ago(60_000), error: { code: "VOICE_CHECK_FAILED", message: "x" } }
    expect(readBulkRun(failed, NOW)?.state).toBe("failed")
    expect(readBulkRun({ ...failed, endedAt: ago(CHECK_FAILED_SHOWN_MS + 1) }, NOW)).toBeNull()
  })

  it("defaults the pages of a run stored without them to all", () => {
    expect(readBulkRun({ ...base, pages: undefined, state: "checking" }, NOW)?.pages).toBe("all")
  })
})

describe("isBulkRunOpen", () => {
  it("is open while checked or waiting, not once failed or gone", () => {
    expect(isBulkRunOpen({ ...base, state: "checking" })).toBe(true)
    expect(isBulkRunOpen(confirm)).toBe(true)
    expect(isBulkRunOpen({ ...base, state: "failed", endedAt: ago(0), error: {} })).toBe(false)
    expect(isBulkRunOpen(null)).toBe(false)
  })
})

describe("needsBulkAnswer", () => {
  it("asks when a voice is missing or a set has an entry to choose", () => {
    expect(needsBulkAnswer([VOICE], [])).toBe(true)
    expect(needsBulkAnswer([], MATCHES)).toBe(true)
  })

  it("does not ask when sets only follow each other or match nothing", () => {
    expect(needsBulkAnswer([], MATCHES.slice(1))).toBe(false)
    expect(needsBulkAnswer([], [])).toBe(false)
  })
})

describe("bulkAnswer", () => {
  const run = { sets: SETS, voices: [VOICE], matches: MATCHES }

  it("queues every set in order with its chosen entry and the set it follows", () => {
    expect(bulkAnswer(run, [VOICE.key], { a: ENTRY.externalId, b: null })).toEqual({
      createVoices: [VOICE.key],
      sets: [
        { noteSetId: "a", targetExternalId: ENTRY.externalId, sameAs: null },
        { noteSetId: "b", targetExternalId: null, sameAs: null },
        { noteSetId: "c", targetExternalId: null, sameAs: "a" },
      ],
    })
  })

  it("makes a new entry when none was chosen", () => {
    expect(bulkAnswer(run, [], {}).sets.map((s) => s.targetExternalId)).toEqual([null, null, null])
  })

  it("takes only what the question offered", () => {
    const answer = bulkAnswer(run, ["tuba:9", VOICE.key, VOICE.key], {
      // Not one of the set's candidates, an entry for a set with none, and
      // one for a set that follows another.
      a: "zzzzzzzzzz99",
      b: ENTRY.externalId,
      c: ENTRY.externalId,
    })
    expect(answer.createVoices).toEqual([VOICE.key])
    expect(answer.sets.map((s) => s.targetExternalId)).toEqual([null, null, null])
  })
})

describe("bulkQueueItem", () => {
  it("is one row for the run, with the question of every set", () => {
    const item = bulkQueueItem(confirm)
    expect(item).toMatchObject({ id: "run-1", title: "3 notesett", status: "confirm" })
    expect(item.confirm).toEqual({ pages: "approved", voices: [VOICE], changes: null, match: null })
    expect(item.bulk).toEqual({ sets: SETS, matches: MATCHES })
    expect(pillLabel(queuePill([item], new Set(), NOW)!)).toBe("1 venter på svar")
    expect(queueRows([item])[0].detail).toBe("Venter på svar før notesettene lastes opp")
  })

  it("counts every set while the run is checked", () => {
    const item = bulkQueueItem({ ...base, state: "checking" })
    expect(item.status).toBe("checking")
    expect(queuePill([item], new Set(), NOW)).toEqual({ kind: "active", count: 3 })
  })

  it("shows a failed check until it is seen, and says when the login expired", () => {
    const item = bulkQueueItem({
      ...base,
      state: "failed",
      endedAt: ago(60_000),
      error: { code: "SESSION_EXPIRED", message: "utløpt" },
    })
    expect(item).toMatchObject({ status: "failed", finishedAt: ago(60_000), error: { sessionExpired: true } })
    expect(queuePill([item], new Set(), NOW)).toEqual({ kind: "failed", count: 1 })
    expect(queuePill([item], new Set([`run-1@${ago(60_000)}`]), NOW)).toBeNull()
  })
})
