import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { BrowserContext } from "playwright"

const upload = vi.fn(async () => "url")
vi.mock("@/lib/storage", () => ({
  getDefaultStorageMode: () => "local",
  getStorage: () => ({ upload }),
}))

const { SyncRecorder } = await import("./debug-bundle.js")
const { DeadlineError } = await import("./deadline.js")

const never = () => new Promise<never>(() => {})

/** A browser context with only the calls the recorder makes. */
function fakeContext(calls: {
  start?: () => Promise<void>
  stop?: () => Promise<void>
  storageState?: () => Promise<unknown>
}): BrowserContext {
  const context = {
    tracing: {
      start: vi.fn(calls.start ?? (async () => {})),
      stop: vi.fn(calls.stop ?? (async () => {})),
    },
    storageState: vi.fn(calls.storageState ?? (async () => ({ cookies: [], origins: [] }))),
  }
  // Only these members are used; the cast stays in this test helper.
  return context as unknown as BrowserContext
}

describe("SyncRecorder time limits", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    upload.mockClear()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it("dropTrace throws when the stop hangs, so no password is typed into a live trace", async () => {
    const recorder = new SyncRecorder(fakeContext({ stop: never }), "sync", {})
    await recorder.startTrace()
    const dropped = recorder.dropTrace().catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(31_000)
    expect(await dropped).toBeInstanceOf(DeadlineError)
  })

  it("dropTrace still ignores a stop that fails", async () => {
    const stop = async () => {
      throw new Error("Must start tracing before stopping")
    }
    const recorder = new SyncRecorder(fakeContext({ stop }), "sync", {})
    await recorder.startTrace()
    await expect(recorder.dropTrace()).resolves.toBeUndefined()
  })

  it("discard does not fail a finished sync when the stop hangs", async () => {
    const recorder = new SyncRecorder(fakeContext({ stop: never }), "sync", {})
    await recorder.startTrace()
    const discarded = recorder.discard()
    await vi.advanceTimersByTimeAsync(31_000)
    await expect(discarded).resolves.toBeUndefined()
  })

  it("a start that is late still counts as on, so dropTrace stops it", async () => {
    const context = fakeContext({ start: never })
    const recorder = new SyncRecorder(context, "sync", {})
    const started = recorder.startTrace()
    await vi.advanceTimersByTimeAsync(31_000)
    await started
    await recorder.dropTrace()
    expect(context.tracing.stop).toHaveBeenCalledTimes(1)
  })

  it("stores no bundle when the session can't be read for scrubbing", async () => {
    const recorder = new SyncRecorder(fakeContext({ storageState: never }), "sync", {})
    const captured = recorder.capture(null, new Error("boom"))
    await vi.advanceTimersByTimeAsync(31_000)
    expect((await captured).bundleId).toBeNull()
    expect(upload).not.toHaveBeenCalled()
  })
})
