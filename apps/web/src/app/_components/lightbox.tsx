"use client";

import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useCallback,
  useState,
  useMemo,
  useRef,
} from "react";
import { createPortal } from "react-dom";
import {
  Checkbox,
  Text,
  Flex,
  Button,
  Heading,
  DropdownMenu,
  Theme,
} from "@radix-ui/themes";
import type { PageEntry } from "./types";
import {
  swapDuplicatePrimary,
  unlinkDuplicate,
  ignoreFile,
  unignoreFile,
  setPageVerdict,
  rerunAnalysis,
  applyImageEdit,
  storeImageEdit,
  updatePageCategory,
  updateCoverFile,
} from "@/app/notesett/[id]/actions";
import { errorMessage } from "@/lib/error-message";
import { isSelectKey, SELECT_KEY_LABEL, selectedCountText, type LightboxSelection } from "./lightbox-selection";
import { editableImageUrl, fallBackToImageRoute, fileImageUrl, pageImageSrc } from "@/lib/file-image";
import { DISPLAY_WIDTH } from "@/lib/image-edit-geometry";
import type { VoiceHeadingParts } from "@/lib/voice-heading";
import { LightboxTitle, type VoiceRename } from "@/app/_components/voice-name-editor";
import { useRouter } from "next/navigation";
import { useLightboxSaves, type LightboxChange } from "@/app/_components/lightbox-saves";
import { afterSaves } from "@/app/_components/use-save-queue";
import { useBackgroundSavesContext } from "@/app/notesett/[id]/_components/use-background-saves";
import { setCover, setPageCategory, unlinkPage } from "@/app/notesett/[id]/_components/set-view-patches";
import { ImageEditor } from "@/app/_components/image-editor";
import type { ImageEdit } from "@/lib/image-edit-geometry";
import type { RenderFailure, RenderedEdit } from "@/lib/image-edit-render";
import { saveImageEdit as saveEdit } from "@/lib/image-edit-save";
import {
  Kbd,
  PageReviewBar,
  PrintedNameMarker,
  THUMB_SURFACE,
  ThumbVerdictMark,
  VERDICT_LOOK,
  ReviewDoneToast,
  VerdictBanner,
  VoicePromptButton,
} from "@/app/_components/page-review-controls";
import {
  buildRenderedItems,
  itemVersions,
  pageVoiceKey,
  stripNeighborPageIndex,
  usedVersion,
  voicePickTarget,
  type RenderedItem,
  versionOnScreen,
} from "@/app/_components/lightbox-strip-model";
import { pickVersion, prunePicks, undoPick, type VersionPicks } from "@/app/_components/version-picks";
import {
  nextVerdict,
  pageVerdict,
  reviewDone,
  reviewProgress,
  versionVerdict,
  withPageVerdict,
  type PageVerdict,
  type VerdictKey,
} from "@/lib/page-verdict";
import {
  rippleOrder,
  useProximityPreload,
  type PreloadImage,
} from "@/app/_components/use-proximity-preload";
import { useLightboxLayout } from "@/app/_components/use-lightbox-layout";
import {
  containSize,
  nameMarkPlace,
  nextPageEdgeInset,
  pageEdgeInset,
  type Box,
  type Rect,
} from "@/app/_components/page-edge-model";
import { nameSide, printedNameMark, type PrintedNameMark } from "@/lib/printed-name";
import { useBackCloses } from "@/app/_components/use-back-closes";
import {
  PageGestureStage,
  type SwipeTargets,
} from "@/app/_components/page-gesture-stage";
import { keyDirection } from "@/app/_components/direction-keys";
import { TextGatherMarks } from "@/app/_components/text-gather-marks";
import { tappedLine } from "@/app/_components/text-gather-model";
import { TextGatherPanel } from "@/app/_components/text-gather-panel";
import { useTextGather, type TextGather } from "@/app/_components/use-text-gather";

/** How far from a line of text a finger may land, in pixels. */
const FINGER_REACH_PX = 14;

/** How many other pages to load ahead on a touch screen. */
const TOUCH_PRELOAD_PAGES = 8;

// ── Voice grouping helpers ────────────────────────────────────────────────────

interface VoiceGroup {
  startIdx: number;
  endIdx: number;
  label: string;
  containsActive: boolean;
}

function buildVoiceGroupsForItems(
  items: RenderedItem[],
  activeIdx: number,
  getVoiceLabel?: (page: PageEntry) => string | null,
): VoiceGroup[] {
  const groups: VoiceGroup[] = [];
  let current: (VoiceGroup & { key: string }) | null = null;
  items.forEach((item, i) => {
    const v = pageVoiceKey(item.page);
    if (!v) {
      if (current) {
        groups.push(current);
        current = null;
      }
      return;
    }
    if (current && current.key === v.key) {
      current.endIdx = i;
      if (i === activeIdx) current.containsActive = true;
    } else {
      if (current) groups.push(current);
      current = {
        key: v.key,
        startIdx: i,
        endIdx: i,
        // Prefer the host's heading (e.g. the categorised view's cleaned
        // overview text "Baritone (T.C.)") so the carousel matches the page
        // behind it; fall back to the synthesised label.
        label: getVoiceLabel?.(item.page) ?? v.label,
        containsActive: i === activeIdx,
      };
    }
  });
  if (current) groups.push(current);
  return groups;
}

/** Items whose voice matches the active item's voice and sit in the same
 *  contiguous run as the active item. An uncategorised page (null voice key)
 *  forms a singleton slice. */
function buildActiveVoiceSlice(
  items: RenderedItem[],
  activeItemIdx: number,
): RenderedItem[] {
  if (activeItemIdx < 0 || activeItemIdx >= items.length) return [];
  const active = items[activeItemIdx];
  const activeKey = pageVoiceKey(active.page)?.key;
  if (!activeKey) return [active];
  let start = activeItemIdx;
  while (
    start > 0 &&
    pageVoiceKey(items[start - 1].page)?.key === activeKey
  ) {
    start--;
  }
  let end = activeItemIdx;
  while (
    end < items.length - 1 &&
    pageVoiceKey(items[end + 1].page)?.key === activeKey
  ) {
    end++;
  }
  return items.slice(start, end + 1);
}

// ── Bottom voice carousel ────────────────────────────────────────────────────

/** The strip's measures. `CAROUSEL_H` leaves room above and below the thumb so
 *  the next/prev duplicate variant peeks in by
 *  ~`(CAROUSEL_H - THUMB_H - 2*THUMB_GAP_V) / 2` pixels. Touch is smaller, since
 *  the page needs the height on a phone, but still a finger wide. */
const STRIP_DESKTOP = { THUMB_W: 56, THUMB_H: 74, THUMB_GAP_H: 8, THUMB_GAP_V: 4, CAROUSEL_H: 110, LABEL_BAND_H: 36 };
const STRIP_TOUCH = { THUMB_W: 44, THUMB_H: 58, THUMB_GAP_H: 6, THUMB_GAP_V: 4, CAROUSEL_H: 72, LABEL_BAND_H: 26 };
const LABEL_BAND_GAP = 2;
const BLANK_THUMB_BG = "#f1ead9";
/** The line height of the title above the page (Radix `Text` size 4). */
const TITLE_LINE_PX = 26;

