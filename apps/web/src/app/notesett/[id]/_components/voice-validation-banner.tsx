"use client";

import { Text } from "@radix-ui/themes";
import { Lightbox } from "@/app/_components/lightbox";
import { useLightboxFocus } from "@/app/_components/use-lightbox-focus";
import { fallBackToImageRoute, pageImageSrc } from "@/lib/file-image";
import type { PageEntry } from "@/app/_components/types";
import type { PageReviewCounts } from "@/lib/page-verdict";
import { countVoiceFilters, type VoiceFilter } from "./voice-filter";
import { VoiceFilterBar } from "./voice-filter-bar";
import type { VoiceValidationSummary } from "./voice-validation-summary";

interface VoiceValidationBannerProps {
  summary: VoiceValidationSummary;
  overviewPages: PageEntry[];
  /** Every page of the set, which the lightbox walks (`orderSetPages`). */
  stripPages: PageEntry[];
  noteSetId: string;
  coverFileId: string | null;
  filter: VoiceFilter;
  onFilterChange: (filter: VoiceFilter) => void;
  pageReview: PageReviewCounts | null;
  onPipelineRestart?: () => void;
  /** "Flytt til annet notesett…" in the overview's lightbox menu. */
  onMovePage?: (pageId: string) => void;
  /** "Flytt til usorterte" in the lightbox menu. */
  onMovePageToStaging?: (pageId: string) => void;
}

/**
 * The bar above the voice table: the filter chips (voice-filter-bar.tsx) and
 * an "Oversikt" button that opens the overview pages in the lightbox.
 */
export function VoiceValidationBanner({
  summary,
  overviewPages,
  stripPages,
  noteSetId,
  coverFileId,
  filter,
  onFilterChange,
  pageReview,
  onPipelineRestart,
  onMovePage,
  onMovePageToStaging,
}: VoiceValidationBannerProps) {
  const lightbox = useLightboxFocus(stripPages);

  if (summary.orderedRows.length === 0 && overviewPages.length === 0 && !summary.scoreRow) {
    return null;
  }

  const overview =
    overviewPages.length > 0 ? (
      <button
        type="button"
        onClick={() => lightbox.open(overviewPages[0].id)}
        style={{
          display: "flex",
          alignItems: "center",
          gap: "var(--space-2)",
          padding: "var(--space-1) var(--space-2)",
          borderRadius: "var(--radius-2)",
          background: "var(--gray-a2)",
          border: "1px solid var(--gray-a5)",
          cursor: "pointer",
          font: "inherit",
        }}
      >
        <img
          src={pageImageSrc(overviewPages[0], "preview")}
          onError={fallBackToImageRoute(overviewPages[0].id, "preview", overviewPages[0].updatedAt)}
          alt="Oversikt"
          style={{
            width: 22,
            aspectRatio: "3 / 4",
            objectFit: "cover",
            borderRadius: "var(--radius-1)",
            border: "1px solid var(--gray-a5)",
          }}
        />
        <Text size="1" color="gray">
          Oversikt
          {overviewPages.length > 1 ? ` (${overviewPages.length})` : ""}
        </Text>
      </button>
    ) : null;

  return (
    <>
      <VoiceFilterBar
        counts={countVoiceFilters(summary.scoreRow ? [summary.scoreRow, ...summary.orderedRows] : summary.orderedRows)}
        value={filter}
        onChange={onFilterChange}
        pageReview={pageReview}
        hasOverview={summary.hasOverview || summary.hasFlexParts}
        overview={overview}
      />
      {lightbox.isOpen && (
        <Lightbox
          pages={stripPages}
          index={lightbox.index}
          onClose={lightbox.close}
          onNavigate={lightbox.navigate}
          noteSetId={noteSetId}
          coverFileId={coverFileId}
          onPipelineRestart={onPipelineRestart}
          onMovePage={onMovePage}
          onMovePageToStaging={onMovePageToStaging}
        />
      )}
    </>
  );
}
