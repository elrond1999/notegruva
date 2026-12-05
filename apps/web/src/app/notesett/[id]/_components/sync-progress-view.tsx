"use client"

import Link from "next/link"
import { Button, Flex, Progress, Text } from "@radix-ui/themes"
import { NoteSpinner } from "@/app/_components/note-spinner"
import type { SyncStepRow } from "@/app/_components/sync-steps"

export interface SyncProgressViewProps {
  title: string | null
  /** Waiting in the server's queue behind another upload. */
  queued?: boolean
  rows: SyncStepRow[]
  /** How far along the whole upload is, 0 to 100. */
  percent: number
  onCancel: () => void
}

/**
 * The note set page while it uploads to Styreportalen: nothing but the
 * upload, step by step. Starting an upload goes back to the list (the
 * header's queue shows it); this is what the set's page shows when opened
 * from the queue. The upload runs on the server, so it says the director
 * may go on with other note sets.
 */
export function SyncProgressView({ title, queued = false, rows, percent, onCancel }: SyncProgressViewProps) {
  // Nothing has started while it waits its turn.
  const shown = queued ? rows.map((row) => ({ ...row, state: "pending" as const, detail: null })) : rows
  const shownPercent = queued ? 0 : percent
  return (
    <Flex justify="center" pt="8">
      <Flex direction="column" gap="5" style={{ width: "100%", maxWidth: 520 }}>
        <Flex direction="column" gap="1">
          <span className="editorial-eyebrow">Styreportalen</span>
          <h1 className="editorial-title" style={{ fontSize: "var(--font-size-7)", margin: 0 }}>
            Laster opp{title ? ` «${title}»` : ""}
          </h1>
          <Text size="2" color="gray">
            {queued ? "Venter på tur. " : ""}
            Opplastingen går i bakgrunnen. Du trenger ikke vente her: jobb med andre notesett, eller
            lukk siden. Følg den i køen øverst.
          </Text>
        </Flex>

        <Flex direction="column" gap="2">
          <Progress value={shownPercent} color="bronze" size="3" radius="full" />
          <Text size="1" color="gray" style={{ fontVariantNumeric: "tabular-nums" }}>
            {shownPercent} %
          </Text>
        </Flex>

        <Flex direction="column" gap="3" asChild>
          <ol style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {shown.map((row) => (
              <Flex key={row.key} gap="3" align="center" asChild>
                <li aria-current={row.state === "active" ? "step" : undefined}>
                  <Flex justify="center" align="center" style={{ width: 40, flexShrink: 0 }}>
                    <StepMark state={row.state} />
                  </Flex>
                  <Flex direction="column">
                    <Text
                      size="3"
                      weight={row.state === "active" ? "medium" : "regular"}
                      color={row.state === "pending" ? "gray" : undefined}
                    >
                      {row.label}
                    </Text>
                    {row.detail && (
                      <Text size="2" color="gray" style={{ fontVariantNumeric: "tabular-nums" }}>
                        {row.detail}
                      </Text>
                    )}
                  </Flex>
                </li>
              </Flex>
            ))}
          </ol>
        </Flex>

        <Flex gap="3" wrap="wrap">
          <Button asChild>
            <Link href="/notesett">Til notesettene</Link>
          </Button>
          <Button variant="soft" color="gray" onClick={onCancel}>
            Avbryt opplasting
          </Button>
        </Flex>
      </Flex>
    </Flex>
  )
}

function StepMark({ state }: { state: SyncStepRow["state"] }) {
  if (state === "active") return <NoteSpinner size={18} label="Pågår" />
  if (state === "done") {
    return (
      <svg width="18" height="18" viewBox="0 0 18 18" aria-label="Ferdig">
        <circle cx="9" cy="9" r="9" fill="var(--accent-9)" />
        <path
          d="M5 9.2l2.6 2.6L13 6.4"
          fill="none"
          stroke="var(--accent-contrast)"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    )
  }
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-label="Venter">
      <circle cx="9" cy="9" r="8" fill="none" stroke="var(--gray-a7)" strokeWidth="1.5" />
    </svg>
  )
}
