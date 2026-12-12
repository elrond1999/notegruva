"use client"

import type { ReactNode } from "react"
import { Button, Flex, Text, Tooltip } from "@radix-ui/themes"
import type { PageReviewCounts } from "@/lib/page-verdict"
import { VOICE_FILTER_LABEL, VOICE_FILTERS, type VoiceFilter } from "./voice-filter"

const CHIP_COLOR: Record<VoiceFilter, "gray" | "orange" | "amber" | "green"> = {
  all: "gray",
  missing: "orange",
  short: "amber",
  rescan: "orange",
  unreviewed: "gray",
  approved: "green",
}

interface VoiceFilterBarProps {
  counts: Record<VoiceFilter, number>
  value: VoiceFilter
  onChange: (filter: VoiceFilter) => void
  /** "9 av 116 sider godkjent": the page review's progress, or null. */
  pageReview?: PageReviewCounts | null
  /** False when no overview page declared the voices: the list is what the
   *  pages showed, so nothing can be called missing. The bar then warns in
   *  the overview's place. */
  hasOverview: boolean
  /** The "Oversikt" button that opens the overview pages; a slot, since the
   *  lightbox needs server actions. Absent when the set has no such page. */
  overview?: ReactNode
}

/** The short warning that stands where the "Oversikt" button does, when no
 *  overview declared the voices. With an overview page that gave no voices
 *  the button is still there, so the words differ. */
function noOverviewLabel(hasOverviewPage: boolean): string {
  return hasOverviewPage ? "Ingen stemmer i oversikten" : "Ingen oversiktsside"
}

const OVERVIEW_WHY =
  "Oversiktssiden er siden som lister alle stemmene i notesettet, ofte partituret eller en instrumentliste. " +
  "Notegruva bruker den til å sjekke at ingen stemmer mangler. "
const PAGES_ONLY = "listen bare stemmene som ble funnet på sidene, så en stemme som ikke er skannet vises ikke som manglende."

/** The tooltip: what an overview page is, why it matters, what to do. With
 *  an overview page that gave no voices, scanning it again is no help. */
function noOverviewHelp(hasOverviewPage: boolean): string {
  return hasOverviewPage
    ? `${OVERVIEW_WHY}Notegruva fant ingen stemmer på oversiktssiden i dette settet, så nå er ${PAGES_ONLY} Sjekk at siden er lesbar og merket som oversikt.`
    : `${OVERVIEW_WHY}Uten den er ${PAGES_ONLY} Skann oversiktssiden og legg den til i notesettet hvis du har den.`
}

/**
 * The bar above the voice table: one chip per kind of work, each with how
 * many voices it would show, so the director sees what is left and narrows
 * the table to it with one click. Chips with nothing to show are left out,
 * except the one that is open. The right end is the one place that says what
 * the voice list was checked against: the "Oversikt" button, or a warning
 * that there is no overview. Presentational; voice-validation-banner.tsx
 * wires it.
 */
export function VoiceFilterBar({ counts, value, onChange, pageReview, hasOverview, overview }: VoiceFilterBarProps) {
  const reviewDone = pageReview != null && pageReview.total > 0 && pageReview.approved === pageReview.total
  return (
    <Flex align="center" justify="between" gap="3" wrap="wrap">
      <Flex align="center" gap="2" wrap="wrap" role="group" aria-label="Vis stemmer">
        {VOICE_FILTERS.filter((f) => f === "all" || f === value || counts[f] > 0).map((f) => {
          const active = f === value
          return (
            <Button
              key={f}
              size="1"
              variant={active ? "solid" : "soft"}
              color={CHIP_COLOR[f]}
              aria-pressed={active}
              onClick={() => onChange(active && f !== "all" ? "all" : f)}
              style={{ cursor: "pointer" }}
            >
              {VOICE_FILTER_LABEL[f]}
              <Text weight="bold">{counts[f]}</Text>
            </Button>
          )
        })}
      </Flex>
      <Flex align="center" gap="3" wrap="wrap">
        {pageReview && pageReview.total > 0 && (
          <Text size="2" color={reviewDone ? "green" : "gray"}>
            {reviewDone ? "✓ " : ""}
            {pageReview.approved} av {pageReview.total} sider godkjent
          </Text>
        )}
        {!hasOverview && (
          <Tooltip content={noOverviewHelp(overview != null)} maxWidth="340px">
            <Text
              size="2"
              color={overview != null ? "orange" : "gray"}
              weight={overview != null ? "medium" : "regular"}
              role="status"
              tabIndex={0}
              style={{ cursor: "help", whiteSpace: "nowrap" }}
            >
              {overview != null ? "⚠ " : "ⓘ "}{noOverviewLabel(overview != null)}
            </Text>
          </Tooltip>
        )}
        {overview}
      </Flex>
    </Flex>
  )
}