function VoiceCarousel({
  pages,
  index,
  onNavigate,
  variants,
  activeVariantIdx,
  onVariantChange,
  logicalPrimaryByGroup,
  getVoiceLabel,
  verdictOf,
  isSelected,
}: {
  pages: PageEntry[];
  index: number;
  onNavigate: (idx: number) => void;
  variants: PageEntry[];
  activeVariantIdx: number;
  onVariantChange: (idx: number) => void;
  /** Locally-pending preference overrides keyed by group id (= server primary
   *  id). When a group has no entry, the server's primary is the logical one. */
  logicalPrimaryByGroup: ReadonlyMap<string, string>;
  /** Host-supplied heading per page; overrides the synthesised voice label so
   *  the carousel matches the headings shown on the page behind the lightbox. */
  getVoiceLabel?: (page: PageEntry) => string | null;
  /** Each page's review verdict, with any not yet saved. */
  verdictOf: (page: PageEntry) => PageVerdict | null;
  /** The host's tick (the staging area): ticked pages carry a mark. */
  isSelected?: (pageId: string) => boolean;
}) {
  const { touch } = useLightboxLayout();
  const { THUMB_W, THUMB_H, THUMB_GAP_H, THUMB_GAP_V, CAROUSEL_H, LABEL_BAND_H } =
    touch ? STRIP_TOUCH : STRIP_DESKTOP;
  const items = buildRenderedItems(pages);
  const activePage = pages[index];
  const activeGroupId = activePage?.duplicateOfId ?? activePage?.id ?? null;
  const activeItemIdx = Math.max(
    0,
    items.findIndex((it) => it.groupId === activeGroupId),
  );
  const activeCellCenter =
    activeItemIdx * (THUMB_W + THUMB_GAP_H) + THUMB_W / 2;
  const trackWidth =
    items.length * THUMB_W + Math.max(0, items.length - 1) * THUMB_GAP_H;
  // The strip is a real scroller, so a finger can fling through it. The track
  // has half the strip's width free on each side, so any thumb can reach the
  // middle, and scrolling to a thumb's centre puts it there.
  const trackOffset = `calc((100% - ${trackWidth}px) / 2)`;
  const groups = buildVoiceGroupsForItems(items, activeItemIdx, getVoiceLabel);

  const scrollerRef = useRef<HTMLDivElement>(null);
  const scrolledOnce = useRef(false);
  useEffect(() => {
    scrollerRef.current?.scrollTo({
      left: activeCellCenter,
      behavior: scrolledOnce.current ? "smooth" : "auto",
    });
    scrolledOnce.current = true;
  }, [activeCellCenter]);

  return (
    <div
      ref={scrollerRef}
      className="lightbox-strip"
      style={{
        width: "100%",
        overflowX: "auto",
        overflowY: "hidden",
        touchAction: "pan-x",
        overscrollBehaviorX: "contain",
      }}
    >
    <div style={{ width: `calc(100% + ${trackWidth}px)` }}>
      <div
        style={{
          width: "100%",
          height: CAROUSEL_H,
          overflow: "hidden",
          position: "relative",
        }}
      >
        <div
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            left: trackOffset,
            display: "flex",
            alignItems: "center",
            gap: THUMB_GAP_H,
          }}
        >
          {items.map((item) => {
            const isActiveGroup = item.groupId === activeGroupId;
            const hasVariantStack = item.variants.length > 0;
            if (hasVariantStack) {
              const stackVariants = isActiveGroup ? variants : item.variants;
              const logicalPrimaryId = usedVersion(
                item,
                logicalPrimaryByGroup.get(item.groupId),
                verdictOf,
              ).id;
              // Non-active groups slide the logical primary to the top so you
              // can verify the current preference at a glance while scrolling
              // through voices.
              const inactiveTopIdx = Math.max(
                0,
                stackVariants.findIndex((v) => v.id === logicalPrimaryId),
              );
              const cellVariantIdx = isActiveGroup
                ? activeVariantIdx
                : inactiveTopIdx;
              return (
                <div
                  key={item.page.id}
                  style={{
                    position: "relative",
                    width: THUMB_W,
                    height: THUMB_H,
                    flexShrink: 0,
                  }}
                >
                  <div
                    style={{
                      position: "absolute",
                      left: 0,
                      width: THUMB_W,
                      top: -cellVariantIdx * (THUMB_H + THUMB_GAP_V),
                      display: "flex",
                      flexDirection: "column",
                      gap: THUMB_GAP_V,
                      transition: "top 220ms ease",
                    }}
                  >
                    {stackVariants.map((v, vi) => (
                      <Thumb
                        key={v.id}
                        width={THUMB_W}
                        height={THUMB_H}
                        page={v}
                        isActive={isActiveGroup && vi === cellVariantIdx}
                        verdict={versionVerdict(
                          verdictOf(v),
                          verdictOf(item.page),
                          v.id === logicalPrimaryId,
                        )}
                        onClick={() => {
                          if (isActiveGroup) {
                            onVariantChange(vi);
                          } else {
                            onNavigate(item.pageIdxInPages);
                          }
                        }}
                      />
                    ))}
                  </div>
                  {/* How many versions the stack holds, on the stack itself:
                      a swipe up or down (W/S) moves through them. */}
                  <span
                    aria-label={`Versjon ${cellVariantIdx + 1} av ${stackVariants.length}`}
                    style={{
                      position: "absolute",
                      top: 2,
                      right: 2,
                      padding: "0 3px",
                      borderRadius: 3,
                      background: "rgba(20, 16, 12, 0.8)",
                      color: "rgba(255, 240, 220, 0.95)",
                      fontSize: 9,
                      fontWeight: 600,
                      lineHeight: "13px",
                      fontVariantNumeric: "tabular-nums",
                      pointerEvents: "none",
                    }}
                  >
                    {cellVariantIdx + 1}/{stackVariants.length}
                  </span>
                </div>
              );
            }
            return (
              <Thumb
                key={item.page.id}
                width={THUMB_W}
                height={THUMB_H}
                page={item.page}
                isActive={isActiveGroup}
                verdict={verdictOf(item.page)}
                selected={isSelected?.(item.page.id) ?? false}
                onClick={() => {
                  if (!isActiveGroup) onNavigate(item.pageIdxInPages);
                }}
              />
            );
          })}
        </div>
      </div>

      <div
        style={{
          width: "100%",
          height: LABEL_BAND_H,
          overflow: "hidden",
          position: "relative",
          marginTop: LABEL_BAND_GAP,
        }}
      >
        <div
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            left: trackOffset,
          }}
        >
          {groups.map((g) => {
            const span = g.endIdx - g.startIdx;
            const left = g.startIdx * (THUMB_W + THUMB_GAP_H);
            const width = (span + 1) * THUMB_W + span * THUMB_GAP_H;
            const lineColor = g.containsActive
              ? "var(--accent-9)"
              : "rgba(255, 240, 220, 0.35)";
            const textColor = g.containsActive
              ? "rgba(255, 240, 220, 0.95)"
              : "rgba(255, 240, 220, 0.6)";
            return (
              <div
                key={g.startIdx}
                style={{
                  position: "absolute",
                  left,
                  width,
                  top: 0,
                  bottom: 0,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "flex-start",
                  padding: touch ? 0 : "0 2px",
                  boxSizing: "border-box",
                }}
              >
                <div
                  style={{
                    width: "100%",
                    height: 5,
                    borderBottom: `1px solid ${lineColor}`,
                    borderLeft: `1px solid ${lineColor}`,
                    borderRight: `1px solid ${lineColor}`,
                    borderBottomLeftRadius: 3,
                    borderBottomRightRadius: 3,
                  }}
                />
                <span
                  style={{
                    color: textColor,
                    fontSize: 10,
                    lineHeight: 1.15,
                    fontWeight: g.containsActive ? 600 : 500,
                    letterSpacing: "0.02em",
                    // One thumb is narrow on touch: cut the name, never break a word.
                    whiteSpace: touch ? "nowrap" : "normal",
                    wordBreak: touch ? "normal" : "break-word",
                    overflow: touch ? "hidden" : undefined,
                    textOverflow: touch ? "ellipsis" : undefined,
                    textAlign: "center",
                    textShadow: "0 1px 2px rgba(0,0,0,0.6)",
                    paddingTop: 2,
                    maxWidth: "100%",
                  }}
                >
                  {g.label}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
    </div>
  );
}

/** How far the set's page review has come, as a thin strip along the top
 *  edge: green for approved pages, orange for pages waiting for a new scan.
 *  Out of the way, but always in view, so a reviewer on a phone knows how
 *  much is left. */
function ReviewProgressStrip({
  approved,
  rescan,
  total,
}: {
  approved: number;
  rescan: number;
  total: number;
}) {
  const pct = (n: number) => `${(100 * n) / total}%`;
  return (
    <div
      role="progressbar"
      aria-label={`${approved} av ${total} sider godkjent`}
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={approved}
      title={`${approved} av ${total} sider godkjent`}
      style={{
        position: "absolute",
        top: "env(safe-area-inset-top, 0px)",
        left: 0,
        right: 0,
        height: 3,
        display: "flex",
        background: "rgba(255, 240, 220, 0.12)",
        pointerEvents: "none",
      }}
    >
      <div style={{ width: pct(approved), background: "var(--green-9)", transition: "width 200ms ease" }} />
      <div style={{ width: pct(rescan), background: "var(--orange-9)", transition: "width 200ms ease" }} />
    </div>
  );
}

/** Images edited in this lightbox that the server is still storing: file id →
 *  the edited image as drawn in the browser. Shown in place of the stored
 *  image until the server's copy is in. */
interface EditedImage {
  /** Null when the browser could not draw the edit: the stored image shows. */
  url: string | null;
  /** The page's `updatedAt` when it was edited. */
  base?: number;
}
type EditedImages = ReadonlyMap<string, EditedImage>;
const NO_EDITED_IMAGES: EditedImages = new Map();
/** How long a drawing may outlive its save while the page's new copy loads. */
const EDITED_IMAGE_MAX_WAIT_MS = 15_000;
const EditedImagesContext = createContext<EditedImages>(NO_EDITED_IMAGES);

function Thumb({
  width,
  height,
  page,
  isActive,
  verdict,
  selected = false,
  onClick,
}: {
  width: number;
  height: number;
  page: PageEntry;
  isActive: boolean;
  verdict: PageVerdict | null;
  /** Ticked in the host's selection: a ✓ in the top corner. */
  selected?: boolean;
  onClick: () => void;
}) {
  const edited = useContext(EditedImagesContext).get(page.id);
  // The version the set uses is the one on top of its stack: it needs no
  // colour of its own, and green means approved everywhere else.
  const border = isActive
    ? "2px solid var(--accent-9)"
    : "2px solid rgba(255, 240, 220, 0.15)";
  return (
    <button
      onClick={onClick}
      aria-label={page.name}
      style={{
        position: "relative",
        width,
        height,
        flexShrink: 0,
        padding: 0,
        cursor: "pointer",
        borderRadius: "var(--radius-2)",
        border,
        overflow: "hidden",
        background: BLANK_THUMB_BG,
        opacity: verdict === "ignored" ? 0.4 : isActive ? 1 : 0.85,
        transition: "opacity 150ms ease, border-color 150ms ease",
        boxSizing: "border-box",
      }}
    >
      {page.cleanStatus === "failed" ? <span aria-label="Behandling feilet">×</span> : <img
        loading="lazy"
        src={edited?.url ?? pageImageSrc(page, "preview")}
        onError={edited?.url ? undefined : fallBackToImageRoute(page.id, "preview", page.updatedAt)}
        alt=""
        draggable={false}
        style={{
          width: "100%",
          height: "100%",
          objectFit: "cover",
          display: "block",
        }}
      />}
      <ThumbVerdictMark verdict={verdict} />
      {selected && (
        <span
          aria-label="Valgt"
          style={{
            position: "absolute",
            left: 3,
            top: 3,
            width: 16,
            height: 16,
            borderRadius: 3,
            background: "var(--accent-9)",
            color: "white",
            fontSize: 11,
            fontWeight: 700,
            lineHeight: "16px",
            textAlign: "center",
            boxShadow: "0 1px 2px rgba(0,0,0,0.5)",
          }}
        >
          ✓
        </span>
      )}
    </button>
  );
}

// ── Per-card UI ──────────────────────────────────────────────────────────────

function OcrSheet({
  open,
  onClose,
  ocrText,
}: {
  open: boolean;
  onClose: () => void;
  ocrText?: string;
}) {
  if (!open) return null;
  return (
    <div
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1300,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "rgba(0, 0, 0, 0.55)",
        backdropFilter: "blur(2px)",
        WebkitBackdropFilter: "blur(2px)",
      }}
    >
      <Flex
        direction="column"
        gap="3"
        onClick={(e) => e.stopPropagation()}
        style={{
          background: "var(--color-panel-solid)",
          border: "1px solid rgba(255, 255, 255, 0.12)",
          borderRadius: "var(--radius-4)",
          padding: "var(--space-5)",
          width: "min(640px, 90vw)",
          maxHeight: "80vh",
        }}
      >
        <Heading size="3">OCR-tekst</Heading>
        <div style={{ overflow: "auto", flex: 1, minHeight: 0 }}>
          {ocrText ? (
            <Text
              size="2"
              style={{
                whiteSpace: "pre-wrap",
                display: "block",
                fontFamily: "var(--code-font-family, monospace)",
              }}
            >
              {ocrText}
            </Text>
          ) : (
            <Text size="2" color="gray">
              Ingen OCR-resultater
            </Text>
          )}
        </div>
        <Flex justify="end">
          <Button variant="soft" onClick={onClose}>
            Lukk
          </Button>
        </Flex>
      </Flex>
    </div>
  );
}

interface MoreActionsMenuProps {
  variant: PageEntry;
  noteSetId?: string;
  coverFileId?: string | null;
  hasDuplicates: boolean;
  activeIsLogicalPrimary: boolean;
  /** An ignored version cannot become the one the set uses. */
  isIgnored: boolean;
  unlinking: boolean;
  onUseVersion: () => void;
  onUnlink: () => void;
  onShowOcr: () => void;
  onPipelineRestart?: () => void;
  /** "Flytt til annet notesett…": the host opens its set picker for this page. */
  onMove?: () => void;
  /** "Flytt til usorterte": the host moves this page to the staging area. */
  onMoveToStaging?: () => void;
  /** "Flytt til annen stemme…": opens the voice list beside the page. */
  onPickVoice?: () => void;
  /** The page is on a voice, so the item moves it, not places it. */
  hasVoice: boolean;
  /** The item moves the hidden version on screen on its own, not the page
   *  (`voicePickTarget` in lightbox-strip-model.ts). */
  movesVersion: boolean;
  showRaw: boolean;
  onToggleRaw: () => void;
  onEdit: () => void;
  /** "Fjern godkjenning": only while the page is approved. */
  onClearApproval?: () => void;
}

