import { Suspense } from "react"
import { Spinner } from "@radix-ui/themes"
import { costViewModel, FIRST_COST_MONTH, pickMonth } from "@/lib/cost-view-model"
import { USD_NOK } from "@/lib/metrics/cost-prices"
import { monthsSince, monthWindow } from "@/lib/metrics/cost-window"
import { readOrgCost } from "@/lib/metrics/service-cost"
import { isDemoOrg } from "@/lib/org-demo"
import { CostView } from "./cost-view"

/** The *Kostnad* tab. The page has checked that the session may see it. */
export function CostTab({ orgId, asked }: { orgId: string; asked?: string }) {
  return (
    <Suspense key={asked} fallback={<Spinner />}>
      <LoadedCost orgId={orgId} asked={asked} />
    </Suspense>
  )
}

async function LoadedCost({ orgId, asked }: { orgId: string; asked?: string }) {
  const now = new Date()
  const months = monthsSince(FIRST_COST_MONTH, now)
  const month = pickMonth(asked, months)
  const report = await readOrgCost(orgId, monthWindow(month, now), { isDemo: isDemoOrg })
  return (
    <CostView
      month={month}
      months={months}
      ongoing={month === months[0]}
      model={report && costViewModel(report, USD_NOK)}
    />
  )
}
