"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, useTransition, type ReactNode } from "react";
import { unstable_rethrow, useRouter } from "next/navigation";
import { Button, Callout, Flex, Separator, Text } from "@radix-ui/themes";
import Link from "next/link";
import { SCAN_GUIDE_HREF } from "@/app/_components/scan-guide";
import { FileDropzone, UPLOAD_ACCEPT, UPLOAD_TYPES_TEXT } from "./file-dropzone";
import { ReviewBannerItem } from "@/app/notesett/_components/review-banner-item";
import {
  NoteSetPicker,
  pickableSetLabel,
  type PickableSet,
} from "@/app/notesett/_components/note-set-picker";
import type { UsualVoice } from "@/lib/usual-voices";
import {
  applySplitSuggestion,
  dismissSplitSuggestion,
  markNoteSetOpened,
  markRescan,
  movePagesToNoteSet,
  movePagesToStaging,
  rerunAnalysis,
  type MovePagesTarget,
  type NoteSetApproval,
} from "../actions";
import { PageSelectionBar } from "./page-selection-bar";
import { SplitSuggestionBanner } from "./split-suggestion-banner";
import { PendingEditsBanner } from "./pending-edits-banner";
import { ApprovalControls } from "./approval-controls";
import { StatusLine } from "./status-line";
import {
  PENDING_IMAGE_EDITS_REASON,
  approvalIsCurrent,
  noteSetStatus,
  noteSetStatusDetail,
  noteSetStatusWarning,
  summarizeVoices,
  type NoteSetStatusInput,
} from "@/lib/note-set-status";
import { FileGallery } from "./file-gallery";
import { NoteSetPanel } from "./note-set-panel";
import { CategoryView } from "./category-view";
import { errorMessage } from "@/lib/error-message";
import type { VoiceNames } from "@/lib/voice-names";
import { ExternalIngestStatusRow } from "./external-ingest-panel";
import type { ExternalIngestStatus } from "./external-ingest-panel";
import type { SyncCheck } from "@/app/_components/sync-check-model";
import { isIngestBusy, useExternalIngest } from "./use-external-ingest";
import { SyncProgressView } from "./sync-progress-view";
import type { IngestError, IngestWarning } from "./use-external-ingest";
import type { SyncProgressState } from "@/app/_components/sync-steps";
import { VoiceValidationBanner } from "./voice-validation-banner";
import type { VoiceFilter } from "./voice-filter";
import { computeVoiceValidationSummary, hasApprovedPage, voiceRowPages } from "./voice-validation-summary";
import { flattenDuplicateChains, orderSetPages } from "@/app/_components/lightbox-strip-model";
import { MoreActionsButton } from "./more-actions-button";
import { DownloadButton } from "./download-button";
import { UploadButton } from "@/app/_components/upload-button";
import { ScanCutNotice } from "@/app/_components/scan-cut-notice";
import { confirmedScanCut, isScanCut } from "@/lib/scan-cut-rules";
import { FeedbackButton } from "./feedback-button";
import { xhrUpload } from "@/app/_components/sse";
import { useNoteSetState } from "./use-note-set-state";
import type {
  PageEntry,
  FileStageName,
  ExtractMetadata,
  PageCategory,
  AssignmentSource,
  AssignedInstrument,
} from "@/app/_components/types";
import type { PipelineStatus } from "./use-note-set-state";
import { takePendingFiles } from "@/lib/pending-files";
import { countPageReview } from "@/lib/page-verdict";
import { STAGING_HREF } from "@/lib/staging-href";

// Shown if the user tries to leave / reload while an upload is still in
// flight (file bytes not yet fully on the server, or a PDF still splitting).
// Leaving now aborts the in-flight request and the work is lost. Once every
// page has landed as `pending` in the DB the workers can drain it, so a
// reload from that point on is safe and the guard lifts.
const LEAVE_WHILE_UPLOADING_WARNING =
  "Opplastingen pågår fremdeles. Hvis du forlater siden nå, kan filer som ikke er ferdig lastet opp gå tapt. Vent til opplastingen er ferdig.";

// How often to refresh the server-side "uploads in flight" gate while a batch
// is uploading. Must stay below the gate's TTL (UPLOAD_GATE_TTL_MS, 30s) so the
// gate never lapses mid-batch during a lull between sequential uploads.
const UPLOAD_GATE_HEARTBEAT_MS = 10_000;

interface NoteSetDetailProps {
  noteSet: {
    studio?: boolean;
    id: string;
    title: string | null;
    composer: string[] | null;
    lyricist: string[] | null;
    arranger: string[] | null;
    recordingArtist: string[] | null;
    metadata: Record<string, string> | null;
    coverFileId: string | null;
    expectedInstruments: Array<{
      name: string;
      key: string;
      voice: number;
      clef?: string;
      raw?: string;
      label?: string;
      group?: string;
      source?: "overview" | "overview-variant" | "scan-only" | "manual";
    }> | null;
    /** Voices a member renamed (lib/voice-names.ts). */
    voiceNames: VoiceNames;
    pipelineStatus: string;
    externalIngestStatus: ExternalIngestStatus;
    /** The stored check before an upload, when one is open or just ended. */
    externalSyncCheck: SyncCheck | null;
    externalUrl: string | null;
    externalIngestedAt: string | null;
    externalIngestError: IngestError | null;
    /** Parts the last sync left out (lib/external/types.ts `IngestWarning`). */
    externalIngestWarnings: IngestWarning[];
    /** A running sync's progress as the server stored it. */
    externalIngestProgress: SyncProgressState | null;
    /** Last time sorting or a review decision added pages (ISO). */
    pagesAddedAt: string | null;
    /** `created_at` of the newest page (ISO), null for an empty set. */
    latestPageAt: string | null;
    /** Pages whose image was edited since the last analysis (lib/image-edits.ts). */
    pendingImageEdits: number;
  };
  /** The sign-off as the server saw it; null when never approved. */
  approval: NoteSetApproval | null;
  sessionCapturedAt: string | null;
  /** Set while batch sorting is unsure where these pages belong. */
  review: {
    reason: string;
    candidateIds: string[];
  } | null;
  /** The org's other sets, for "Hører til…" and "Flytt til…". */
  pickableSets: PickableSet[];
  /** The voices the band usually has, for "Andre stemmer" in the voice list
   *  (lib/usual-voices.ts). */
  usualVoices: UsualVoice[];
  /** Pages that arrived after the last sync to the archive. */
  newPagesAfterSync: number;
  /** Analysis thinks the set holds these pieces (lib/split-suggestion.ts);
   *  null when it looks like one piece or the director dismissed the idea. */
  splitSuggestion: {
    pieces: Array<{ fileIds: string[]; titleGuess: string }>;
  } | null;
  /** The banner of unsorted pages that may belong here, streamed from the
   *  server (unsorted-suggestion-slot.tsx); renders nothing when none do. */
  unsortedSuggestion?: ReactNode;
  initialFiles: {
    id: string;
    originalName: string;
    status: "pending" | "processing" | "done" | "failed";
    cleanedBlobUrl: string | null;
    cleanAnalysis: unknown;
    duplicateOfId: string | null;
    ignoredAt: string | null;
    rescanRequestedAt: string | null;
    pageApprovedAt: string | null;
    hasOriginal?: boolean;
    scanCut?: unknown;
    sortOrder: number;
    fileSize: number;
    activeStage: string | null;
    extract: ExtractMetadata | null;
    pageCategory: PageCategory | null;
    pageCategorySource: AssignmentSource | null;
    assignedInstrument: AssignedInstrument | null;
    assignedInstrumentSource: AssignmentSource | null;
    updatedAt: number | null;
    isNew: boolean;
  }[];
}

