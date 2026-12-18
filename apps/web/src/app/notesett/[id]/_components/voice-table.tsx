"use client"

import { useState, type ReactNode } from "react"
import { Badge, Box, Button, Flex, Text, Tooltip } from "@radix-ui/themes"
import { VoiceNameEditor, type VoiceRename } from "@/app/_components/voice-name-editor"
import { pageVerdict } from "@/lib/page-verdict"
import { RescanControl } from "./rescan-control"
import { songRangeText } from "./voice-completeness"
import { voiceRowDomId, type InstrumentRow } from "./voice-validation-summary"

/** Thumbnail width in a voice row: small enough that a 30-voice set stays a
 *  list you can scan, big enough to tell a title page from a part. */
export const VOICE_THUMB_WIDTH = 64

const NAME_WIDTH = 190

const STATUS_WIDTH = 230

/**
 * The voice table (docs/use-cases.md, *Reviewing a note set*): one row per
 * voice, grouped by instrument family, with the voice's status next to its
 * name and its pages to the right. Replaces the card grid so every status
 * sits on the voice it is about. Presentational: category-view.tsx wires
 * the actions.
 */
export function VoiceTable({ children }: { children: ReactNode }) {
  return (
    <Flex
      direction="column"
      style={{
        border: "1px solid var(--gray-a5)",
        borderRadius: "var(--radius-3)",
        background: "var(--color-panel-solid)",
        overflow: "hidden",
      }}
    >
      {children}
    </Flex>
  )
}

/** One instrument family: a heading row, then its voices. */
export function VoiceTableGroup({ displayName, children }: { displayName: string; children: ReactNode }) {
  return (
    <>
      <Box px="3" pt="3" pb="1" style={{ background: "var(--gray-a2)", borderTop: "1px solid var(--gray-a4)" }}>
        <Text size="1" weight="medium" color="gray" style={{ textTransform: "uppercase", letterSpacing: "0.08em" }}>
          {displayName}
        </Text>
      </Box>
      {children}
    </>
  )
}

interface VoiceTableRowProps {
  row: InstrumentRow
  /** The name shown: the cleaned overview text when there is one. */
  heading: string
  /** The part's instrument list, "(Snare Drum, Bass Drum)", shown under the name. */
  headingDetail?: string | null
  /** The overview's own text, shown on hover when it differs from `heading`. */
  rawTooltip?: string | null
  /** False when the set has no overview: the bar above the table says so
   *  once, so the rows do not each repeat "ikke i oversikt". */
  hasOverview?: boolean
  /** "Gi stemmen nytt navn". Absent: the name cannot be edited. */
  rename?: VoiceRename
  rescanPending: boolean
  /** True flags every page of the voice for a new scan; false clears them. */
  onRescanChange: (requested: boolean) => void
  /** "Fjern stemmen", offered on a hand-made voice with no pages. */
  onRemove?: () => void
  removePending?: boolean
  /** The voice's page thumbnails. */
  children?: ReactNode
}

