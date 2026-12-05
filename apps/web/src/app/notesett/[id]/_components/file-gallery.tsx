"use client"

import { useState } from "react"
import { Button, Flex, Text } from "@radix-ui/themes"
import { PageThumbnail } from "@/app/_components/page-thumbnail"
import { Lightbox } from "@/app/_components/lightbox"
import { useLightboxFocus } from "@/app/_components/use-lightbox-focus"
import { useMultiSelect } from "@/app/_components/use-multi-select"
import type { PageEntry } from "@/app/_components/types"
import type { UsualVoice } from "@/lib/usual-voices"
import type { VoiceNames } from "@/lib/voice-names"
import { useVoiceList } from "./category-view"
import type { VoiceValidationSummary } from "./voice-validation-summary"

/** The set's voices, once it is analysed: with them the lightbox here offers
 *  "Velg stemme" and names each page's voice, as the voice table's does. */
export interface GalleryVoices {
  noteSetId: string
  /** The set is analysed and not being re-run: "Velg stemme" is offered. */
  canPick: boolean
  sections: VoiceValidationSummary["sections"]
  /** The pages that count (not ignored), for "is anything still processing". */
  pages: PageEntry[]
  voiceNames?: VoiceNames
  /** The voices the band usually has, for "Andre stemmer" (lib/usual-voices.ts). */
  usualVoices?: readonly UsualVoice[]
}

const NO_SECTIONS: VoiceValidationSummary["sections"] = []
const NO_PAGES: PageEntry[] = []

/** The host owns the ticked ids: its bar acts on them. */
export interface GallerySelection {
  selectedIds: ReadonlySet<string>
  onChange: (next: ReadonlySet<string>) => void
}

interface FileGalleryProps {
  pages: PageEntry[]
  /** Every page of the set, which the lightbox walks (`orderSetPages`). */
  stripPages: PageEntry[]
  noteSetId?: string
  coverFileId?: string | null
  onPipelineRestart?: () => void
  /** When set, every page has a tick box (`useMultiSelect`): while anything
   *  is ticked a click ticks, otherwise it opens the lightbox. */
  selection?: GallerySelection
  /** "Flytt til annet notesett…" in the lightbox menu. */
  onMovePage?: (pageId: string) => void
  /** "Flytt til usorterte" in the lightbox menu. */
  onMovePageToStaging?: (pageId: string) => void
  /** Absent until the set has voices to show. */
  voices?: GalleryVoices
}

export function FileGallery({
  pages,
  stripPages,
  noteSetId,
  coverFileId,
  onPipelineRestart,
  selection,
  onMovePage,
  onMovePageToStaging,
  voices,
}: FileGalleryProps) {
  const lightbox = useLightboxFocus(stripPages)
  const voiceList = useVoiceList({
    pages: voices?.pages ?? NO_PAGES,
    stripPages,
    noteSetId: voices?.noteSetId ?? "",
    sections: voices?.sections ?? NO_SECTIONS,
    voiceNames: voices?.voiceNames,
    usualVoices: voices?.usualVoices,
    enabled: voices?.canPick ?? false,
  })
  const [showIgnored, setShowIgnored] = useState(false)

  const activePages = pages.filter((p) => p.ignoredAt == null)
  const ignoredPages = pages.filter((p) => p.ignoredAt != null)
  const ignoredCount = ignoredPages.length
  // Ignored pages first when shown.
  const orderedPages = showIgnored ? [...ignoredPages, ...activePages] : activePages

  const multi = useMultiSelect({
    ids: orderedPages.map((p) => p.id),
    onOpen: lightbox.open,
    value: selection?.selectedIds,
    onChange: selection?.onChange,
  })

  if (pages.length === 0) return null

  const thumb = (page: PageEntry) => (
    <PageThumbnail
      key={page.id}
      page={page}
      onClick={() => lightbox.open(page.id)}
      selection={
        selection
          ? { item: multi.itemProps(page.id), checkbox: multi.checkboxProps(page.id), selecting: multi.selecting }
          : undefined
      }
    />
  )

  const gridStyle = {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fill, minmax(160px, 1fr))",
    gap: "var(--space-3)",
  } as const
  // One listbox around both grids, so arrows and ranges cross between them.
  const listProps = selection ? { ...multi.containerProps, "aria-label": "Sider" } : {}

  return (
    <>
      {ignoredCount > 0 && (
        <Flex align="center" gap="2">
          <Text size="2" color="gray">
            {ignoredCount} ignorert{ignoredCount > 1 ? "e" : ""} side{ignoredCount > 1 ? "r" : ""}
          </Text>
          <Button
            size="1"
            variant="ghost"
            color="gray"
            onClick={() => setShowIgnored((v) => !v)}
          >
            {showIgnored ? "Skjul" : "Vis"}
          </Button>
        </Flex>
      )}

      <Flex direction="column" gap="3" {...listProps}>
        {showIgnored && ignoredPages.length > 0 && (
          <Flex direction="column" gap="3" role="group" aria-label="Ignorerte sider">
            <Text size="2" color="gray" weight="medium" aria-hidden>
              Ignorerte sider
            </Text>
            <div style={gridStyle}>
              {ignoredPages.map(thumb)}
            </div>
          </Flex>
        )}

        <div style={gridStyle} role="group" aria-label="Sider i settet">
          {activePages.map(thumb)}
        </div>
      </Flex>

      {lightbox.isOpen && (
        <Lightbox
          pages={stripPages}
          index={lightbox.index}
          onClose={() => {
            voiceList.close()
            lightbox.close()
          }}
          onNavigate={lightbox.navigate}
          noteSetId={noteSetId}
          coverFileId={coverFileId}
          onPipelineRestart={onPipelineRestart}
          onMovePage={onMovePage}
          onMovePageToStaging={onMovePageToStaging}
          {...(voices ? voiceList.lightboxProps : {})}
        />
      )}
      {voices && voiceList.dialog}
    </>
  )
}
