import { describe, expect, it } from "vitest"
import { DONE_SHOWN_MS, finishedKey, pillLabel, queuePill, queueRows, type SyncQueueItem } from "./sync-queue-model"
import { EMPTY_TRAIL } from "./sync-steps"

const NOW = Date.parse("2026-10-28T12:00:00Z")

function item(id: string, status: SyncQueueItem["status"], patch: Partial<SyncQueueItem> = {}): SyncQueueItem {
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

describe("queuePill", () => {
  it("is hidden with nothing in the queue", () => {
    expect(queuePill([], new Set(), NOW)).toBeNull()
  })

  it("counts queued and running sets while any is under way, even next to a failure", () => {
    const pill = queuePill([item("a", "running"), item("b", "queued"), item("c", "failed")], new Set(), NOW)
    expect(pill).toEqual({ kind: "active", count: 2 })
    expect(pillLabel(pill!)).toBe("Laster opp 2 notesett")
  })

  it("shows an unseen failure until it is seen, however old", () => {
    const failed = item("a", "failed", { finishedAt: new Date(NOW - 5 * 60 * 60_000).toISOString() })
    expect(queuePill([failed], new Set(), NOW)).toEqual({ kind: "failed", count: 1 })
    expect(queuePill([failed], new Set([finishedKey(failed)]), NOW)).toBeNull()
  })

  it("shows a fresh unseen upload as done, and drops it after a minute", () => {
    const done = item("a", "done")
    expect(queuePill([done], new Set(), NOW)).toEqual({ kind: "done", count: 1, unchanged: 0 })
    expect(queuePill([done], new Set(), NOW + DONE_SHOWN_MS)).toBeNull()
    expect(queuePill([done], new Set([finishedKey(done)]), NOW)).toBeNull()
  })

  it("treats a later sync of a seen set as new", () => {
    const first = item("a", "failed")
    const again = item("a", "failed", { finishedAt: new Date(NOW).toISOString() })
    expect(queuePill([again], new Set([finishedKey(first)]), NOW)).toEqual({ kind: "failed", count: 1 })
  })
})

describe("queueRows", () => {
  it("orders running, waiting, failed, done, keeping queue order inside each", () => {
    const rows = queueRows([
      item("done1", "done"),
      item("q1", "queued"),
      item("fail1", "failed"),
      item("q2", "queued"),
      item("run", "running"),
    ])
    expect(rows.map((r) => r.item.id)).toEqual(["run", "q1", "q2", "fail1", "done1"])
  })

  it("says where a running upload is, with a percent", () => {
    const [row] = queueRows([
      item("a", "running", {
        progress: {
          plan: { createVoices: 0, newEntry: false },
          trail: { ...EMPTY_TRAIL, current: { step: "upload", fileIndex: 3, total: 7 }, seen: ["connect", "files"], fileTotal: 7 },
        },
      }),
    ])
    expect(row.detail).toBe("Laster opp stemmer, 3 av 7")
    expect(row.percent).toBeGreaterThan(0)
  })

  it("says a running set with no progress yet is starting", () => {
    expect(queueRows([item("a", "running")])[0]).toMatchObject({ detail: "Starter", percent: 0 })
  })

  it("tells an expired login apart from other failures", () => {
    const rows = queueRows([
      item("a", "failed", { error: { code: "SESSION_EXPIRED", message: "x", sessionExpired: true } }),
      item("b", "failed", { error: { code: "UPLOAD_FAILED", message: "Filen ble ikke lagret" } }),
    ])
    expect(rows.map((r) => r.detail)).toEqual(["Innloggingen gikk ut. Last opp på nytt.", "Filen ble ikke lagret"])
  })

  it("says when a done upload left voices out", () => {
    expect(queueRows([item("a", "done", { leftOut: 2 })])[0].detail).toBe(
      "Publisert, men 2 stemmer ble ikke lastet opp",
    )
  })
})

describe("the check before an upload", () => {
  it("asks for the answer before anything else", () => {
    const pill = queuePill([item("a", "running"), item("b", "confirm")], new Set(), NOW)
    expect(pill).toEqual({ kind: "confirm", count: 1 })
    expect(pillLabel(pill!)).toBe("1 venter på svar")
  })

  it("counts a set being checked as under way", () => {
    expect(queuePill([item("a", "checking")], new Set(), NOW)).toEqual({ kind: "active", count: 1 })
  })

  it("puts the set that needs an answer first, and a check after the running upload", () => {
    const rows = queueRows([item("a", "queued"), item("b", "checking"), item("c", "running"), item("d", "confirm")])
    expect(rows.map((r) => r.item.id)).toEqual(["d", "c", "b", "a"])
    expect(rows[0].detail).toBe("Venter på svar før opplastingen starter")
    expect(rows[2].detail).toBe("Sjekker stemmer og oppføringer i Styreportalen")
  })

  it("says a check that no machine took yet waits its turn", () => {
    const rows = queueRows([item("a", "checking", { waiting: true }), item("b", "checking")])
    expect(rows.map((r) => [r.item.id, r.detail])).toEqual([
      ["a", "Venter på tur"],
      ["b", "Sjekker stemmer og oppføringer i Styreportalen"],
    ])
  })

  it("says nothing was uploaded when the check found nothing new", () => {
    const unchanged = item("a", "done", { unchanged: true })
    expect(queueRows([unchanged])[0].detail).toBe("Ingen endringer siden forrige opplasting")
    const pill = queuePill([unchanged], new Set(), NOW)
    expect(pill).toEqual({ kind: "done", count: 1, unchanged: 1 })
    expect(pillLabel(pill!)).toBe("Ingen endringer å laste opp")
  })
})
