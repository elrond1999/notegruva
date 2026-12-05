"use client"

import type { ComponentType, ReactNode } from "react"
import { Button, Card, Flex, Heading, Text } from "@radix-ui/themes"
import { fileImageUrl } from "@/lib/file-image"
import { formatWhen } from "@/lib/batch-labels"
import { rescanPagesText, type RescanSet, type RescanVoice } from "@/lib/rescan-list"

type LinkLike = ComponentType<{ href: string; children: ReactNode; style?: React.CSSProperties }>
// The host passes next/link; stories use this plain anchor.
const PlainLink: LinkLike = ({ href, children, style }) => (
  <a href={href} style={style}>
    {children}
  </a>
)

interface RescanListViewProps {
  sets: RescanSet[]
  /** Voice keys whose clear is running, as `${noteSetId}|${voiceKey}`. */
  pending?: ReadonlySet<string>
  /** "Fjern merket": the voice was rescanned, or did not need it after all. */
  onClear: (noteSetId: string, voice: RescanVoice) => void
  LinkComponent?: LinkLike
}

/**
 * *Trenger ny skann* (`/ny-skann`): every voice someone flagged, grouped by
 * note set, for whoever stands at the scanner (docs/use-cases.md,
 * *Workflow* → *Rescans*). Each line says how many of the voice's pages to
 * scan and shows them small. A line goes away by itself once a new scan is
 * preferred over the flagged one; "Fjern merket" takes it off by hand.
 * Presentational; `rescan-list.tsx` wires the action.
 */
export function RescanListView({ sets, pending, onClear, LinkComponent = PlainLink }: RescanListViewProps) {
  if (sets.length === 0) {
    return (
      <Text size="2" color="gray">
        Ingenting venter på ny skanning. Merk en stemme med skannerknappen på notesettets side, eller en enkelt
        side fra den store visningen.
      </Text>
    )
  }

  return (
    <Flex direction="column" gap="4">
      {sets.map((set) => (
        <Card key={set.noteSetId} size="2">
          <Flex direction="column" gap="3">
            <Heading size="4" weight="medium">
              <LinkComponent href={set.href} style={{ color: "inherit" }}>
                {set.title ?? "Uten tittel"}
              </LinkComponent>
            </Heading>
            {set.voices.map((voice) => {
              const busy = pending?.has(`${set.noteSetId}|${voice.key}`) ?? false
              return (
                <Flex
                  key={voice.key}
                  align="center"
                  gap="3"
                  wrap="wrap"
                  style={{ borderTop: "1px solid var(--gray-a4)", paddingTop: "var(--space-3)" }}
                >
                  <Flex direction="column" gap="1" style={{ flex: "1 1 180px", minWidth: 0 }}>
                    <Text size="3" weight="medium">
                      {voice.label}
                    </Text>
                    <Text size="1" color="gray">
                      {rescanPagesText(voice.pages.length, voice.totalPages)} · merket {formatWhen(voice.requestedAt)}
                      {voice.requestedBy ? ` av ${voice.requestedBy}` : ""}
                    </Text>
                  </Flex>
                  <Flex gap="2">
                    {voice.pages.map((p) => (
                      <LinkComponent key={p.id} href={set.href}>
                        <img
                          src={fileImageUrl(p.id, "preview", p.updatedAt)}
                          alt=""
                          style={{
                            width: 48,
                            aspectRatio: "3 / 4",
                            objectFit: "contain",
                            background: "var(--gray-a2)",
                            border: "1px solid var(--orange-a7)",
                            borderRadius: "var(--radius-2)",
                            display: "block",
                          }}
                        />
                      </LinkComponent>
                    ))}
                  </Flex>
                  <Button size="1" variant="soft" color="gray" loading={busy} onClick={() => onClear(set.noteSetId, voice)}>
                    Fjern merket
                  </Button>
                </Flex>
              )
            })}
          </Flex>
        </Card>
      ))}
    </Flex>
  )
}
