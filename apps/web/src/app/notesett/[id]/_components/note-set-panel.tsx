"use client";

import { Callout, Flex } from "@radix-ui/themes";
import { MetadataHeader } from "./metadata-header";
import {
  FileProcessingPanel,
  PHASE2_STEPS,
  StageProcessingPanel,
} from "./processing-panel";
import { SplitJobsDashboard } from "@/app/_components/split-jobs-dashboard";
import { Lightbox } from "@/app/_components/lightbox";
import { useLightboxFocus } from "@/app/_components/use-lightbox-focus";
import { fileImageUrl, fallBackToImageRoute, pageImageSrc } from "@/lib/file-image";
import type { PipelineStatus } from "./use-note-set-state";
import type { SplitJob, PageEntry, UploadStats } from "@/app/_components/types";

interface NoteSetPanelProps {
  noteSetId: string;
  initialTitle: string | null;
  initialComposer: string[] | null;
  initialLyricist: string[] | null;
  initialArranger: string[] | null;
  initialRecordingArtist: string[] | null;
  initialMetadata: Record<string, string> | null;
  pipelineStatus: PipelineStatus;
  pages: PageEntry[];
  /** Every page of the set, which the lightbox walks (`orderSetPages`). */
  stripPages: PageEntry[];
  jobs: SplitJob[];
  splitPagesAccumulated: number;
  uploadStats: UploadStats;
  coverFileId: string | null;
  onPipelineReprocessStart: (initialStatus?: PipelineStatus) => void;
  /** "Flytt til annet notesett…" in the cover's lightbox menu. */
  onMovePage?: (pageId: string) => void;
  /** "Flytt til usorterte" in the lightbox menu. */
  onMovePageToStaging?: (pageId: string) => void;
}

export function NoteSetPanel({
  noteSetId,
  initialTitle,
  initialComposer,
  initialLyricist,
  initialArranger,
  initialRecordingArtist,
  initialMetadata,
  pipelineStatus,
  pages,
  stripPages,
  jobs,
  splitPagesAccumulated,
  uploadStats,
  coverFileId,
  onPipelineReprocessStart,
  onMovePage,
  onMovePageToStaging,
}: NoteSetPanelProps) {
  const lightbox = useLightboxFocus(stripPages);

  const coverPage = coverFileId
    ? (pages.find((p) => p.id === coverFileId) ?? null)
    : null;

  // Phase 1 — per-file processing. The paper-stack animation in
  // SplitJobsDashboard already represents an active upload session visually, so
  // the aggregate progress callout is only shown when no jobs are in flight
  // (e.g. after a reload or when returning to a still-processing set).
  const showFileProgress =
    pipelineStatus === "file_processing" && jobs.length === 0;
  const totalPages = pages.length;
  const donePages = pages.filter(
    (p) => p.cleanStatus === "done" || p.cleanStatus === "failed",
  ).length;

  // Phase 2 — note-set stages. -1 when not in Phase 2.
  const phase2Index = PHASE2_STEPS.findIndex(
    (step) => step.status === pipelineStatus,
  );

  // Metadata is empty (or stale) while files are still landing and the pipeline
  // is filling it in, so it only gets in the way of the progress indication.
  const busy =
    jobs.length > 0 || pipelineStatus === "file_processing" || phase2Index >= 0;

  return (
    <Flex direction="column" gap="4">
      {!busy && (
        // On a phone the title runs full width above a small cover
        // (globals.css, .set-hero).
        <Flex gap="4" align="start" className="set-hero">
          {coverFileId ? (
            <img
              src={coverPage ? pageImageSrc(coverPage, "preview") : fileImageUrl(coverFileId, "preview")}
              onError={fallBackToImageRoute(coverFileId, "preview", coverPage?.updatedAt)}
              alt="Forside"
              className="set-hero-cover"
              onClick={coverPage ? () => lightbox.open(coverPage.id) : undefined}
              style={{
                aspectRatio: "3 / 4",
                objectFit: "contain",
                borderRadius: "var(--radius-2)",
                border: "1px solid var(--gray-a6)",
                flexShrink: 0,
                boxShadow: "0 2px 8px var(--gray-a4)",
                cursor: coverPage ? "pointer" : "default",
              }}
            />
          ) : (
            <div
              className="set-hero-cover"
              style={{
                aspectRatio: "3 / 4",
                borderRadius: "var(--radius-2)",
                border: "1px dashed var(--gray-a6)",
                background: "var(--gray-a2)",
                flexShrink: 0,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <svg
                width="28"
                height="28"
                viewBox="0 0 24 24"
                fill="none"
                stroke="var(--gray-a7)"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <rect x="2" y="3" width="20" height="18" rx="2" />
                <path d="M2 15l5-5c.6-.6 1.4-.6 2 0l5 5" />
                <path d="M14 13l2-2c.6-.6 1.4-.6 2 0l4 4" />
              </svg>
            </div>
          )}

          <MetadataHeader
            noteSetId={noteSetId}
            initialTitle={initialTitle}
            initialComposer={initialComposer}
            initialLyricist={initialLyricist}
            initialArranger={initialArranger}
            initialRecordingArtist={initialRecordingArtist}
            initialMetadata={initialMetadata}
          />
        </Flex>
      )}

      {showFileProgress && (
        <FileProcessingPanel donePages={donePages} totalPages={totalPages} />
      )}

      {phase2Index >= 0 && <StageProcessingPanel stepIndex={phase2Index} />}

      {pipelineStatus === "failed" && (
        <Callout.Root color="red" size="1">
          <Callout.Icon>
            <svg width="14" height="14" viewBox="0 0 15 15" fill="none">
              <path
                d="M7.5 0.875a6.625 6.625 0 1 0 0 13.25 6.625 6.625 0 0 0 0-13.25ZM7 4.5a.5.5 0 0 1 1 0v3.5a.5.5 0 0 1-1 0V4.5Zm.5 6.5a.625.625 0 1 1 0-1.25.625.625 0 0 1 0 1.25Z"
                fill="currentColor"
              />
            </svg>
          </Callout.Icon>
          <Callout.Text>Pipeline feilet</Callout.Text>
        </Callout.Root>
      )}

      <SplitJobsDashboard
        jobs={jobs}
        splitPagesAccumulated={splitPagesAccumulated}
        uploadStats={uploadStats}
      />

      {lightbox.isOpen && (
        <Lightbox
          pages={stripPages}
          index={lightbox.index}
          onClose={lightbox.close}
          onNavigate={lightbox.navigate}
          noteSetId={noteSetId}
          coverFileId={coverFileId}
          onPipelineRestart={() => onPipelineReprocessStart()}
          onMovePage={onMovePage}
          onMovePageToStaging={onMovePageToStaging}
        />
      )}
    </Flex>
  );
}
