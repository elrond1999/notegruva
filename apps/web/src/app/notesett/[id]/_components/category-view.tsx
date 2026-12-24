"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition, type ComponentProps } from "react";
import { useBackgroundSavesContext, type BackgroundSaves } from "./use-background-saves";
import { assignVoice, markRescanPages, moveToVoice, removeExpectedVoice, unassignVoice } from "./set-view-patches";
import { sortPagesInPart } from "@/lib/page-order";
import { useRouter } from "next/navigation";
import { Button, Flex, Text } from "@radix-ui/themes";
import { Lightbox } from "@/app/_components/lightbox";
import { useLightboxFocus } from "@/app/_components/use-lightbox-focus";
import type { VoiceRename } from "@/app/_components/voice-name-editor";
import { PageThumbnail } from "@/app/_components/page-thumbnail";
import type { PageEntry } from "@/app/_components/types";
import { headingWithoutPart, headingWithPart, splitVoiceHeading, type VoiceHeadingParts } from "@/lib/voice-heading";
import type { SetVoice } from "@/lib/voice-similar";
import {
  updateAssignedInstrument,
  unassignVoicePage,
  markRescan,
  renameVoice,
  mergeVoiceInto,
  createVoice,
  removeVoice,
} from "../actions";
import { topOcrLines } from "@/lib/custom-voice";
import { NewVoiceDialog } from "./new-voice-dialog";
import { VoiceSuggestionDialog } from "./voice-suggestion-dialog";
import { UncategorisedSection } from "./uncategorised-section";
import { VoicePickerPanel } from "./voice-picker-panel";
import { otherInstrumentOf, otherPickerGroups, pickerGroups } from "./voice-picker-model";
import type { UsualVoice } from "@/lib/usual-voices";
import {
  customVoiceName,
  voiceNameId,
  type VoiceIdentity,
  type VoiceNames,
} from "@/lib/voice-names";
import {
  computeVoiceValidationSummary,
  unplacedPages,
  type ExpectedInstrument,
  type InstrumentRow,
  type VoiceValidationSummary,
} from "./voice-validation-summary";
import { rowMatchesFilter, type VoiceFilter } from "./voice-filter";
import {
  VOICE_THUMB_WIDTH,
  VoiceTable,
  VoiceTableGroup,
  VoiceTableRow,
} from "./voice-table";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface CategoryViewProps {
  /** Every page of the set, which the lightbox walks (`orderSetPages`). */
  stripPages: PageEntry[];
  pages: PageEntry[];
  noteSetId: string;
  coverFileId: string | null;
  expectedInstruments: ExpectedInstrument[] | null;
  /** Voices a member renamed (lib/voice-names.ts); none by default. */
  voiceNames?: VoiceNames;
  /** The voices the band usually has, for "Andre stemmer" in the voice list. */
  usualVoices?: readonly UsualVoice[];
  /** Pre-computed summary from the parent so the chips and the table stay in
   *  sync. When absent we compute it locally — useful for storybook / tests. */
  summary?: VoiceValidationSummary;
  onPipelineRestart?: () => void;
  /** "Flytt til annet notesett…" in the lightbox menu (note-set-detail.tsx
   *  opens its set picker for the page). */
  onMovePage?: (pageId: string) => void;
  /** "Flytt til usorterte" in the lightbox menu. */
  onMovePageToStaging?: (pageId: string) => void;
  /** Which voices the table shows (voice-filter.ts); every voice by default. */
  filter?: VoiceFilter;
  /** Back to every voice, offered when the filter leaves the table empty. */
  onShowAll?: () => void;
}

// ---------------------------------------------------------------------------
// Display helpers (OCR cleanup for the publisher-style raw label)
// ---------------------------------------------------------------------------

const BASS_CLEF_DISPLAY_NAMES = new Set([
  "bassoon", "contrabassoon",
  "trombone", "bass trombone", "tenor trombone", "alt trombone",
  "tuba", "sousaphone",
  "cello", "string bass",
]);

