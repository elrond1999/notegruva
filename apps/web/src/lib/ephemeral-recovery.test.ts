import { expect, it, vi } from "vitest"
import { recoverQueuedPages } from "./ephemeral-recovery.js"

const { queued, ensure, stopping } = vi.hoisted(() => ({
  queued: vi.fn(), ensure: vi.fn(), stopping: vi.fn(),
}))
vi.mock("@/lib/ephemeral-workers", () => ({ getEphemeralFleet: () => ({ ensure }) }))
vi.mock("@/lib/ingest-queue", () => ({ findQueuedNoteSets: queued }))
vi.mock("@/lib/shutdown", () => ({ isShuttingDown: stopping }))

it("only wakes a worker when a page can be claimed and shutdown has not started", async () => {
  queued.mockResolvedValueOnce([]).mockResolvedValue(["abandoned"])
  await recoverQueuedPages()
  expect(ensure).not.toHaveBeenCalled()
  await recoverQueuedPages()
  expect(ensure).toHaveBeenCalledWith(1)
  stopping.mockReturnValue(true)
  await recoverQueuedPages()
  expect(ensure).toHaveBeenCalledTimes(1)
})
