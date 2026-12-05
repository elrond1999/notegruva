import type { ReactNode } from "react"
import { Badge, Flex, Link, Text } from "@radix-ui/themes"

/**
 * The "Resultat" cell of one row in the delivery log — presentation only.
 *
 * Split out of the settings page so it can be storied: `/innstillinger` is a
 * server component behind auth, so nothing rendered inline there can be looked
 * at, and these states are nearly unreachable in a running app (one of them
 * needs a rejected delivery whose attachments are still held). See
 * `.claude/skills/preview-ui/SKILL.md`.
 *
 * The approve control is passed in as `action` rather than imported, keeping
 * this file free of server actions so Storybook can render it. The share-link
 * shape is spelled out here only because Ladle, used before Storybook,
 * resolved no path aliases; importing it from `@/lib/email-share-links` is
 * fine now.
 */

/** How each delivery outcome reads to the director. Norwegian — they read
 *  this, not an operator. */
const DELIVERY_LABEL: Record<string, { text: string; color: "green" | "orange" | "red" }> = {
  accepted: { text: "Mottatt", color: "green" },
  rejected_unknown_address: { text: "Ukjent adresse", color: "orange" },
  rejected_sender: { text: "Avsender ikke godkjent", color: "orange" },
  rejected_no_attachments: { text: "Ingen vedlegg", color: "orange" },
  rejected_share_link: { text: "Sendt som lenke", color: "orange" },
  failed: { text: "Feilet", color: "red" },
}

export interface DeliveryResultProps {
  status: string
  reason: string | null
  /**
   * True when this was a sender rejection but the address is allowed *now*.
   * The row stays as history, but must stop reading as an open problem —
   * otherwise it contradicts the "godkjent" list directly above it.
   */
  settled: boolean
  /** Attachments still held and replayable for this delivery. */
  heldCount: number
  /**
   * Cloud links found in the message body when it carried no attachments.
   * Shown because they are the notes: the director can open the link and
   * upload the files, which is the only way through for a provider we cannot
   * fetch from.
   */
  shareLinks?: { providerName: string; url: string }[]
  /** The approve control, when one applies. */
  action?: ReactNode
}

export function DeliveryResult({
  status,
  reason,
  settled,
  heldCount,
  shareLinks,
  action,
}: DeliveryResultProps) {
  const label = DELIVERY_LABEL[status] ?? { text: status, color: "orange" as const }

  if (settled) {
    return (
      <Flex direction="column" gap="1" align="start">
        {/* Grey, and "not processed" rather than "rejected": the mail never
            became a note set, but the sender problem is over. */}
        <Badge color="gray" size="1">
          Ikke behandlet
        </Badge>
        <Text size="1" color="gray">
          {heldCount > 0
            ? "Avsenderen er godkjent, men vedleggene kunne ikke behandles. Be om ny sending."
            : "Avsenderen er godkjent nå. Denne e-posten ble ikke tatt vare på — send den på nytt for å få den behandlet."}
        </Text>
      </Flex>
    )
  }

  return (
    <Flex direction="column" gap="1" align="start">
      <Badge color={label.color} size="1">
        {label.text}
      </Badge>
      {reason && (
        <Text size="1" color="gray">
          {reason}
        </Text>
      )}
      {shareLinks && shareLinks.length > 0 && (
        <Flex direction="column" gap="1" mt="1">
          {shareLinks.map((link) => (
            <Link
              key={link.url}
              href={link.url}
              size="1"
              underline="always"
              target="_blank"
              rel="noreferrer noopener"
            >
              {/* The URL itself is unreadable (a Drive id), so lead with the
                  provider and let the link text carry the rest. */}
              Åpne i {link.providerName}
            </Link>
          ))}
        </Flex>
      )}
      {action}
    </Flex>
  )
}
