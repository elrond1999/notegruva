import type { ReactNode } from "react"
import Link from "next/link"
import { Flex, Link as RadixLink, Table, Text } from "@radix-ui/themes"
import { formatKr, formatMonth, type CostLine, type CostViewModel } from "@/lib/cost-view-model"

/** The months as links, the open one as plain text. */
function Months({ months, active }: { months: string[]; active: string }) {
  if (months.length < 2) return null
  return (
    <Flex gap="3" wrap="wrap">
      {months.map((m) =>
        m === active ? (
          <Text key={m} size="2" weight="medium">
            {formatMonth(m)}
          </Text>
        ) : (
          <RadixLink key={m} asChild size="2">
            <Link href={`/innstillinger?fane=kostnad&maaned=${m}`}>{formatMonth(m)}</Link>
          </RadixLink>
        ),
      )}
    </Flex>
  )
}

function Lines({ lines }: { lines: CostLine[] }) {
  return (
    <Table.Root variant="surface" size="1">
      <Table.Body>
        {lines.map((l) => (
          <Table.Row key={l.label} align="center">
            <Table.RowHeaderCell>
              <Flex direction="column">
                <Text size="2">{l.label}</Text>
                {l.note && (
                  <Text size="1" color="gray">
                    {l.note}
                  </Text>
                )}
              </Flex>
            </Table.RowHeaderCell>
            <Table.Cell justify="end" style={{ whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
              {formatKr(l.kr)}
            </Table.Cell>
          </Table.Row>
        ))}
      </Table.Body>
    </Table.Root>
  )
}

function Details({ summary, children }: { summary: string; children: ReactNode }) {
  return (
    <details>
      <summary style={{ cursor: "pointer", marginBottom: "var(--space-2)" }}>
        <Text size="2" weight="medium">
          {summary}
        </Text>
      </summary>
      {children}
    </details>
  )
}

/**
 * The *Kostnad* tab (docs/use-cases.md, UC-10): what the org costs in a month.
 * `model` is null when the org had no note sets then.
 */
export function CostView({
  month,
  months,
  ongoing,
  model,
}: {
  month: string
  months: string[]
  /** The month is not over, so the numbers still grow. */
  ongoing: boolean
  model: CostViewModel | null
}) {
  return (
    <Flex direction="column" gap="4" style={{ maxWidth: "60ch" }}>
      <Months months={months} active={month} />
      {model ? (
        <>
          <Flex direction="column" gap="1">
            <Text size="2" color="gray">
              {formatMonth(month)}
              {ongoing ? ", så langt" : ""}
            </Text>
            <Text size="8" weight="medium" style={{ fontVariantNumeric: "tabular-nums" }}>
              {formatKr(model.totalKr)}
            </Text>
            <Text size="2" color="gray">
              Beregnet kostnad for maskiner og lagring, etter listepris og uten mva. Dette er ikke en faktura, og
              tallene kan endre seg litt i ettertid.
            </Text>
          </Flex>
          <Lines lines={model.lines} />
          <Details summary="Hva de faste kostnadene er">
            <Lines lines={model.fixed} />
          </Details>
          {model.sets.length > 0 && (
            <Details summary={`Notesett det er jobbet med (${model.sets.length})`}>
              <Table.Root variant="surface" size="1">
                <Table.Header>
                  <Table.Row>
                    <Table.ColumnHeaderCell>Notesett</Table.ColumnHeaderCell>
                    <Table.ColumnHeaderCell justify="end">Sider</Table.ColumnHeaderCell>
                    <Table.ColumnHeaderCell justify="end">Kostnad</Table.ColumnHeaderCell>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {model.sets.map((s) => (
                    <Table.Row key={s.id}>
                      <Table.RowHeaderCell>
                        <RadixLink asChild size="2">
                          <Link href={`/notesett/${s.id}`} prefetch={false}>
                            {s.title}
                          </Link>
                        </RadixLink>
                      </Table.RowHeaderCell>
                      <Table.Cell justify="end" style={{ fontVariantNumeric: "tabular-nums" }}>
                        {s.pages}
                      </Table.Cell>
                      <Table.Cell justify="end" style={{ whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
                        {formatKr(s.kr)}
                      </Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table.Root>
            </Details>
          )}
        </>
      ) : (
        <Text size="2" color="gray">
          Ingen kostnad i {formatMonth(month)}.
        </Text>
      )}
    </Flex>
  )
}
