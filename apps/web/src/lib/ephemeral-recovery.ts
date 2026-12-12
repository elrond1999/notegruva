import { getEphemeralFleet } from "@/lib/ephemeral-workers"
import { findQueuedNoteSets } from "@/lib/ingest-queue"
import { logger } from "@/lib/log"
import { isShuttingDown } from "@/lib/shutdown"

const log = logger("ingest")
const key = Symbol.for("notegruva.ephemeral-recovery")

/** Use the worker's own indexed claim query. Never reset active leases
 * or failed pages. One worker is sufficient to resume an abandoned queue. */
export async function recoverQueuedPages() {
  const fleet = getEphemeralFleet()
  if (!fleet || isShuttingDown()) return
  const queued = await findQueuedNoteSets(undefined, 1)
  if (queued.length && !isShuttingDown()) await fleet.ensure(1)
}

export function startEphemeralRecovery() {
  const state = globalThis as { [key]?: boolean }
  if (state[key]) return
  state[key] = true
  const tick = async () => {
    try {
      await recoverQueuedPages()
    } catch (error) {
      log.warn("could not resume queued pages", { error: String(error) })
    }
    if (!isShuttingDown()) setTimeout(tick, 120_000).unref()
  }
  void tick()
}
