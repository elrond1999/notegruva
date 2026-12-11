/**
 * Starting the OMR machine (docs/spec, *OMR service (Fly app)*).
 *
 * The service has no always-on machine. The music pass starts one through
 * the Fly Machines API when it queues reading work, and the service stops
 * itself after two idle minutes. One machine: the pages of a batch are read
 * one after the other.
 *
 * Needs `OMR_MACHINES_TOKEN`, a deploy token of the OMR app (the web app's
 * own `MACHINES_API_TOKEN` is scoped to the web app). Without it nothing is
 * started: in local development the service is run by hand.
 */
import { RUNNING_STATES, STARTABLE_STATES, flyMachinesApi, type MachinesApi } from "@/lib/fleet-scale"
import { logger } from "@/lib/log"

const log = logger("ingest")

export const DEFAULT_OMR_APP = "notegruva-omr"

export type OmrStart = "started" | "running" | "no-token" | "no-machine" | "failed"

/** The Fly app whose machine reads music. */
export function omrApp(env: Record<string, string | undefined> = process.env): string {
  return env.OMR_APP?.trim() || DEFAULT_OMR_APP
}

/** Bring one machine up, unless one is up already. Never throws. */
export async function ensureOmrMachine(api: MachinesApi | null): Promise<OmrStart> {
  if (api === null) return "no-token"
  try {
    const machines = await api.listWorkers()
    if (machines.some((m) => RUNNING_STATES.has(m.state))) return "running"
    const stopped = machines.find((m) => STARTABLE_STATES.has(m.state))
    if (stopped === undefined) {
      log.warn("no OMR machine to start", { machines: machines.length })
      return "no-machine"
    }
    await api.start(stopped.id)
    log.info("started the OMR machine", { machine: stopped.id })
    return "started"
  } catch (err) {
    log.warn("could not start the OMR machine", { error: err instanceof Error ? err.message : "Unknown error" })
    return "failed"
  }
}

/** Start the OMR machine of this deployment. */
export async function startOmrMachine(): Promise<OmrStart> {
  const token = process.env.OMR_MACHINES_TOKEN?.trim()
  return ensureOmrMachine(token ? flyMachinesApi(omrApp(), token, fetch, null) : null)
}