function MoreActionsMenu({
  variant,
  noteSetId,
  coverFileId,
  hasDuplicates,
  activeIsLogicalPrimary,
  isIgnored,
  unlinking,
  onUseVersion,
  onUnlink,
  onShowOcr,
  onPipelineRestart,
  onMove,
  onMoveToStaging,
  onPickVoice,
  hasVoice,
  movesVersion,
  showRaw,
  onToggleRaw,
  onEdit,
  onClearApproval,
}: MoreActionsMenuProps) {
  const router = useRouter();
  const [running, setRunning] = useState(false);
  const isCover = coverFileId === variant.id;
  const isOverview = variant.pageCategory === "overview";
  const isScore = variant.pageCategory === "score";
  const saves = useBackgroundSavesContext();
  // "Merk som oversikt" / "Merk som partitur": shown at once and saved
  // behind on the set's page. A change to the overview starts a new
  // analysis, which the page follows once the save is in.
  const setCategory = (category: "overview" | "score" | null) => {
    const pageId = variant.id;
    const afterSave = (result: { reanalysisTriggered: boolean }) => {
      if (result.reanalysisTriggered) onPipelineRestart?.();
    };
    if (saves) {
      saves.save({
        failText: "Kunne ikke endre sidetypen.",
        patch: setPageCategory(pageId, category),
        run: () => updatePageCategory(pageId, category),
        onSaved: afterSave,
      });
      return;
    }
    void updatePageCategory(pageId, category).then(afterSave);
  };
  const { touch, short, narrow } = useLightboxLayout();
  // The row's fourth button: a thumb's height, and only "⋯" where words don't fit.
  const iconOnly = narrow && !short;
  // "Flytt til annen stemme…" was chosen: see `onCloseAutoFocus` below.
  const openedVoiceList = useRef(false);

  async function handleAnalyse() {
    if (!noteSetId) return;
    setRunning(true);
    onPipelineRestart?.();
    try {
      // Its answer carries the page drawn again (revalidatePath).
      await afterSaves(() => rerunAnalysis(noteSetId));
    } finally {
      setRunning(false);
    }
  }

  async function handleReprocess() {
    if (!noteSetId) return;
    setRunning(true);
    onPipelineRestart?.();
    try {
      const response = await afterSaves(() =>
        fetch("/api/ingest/reextract", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ noteSetId, fileIds: [variant.id] }),
        }),
      );
      // The route only queues the pages for the workers and answers at
      // once; the page follows their progress by polling.
      if (!response.ok) return;
      router.refresh();
    } finally {
      setRunning(false);
    }
  }

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger>
        <button
          type="button"
          className={touch ? "review-thumb-btn" : undefined}
          aria-label={iconOnly ? "Flere handlinger" : undefined}
          style={{
            // On touch it matches the review buttons beside it
            // (page-review-controls.tsx): borderless, and bare as "⋯".
            background: touch ? (iconOnly ? "transparent" : THUMB_SURFACE) : "rgba(0, 0, 0, 0.55)",
            backdropFilter: touch ? undefined : "blur(8px)",
            WebkitBackdropFilter: touch ? undefined : "blur(8px)",
            color: touch ? "rgba(255, 240, 220, 0.75)" : "white",
            border: touch ? "none" : "1px solid rgba(255, 255, 255, 0.25)",
            borderRadius: touch ? 16 : "var(--radius-2)",
            padding: touch ? "4px 10px" : "6px 12px",
            fontSize: iconOnly ? 20 : touch ? 13 : 12,
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 4,
            whiteSpace: "nowrap",
            flexShrink: 0,
            minWidth: iconOnly ? 48 : undefined,
            minHeight: touch ? (short ? 44 : 52) : undefined,
            touchAction: "manipulation",
          }}
        >
          {iconOnly ? "⋯" : "Flere handlinger"}
          {!iconOnly && <DropdownMenu.TriggerIcon />}
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Content
        size={touch ? "2" : "1"}
        className={touch ? "lightbox-touch-menu" : undefined}
        // A closing menu gives focus back to its button. After "Flytt til
        // annen stemme…" the person is about to type a voice's name, so the
        // focus goes to the list's search instead (not on touch, where that
        // would open the keyboard over the list).
        onCloseAutoFocus={(event) => {
          if (!openedVoiceList.current) return;
          openedVoiceList.current = false;
          event.preventDefault();
          if (!touch) {
            document.querySelector<HTMLInputElement>("[data-voice-picker] input")?.focus();
          }
        }}
      >
        <DropdownMenu.Item onSelect={onEdit}>Rediger bilde</DropdownMenu.Item>
        {onClearApproval && (
          <DropdownMenu.Item onSelect={onClearApproval}>
            Fjern godkjenning
          </DropdownMenu.Item>
        )}
        <DropdownMenu.Separator />
        {noteSetId && (
          <>
            <DropdownMenu.Item
              onSelect={() => {
                const cover = isCover ? null : variant.id;
                // Shown at once and saved behind on the set's page
                // (save-queue.ts).
                if (saves) {
                  saves.save({
                    failText: "Kunne ikke endre forsiden.",
                    patch: setCover(cover),
                    run: () => updateCoverFile(noteSetId, cover),
                  });
                } else {
                  void updateCoverFile(noteSetId, cover);
                }
              }}
            >
              {isCover ? "Fjern som forside" : "Merk som forside"}
            </DropdownMenu.Item>
            <DropdownMenu.Item
              onSelect={() => setCategory(isOverview ? null : "overview")}
            >
              {isOverview ? "Fjern oversikt" : "Merk som oversikt"}
            </DropdownMenu.Item>
            <DropdownMenu.Item
              onSelect={() => setCategory(isScore ? null : "score")}
            >
              {isScore ? "Fjern partitur" : "Merk som partitur"}
            </DropdownMenu.Item>
          </>
        )}
        {onPickVoice && (
          <DropdownMenu.Item
            onSelect={() => {
              openedVoiceList.current = true;
              onPickVoice();
            }}
          >
            {movesVersion
              ? "Flytt denne versjonen til en stemme…"
              : hasVoice
                ? "Flytt til annen stemme…"
                : "Velg stemme…"}
          </DropdownMenu.Item>
        )}
        {/* Staging-area pages have no note set yet, so they get the move
            item too, worded as placing the page rather than moving it. */}
        {onMove && (
          <DropdownMenu.Item onSelect={onMove}>
            {noteSetId ? "Flytt til annet notesett…" : "Legg i notesett…"}
          </DropdownMenu.Item>
        )}
        {onMoveToStaging && (
          <DropdownMenu.Item onSelect={onMoveToStaging}>
            Flytt til usorterte
          </DropdownMenu.Item>
        )}
        {hasDuplicates && !activeIsLogicalPrimary && (
          <>
            <DropdownMenu.Separator />
            {!isIgnored && (
              <DropdownMenu.Item onSelect={onUseVersion}>
                Bruk denne
              </DropdownMenu.Item>
            )}
            <DropdownMenu.Item disabled={unlinking} onSelect={onUnlink}>
              Ikke duplikat
            </DropdownMenu.Item>
          </>
        )}
        {noteSetId && (
          <>
            <DropdownMenu.Separator />
            <DropdownMenu.Sub>
              <DropdownMenu.SubTrigger disabled={running}>
                {running ? "Kjører…" : "Kjør på nytt"}
              </DropdownMenu.SubTrigger>
              <DropdownMenu.SubContent>
                <DropdownMenu.Item onSelect={handleAnalyse}>
                  Analyse
                </DropdownMenu.Item>
                <DropdownMenu.Item onSelect={handleReprocess}>
                  OCR + Analyse
                </DropdownMenu.Item>
              </DropdownMenu.SubContent>
            </DropdownMenu.Sub>
          </>
        )}
        <DropdownMenu.Separator />
        <DropdownMenu.Item onSelect={onShowOcr}>
          Vis OCR-tekst
        </DropdownMenu.Item>
        {(variant.hasOriginal || isDev) && (
          <DropdownMenu.Item onSelect={onToggleRaw}>
            {showRaw ? "Vis prosessert" : variant.hasOriginal ? "Vis original" : "Vis rå skann"}
          </DropdownMenu.Item>
        )}
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  );
}

const isDev = process.env.NODE_ENV !== "production";

/** The big image's sources for one page. Shared by `PageCard` and the
 *  proximity preloader so both ask for the exact same URLs. `placeholder` is
 *  the small preview shown until the full image loads (cleaned pages only;
 *  the raw view has no matching preview). `zoomSrc` is the full-size image a
 *  zoomed page swaps to. */
function pageImageSources(
  page: PageEntry,
  showRaw: boolean,
  editedImages: EditedImages,
): PreloadImage & { placeholder?: string; zoomSrc?: string; routeSrc?: string; routeZoomSrc?: string } {
  const v = page.updatedAt;
  const edited = editedImages.get(page.id);
  if (edited?.url && !showRaw) return { src: edited.url };
  // The toggle lives on the lightbox, so it also reaches pages with no original:
  // those show as usual, except for the raw blob in dev.
  if (showRaw && page.hasOriginal) return { src: fileImageUrl(page.id, "original", v) };
  if (showRaw && isDev) return { src: fileImageUrl(page.id, "raw-full", v) };
  if (page.cleanStatus === "failed" && page.missingImage) return { src: "" };
  if (page.cleanStatus !== "done") {
    return { src: pageImageSrc(page, "raw"), routeSrc: fileImageUrl(page.id, "raw", v) };
  }
  // Signed links straight to the bucket when the page data has them
  // (docs/spec/architecture.md, *Page images*); the image route otherwise,
  // and as the fallback when a link fails.
  const preview = pageImageSrc(page, "preview");
  const display = pageImageSrc(page, "display");
  return {
    routeSrc: fileImageUrl(page.id, "display", v),
    routeZoomSrc: fileImageUrl(page.id, "cleaned", v),
    // The screen-size copy, never the full scan: that is several MB and, on a
    // tablet, about 64 MB once decoded (docs/spec/architecture.md, *Page images*).
    src: display,
    srcSet: `${preview} 600w, ${display} ${DISPLAY_WIDTH}w`,
    // On a phone or small tablet the page fills the width; on a larger
    // screen its frame is at most 900 px wide.
    sizes: "(max-width: 900px) 100vw, 900px",
    placeholder: preview,
    zoomSrc: pageImageSrc(page, "cleaned"),
  };
}

/** One page image, contained in its box, with the small preview behind it until
 *  the full image is in. `sharpest` skips the small candidate of the srcset, for
 *  a page that is zoomed. */
function PageImage({
  sources,
  alt,
  sharpest,
  imgRef,
  onLoaded,
  nameMark,
  overlay,
}: {
  sources: ReturnType<typeof pageImageSources>;
  alt: string;
  sharpest?: boolean;
  /** The image as drawn: its box is the page, with no room around it. */
  imgRef?: React.RefObject<HTMLImageElement | null>;
  /** The full image is in, so its box has the page's shape. */
  onLoaded?: () => void;
  /** Where the page prints its part's name: an arrowhead points at it from
   *  the margin. It is drawn in here, so it follows the page when zoomed. */
  nameMark?: PrintedNameMark | null;
  /** Drawn over the page itself and zoomed with it. */
  overlay?: React.ReactNode;
}) {
  const { srcSet, sizes } = sources;
  // Zoomed: the full-size image, whatever the screen would pick, with the
  // screen-size one (already in) behind it until it arrives.
  const zooming = sharpest === true && sources.zoomSrc !== undefined;
  const src = zooming ? (sources.zoomSrc ?? sources.src) : sources.src;
  const placeholder = zooming ? sources.src : sources.placeholder;
  // Drop the placeholder once the full image is in, so it can never peek out
  // around an image that renders smaller than its box.
  const [loaded, setLoaded] = useState<{ src: string; natural: Box } | null>(null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const isLoaded = loaded?.src === src;
  const showPlaceholder = placeholder && !isLoaded;

  // The page as drawn inside this box, for placing the mark. Layout sizes,
  // which a zoom (a transform further out) does not change.
  const rootRef = useRef<HTMLDivElement>(null);
  const ownImgRef = useRef<HTMLImageElement | null>(null);
  const setImg = useCallback(
    (el: HTMLImageElement | null) => {
      ownImgRef.current = el;
      if (imgRef) imgRef.current = el;
    },
    [imgRef],
  );
  const [drawn, setDrawn] = useState<{ sheet: Rect; boxWidth: number } | null>(null);
  const readDrawn = useCallback(() => {
    const img = ownImgRef.current;
    const root = rootRef.current;
    if (!img || !root || img.offsetWidth === 0) return setDrawn(null);
    setDrawn({
      sheet: {
        left: img.offsetLeft,
        top: img.offsetTop,
        width: img.offsetWidth,
        height: img.offsetHeight,
      },
      boxWidth: root.offsetWidth,
    });
  }, []);
  const marked = nameMark != null || overlay != null;
  // The box the page is drawn in. Layout size, which a zoom does not change.
  const [box, setBox] = useState<Box | null>(null);
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const read = () => setBox({ width: root.clientWidth, height: root.clientHeight });
    read();
    const observer = new ResizeObserver(read);
    observer.observe(root);
    return () => observer.disconnect();
  }, []);
  // The full image fills the box, as the preview before it does (a background
  // that is `contain`): drawn at its own pixels, it is often smaller than the
  // box, and the page shrank the moment it arrived. The img is sized to the
  // page itself, not the box: its box is the page that a tap, the name's
  // arrowhead and the title's inset measure.
  const fit = isLoaded && loaded && box ? containSize(box, loaded.natural) : null;
  // Measure the drawn page once it has its size: after the render that sizes
  // it, not in onLoad, where the img still has its own pixels' size.
  useLayoutEffect(() => {
    if (!isLoaded) return;
    if (marked) readDrawn();
    onLoaded?.();
  }, [isLoaded, fit?.width, fit?.height, marked, readDrawn, onLoaded]);
  // Not before this image is in: until then the box shows the last one, or nothing.
  // The side comes from the drawn image's shape: the stored OCR does not
  // know the page's width.
  const markSide =
    nameMark && drawn && drawn.sheet.height > 0
      ? nameSide(nameMark, drawn.sheet.width / drawn.sheet.height)
      : "left";
  const markPlace =
    nameMark && drawn && isLoaded
      ? nameMarkPlace(drawn.sheet, drawn.boxWidth, { yFrac: nameMark.yFrac, side: markSide })
      : null;

  if (!src || failedSrc === src) {
    return (
      <div role="status" style={{ color: "white", padding: 24, textAlign: "center" }}>
        {src ? "Kunne ikke vise bildet. Prøv å åpne siden på nytt." :
          "Siden mangler bilde. Last opp siden på nytt eller skann den igjen."}
      </div>
    );
  }
  return (
    <div
      ref={rootRef}
      style={{
        position: "relative",
        width: "100%",
        height: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        // Preview first: the small preview (usually cached by the thumbnail
        // strip) fills the same contain-fit box until the full image arrives
        // and covers it.
        background: showPlaceholder
          ? `url("${placeholder}") center / contain no-repeat`
          : undefined,
      }}
    >
      <img
        // A fresh element per image, so switching variant shows the
        // placeholder instead of the previous page's pixels.
        key={src}
        ref={setImg}
        onLoad={(event) => {
          const img = event.currentTarget;
          setLoaded({
            src,
            natural: { width: img.naturalWidth, height: img.naturalHeight },
          });
        }}
        onError={(event) => {
          // A signed link that failed (expired in a tab open for a day): load
          // the same image once through the org-gated route instead.
          const img = event.currentTarget;
          const route = zooming ? sources.routeZoomSrc : sources.routeSrc;
          if (!route || img.dataset.routeFallback === "1" || img.getAttribute("src") === route) {
            setFailedSrc(src);
            return;
          }
          img.dataset.routeFallback = "1";
          img.removeAttribute("srcset");
          img.src = route;
        }}
        src={src}
        srcSet={sharpest ? undefined : srcSet}
        sizes={sharpest ? undefined : sizes}
        alt={alt}
        draggable={false}
        style={{
          ...(fit
            ? { width: fit.width, height: fit.height }
            : { maxWidth: "100%", maxHeight: "100%" }),
          objectFit: "contain",
          display: "block",
          // Not shown until it has its size: for a frame between the load and
          // the render that sizes it, it would be drawn at its own pixels.
          visibility: isLoaded ? "visible" : "hidden",
        }}
      />
      {nameMark && markPlace && (
        <div
          style={{
            position: "absolute",
            left: markPlace.left,
            top: markPlace.top,
            pointerEvents: "none",
            // Over the paper it is see-through, so nothing under it is lost.
            opacity: markPlace.inside ? 0.75 : 1,
          }}
        >
          <PrintedNameMarker side={markSide} />
        </div>
      )}
      {overlay && drawn && isLoaded && (
        <div style={{ position: "absolute", ...drawn.sheet }}>{overlay}</div>
      )}
    </div>
  );
}