const KEYLESS_DISPLAY_NAMES = new Set([
  "timpani", "bells", "percussion", "mallet percussion",
  "snare drum", "bass drum", "cymbals", "drum set",
  "tuba", "sousaphone",
]);

const OCR_VOCAB_FIXES: Array<{ misread: string; canonical: string }> = [
  { misread: "hom", canonical: "horn" },
  { misread: "rumpet", canonical: "trumpet" },
  { misread: "clarinct", canonical: "clarinet" },
];

function applyOcrVocabFixes(text: string): string {
  let out = text;
  for (const { misread, canonical } of OCR_VOCAB_FIXES) {
    const re = new RegExp(`\\b${misread}\\b`, "gi");
    out = out.replace(re, (match) =>
      match[0] === match[0].toUpperCase()
        ? canonical[0].toUpperCase() + canonical.slice(1)
        : canonical,
    );
  }
  return out;
}

function cleanRawForDisplay(
  raw: string,
  name: string,
  voice: number,
): string {
  if (!raw) return "";
  let cleaned = applyOcrVocabFixes(raw);

  if (BASS_CLEF_DISPLAY_NAMES.has(name)) {
    cleaned = cleaned
      .replace(/\s*\d+[.:]\s*$/, "")
      .replace(/\s+:\s*$/, "")
      .replace(/\s+[A-Z][a-zA-Z]{0,2}\s*$/, "")
      .trim();
  }

  if (KEYLESS_DISPLAY_NAMES.has(name)) {
    cleaned = cleaned.replace(/\s+[A-Z]\s*$/, "").trim();
  }

  if (voice === 1) {
    cleaned = cleaned.replace(/\sl\s*$/, " 1");
  }

  return cleaned || raw;
}

/**
 * The name Notegruva found for a voice: the cleaned publisher/overview text
 * when present (e.g. "Baritone (T.C.)"), otherwise the synthesised label.
 */
function detectedRowHeading(row: InstrumentRow): string {
  return (
    cleanRawForDisplay(row.raw, row.instrument.name, row.instrument.voice) ||
    row.label
  );
}

/**
 * The heading shown on a voice row: a member's rename when there is one,
 * else the detected name, with a bracketed instrument list split off as
 * detail ("Percussion I" over "(Snare Drum, Bass Drum)"). The lightbox is
 * handed this same value per page so its title and voice carousel match the
 * rows behind it.
 */
function voiceRowHeading(row: InstrumentRow, voiceNames: VoiceNames): VoiceHeadingParts {
  const custom = customVoiceName(voiceNames, row.instrument);
  if (custom) return splitVoiceHeading(custom, row.group);
  const { part } = row.instrument;
  const { name, detail } = splitVoiceHeading(headingWithoutPart(detectedRowHeading(row), part), row.group);
  return { name: headingWithPart(name, part), detail };
}

/** The distinct voices a row's pages are assigned (a page can sit on an
 *  overview row it matched by name and voice only). */
function rowPageVoices(row: InstrumentRow): VoiceIdentity[] {
  const byId = new Map<string, VoiceIdentity>();
  for (const p of row.pages) {
    const a = p.assignedInstrument;
    if (a) byId.set(voiceNameId(a), { name: a.name, key: a.key, voice: a.voice, clef: a.clef, part: a.part });
  }
  return [...byId.values()];
}

/**
 * "Gi stemmen nytt navn" (docs/use-cases.md, *Reviewing a note set*) for one
 * voice, the same on its row and in the lightbox's title.
 */
