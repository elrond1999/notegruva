import Link from "next/link"
import { Badge, Flex, Table, Text } from "@radix-ui/themes"
import { db } from "@/db/index"
import { emailDeliveries } from "@/db/schema"
import { desc, eq } from "drizzle-orm"
import { listOrgMemberEmails } from "@/lib/auth"
import { getOrCreateInboxToken, inboxAddress } from "@/lib/org-inbox"
import { listAllowedSenders } from "@/lib/allowed-senders"
import { parseHeldFiles, purgeExpiredHolds } from "@/lib/email-hold"
import { deleteOldDeliveries } from "@/lib/email-retention"
import { parseShareLinks } from "@/lib/email-share-links"
import { formatWhen } from "@/lib/batch-labels"
import { InboxAddress } from "./inbox-address"
import { ApproveSenderButton, RevokeSenderButton } from "./sender-controls"
import { DeliveryResult } from "./delivery-result"

/** The *E-post* tab: the org's inbound address, allowed senders and the delivery log. */
export async function EmailTab({ orgId }: { orgId: string }) {
  // Created on first view: an org gets its address simply by looking for it.
  const token = await getOrCreateInboxToken(orgId)

  // No scheduler in this app, so expired holds are swept on page load: a
  // delivery past its TTL loses its files and becomes an ordinary log row.
  await purgeExpiredHolds(orgId)

  const [members, allowed, deliveries] = await Promise.all([
    listOrgMemberEmails(orgId),
    listAllowedSenders(orgId),
    db
      .select()
      .from(emailDeliveries)
      .where(eq(emailDeliveries.orgId, orgId))
      .orderBy(desc(emailDeliveries.receivedAt))
      .limit(20),
    // Same lazy sweep for the log's 12-month limit (lib/email-retention.ts).
    // It only touches rows far older than the 20 shown, so it runs alongside.
    deleteOldDeliveries(),
  ])
  // Who may send *now*. A past rejection stays in the log as history, but it
  // must stop reading as an open problem once the address has been approved.
  const senderAllowed = new Set([...members, ...allowed.map((a) => a.address)])

  return (
    <Flex direction="column" gap="6">
      <Flex direction="column" gap="3">
        <Text size="2" color="gray" style={{ maxWidth: "60ch" }}>
          Send eller videresend skannede noter til adressen under. Vedleggene
          sorteres som en vanlig opplasting: inn i notesettet de hører til, eller
          som et nytt. Emnefeltet foreslår tittelen der ingen kan leses av sidene.
        </Text>

        <InboxAddress address={inboxAddress(token)} />

        <Flex direction="column" gap="1">
          <Text size="2" color="gray">
            Bare medlemmer av organisasjonen slipper gjennom. Skanner du fra en
            maskin som sender fra sin egen adresse, videresend heller e-posten fra
            din egen konto.
          </Text>
          <Text size="2" color="gray">
            Vedlegg må være PDF, PNG, JPG, TIFF, BMP eller WebP. Hele e-posten
            må være under 25 MB, i praksis rundt 18 MB med vedlegg. Er den
            større, bytter e-postklienten som regel vedleggene ut med en
            delingslenke til sin egen sky (Google Drive, OneDrive, iCloud). Slike
            lenker kan Notegruva ikke hente fra. Del sendingen i flere e-poster,
            eller last opp de største skannene i appen.
          </Text>
        </Flex>
      </Flex>

      <hr className="editorial-rule" />

      <Flex direction="column" gap="3">
        <span className="editorial-eyebrow">Godkjente avsendere</span>
        <Text size="2" color="gray" style={{ maxWidth: "60ch" }}>
          Medlemmer av organisasjonen kan alltid sende. I tillegg kan du
          godkjenne enkeltadresser, for eksempel en privat e-post eller en
          skanner som sender fra sin egen adresse.
        </Text>
        <Flex direction="column" gap="1">
          {members.map((email) => (
            <Flex key={email} align="center" gap="2">
              <Text size="2">{email}</Text>
              <Badge size="1" color="gray" variant="soft">
                medlem
              </Badge>
            </Flex>
          ))}
          {allowed.map((sender) => (
            <Flex key={sender.address} align="center" gap="2">
              <Text size="2">{sender.address}</Text>
              <Badge size="1" color="green" variant="soft">
                godkjent
              </Badge>
              {sender.addedBy && (
                <Text size="1" color="gray">
                  av {sender.addedBy}
                </Text>
              )}
              <RevokeSenderButton address={sender.address} />
            </Flex>
          ))}
        </Flex>
      </Flex>

      <hr className="editorial-rule" />

      <Flex direction="column" gap="3">
        <span className="editorial-eyebrow">Siste leveranser</span>
        {deliveries.length === 0 ? (
          <Text size="2" color="gray" style={{ fontStyle: "italic" }}>
            Ingen e-post mottatt ennå.
          </Text>
        ) : (
          <Table.Root variant="surface" size="1">
            <Table.Header>
              <Table.Row>
                <Table.ColumnHeaderCell>Tid</Table.ColumnHeaderCell>
                <Table.ColumnHeaderCell>Fra</Table.ColumnHeaderCell>
                <Table.ColumnHeaderCell>Emne</Table.ColumnHeaderCell>
                <Table.ColumnHeaderCell>Vedlegg</Table.ColumnHeaderCell>
                <Table.ColumnHeaderCell>Resultat</Table.ColumnHeaderCell>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {deliveries.map((d) => {
                // A rejection whose sender has since been approved is history,
                // not a to-do: drop the stale "is not a member" reason and the
                // approve button, and say what would actually help now.
                const settled =
                  d.status === "rejected_sender" && senderAllowed.has(d.fromAddress)
                const heldCount =
                  d.heldUntil && d.heldUntil > new Date() ? parseHeldFiles(d.heldFiles).length : 0
                return (
                  <Table.Row key={d.id}>
                    <Table.Cell>{formatWhen(d.receivedAt)}</Table.Cell>
                    <Table.Cell>{d.fromAddress}</Table.Cell>
                    <Table.Cell>
                      {d.noteSetId ? (
                        <Link href={`/notesett/${d.noteSetId}`}>{d.subject ?? "Uten emne"}</Link>
                      ) : (
                        (d.subject ?? "Uten emne")
                      )}
                    </Table.Cell>
                    <Table.Cell>{d.attachmentCount}</Table.Cell>
                    <Table.Cell>
                      <DeliveryResult
                        status={d.status}
                        reason={d.reason}
                        settled={settled}
                        heldCount={heldCount}
                        shareLinks={parseShareLinks(d.shareLinks)}
                        action={
                          d.status === "rejected_sender" ? (
                            <ApproveSenderButton address={d.fromAddress} heldCount={heldCount} />
                          ) : null
                        }
                      />
                    </Table.Cell>
                  </Table.Row>
                )
              })}
            </Table.Body>
          </Table.Root>
        )}
      </Flex>
    </Flex>
  )
}
