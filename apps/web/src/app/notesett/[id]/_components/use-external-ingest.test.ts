import { describe, expect, it } from "vitest"
import type { SyncCheck } from "@/app/_components/sync-check-model"
import { ingestView } from "./use-external-ingest"

const BASE = { id: "c", startedAt: "2026-12-04T12:00:00Z", pages: "all" as const }
const voice = { key: "flugelhorn:2", name: "Flygelhorn 2", gruppe: "Messing" }

describe("ingestView", () => {
  it("shows the stored check while the set is not in the queue", () => {
    expect(ingestView("idle", null, { ...BASE, state: "checking" }).phase).toBe("checking-voices")
    const confirm: SyncCheck = { ...BASE, state: "confirm", voices: [voice], changes: null, match: null }
    const view = ingestView("done", null, confirm)
    expect(view.phase).toBe("confirm")
    expect(view.voices).toEqual([voice])
  })

  it("lets the queue win over a check that was not cleared", () => {
    expect(ingestView("queued", null, { ...BASE, state: "checking" }).phase).toBe("queued")
  })

  it("shows a failed check as a failure, and an expired login as one to log in for", () => {
    const failed: SyncCheck = {
      ...BASE,
      state: "failed",
      endedAt: BASE.startedAt,
      error: { code: "SESSION_EXPIRED", message: "utløpt" },
    }
    const view = ingestView("done", null, failed)
    expect(view.phase).toBe("failed")
    expect(view.error?.sessionExpired).toBe(true)
  })

  it("shows a check that found nothing new as up to date", () => {
    const view = ingestView("done", null, { ...BASE, state: "unchanged", endedAt: BASE.startedAt })
    expect(view).toMatchObject({ phase: "done", upToDate: true })
  })

  it("falls back to the upload's own status and error", () => {
    expect(ingestView("failed", { message: "x" }, null)).toMatchObject({ phase: "failed", error: { message: "x" } })
    expect(ingestView("done", { message: "old" }, null)).toMatchObject({ phase: "done", error: null })
  })
})
