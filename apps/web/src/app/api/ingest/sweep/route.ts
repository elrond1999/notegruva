/**
 * Pick up ingest work that stopped machines left behind, for every org
 * (docs/spec.md, *Deploys and shutdown*): the batch steps (`sweepBatches`)
 * and any set's stuck pages, dead Phase 2 runs and lost pokes
 * (`sweepUnfinished`). Called by the deploy workflow right after a deploy,
 * with `{ "idleSeconds": 0 }` so pages the old machines handed back are taken
 * at once. Machine-to-machine: behind the SFTP gateway's shared secret, the
 * one ops secret this app has.
 */
import { rejectUnlessGateway } from "@/lib/sftp-gateway-auth"
import { sweepBatches } from "@/lib/ingest-batch"
import { sweepUnfinished } from "@/lib/ingest-recovery"

export async function POST(request: Request) {
  const denied = rejectUnlessGateway(request)
  if (denied) return denied
  const { idleSeconds } = (await request.json().catch(() => ({}))) as { idleSeconds?: unknown }
  const idleMs =
    typeof idleSeconds === "number" && Number.isFinite(idleSeconds) && idleSeconds >= 0
      ? idleSeconds * 1000
      : undefined
  const batches = await sweepBatches()
  const unfinished = await sweepUnfinished({ idleMs })
  return Response.json({ ...batches, ...unfinished })
}
