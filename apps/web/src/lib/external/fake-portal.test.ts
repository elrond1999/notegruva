import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AssignedInstrument } from "@/app/_components/types"
import type { IngestFile, IngestPayload, IngestProgress } from "./types"

const loadSession = vi.fn()
const saveSyncState = vi.fn(async (..._args: unknown[]) => {})
vi.mock("./session-store", () => ({
  loadSession: (...args: unknown[]) => loadSession(...args),
  markSessionValid: vi.fn(async () => {}),
  saveSession: vi.fn(async () => {}),
}))
vi.mock("./styreportalen/portal-sink", async () => {
  const real = await vi.importActual<typeof import("./styreportalen/portal-sink")>(
    "./styreportalen/portal-sink",
  )
  return { planUpload: real.planUpload, saveSyncState: (...a: unknown[]) => saveSyncState(...a) }
})
vi.mock("@/db/index", () => ({ db: {} }))

const { FakePortalSink, fakePortalEnabled } = await import("./fake-portal")

function page(fileId: string, sortOrder: number, voice: number, approved: boolean): IngestFile {
  return {
    fileId,
    fileName: `${fileId}.png`,
    contentType: "image/png",
    contentBuffer: Buffer.alloc(0),
    pageCategory: "instrument",
    assignedInstrument: { group: "clarinet", name: "clarinet", key: "Bb", voice } as AssignedInstrument,
    sortOrder,
    contentHash: `hash-${fileId}`,
    approved,
    analysis: null,
  }
}

function payload(files: IngestFile[]): IngestPayload {
  return {
    noteSetId: "set-1",
    orgId: "org-1",
    externalId: null,
    entryCreated: null,
    voicesComplete: true,
    parts: [],
    voiceNames: {},
    title: "Test",
    composer: [],
    lyricist: [],
    arranger: [],
    recordingArtist: [],
    files,
    pages: "approved",
  }
}

beforeEach(() => {
  vi.stubEnv("STYREPORTALEN_FAKE_DELAY_MS", "0")
  loadSession.mockResolvedValue({ storageState: { cookies: [], origins: [] }, capturedAt: new Date() })
  saveSyncState.mockClear()
})
afterEach(() => vi.unstubAllEnvs())

describe("fakePortalEnabled", () => {
  it("needs the flag and is never on in production", () => {
    vi.stubEnv("STYREPORTALEN_FAKE", "1")
    vi.stubEnv("NODE_ENV", "development")
    expect(fakePortalEnabled()).toBe(true)
    vi.stubEnv("NODE_ENV", "production")
    expect(fakePortalEnabled()).toBe(false)
    vi.stubEnv("NODE_ENV", "development")
    vi.stubEnv("STYREPORTALEN_FAKE", "")
    expect(fakePortalEnabled()).toBe(false)
  })
})

describe("FakePortalSink.ingest", () => {
  it("walks the real steps and reports the same approval warnings", async () => {
    const steps: IngestProgress[] = []
    const result = await new FakePortalSink("org-1").ingest(
      payload([page("a1", 1, 1, true), page("a2", 2, 1, false), page("b1", 3, 2, false)]),
      { onProgress: (p) => steps.push(p) },
    )
    expect(steps.map((s) => s.step)).toEqual([
      "rehydrate",
      "create-entry",
      "upload",
      "assign-voices",
      "read-back",
    ])
    expect(result.warnings.map((w) => [w.kind, w.voice])).toEqual([
      ["not-approved", "clarinet Bb 2"],
      ["pages-left-out", "clarinet Bb 1"],
    ])
    expect(result.externalUrl).toMatch(/^https:\/\/fake-styreportalen\.invalid\/noteset\/fake-/)
    expect(saveSyncState).toHaveBeenCalledWith(
      expect.objectContaining({ noteSetId: "set-1" }),
      expect.objectContaining({
        externalParts: [expect.objectContaining({ pages: 1, sent: [expect.objectContaining({ hash: expect.stringMatching(/^hash-/) })] })],
      }),
    )
  })

  it("stops as an expired login when no session is stored", async () => {
    loadSession.mockResolvedValue(null)
    await expect(
      new FakePortalSink("org-1").ingest(payload([page("a1", 1, 1, true)]), {}),
    ).rejects.toMatchObject({ code: "SESSION_EXPIRED" })
  })
})
