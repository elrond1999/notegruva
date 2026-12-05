import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { Button, Flex, Table, Text } from "@radix-ui/themes"
import { DeliveryResult } from "./delivery-result"

/**
 * Every state the delivery log's "Resultat" cell can be in. These are close to
 * unreachable in a running app — one needs a rejected delivery whose
 * attachments are still held — and the page they live on is a server component
 * behind auth, so this is the only place they can be looked at.
 */
export default {
  title: "Delivery Result",
} satisfies Meta

/** Stand-in for the real approve control, which imports a server action. */
const ApproveStub = ({ held }: { held: number }) => (
  <Button size="1" variant="soft">
    {held > 0 ? `Godkjenn og behandle ${held} filer` : "Godkjenn avsender"}
  </Button>
)

export const Accepted: StoryFn = () => (
  <DeliveryResult status="accepted" reason={null} settled={false} heldCount={0} />
)

export const UnknownAddress: StoryFn = () => (
  <DeliveryResult
    status="rejected_unknown_address"
    reason="Ukjent mottakeradresse: noter+feilskrevet@post.notegruva.no. Sjekk innleveringsadressen i Notegruva."
    settled={false}
    heldCount={0}
  />
)

export const NoAttachments: StoryFn = () => (
  <DeliveryResult
    status="rejected_no_attachments"
    reason="Fant ingen noter i e-posten. Legg ved skannede sider som PDF, PNG eller JPG. Er filene større enn ca. 18 MB, kan e-postklienten ha byttet dem ut med en delingslenke — da må de lastes opp i Notegruva i stedet."
    settled={false}
    heldCount={0}
  />
)

/**
 * The notes were sent, but the sender's provider swapped them for a cloud
 * link. The link is the whole point of the row — it is the only route to the
 * files, since we cannot fetch from Drive.
 */
export const SentAsShareLink: StoryFn = () => (
  <DeliveryResult
    status="rejected_share_link"
    reason={
      "Notene ble sendt som en delingslenke til Google Drive, ikke som vedlegg. " +
      "Det skjer automatisk når vedleggene er for store for e-post. Notegruva kan " +
      "ikke hente filer fra en slik lenke — last dem ned selv og last dem opp i " +
      "Notegruva, eller send dem på e-post igjen fordelt på flere e-poster så hver " +
      "av dem blir under ca. 18 MB."
    }
    settled={false}
    heldCount={0}
    shareLinks={[
      { providerName: "Google Drive", url: "https://drive.google.com/file/d/1AbCdEfGhIj/view" },
    ]}
  />
)

/** One message can carry several, and from more than one provider. */
export const SentAsSeveralShareLinks: StoryFn = () => (
  <DeliveryResult
    status="rejected_share_link"
    reason="Notene ble sendt som en delingslenke til Google Drive, ikke som vedlegg."
    settled={false}
    heldCount={0}
    shareLinks={[
      { providerName: "Google Drive", url: "https://drive.google.com/file/d/1AbC/view" },
      { providerName: "Google Drive", url: "https://drive.google.com/file/d/2DeF/view" },
      { providerName: "WeTransfer", url: "https://we.tl/t-XyZ123" },
    ]}
  />
)

/** The common case: an unknown sender whose files we kept. */
export const SenderRejectedWithHeldFiles: StoryFn = () => (
  <DeliveryResult
    status="rejected_sender"
    reason="skanner@officejet.local er ikke godkjent som avsender for denne organisasjonen. Vedleggene er tatt vare på — når en administrator godkjenner adressen i Notegruva, blir de behandlet automatisk."
    settled={false}
    heldCount={3}
    action={<ApproveStub held={3} />}
  />
)

