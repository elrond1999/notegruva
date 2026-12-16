import type { AnchorHTMLAttributes, ComponentType, ReactNode } from "react"
import { Badge, Flex, TabNav, Text } from "@radix-ui/themes"

export type FilerTab = "innleveringer" | "usorterte"

/** In tab order; the first is the default, opened by `/filer` alone. */
export const FILER_TABS: FilerTab[] = ["usorterte", "innleveringer"]

export const FILER_TAB_LABEL: Record<FilerTab, string> = {
  innleveringer: "Innleveringer",
  usorterte: "Usorterte sider",
}

/** The lead text under each tab's title. */
export const FILES_LEAD =
  "Alt som er lastet opp, skannet fra skriveren eller sendt på e-post, fil for fil: hva som behandles, hva som " +
  "trenger en avgjørelse, og hvilket notesett hver side havnet i."

export const STAGING_LEAD =
  "Hit kommer sider vi ikke sikkert vet hvor hører til. Velg sidene som hører sammen, og legg dem i et nytt " +
  "notesett eller et som finnes. En senere skanning av samme sang kan også plassere dem."

type LinkLike = ComponentType<AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }>

const PlainLink: LinkLike = (props) => <a {...props} />

/**
 * The files page's title, the open tab's lead text and the tab row. The
 * *Usorterte sider* tab carries the same amber count as "Filer" in the top
 * bar. The page passes Next's `Link`; stories use a plain anchor.
 */
export function FilerHeader({
  active,
  unsorted,
  lead,
  action,
  LinkComponent: Link = PlainLink,
}: {
  active: FilerTab
  unsorted: number
  lead: ReactNode
  action?: ReactNode
  LinkComponent?: LinkLike
}) {
  return (
    <Flex direction="column" gap="5">
      <Flex justify="between" align="end" gap="4" wrap="wrap">
        <Flex direction="column" gap="2">
          <span className="editorial-eyebrow">Filer</span>
          <h1 className="editorial-title" style={{ fontSize: "clamp(44px, 6vw, 72px)", margin: 0 }}>
            {FILER_TAB_LABEL[active]}
          </h1>
          <Text size="2" color="gray" style={{ maxWidth: "60ch" }}>
            {lead}
          </Text>
        </Flex>
        {action}
      </Flex>
      <TabNav.Root>
        {FILER_TABS.map((t) => (
          <TabNav.Link key={t} asChild active={t === active}>
            <Link href={t === FILER_TABS[0] ? "/filer" : `/filer?fane=${t}`}>
              <Flex as="span" align="center" gap="2">
                {FILER_TAB_LABEL[t]}
                {t === "usorterte" && unsorted > 0 && (
                  <Badge size="1" color="amber" variant="solid" radius="full">
                    {unsorted}
                  </Badge>
                )}
              </Flex>
            </Link>
          </TabNav.Link>
        ))}
      </TabNav.Root>
    </Flex>
  )
}
