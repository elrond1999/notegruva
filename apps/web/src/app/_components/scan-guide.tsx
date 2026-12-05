import type { ReactNode } from "react"
import { Flex, Heading, Text } from "@radix-ui/themes"
import { ScanTipArtwork, type ScanTipArt } from "./scan-guide-art"

/** Where the guide lives, for links to it from other pages. */
export const SCAN_GUIDE_HREF = "/innstillinger?fane=skanning"

const SETTINGS: { label: string; value: string; why: string }[] = [
  {
    label: "Format",
    value: "A3",
    why: "Noter er ofte større enn A4. Med et mindre format kutter skanneren det som stikker utenfor.",
  },
  {
    label: "Oppløsning",
    value: "400 DPI",
    why: "Små noter og liten tekst må være skarpe for at Notegruva skal lese dem riktig.",
  },
  {
    label: "Filtype",
    value: "PDF",
    why: "Én PDF kan ha mange sider. Bilder som PNG, JPG og TIFF går også.",
  },
]

const TIPS: { art: ScanTipArt; title: string; body: string }[] = [
  {
    art: "cut",
    title: "Del ark som er større enn A3",
    body: "En stemme trykt over to sider kan være litt større enn A3. Del arket på midten og skann hver halvdel for seg. Det går fint så lenge hver halvdel har noe som viser hvilken stemme det er, for eksempel en topptekst eller en bunntekst.",
  },
  {
    art: "overview",
    title: "Skann oversiktssiden",
    body: "Har du en side som lister alle stemmene, skann den sammen med resten. Da vet Notegruva hvilke stemmer settet skal ha, og sier fra om noen mangler.",
  },
  {
    art: "cover",
    title: "Forsiden er valgfri",
    body: "Skanner du forsiden, blir den bildet på notesettet i Notegruva. Det gjør settet lettere å kjenne igjen og holde orden på senere.",
  },
]

const HANDLED: string[] = [
  "Sidene kan ligge opp ned eller skjevt. Notegruva roterer dem og retter dem opp.",
  "Tomt område rundt notene gjør ingenting. Det blir beskåret bort.",
  "Skann gjerne flere sanger etter hverandre. Notegruva sorterer sidene i notesett etter tittelen.",
]

const GRID = { display: "grid", gap: "var(--space-4)" } as const

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Flex direction="column" gap="3" asChild>
      <section>
        <span className="editorial-eyebrow">{title}</span>
        {children}
      </section>
    </Flex>
  )
}

/**
 * How to scan so Notegruva gets it right: the scanner settings, a few tips,
 * and what the director does not need to think about. Shown on the home page
 * while the organization has no note sets, and always under *Innstillinger* →
 * *Skanning* (docs/use-cases.md, *The scanning guide*). `title` is for places
 * where the page has no heading of its own for it.
 */
export function ScanGuide({ title }: { title?: string }) {
  return (
    <Flex direction="column" gap="6" style={{ maxWidth: 880 }}>
      {title && (
        <Flex direction="column" gap="1">
          <Heading as="h2" size="6" weight="regular" className="editorial-title">
            {title}
          </Heading>
          <Text size="2" color="gray">
            Tre innstillinger på skanneren, og noen tips som hjelper Notegruva å sortere riktig.
          </Text>
        </Flex>
      )}

      <Section title="Innstillinger på skanneren">
        <div style={{ ...GRID, gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
          {SETTINGS.map((s) => (
            <Flex
              key={s.label}
              direction="column"
              gap="1"
              p="4"
              style={{
                background: "var(--gray-1)",
                border: "1px solid var(--gray-a5)",
                borderRadius: "var(--radius-3)",
              }}
            >
              <Text size="1" color="gray">
                {s.label}
              </Text>
              <Text size="6" className="editorial-title">
                {s.value}
              </Text>
              <Text size="2" color="gray">
                {s.why}
              </Text>
            </Flex>
          ))}
        </div>
      </Section>

      <Section title="Tips">
        <div style={{ ...GRID, gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))" }}>
          {TIPS.map((t) => (
            <Flex key={t.title} direction="column" gap="1">
              <Flex direction="column" mb="2">
                <ScanTipArtwork kind={t.art} />
              </Flex>
              <Text size="3" weight="medium">
                {t.title}
              </Text>
              <Text size="2" color="gray">
                {t.body}
              </Text>
            </Flex>
          ))}
        </div>
      </Section>

      <Section title="Dette ordner Notegruva">
        <ul style={{ margin: 0, paddingLeft: "1.1em", display: "grid", gap: "var(--space-1)" }}>
          {HANDLED.map((line) => (
            <li key={line}>
              <Text size="2" color="gray">
                {line}
              </Text>
            </li>
          ))}
        </ul>
      </Section>
    </Flex>
  )
}
