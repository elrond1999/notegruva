import { describe, expect, it, vi } from "vitest"
import { createLogger, createLoggerFactory } from "./logger.js"
import { consoleSink } from "./sinks/console.js"
import type { LogEvent, LogSink } from "./types.js"

function collectingSink(): { sink: LogSink; events: LogEvent[] } {
  const events: LogEvent[] = []
  return { sink: { log: (event) => events.push(event) }, events }
}

describe("createLogger", () => {
  it("fans one event out to every sink, stamped with the area", () => {
    const a = collectingSink()
    const b = collectingSink()
    createLogger("ingest", [a.sink, b.sink]).info("hello")
    expect(a.events).toHaveLength(1)
    expect(b.events).toHaveLength(1)
    expect(a.events[0]).toEqual({ area: "ingest", level: "info", message: "hello", context: {} })
  })

  it("carries the thrown value on error events", () => {
    const { sink, events } = collectingSink()
    const boom = new Error("boom")
    createLogger("ingest", [sink]).error("drain failed", boom, { noteSetId: "abc123" })
    expect(events[0]).toEqual({
      area: "ingest",
      level: "error",
      message: "drain failed",
      error: boom,
      context: { noteSetId: "abc123" },
    })
  })

  it("merges bound context under call-site context, keeping the area", () => {
    const { sink, events } = collectingSink()
    const log = createLogger("pipeline", [sink]).with({ noteSetId: "abc123", stage: "analyze" })
    log.warn("slow", { noteSetId: "def456" })
    expect(events[0]?.area).toBe("pipeline")
    expect(events[0]?.context).toEqual({ noteSetId: "def456", stage: "analyze" })
  })

  it("a throwing sink stops neither the caller nor the other sinks", () => {
    const broken: LogSink = {
      log: () => {
        throw new Error("vendor down")
      },
    }
    const { sink, events } = collectingSink()
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {})
    expect(() => createLogger("ingest", [broken, sink]).error("still logged")).not.toThrow()
    expect(events).toHaveLength(1)
    expect(consoleError).toHaveBeenCalledWith("[log] sink failed", expect.any(Error))
    consoleError.mockRestore()
  })
})

describe("createLoggerFactory", () => {
  it("hands out one cached logger per area", () => {
    const { sink, events } = collectingSink()
    const logger = createLoggerFactory([sink])
    expect(logger("ingest")).toBe(logger("ingest"))
    expect(logger("ingest")).not.toBe(logger("pipeline"))
    logger("ingest").info("hi")
    logger("pipeline").info("hi")
    expect(events.map((e) => e.area)).toEqual(["ingest", "pipeline"])
  })
})

describe("area enforcement", () => {
  it("rejects anything that is not a lowercase slug", () => {
    const { sink } = collectingSink()
    for (const bad of ["", "Ingest", "two words", "-leading"]) {
      expect(() => createLogger(bad, [sink])).toThrow(/invalid log area/)
    }
    expect(() => createLogger("external-sync", [sink])).not.toThrow()
  })
})

describe("consoleSink", () => {
  it("routes levels to the matching console method, prefixed with the area", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {})
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    const logger = createLogger("ingest", [consoleSink()])
    const boom = new Error("boom")
    logger.info("queue drained")
    logger.warn("degraded", { noteSetId: "abc123" })
    logger.error("failed", boom)
    expect(log).toHaveBeenCalledWith("[ingest] queue drained")
    expect(warn).toHaveBeenCalledWith("[ingest] degraded", { noteSetId: "abc123" })
    expect(error).toHaveBeenCalledWith("[ingest] failed", boom)
    log.mockRestore()
    warn.mockRestore()
    error.mockRestore()
  })
})
