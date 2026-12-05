/**
 * Whether an org is a demo, for splitting costs: it must not fail the page when
 * WorkOS cannot say, so an unknown org counts as a full one, as in the report.
 */
import { getOrgPlan } from "@/lib/auth"
import { logger } from "@/lib/log"

const log = logger("cost")

export async function isDemoOrg(orgId: string): Promise<boolean> {
  try {
    return (await getOrgPlan(orgId)) === "demo"
  } catch (err) {
    log.warn("could not read an org's plan, counting it as a full org", {
      orgId,
      error: err instanceof Error ? err.message : String(err),
    })
    return false
  }
}
