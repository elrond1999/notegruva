/**
 * Custom Next.js server.
 *
 * Wraps Next.js programmatically instead of `next start` so the process can
 * report errors before Next boots and record its billed uptime on shutdown.
 * The `sync` machine also stops itself through the same shutdown path once
 * the sync queue is empty (src/lib/external/sync-queue.ts).
 *
 * A `worker` or `sync` process also ends after a fixed time, whatever it does
 * (src/lib/machine-lifetime.ts).
 *
 * It answers Fly's readiness check (src/lib/page-warmup.ts), and during a deploy
 * passes a request for a file of the other build on to the machine that has it
 * (src/lib/page-machine.ts).
 *
 * On the stop signal it gives running work time to finish or hand itself
 * back before the exit (src/lib/shutdown.ts, docs/spec.md *Deploys and
 * shutdown*).
 *
 * This file ships only in production. Local development still uses
 * `next dev` (see apps/web/package.json scripts).
 */
import { createServer } from "node:http"
import { createRequire } from "node:module"
import { join } from "node:path"
import next from "next"
import { checkPath, checkRoles, stagingOnly } from "./src/lib/staging-check.js"
import { beginShutdown } from "./src/lib/shutdown.js"
import { flushErrorReporting, initErrorReporting, logger } from "./src/lib/log.js"
import { startMachineLifetime } from "./src/lib/machine-lifetime.js"
import { noteStopReason, recordMachineLife } from "./src/lib/metrics/machine.js"
import { buildFiles, replayToPageMachine } from "./src/lib/page-machine.js"
import { pageFiles, pageWarmup } from "./src/lib/page-warmup.js"

// The production process entry: start reporting before Next boots, so a crash
// while preparing the app is an alert and not just a dead machine. Idempotent —
// instrumentation.ts calls it too, for `next dev` / `next start`.
initErrorReporting()

const log = logger("server")

// Before Next boots: it must also stop a machine whose boot or loop went wrong.
startMachineLifetime(process.env, (limitMs) => {
  noteStopReason("max-lifetime")
  log.error("machine reached its maximum lifetime, stopping it", undefined, {
    group: process.env.FLY_PROCESS_GROUP,
    limitMin: Math.round(limitMs / 60_000),
  })
  process.kill(process.pid, "SIGTERM")
})

const port = parseInt(process.env.PORT || "8080", 10)
const hostname = process.env.HOSTNAME || "0.0.0.0"

/**
 * How long running work may take to finish or hand itself back after the
 * stop signal. One page takes up to ~41 s on a worker. Must stay under
 * `kill_timeout` in fly.toml (60 s), or Fly kills the process first.
 */
const SHUTDOWN_GRACE_MS = 45_000
/** How long open requests (an upload, a sync kick) get to end. */
const REQUEST_GRACE_MS = 10_000
/** The process is gone by then, whatever is still running. */
const HARD_EXIT_MS = 55_000

/** Fly's check on a web machine (fly.toml). Answered here and not by a route,
 *  since only this process can see which pages Next has loaded. */
const READY_PATH = "/api/health/ready"

const app = next({ dev: false, hostname, port })
const handle = app.getRequestHandler()

app.prepare().then(() => {
  const distDir = join(process.cwd(), ".next")
  const files = buildFiles(distDir)
  const pagesLoaded = pageWarmup(
    pageFiles(distDir),
    createRequire(import.meta.url).cache,
    (missing) => log.warn("pages not loaded in time, taking requests anyway", { missing: missing.slice(0, 5), count: missing.length }),
  )

  const server = createServer((req, res) => {
    if (req.url === checkPath && stagingOnly(process.env)) {
      void checkRoles(req, res).catch(() => res.destroy())
      return
    }
    if (req.url === READY_PATH) {
      const ready = pagesLoaded()
      res.writeHead(ready ? 200 : 503, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" })
      res.end(ready ? "ready" : "loading pages")
      return
    }
    // A page the other build made during a deploy: its machine has the file.
    const replay = replayToPageMachine(req, files, process.env.FLY_MACHINE_ID)
    if (replay) {
      res.writeHead(404, { "fly-replay": replay, "cache-control": "no-store" })
      res.end()
      return
    }
    handle(req, res).catch((err: unknown) => {
      log.error("request handler failed", err, { url: req.url })
      if (!res.headersSent) {
        res.statusCode = 500
        res.end("Internal Server Error")
      }
    })
  })

  server.listen(port, hostname, () => {
    log.info(`ready on http://${hostname}:${port}`)
  })

  let stopping = false
  const shutdown = (signal: string) => {
    if (stopping) return
    stopping = true
    log.info(`${signal} received, closing`)
    // Stop taking new work, and let running work finish or go back to its
    // queue (the drain hands back unfinished pages, see lib/ingest-queue.ts).
    const workHandedOver = beginShutdown(SHUTDOWN_GRACE_MS)
    // Fly stops the Machine with this signal: the process uptime is the billed
    // time, so write it before the exit (bounded, see recordMachineLife).
    const lifeRecorded = recordMachineLife(signal)
    const requestsEnded = new Promise<void>((resolve) => {
      server.close(() => resolve())
      setTimeout(resolve, REQUEST_GRACE_MS).unref()
    })
    // Last, so the errors logged while stopping (a worker past its maximum
    // uptime, pages that failed) reach Sentry before the process is gone.
    void Promise.all([workHandedOver, lifeRecorded, requestsEnded])
      .then(() => flushErrorReporting())
      .then(() => process.exit(0))
    setTimeout(() => process.exit(0), HARD_EXIT_MS).unref()
  }
  process.on("SIGTERM", () => shutdown("SIGTERM"))
  process.on("SIGINT", () => shutdown("SIGINT"))
})