/** Over a hold cap, or rejected before holds existed: nothing kept. */
export const SenderRejectedNothingHeld: StoryFn = () => (
  <DeliveryResult
    status="rejected_sender"
    reason="kari.nordmann@example.no er ikke godkjent som avsender for denne organisasjonen. Be en administrator godkjenne adressen i Notegruva, og send e-posten på nytt."
    settled={false}
    heldCount={0}
    action={<ApproveStub held={0} />}
  />
)

/** After approval — the state that was reported as contradictory. */
export const SettledNothingToReplay: StoryFn = () => (
  <DeliveryResult status="rejected_sender" reason={null} settled heldCount={0} />
)

/** Approved, but the held files could not be read back. */
export const SettledReplayFailed: StoryFn = () => (
  <DeliveryResult status="rejected_sender" reason={null} settled heldCount={2} />
)

export const Failed: StoryFn = () => (
  <DeliveryResult
    status="failed"
    reason="Notegruva klarte ikke å ta imot vedleggene. Prøv igjen senere."
    settled={false}
    heldCount={0}
  />
)

/**
 * All states in the real table, which is how they are actually read — the
 * question that matters is whether a settled row still reads as a to-do next
 * to a live one.
 */
export const InContext: StoryFn = () => (
  <Flex direction="column" gap="3" style={{ maxWidth: 900 }}>
    <Text size="1" color="gray">
      SISTE LEVERANSER
    </Text>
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
        <Table.Row>
          <Table.Cell>01. sep., 10:20</Table.Cell>
          <Table.Cell>ola.nordmann@example.no</Table.Cell>
          <Table.Cell>skanning igjen</Table.Cell>
          <Table.Cell>1</Table.Cell>
          <Table.Cell>
            <DeliveryResult status="accepted" reason={null} settled={false} heldCount={0} />
          </Table.Cell>
        </Table.Row>
        <Table.Row>
          <Table.Cell>01. sep., 11:05</Table.Cell>
          <Table.Cell>ola.nordmann@example.no</Table.Cell>
          <Table.Cell>ny skanning</Table.Cell>
          <Table.Cell>0</Table.Cell>
          <Table.Cell>
            <DeliveryResult
              status="rejected_share_link"
              reason={
                "Notene ble sendt som en delingslenke til Google Drive, ikke som vedlegg. " +
                "Det skjer automatisk når vedleggene er for store for e-post. Notegruva " +
                "kan ikke hente filer fra en slik lenke — last dem ned selv og last dem " +
                "opp i Notegruva, eller send dem på e-post igjen fordelt på flere " +
                "e-poster så hver av dem blir under ca. 18 MB."
              }
              settled={false}
              heldCount={0}
              shareLinks={[
                {
                  providerName: "Google Drive",
                  url: "https://drive.google.com/file/d/1AbCdEfGhIj/view",
                },
              ]}
            />
          </Table.Cell>
        </Table.Row>
        <Table.Row>
          <Table.Cell>01. sep., 10:18</Table.Cell>
          <Table.Cell>kari.nordmann@example.no</Table.Cell>
          <Table.Cell>skanning</Table.Cell>
          <Table.Cell>2</Table.Cell>
          <Table.Cell>
            <DeliveryResult status="rejected_sender" reason={null} settled heldCount={0} />
          </Table.Cell>
        </Table.Row>
        <Table.Row>
          <Table.Cell>01. sep., 09:04</Table.Cell>
          <Table.Cell>skanner@officejet.local</Table.Cell>
          <Table.Cell>Scan from HP OfficeJet</Table.Cell>
          <Table.Cell>3</Table.Cell>
          <Table.Cell>
            <DeliveryResult
              status="rejected_sender"
              reason="skanner@officejet.local er ikke godkjent som avsender for denne organisasjonen. Vedleggene er tatt vare på — når en administrator godkjenner adressen i Notegruva, blir de behandlet automatisk."
              settled={false}
              heldCount={3}
              action={<ApproveStub held={3} />}
            />
          </Table.Cell>
        </Table.Row>
      </Table.Body>
    </Table.Root>
  </Flex>
)