function voiceRename(
  row: InstrumentRow,
  noteSetId: string,
  voiceNames: VoiceNames,
  setVoices: ReadonlyArray<SetVoice & { rowKey: string }>,
  saves: BackgroundSaves | null,
): VoiceRename {
  const detected = detectedRowHeading(row);
  const customName = customVoiceName(voiceNames, row.instrument);
  const voiceEdit = {
    instrument: { ...row.instrument, group: row.group },
    pageVoices: rowPageVoices(row),
    detectedName: detected,
    overviewRaw: row.raw || null,
  };
  return {
    value: customName ?? detected,
    renamed: customName !== null,
    pageCount: row.pages.length,
    // The rename waits: the server checks the name against the set's other
    // voices first, and may answer with a question for the member. It is
    // counted in "Lagrer …", and the page refreshes once it is in.
    onSave: (name, opts) => {
      const rename = () => renameVoice(noteSetId, {
        ...voiceEdit,
        name,
        otherVoices: opts?.keep
          ? undefined
          : setVoices
              .filter((v) => v.rowKey !== row.key)
              .map((v) => ({ instrument: v.instrument, heading: v.heading })),
      });
      return saves ? saves.ask({ failText: "Kunne ikke gi stemmen nytt navn.", run: rename }) : rename();
    },
    // "Flytt sidene dit": the pages show on the other voice at once.
    onMerge: (target) => {
      const merge = {
        ...voiceEdit,
        fileIds: row.pages.map((p) => p.id),
        target: target.instrument,
        targetName: target.heading,
      };
      if (!saves) return mergeVoiceInto(noteSetId, merge);
      saves.save({
        failText: "Kunne ikke flytte sidene til stemmen.",
        patch: moveToVoice(merge.fileIds, target.instrument),
        run: () => mergeVoiceInto(noteSetId, merge),
      });
      return Promise.resolve();
    },
  };
}

function sortPages(pages: PageEntry[]): PageEntry[] {
  return sortPagesInPart(pages);
}

const NO_VOICE_NAMES: VoiceNames = {};
const NO_USUAL_VOICES: readonly UsualVoice[] = [];

type LightboxProps = ComponentProps<typeof Lightbox>;

// ---------------------------------------------------------------------------
// useVoiceList: "Velg stemme" for one lightbox on the set's page
// ---------------------------------------------------------------------------

/**
 * What a lightbox on the set's page needs to know the voices: the list of
 * voices beside the page ("Velg stemme", docs/use-cases.md UC-6), each
 * page's voice heading and its rename. The voice table's lightbox and the
 * one under "Hele settet" (file-gallery.tsx) both use it, so a page can be
 * put on a voice from wherever it was opened. Moving a page is always this
 * one explicit step, with the page in full view; nothing can be dragged.
 */
