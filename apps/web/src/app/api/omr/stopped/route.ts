/**
 * The OMR machine says it is stopping, and how long it lived. The service
 * has no database, so the web app writes its `machine.life` row (group
 * `omr`): the billed time the cost report sets against the pages read
 * (docs/spec, *Cost telemetry*).
 */
import { omrMachine, recordOmrLife, reportedMs } from "@/lib/metrics/omr"
import { rejectUnlessOmr } from "@/lib/omr-auth"

export async function POST(request: Request) {
  const denied = rejectUnlessOmr(request)
  if (denied) return denied
  const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
  const uptimeMs = reportedMs(body.uptimeMs)
  if (uptimeMs === 0) return Response.json({ error: "Missing uptimeMs" }, { status: 400 })
  const pagesRead = typeof body.pagesRead === "number" && Number.isInteger(body.pagesRead) && body.pagesRead >= 0 ? body.pagesRead : 0
  const stopReason = typeof body.stopReason === "string" && /^[a-z-]{1,20}$/.test(body.stopReason) ? body.stopReason : "unknown"
  recordOmrLife({ machine: omrMachine(body.machine), uptimeMs, pagesRead, stopReason })
  return Response.json({ ok: true })
}
