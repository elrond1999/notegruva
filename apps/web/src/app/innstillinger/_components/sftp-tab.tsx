import Link from "next/link"
import { Badge, Flex, Table, Text } from "@radix-ui/themes"
import { db } from "@/db/index"
import { ingestBatchDocuments, ingestBatches, noteSets } from "@/db/schema"
import { and, desc, eq, inArray, ne } from "drizzle-orm"
import { getSftpAccount, getSftpHost } from "@/lib/sftp-account"
import { closeQuietBatches } from "@/lib/ingest-batch"
import { parseOutcome } from "@/lib/ingest-grouping"
import { CHANNEL_LABEL, MOVED_CHANNEL, formatWhen } from "@/lib/batch-labels"
import { FILES_HREF } from "@/lib/staging-href"
import { SftpAccess } from "./sftp-access"
import { SCAN_GUIDE_HREF } from "../../_components/scan-guide"

const BATCH_STATUS: Record<string, { label: string; color: "orange" | "blue" | "green" }> = {
  open: { label: "tar imot", color: "orange" },
  closed: { label: "sorteres", color: "blue" },
  grouped: { label: "sortert", color: "green" },
}

const OUTCOME_NOTE: Record<string, string> = {
  new: "",
  added: " (nye sider)",
  review: " (trenger tilsyn)",
}

/** The *SFTP* tab: the printer's login and the latest ingest batches. */
export async function SftpTab({ orgId }: { orgId: string }) {
  // Backstop for the SFTP gateway's quiet timer (no scheduler in this app).
  await closeQuietBatches(orgId)
  const sftpAccount = await getSftpAccount(orgId)
  const batches = await db
    .select()
    .from(ingestBatches)
    .where(and(eq(ingestBatches.orgId, orgId), ne(ingestBatches.channel, MOVED_CHANNEL)))
    .orderBy(desc(ingestBatches.createdAt))
    .limit(10)
  const batchIds = batches.map((b) => b.id)
  const outcomeIds = [...new Set(batches.flatMap((b) => parseOutcome(b.outcome).map((o) => o.noteSetId)))]
  const [batchDocuments, outcomeSets] = await Promise.all([
    batchIds.length > 0
      ? db
          .select({ batchId: ingestBatchDocuments.batchId })
          .from(ingestBatchDocuments)
          .where(inArray(ingestBatchDocuments.batchId, batchIds))
      : [],
    outcomeIds.length > 0
      ? db
          .select({ id: noteSets.id, title: noteSets.title })
          .from(noteSets)
          .where(inArray(noteSets.id, outcomeIds))
      : [],
  ])

  return (
    <Flex direction="column" gap="6">
      <Flex direction="column" gap="3">
        <Text size="2" color="gray" style={{ maxWidth: "60ch" }}>
          Sett opp skriveren til å skanne til SFTP med opplysningene under, så
          går skanningene rett inn i Notegruva. Skann gjerne flere sanger etter
          hverandre: når det har gått noen minutter uten nye filer, sorterer
          Notegruva filene i notesett etter tittelen på sidene, og alle i
          organisasjonen får en e-post når de er klare.
        </Text>
        <Text size="2" color="gray" style={{ maxWidth: "60ch" }}>
          <Text weight="medium">Velg A3 som skanneformat.</Text> Noter er ofte større enn A4 og Letter, og da
          kutter skanneren det som stikker utenfor. Ser skanningen avskåret ut, får alle i organisasjonen beskjed
          med en gang. <Link href={SCAN_GUIDE_HREF}>Se hele skanneguiden.</Link>
        </Text>
        <SftpAccess host={getSftpHost()} username={sftpAccount?.username ?? null} />
        {sftpAccount?.lastLoginAt && (
          <Text size="1" color="gray">
            Sist innlogget {formatWhen(sftpAccount.lastLoginAt)}
          </Text>
        )}
        <Text size="2" color="gray" style={{ maxWidth: "60ch" }}>
          Innloggingen kan bare laste opp filer, ikke lese eller slette noe. Har
          passordet kommet på avveie, lag et nytt.
        </Text>
      </Flex>

      <hr className="editorial-rule" />

      <Flex direction="column" gap="3">
        <Flex align="baseline" gap="3">
          <span className="editorial-eyebrow">Siste innleveringer</span>
          <Text size="2" color="gray">
            Fil for fil under <Link href={FILES_HREF}>Filer</Link>
          </Text>
        </Flex>
        {batches.length === 0 ? (
          <Text size="2" color="gray" style={{ fontStyle: "italic" }}>
            Ingen innleveringer ennå.
          </Text>
        ) : (
          <Table.Root variant="surface" size="1">
            <Table.Header>
              <Table.Row>
                <Table.ColumnHeaderCell>Tid</Table.ColumnHeaderCell>
                <Table.ColumnHeaderCell>Kanal</Table.ColumnHeaderCell>
                <Table.ColumnHeaderCell>Filer</Table.ColumnHeaderCell>
                <Table.ColumnHeaderCell>Notesett</Table.ColumnHeaderCell>
                <Table.ColumnHeaderCell>Status</Table.ColumnHeaderCell>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {batches.map((b) => {
                const status = BATCH_STATUS[b.status]
                const sets = parseOutcome(b.outcome).flatMap((o) => {
                  const set = outcomeSets.find((n) => n.id === o.noteSetId)
                  return set ? [{ ...set, note: OUTCOME_NOTE[o.kind] }] : []
                })
                return (
                  <Table.Row key={b.id}>
                    <Table.Cell>{formatWhen(b.createdAt)}</Table.Cell>
                    <Table.Cell>{CHANNEL_LABEL[b.channel] ?? b.channel}</Table.Cell>
                    <Table.Cell>{batchDocuments.filter((d) => d.batchId === b.id).length}</Table.Cell>
                    <Table.Cell>
                      <Flex direction="column" gap="1">
                        {sets.map((n) => (
                          <Text key={n.id} size="2">
                            <Link href={`/notesett/${n.id}`}>{n.title ?? "Uten tittel"}</Link>
                            {n.note}
                          </Text>
                        ))}
                      </Flex>
                    </Table.Cell>
                    <Table.Cell>
                      <Badge size="1" color={status?.color ?? "gray"} variant="soft">
                        {status?.label ?? b.status}
                      </Badge>
                      {b.notifiedAt && (
                        <Text size="1" color="gray" as="div">
                          varslet {formatWhen(b.notifiedAt)}
                        </Text>
                      )}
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
