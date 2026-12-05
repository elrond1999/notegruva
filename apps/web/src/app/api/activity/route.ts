/**
 * GET /api/activity: what the server is doing for the org right now (files
 * arriving, sets being read, the Styreportalen queue), for the header's
 * activity pill (app/_components/activity-pill.tsx). See `loadActivity`.
 */
import { getOrgId } from "@/lib/auth"
import { loadActivity } from "@/lib/activity"

export async function GET(): Promise<Response> {
  return Response.json(await loadActivity(await getOrgId()))
}