const subscribeNoop = () => () => {};

// Radix derives dialog and menu IDs from the React tree. A streamed page
// can give the toolbar different ID paths on the server and during hydration.
// Mount the interactive controls together once the client owns the tree.
function ToolbarActions({ children }: { children: ReactNode }) {
  const mounted = useSyncExternalStore(subscribeNoop, () => true, () => false);
  return (
    <Flex gap="2" align="center" wrap="wrap" style={{ minHeight: "var(--space-6)" }}>
      {mounted ? children : null}
    </Flex>
  );
}

export function NoteSetDetail({
  noteSet,
  approval: serverApproval,
  initialFiles,
  sessionCapturedAt,
  review,
  pickableSets,
  usualVoices,
  newPagesAfterSync,
  splitSuggestion,
  unsortedSuggestion,
}: NoteSetDetailProps) {
  const router = useRouter();
  const refreshPage = useCallback(() => router.refresh(), [router]);

  // The suggested split (docs/use-cases.md, UC-6b): hidden once applied or
  // dismissed in this tab, and the new sets the last "Del opp" made.
  const [splitHidden, setSplitHidden] = useState(false);
  // Which voices the voice table shows (the chips above it, voice-filter.ts).
  const [voiceFilter, setVoiceFilter] = useState<VoiceFilter>("all");
  const [splitBusy, setSplitBusy] = useState(false);
  const [reanalyzing, setReanalyzing] = useState(false);
  const [reanalyzeError, setReanalyzeError] = useState<string | null>(null);
  const [splitError, setSplitError] = useState<string | null>(null);
  const [lastSplit, setLastSplit] = useState<Array<{
    targetId: string;
    moved: number;
  }> | null>(null);

  // "Flytt til…" (docs/use-cases.md, UC-6b): pages ticked in the gallery,
  // the pages a picker is open for (one from the lightbox menu, or the
  // ticked ones), and the last move, for the link to where they went.
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set());
  const [pickerFor, setPickerFor] = useState<string[] | null>(null);
  const [moveBusy, setMoveBusy] = useState(false);
  const [moveError, setMoveError] = useState<string | null>(null);
  const [lastMove, setLastMove] = useState<{
    /** Null when the pages went to the staging area. */
    targetId: string | null;
    count: number;
    isNew: boolean;
  } | null>(null);

  // The sign-off: set optimistically by the approve control, and re-seeded
  // from the server whenever a refresh brings a newer value.
  const [approval, setApproval] = useState<NoteSetApproval | null>(serverApproval);
  const serverApprovedAt = serverApproval?.approvedAt ?? null;
  // Keyed on the timestamp, not the object: the page hands over a fresh
  // object every render, and re-seeding on each would undo the optimistic
  // value before the refresh lands.
  useEffect(() => {
    setApproval(serverApproval);
  }, [serverApprovedAt]); // eslint-disable-line react-hooks/exhaustive-deps

  // Someone looked at this set: clears its "Ny" marker (lib/new-marker.ts).
  // Done from the client so a link prefetch never counts as a visit.
  useEffect(() => {
    void markNoteSetOpened(noteSet.id).catch(() => undefined);
  }, [noteSet.id]);

  // Map server files to PageEntry format so the hook can seed its state for polling on reload
  const initialPages: PageEntry[] = initialFiles.map((f) => ({
    id: f.id,
    name: f.originalName,
    jobId: "",
    cleanStatus:
      f.status === "done"
        ? ("done" as const)
        : f.status === "failed"
          ? ("failed" as const)
          : f.status === "processing"
            ? ("cleaning" as const)
            : ("queued" as const),
    activeStage: (f.activeStage as FileStageName | null) ?? null,
    duplicateOfId: f.duplicateOfId,
    ignoredAt: f.ignoredAt,
    rescanRequestedAt: f.rescanRequestedAt,
    pageApprovedAt: f.pageApprovedAt,
    hasOriginal: f.hasOriginal,
    scanCut: f.scanCut,
    extract: f.extract,
    sortOrder: f.sortOrder,
    pageCategory: f.pageCategory,
    pageCategorySource: f.pageCategorySource,
    assignedInstrument: f.assignedInstrument,
    assignedInstrumentSource: f.assignedInstrumentSource,
    fileSize: f.fileSize,
    updatedAt: f.updatedAt ?? undefined,
    analysis: f.cleanAnalysis as PageEntry["analysis"],
    isNew: f.isNew,
  }));

  const {
    jobs,
    pages,
    noteSetMeta,
    pipelineStatus,
    splitPagesAccumulated,
    uploadStats,
    addJob,
    startJob,
    identifyJob,
    setUploadProgress,
    pageUploading,
    pageQueued,
    pageReady,
    pageProcessing,
    jobDone,
    jobError,
    resetPages,
    startPipelinePolling,
    markPagesReprocessing,
  } = useNoteSetState(
    noteSet.id,
    initialPages,
    noteSet.pipelineStatus as PipelineStatus,
    refreshPage,
  );

  const fileInputRef = useRef<HTMLInputElement>(null);
  const queueRef = useRef<{ jobId: string; file: File }[]>([]);
  const processingRef = useRef(false);

  const uploadFile = useCallback(
    async (file: File, jobId: string) => {
      const isPdf =
        file.type === "application/pdf" || file.name.endsWith(".pdf");

      try {
        const formData = new FormData();
        formData.append("file", file);
        formData.append("noteSetId", noteSet.id);

        // Real byte-level upload progress feeds the aggregate upload bar. The
        // multipart body is slightly larger than the file (form fields +
        // boundaries), so report the fraction, not the raw byte count.
        const onUploadProgress = (loaded: number, total: number) => {
          setUploadProgress(jobId, total > 0 ? (loaded / total) * 100 : 0);
        };

        if (isPdf) {
          identifyJob(jobId, "pdf", 0, file.size);

          const response = await xhrUpload("/api/ingest", formData, {
            onUploadProgress,
            onSSE: (data) => {
              switch (data.event) {
                case "identified": {
                  identifyJob(
                    jobId,
                    "pdf",
                    data.totalPages as number,
                    data.totalBytes as number,
                  );
                  break;
                }
                case "page_queued": {
                  pageUploading(
                    jobId,
                    data.page as number,
                    data.total as number,
                  );
                  const name = data.name as string | undefined;
                  pageQueued(
                    jobId,
                    data.id as string,
                    name ?? `Side ${data.page}`,
                  );
                  break;
                }
                case "split_done": {
                  jobDone(jobId);
                  break;
                }
                case "error": {
                  jobError(jobId, data.message as string);
                  break;
                }
              }
            },
          });

          if (!response.ok) {
            jobError(jobId, `Opplasting feilet: ${response.status}`);
            return;
          }
        } else {
          identifyJob(jobId, "image", 1, file.size);
          // Show scanner animation immediately while server processes
          const placeholderId = `tmp-${jobId}`;
          const localPreviewUrl = URL.createObjectURL(file);
          pageProcessing(jobId, placeholderId, file.name, localPreviewUrl);

          const response = await xhrUpload("/api/ingest", formData, {
            onUploadProgress,
          });

          if (!response.ok) {
            jobError(jobId, `Opplasting feilet: ${response.status}`);
            return;
          }

          const payload = JSON.parse(response.responseText) as {
            id: string;
            ids?: string[];
          };
          // Multi-voice scans split server-side into one File per voice. The
          // first pageReady removes the local placeholder and adds page 1;
          // subsequent pageReady calls just append the additional voices.
          // Single images land `pending` (like PDF pages); the /api/ingest
          // route self-kicks the drain server-side, so we just mark each page
          // ready (replacing the upload placeholder) but NOT done — the DB-status
          // poll in useNoteSetState carries it through processing → done.
          const ids = payload.ids ?? [payload.id];
          ids.forEach((pageId, i) => {
            const name = ids.length > 1 ? `${file.name} (del ${i + 1})` : file.name;
            pageReady(jobId, pageId, name);
          });
          jobDone(jobId);
        }
      } catch (err) {
        const message = errorMessage(err, "Ukjent feil");
        jobError(jobId, message);
      }
    },
    [
      noteSet.id,
      identifyJob,
      setUploadProgress,
      pageUploading,
      pageQueued,
      pageReady,
      pageProcessing,
      jobDone,
      jobError,
    ],
  );

  // Recovery re-kick only. Processing is normally started server-side by the
  // upload route the moment pages land as `pending`, so the client doesn't
  // drive the happy path. This fallback re-pokes the server-side kick when we
  // return to an unfinished set whose drain may have died (see the resume loop
  // below). It's fire-and-observe: per-file progress comes from the DB poll in
  // useNoteSetState, never from this call.
  const reKickProcessing = useCallback(async () => {
    try {
      await fetch("/api/ingest/process", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ noteSetId: noteSet.id }),
      });
    } catch {
      // A failed re-kick is recovered by the next resume tick / stale sweep.
    }
  }, [noteSet.id]);

  const processQueue = useCallback(async () => {
    if (processingRef.current) return;
    processingRef.current = true;

    // Just upload. Each upload self-kicks processing server-side (the
    // /api/ingest route calls kickProcessing once its pages land `pending`), so
    // the client no longer triggers the drain — it only observes via polling.
    while (queueRef.current.length > 0) {
      const entry = queueRef.current.shift()!;
      startJob(entry.jobId);
      await uploadFile(entry.file, entry.jobId).catch(() => {});
    }

    processingRef.current = false;
  }, [startJob, uploadFile]);

  const handleFilesDropped = useCallback(
    (dropped: File[]) => {
      const entries = dropped.map((file) => ({
        jobId: crypto.randomUUID(),
        file,
      }));

      for (const entry of entries) {
        addJob(entry.jobId, entry.file.name, entry.file.size);
      }

      queueRef.current.push(...entries);
      processQueue();
    },
    [addJob, processQueue],
  );

  const handleFileInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const fileList = e.target.files;
      if (!fileList || fileList.length === 0) return;
      handleFilesDropped(Array.from(fileList));
      e.target.value = "";
    },
    [handleFilesDropped],
  );

  // Pick up files dropped on the home page
  useEffect(() => {
    const pending = takePendingFiles();
    if (pending.length > 0) {
      handleFilesDropped(pending);
    }
  }, [handleFilesDropped]);


  // Merge server-fetched files with client-tracked pages
  const clientPageIds = new Set(pages.map((p) => p.id));
  const serverPages: PageEntry[] = initialFiles
    .filter((f) => !clientPageIds.has(f.id))
    .map((f) => ({
      id: f.id,
      name: f.originalName,
      jobId: "",
      cleanStatus:
        f.status === "done"
          ? ("done" as const)
          : f.status === "failed"
            ? ("failed" as const)
            : f.status === "processing"
              ? ("cleaning" as const)
              : ("queued" as const),
      activeStage: (f.activeStage as FileStageName | null) ?? null,
      duplicateOfId: f.duplicateOfId,
      ignoredAt: f.ignoredAt,
      rescanRequestedAt: f.rescanRequestedAt,
    pageApprovedAt: f.pageApprovedAt,
      hasOriginal: f.hasOriginal,
      scanCut: f.scanCut,
      extract: f.extract,
      sortOrder: f.sortOrder,
      pageCategory: f.pageCategory,
      pageCategorySource: f.pageCategorySource,
      assignedInstrument: f.assignedInstrument,
      assignedInstrumentSource: f.assignedInstrumentSource,
      fileSize: f.fileSize,
      updatedAt: f.updatedAt ?? undefined,
      analysis: f.cleanAnalysis as PageEntry["analysis"],
      isNew: f.isNew,
    }));

  // Merge server + client pages. Group duplicates under their primary for
  // category/lightbox use, but also keep a flat list for the all-files gallery
  // so every scan is visible there.
  const merged = flattenDuplicateChains([...serverPages, ...pages]);
  const duplicateMap = new Map<string, PageEntry[]>();
  const topLevel: PageEntry[] = [];

  for (const p of merged) {
    if (p.duplicateOfId) {
      const existing = duplicateMap.get(p.duplicateOfId) ?? [];
      existing.push(p);
      duplicateMap.set(p.duplicateOfId, existing);
    } else {
      topLevel.push(p);
    }
  }

  const withDuplicates = (p: PageEntry): PageEntry => ({
    ...p,
    duplicates: duplicateMap.get(p.id),
  });

  // For pages opened from the gallery (including duplicate children), attach
  // the full group membership so the lightbox can still render variants and
  // let the user swap which one is preferred.
  const mergedById = new Map(merged.map((p) => [p.id, p]));
  const withGroup = (p: PageEntry): PageEntry => {
    const primaryId = p.duplicateOfId ?? p.id;
    const primary = p.duplicateOfId ? (mergedById.get(primaryId) ?? null) : p;
    const children = duplicateMap.get(primaryId) ?? [];
    const others: PageEntry[] = [];
    if (primary && primary.id !== p.id) others.push(primary);
    for (const c of children) if (c.id !== p.id) others.push(c);
    return { ...p, duplicates: others.length > 0 ? others : undefined };
  };

  const allPages = topLevel.map(withDuplicates);
  const activePages = allPages.filter((p) => !p.ignoredAt);
  // Gallery shows every scan (including duplicate children and ignored pages —
  // FileGallery handles the ignored-visibility toggle itself).
  const galleryPages = merged.map(withGroup);

  const allFilesDone =
    allPages.length > 0 &&
    allPages.every(
      (p) => p.cleanStatus === "done" || p.cleanStatus === "failed",
    );

  // Use client-side polled status when available, fall back to server-rendered status
  const effectiveStatus = (pipelineStatus ??
    noteSet.pipelineStatus) as PipelineStatus;

  const hasContent = allPages.length > 0 || jobs.length > 0;

  // An upload is "in flight" — and leaving would lose data — while any job is
  // still queued, sending bytes, or splitting a PDF server-side. A "complete"
  // (or "error") job has already landed its pages as `pending` rows, which the
  // pull queue / resume loop can safely pick up after a reload, so it doesn't
  // count. This is the precise window we want to hold the user on the page.
  const uploadInFlight = jobs.some(
    (j) =>
      j.status === "queued" ||
      j.status === "uploading" ||
      j.status === "splitting",
  );

  // Native guard for hard navigation: reload, tab/window close, typing a new
  // URL, or following an external link. Next's client-side soft navigation
  // (e.g. the back link below) does NOT fire `beforeunload`, so that path is
  // guarded separately at the link.
  useEffect(() => {
    if (!uploadInFlight) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      // Modern browsers ignore custom text and show their own message, but
      // setting returnValue is still required to trigger the prompt.
      e.returnValue = LEAVE_WHILE_UPLOADING_WARNING;
      return LEAVE_WHILE_UPLOADING_WARNING;
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [uploadInFlight]);

  const guardBackNavigation = useCallback(
    (e: React.MouseEvent<HTMLAnchorElement>) => {
      if (uploadInFlight && !window.confirm(LEAVE_WHILE_UPLOADING_WARNING)) {
        e.preventDefault();
      }
    },
    [uploadInFlight],
  );

  // Tell the server uploads are in flight so the note-set pipeline (Phase 2)
  // defers until the whole batch has landed — otherwise it can finalize on a
  // partial set in the lull between sequential uploads. This declares upload
  // *scope*; it does not drive the drain (that's server-side). Heartbeat while
  // in flight (the gate has a TTL so it self-clears if this tab vanishes) and
  // clear it the moment the batch is done so Phase 2 can run.
  useEffect(() => {
    const sendGate = (uploading: boolean) => {
      void fetch("/api/ingest/uploading", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ noteSetId: noteSet.id, uploading }),
        keepalive: true,
      }).catch(() => {});
    };
    if (!uploadInFlight) return;
    sendGate(true);
    const interval = setInterval(() => sendGate(true), UPLOAD_GATE_HEARTBEAT_MS);
    return () => {
      clearInterval(interval);
      sendGate(false);
    };
  }, [uploadInFlight, noteSet.id]);

  // Recovery watch for an unfinished set with no live upload session in this
  // tab — i.e. you returned to it, or refreshed mid-upload. Normally the upload
  // route self-kicks the drain server-side, but the original kick's workers may
  // have died, or an in-flight PDF split may still be inserting `pending` files,
  // and the per-page poll only re-checks files it already knows about. So while
  // the set is in file processing: every few seconds refresh the server data
  // (surfacing newly-split files) and, once there are files, re-kick the
  // server-side drain as a fallback (idempotent, single in flight).
  //
  // A brand-new empty set ("New Note Set") is indistinguishable from one whose
  // upload hasn't produced its first page yet (both: 0 files, file_processing),
  // so we never render a "processing" state for 0 files — just the dropzone —
  // and only refresh a handful of times to catch a genuine in-flight upload's
  // first page before giving up. Once files exist we drive normally and stop on
  // a stable all-done window (or when Phase 2 moves the status onward).
  const allPagesCountRef = useRef(allPages.length);
  allPagesCountRef.current = allPages.length;
  const allFilesDoneRef = useRef(allFilesDone);
  allFilesDoneRef.current = allFilesDone;
  const resumeDrainingRef = useRef(false);
  useEffect(() => {
    if (
      jobs.length > 0 ||
      processingRef.current ||
      effectiveStatus !== "file_processing"
    ) {
      return;
    }

    let cancelled = false;
    let emptyTicks = 0;
    let doneTicks = 0;
    const stop = () => {
      cancelled = true;
      clearInterval(interval);
    };
    const kickDrain = async () => {
      if (cancelled || resumeDrainingRef.current) return;
      resumeDrainingRef.current = true;
      try {
        await reKickProcessing();
      } finally {
        resumeDrainingRef.current = false;
      }
    };
    const interval = setInterval(() => {
      if (cancelled || processingRef.current) return;
      if (allPagesCountRef.current === 0) {
        // No files yet — refresh a few times to catch an in-flight upload's
        // first page, then give up so an empty set doesn't poll forever.
        if (++emptyTicks > 6) return stop();
        refreshPage();
        return;
      }
      emptyTicks = 0;
      // Stop once the known files have stayed all-done for a few ticks with no
      // new ones arriving — the split finished and everything drained. New
      // pages mid-split reset this, so we never quit while work is streaming in.
      if (allFilesDoneRef.current) {
        if (++doneTicks > 3) return stop();
      } else {
        doneTicks = 0;
      }
      refreshPage();
      void kickDrain();
    }, 3000);
    // Drive immediately when we already have files to work on.
    if (allPagesCountRef.current > 0) void kickDrain();

    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [effectiveStatus, jobs.length, refreshPage, reKickProcessing]);

  const ingest = useExternalIngest({
    noteSetId: noteSet.id,
    initialStatus: noteSet.externalIngestStatus,
    initialCheck: noteSet.externalSyncCheck,
    initialExternalUrl: noteSet.externalUrl,
    initialIngestedAt: noteSet.externalIngestedAt,
    initialError:
      noteSet.externalIngestStatus === "failed"
        ? noteSet.externalIngestError
        : null,
    initialWarnings: noteSet.externalIngestWarnings,
    initialProgress: noteSet.externalIngestProgress,
    initialSessionCapturedAt: sessionCapturedAt,
  });

  const pipelineDone = effectiveStatus === "done";
  const heroTitle = noteSetMeta?.title ?? noteSet.title;
  const hasTitle = !!heroTitle?.trim();
  const ingestBusy = isIngestBusy(ingest.phase);
  // `newPagesAfterSync` was counted against the sync time the server saw. A
  // re-sync finished in this tab makes it stale, so hide the callout then.
  const resyncedNow =
    ingest.ingestedAt != null &&
    (noteSet.externalIngestedAt == null || ingest.ingestedAt > noteSet.externalIngestedAt);

  const validationSummary =
    effectiveStatus === "done" && activePages.length > 0
      ? computeVoiceValidationSummary(noteSet.expectedInstruments, activePages)
      : null;
  // Page review over the pages that become files (the score and the voices):
  // the bar above the voice table, and the note under "Last opp alle stemmer".
  const pageReview = validationSummary
    ? countPageReview(voiceRowPages(validationSummary))
    : { total: 0, approved: 0, rescan: 0 };
  // What the "Oversikt" button opens: what the voice list was checked
  // against, the instrument list, or the score when there is no list.
  const listPages = activePages.filter((p) => p.pageCategory === "overview");
  const overviewPages =
    listPages.length > 0 ? listPages : activePages.filter((p) => p.pageCategory === "score");
  // What the lightbox's strip shows, wherever the lightbox is opened from.
  const stripPages = orderSetPages(
    galleryPages,
    validationSummary?.sections.flatMap((s) => s.rows.flatMap((r) => r.pages)) ?? [],
  );

  // "Trenger ny skann" (docs/use-cases.md, *Workflow* → *Rescans*): the
  // voices with flagged pages, named as on the voice cards, then any flagged
  // page that is in no voice. Shown in the status line as a warning only.
  const rescanLabels = (() => {
    const flagged = activePages.filter((p) => p.rescanRequestedAt && !p.duplicateOfId);
    if (flagged.length === 0) return [];
    const rows = validationSummary?.sections.flatMap((sec) => sec.rows) ?? [];
    const voiceLabels = rows
      .filter((r) => r.pages.some((p) => p.rescanRequestedAt))
      .map((r) => r.label);
    const inRows = new Set(rows.flatMap((r) => r.pages.map((p) => p.id)));
    const others = flagged.filter((p) => !inRows.has(p.id));
    const otherLabels = [
      ...new Set(
        others.map((p) =>
          p.pageCategory === "overview"
            ? "oversikt"
            : p.pageCategory === "score"
              ? "partitur"
              : p.pageCategory === "cover"
                ? "forside"
                : "side uten stemme",
        ),
      ),
    ];
    return [...voiceLabels, ...otherLabels];
  })();

  // The scan looks cut off (docs/use-cases.md, *Scans cut off by the scanner*).
  // Nothing is marked for a rescan until a person says so: a mark is a verdict.
  // Gone once they have, since the status line then says it.
  const scanCut = confirmedScanCut(activePages.filter((p) => !p.duplicateOfId));
  // Only the edge the scan is cut on: a cover printed to another edge is whole.
  const scanCutPages = activePages.filter(
    (p) => !p.duplicateOfId && isScanCut(p.scanCut) && p.scanCut.edge === scanCut?.edge,
  );
  const scanCutToMark = scanCutPages.filter((p) => !p.rescanRequestedAt);
  const showScanCut = scanCut !== null && scanCutToMark.length > 0;
  const [scanCutMarking, startScanCutMark] = useTransition();
  const [scanCutError, setScanCutError] = useState<string | null>(null);
  const markScanCutPages = () =>
    startScanCutMark(async () => {
      try {
        await markRescan(noteSet.id, scanCutToMark.map((p) => p.id), true);
        setScanCutError(null);
        refreshPage();
      } catch (err) {
        setScanCutError(errorMessage(err, "Noe gikk galt"));
      }
    });

  const pipelineActive =
    effectiveStatus != null &&
    effectiveStatus !== "done" &&
    effectiveStatus !== "failed";

  // Where the set stands (lib/note-set-status.ts), from what this tab knows:
  // the live voice validation rather than the stored summary, the sync as
  // the ingest hook sees it, and the sign-off as just set or as served.
  const statusInput: NoteSetStatusInput = {
    pipelineStatus: effectiveStatus ?? noteSet.pipelineStatus,
    fileCount: activePages.length,
    collecting: uploadInFlight,
    voiceSummary: validationSummary ? summarizeVoices(validationSummary) : null,
    approvedAt: approval ? new Date(approval.approvedAt) : null,
    pagesAddedAt: noteSet.pagesAddedAt ? new Date(noteSet.pagesAddedAt) : null,
    latestPageAt: noteSet.latestPageAt ? new Date(noteSet.latestPageAt) : null,
    externalIngestStatus:
      ingest.phase === "queued"
        ? "queued"
        : ingest.phase === "running" || ingest.phase === "logging-in"
        ? "running"
        : ingest.phase === "done"
          ? "done"
          : ingest.phase === "failed"
            ? "failed"
            : "idle",
    externalIngestedAt: ingest.ingestedAt ? new Date(ingest.ingestedAt) : null,
  };
  const status = noteSetStatus(statusInput);
  // The bar above the voice table carries the no-overview warning, but only
  // when it is rendered (voice-validation-banner.tsx hides it for a set with
  // no voices and no overview page). Otherwise the status line says it.
  const voiceBarShown =
    validationSummary != null && (validationSummary.orderedRows.length > 0 || overviewPages.length > 0);
  const statusDetail = noteSetStatusDetail(statusInput, status, { voiceListShown: voiceBarShown });
  const statusWarning = noteSetStatusWarning(statusInput, status);
  const approved = approvalIsCurrent(statusInput);

  // Image edits do not re-analyse the set by themselves (lib/image-edits.ts):
  // the banner offers it, and approval and sync wait for it.
  const editsPending = pipelineDone && noteSet.pendingImageEdits > 0;
  const ingestTooltip = !pipelineDone
    ? "Notesettet er ikke ferdig prosessert ennå"
    : // Pages still coming in or being processed again while the set's own
      // status says done: the whole upload waits, the menu included.
      uploadInFlight || !allFilesDone
      ? "Vent til notesettet er ferdig behandlet"
      : editsPending
      ? PENDING_IMAGE_EDITS_REASON
      : !hasTitle
        ? "Notesettet trenger en tittel før det kan lastes opp"
        : !approved
          ? "Godkjenn notesettet først"
          : null;
  const approveDisabledReason = review
    ? "Avgjør først hvor sidene hører hjemme"
    : pipelineActive || uploadInFlight
      ? "Vent til notesettet er ferdig behandlet"
      : editsPending
        ? PENDING_IMAGE_EDITS_REASON
        : null;

  // Pages move only between settled sets: the move itself re-runs analysis
  // on both, and a run in flight would be torn out from under it.
  const moveDisabledReason =
    pipelineActive || uploadInFlight || !allFilesDone
      ? "Vent til notesettet er ferdig behandlet"
      : null;
  const canMovePages = moveDisabledReason === null;
  // "Flytt til annet notesett…" in the lightbox menu. Every lightbox of the
  // set gets it, wherever the page was opened from (cover, overview, voice
  // table, gallery), so a stray page can be moved from where it is seen.
  const movePageFromLightbox = canMovePages
    ? (pageId: string) => setPickerFor([pageId])
    : undefined;

  const movePages = useCallback(
    async (fileIds: string[], target: MovePagesTarget) => {
      setMoveBusy(true);
      try {
        const result = await movePagesToNoteSet(noteSet.id, fileIds, target);
        setLastMove({
          targetId: result.targetId,
          count: result.moved,
          isNew: target.kind === "new",
        });
        setMoveError(null);
        setSelectedIds(new Set());
        setPickerFor(null);
        // This set is analyzed again without the pages; poll until it settles.
        startPipelinePolling("deduping");
        router.refresh();
      } finally {
        setMoveBusy(false);
      }
    },
    [noteSet.id, router, startPipelinePolling],
  );

  const moveSelectedToNew = useCallback(async () => {
    try {
      await movePages([...selectedIds], { kind: "new" });
    } catch (err) {
      setMoveError(errorMessage(err, "Noe gikk galt"));
    }
  }, [movePages, selectedIds]);

  const clearSelection = useCallback(() => {
    setSelectedIds(new Set());
    setMoveError(null);
  }, []);

  // "Flytt til usorterte": the pages wait in the staging area for a person
  // or a later scan to place them (lib/staging-pages.ts). From the bar for
  // the ticked pages, and from the lightbox menu for one page.
  const moveToStaging = useCallback(
    async (fileIds: string[]) => {
      setMoveBusy(true);
      try {
        // When every page went, the set is gone and the action redirects to
        // the staging area instead of returning.
        const result = await movePagesToStaging(noteSet.id, fileIds);
        setLastMove({ targetId: null, count: result.moved, isNew: false });
        setMoveError(null);
        setSelectedIds(new Set());
        startPipelinePolling("deduping");
        router.refresh();
      } catch (err) {
        unstable_rethrow(err);
        setMoveError(errorMessage(err, "Noe gikk galt"));
      } finally {
        setMoveBusy(false);
      }
    },
    [noteSet.id, router, startPipelinePolling],
  );
  const moveSelectedToStaging = useCallback(
    () => moveToStaging([...selectedIds]),
    [moveToStaging, selectedIds],
  );
  const movePageToStagingFromLightbox = canMovePages
    ? (pageId: string) => void moveToStaging([pageId])
    : undefined;

  const lastMoveTarget = lastMove
    ? pickableSets.find((s) => s.id === lastMove.targetId) ?? null
    : null;

  // The suggested pieces as they stand now: pages deleted or moved since
  // the analysis are left out, and a piece left empty is dropped.
  const presentIds = new Set(allPages.map((p) => p.id));
  const suggestedPieces = (splitSuggestion?.pieces ?? [])
    .map((piece) => ({
      title: piece.titleGuess,
      fileIds: piece.fileIds.filter((id) => presentIds.has(id)),
    }))
    .filter((piece) => piece.fileIds.length > 0);
  const showSplitSuggestion =
    !splitHidden && suggestedPieces.length >= 2 && effectiveStatus === "done";

  const splitSet = useCallback(async () => {
    setSplitBusy(true);
    try {
      const results = await applySplitSuggestion(noteSet.id);
      setLastSplit(results);
      setSplitHidden(true);
      setSplitError(null);
      setSelectedIds(new Set());
      // This set is analyzed again with the largest piece; poll until it settles.
      startPipelinePolling("deduping");
      router.refresh();
    } catch (err) {
      setSplitError(errorMessage(err, "Noe gikk galt"));
    } finally {
      setSplitBusy(false);
    }
  }, [noteSet.id, router, startPipelinePolling]);

  // "Analyser på nytt" in the pending-edits banner: one re-run over every
  // page edited so far.
  const reanalyzeAfterEdits = useCallback(async () => {
    setReanalyzing(true);
    try {
      await rerunAnalysis(noteSet.id);
      setReanalyzeError(null);
      startPipelinePolling("deduping");
      router.refresh();
    } catch (err) {
      setReanalyzeError(errorMessage(err, "Noe gikk galt"));
    } finally {
      setReanalyzing(false);
    }
  }, [noteSet.id, router, startPipelinePolling]);

  // "Se sidene": selection mode with the pages that would leave ticked, so
  // the director can adjust before moving them with the bar.
  const reviewSplit = useCallback(() => {
    const largest = suggestedPieces.reduce((best, piece) =>
      piece.fileIds.length > best.fileIds.length ? piece : best,
    );
    setSelectedIds(
      new Set(suggestedPieces.filter((p) => p !== largest).flatMap((p) => p.fileIds)),
    );
    setMoveError(null);
  }, [suggestedPieces]);

  const dismissSplit = useCallback(() => {
    setSplitHidden(true);
    void dismissSplitSuggestion(noteSet.id).catch(() => undefined);
  }, [noteSet.id]);

  // While the upload runs, the page is only the upload: nothing to edit,
  // drop or move that could change the set under it.
  if (ingest.steps) {
    return (
      <SyncProgressView
        title={heroTitle}
        queued={ingest.phase === "queued"}
        rows={ingest.steps.rows}
        percent={ingest.steps.percent}
        onCancel={ingest.cancel}
      />
    );
  }

  return (
    <FileDropzone onFilesDropped={handleFilesDropped}>
      <input
        ref={fileInputRef}
        type="file"
        accept={UPLOAD_ACCEPT}
        multiple
        onChange={handleFileInputChange}
        style={{ display: "none" }}
      />
      <Flex direction="column" gap="6" style={{ minHeight: "100svh" }}>
        {review && (
          <ReviewBannerItem
            id={noteSet.id}
            reason={review.reason}
            fileCount={activePages.length}
            candidateIds={review.candidateIds}
            sets={pickableSets}
            disabled={pipelineActive}
          />
        )}
        {unsortedSuggestion}
        {hasContent && (
          <>
            <Flex align="center" justify="between" gap="3" wrap="wrap">
              <Link
                href="/notesett"
                className="editorial-eyebrow"
                style={{ textDecoration: "none" }}
                onClick={guardBackNavigation}
              >
                ← Notesett
              </Link>
              <ToolbarActions>
                {/* The next step. On a phone this pins to the bottom of the
                    screen and a button that cannot be used yet is left out
                    (globals.css, .set-primary-actions). */}
                <div className="set-primary-actions">
                <ApprovalControls
                  noteSetId={noteSet.id}
                  status={status}
                  approved={approved}
                  disabledReason={approveDisabledReason}
                  onChange={setApproval}
                />
                <UploadButton
                  label={
                    ingest.phase === "done"
                      ? "Last opp på nytt til Styreportalen"
                      : "Last opp til Styreportalen"
                  }
                  disabled={ingestTooltip !== null || ingestBusy}
                  title={ingestTooltip ?? undefined}
                  className={ingestTooltip !== null ? "hide-on-mobile" : undefined}
                  approvedDisabledReason={
                    validationSummary && hasApprovedPage(validationSummary)
                      ? null
                      : "Ingen sider er godkjent ennå. Godkjenn sidene, eller velg Last opp alle stemmer i menyen ved siden av."
                  }
                  allNote={
                    pageReview.total > 0
                      ? `${pageReview.approved} av ${pageReview.total} sider er godkjent`
                      : undefined
                  }
                  onStart={(pages) => void ingest.start(pages)}
                />
                </div>
                {activePages.length > 0 && <DownloadButton noteSetId={noteSet.id} />}
                {noteSet.studio && (
                  <Button asChild variant="soft">
                    <Link href={`/notestudio?sett=${encodeURIComponent(noteSet.id)}`}>Notestudio</Link>
                  </Button>
                )}
                <FeedbackButton noteSetId={noteSet.id} />
                <MoreActionsButton
                  noteSetId={noteSet.id}
                  pipelineActive={pipelineActive}
                  allFilesDone={allFilesDone}
                  pages={allPages}
                  pickableSets={pickableSets}
                  onPipelineReprocessStart={startPipelinePolling}
                  onMarkPagesReprocessing={markPagesReprocessing}
                />
              </ToolbarActions>
            </Flex>

            {editsPending && (
              <PendingEditsBanner
                count={noteSet.pendingImageEdits}
                busy={reanalyzing}
                error={reanalyzeError}
                onReanalyze={reanalyzeAfterEdits}
              />
            )}

            {showSplitSuggestion && (
              <SplitSuggestionBanner
                pieces={suggestedPieces.map((p) => ({
                  title: p.title,
                  pageCount: p.fileIds.length,
                }))}
                busy={splitBusy}
                disabledReason={moveDisabledReason}
                error={splitError}
                onSplit={splitSet}
                onReview={reviewSplit}
                onDismiss={dismissSplit}
              />
            )}

            {showScanCut && (
              <ScanCutNotice
                pages={scanCut?.pages ?? scanCutPages.length}
                action={
                  <Flex direction="column" align="end" gap="1">
                    <Button
                      size="1"
                      variant="soft"
                      color="orange"
                      loading={scanCutMarking}
                      onClick={markScanCutPages}
                    >
                      Merk {scanCutToMark.length} {scanCutToMark.length === 1 ? "side" : "sider"} for ny skann
                    </Button>
                    {scanCutError && (
                      <Text size="1" color="red">
                        {scanCutError}
                      </Text>
                    )}
                  </Flex>
                }
              />
            )}

            <StatusLine
              status={status}
              detail={statusDetail}
              warning={statusWarning && effectiveStatus === "done" ? (
                <a href="#uten-stemme" style={{ color: "inherit", textUnderlineOffset: "3px" }}>
                  {statusWarning}
                </a>
              ) : statusWarning}
              approval={status === "approved" || status === "synced" ? approval : null}
              rescan={rescanLabels}
              published={
                ingest.externalUrl && !ingestBusy
                  ? { url: ingest.externalUrl, at: ingest.ingestedAt }
                  : null
              }
            />

            <NoteSetPanel
              noteSetId={noteSet.id}
              initialTitle={noteSetMeta?.title ?? noteSet.title}
              initialComposer={noteSetMeta?.composer ?? noteSet.composer}
              initialLyricist={noteSetMeta?.lyricist ?? noteSet.lyricist}
              initialArranger={noteSetMeta?.arranger ?? noteSet.arranger}
              initialRecordingArtist={
                noteSetMeta?.recordingArtist ?? noteSet.recordingArtist
              }
              initialMetadata={noteSetMeta?.metadata ?? noteSet.metadata}
              pipelineStatus={effectiveStatus}
              pages={allPages}
              stripPages={stripPages}
              jobs={jobs}
              splitPagesAccumulated={splitPagesAccumulated}
              uploadStats={uploadStats}
              coverFileId={noteSet.coverFileId}
              onPipelineReprocessStart={startPipelinePolling}
              onMovePage={movePageFromLightbox}
              onMovePageToStaging={movePageToStagingFromLightbox}
            />

            <ExternalIngestStatusRow
              phase={ingest.phase}
              externalUrl={ingest.externalUrl}
              error={ingest.error}
              warnings={ingest.warnings}
              proposedVoices={ingest.proposedVoices}
              changes={ingest.changes}
              match={ingest.match}
              upToDate={ingest.upToDate}
              pipelineDone={pipelineDone}
              hasTitle={hasTitle}
              approved={approved}
              onCancel={ingest.cancel}
              onLoginDone={ingest.loginDone}
              onConfirmVoices={ingest.confirmVoices}
            />

            {lastMove && (
              <Callout.Root color="green" size="1">
                <Callout.Text>
                  <strong>
                    {lastMove.count === 1 ? "1 side" : `${lastMove.count} sider`}
                  </strong>{" "}
                  {lastMove.targetId === null
                    ? "flyttet til usorterte sider."
                    : lastMove.isNew
                      ? "ble et nytt notesett."
                      : `flyttet til «${lastMoveTarget ? pickableSetLabel(lastMoveTarget) : "et annet notesett"}».`}{" "}
                  <Link href={lastMove.targetId === null ? STAGING_HREF : `/notesett/${lastMove.targetId}`}>
                    {lastMove.targetId === null ? "Se dem" : "Åpne det"}
                  </Link>
                  {" · "}
                  <Button
                    variant="ghost"
                    size="1"
                    color="gray"
                    onClick={() => setLastMove(null)}
                  >
                    Skjul
                  </Button>
                </Callout.Text>
              </Callout.Root>
            )}

            {/* A move from the lightbox menu failed. With pages ticked the
                selection bar shows the error instead. */}
            {moveError && selectedIds.size === 0 && (
              <Callout.Root color="red" size="1">
                <Callout.Text>
                  Siden ble ikke flyttet: {moveError}{" "}
                  <Button
                    variant="ghost"
                    size="1"
                    color="gray"
                    onClick={() => setMoveError(null)}
                  >
                    Skjul
                  </Button>
                </Callout.Text>
              </Callout.Root>
            )}

            {lastSplit && (
              <Callout.Root color="green" size="1">
                <Callout.Text>
                  <strong>Notesettet ble delt opp.</strong>{" "}
                  {lastSplit.map((r, i) => (
                    <span key={r.targetId}>
                      {i > 0 && ", "}
                      <Link href={`/notesett/${r.targetId}`}>
                        Nytt notesett ({r.moved === 1 ? "1 side" : `${r.moved} sider`})
                      </Link>
                    </span>
                  ))}
                  {" · "}
                  <Button
                    variant="ghost"
                    size="1"
                    color="gray"
                    onClick={() => setLastSplit(null)}
                  >
                    Skjul
                  </Button>
                </Callout.Text>
              </Callout.Root>
            )}

            {newPagesAfterSync > 0 && !resyncedNow && (
              <Callout.Root color="amber" size="1">
                <Callout.Text>
                  <strong>
                    {newPagesAfterSync === 1
                      ? "1 ny side"
                      : `${newPagesAfterSync} nye sider`}{" "}
                    etter forrige synkronisering.
                  </strong>{" "}
                  Se over dem, og last opp på nytt til Styreportalen når de er
                  riktige.
                </Callout.Text>
              </Callout.Root>
            )}
          </>
        )}

        {validationSummary && (
          <VoiceValidationBanner
            summary={validationSummary}
            overviewPages={overviewPages}
            stripPages={stripPages}
            noteSetId={noteSet.id}
            coverFileId={noteSet.coverFileId}
            filter={voiceFilter}
            onFilterChange={setVoiceFilter}
            pageReview={pageReview}
            onPipelineRestart={startPipelinePolling}
            onMovePage={movePageFromLightbox}
            onMovePageToStaging={movePageToStagingFromLightbox}
          />
        )}

        {effectiveStatus === "done" && activePages.length > 0 && (
          <CategoryView
            pages={activePages}
            stripPages={stripPages}
            noteSetId={noteSet.id}
            coverFileId={noteSet.coverFileId}
            expectedInstruments={noteSet.expectedInstruments}
            voiceNames={noteSet.voiceNames}
            usualVoices={usualVoices}
            summary={validationSummary ?? undefined}
            onPipelineRestart={startPipelinePolling}
            onMovePage={movePageFromLightbox}
            onMovePageToStaging={movePageToStagingFromLightbox}
            filter={voiceFilter}
            onShowAll={() => setVoiceFilter("all")}
          />
        )}

        {hasContent ? (
          <>
            <Separator size="4" />

            <Flex align="center" justify="between" gap="3" wrap="wrap">
              <Flex direction="column" gap="1">
                <span className="editorial-eyebrow">Alle filer</span>
                <h2
                  className="editorial-title"
                  style={{ fontSize: "var(--font-size-6)", margin: 0 }}
                >
                  Hele settet
                </h2>
              </Flex>
              <Flex gap="2" wrap="wrap">
                <Button
                  variant="soft"
                  size="1"
                  onClick={() => fileInputRef.current?.click()}
                >
                  Last opp flere filer
                </Button>
              </Flex>
            </Flex>
            <FileGallery
              pages={galleryPages}
              stripPages={stripPages}
              noteSetId={noteSet.id}
              coverFileId={noteSet.coverFileId}
              onPipelineRestart={startPipelinePolling}
              selection={
                allPages.length > 1
                  ? { selectedIds, onChange: setSelectedIds }
                  : undefined
              }
              onMovePage={movePageFromLightbox}
              onMovePageToStaging={movePageToStagingFromLightbox}
              voices={
                validationSummary
                  ? {
                      noteSetId: noteSet.id,
                      canPick: effectiveStatus === "done",
                      sections: validationSummary.sections,
                      pages: activePages,
                      voiceNames: noteSet.voiceNames,
                      usualVoices,
                    }
                  : undefined
              }
            />
          </>
        ) : (
          <Flex
            direction="column"
            align="center"
            justify="center"
            gap="2"
            style={{ flex: 1 }}
          >
            <svg
              width="48"
              height="48"
              viewBox="0 0 24 24"
              fill="none"
              stroke="var(--gray-a8)"
              strokeWidth="1.5"
            >
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="17 8 12 3 7 8" />
              <line x1="12" y1="3" x2="12" y2="15" />
            </svg>
            <Text size="4" weight="medium" style={{ color: "var(--gray-a9)" }}>
              Dra filer hit for å starte
            </Text>
            <Text size="2" style={{ color: "var(--gray-a8)" }}>
              {UPLOAD_TYPES_TEXT}
            </Text>
            <Button
              variant="soft"
              size="2"
              mt="3"
              onClick={() => fileInputRef.current?.click()}
            >
              Velg filer
            </Button>

            <Flex
              direction="column"
              gap="2"
              mt="6"
              style={{
                maxWidth: 440,
                padding: "var(--space-4)",
                border: "1px solid var(--gray-a5)",
                borderRadius: "var(--radius-3)",
                background: "var(--gray-a2)",
              }}
            >
              <Text
                size="2"
                weight="medium"
                style={{ color: "var(--gray-a11)" }}
              >
                Tips for skanning
              </Text>
              <Text size="2" style={{ color: "var(--gray-a10)" }}>
                Skann i A3 og 400 DPI.
              </Text>
              <Text size="2" style={{ color: "var(--gray-a10)" }}>
                Tomt område rundt notene gjør ingenting. Vi beskjærer det
                automatisk.
              </Text>
              <Text size="2" style={{ color: "var(--gray-a10)" }}>
                Sidene kan ligge opp ned eller skjevt. Vi roterer og retter opp
                for deg.
              </Text>
              <Text size="2">
                <Link href={SCAN_GUIDE_HREF}>Se hele skanneguiden</Link>
              </Text>
            </Flex>
          </Flex>
        )}
      </Flex>

      {selectedIds.size > 0 && (
        <PageSelectionBar
          count={selectedIds.size}
          busy={moveBusy}
          disabledReason={moveDisabledReason}
          error={moveError}
          onMoveToNew={moveSelectedToNew}
          onMoveToExisting={() => setPickerFor([...selectedIds])}
          onMoveToStaging={moveSelectedToStaging}
          onCancel={clearSelection}
        />
      )}

      <NoteSetPicker
        open={pickerFor !== null}
        onOpenChange={(open) => {
          if (!open) setPickerFor(null);
        }}
        title={
          pickerFor && pickerFor.length === 1
            ? "Hvor hører siden til?"
            : `Hvor hører ${pickerFor?.length ?? 0} sider til?`
        }
        description="Sidene flyttes dit, og begge notesettene blir analysert på nytt."
        sets={pickableSets}
        excludeId={noteSet.id}
        onPick={(set) =>
          movePages(pickerFor ?? [], { kind: "existing", noteSetId: set.id })
        }
        onPickNew={() => movePages(pickerFor ?? [], { kind: "new" })}
      />
    </FileDropzone>
  );
}
