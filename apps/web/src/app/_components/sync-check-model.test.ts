import { describe, expect, it } from "vitest"
import {
  CHECK_FAILED_SHOWN_MS,
  CHECK_STALE_MS,
  CHECK_UNTAKEN_MS,
  CHECK_UNCHANGED_SHOWN_MS,
  checkOutcome,
  isSyncCheckOpen,
  readSyncCheck,
  type CheckFindings,
} from "./sync-check-model"

const NOW = Date.parse("2026-12-04T12:00:00Z")
const at = (ago: number) => new Date(NOW - ago).toISOString()

describe("readSyncCheck", () => {
  it("reads nothing as no check", () => {
    expect(readSyncCheck(null, NOW)).toBeNull()
    expect(readSyncCheck({ state: "checking" }, NOW)).toBeNull()
  })

  it("keeps a check that runs", () => {
    const check = readSyncCheck({ state: "checking", id: "c", startedAt: at(20_000), pages: "approved" }, NOW)
    expect(check).toEqual({ state: "checking", id: "c", startedAt: at(20_000), pages: "approved" })
  })

  it("reads a check that never finished as failed, counting from when the sync machine took it", () => {
    const taken = { state: "checking", id: "c", startedAt: at(CHECK_UNTAKEN_MS - 1000), pages: "all" }
    expect(readSyncCheck({ ...taken, takenAt: at(CHECK_STALE_MS - 1000) }, NOW)).toMatchObject({
      state: "checking",
      takenAt: at(CHECK_STALE_MS - 1000),
    })
    const check = readSyncCheck({ ...taken, takenAt: at(CHECK_STALE_MS + 1) }, NOW)
    expect(check?.state).toBe("failed")
    expect(check?.state === "failed" && check.error.code).toBe("CHECK_STOPPED")
  })

  it("lets a check wait for the sync machine, but not for good", () => {
    const waiting = { state: "checking", id: "c", pages: "all" }
    expect(readSyncCheck({ ...waiting, startedAt: at(CHECK_STALE_MS + 1) }, NOW)?.state).toBe("checking")
    const lost = readSyncCheck({ ...waiting, startedAt: at(CHECK_UNTAKEN_MS + 1) }, NOW)
    expect(lost?.state === "failed" && lost.error.code).toBe("CHECK_STOPPED")
  })

  it("does not count the time a check waits behind another job", () => {
    const waiting = { state: "checking", id: "c", pages: "all", startedAt: at(CHECK_UNTAKEN_MS * 5) }
    expect(readSyncCheck({ ...waiting, waitSeenAt: at(60_000) }, NOW)?.state).toBe("checking")
    const lost = readSyncCheck({ ...waiting, waitSeenAt: at(CHECK_UNTAKEN_MS + 1) }, NOW)
    expect(lost?.state === "failed" && lost.error.code).toBe("CHECK_STOPPED")
  })

  it("keeps a check that waits for an answer however old it is", () => {
    const stored = { state: "confirm", id: "c", startedAt: at(7 * 24 * 60 * 60_000), pages: "all", voices: [], changes: null, match: null }
    expect(readSyncCheck(stored, NOW)?.state).toBe("confirm")
  })

  it("forgets an ended check after a while", () => {
    const failed = { state: "failed", id: "c", startedAt: at(0), pages: "all", error: { code: "X", message: "m" } }
    expect(readSyncCheck({ ...failed, endedAt: at(CHECK_FAILED_SHOWN_MS - 1000) }, NOW)?.state).toBe("failed")
    expect(readSyncCheck({ ...failed, endedAt: at(CHECK_FAILED_SHOWN_MS + 1000) }, NOW)).toBeNull()
    const unchanged = { state: "unchanged", id: "c", startedAt: at(0), pages: "all" }
    expect(readSyncCheck({ ...unchanged, endedAt: at(CHECK_UNCHANGED_SHOWN_MS - 1000) }, NOW)?.state).toBe("unchanged")
    expect(readSyncCheck({ ...unchanged, endedAt: at(CHECK_UNCHANGED_SHOWN_MS + 1000) }, NOW)).toBeNull()
  })
})

describe("checkOutcome", () => {
  const found = (patch: Partial<CheckFindings> = {}, changes: Partial<CheckFindings["changes"]> = {}): CheckFindings => ({
    voices: [],
    match: null,
    changes: { added: ["cornet:1"], changed: [], unchanged: 0, held: [], ...changes },
    ...patch,
  })
  const voice = { key: "flugelhorn:2", name: "Flygelhorn 2", gruppe: "Messing" }
  const entry = { externalId: "abc1234567", title: "T", arranger: null, archiveNumber: null, fileCount: 1, noteSetId: null }

  it("queues a first upload with nothing to choose", () => {
    expect(checkOutcome(found(), false)).toEqual({ kind: "queue" })
  })

  it("asks when the portal lacks a voice, without the list of changes", () => {
    expect(checkOutcome(found({ voices: [voice] }), false)).toEqual({
      kind: "confirm",
      voices: [voice],
      changes: null,
      match: null,
    })
  })

  it("asks when a first upload may go into an existing entry", () => {
    const match = { noteSetId: "s", candidates: [entry], suggested: entry.externalId, sameAs: null }
    expect(checkOutcome(found({ match }), false).kind).toBe("confirm")
  })

  it("shows what a re-sync sends", () => {
    const outcome = checkOutcome(found({}, { unchanged: 3 }), true)
    expect(outcome.kind === "confirm" && outcome.changes?.unchanged).toBe(3)
  })

  it("ends a re-sync with nothing new", () => {
    expect(checkOutcome(found({}, { added: [], unchanged: 4 }), true)).toEqual({ kind: "unchanged" })
  })

  it("stops when every part is held back", () => {
    const outcome = checkOutcome(found({}, { added: [], held: ["cornet:1", "cornet:2"] }), false)
    expect(outcome.kind === "nothing-approved" && outcome.message).toContain("2 stemmer holdes tilbake")
  })

  it("asks when some parts are held back, and shows which", () => {
    const outcome = checkOutcome(found({}, { held: ["cornet:2"] }), false)
    expect(outcome.kind === "confirm" && outcome.changes?.held).toEqual(["cornet:2"])
  })
})

describe("isSyncCheckOpen", () => {
  const base = { id: "c", startedAt: at(20_000), pages: "all" }

  it("is open while the check runs or waits for an answer", () => {
    expect(isSyncCheckOpen({ ...base, state: "checking" }, NOW)).toBe(true)
    expect(isSyncCheckOpen({ ...base, state: "confirm", voices: [], changes: null, match: null }, NOW)).toBe(true)
  })

  it("is not open with no check, an ended one, or one that lost its machine", () => {
    expect(isSyncCheckOpen(null, NOW)).toBe(false)
    expect(isSyncCheckOpen({ ...base, state: "failed", endedAt: at(1000), error: {} }, NOW)).toBe(false)
    expect(isSyncCheckOpen({ ...base, state: "unchanged", endedAt: at(1000) }, NOW)).toBe(false)
    expect(isSyncCheckOpen({ ...base, state: "checking", startedAt: at(CHECK_UNTAKEN_MS + 1) }, NOW)).toBe(false)
  })
})
