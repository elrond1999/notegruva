export const dynamic = "force-dynamic"

import Link from "next/link"
import { Flex, TabNav, Text } from "@radix-ui/themes"
import { getOrgId, getOrgPlan, isDirector } from "@/lib/auth"
import { orgHasFeature } from "@/lib/org-features"
import { SUPPORT_EMAIL } from "@/lib/org-plan"
import { MembersWidget } from "./_components/members-widget"
import { SftpTab } from "./_components/sftp-tab"
import { EmailTab } from "./_components/email-tab"
import { CostTab } from "./_components/cost-tab"
import { PlanGate } from "./_components/plan-gate"
import { PortalLoginSaved } from "./_components/portal-login-saved"
import { savedLoginInfo } from "@/lib/external/saved-login"
import { formatWhen } from "@/lib/batch-labels"
import { ScanGuide } from "../_components/scan-guide"
import { AccountBar } from "./_components/account-bar"

type Tab = "medlemmer" | "sftp" | "epost" | "styreportalen" | "skanning" | "kostnad"

const TAB_LABEL: Record<Tab, string> = {
  medlemmer: "Medlemmer",
  sftp: "SFTP",
  epost: "E-post",
  styreportalen: "Styreportalen",
  skanning: "Skanning",
  kostnad: "Kostnad",
}

/**
 * Settings, one tab at a time. The tab lives in `?fane=` so a tab can be
 * linked to and survives a reload, and only the open tab's data is loaded.
 * *Medlemmer* and *Styreportalen* are for directors only, so everyone else
 * lands on *SFTP*. *Skanning* is the scanning guide, for everyone. *Kostnad* is
 * for directors of an org with the `costs` flag (lib/org-features.ts).
 */
export default async function InnstillingerPage({
  searchParams,
}: {
  searchParams: Promise<{ fane?: string; maaned?: string }>
}) {
  const [orgId, director, { fane, maaned }] = await Promise.all([getOrgId(), isDirector(), searchParams])
  // A demo org sees the channels but gets no address or login (lib/org-plan.ts).
  const demo = (await getOrgPlan(orgId)) === "demo"
  const costs = director && !demo && (await orgHasFeature(orgId, "costs"))
  const tabs: Tab[] = director
    ? ["medlemmer", "sftp", "epost", "styreportalen", "skanning", ...(costs ? (["kostnad"] as const) : [])]
    : ["sftp", "epost", "skanning"]
  const active = tabs.find((t) => t === fane) ?? tabs[0]

  return (
    <Flex direction="column" gap="5">
      <Flex direction="column" gap="2">
        <span className="editorial-eyebrow">Innstillinger</span>
        <h1 className="editorial-title" style={{ fontSize: "clamp(36px, 5vw, 56px)", margin: 0 }}>
          {TAB_LABEL[active]}
        </h1>
        <AccountBar orgId={orgId} />
      </Flex>

      <TabNav.Root>
        {tabs.map((t) => (
          <TabNav.Link key={t} asChild active={t === active}>
            <Link href={`/innstillinger?fane=${t}`}>{TAB_LABEL[t]}</Link>
          </TabNav.Link>
        ))}
      </TabNav.Root>

      {active === "medlemmer" && (
        <Flex direction="column" gap="3">
          <Text size="2" color="gray" style={{ maxWidth: "60ch" }}>
            Inviter nye medlemmer, endre roller eller fjern noen fra
            organisasjonen. Rollen «Admin» gir dirigenttilgang. Denne delen er
            foreløpig bare på engelsk.
          </Text>
          <MembersWidget />
        </Flex>
      )}
      {active === "sftp" &&
        (demo ? <PlanGate channel="sftp" supportEmail={SUPPORT_EMAIL} /> : <SftpTab orgId={orgId} />)}
      {active === "epost" &&
        (demo ? <PlanGate channel="epost" supportEmail={SUPPORT_EMAIL} /> : <EmailTab orgId={orgId} />)}
      {active === "styreportalen" && <PortalTab orgId={orgId} />}
      {active === "skanning" && <ScanGuide />}
      {active === "kostnad" && <CostTab orgId={orgId} asked={maaned} />}
    </Flex>
  )
}

/** The *Styreportalen* tab: the saved login the server signs in again with. */
async function PortalTab({ orgId }: { orgId: string }) {
  const saved = await savedLoginInfo(orgId, "styreportalen")
  return (
    <PortalLoginSaved email={saved?.email ?? null} savedAt={saved ? formatWhen(saved.savedAt) : null} />
  )
}
