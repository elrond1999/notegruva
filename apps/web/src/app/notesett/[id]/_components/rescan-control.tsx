"use client"

import { Badge, Flex, IconButton, Text, Tooltip } from "@radix-ui/themes"

/** A flatbed scanner, drawn small: lid, glass and the light bar. */
export function ScannerIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M2.5 9.5h11v3a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-3Z" stroke="currentColor" strokeWidth="1.3" />
      <path d="M3.5 9.5 12 3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      <path d="M5 11.5h6" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  )
}

/** "side 2", "side 1 og 3", "side 1, 2 og 4": which of a voice's pages. */
export function pagePositionsText(positions: readonly number[]): string {
  const sorted = [...positions].sort((a, b) => a - b).map(String)
  if (sorted.length <= 1) return `side ${sorted[0] ?? ""}`
  return `side ${sorted.slice(0, -1).join(", ")} og ${sorted[sorted.length - 1]}`
}

interface RescanControlProps {
  /** How many pages the voice has. */
  pageCount: number
  /** 1-based positions, in the voice's order, of the pages flagged. */
  flaggedPositions: readonly number[]
  pending: boolean
  /** True flags every page of the voice; false clears every flag. */
  onChange: (requested: boolean) => void
}

/**
 * "Trenger ny skann" on a voice card (docs/use-cases.md, *Workflow* →
 * *Rescans*). Unflagged: a small scanner button that flags all the voice's
 * pages. Flagged: an orange badge saying which pages, with × to clear.
 * Single pages are flagged from the lightbox. Presentational: the caller
 * runs the action.
 */
export function RescanControl({ pageCount, flaggedPositions, pending, onChange }: RescanControlProps) {
  const flagged = flaggedPositions.length
  if (flagged === 0) {
    return (
      <Tooltip content="Merk stemmen for ny skanning">
        <IconButton
          size="1"
          variant="ghost"
          color="gray"
          loading={pending}
          aria-label="Trenger ny skann"
          onClick={(e) => {
            e.stopPropagation()
            onChange(true)
          }}
        >
          <ScannerIcon />
        </IconButton>
      </Tooltip>
    )
  }

  const which = flagged >= pageCount ? (pageCount > 1 ? "alle sider" : null) : pagePositionsText(flaggedPositions)
  return (
    <Badge size="1" color="orange" variant="soft" style={{ alignSelf: "flex-start", gap: 4 }}>
      <ScannerIcon size={12} />
      <Flex align="center" gap="1">
        <Text>Trenger ny skann{which ? `: ${which}` : ""}</Text>
        <Tooltip content="Fjern merket">
          <IconButton
            size="1"
            variant="ghost"
            color="orange"
            loading={pending}
            aria-label="Fjern «Trenger ny skann»"
            style={{ margin: 0, height: 16, width: 16, minWidth: 16 }}
            onClick={(e) => {
              e.stopPropagation()
              onChange(false)
            }}
          >
            <span aria-hidden="true" style={{ fontSize: 13, lineHeight: 1 }}>
              ×
            </span>
          </IconButton>
        </Tooltip>
      </Flex>
    </Badge>
  )
}
