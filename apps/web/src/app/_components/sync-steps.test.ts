import { describe, expect, it } from "vitest"
import type { IngestProgress } from "./external-sync"
import { EMPTY_TRAIL, syncSteps, trackProgress, type SyncTrail } from "./sync-steps"

function trailOf(...events: IngestProgress[]): SyncTrail {
  return events.reduce(trackProgress, EMPTY_TRAIL)
}

describe("syncSteps", () => {
  it("shows only the rows this upload has, with the first one active", () => {
    const { rows, percent } = syncSteps({ createVoices: 0, newEntry: false }, EMPTY_TRAIL)
    expect(rows.map((r) => r.key)).toEqual(["connect", "files", "read-back"])
    expect(rows.map((r) => r.state)).toEqual(["active", "pending", "pending"])
    expect(percent).toBeGreaterThan(0)
    expect(percent).toBeLessThan(10)
  })

  it("names how many voices it creates", () => {
    const { rows } = syncSteps({ createVoices: 2, newEntry: true }, EMPTY_TRAIL)
    expect(rows.map((r) => r.label)).toContain("Oppretter 2 stemmer")
    expect(rows.map((r) => r.key)).toContain("create-entry")
  })

  it("folds a voice's server steps into one row with a count", () => {
    const trail = trailOf(
      { step: "rehydrate" },
      { step: "create-entry" },
      { step: "upload", fileIndex: 1, total: 4 },
      { step: "assign-voices", fileIndex: 3, total: 4 },
    )
    const { rows } = syncSteps({ createVoices: 0, newEntry: true }, trail)
    const files = rows.find((r) => r.key === "files")
    expect(files).toMatchObject({ state: "active", detail: "3 av 4, tildeler stemme" })
    expect(rows.find((r) => r.key === "create-entry")?.state).toBe("done")
  })

  it("keeps the file count once the files are done", () => {
    const trail = trailOf({ step: "upload", fileIndex: 2, total: 2 }, { step: "read-back" })
    const { rows, percent } = syncSteps({ createVoices: 0, newEntry: false }, trail)
    expect(rows.find((r) => r.key === "files")).toMatchObject({ state: "done", detail: "2 av 2" })
    expect(percent).toBeGreaterThan(90)
  })

  it("shows the entry check only when the server does it", () => {
    const trail = trailOf({ step: "read-entry" })
    const { rows } = syncSteps({ createVoices: 0, newEntry: false }, trail)
    expect(rows.map((r) => r.key)).toEqual(["connect", "read-entry", "files", "read-back"])
    expect(rows[0].state).toBe("done")
  })

  it("grows the bar as the files go", () => {
    const plan = { createVoices: 0, newEntry: false }
    const early = syncSteps(plan, trailOf({ step: "upload", fileIndex: 1, total: 5 })).percent
    const late = syncSteps(plan, trailOf({ step: "upload", fileIndex: 4, total: 5 })).percent
    expect(late).toBeGreaterThan(early)
  })
})
