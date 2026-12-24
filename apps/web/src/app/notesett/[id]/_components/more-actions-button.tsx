"use client";

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import { DropdownMenu, IconButton } from "@radix-ui/themes";
import { NoteSetPicker, type PickableSet } from "@/app/notesett/_components/note-set-picker";
import {
  abortPipeline,
  deleteNoteSetAndLeave,
  mergeNoteSetIntoAndLeave,
  moveNoteSetToStaging,
  rerunAnalysis,
} from "../actions";
import { afterSaves } from "@/app/_components/use-save-queue";
import type { PipelineStatus } from "./use-note-set-state";
import type { PageEntry } from "@/app/_components/types";

interface MoreActionsButtonProps {
  noteSetId: string;
  pipelineActive: boolean;
  allFilesDone: boolean;
  pages: PageEntry[];
  /** The org's sets this one can be merged into ("Slå sammen med…"). */
  pickableSets: PickableSet[];
  onPipelineReprocessStart: (initialStatus?: PipelineStatus) => void;
  onMarkPagesReprocessing: (entries: Array<{ id: string; name: string }>) => void;
}

/**
 * Overflow / "more actions" menu in the top action bar. Holds the two
 * reprocess paths (analyze-only and OCR+analyze), "Avbryt behandling" (the
 * way out of a run that hangs, enabled while anything runs), "Slå sammen med…"
 * (every page into a set picked from a list, this set is deleted), "Flytt til
 * usorterte" (every page to the staging area, the set is deleted) and delete.
 * "Kopier lenke" sits on top: it copies the set's address, and the trigger
 * shows a check mark for a moment since the menu closes on select. The pipeline-busy
 * spinner is still parent-driven — the menu just kicks off the work and
 * flips the polling state via the start/mark callbacks so the UI lights up
 * the moment the user picks something.
 */
export function MoreActionsButton({
  noteSetId,
  pipelineActive,
  allFilesDone,
  pages,
  pickableSets,
  onPipelineReprocessStart,
  onMarkPagesReprocessing,
}: MoreActionsButtonProps) {
  const router = useRouter();
  const [reprocessing, setReprocessing] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const isBusy = reprocessing || pipelineActive;

  const handleReprocessPipeline = useCallback(async () => {
    setReprocessing(true);
    onPipelineReprocessStart("deduping");
    try {
      // Its answer carries the page drawn again (revalidatePath).
      await afterSaves(() => rerunAnalysis(noteSetId));
    } finally {
      setTimeout(() => setReprocessing(false), 2000);
    }
  }, [noteSetId, onPipelineReprocessStart, router]);

  const handleReprocessExtract = useCallback(async () => {
    setReprocessing(true);
    onPipelineReprocessStart("file_processing");
    onMarkPagesReprocessing(
      pages
        .filter((p) => !p.id.startsWith("tmp-"))
        .map((p) => ({ id: p.id, name: p.name })),
    );
    try {
      const response = await afterSaves(() =>
        fetch("/api/ingest/reextract", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ noteSetId }),
        }),
      );
      // The route only queues the pages for the workers and answers at
      // once; the page follows their progress by polling.
      if (!response.ok) return;
      router.refresh();
    } finally {
      setReprocessing(false);
    }
  }, [noteSetId, onPipelineReprocessStart, onMarkPagesReprocessing, pages, router]);

  const handleCopyLink = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/notesett/${noteSetId}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked (insecure context / denied): the address bar holds
      // the same link, so there is nothing to recover from.
    }
  }, [noteSetId]);

  const handleAbort = useCallback(async () => {
    if (!confirm("Avbryte behandlingen? Sider uten ferdig resultat merkes som feilet.")) return;
    await abortPipeline(noteSetId);
    router.refresh();
  }, [noteSetId, router]);

  const handleDelete = useCallback(async () => {
    if (!confirm("Slett dette notesettet?")) return;
    // The action redirects to /notesett itself.
    await afterSaves(() => deleteNoteSetAndLeave(noteSetId));
  }, [noteSetId]);

  const handleMoveToStaging = useCallback(async () => {
    if (!confirm("Flytte alle sidene til usorterte sider? Notesettet slettes.")) return;
    // The action redirects to the staging area itself.
    await afterSaves(() => moveNoteSetToStaging(noteSetId));
  }, [noteSetId]);

  if (pages.length === 0) return null;

  const reprocessDisabled = isBusy || !allFilesDone;
  const hasOtherSets = pickableSets.some((s) => s.id !== noteSetId);

  return (
    <>
    <DropdownMenu.Root>
      <DropdownMenu.Trigger>
        <IconButton
          size="2"
          variant="soft"
          color="gray"
          aria-label={copied ? "Lenke kopiert" : "Flere handlinger"}
          title={copied ? "Lenke kopiert" : "Flere handlinger"}
        >
          {copied ? (
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              <path
                d="M3.5 8.5l3 3 6-7"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          ) : (
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              <circle cx="8" cy="3.25" r="1.25" fill="currentColor" />
              <circle cx="8" cy="8" r="1.25" fill="currentColor" />
              <circle cx="8" cy="12.75" r="1.25" fill="currentColor" />
            </svg>
          )}
        </IconButton>
      </DropdownMenu.Trigger>
      <DropdownMenu.Content>
        <DropdownMenu.Item onSelect={handleCopyLink}>Kopier lenke</DropdownMenu.Item>
        <DropdownMenu.Separator />
        <DropdownMenu.Item
          onSelect={handleReprocessPipeline}
          disabled={reprocessDisabled}
        >
          Kjør analyse på nytt
        </DropdownMenu.Item>
        <DropdownMenu.Item
          onSelect={handleReprocessExtract}
          disabled={reprocessDisabled}
        >
          Kjør OCR + analyse på nytt
        </DropdownMenu.Item>
        <DropdownMenu.Item onSelect={handleAbort} disabled={!reprocessDisabled}>
          Avbryt behandling
        </DropdownMenu.Item>
        <DropdownMenu.Separator />
        <DropdownMenu.Item
          onSelect={() => setMergeOpen(true)}
          disabled={reprocessDisabled || !hasOtherSets}
        >
          Slå sammen med…
        </DropdownMenu.Item>
        <DropdownMenu.Item
          onSelect={handleMoveToStaging}
          disabled={reprocessDisabled}
        >
          Flytt til usorterte
        </DropdownMenu.Item>
        <DropdownMenu.Item color="red" onSelect={handleDelete}>
          Slett notesett
        </DropdownMenu.Item>
      </DropdownMenu.Content>
    </DropdownMenu.Root>
    <NoteSetPicker
      open={mergeOpen}
      onOpenChange={setMergeOpen}
      title="Hvilket notesett skal dette slås sammen med?"
      description="Alle sidene flyttes dit, og dette notesettet forsvinner. Notesettet du velger blir analysert på nytt."
      sets={pickableSets}
      excludeId={noteSetId}
      // The action redirects to the picked set itself.
      onPick={(set) => afterSaves(() => mergeNoteSetIntoAndLeave(noteSetId, set.id))}
    />
    </>
  );
}
