import { Button, Flex, Heading, Link, Text, TextField } from "@radix-ui/themes"

export interface DemoOfferViewProps {
  limit: number
  supportEmail: string
  name: string
  onNameChange: (name: string) => void
  onSubmit: () => void
  pending: boolean
  error: string | null
}

/** The look of the no-organization screen; `DemoOffer` wires it to `startDemo`. */
export function DemoOfferView({
  limit,
  supportEmail,
  name,
  onNameChange,
  onSubmit,
  pending,
  error,
}: DemoOfferViewProps) {
  return (
    <Flex
      direction="column"
      align="center"
      justify="center"
      gap="5"
      style={{ minHeight: "60svh", textAlign: "center" }}
    >
      <Flex direction="column" align="center" gap="2">
        <Heading size="6">Prøv Notegruva</Heading>
        <Text size="3" color="gray" style={{ maxWidth: "48ch" }}>
          Kontoen din er ikke med i noen organisasjon ennå. Start en demo og
          last opp opptil {limit} notesett. Vil du ha full tilgang, kontakt oss
          på <Link href={`mailto:${supportEmail}`}>{supportEmail}</Link>.
        </Text>
      </Flex>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          onSubmit()
        }}
        style={{ width: "min(100%, 360px)" }}
      >
        <Flex direction="column" gap="3">
          <TextField.Root
            size="3"
            placeholder="Navn på korpset eller koret"
            value={name}
            maxLength={80}
            onChange={(e) => onNameChange(e.target.value)}
            disabled={pending}
          />
          <Button size="3" type="submit" disabled={pending}>
            {pending ? "Starter…" : "Start demo"}
          </Button>
          {error && (
            <Text size="2" color="red">
              {error}
            </Text>
          )}
        </Flex>
      </form>
      <Text size="2" color="gray" style={{ maxWidth: "48ch" }}>
        Bruker korpset ditt allerede Notegruva? Be dirigenten invitere deg, så
        slipper du demoen.
      </Text>
    </Flex>
  )
}
