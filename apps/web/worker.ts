/**
 * Local queue worker — drains a note set through POST /api/ingest/claim.
 *
 * Run alongside `next dev` (or `next start`) to use your local machine as an
 * extra pull-queue consumer for one note set's burst. The claim endpoint is
 * per-note-set, so a target set id is required.
 *
 *   WORKER_NOTE_SET_ID=<id> pnpm worker              # defaults to http://localhost:3000
 *   WORKER_TARGET=https://notegruva.fly.dev WORKER_NOTE_SET_ID=<id> pnpm worker
 *
 * Each claim call drains until the queue is dry and returns { claimed, failed }
 * (or { status: 'idle' } when nothing was claimable); the worker then waits and
 * polls again so it picks up any files a sibling left behind.
 */

const BASE = process.env.WORKER_TARGET || "http://localhost:3000"
const NOTE_SET_ID = process.env.WORKER_NOTE_SET_ID
const CONCURRENCY = Number(process.env.WORKER_CONCURRENCY) || 4
const IDLE_DELAY_MS = 5_000

interface ClaimResponse {
  status?: string
  claimed?: number
  failed?: number
  error?: string
}

async function poll(workerId: number): Promise<"idle" | "drained" | "error"> {
  const res = await fetch(`${BASE}/api/ingest/claim`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ noteSetId: NOTE_SET_ID, batchSize: CONCURRENCY }),
  })
  const data = (await res.json()) as ClaimResponse

  if (data.error) {
    console.error(`[w${workerId}] ${data.error}`)
    return "error"
  }
  if (data.status === "idle") return "idle"

  console.log(`[w${workerId}] drained ${data.claimed ?? 0} (${data.failed ?? 0} failed)`)
  return "drained"
}

async function runWorker(workerId: number) {
  // eslint-disable-next-line no-constant-condition
  while (true) {
    try {
      const status = await poll(workerId)
      if (status !== "drained") {
        await new Promise((r) => setTimeout(r, IDLE_DELAY_MS))
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Unknown error"
      console.error(`[w${workerId}] Fetch failed: ${msg} — retrying in ${IDLE_DELAY_MS}ms`)
      await new Promise((r) => setTimeout(r, IDLE_DELAY_MS))
    }
  }
}

if (!NOTE_SET_ID) {
  console.error("WORKER_NOTE_SET_ID is required (the note set to drain). Exiting.")
  process.exit(1)
}

console.log(
  `Claim worker draining note set ${NOTE_SET_ID} via ${BASE}/api/ingest/claim (workers: ${CONCURRENCY})`,
)
// A single claim call already drains with batchSize-wide internal concurrency,
// so one worker loop suffices; multiple loops just add redundant pollers that
// race for the same queue (harmless — SKIP LOCKED — but unnecessary).
runWorker(0)
