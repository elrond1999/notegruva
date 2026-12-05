import { Callout, Flex, Link, Text } from "@radix-ui/themes"

const CHANNEL_TEXT = {
  sftp: "Med SFTP skanner skriveren rett inn i Notegruva, uten minnepinne eller PC.",
  epost: "Med e-post sender eller videresender du skannede noter til en egen adresse, og de sorteres i notesett.",
} as const

/**
 * Stands in for the SFTP and E-post tabs in a demo org: the channel is shown,
 * but its address or login is not made until the org has full access
 * (lib/org-plan.ts).
 */
export function PlanGate({
  channel,
  supportEmail,
}: {
  channel: keyof typeof CHANNEL_TEXT
  supportEmail: string
}) {
  return (
    <Flex direction="column" gap="3">
      <Text size="2" color="gray" style={{ maxWidth: "60ch" }}>
        {CHANNEL_TEXT[channel]}
      </Text>
      <Callout.Root color="bronze" style={{ maxWidth: "60ch" }}>
        <Callout.Text>
          <strong>Krever full tilgang.</strong> Demoen har bare opplasting i
          nettleseren. Kontakt{" "}
          <Link href={`mailto:${supportEmail}`}>{supportEmail}</Link> for å
          åpne resten.
        </Callout.Text>
      </Callout.Root>
    </Flex>
  )
}
