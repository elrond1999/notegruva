import type { ReactNode } from "react"
import { Button, Card, Flex, Text } from "@radix-ui/themes"
import { NoteSpinner } from "./note-spinner"

/** Where a Styreportalen sync is, from the director's side. */
export type SyncFlowStep = "login" | "check" | "confirm" | "upload"

const STEPS: Array<{ key: SyncFlowStep; label: string }> = [
  { key: "login", label: "Logg inn" },
  { key: "check", label: "Sjekk" },
  { key: "confirm", label: "Bekreft" },
  { key: "upload", label: "Last opp" },
]

/**
 * The card every step of a Styreportalen sync sits in before the upload
 * starts (login, the voice and entry check, the confirmation), with the
 * steps across the top. The director sees where they are and what comes
 * next, and the page does not jump between differently coloured boxes. Used
 * on the set's own page and by the home page's bulk upload.
 */
export function SyncFlowCard({ step, children }: { step: SyncFlowStep; children: ReactNode }) {
  const current = STEPS.findIndex((s) => s.key === step)
  return (
    <Card size="2">
      <Flex direction="column" gap="4">
        <Flex asChild align="center" gap="2" wrap="wrap">
          <ol aria-label="Opplasting til Styreportalen" style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {STEPS.map((s, i) => (
              <Flex key={s.key} asChild align="center" gap="2">
                <li aria-current={i === current ? "step" : undefined}>
                  {i > 0 && <Chevron />}
                  <StepLabel index={i} label={s.label} state={i < current ? "done" : i === current ? "active" : "pending"} />
                </li>
              </Flex>
            ))}
          </ol>
        </Flex>
        {children}
      </Flex>
    </Card>
  )
}

/**
 * The check step: a spinner, what it waits for, and a way out. `waiting`:
 * the sync machine runs another job first (one at a time), so the check has
 * not started.
 */
export function SyncCheckCard({
  note,
  waiting = false,
  onCancel,
}: {
  note?: string
  waiting?: boolean
  onCancel: () => void
}) {
  return (
    <SyncFlowCard step="check">
      <Flex align="center" gap="3">
        <NoteSpinner size={18} label={waiting ? "Venter" : "Sjekker"} />
        <Text size="2" style={{ flex: 1 }}>
          {waiting
            ? "Venter på tur. Sjekken av stemmer og oppføringer i Styreportalen starter når det som kjører nå er ferdig."
            : "Sjekker stemmer og oppføringer i Styreportalen…"}
          {note && <Text color="gray"> {note}</Text>}
        </Text>
        <Button variant="soft" size="1" color="gray" onClick={onCancel}>
          Avbryt
        </Button>
      </Flex>
    </SyncFlowCard>
  )
}

function StepLabel({ index, label, state }: { index: number; label: string; state: "done" | "active" | "pending" }) {
  if (state === "active") {
    return (
      <Text
        size="1"
        weight="medium"
        style={{
          background: "var(--accent-a3)",
          color: "var(--accent-11)",
          borderRadius: "var(--radius-2)",
          padding: "3px 10px",
        }}
      >
        {index + 1} {label}
      </Text>
    )
  }
  if (state === "done") {
    return (
      <Flex align="center" gap="1">
        <svg width="14" height="14" viewBox="0 0 18 18" aria-label="Ferdig">
          <circle cx="9" cy="9" r="9" fill="var(--accent-9)" />
          <path
            d="M5 9.2l2.6 2.6L13 6.4"
            fill="none"
            stroke="var(--accent-contrast)"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        <Text size="1" color="gray">
          {label}
        </Text>
      </Flex>
    )
  }
  return (
    <Text size="1" style={{ color: "var(--gray-a9)" }}>
      {index + 1} {label}
    </Text>
  )
}

function Chevron() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" style={{ color: "var(--gray-a8)" }}>
      <path d="M4.5 2.5L8 6l-3.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  )
}