interface PageCardProps {
  item: RenderedItem;
  /** The host ticks pages here: the key line names X. */
  selectable?: boolean;
  variantIdx: number;
  showRaw: boolean;
  noteSetId?: string;
  coverFileId?: string | null;
  pendingPrimaryByGroup: VersionPicks;
  /** "Velg stemme": opens the voice list beside the page, or closes it. */
  onPickVoice?: (open: boolean) => void;
  /** The voice list is open: "Velg stemme" shows as pressed. */
  voicePickerOpen: boolean;
  /** The page sits in a voice row, as the host's voice list sees it. */
  pageHasVoice: boolean;
  /** Each page's review verdict, with any not yet saved. */
  verdictOf: (page: PageEntry) => PageVerdict | null;
  /** The last verdict write that failed, shown under the buttons. */
  verdictError: string | null;
  onVerdictKey: (key: VerdictKey, variant: PageEntry) => void;
  onClearApproval: (variant: PageEntry) => void;
  onUseVersion: (variant: PageEntry) => void;
  onUnlink: (variantId: string) => Promise<void>;
  onPipelineRestart?: () => void;
  onEditClick: (variant: PageEntry) => void;
  onMove?: (variant: PageEntry) => void;
  onMoveToStaging?: (variant: PageEntry) => void;
  onToggleRaw: () => void;
  /** What a swipe on the image goes to. */
  swipeTargets: SwipeTargets;
  /** The voice strip: the touch layout has it between the page and the buttons. */
  touchStrip?: React.ReactNode;
  /** The voice's name, on a big screen: it stands above the page's top left
   *  corner, where the part prints its own name. (Touch has it in the header.) */
  title?: React.ReactNode;
  /** How far in from the card's left edge the title starts: the page's left
   *  edge. Held by the lightbox, since this card is new on every page. */
  titleInset: number | null;
  onTitleInset: (reading: { inset: number; loaded: boolean }) => void;
  /** Pages whose image was edited in this lightbox: what OCR read on them
   *  was read off the old image, so its places no longer hold. */
  editedHere: ReadonlySet<string>;
  /** The lines of text that can be tapped, when they can be. */
  gather: TextGather | null;
}

/** The one page the lightbox shows: the voice's name above its top left
 *  corner and the verdict at the frame's top right corner, the image framed in
 *  the verdict's colour, and the three verdicts with their keys below. */
function PageCard({
  item,
  selectable = false,
  variantIdx,
  showRaw,
  noteSetId,
  coverFileId,
  pendingPrimaryByGroup,
  onPickVoice,
  voicePickerOpen,
  pageHasVoice,
  verdictOf,
  verdictError,
  onVerdictKey,
  onClearApproval,
  onUseVersion,
  onUnlink,
  onPipelineRestart,
  onEditClick,
  onMove,
  onMoveToStaging,
  onToggleRaw,
  swipeTargets,
  touchStrip,
  title,
  titleInset,
  onTitleInset,
  editedHere,
  gather,
}: PageCardProps) {
  const { touch, short } = useLightboxLayout();
  // Where the page's left edge is, for the title above it. The image is drawn
  // whole and centred in its box, so its width says where it starts. Widths are
  // layout widths, which a zoom (a transform) does not change.
  const cardRef = useRef<HTMLDivElement>(null);
  const pageBoxRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const titleAbove = !touch;
  const readPageEdge = useCallback(() => {
    const card = cardRef.current;
    const box = pageBoxRef.current;
    if (!titleAbove || !card || !box) return;
    const imageWidth = imgRef.current?.offsetWidth ?? 0;
    const frameEdge =
      box.getBoundingClientRect().left - card.getBoundingClientRect().left;
    onTitleInset({
      inset:
        Math.round(frameEdge) +
        pageEdgeInset(
          { width: box.offsetWidth, height: box.offsetHeight },
          imageWidth,
        ),
      loaded: imageWidth > 0,
    });
  }, [titleAbove, onTitleInset]);
  // Before the first paint, and again whenever the box changes size (the
  // window, or the voice list opening beside the page).
  useLayoutEffect(() => {
    const box = pageBoxRef.current;
    if (!titleAbove || !box) return;
    readPageEdge();
    const observer = new ResizeObserver(readPageEdge);
    observer.observe(box);
    return () => observer.disconnect();
  }, [titleAbove, readPageEdge]);
  // Once zoomed, ask for the full image even where the preview would do.
  const [zoomed, setZoomed] = useState(false);
  const variants = itemVersions(item);
  const variantCount = variants.length;
  const safeIdx = Math.min(Math.max(variantIdx, 0), variantCount - 1);
  const activeVariant = variants[safeIdx];
  const hasDuplicates = item.variants.length > 0;

  const logicalPrimaryId = usedVersion(
    item,
    pendingPrimaryByGroup.get(item.groupId),
    verdictOf,
  ).id;
  const activeIsLogicalPrimary = activeVariant.id === logicalPrimaryId;

  const isCleaned = activeVariant.cleanStatus === "done";
  const [ocrOpen, setOcrOpen] = useState(false);
  const [unlinking, setUnlinking] = useState(false);
  // item.page is the version the set uses; its rescan mark shows on every
  // version, and only the version in use shows an approval
  // (lib/page-verdict.ts, versionVerdict).
  const verdict = versionVerdict(
    verdictOf(activeVariant),
    verdictOf(item.page),
    activeIsLogicalPrimary,
  );
  const look = verdict ? VERDICT_LOOK[verdict] : null;

  const editedImages = useContext(EditedImagesContext);
  const imageSources = pageImageSources(activeVariant, showRaw, editedImages);

  // Where this scan prints its part's name, for the arrowhead beside the
  // page. Only on the cleaned image OCR read: not on the original, and not
  // on a page edited here (turned or cut since it was read).
  const nameMarkable =
    isCleaned &&
    !showRaw &&
    !editedImages.has(activeVariant.id) &&
    !editedHere.has(activeVariant.id);
  const nameVoice = item.page.assignedInstrument ?? null;
  const nameCategory = item.page.pageCategory ?? null;
  const nameExtract = activeVariant.extract;
  const nameMark = useMemo(
    () =>
      nameMarkable
        ? printedNameMark({
            extract: nameExtract,
            voice: nameVoice,
            category: nameCategory,
          })
        : null,
    [nameMarkable, nameExtract, nameVoice, nameCategory],
  );

  const banner = isCleaned && noteSetId && (
    // Keyed on the verdict so it pops each time one is given.
    <VerdictBanner key={`${activeVariant.id}:${verdict}`} verdict={verdict} />
  );
  const versionLine = isCleaned && hasDuplicates && (
    <Text
      size="1"
      style={{
        color: activeIsLogicalPrimary
          ? "var(--green-9)"
          : "rgba(255, 240, 220, 0.75)",
        textShadow: "0 1px 2px rgba(0,0,0,0.6)",
      }}
    >
      Versjon {safeIdx + 1} / {variantCount}
      {activeIsLogicalPrimary ? " · Foretrukket" : ""}
    </Text>
  );
  const reviewBar = isCleaned && (
    <PageReviewBar
      verdict={verdict}
      inSet={noteSetId != null}
      isPreferred={activeIsLogicalPrimary}
      error={verdictError}
      onKey={(key) => onVerdictKey(key, activeVariant)}
      touch={touch ? (short ? "stacked" : "row") : undefined}
      selectable={selectable}
      menu={
        <MoreActionsMenu
          variant={activeVariant}
          noteSetId={noteSetId}
          coverFileId={coverFileId}
          hasDuplicates={hasDuplicates}
          activeIsLogicalPrimary={activeIsLogicalPrimary}
          isIgnored={verdict === "ignored"}
          unlinking={unlinking}
          onUseVersion={() => onUseVersion(activeVariant)}
          onUnlink={async () => {
            setUnlinking(true);
            try {
              await onUnlink(activeVariant.id);
            } finally {
              setUnlinking(false);
            }
          }}
          onShowOcr={() => setOcrOpen(true)}
          onPipelineRestart={onPipelineRestart}
          onMove={onMove ? () => onMove(activeVariant) : undefined}
          onMoveToStaging={
            onMoveToStaging ? () => onMoveToStaging(activeVariant) : undefined
          }
          // Not on an ignored version: it is out of the set, so it has no
          // voice row to show the pick in.
          onPickVoice={onPickVoice && verdict !== "ignored" ? () => onPickVoice(true) : undefined}
          hasVoice={pageHasVoice}
          movesVersion={voicePickTarget(item, activeVariant, activeIsLogicalPrimary).id !== item.page.id}
          showRaw={showRaw}
          onToggleRaw={onToggleRaw}
          onEdit={() => onEditClick(activeVariant)}
          onClearApproval={
            verdict === "approved"
              ? () => onClearApproval(activeVariant)
              : undefined
          }
        />
      }
    />
  );
  // A page with no voice (the title reads "Ukategorisert"): which voice it is
  // comes before any verdict, so the button sits right above them. The voice
  // is the page's, so it shows on every version; not on an ignored page, which
  // is out of the set.
  const voicePrompt = isCleaned &&
    onPickVoice &&
    verdict !== "ignored" &&
    pageVoiceKey(item.page) === null && (
      <VoicePromptButton
        touch={touch ? (short ? "stacked" : "row") : undefined}
        pressed={voicePickerOpen}
        onClick={() => onPickVoice(!voicePickerOpen)}
      />
    );

  return (
    <Flex
      ref={cardRef}
      direction={short ? "row" : "column"}
      align="center"
      gap={touch ? "2" : "3"}
      style={{
        width: touch ? "100%" : "min(100%, 900px)",
        minWidth: 0,
        height: "100%",
      }}
    >
      {touch ? (
        // Not while the voice list covers the lower part of a phone: the
        // top of the page, with the part's name, gets the room. The version
        // count is on the strip's stack, next to the versions themselves
        // (sideways the strip is gone, so the panel beside the page has it).
        !short && !voicePickerOpen && banner && (
          <Flex align="center" justify="center" gap="3">
            {banner}
          </Flex>
        )
      ) : (
        // The voice's name from the page's left edge, right above the name
        // the part prints, and the verdict at the frame's right corner: the
        // same spot on every page, whatever the name's length or the page's
        // shape. (Not the page's right edge: a row as wide as an upright page
        // in a small window has no room for both.)
        <Flex
          align="start"
          justify="between"
          gap="3"
          style={{
            alignSelf: "stretch",
            minWidth: 0,
            flexShrink: 0,
            paddingLeft: titleInset ?? 0,
          }}
        >
          {title}
          {banner && (
            // As high as the name's first line, so the pill sits on that line
            // and its own height (it has a border only while there is no
            // verdict) never moves the page.
            <Flex align="center" style={{ height: TITLE_LINE_PX, flexShrink: 0 }}>
              {banner}
            </Flex>
          )}
        </Flex>
      )}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          minWidth: 0,
          width: short ? undefined : "100%",
          height: short ? "100%" : undefined,
          padding: touch ? 2 : 6,
          borderRadius: "var(--radius-4)",
          border: `${touch ? 3 : 4}px solid ${look ? look.color : "var(--accent-a6)"}`,
          background: look ? "rgba(0, 0, 0, 0.2)" : "var(--accent-a3)",
          boxSizing: "border-box",
          transition: "border-color 160ms ease, background 160ms ease",
        }}
      >
        <div
          ref={pageBoxRef}
          style={{
            width: "100%",
            height: "100%",
            background: BLANK_THUMB_BG,
            borderRadius: "var(--radius-2)",
            overflow: "hidden",
            // An ignored page is not part of the set: shown faded.
            opacity: verdict === "ignored" ? 0.45 : 1,
            transition: "opacity 160ms ease",
          }}
        >
          <PageGestureStage
            targets={swipeTargets}
            resetKey={activeVariant.id}
            onZoomed={() => setZoomed(true)}
            onTap={({ clientX, clientY, touch: finger }) => {
              // The drawn page's box on screen, so a zoomed page fits too.
              const sheet = imgRef.current?.getBoundingClientRect();
              if (!gather || !sheet?.width || !sheet.height) return;
              const line = tappedLine(
                gather.lines.map((l) => l.box),
                {
                  x: (clientX - sheet.left) / sheet.width,
                  y: (clientY - sheet.top) / sheet.height,
                },
                sheet.width / sheet.height,
                finger ? FINGER_REACH_PX / sheet.height : 0,
              );
              if (line !== null) gather.toggleLine(line);
            }}
          >
            <PageImage
              sources={imageSources}
              alt={activeVariant.name}
              sharpest={zoomed}
              imgRef={imgRef}
              onLoaded={readPageEdge}
              nameMark={nameMark}
              overlay={
                gather && gather.lines.length > 0 ? (
                  <TextGatherMarks lines={gather.lines} picks={gather.picks} />
                ) : null
              }
            />
          </PageGestureStage>
        </div>
      </div>

      {touchStrip}

      {short ? (
        <Flex
          direction="column"
          align="stretch"
          gap="1"
          style={{ width: 200, flexShrink: 0, alignSelf: "center" }}
        >
          <Flex direction="column" align="center" gap="1">
            {banner}
            {versionLine}
          </Flex>
          {voicePrompt}
          {reviewBar}
        </Flex>
      ) : touch ? (
        <Flex
          direction="column"
          align="center"
          gap="1"
          style={{ width: "100%", flexShrink: 0 }}
        >
          {voicePrompt}
          {reviewBar}
        </Flex>
      ) : (
        isCleaned && (
          <Flex direction="column" align="center" gap="2">
            {versionLine}
            {voicePrompt}
            {reviewBar}
          </Flex>
        )
      )}

      <OcrSheet
        open={ocrOpen}
        onClose={() => setOcrOpen(false)}
        ocrText={activeVariant.extract?.ocrText ?? activeVariant.ocrText}
      />
    </Flex>
  );
}

