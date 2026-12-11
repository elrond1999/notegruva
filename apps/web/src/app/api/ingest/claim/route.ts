import { db } from "@/db/index"
import { noteSets } from "@/db/schema"
import { isShuttingDown } from "@/lib/shutdown"
import { noteWarmPoke } from "@/lib/process-busy"
import { getDrainRunner, isWorkerMachine, startWorkerLoop } from "@/lib/worker-loop"
import { logger } from "@/lib/log"
import { claimHoldMs, createClaimHold } from "@/lib/claim-hold"
import { hasQueuedPages } from "@/lib/ingest-queue"
import { eq } from "drizzle-orm"

/**
 * The DRAIN endpoint. One per machine in the fan-out: each call drains the
 * shared queue for `noteSetId` until it's dry, then runs the (idempotent)
 * ready-check so whichever machine finishes last triggers Phase 2. The loop
 * ends when the queue empties, so it fits naturally within a single request.
 * A claim that arrives while this process is already draining never starts a
 * second drain: it answers `queued`, and the running loop drains that set
 * next. When the set still has pages no worker has taken, that answer waits a
 * short while (`CLAIM_HOLD_MS`), so the machine looks occupied and the Fly
 * proxy sends the next claim of the burst to a stopped worker, which starts
 * (lib/claim-hold.ts).
 *
 * The worker does not need this request to stay alive: it stops itself once
 * it has nothing to do, and between claims it looks for queued pages on its
 * own (lib/worker-loop.ts). A claim is the wake-up and the routing signal.
 *
 * `batchSize` defaults to OCR_CONCURRENCY (keep the cores fed). The drive loop
 * lives in `lib/ingest-queue.ts`, shared with the kick's local drain.
 */
const holdQueuedClaim = createClaimHold({
  holdMs: claimHoldMs(),
  isDraining: () => getDrainRunner().isRunning(),
  shuttingDown: isShuttingDown,
  hasQueuedPages: (noteSetId) => hasQueuedPages(noteSetId),
})
const log = logger("ingest")

export async function POST(request: Request) {
  // Machine-to-machine endpoint: the worker drain is fanned out server-side over
  // flycast, so there's no user session here (it's exempt from the WorkOS proxy
  // gate). Auth is a shared token instead, since the route is also reachable on
  // the public web service. When INGEST_CLAIM_TOKEN is unset (local dev, where
  // the drain runs in-process and this HTTP path is unused) the check is skipped.
  const requiredToken = process.env.INGEST_CLAIM_TOKEN?.trim()
  if (requiredToken && request.headers.get("x-ingest-claim-token") !== requiredToken) {
    return Response.json({ error: "Forbidden" }, { status: 403 })
  }

  const { noteSetId, batchSize, warm, readyOnly } = (await request.json().catch(() => ({}))) as {
    noteSetId?: string
    batchSize?: number
    warm?: boolean
    readyOnly?: boolean
  }

  if (readyOnly && (!requiredToken || !isWorkerMachine())) {
    return Response.json({ error: "Worker access required" }, { status: 403 })
  }

  startWorkerLoop()

  // Warm-up poke (fired while an upload is in flight): reaching this handler has
  // already triggered Fly's autostart, which is the whole point. Return at once
  // so warming never holds a connection or drains anything. Pages are coming,
  // so it keeps an idle worker up. A claim does not: the drain it starts does,
  // and a recovery-sweep poke for a set with nothing to do must not.
  if (warm) {
    noteWarmPoke()
    return Response.json({ status: "warm" })
  }

  if (!noteSetId) {
    return Response.json({ error: "Missing noteSetId" }, { status: 400 })
  }

  // This machine is stopping (a deploy, say): take nothing. The drains on the
  // other machines, or the sweep, take the queue (docs/spec.md, *Deploys and
  // shutdown*).
  if (isShuttingDown()) {
    return Response.json({ status: "shutting-down" }, { status: 503 })
  }

  const noteSet = await db.query.noteSets.findFirst({
    where: eq(noteSets.id, noteSetId),
    columns: { storageMode: true, orgId: true },
  })
  if (!noteSet) {
    return Response.json({ error: "Note set not found" }, { status: 404 })
  }
  if (readyOnly) {
    void getDrainRunner().request(noteSetId).catch((error: unknown) => {
      log.warn("worker ready-check failed", { noteSetId, error: String(error) })
    })
    return Response.json({ status: "queued" }, { status: 202 })
  }
  const result = await getDrainRunner().request(noteSetId, batchSize)
  if (result.status === "queued") {
    // Held only while pages of this set wait for a worker; a ready-check or
    // recovery poke for a set with nothing queued answers at once.
    await holdQueuedClaim(noteSetId)
    if (isShuttingDown()) {
      return Response.json({ status: "shutting-down" }, { status: 503 })
    }
    return Response.json({ status: "queued" })
  }

  const { claimed, failed } = result.counts
  if (claimed === 0 && failed === 0) {
    return Response.json({ status: "idle" })
  }
  return Response.json({ claimed, failed })
}
