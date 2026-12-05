import { describe, expect, it, vi } from "vitest"
import { createLogger } from "../logger.js"
import { type SentryLike, sentrySink } from "./sentry.js"

function fakeSentry(): SentryLike & {
  captureException: ReturnType<typeof vi.fn>
  captureMessage: ReturnType<typeof vi.fn>
  addBreadcrumb: ReturnType<typeof vi.fn>
} {
  return {
    captureException: vi.fn(),
    captureMessage: vi.fn(),
    addBreadcrumb: vi.fn(),
  }
}

describe("sentrySink", () => {
  it("sends an error with its thrown value as an exception, area as a tag", () => {
    const sentry = fakeSentry()
    const boom = new Error("boom")
    createLogger("ingest", [sentrySink(sentry)]).error("drain failed", boom, {
      noteSetId: "abc123",
    })
    expect(sentry.captureException).toHaveBeenCalledWith(boom, {
      level: "error",
      tags: { area: "ingest" },
      extra: { noteSetId: "abc123", message: "drain failed" },
    })
    expect(sentry.captureMessage).not.toHaveBeenCalled()
  })

  it("sends an error without a thrown value as a message", () => {
    const sentry = fakeSentry()
    createLogger("pipeline", [sentrySink(sentry)]).error("0/12 files completed", undefined, {
      failed: 12,
    })
    expect(sentry.captureMessage).toHaveBeenCalledWith("0/12 files completed", {
      level: "error",
      tags: { area: "pipeline" },
      extra: { failed: 12 },
    })
  })

  it('maps warn to Sentry\'s "warning"', () => {
    const sentry = fakeSentry()
    createLogger("boot", [sentrySink(sentry)]).warn("DATABASE_URL is not pooled")
    expect(sentry.captureMessage).toHaveBeenCalledWith("DATABASE_URL is not pooled", {
      level: "warning",
      tags: { area: "boot" },
      extra: {},
    })
  })

  it("turns levels below the threshold into breadcrumbs in the area's category", () => {
    const sentry = fakeSentry()
    createLogger("pipeline", [sentrySink(sentry)]).info("analyze done", { noteSetId: "abc123" })
    expect(sentry.captureMessage).not.toHaveBeenCalled()
    expect(sentry.captureException).not.toHaveBeenCalled()
    expect(sentry.addBreadcrumb).toHaveBeenCalledWith({
      category: "pipeline",
      message: "analyze done",
      level: "info",
      data: { noteSetId: "abc123" },
    })
  })

  it("respects a custom minLevel", () => {
    const sentry = fakeSentry()
    createLogger("ingest", [sentrySink(sentry, { minLevel: "error" })]).warn("only a breadcrumb")
    expect(sentry.captureMessage).not.toHaveBeenCalled()
    expect(sentry.addBreadcrumb).toHaveBeenCalled()
  })

  it("tolerates an SDK without addBreadcrumb", () => {
    const sentry = { captureException: vi.fn(), captureMessage: vi.fn() }
    expect(() => createLogger("ingest", [sentrySink(sentry)]).debug("fine")).not.toThrow()
  })
})
