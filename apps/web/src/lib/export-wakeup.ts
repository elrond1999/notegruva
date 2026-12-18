import { ephemeralWorkerMode, getEphemeralFleet } from "./ephemeral-workers"
import { getFanoutUrl, warmWorkers } from "./ingest-fanout"
import { getFleetScaler } from "./fleet-scale"
import { logger } from "./log"

const log = logger("ingest")

/** The normal worker tick claims exports too. Only one idle machine is needed. */
export function wakeExportWorker(): boolean {
  const fleet = ephemeralWorkerMode() ? getEphemeralFleet() : null
  if (fleet) {
    void fleet.poke({ warm: true }).catch(() => log.warn("Could not wake temporary export worker"))
    return true
  }
  const fanout = getFanoutUrl()
  if (!fanout) return false
  warmWorkers(fanout, 1)
  void getFleetScaler()?.(1).catch(() => log.warn("Could not scale export worker"))
  return true
}