export function useVoiceList({
  pages,
  stripPages,
  noteSetId,
  sections,
  voiceNames = NO_VOICE_NAMES,
  usualVoices = NO_USUAL_VOICES,
  enabled = true,
}: {
  /** False while the set is not analysed (the gallery stays up during a
   *  re-run): the list and "Ny stemme" are closed and not offered. The
   *  headings stay. */
  enabled?: boolean;
  /** The set's pages that count, for "is anything still processing". */
  pages: PageEntry[];
  /** Every page a lightbox can show, for "Ny stemme" on any of them. */
  stripPages: PageEntry[];
  noteSetId: string;
  /** The voice table's rows (`computeVoiceValidationSummary`). */
  sections: VoiceValidationSummary["sections"];
  voiceNames?: VoiceNames;
  /** The voices the band usually has (lib/usual-voices.ts): the list offers
   *  the ones the set lacks under "Andre stemmer". */
  usualVoices?: readonly UsualVoice[];
}) {
  const router = useRouter();
  const saves = useBackgroundSavesContext();
  const [pickerOpen, setPickerOpen] = useState(false);
  // While a pick is being saved the list stays open (Escape, back and ✕ wait),
  // so a save that fails still has somewhere to say so.
  const pickerSaving = useRef(false);
  const setPickerOpenUnlessSaving = useCallback((open: boolean) => {
    if (!open && pickerSaving.current) return;
    setPickerOpen(open);
  }, []);
  // The page "Ny stemme" is open for, reached from the voice list. `name` is
  // what the person had typed in the list's search.
  const [newVoice, setNewVoice] = useState<{ pageId: string; name: string } | null>(null);

  const isIdle = useMemo(() => enabled && pages.every((p) => !p.activeStage), [enabled, pages]);
  // The list is not offered while pages are processing. Close it then, or it
  // would come back by itself on whatever page is open when the run ends.
  useEffect(() => {
    if (!isIdle) setPickerOpen(false);
    if (!enabled) setNewVoice(null);
  }, [isIdle, enabled]);

  const rowByKey = useMemo(() => {
    const map = new Map<string, InstrumentRow>();
    for (const s of sections) for (const r of s.rows) map.set(r.key, r);
    return map;
  }, [sections]);

  // Heading per page, taken from the same row the voice table renders, so the
  // lightbox title/carousel show "Baritone (T.C.)" etc. instead of the bare
  // synthesised "baritone".
  const voiceHeadingByPageId = useMemo(() => {
    const map = new Map<string, VoiceHeadingParts>();
    for (const s of sections)
      for (const r of s.rows) {
        const heading = voiceRowHeading(r, voiceNames);
        for (const p of r.pages) map.set(p.id, heading);
      }
    return map;
  }, [sections, voiceNames]);

  // Every voice as its row shows it, for the similar-voice check on a rename.
  const setVoices = useMemo(
    () =>
      sections.flatMap((s) =>
        s.rows.flatMap((r) =>
          (r.voices ?? [r.instrument.voice]).map((voice) => ({
            rowKey: r.key,
            instrument: { ...r.instrument, voice },
            heading: customVoiceName(voiceNames, r.instrument) ?? detectedRowHeading(r),
          })),
        ),
      ),
    [sections, voiceNames],
  );

  // Each page's voice row, for the rename in the lightbox's title.
  const rowByPageId = useMemo(() => {
    const map = new Map<string, InstrumentRow>();
    for (const s of sections)
      for (const r of s.rows) for (const p of r.pages) map.set(p.id, r);
    return map;
  }, [sections]);

  // The voices as "Velg stemme" lists them, named as their rows are.
  const voiceGroups = useMemo(
    () => pickerGroups(sections, (row) => voiceRowHeading(row, voiceNames).name),
    [sections, voiceNames],
  );
  const otherVoiceGroups = useMemo(
    () => otherPickerGroups(sections, usualVoices),
    [sections, usualVoices],
  );

  // Any page of the set: the list is also offered on a cover or overview
  // page, which is in no voice row.
  const newVoicePage = newVoice
    ? (stripPages.find((p) => p.id === newVoice.pageId) ?? pages.find((p) => p.id === newVoice.pageId) ?? null)
    : null;
  const newVoiceSuggestions = newVoicePage
    ? [...new Set([newVoice?.name ?? "", ...topOcrLines(newVoicePage.extract)].filter(Boolean))]
    : [];

  const dialog = newVoicePage && (
    <NewVoiceDialog
      key={newVoicePage.id}
      pageName={newVoicePage.name}
      suggestions={newVoiceSuggestions}
      voices={setVoices}
      onCreate={async (values) => {
        // The dialog closes at once; the page shows on its new voice when
        // the save is in, since only the server knows which voice the
        // typed name means.
        if (saves) {
          const pageId = newVoicePage.id;
          saves.save({ failText: "Kunne ikke lage stemmen.", run: () => createVoice(pageId, values) });
          return null;
        }
        const result = await createVoice(newVoicePage.id, values);
        if (!result.ok) return result.error;
        router.refresh();
        return null;
      }}
      onClose={() => setNewVoice(null)}
    />
  );

  // "Velg stemme" above the verdicts of a page with no voice, and "Flytt til
  // annen stemme…" in the menu. Not while pages are still processing.
  const voicePicker: LightboxProps["voicePicker"] = isIdle
    ? {
        open: pickerOpen,
        onOpenChange: setPickerOpenUnlessSaving,
        hasVoice: (page) => rowByPageId.has(page.id),
        render: (page) => {
          const row = rowByPageId.get(page.id) ?? null;
          return (
            // One instance for every page, no `key`: see VoicePickerPanel.
            <VoicePickerPanel
              pageId={page.id}
              groups={voiceGroups}
              otherGroups={otherVoiceGroups}
              currentRowKey={row?.key ?? null}
              onBusyChange={(busy) => {
                pickerSaving.current = busy;
              }}
              onPick={async (rowKey) => {
                // A voice the set does not have: the page gets it, and with
                // the page the set gets its row.
                const other = otherInstrumentOf(otherVoiceGroups, rowKey);
                const target = other ? null : rowByKey.get(rowKey);
                // The voice went while the list was open (renamed or merged
                // in another tab): say so, do not close as if the page had
                // moved.
                if (!other && !target) {
                  throw new Error("Stemmen finnes ikke lenger. Last inn siden på nytt og prøv igjen.");
                }
                const instrument = other ?? target!.instrument;
                // The list closes at once and the page shows on its voice;
                // the save runs behind (save-queue.ts).
                if (saves) {
                  const pageId = page.id;
                  saves.save({
                    failText: "Kunne ikke flytte siden til stemmen.",
                    patch: assignVoice(pageId, instrument),
                    run: () => updateAssignedInstrument(pageId, instrument),
                  });
                  return;
                }
                await updateAssignedInstrument(page.id, instrument);
                router.refresh();
              }}
              onUnassign={
                row
                  ? async () => {
                      if (saves) {
                        const pageId = page.id;
                        saves.save({
                          failText: "Kunne ikke ta siden av stemmen.",
                          patch: unassignVoice(pageId),
                          run: () => unassignVoicePage(pageId),
                        });
                        return;
                      }
                      await unassignVoicePage(page.id);
                      router.refresh();
                    }
                  : undefined
              }
              onNewVoice={(name) => {
                setNewVoice({ pageId: page.id, name });
                setPickerOpen(false);
              }}
              onClose={() => setPickerOpen(false)}
            />
          );
        },
      }
    : undefined;

  return {
    isIdle,
    setVoices,
    /** Open the list on the page the lightbox shows. */
    open: () => setPickerOpen(true),
    /** With the lightbox: it closes whatever a save is doing. */
    close: () => setPickerOpen(false),
    /** "Ny stemme", which opens over the lightbox. Render it once. */
    dialog,
    /** Spread onto the `Lightbox`. */
    lightboxProps: {
      voicePicker,
      getVoiceHeading: (page: PageEntry) => voiceHeadingByPageId.get(page.id) ?? null,
      getVoiceRename: (page: PageEntry) => {
        const row = rowByPageId.get(page.id);
        return row ? voiceRename(row, noteSetId, voiceNames, setVoices, saves) : null;
      },
    },
  };
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export function CategoryView({
  pages,
  stripPages,
  noteSetId,
  coverFileId,
  expectedInstruments,
  voiceNames = NO_VOICE_NAMES,
  usualVoices = NO_USUAL_VOICES,
  summary: summaryProp,
  onPipelineRestart,
  onMovePage,
  onMovePageToStaging,
  filter = "all",
  onShowAll,
}: CategoryViewProps) {
  const lightbox = useLightboxFocus(stripPages);
  const summary = useMemo(
    () =>
      summaryProp ??
      computeVoiceValidationSummary(expectedInstruments ?? null, pages),
    [summaryProp, expectedInstruments, pages],
  );

  const sections = summary.sections;
  const scoreRow = summary.scoreRow;
  const hasInstruments = sections.length > 0 || scoreRow !== null;
  // The chips above the table pick which voices show; the lightbox still
  // steps through the whole set.
  const visibleSections = sections
    .map((s) => ({ ...s, rows: s.rows.filter((r) => rowMatchesFilter(r, filter)) }))
    .filter((s) => s.rows.length > 0);
  const visibleScoreRow = scoreRow && rowMatchesFilter(scoreRow, filter) ? scoreRow : null;
  // The same rule the status warning counts by ("5 ukategorisert").
  const uncategorized = sortPages(unplacedPages(sections, pages, summary.scoreRow));

  const hasUncategorized = uncategorized.length > 0;

  const voiceList = useVoiceList({ pages, stripPages, noteSetId, sections, voiceNames, usualVoices });
  const { isIdle, setVoices } = voiceList;

  if (!hasInstruments && !hasUncategorized) return null;

  const content = (
    <>
      {hasInstruments &&
        (visibleSections.length > 0 || visibleScoreRow ? (
          <VoiceTable>
            {visibleScoreRow && (
              <VoiceTableGroup displayName="Dirigent">
                <ScoreRowWired
                  row={visibleScoreRow}
                  noteSetId={noteSetId}
                  onPageClick={(page) => lightbox.open(page.id)}
                />
              </VoiceTableGroup>
            )}
            {visibleSections.map((section) => (
              <VoiceTableGroup
                key={section.groupKey}
                displayName={section.displayName}
              >
                {section.rows.map((row) => (
                  <VoiceRowWired
                    key={row.key}
                    row={row}
                    noteSetId={noteSetId}
                    voiceNames={voiceNames}
                    hasOverview={summary.hasOverview}
                    setVoices={setVoices}
                    onPageClick={(page) => lightbox.open(page.id)}
                  />
                ))}
              </VoiceTableGroup>
            ))}
          </VoiceTable>
        ) : (
          <Flex align="center" gap="2">
            <Text size="2" color="gray">
              Ingen stemmer her lenger.
            </Text>
            {onShowAll && (
              <Button size="1" variant="soft" color="gray" onClick={onShowAll}>
                Vis alle
              </Button>
            )}
          </Flex>
        ))}

      {/* Only when it has pages. */}
      {hasUncategorized && (
        <UncategorisedSection
          pages={uncategorized}
          extraAction={isIdle ? <VoiceSuggestionDialog noteSetId={noteSetId} /> : undefined}
          onPageClick={(idx) => lightbox.open(uncategorized[idx].id)}
          // Opens the page full size with the voice list beside it: a
          // thumbnail is too small to tell which voice a page is.
          onPickVoice={
            isIdle
              ? (id) => {
                  lightbox.open(id);
                  voiceList.open();
                }
              : undefined
          }
        />
      )}

      {voiceList.dialog}

      {lightbox.isOpen && (
        <Lightbox
          pages={stripPages}
          index={lightbox.index}
          onClose={() => {
            voiceList.close();
            lightbox.close();
          }}
          onNavigate={lightbox.navigate}
          noteSetId={noteSetId}
          coverFileId={coverFileId}
          onPipelineRestart={onPipelineRestart}
          onMovePage={onMovePage}
          onMovePageToStaging={onMovePageToStaging}
          {...voiceList.lightboxProps}
        />
      )}
    </>
  );

  return (
    <Flex direction="column" gap="5">
      {content}
    </Flex>
  );
}

// ---------------------------------------------------------------------------
// ScoreRowWired: the "Partitur" row, the set's score pages. Like a voice it
// has page review and the rescan action; it has no name to edit.
// ---------------------------------------------------------------------------

/**
 * "Trenger ny skann" on a row: shown at once and saved behind
 * (save-queue.ts). Without the set page's queue (Storybook), the
 * row waits for the save as before.
 */
function saveRescan(
  saves: BackgroundSaves | null,
  startRescan: (work: () => Promise<void>) => void,
  noteSetId: string,
  pageIds: string[],
  requested: boolean,
) {
  if (!saves) {
    startRescan(async () => {
      await markRescan(noteSetId, pageIds, requested);
    });
    return;
  }
  saves.save({
    failText: requested ? "Kunne ikke merke sidene for ny skann." : "Kunne ikke fjerne merket for ny skann.",
    patch: markRescanPages(pageIds, requested),
    run: () => markRescan(noteSetId, pageIds, requested),
  });
}

function ScoreRowWired({
  row,
  noteSetId,
  onPageClick,
}: {
  row: InstrumentRow;
  noteSetId: string;
  onPageClick: (page: PageEntry) => void;
}) {
  const [rescanPending, startRescan] = useTransition();
  const saves = useBackgroundSavesContext();
  const toggleRescan = (requested: boolean) =>
    saveRescan(saves, startRescan, noteSetId, row.pages.map((p) => p.id), requested);
  return (
    <VoiceTableRow
      row={row}
      heading={row.label}
      rescanPending={rescanPending}
      onRescanChange={toggleRescan}
    >
      {row.pages.map((p) => (
        <div key={p.id} style={{ width: VOICE_THUMB_WIDTH, flexShrink: 0 }}>
          <PageThumbnail page={p} onClick={() => onPageClick(p)} compact />
        </div>
      ))}
    </VoiceTableRow>
  );
}

// ---------------------------------------------------------------------------
// VoiceRowWired: one row of the voice table with its pages and the rescan
// action. The look lives in voice-table.tsx.
// ---------------------------------------------------------------------------

function VoiceRowWired({
  row,
  noteSetId,
  voiceNames,
  hasOverview,
  setVoices,
  onPageClick,
}: {
  hasOverview: boolean;
  row: InstrumentRow;
  noteSetId: string;
  voiceNames: VoiceNames;
  /** Every voice of the set, this one included, as its row shows it. */
  setVoices: ReadonlyArray<SetVoice & { rowKey: string }>;
  onPageClick: (page: PageEntry) => void;
}) {
  // "Trenger ny skann" (docs/use-cases.md, *Workflow* → *Rescans*).
  const [rescanPending, startRescan] = useTransition();
  const saves = useBackgroundSavesContext();
  const toggleRescan = (requested: boolean) =>
    saveRescan(saves, startRescan, noteSetId, row.pages.map((p) => p.id), requested);
  // "Fjern stemmen" on a hand-made voice with no pages: gone at once, saved behind.
  const [removePending, startRemove] = useTransition();
  const remove = () => {
    if (!saves) return startRemove(() => removeVoice(noteSetId, row.instrument));
    saves.save({
      failText: "Kunne ikke fjerne stemmen.",
      patch: removeExpectedVoice(row.instrument),
      run: () => removeVoice(noteSetId, row.instrument),
    });
  };
  const cleanedRaw = cleanRawForDisplay(
    row.raw,
    row.instrument.name,
    row.instrument.voice,
  );

  const detected = detectedRowHeading(row);
  const customName = customVoiceName(voiceNames, row.instrument);
  const heading = voiceRowHeading(row, voiceNames);
  const rawTooltip = customName
    ? `Funnet som «${row.raw || detected}»`
    : row.raw && row.raw !== cleanedRaw
      ? row.raw
      : null;

  return (
    <VoiceTableRow
      row={row}
      heading={headingWithoutPart(heading.name, row.instrument.part)}
      headingDetail={heading.detail}
      rawTooltip={rawTooltip}
      hasOverview={hasOverview}
      rename={voiceRename(row, noteSetId, voiceNames, setVoices, saves)}
      rescanPending={rescanPending}
      onRescanChange={toggleRescan}
      removePending={removePending}
      onRemove={
        row.source === "manual" && row.pages.length === 0
          ? remove
          : undefined
      }
    >
      {row.pages.map((p) => (
        <div key={p.id} style={{ width: VOICE_THUMB_WIDTH, flexShrink: 0 }}>
          <PageThumbnail page={p} onClick={() => onPageClick(p)} compact />
        </div>
      ))}
    </VoiceTableRow>
  );
}