// ── Lightbox ─────────────────────────────────────────────────────────────────

/** Keys typed into a field, a menu, a dialog on top ("Ny stemme") or the
 *  voice list beside the page are not shortcuts: Enter on a voice there must
 *  not approve the page behind. */
function isShortcutBlocked(e: KeyboardEvent): boolean {
  if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return true;
  const el = e.target instanceof HTMLElement ? e.target : null;
  if (!el) return false;
  return (
    el.isContentEditable ||
    el.tagName === "INPUT" ||
    el.tagName === "TEXTAREA" ||
    el.tagName === "SELECT" ||
    el.closest('[role="menu"]') !== null ||
    el.closest('[role="dialog"]') !== null ||
    el.closest('[role="alertdialog"]') !== null ||
    el.closest("[data-voice-picker]") !== null ||
    // Its buttons take Enter themselves.
    el.closest("[data-voice-name-editor]") !== null
  );
}

const headerPill: React.CSSProperties = {
  background: "rgba(0, 0, 0, 0.55)",
  backdropFilter: "blur(8px)",
  WebkitBackdropFilter: "blur(8px)",
  border: "1px solid rgba(255, 255, 255, 0.2)",
  borderRadius: "var(--radius-2)",
  color: "white",
  padding: "0 14px",
  fontSize: 13,
  lineHeight: 1,
  display: "flex",
  alignItems: "center",
  gap: 8,
};

/** The tick for the page on screen, and what is ticked so far. */
function SelectControls({
  selection,
  pageId,
  touch,
}: {
  selection: LightboxSelection;
  pageId: string;
  touch: boolean;
}) {
  const height = touch ? 44 : 36;
  const checked = selection.isSelected(pageId);
  return (
    <>
      {selection.count > 0 && !touch && (
        <Text size="1" style={{ color: "rgba(255, 255, 255, 0.75)" }} aria-live="polite">
          {selectedCountText(selection.count)}
        </Text>
      )}
      {selection.count > 0 && selection.onMoveSelected && (
        <button
          type="button"
          onClick={selection.onMoveSelected}
          style={{ ...headerPill, height, cursor: "pointer" }}
        >
          {/* A phone has no room for the count beside it. */}
          {touch ? `Legg i sett (${selection.count})` : "Legg i notesett…"}
        </button>
      )}
      <Text
        as="label"
        style={{
          ...headerPill,
          height,
          cursor: "pointer",
          background: checked ? "var(--accent-9)" : headerPill.background,
          borderColor: checked ? "var(--accent-9)" : "rgba(255, 255, 255, 0.2)",
        }}
      >
        <Checkbox
          size="2"
          checked={checked}
          onCheckedChange={() => selection.toggle(pageId)}
          aria-label="Velg siden"
          aria-keyshortcuts="Space"
        />
        {!touch && (checked ? "Valgt" : "Velg")}
        {!touch && <Kbd>{SELECT_KEY_LABEL}</Kbd>}
      </Text>
    </>
  );
}

/** What stands beside the page: on the right, or a sheet on a phone held
 *  upright. Light, like the app's dialogs: this lightbox's own Theme is dark. */
function SidePanel({
  atSide,
  short,
  height,
  maxHeight,
  children,
}: {
  atSide: boolean;
  short: boolean;
  /** Of the sheet. */
  height?: string;
  maxHeight?: string;
  children: React.ReactNode;
}) {
  return (
    <Theme
      asChild
      accentColor="bronze"
      grayColor="sand"
      radius="small"
      panelBackground="translucent"
      appearance="light"
      hasBackground={false}
    >
      <aside
        className="voice-panel"
        style={{
          background: "var(--color-panel-solid)",
          color: "var(--gray-12)",
          boxSizing: "border-box",
          ...(atSide
            ? {
                flexShrink: 0,
                width: short ? 300 : 370,
                maxWidth: "50%",
                height: "100%",
                padding: short ? "var(--space-3)" : "var(--space-5)",
                boxShadow: "-12px 0 40px rgba(0, 0, 0, 0.35)",
                animation: "voice-panel-side 180ms ease-out",
              }
            : {
                position: "absolute" as const,
                left: 0,
                right: 0,
                bottom: 0,
                height,
                maxHeight,
                overflowY: maxHeight ? ("auto" as const) : undefined,
                padding:
                  "var(--space-4) var(--space-4) calc(var(--space-3) + env(safe-area-inset-bottom))",
                borderRadius: "22px 22px 0 0",
                boxShadow: "0 -12px 40px rgba(0, 0, 0, 0.4)",
                animation: "voice-panel-sheet 200ms ease-out",
              }),
        }}
      >
        {children}
      </aside>
    </Theme>
  );
}

/** "‹" / "›" beside the page. */
function SideArrow({
  direction,
  disabled,
  onClick,
}: {
  direction: "prev" | "next";
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={direction === "prev" ? "Forrige side" : "Neste side"}
      aria-keyshortcuts={direction === "prev" ? "ArrowLeft A" : "ArrowRight D"}
      style={{
        flexShrink: 0,
        alignSelf: "center",
        width: 44,
        height: 88,
        borderRadius: "var(--radius-3)",
        border: "1px solid rgba(255, 255, 255, 0.2)",
        background: "rgba(0, 0, 0, 0.45)",
        color: "white",
        fontSize: 32,
        lineHeight: 1,
        cursor: disabled ? "default" : "pointer",
        opacity: disabled ? 0.2 : 0.85,
      }}
    >
      {direction === "prev" ? "‹" : "›"}
    </button>
  );
}

