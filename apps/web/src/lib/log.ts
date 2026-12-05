import { consoleSink, createLoggerFactory, sentrySink } from "@notegruva/log"
import * as Sentry from "@sentry/node"

/**
 * The one way the deployed app speaks about itself (docs/spec.md —
 * *Operational alerting*). Every module takes its own area-stamped logger once,
 * at module scope:
 *
 *   const log = logger("ingest")
 *
 * The slug becomes the `area` tag on Sentry issues and the `[area]` prefix on
 * stdout (`fly logs`); `@notegruva/log` enforces that it is a real slug.
 *
 * Console always. When `SENTRY_DSN` is set, warn/error additionally become
 * Sentry events, stamped with `SENTRY_ENVIRONMENT` and the Fly process group so
 * a worker's bad night can be told from the web tier's; info/debug ride along as
 * breadcrumbs on the next alert. The DSN is a Fly secret and is deliberately NOT
 * pulled into `.env.local` (scripts/env-pull.sh), so a developer's machine
 * cannot report into production alerting — locally this is console only.
 */
const dsn = process.env.SENTRY_DSN?.trim()

export const logger = createLoggerFactory(
  dsn ? [consoleSink(), sentrySink(Sentry)] : [consoleSink()],
)

/**
 * Start the Sentry SDK. Idempotent, and a no-op without a DSN — the captures
 * above are then silent no-ops, which is exactly what local dev wants.
 *
 * Called from two places because the app has two entry points: `server.ts` (the
 * production process, so reporting is live before Next even boots) and
 * `instrumentation.ts`'s `register()` (covers `next dev` / `next start`, which
 * never run server.ts). Only the first call initializes.
 *
 * Errors are the whole job here: tracing is left off (no `tracesSampleRate`), so
 * nothing is sampled and no performance data is sent. The SDK's default
 * integrations do add `uncaughtException` / `unhandledRejection` handlers, which
 * is how a crash in the drain reaches the operator without a call site.
 */
export function initErrorReporting(): void {
  if (!dsn || Sentry.getClient()) return

  const environment = process.env.SENTRY_ENVIRONMENT?.trim() || process.env.NODE_ENV || "development"
  // Fly stamps every machine with its role and its deployed image; both are
  // what an alert needs before anything is opened.
  const processGroup = process.env.FLY_PROCESS_GROUP ?? "local"
  const release = process.env.FLY_IMAGE_REF?.split(":").pop()

  Sentry.init({
    dsn,
    environment,
    ...(release ? { release } : {}),
    ...(process.env.FLY_MACHINE_ID ? { serverName: process.env.FLY_MACHINE_ID } : {}),
    initialScope: {
      tags: { process_group: processGroup, ...(process.env.FLY_REGION ? { fly_region: process.env.FLY_REGION } : {}) },
    },
    // Sentry attaches request bodies (up to 10 KB) to errors. A Styreportalen
    // login request's body is the director's password: never send it.
    beforeSend(event) {
      if (!event.request?.url?.includes("/api/external/login")) return event
      return { ...event, request: { ...event.request, data: undefined } }
    },
  })

  // Mirrors `[metrics] db sink installed`: proves the DSN was seen and which
  // environment the events will land under. The end-to-end proof is an issue
  // actually appearing in Sentry.
  console.log(`[sentry] reporting enabled (environment=${environment}, group=${processGroup})`)
}

/**
 * Send the events still queued, before the process exits (bounded). Sentry
 * sends in the background, so an error logged just before a machine stops
 * itself (a worker past its maximum uptime) is otherwise lost with it.
 * A no-op without a DSN.
 */
export async function flushErrorReporting(timeoutMs = 2000): Promise<void> {
  if (!Sentry.getClient()) return
  await Sentry.flush(timeoutMs).catch(() => false)
}