export function VoiceTableRow({
  row,
  heading,
  headingDetail,
  rawTooltip,
  hasOverview = true,
  rename,
  rescanPending,
  onRescanChange,
  onRemove,
  removePending = false,
  children,
}: VoiceTableRowProps) {
  const [editing, setEditing] = useState(false)
  const found = row.pages.length > 0
  // A voice a person made by hand ("Ny stemme"): empty is fine, not missing.
  const manual = row.source === "manual"
  const quietEmpty = row.isOptional || manual
  const flaggedPositions = row.pages.flatMap((p, i) => (p.rescanRequestedAt ? [i + 1] : []))
  const needsRescan = flaggedPositions.length > 0
  const approvedCount = row.pages.filter((p) => pageVerdict(p) === "approved").length
  const allApproved = found && approvedCount === row.pages.length
  const isShort = found && row.isStructurallyShort
  const missingLetters = row.missingRehearsalLetters ?? []

  const name = (
    <Text
      size="2"
      weight="medium"
      style={{
        color: found ? "var(--gray-12)" : "var(--gray-a10)",
        cursor: rawTooltip ? "help" : undefined,
        borderBottom: rawTooltip ? "1px dashed var(--gray-a7)" : undefined,
        overflowWrap: "anywhere",
      }}
    >
      {heading}
    </Text>
  )

  const shortText = (
    <Text
      size="1"
      color="amber"
      style={
        missingLetters.length > 0
          ? { cursor: "help", borderBottom: "1px dashed var(--amber-a7)", alignSelf: "flex-start" }
          : undefined
      }
    >
      {row.pages.length} {row.pages.length === 1 ? "side" : "sider"}, kan mangle{" "}
      {row.missingSongs ? `sang ${songRangeText(row.missingSongs)}` : "sider"}
    </Text>
  )

  return (
    <Flex
      id={voiceRowDomId(row.key)}
      align="start"
      gap="4"
      wrap="wrap"
      px="3"
      py="2"
      style={{ borderTop: "1px solid var(--gray-a4)" }}
    >
      <Flex direction="column" gap="1" pt="1" style={{ width: NAME_WIDTH, flexShrink: 0 }}>
        {rename && editing ? (
          <VoiceNameEditor rename={rename} onDone={() => setEditing(false)} />
        ) : (
          <Flex align="start" gap="1">
            {rawTooltip ? <Tooltip content={rawTooltip}>{name}</Tooltip> : name}
            {rename && (
              <Button
                size="1"
                variant="ghost"
                color="gray"
                aria-label="Endre stemmenavn"
                title="Endre stemmenavn"
                onClick={() => setEditing(true)}
                style={{ flexShrink: 0, marginLeft: 2 }}
              >
                ✎
              </Button>
            )}
          </Flex>
        )}
        {!editing && headingDetail && (
          <Text size="1" color="gray" style={{ overflowWrap: "anywhere" }}>
            {headingDetail}
          </Text>
        )}
        {hasOverview && row.source === "scan-only" && !row.isScore && (
          <Text size="1" color="gray" style={{ fontStyle: "italic" }}>
            ikke i oversikt
          </Text>
        )}
      </Flex>

      <Flex direction="column" gap="1" pt="1" style={{ width: STATUS_WIDTH, flexShrink: 0 }}>
        {!found ? (
          <>
            <Badge size="1" color={quietEmpty ? "gray" : "orange"} variant="soft" style={{ alignSelf: "flex-start" }}>
              {row.isOptional ? "Valgfri" : manual ? "Ingen sider" : "Mangler"}
            </Badge>
            {manual && onRemove && (
              <Button
                size="1"
                variant="ghost"
                color="gray"
                loading={removePending}
                onClick={onRemove}
                style={{ alignSelf: "flex-start" }}
              >
                Fjern stemmen
              </Button>
            )}
          </>
        ) : (
          <>
            {needsRescan && (
              <RescanControl
                pageCount={row.pages.length}
                flaggedPositions={flaggedPositions}
                pending={rescanPending}
                onChange={onRescanChange}
              />
            )}
            {isShort &&
              (missingLetters.length > 0 ? (
                <Tooltip content={`Mangler markering ${missingLetters.join(", ")}`}>{shortText}</Tooltip>
              ) : (
                shortText
              ))}
            {allApproved ? (
              <Text size="1" color="green" weight="medium">
                ✓ Godkjent
              </Text>
            ) : (
              !needsRescan && (
                <Text size="1" color="gray">
                  {approvedCount === 0
                    ? "Ikke gjennomgått"
                    : `${approvedCount} av ${row.pages.length} sider godkjent`}
                </Text>
              )
            )}
          </>
        )}
      </Flex>

      <Flex gap="2" wrap="wrap" style={{ flex: 1, minWidth: VOICE_THUMB_WIDTH * 2 }}>
        {found && children}
      </Flex>

      <Box pt="1" style={{ width: 24, flexShrink: 0 }}>
        {found && !needsRescan && (
          <RescanControl
            pageCount={row.pages.length}
            flaggedPositions={flaggedPositions}
            pending={rescanPending}
            onChange={onRescanChange}
          />
        )}
      </Box>
    </Flex>
  )
}