export function Lightbox({
  pages,
  index,
  onClose,
  onNavigate,
  noteSetId,
  coverFileId,
  onPipelineRestart,
  onMovePage,
  onMovePageToStaging,
  selection,
  voicePicker,
  getVoiceHeading,
  getVoiceRename,
}: {
  pages: PageEntry[];
  index: number;
  onClose: () => void;
  onNavigate: (index: number) => void;
  noteSetId?: string;
  coverFileId?: string | null;
  onPipelineRestart?: () => void;
  /** "Flytt til annet notesett…" in the page menu. The host's set picker
   *  opens over the lightbox, which stays open: the page leaves the host's
   *  list after the pick, and the next one takes its place
   *  (use-lightbox-focus.ts). */
  onMovePage?: (pageId: string) => void;
  /** A tick for the page on screen, the same tick as on the host's grid
   *  (lightbox-selection.ts). The staging area passes it; a set's page does
   *  not, and has no tick here. X or Space ticks too. */
  selection?: LightboxSelection;
  /** "Flytt til usorterte" in the page menu, under the item above: the page
   *  (and its other versions) goes to the staging area, as the bar's
   *  "Flytt til usorterte" does for ticked pages. Only on a set's page; the
   *  staging area's own lightbox leaves it out. The lightbox stays open on
   *  the next page. */
  onMovePageToStaging?: (pageId: string) => void;
  /** "Velg stemme" above the verdicts of a page with no voice, and "Flytt til
   *  annen stemme…" in the page menu (docs/use-cases.md, UC-6). The list of
   *  voices stands beside the page, which stays in full view: a panel on the
   *  right on a big screen, a sheet over the lower part on a phone. The host
   *  (`useVoiceList`: the voice table and the gallery) holds whether it is open and renders the list for the
   *  page on screen; it gets the version that carries the voice, whichever
   *  version is shown. The list follows the reviewer from page to page. */
  voicePicker?: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    /** The page sits in a voice row: the menu then says "Flytt til annen
     *  stemme…", the same question the list answers with "Her nå". */
    hasVoice: (page: PageEntry) => boolean;
    render: (page: PageEntry) => React.ReactNode;
  };
  /** Host-supplied voice heading per page. The categorised view passes the
   *  same heading it renders on its voice cards (cleaned overview text like
   *  "Baritone (T.C.)", with an instrument list as `detail`) so the lightbox
   *  title and carousel match the page behind it. Without it the lightbox
   *  synthesises the label from the instrument's name/key/voice. */
  getVoiceHeading?: (page: PageEntry) => VoiceHeadingParts | null;
  /** "Gi stemmen nytt navn" for the page's voice: the ✎ in the title. */
  getVoiceRename?: (page: PageEntry) => VoiceRename | null;
}) {
  const router = useRouter();
  const { touch, short, arrows } = useLightboxLayout();
  // Where the page's left edge is, for the title above it (PageCard reads it).
  const [titleInset, setTitleInset] = useState<number | null>(null);
  const handleTitleInset = useCallback(
    (reading: { inset: number; loaded: boolean }) =>
      setTitleInset((current) => nextPageEdgeInset(current, reading)),
    [],
  );
  const getVoiceLabel = getVoiceHeading
    ? (page: PageEntry) => getVoiceHeading(page)?.name ?? null
    : undefined;

  // A page ignored here leaves the staging area's list, but the reviewer stays
  // on it to see the verdict land. (A set's list keeps its ignored pages.)
  // `held` keeps it in view, at the place it had, until they move on.
  const [held, setHeld] = useState<{ page: PageEntry; at: number } | null>(
    null,
  );
  const heldIsGone =
    held !== null && !pages.some((p) => p.id === held.page.id);
  const viewPages = useMemo(
    () =>
      held && heldIsGone
        ? [...pages.slice(0, held.at), held.page, ...pages.slice(held.at)]
        : pages,
    [pages, held, heldIsGone],
  );
  const viewIndex = held && heldIsGone ? held.at : index;
  // Navigation is in view positions; the host only knows its own list.
  const navigate = useCallback(
    (viewIdx: number) => {
      if (held && heldIsGone) {
        setHeld(null);
        if (viewIdx === held.at) return;
        onNavigate(viewIdx < held.at ? viewIdx : viewIdx - 1);
        return;
      }
      setHeld(null);
      onNavigate(viewIdx);
    },
    [held, heldIsGone, onNavigate],
  );
  // Included again: the host has the page back, so point the host at it.
  useEffect(() => {
    if (!held || heldIsGone) return;
    const at = pages.findIndex((p) => p.id === held.page.id);
    if (at >= 0 && at !== index) onNavigate(at);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [held, heldIsGone]);

  const items = useMemo(() => buildRenderedItems(viewPages), [viewPages]);
  const focusedPage = viewPages[viewIndex];
  const focusedGroupId =
    focusedPage?.duplicateOfId ?? focusedPage?.id ?? null;
  const focusedItemIdx = items.findIndex(
    (it) => it.groupId === focusedGroupId,
  );
  const focusedItem = focusedItemIdx >= 0 ? items[focusedItemIdx] : null;
  // Left and right go to the thumbnails shown beside this one.
  const prevPageIdx = stripNeighborPageIndex(items, focusedItemIdx, -1);
  const nextPageIdx = stripNeighborPageIndex(items, focusedItemIdx, 1);
  const voiceSlice = useMemo(
    () => buildActiveVoiceSlice(items, focusedItemIdx),
    [items, focusedItemIdx],
  );

  const [showRaw, setShowRaw] = useState(false);
  const [editingVariant, setEditingVariant] = useState<PageEntry | null>(
    null,
  );
  const [variantIdxByGroup, setVariantIdxByGroup] = useState<
    Map<string, number>
  >(new Map());

  // The versions picked for use here, keyed by group id (= server primary
  // id), shown until a server render has them (version-picks.ts). Each is
  // saved as it is picked, like a verdict (see `saveBehind`).
  const [pendingPrimaryByGroup, setPendingPrimaryByGroup] =
    useState<VersionPicks>(new Map());
  /** Versions taken out of use here. The server dropped their verdict then. */
  const putAsideRef = useRef<Set<string>>(new Set());

  // Page review (lib/page-verdict.ts). A verdict shows the moment its key is
  // pressed; the entry goes once the server's copy of the page agrees.
  const [verdictOverrides, setVerdictOverrides] = useState<
    Map<string, PageVerdict | null>
  >(new Map());
  const [verdictError, setVerdictError] = useState<string | null>(null);
  // Verdicts and version picks go through the tab's save queue
  // (save-queue.ts). On the set's page they stay between the queue and this
  // lightbox while it is open: a render of the page behind per Enter used up
  // the web vCPU. Closing lets go of them, and the page behind shows them at
  // once and is refreshed once, after the last is in. Storybook has no queue:
  // the save runs at once and nothing is behind.
  const lightboxSaves = useLightboxSaves();
  useEffect(() => lightboxSaves?.hold(), [lightboxSaves]);
  const openRef = useRef(false);
  useEffect(() => {
    openRef.current = true;
    return () => {
      openRef.current = false;
    };
  }, []);
  /** Save what was decided here. A failure while the lightbox is open is said
   *  here, after `undo`; after that by the queue. */
  const saveBehind = useCallback(
    (
      change: LightboxChange,
      failText: string,
      run: () => Promise<unknown>,
      undo: () => void,
    ) => {
      const onFailed = (message: string) => {
        if (!openRef.current) return false;
        undo();
        setVerdictError(message);
        return true;
      };
      if (lightboxSaves) lightboxSaves.save({ change, failText, run, onFailed });
      else run().catch((err: unknown) => onFailed(errorMessage(err, failText)));
    },
    [lightboxSaves],
  );
  const verdictOf = useCallback(
    (page: PageEntry): PageVerdict | null =>
      verdictOverrides.has(page.id)
        ? (verdictOverrides.get(page.id) ?? null)
        : pageVerdict(page),
    [verdictOverrides],
  );
  useEffect(() => {
    const byId = new Map<string, PageEntry>();
    for (const p of viewPages) {
      byId.set(p.id, p);
      for (const d of p.duplicates ?? []) byId.set(d.id, d);
    }
    setVerdictOverrides((prev) => {
      let next: Map<string, PageVerdict | null> | null = null;
      for (const [id, v] of prev) {
        const page = byId.get(id);
        if (!page || pageVerdict(page) === v) {
          next ??= new Map(prev);
          next.delete(id);
        }
      }
      return next ?? prev;
    });
    setPendingPrimaryByGroup((prev) => prunePicks(prev, viewPages));
  }, [viewPages]);

  // Image edits (crop/rotate). The editor closes once the browser has drawn
  // the edit, and the edited image shows from that drawing while it uploads
  // and the server stores it (or makes it itself, lib/image-edit-save.ts).
  // The entry goes once the server's copy of the page is newer than the one
  // that was edited.
  const [editedImages, setEditedImages] = useState<EditedImages>(
    NO_EDITED_IMAGES,
  );
  const editedImagesRef = useRef(editedImages);
  editedImagesRef.current = editedImages;
  // Every page edited while this lightbox is open. The page's OCR is from the
  // image before the edit until the server has read the new one, and nothing
  // here says when that is, so the mark on its printed name stays off.
  const [editedHere, setEditedHere] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  /** Ends a page's local drawing. With `only`, just that edit's entry. */
  const dropEditedImage = useCallback((id: string, only?: EditedImage) => {
    const entry = editedImagesRef.current.get(id);
    if (!entry || (only && entry !== only)) return;
    if (entry.url) URL.revokeObjectURL(entry.url);
    setEditedImages((prev) => {
      if (prev.get(id) !== entry) return prev;
      const next = new Map(prev);
      next.delete(id);
      return next;
    });
  }, []);
  useEffect(() => {
    for (const p of viewPages) {
      for (const page of [p, ...(p.duplicates ?? [])]) {
        const entry = editedImages.get(page.id);
        if (entry && page.updatedAt !== entry.base) dropEditedImage(page.id);
      }
    }
  }, [viewPages, editedImages, dropEditedImage]);
  // The drawings are freed when the lightbox closes.
  useEffect(
    () => () => {
      for (const { url } of editedImagesRef.current.values()) {
        if (url) URL.revokeObjectURL(url);
      }
    },
    [],
  );
  const saveImageEdit = useCallback(
    (page: PageEntry, edit: ImageEdit, rendered: RenderedEdit | RenderFailure) => {
      setVerdictError(null);
      // The drawing that is uploaded is also what shows until the stored
      // copy is in.
      const localUrl =
        typeof rendered === "string" ? null : URL.createObjectURL(rendered.cleaned);
      // Kept also with no drawing: the entry is what stops a second edit of
      // the page before this one is stored.
      const entry: EditedImage = { url: localUrl, base: page.updatedAt };
      setEditedImages((prev) => new Map(prev).set(page.id, entry));
      setEditedHere((prev) => new Set(prev).add(page.id));
      saveEdit(
        page.id,
        edit,
        rendered,
        { store: storeImageEdit, apply: applyImageEdit },
        page.updatedAt,
      )
        .then(() => {
          // Pull the new updatedAt, so the stored image takes over. The set is
          // not re-analysed here: its page offers that (lib/image-edits.ts).
          router.refresh();
          // In case no newer copy of the page ever comes (the action stored
          // nothing), so the page is not left showing the drawing.
          window.setTimeout(
            () => dropEditedImage(page.id, entry),
            EDITED_IMAGE_MAX_WAIT_MS,
          );
        })
        .catch((err: unknown) => {
          dropEditedImage(page.id, entry);
          setVerdictError(errorMessage(err, "Kunne ikke lagre bildet"));
        });
    },
    [router, dropEditedImage],
  );

  /** The page and version on screen, for when the data changes under them. */
  const shownVersionRef = useRef<{ pageId: string; versionId: string } | null>(
    null,
  );
  // Sync the focused group's variant index to the focused page, so
  // navigating to a duplicate child of a group lands on that child's image.
  // Other groups keep whatever variant the user has scrolled them to.
  // Exception: when the focused page is the server primary, prefer the
  // logical primary so a pending swap stays visible on return.
  useEffect(() => {
    if (!focusedItem || !focusedPage) return;
    const variants = itemVersions(focusedItem);
    const targetId = versionOnScreen(
      focusedItem,
      focusedPage,
      shownVersionRef.current,
      usedVersion(
        focusedItem,
        pendingPrimaryByGroup.get(focusedItem.groupId),
        verdictOf,
      ).id,
    );
    const idx = variants.findIndex((v) => v.id === targetId);
    setVariantIdxByGroup((prev) => {
      const existing = prev.get(focusedItem.groupId);
      const want = Math.max(0, idx);
      if (existing === want) return prev;
      const next = new Map(prev);
      next.set(focusedItem.groupId, want);
      return next;
    });
    // The group's id changes under an open page when a render brings the
    // version picked for it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewIndex, focusedItem?.groupId]);

  useEffect(() => {
    setEditingVariant(null);
    setVerdictError(null);
  }, [viewIndex]);

  // Proximity loading: warm the big image of every other page, nearest
  // first, so the next page is a cache hit. The page on screen loads on its
  // own and is left out so it never waits behind a preload.
  const preloadImages = useMemo(() => {
    // An older PDF original can require a page render. Only request the
    // original being viewed instead of prefetching an entire source PDF.
    if (showRaw) return []
    return rippleOrder(items.length, focusedItemIdx)
      .map((i) => items[i])
      .filter((it) => it.groupId !== focusedItem?.groupId)
      .map((it) => {
        const variants = itemVersions(it);
        const idx = Math.min(
          Math.max(variantIdxByGroup.get(it.groupId) ?? 0, 0),
          variants.length - 1,
        );
        return pageImageSources(variants[idx], showRaw, editedImages);
      })
      .filter((image) => image.src !== "")
      // Full-size images on a phone, often on mobile data: only the pages
      // around this one, not the whole set. Moving on warms the next ones.
      .slice(0, touch ? TOUCH_PRELOAD_PAGES : undefined);
  }, [items, focusedItemIdx, focusedItem?.groupId, variantIdxByGroup, showRaw, editedImages, touch]);
  useProximityPreload(preloadImages);

  const focusedVariants = focusedItem ? itemVersions(focusedItem) : [];
  const focusedVariantIdx = focusedItem
    ? Math.min(
        Math.max(variantIdxByGroup.get(focusedItem.groupId) ?? 0, 0),
        focusedVariants.length - 1,
      )
    : 0;
  const focusedActiveVariant = focusedItem
    ? focusedVariants[focusedVariantIdx]
    : null;
  // After the sync above has read what the last render showed.
  useEffect(() => {
    shownVersionRef.current =
      focusedPage && focusedActiveVariant
        ? { pageId: focusedPage.id, versionId: focusedActiveVariant.id }
        : null;
  }, [focusedPage, focusedActiveVariant]);

  // groupId is always the server primary's id (duplicates' duplicateOfId
  // points at the primary). For the focused group, look up the logical
  // primary the way PageCard does so keyboard "queue swap" stays in sync.
  const focusedServerPrimaryId = focusedItem
    ? focusedVariants.find((v) => !v.duplicateOfId)?.id ?? focusedItem.groupId
    : null;
  const focusedLogicalPrimaryId = focusedItem
    ? usedVersion(
        focusedItem,
        pendingPrimaryByGroup.get(focusedItem.groupId),
        verdictOf,
      ).id
    : null;
  const focusedActiveIsLogicalPrimary =
    focusedActiveVariant?.id === focusedLogicalPrimaryId;

  /** Make `variant` the version the set uses: shown and saved at once. */
  const chooseVersion = useCallback(
    (variant: PageEntry, groupId: string) => {
      const pick = pickVersion(pendingPrimaryByGroup, groupId, variant.id);
      if (!pick) return;
      setVerdictError(null);
      setPendingPrimaryByGroup(pick.picks);
      const failText = "Kunne ikke bytte versjon.";
      const undo = () =>
        setPendingPrimaryByGroup((prev) => undoPick(prev, groupId, pick));
      saveBehind(
        { kind: "version", keep: pick.keep, demote: pick.demote },
        failText,
        () => swapDuplicatePrimary(pick.keep, pick.demote),
        undo,
      );
      // Back to a version that was put aside a moment ago: it still shows the
      // verdict it had, which the server took away with its place.
      const shown = verdictOf(variant);
      if (
        noteSetId &&
        putAsideRef.current.has(variant.id) &&
        (shown === "approved" || shown === "rescan")
      ) {
        saveBehind(
          { kind: "verdicts", verdicts: [[variant.id, shown]] },
          failText,
          () => setPageVerdict(noteSetId, variant.id, shown),
          undo,
        );
      }
      putAsideRef.current.add(pick.demote);
    },
    [pendingPrimaryByGroup, verdictOf, noteSetId, saveBehind],
  );

  // A verdict never moves the lightbox: the reviewer sees it land on the page
  // and moves on by hand (docs/use-cases.md, *Page review*). When it was the
  // last page without one, a pill says so for a moment. This holds the pill's
  // key: asked for at every verdict, and dropped at once while a page is left.
  const [doneToast, setDoneToast] = useState<number | null>(null);
  /** Each page's verdict, on the version the set uses. */
  const pageVerdicts = items.map((it) => {
    const used = usedVersion(
      it,
      pendingPrimaryByGroup.get(it.groupId),
      verdictOf,
    );
    return used.cleanStatus !== "done"
      ? ("not-ready" as const)
      : versionVerdict(verdictOf(used), verdictOf(it.page), true);
  });
  const pageLeft = doneToast !== null && !reviewDone(pageVerdicts);
  const progress = reviewProgress(pageVerdicts);
  useEffect(() => {
    if (pageLeft) setDoneToast(null);
  }, [pageLeft]);
  /** A verdict was given (or taken back, with null) by a key or button. */
  const afterVerdictKey = useCallback((verdict: PageVerdict | null) => {
    setDoneToast(verdict === null ? null : Date.now());
  }, []);

  /** Give `variant` its verdict (null clears it): shown at once, saved in
   *  the background, put back if the save fails. `useInstead` is the version
   *  to use if this one is ignored and was the one the set uses. */
  const applyVerdict = useCallback(
    (
      variant: PageEntry,
      verdict: PageVerdict | null,
      useInstead?: string,
      /** The page's other versions, when this verdict takes theirs away. */
      others: PageEntry[] = [],
    ) => {
      const before = verdictOf(variant);
      // A page has one approved version (and a rescan mark is on the whole
      // page): the other versions lose their approval, and with an approval
      // their rescan mark, as the server does (lib/page-review.ts).
      const dropped = others
        .map((v) => [v.id, verdictOf(v)] as const)
        .filter(
          ([, v]) =>
            v === "approved" || (verdict === "approved" && v === "rescan"),
        );
      if (before === verdict && dropped.length === 0) return;
      setVerdictError(null);
      setVerdictOverrides((prev) => {
        const next = new Map(prev).set(variant.id, verdict);
        for (const [id] of dropped) next.set(id, null);
        return next;
      });
      if (!noteSetId && verdict === "ignored" && variant.id === focusedPage?.id) {
        setHeld({ page: withPageVerdict(variant, "ignored"), at: viewIndex });
      }
      saveBehind(
        {
          kind: "verdicts",
          verdicts: [
            [variant.id, verdict],
            ...dropped.map(([id]) => [id, null] as const),
          ],
          useInstead,
        },
        "Kunne ikke lagre vurderingen.",
        // Outside a set (the staging area) only ignoring exists.
        () =>
          noteSetId
            ? setPageVerdict(noteSetId, variant.id, verdict, useInstead)
            : verdict === "ignored"
              ? ignoreFile(variant.id)
              : unignoreFile(variant.id),
        () =>
          setVerdictOverrides((prev) => {
            const next = new Map(prev).set(variant.id, before);
            for (const [id, v] of dropped) next.set(id, v);
            return next;
          }),
      );
    },
    [verdictOf, focusedPage?.id, viewIndex, noteSetId, saveBehind],
  );

  /** Enter, N and I (and the buttons under the page); the rule is
   *  `nextVerdict` in lib/page-verdict.ts. */
  const handleVerdictKey = useCallback(
    (key: VerdictKey, variant: PageEntry) => {
      if (!focusedItem) return;
      // N marks the page, not one scan of it: on any version it goes to the
      // version the set uses (versionVerdict in lib/page-verdict.ts), and it
      // drops a pending "use this version", since none of them will do.
      if (key === "rescan") {
        const primary = focusedItem.page;
        const next = nextVerdict(key, verdictOf(primary), {
          inSet: noteSetId != null,
        });
        if (next === undefined) return;
        if (next === "rescan") {
          chooseVersion(primary, focusedItem.groupId);
        }
        applyVerdict(
          primary,
          next,
          undefined,
          next === "rescan"
            ? focusedVariants.filter((v) => v.id !== primary.id)
            : [],
        );
        afterVerdictKey(next);
        return;
      }
      // An approval counts only on the version in use: left on another
      // version it reads as no verdict, so Enter there approves it.
      const own = verdictOf(variant);
      const current =
        own === "approved" && variant.id !== focusedLogicalPrimaryId
          ? null
          : own;
      const next = nextVerdict(key, current, {
        inSet: noteSetId != null,
      });
      // Enter on an older version also makes it the one the set uses, and
      // Enter again takes that back with the approval.
      if (
        key === "approve" &&
        noteSetId &&
        focusedItem.variants.some((v) => v.id === variant.id)
      ) {
        if (next === "approved") {
          chooseVersion(variant, focusedItem.groupId);
        } else if (
          pendingPrimaryByGroup.get(focusedItem.groupId) === variant.id
        ) {
          chooseVersion(focusedItem.page, focusedItem.groupId);
        }
      }
      if (next === undefined) return;
      // I takes this one version out, never the page: a "use this version" on
      // it goes, and the page falls to the version picked or the next one.
      let useInstead: string | undefined;
      if (next === "ignored") {
        const pending = pendingPrimaryByGroup.get(focusedItem.groupId);
        if (pending === variant.id) {
          chooseVersion(focusedItem.page, focusedItem.groupId);
        }
        useInstead =
          pending && pending !== variant.id
            ? pending
            : focusedVariants.find(
                (v) => v.id !== variant.id && verdictOf(v) !== "ignored",
              )?.id;
      }
      applyVerdict(
        variant,
        next,
        useInstead,
        next === "approved"
          ? focusedVariants.filter((v) => v.id !== variant.id)
          : [],
      );
      afterVerdictKey(next);
    },
    [
      focusedItem,
      focusedVariants,
      focusedLogicalPrimaryId,
      verdictOf,
      noteSetId,
      chooseVersion,
      pendingPrimaryByGroup,
      applyVerdict,
      afterVerdictKey,
    ],
  );

  const saves = useBackgroundSavesContext();
  // "Vis som egen side": on the set's page the version shows as a page of
  // its own at once and is saved behind.
  const handleUnlink = useCallback(async (dupId: string) => {
    if (saves) {
      saves.save({ failText: "Kunne ikke skille ut versjonen.", patch: unlinkPage(dupId), run: () => unlinkDuplicate(dupId) });
      return;
    }
    await unlinkDuplicate(dupId);
  }, [saves]);

  const handleClose = useCallback(() => {
    // Verdicts and version picks are saved already, or on their way: the
    // queue shows them on the page behind once this unmounts (`hold`).
    putAsideRef.current = new Set();
    setPendingPrimaryByGroup(new Map());
    onClose();
  }, [onClose]);

  // The voice list beside the page, for the handlers below. The host builds
  // the `voicePicker` object anew on every render, so they read the flag and
  // reach the callback through a ref.
  const voiceListOpen = voicePicker?.open === true;
  const closeVoiceList = useRef(() => {});
  closeVoiceList.current = () => voicePicker?.onOpenChange(false);

  // Tapping a line of text to gather pages. Only on the image OCR read, as for
  // the arrowhead in PageCard, and not while a voice is being chosen.
  const gatherable =
    focusedActiveVariant?.cleanStatus === "done" &&
    !showRaw &&
    !voiceListOpen &&
    !editingVariant &&
    !editedImages.has(focusedActiveVariant.id) &&
    !editedHere.has(focusedActiveVariant.id);
  const gather = useTextGather(
    gatherable ? focusedActiveVariant.id : null,
    handleClose,
  );
  const gatherOpen = gather.picks.length > 0;
  const closeGather = gather.close;
  /** A panel beside the page: it takes the letters and the first Escape. */
  const panelOpen = voiceListOpen || gatherOpen;

  // The back gesture and button step out of the editor, then close the lightbox.
  useBackCloses(() => {
    if (editingVariant) {
      setEditingVariant(null);
      return false;
    }
    // The voice list is a step inside the view too.
    if (voiceListOpen) {
      closeVoiceList.current();
      return false;
    }
    if (gatherOpen) {
      closeGather();
      return false;
    }
    handleClose();
    return true;
  });

  const setFocusedVariantIdx = useCallback(
    (idx: number) => {
      if (!focusedItem) return;
      setVariantIdxByGroup((prev) => {
        const next = new Map(prev);
        next.set(focusedItem.groupId, idx);
        return next;
      });
    },
    [focusedItem],
  );

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        // Taken by a field inside (the voice name).
        if (e.defaultPrevented) return;
        if (editingVariant) {
          setEditingVariant(null);
        } else if (voiceListOpen) {
          closeVoiceList.current();
        } else if (gatherOpen) {
          closeGather();
        } else {
          handleClose();
        }
        return;
      }
      if (editingVariant || isShortcutBlocked(e)) return;

      if (selection && isSelectKey(e)) {
        if (panelOpen) return;
        // Space would also press the focused button, or scroll.
        e.preventDefault();
        if (e.repeat) return;
        if (focusedPage) selection.toggle(focusedPage.id);
        return;
      }

      const verdictKey: VerdictKey | null =
        e.key === "Enter"
          ? "approve"
          : e.key.toLowerCase() === "n"
            ? "rescan"
            : e.key.toLowerCase() === "i"
              ? "ignore"
              : null;
      if (verdictKey) {
        // No verdicts while the voice list is open, wherever the focus is: the
        // person is choosing a voice, and a letter meant for the list's search
        // must never mark the page ("n" for a new scan, "i" to ignore). The same
        // holds while a line of text is picked.
        if (panelOpen) return;
        // Also keeps Enter from pressing whichever button has focus.
        e.preventDefault();
        // A key held down repeats. The page stays after a verdict, so a
        // repeat would take the verdict off again, and put it back.
        if (e.repeat) return;
        if (focusedActiveVariant?.cleanStatus === "done") {
          handleVerdictKey(verdictKey, focusedActiveVariant);
        }
        return;
      }

      // The arrows, and W A S D like them. For the same reason as above the
      // letters are off while the voice list is open; the arrows still move.
      const move = keyDirection(e, { letters: !panelOpen });
      if (move === "left" && prevPageIdx !== null) {
        navigate(prevPageIdx);
      } else if (move === "right" && nextPageIdx !== null) {
        navigate(nextPageIdx);
      } else if (
        move === "down" &&
        focusedItem &&
        focusedItem.variants.length > 0 &&
        focusedVariantIdx < focusedVariants.length - 1
      ) {
        setFocusedVariantIdx(focusedVariantIdx + 1);
      } else if (
        move === "up" &&
        focusedItem &&
        focusedItem.variants.length > 0 &&
        focusedVariantIdx > 0
      ) {
        setFocusedVariantIdx(focusedVariantIdx - 1);
      }
    },
    [
      prevPageIdx,
      nextPageIdx,
      handleClose,
      navigate,
      editingVariant,
      focusedItem,
      focusedVariants.length,
      focusedVariantIdx,
      focusedActiveVariant,
      setFocusedVariantIdx,
      handleVerdictKey,
      voiceListOpen,
      gatherOpen,
      closeGather,
      panelOpen,
      selection,
      focusedPage,
    ],
  );

  useEffect(() => {
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [handleKeyDown]);

  // Make the rest of the page inert (no focus, clicks, or scroll-through) while
  // the lightbox is open. Portaling to document.body below keeps the lightbox
  // itself outside the inert subtree.
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setPortalTarget(document.body);
    const shell = document.querySelector<HTMLElement>(".page-shell");
    if (!shell) return;
    shell.inert = true;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    // No pull-to-refresh, and no pinch zooming the whole app around the viewer:
    // Safari ignores touch-action for that, so its gesture event is stopped too.
    const root = document.documentElement;
    const prevOverscroll = root.style.overscrollBehavior;
    root.style.overscrollBehavior = "none";
    const stopSafariZoom = (e: Event) => e.preventDefault();
    document.addEventListener("gesturestart", stopSafariZoom);
    return () => {
      shell.inert = false;
      document.body.style.overflow = prevOverflow;
      root.style.overscrollBehavior = prevOverscroll;
      document.removeEventListener("gesturestart", stopSafariZoom);
    };
  }, []);

  // What a swipe on the page goes to: the same pages as the arrows and the keys.
  const swipeTargets = useMemo((): SwipeTargets => {
    const shownVersion = (it: RenderedItem) => {
      const versions = itemVersions(it);
      return versions[
        Math.min(
          Math.max(variantIdxByGroup.get(it.groupId) ?? 0, 0),
          versions.length - 1,
        )
      ];
    };
    const panel = (page: PageEntry) => (
      <div style={{ width: "100%", height: "100%", background: BLANK_THUMB_BG }}>
        <PageImage sources={pageImageSources(page, showRaw, editedImages)} alt="" />
      </div>
    );
    const targets: SwipeTargets = {};
    const prevItem = items[focusedItemIdx - 1];
    if (prevPageIdx !== null && prevItem) {
      targets.prev = {
        image: panel(shownVersion(prevItem)),
        go: () => navigate(prevPageIdx),
      };
    }
    const nextItem = items[focusedItemIdx + 1];
    if (nextPageIdx !== null && nextItem) {
      targets.next = {
        image: panel(shownVersion(nextItem)),
        go: () => navigate(nextPageIdx),
      };
    }
    if (focusedItem && focusedItem.variants.length > 0) {
      const earlier = focusedVariants[focusedVariantIdx - 1];
      if (earlier) {
        targets.earlier = {
          image: panel(earlier),
          go: () => setFocusedVariantIdx(focusedVariantIdx - 1),
        };
      }
      const later = focusedVariants[focusedVariantIdx + 1];
      if (later) {
        targets.later = {
          image: panel(later),
          go: () => setFocusedVariantIdx(focusedVariantIdx + 1),
        };
      }
    }
    return targets;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    items,
    focusedItemIdx,
    prevPageIdx,
    nextPageIdx,
    focusedItem,
    focusedVariantIdx,
    variantIdxByGroup,
    showRaw,
    editedImages,
    navigate,
    setFocusedVariantIdx,
  ]);

  // Voice metadata lives on whichever file is the DB primary. A pending swap
  // hands it over only on commit, so during the session we still source the
  // voice label from the server primary regardless of which variant the user
  // has logically promoted.
  // The page that carries the voice: the server primary of a duplicate group.
  const titleCarrier =
    focusedItem && focusedActiveVariant
      ? focusedItem.variants.length > 0
        ? focusedVariants.find((v) => v.id === focusedServerPrimaryId) ??
          focusedActiveVariant
        : focusedActiveVariant
      : null;
  const titleText = (() => {
    if (!focusedItem || !titleCarrier) return "";
    const carrier = titleCarrier;
    const voiceInfo = pageVoiceKey(carrier);
    // "side 2 av 3" of the voice: only one page shows at a time. Ignored pages
    // sit in the strip but are not pages of the voice.
    const counted = voiceSlice.filter(
      (it) =>
        verdictOf(
          usedVersion(it, pendingPrimaryByGroup.get(it.groupId), verdictOf),
        ) !== "ignored",
    );
    const slicePos = counted.findIndex(
      (it) => it.groupId === focusedItem.groupId,
    );
    const pageOf =
      voiceInfo && slicePos >= 0 && counted.length > 1
        ? ` · side ${slicePos + 1} av ${counted.length}`
        : "";
    if (voiceInfo) {
      const label = getVoiceLabel?.(carrier) ?? voiceInfo.label;
      return (
        (focusedActiveIsLogicalPrimary ? label : `Duplikat av ${label}`) +
        pageOf
      );
    }
    return focusedActiveIsLogicalPrimary ? "Ukategorisert" : "Duplikat";
  })();
  // The part's instrument list, shown as a second title line.
  const titleDetail =
    titleCarrier && pageVoiceKey(titleCarrier)
      ? getVoiceHeading?.(titleCarrier)?.detail ?? null
      : null;

  const carrierRename =
    titleCarrier && pageVoiceKey(titleCarrier)
      ? getVoiceRename?.(titleCarrier) ?? null
      : null;

  if (!portalTarget) return null;

  // "Velg stemme": the host's list of voices, beside the page. The page stays
  // in full view so the reviewer reads the part's name on it while choosing.
  // Wide screens and a phone on its side get a panel on the right, which the
  // page makes room for. A phone held upright gets a sheet over the strip and
  // the buttons, and the top of the page stays above it.
  const voicePickerOpen = voiceListOpen && focusedItem != null && !editingVariant;
  const voicePanelAtSide = !touch || short;
  const voicePanel = voicePickerOpen && voicePicker && focusedItem && (
    <SidePanel atSide={voicePanelAtSide} short={short} height="min(70%, 600px)">
      {voicePicker.render(
        focusedActiveVariant
          ? voicePickTarget(focusedItem, focusedActiveVariant, focusedActiveIsLogicalPrimary)
          : focusedItem.page,
      )}
    </SidePanel>
  );
  // "Hent sider med samme tekst", in the same place. Its sheet is only as high
  // as it needs, so more lines can be tapped on the page above it.
  const gatherPanel = gatherOpen && gatherable && (
    <SidePanel atSide={voicePanelAtSide} short={short} maxHeight="60%">
      <TextGatherPanel gather={gather} touch={touch} />
    </SidePanel>
  );

  const title = (
    <LightboxTitle
      key={titleCarrier ? pageVoiceKey(titleCarrier)?.key : undefined}
      text={titleText}
      detail={titleDetail}
      rename={carrierRename}
      compact={touch}
    />
  );

  const strip = (
    <VoiceCarousel
      pages={viewPages}
      index={viewIndex}
      onNavigate={navigate}
      variants={
        focusedItem && focusedItem.variants.length > 0 ? focusedVariants : []
      }
      activeVariantIdx={focusedVariantIdx}
      onVariantChange={setFocusedVariantIdx}
      logicalPrimaryByGroup={pendingPrimaryByGroup}
      getVoiceLabel={getVoiceLabel}
      verdictOf={verdictOf}
      isSelected={selection?.isSelected}
    />
  );

  return createPortal(
    <EditedImagesContext.Provider value={editedImages}>
    <Theme
      accentColor="bronze"
      grayColor="sand"
      radius="small"
      panelBackground="translucent"
      appearance="dark"
      hasBackground={false}
    >
      <div
        onClick={handleClose}
        style={{
          position: "fixed",
          inset: 0,
          // No z-index, on purpose. This portal comes after the app in the
          // body, and the app's root Theme is its own stacking context, so the
          // lightbox covers the page as it is. A dialog or menu opened from
          // here ("Ny stemme" and its section list, the page menu) is added
          // to the body later still, so it lands on top. With a z-index here
          // they would open behind the page view, since Radix gives them none.
          touchAction: "pan-x pan-y",
          overscrollBehavior: "none",
          WebkitTouchCallout: touch ? "none" : undefined,
          background:
            "radial-gradient(ellipse at center, rgba(32, 22, 14, 0.94) 0%, rgba(18, 12, 8, 0.97) 100%)",
          backdropFilter: "blur(2px)",
          WebkitBackdropFilter: "blur(2px)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {editingVariant ? (
          <Flex
            direction="column"
            onClick={(e) => e.stopPropagation()}
            style={{ width: "100%", height: "100%" }}
          >
            <ImageEditor
              imageUrl={editableImageUrl(editingVariant.id, editingVariant.updatedAt)}
              onCancel={() => setEditingVariant(null)}
              onSave={(edit, rendered) => {
                saveImageEdit(editingVariant, edit, rendered);
                setEditingVariant(null);
              }}
            />
          </Flex>
        ) : (
          <Flex
            onClick={(e) => e.stopPropagation()}
            style={{ position: "relative", width: "100%", height: "100%" }}
          >
          {noteSetId && progress.total > 0 && (
            <ReviewProgressStrip
              approved={progress.approved}
              rescan={progress.rescan}
              total={progress.total}
            />
          )}
          <Flex
            direction="column"
            style={{
              flex: 1,
              minWidth: 0,
              height: "100%",
              padding: touch ? "var(--space-2)" : "var(--space-4)",
              gap: touch ? "var(--space-2)" : "var(--space-4)",
            }}
          >
            {/* ── Header: the close button at top-right. On touch the title
                 too, on the left; a big screen has it above the page. ── */}
            <Flex
              align="center"
              justify={touch ? "between" : "end"}
              style={{
                minHeight: touch ? 44 : 36,
                gap: "var(--space-3)",
                flexShrink: 0,
                // The voice name editor can be tall, and this screen has no scroll.
                ...(touch ? { maxHeight: "70%", overflowY: "auto" as const } : {}),
              }}
            >
              {touch && title}
              <Flex justify="end" align="center" gap="2" wrap="wrap" style={{ flexShrink: 0 }}>
                {selection && focusedPage && (
                  <SelectControls
                    selection={selection}
                    pageId={focusedPage.id}
                    touch={touch}
                  />
                )}
                <button
                  onClick={handleClose}
                  style={{
                    background: "rgba(0, 0, 0, 0.55)",
                    backdropFilter: "blur(8px)",
                    WebkitBackdropFilter: "blur(8px)",
                    border: "1px solid rgba(255, 255, 255, 0.2)",
                    borderRadius: "var(--radius-2)",
                    color: "white",
                    height: touch ? 44 : 36,
                    padding: "0 14px",
                    fontSize: 13,
                    lineHeight: 1,
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 8,
                  }}
                  aria-keyshortcuts="Escape"
                >
                  Lukk
                  {!touch && <Kbd>Esc</Kbd>}
                </button>
              </Flex>
            </Flex>

            {doneToast !== null && !pageLeft && (
              <ReviewDoneToast
                key={doneToast}
                underHeader={touch && !short}
                onDone={() =>
                  setDoneToast((t) => (t === doneToast ? null : t))
                }
              />
            )}

            {/* ── One page at a time, with arrows either side ── */}
            <Flex
              justify="center"
              gap="3"
              style={{ flex: 1, minHeight: 0 }}
            >
              {arrows && (
                <SideArrow
                  direction="prev"
                  disabled={prevPageIdx === null}
                  onClick={() => prevPageIdx !== null && navigate(prevPageIdx)}
                />
              )}
              {focusedItem && (
                <PageCard
                  // Not the group's id: that changes when a render brings the
                  // version picked for this page, and the card would start
                  // over (menu closed, zoom lost) under the reviewer.
                  key={focusedPage.id}
                  item={focusedItem}
                  variantIdx={focusedVariantIdx}
                  showRaw={showRaw}
                  noteSetId={noteSetId}
                  coverFileId={coverFileId}
                  pendingPrimaryByGroup={pendingPrimaryByGroup}
                  onPickVoice={voicePicker?.onOpenChange}
                  voicePickerOpen={voicePickerOpen}
                  pageHasVoice={voicePicker?.hasVoice(focusedItem.page) ?? false}
                  verdictOf={verdictOf}
                  verdictError={verdictError}
                  onVerdictKey={handleVerdictKey}
                  onClearApproval={(variant) => applyVerdict(variant, null)}
                  onUseVersion={(variant) =>
                    chooseVersion(variant, focusedItem.groupId)
                  }
                  onUnlink={handleUnlink}
                  onPipelineRestart={onPipelineRestart}
                  // Not while an edit of this page is still being stored: the
                  // next edit would be drawn on the old image.
                  onEditClick={(variant) => {
                    if (!editedImages.has(variant.id)) setEditingVariant(variant);
                  }}
                  onMove={
                    onMovePage ? (variant) => onMovePage(variant.id) : undefined
                  }
                  onMoveToStaging={
                    onMovePageToStaging
                      ? (variant) => {
                          // The set goes with its last page: nothing to stay on.
                          if (items.length === 1) handleClose();
                          onMovePageToStaging(variant.id);
                        }
                      : undefined
                  }
                  onToggleRaw={() => setShowRaw((v) => !v)}
                  swipeTargets={swipeTargets}
                  touchStrip={touch && !short ? strip : undefined}
                  title={touch ? undefined : title}
                  titleInset={titleInset}
                  onTitleInset={handleTitleInset}
                  editedHere={editedHere}
                  gather={gatherable ? gather : null}
                  selectable={selection !== undefined}
                />
              )}
              {arrows && (
                <SideArrow
                  direction="next"
                  disabled={nextPageIdx === null}
                  onClick={() => nextPageIdx !== null && navigate(nextPageIdx)}
                />
              )}
            </Flex>

            {/* ── Bottom voice carousel ── */}
            {!touch && (
              <Flex direction="column" align="center">
                {strip}
              </Flex>
            )}
          </Flex>
          {voicePanel}
          {gatherPanel}
          </Flex>
        )}
      </div>
    </Theme>
    </EditedImagesContext.Provider>,
    portalTarget,
  );
}
