/**
 * Shared derivation: "X of Y voices found, M missing, S structurally short".
 *
 * Both CategoryView (for the voice table's rows) and the chips above it
 * (voice-filter.ts, for the counts) need this computation. Keep it as the
 * single source of truth so the two can never disagree about the voices.
 */

import {
  compareFlexParts,
  flexPartTitle,
  getInstrumentGroup,
  INSTRUMENT_GROUPS,
  isOptionalPart,
  isSharedPart,
  sharedPartNames,
} from "@notegruva/parser";
import type { PageEntry } from "@/app/_components/types";
import { isSongBookVoice, sortPagesInPart } from "@/lib/page-order";
import { countPageReview } from "@/lib/page-verdict";
import { voiceGroupOf } from "@/lib/custom-voice";
import { missingPartNumbers } from "@/lib/flex-parts";
import { formatVoiceHeading, headingWithoutPart, headingWithPart, sharedVoiceHeading } from "@/lib/voice-heading";
import { voiceNameId } from "@/lib/voice-names";
import { matchPagesToExpectedSlots } from "./match-expected";
import {
  computeSetLetterConsensus,
  computeStaffShortThreshold,
  deriveMissingRehearsalLetters,
  detectVoiceSequenceGap,
  isVoiceStructurallyShort,
  missingLettersIndicateMissingPages,
  missingSongs,
} from "./voice-completeness";

export type ExpectedSource = "overview" | "overview-variant" | "scan-only" | "manual";

export interface ExpectedInstrument {
  name: string;
  key: string;
  voice: number;
  clef?: string;
  /** The part of a flex set (lib/flex-parts.ts). */
  part?: string;
  raw?: string;
  /** The printed label of a shared part (one sheet for several
   *  instruments): the name its row shows. */
  label?: string;
  /** The section a person chose for a voice made by hand, whose name the
   *  parser does not know (lib/custom-voice.ts). */
  group?: string;
  source?: ExpectedSource;
}

export interface InstrumentRow {
  key: string;
  label: string;
  raw: string;
  pages: PageEntry[];
  sortName: string;
  sortVoice: number;
  group: string;
  source: ExpectedSource;
  isStructurallyShort: boolean;
  /** True when this row is an overview slot with no scan matched, or a part
   *  of a flex set that has no sheet. */
  isMissing: boolean;
  /** True when the overview marks the part optional ("Opt. SATB Choir").
   *  An empty optional row is shown but never counted as missing. */
  isOptional: boolean;
  /** Rehearsal-mark letters the set consensus has but this voice's scans
   *  don't show. Empty array = covered; null = no consensus claim for the
   *  set (too little data) so the UI should stay quiet on this signal. */
  missingRehearsalLetters: string[] | null;
  /** In a song book, the songs the other voices have and this one may be
   *  missing (`missingSongs`): the row then says "kan mangle sang 1 til 16".
   *  Absent: no such claim. */
  missingSongs?: number[];
  /** What a page put on this row (the voice list) is assigned. `clef` keeps a T.C. and a
   *  B.C. voice of the same name apart, `part` the parts of a flex set. */
  instrument: { name: string; key: string; voice: number; clef?: string; label?: string; part?: string };
  /** Every voice of an overview line that declares several ("1st & 2nd
   *  Horns"). Absent: only `instrument.voice`. */
  voices?: number[];
  /** The "Partitur" row: the pages of the full score (`scoreRow`). Never
   *  missing, never short, and not a voice a page can be put on. */
  isScore?: boolean;
}

export interface GroupedSection {
  groupKey: string;
  displayName: string;
  rows: InstrumentRow[];
}

export interface VoiceValidationSummary {
  /** Sections grouped by instrument family, in family order. In a flex set
   *  the parts come first, each a section of its own. */
  sections: GroupedSection[];
  /** All rows in the natural reading order used by the segmented bar. */
  orderedRows: InstrumentRow[];
  foundCount: number;
  totalCount: number;
  missingNames: string[];
  shortNames: string[];
  /** True when there were no expected instruments at all (no overview page). */
  hasExpected: boolean;
  /**
   * True when a real overview page declared the expected voices, so the
   * "X / Y voices found" completeness ratio is meaningful. False when the
   * set has no overview and the voices were merely collected from the pages
   * (all `scan-only`); in that case there is no denominator to validate
   * against and the UI should say so instead of showing a ratio.
   */
  hasOverview: boolean;
  /**
   * True for a flex set with no instrument list: its part numbers are what
   * the voices are checked against, so the ratio means something here too.
   */
  hasFlexParts: boolean;
  /** How many pages have no voice: `unplacedPages(sections, pages).length`. */
  unplacedCount: number;
  /**
   * The "Partitur" row the voice table shows first: the set's score pages.
   * Kept apart from `sections`, which are the voices (the voice list, a new
   * voice's name check and the counts read those). Null when the set has no
   * score page.
   */
  scoreRow: InstrumentRow | null;
  /**
   * The set holds a score and no part: every voice is on the score, none was
   * scanned on its own. Nothing is then missing (decided 2026-11-17): the
   * status says "kun partitur", and the empty voice rows are left out.
   */
  scoreOnly: boolean;
}

/** What the two builders return; `computeVoiceValidationSummary` adds the
 *  count of unplaced pages and the score. */
type VoiceRowsSummary = Omit<VoiceValidationSummary, "unplacedCount" | "scoreRow" | "scoreOnly">;

/** The key of the "Partitur" row (`scoreRow`). */
export const SCORE_ROW_KEY = "__score";

/** A voice's pages in part order (lib/page-order.ts). */
function sortPages(pages: PageEntry[]): PageEntry[] {
  return sortPagesInPart(pages);
}

function voiceTotalStaves(row: InstrumentRow): number {
  let total = 0;
  for (const p of row.pages) total += p.analysis?.staffSystemCount ?? 0;
  return total;
}

function voiceHasStaffData(row: InstrumentRow): boolean {
  return row.pages.some((p) => (p.analysis?.staffSystemCount ?? 0) > 0);
}

function voiceHasFinalBarline(row: InstrumentRow): boolean {
  return row.pages.some((p) => p.analysis?.hasFinalBarline === true);
}

function voiceHasSequenceGap(row: InstrumentRow): boolean {
  return detectVoiceSequenceGap(
    row.pages.map((p) => p.assignedInstrument?.pageIndex),
  );
}

/**
 * A voice's rehearsal letters, or `null` when any of its pages couldn't be
 * analysed (`rehearsalMarks` null = detection failed; absent = pre-detector
 * row). A voice with unknown letters can neither vote on the set consensus
 * nor be flagged against it — treating an unanalysed page as "no letters"
 * is how a vision outage once produced false missing-page flags across a
 * whole upload.
 */
function voiceLetters(row: InstrumentRow): string[] | null {
  const set = new Set<string>();
  for (const p of row.pages) {
    const marks = p.analysis?.rehearsalMarks;
    if (marks === null || marks === undefined) return null;
    for (const m of marks) set.add(m.letter);
  }
  return [...set].sort();
}

/**
 * Two rows can share a heading when they differ only by clef (a solo
 * euphonium in T.C. and one in B.C.). Give those rows the clef in their label
 * so the user can tell them apart. Rows with a unique heading keep the short
 * form.
 */
function disambiguateByClef(rows: InstrumentRow[]): void {
  const byLabel = new Map<string, InstrumentRow[]>();
  for (const row of rows) {
    const same = byLabel.get(row.label);
    if (same) same.push(row);
    else byLabel.set(row.label, [row]);
  }
  for (const same of byLabel.values()) {
    if (new Set(same.map((r) => r.instrument.clef ?? "")).size < 2) continue;
    for (const row of same) {
      const { name, key, voice, clef, part } = row.instrument;
      if (clef) row.label = headingWithPart(formatVoiceHeading(name, key, voice, clef), part);
    }
  }
}

/**
 * A page put on a shared part's row takes the row's printed label along,
 * so the page names the voice the same way the read pages do.
 */
function rememberSharedLabels(rows: InstrumentRow[]): void {
  for (const row of rows) {
    const { name, key, voice, part } = row.instrument;
    if (!isSharedPart(name)) continue;
    const label = headingWithoutPart(row.label, part);
    if (label !== formatVoiceHeading(name, key, voice)) row.instrument.label = label;
  }
}

/** An empty row for each part of a flex set that no sheet has. Worked out
 *  here and never stored, so it goes when a sheet arrives. */
function missingPartRows(rows: InstrumentRow[], pages: PageEntry[]): InstrumentRow[] {
  const numbers = missingPartNumbers(
    rows.map((r) => (r.pages.length > 0 ? r.instrument.part : undefined)),
    pages.map((p) => p.analysis?.flexPartCount),
  );
  return numbers.map((n) => {
    const part = String(n);
    const label = flexPartTitle(part);
    return {
      key: `missing-part-${n}`,
      label,
      raw: "",
      pages: [],
      sortName: label.toLowerCase(),
      sortVoice: 1,
      group: "ikke-instrument",
      source: "overview",
      isStructurallyShort: false,
      isMissing: true,
      isOptional: false,
      missingRehearsalLetters: null,
      // What the parser calls a sheet that prints its part and no instrument.
      instrument: { name: label.toLowerCase(), key: "", voice: 1, label, part },
    };
  });
}

const FAMILY_ORDER = new Map<string, number>(INSTRUMENT_GROUPS.map((g, i) => [g.key, i] as const));

/** The sections of a flex set: one for each part, the voices with no part
 *  after them by family. */
function flexSections(rows: InstrumentRow[]): GroupedSection[] {
  const byPart = new Map<string, InstrumentRow[]>();
  for (const row of rows) {
    const part = row.instrument.part;
    if (part) byPart.set(part, [...(byPart.get(part) ?? []), row]);
  }
  const family = (row: InstrumentRow) => FAMILY_ORDER.get(row.group) ?? INSTRUMENT_GROUPS.length;
  return [...byPart]
    .sort(([a], [b]) => compareFlexParts(a, b))
    .map(([part, partRows]) => ({
      groupKey: `part-${part}`,
      displayName: flexPartTitle(part),
      rows: partRows.sort(
        (a, b) => family(a) - family(b) || a.sortName.localeCompare(b.sortName) || a.sortVoice - b.sortVoice,
      ),
    }));
}

/**
 * Group rows into sections in fixed family order, each sorted by instrument
 * name then voice. Order is a pure function of the set's instruments — it does
 * not depend on which voices have pages — so the layout never reshuffles when
 * a page is assigned or removed. The parts of a flex set come before the
 * families (`flexSections`).
 */
function groupRowsBySection(rows: InstrumentRow[]): GroupedSection[] {
  const byGroup = new Map<string, InstrumentRow[]>();
  for (const row of rows) {
    if (row.instrument.part) continue;
    const existing = byGroup.get(row.group);
    if (existing) existing.push(row);
    else byGroup.set(row.group, [row]);
  }

  for (const groupRows of byGroup.values()) {
    groupRows.sort(
      (a, b) =>
        a.sortName.localeCompare(b.sortName) || a.sortVoice - b.sortVoice,
    );
  }

  const sections: GroupedSection[] = flexSections(rows);
  for (const def of INSTRUMENT_GROUPS) {
    const groupRows = byGroup.get(def.key);
    if (groupRows && groupRows.length > 0) {
      sections.push({
        groupKey: def.key,
        displayName: def.displayName,
        rows: groupRows,
      });
    }
  }

  return sections;
}

function buildPageSections(pages: PageEntry[]): GroupedSection[] {
  const instrumentMap = new Map<string, InstrumentRow>();
  for (const page of pages) {
    if (page.pageCategory !== "instrument") continue;
    if (!page.assignedInstrument) continue;
    const inst = page.assignedInstrument;
    const key = voiceNameId(inst);
    const existing = instrumentMap.get(key);
    if (existing) {
      existing.pages.push(page);
    } else {
      const group = inst.group ?? getInstrumentGroup(inst.name);
      instrumentMap.set(key, {
        key,
        label: sharedVoiceHeading(inst),
        raw: "",
        pages: [page],
        sortName: inst.name.toLowerCase(),
        sortVoice: inst.voice,
        group,
        source: "scan-only",
        isStructurallyShort: false,
        isMissing: false,
        isOptional: false,
        missingRehearsalLetters: null,
        instrument: {
          name: inst.name,
          key: inst.key,
          voice: inst.voice,
          clef: inst.clef,
          part: inst.part,
        },
      });
    }
  }

  const rows = [...instrumentMap.values()];
  for (const row of rows) row.pages = sortPages(row.pages);
  rows.push(...missingPartRows(rows, pages));
  rememberSharedLabels(rows);
  disambiguateByClef(rows);
  return groupRowsBySection(rows);
}

/** Instrument names that name a whole family, not one instrument. */
const FAMILY_NAMES = new Set(["saxophone"]);

function buildExpectedSections(
  expectedInstruments: ExpectedInstrument[],
  pages: PageEntry[],
): VoiceRowsSummary {
  const instrumentPages: Array<{
    page: PageEntry;
    name: string;
    key: string;
    voice: number;
    clef?: string;
    part?: string;
    label?: string;
    group: string;
  }> = [];
  for (const page of pages) {
    if (page.pageCategory !== "instrument" || !page.assignedInstrument)
      continue;
    const inst = page.assignedInstrument;
    instrumentPages.push({
      page,
      name: inst.name,
      key: inst.key,
      voice: inst.voice,
      clef: inst.clef,
      part: inst.part,
      label: inst.label,
      group: inst.group ?? getInstrumentGroup(inst.name),
    });
  }

  const { slotMatches, unmatchedPageIds } = matchPagesToExpectedSlots(
    expectedInstruments,
    instrumentPages.map((p) => ({
      id: p.page.id,
      name: p.name,
      key: p.key,
      voice: p.voice,
      clef: p.clef,
      part: p.part,
    })),
  );

  const pageById = new Map(instrumentPages.map((p) => [p.page.id, p]));

  const sourceOf = (e: ExpectedInstrument): ExpectedSource =>
    e.source ?? "overview";

  const overviewEntries = expectedInstruments.filter(
    (e) => sourceOf(e) === "overview",
  );
  const variantEntries = expectedInstruments.filter(
    (e) => sourceOf(e) === "overview-variant",
  );
  const scanOnlyEntries = expectedInstruments.filter(
    (e) => sourceOf(e) === "scan-only",
  );
  // Voices a person made by hand ("Ny stemme"). Each keeps its row with no
  // pages, and is never missing.
  const manualEntries = expectedInstruments.filter(
    (e) => sourceOf(e) === "manual",
  );

  const overviewGroups = new Map<string, ExpectedInstrument[]>();
  for (const inst of overviewEntries) {
    // One overview line can declare several voices ("1st & 2nd Horns"), so
    // its voices share a row. A different clef is a different part, even
    // when the overview text is the same.
    const originKey = `${inst.name}|${inst.key}|${inst.clef ?? ""}|${inst.raw ?? ""}`;
    if (!overviewGroups.has(originKey)) overviewGroups.set(originKey, []);
    overviewGroups.get(originKey)!.push(inst);
  }

  const overviewRows: InstrumentRow[] = [];
  for (const insts of overviewGroups.values()) {
    const first = insts[0];
    const voices = [...new Set(insts.map((i) => i.voice))].sort(
      (a, b) => a - b,
    );
    const key = `${first.name}|${first.key}|${voices.join(",")}|${first.clef ?? ""}|${first.raw ?? ""}|overview`;
    const rowPageIds = new Set<string>();
    for (const inst of insts) {
      const slot = voiceNameId(inst);
      for (const id of slotMatches.get(slot) ?? []) rowPageIds.add(id);
    }
    const rowPages = sortPages(
      [...rowPageIds].map((id) => pageById.get(id)!.page),
    );
    overviewRows.push({
      key,
      label: sharedVoiceHeading({ ...first, voice: voices[0] }),
      // A shared part shows its cleaned label, not the list line with its
      // dot leaders.
      raw: first.label ?? first.raw ?? "",
      pages: rowPages,
      sortName: first.name.toLowerCase(),
      sortVoice: voices[0],
      group: getInstrumentGroup(first.name),
      source: "overview",
      isStructurallyShort: false,
      isMissing: false,
      isOptional: isOptionalPart(first.raw ?? ""),
      missingRehearsalLetters: null,
      instrument: {
        name: first.name,
        key: first.key,
        voice: voices[0],
        clef: first.clef,
      },
      voices,
    });
  }

  const augmentedRows: InstrumentRow[] = [];
  for (const inst of [...variantEntries, ...scanOnlyEntries, ...manualEntries]) {
    const slot = voiceNameId(inst);
    const rowPageIds = slotMatches.get(slot) ?? [];
    const rowPages = sortPages(
      rowPageIds.map((id) => pageById.get(id)!.page),
    );
    augmentedRows.push({
      key: `${slot}|${sourceOf(inst)}`,
      label: sharedVoiceHeading({
        ...inst,
        label: inst.label ?? rowPages.find((p) => p.assignedInstrument?.label)?.assignedInstrument?.label,
      }),
      raw: "",
      pages: rowPages,
      sortName: inst.name.toLowerCase(),
      sortVoice: inst.voice,
      // A hand-made voice sits in the section the person chose; its page's
      // stored group is the fallback for one that came with a moved page.
      group: voiceGroupOf({
        name: inst.name,
        group: inst.group ?? rowPages.find((p) => p.assignedInstrument?.group)?.assignedInstrument?.group,
      }),
      source: sourceOf(inst),
      isStructurallyShort: false,
      isMissing: false,
      isOptional: false,
      missingRehearsalLetters: null,
      instrument: {
        name: inst.name,
        key: inst.key,
        voice: inst.voice,
        clef: inst.clef,
        part: inst.part,
      },
    });
  }

  const adhocByKey = new Map<string, InstrumentRow>();
  for (const id of unmatchedPageIds) {
    const p = pageById.get(id)!;
    const k = `${voiceNameId(p)}|scan-only`;
    const existing = adhocByKey.get(k);
    if (existing) {
      existing.pages.push(p.page);
    } else {
      adhocByKey.set(k, {
        key: k,
        label: sharedVoiceHeading(p),
        raw: "",
        pages: [p.page],
        sortName: p.name.toLowerCase(),
        sortVoice: p.voice,
        group: p.group,
        source: "scan-only",
        isStructurallyShort: false,
        isMissing: false,
        isOptional: false,
        missingRehearsalLetters: null,
        instrument: { name: p.name, key: p.key, voice: p.voice, clef: p.clef, part: p.part },
      });
    }
  }
  for (const row of adhocByKey.values()) row.pages = sortPages(row.pages);

  const siblingHasPages = new Map<string, boolean>();
  for (const row of [...augmentedRows, ...adhocByKey.values()]) {
    if (row.pages.length === 0) continue;
    const k = `${row.sortName}|${row.sortVoice}`;
    siblingHasPages.set(k, true);
  }
  // A shared part (one sheet whose label names several instruments) with
  // pages covers the list's lines for those instruments: "Trombones / Baritone
  // BC / Bassoon" is the trombone, the baritone and the bassoon part, so none
  // of the three is missing. Every voice number and clef of a named
  // instrument counts as covered: the label does not say which it replaces.
  const coveredByShared = new Set<string>();
  for (const row of [...overviewRows, ...augmentedRows, ...adhocByKey.values()]) {
    if (row.pages.length === 0 || !isSharedPart(row.instrument.name)) continue;
    for (const name of sharedPartNames(row.instrument.name)) coveredByShared.add(name);
  }
  // A list line that names a whole family ("SAXES", read as the generic
  // saxophone) is covered by any part of that family: the alto, tenor and
  // baritone sax pages are the saxes.
  const groupsWithPages = new Set<string>();
  for (const row of [...overviewRows, ...augmentedRows, ...adhocByKey.values()]) {
    if (row.pages.length > 0) groupsWithPages.add(getInstrumentGroup(row.instrument.name));
  }
  const isOverviewCovered = (row: InstrumentRow) => {
    if (row.source !== "overview") return false;
    if (row.pages.length > 0) return false;
    if (coveredByShared.has(row.instrument.name)) return true;
    if (FAMILY_NAMES.has(row.sortName) && groupsWithPages.has(getInstrumentGroup(row.instrument.name))) return true;
    return siblingHasPages.get(`${row.sortName}|${row.sortVoice}`) === true;
  };

  const visibleOverviewRows = overviewRows.filter((r) => !isOverviewCovered(r));
  for (const row of visibleOverviewRows) {
    if (
      row.source === "overview" &&
      row.pages.length === 0 &&
      !row.isOptional
    ) {
      row.isMissing = true;
    }
  }

  const foundRows = [...augmentedRows, ...adhocByKey.values()];
  // An instrument list says what is missing better than the part numbers do.
  const missingParts = overviewEntries.length > 0 ? [] : missingPartRows(foundRows, pages);
  const allRows: InstrumentRow[] = [...visibleOverviewRows, ...foundRows, ...missingParts];

  const rowsWithPages = allRows.filter((r) => r.pages.length > 0);
  const lettersByRow = new Map<string, string[] | null>(
    rowsWithPages.map((r) => [r.key, voiceLetters(r)]),
  );
  // Only voices with KNOWN letters enter the consensus — a voice whose
  // pages couldn't be analysed has nothing to vote with, and counting it
  // as "no letters" would both dilute the majority and set the voice up
  // for a false flag.
  const consensusInput: Array<{ voiceLetters: ReadonlyArray<string> }> = [];
  for (const r of rowsWithPages) {
    const letters = lettersByRow.get(r.key);
    if (letters) consensusInput.push({ voiceLetters: letters });
  }
  const consensus = computeSetLetterConsensus(consensusInput);

  const voiceInputs = rowsWithPages.map((r) => ({
    totalStaves: voiceTotalStaves(r),
    hasStaffData: voiceHasStaffData(r),
    hasFinalBarline: voiceHasFinalBarline(r),
    hasSequenceGap: voiceHasSequenceGap(r),
  }));
  const threshold = computeStaffShortThreshold(voiceInputs);
  const songsByRow = missingSongs(
    rowsWithPages.map((r) => ({ key: r.key, pageSongs: r.pages.map((p) => p.analysis?.pageOrder?.songs ?? []) })),
    rowsWithPages.some((r) => isSongBookVoice(r.pages)),
  );
  for (const row of allRows) {
    if (row.pages.length === 0) continue;
    const rowVoiceLetters = lettersByRow.get(row.key) ?? null;
    // Unknown letters → no claim on this signal, in either direction.
    row.missingRehearsalLetters =
      rowVoiceLetters === null
        ? null
        : deriveMissingRehearsalLetters(rowVoiceLetters, consensus);
    const rowMissingSongs = songsByRow.get(row.key);
    if (rowMissingSongs) row.missingSongs = rowMissingSongs;
    row.isStructurallyShort = isVoiceStructurallyShort(
      {
        hasMissingSongs: rowMissingSongs !== undefined,
        totalStaves: voiceTotalStaves(row),
        hasStaffData: voiceHasStaffData(row),
        hasFinalBarline: voiceHasFinalBarline(row),
        hasSequenceGap: voiceHasSequenceGap(row),
        missingPagesLikely:
          rowVoiceLetters === null
            ? false
            : missingLettersIndicateMissingPages(rowVoiceLetters, consensus),
      },
      threshold,
    );
  }

  // Stable order: family → name → voice, never floating missing voices to the
  // front. Visual stability matters more than surfacing gaps first — a voice
  // must not jump position the moment a page is assigned to it. The assign
  // board uses the same ordering so the two surfaces always agree.
  rememberSharedLabels(allRows);
  disambiguateByClef(allRows);
  const sections = groupRowsBySection(allRows);
  // An optional part with no scan is neither found nor missing, so it stays
  // out of the ratio and the segmented bar. Its row still shows in the
  // sections, and the voice list has it, so a page can be put on it. The same holds for a voice a
  // person made by hand that has no page yet.
  const isUnfilledOptional = (r: InstrumentRow) =>
    (r.isOptional || r.source === "manual") && r.pages.length === 0;
  const orderedRows = sections
    .flatMap((s) => s.rows)
    .filter((r) => !isUnfilledOptional(r));

  const missingRows = [
    ...overviewRows.filter((r) => r.pages.length === 0 && !isOverviewCovered(r) && !r.isOptional),
    ...missingParts,
  ];
  const totalCount =
    overviewRows.filter((r) => !isUnfilledOptional(r)).length +
    augmentedRows.filter((r) => !isUnfilledOptional(r)).length +
    adhocByKey.size +
    missingParts.length;
  const foundCount = totalCount - missingRows.length;
  const missingNames = missingRows.map((r) => r.label);
  const shortNames = allRows
    .filter((r) => r.isStructurallyShort)
    .map((r) => r.label);

  return {
    sections,
    orderedRows,
    foundCount,
    totalCount,
    missingNames,
    shortNames,
    hasExpected: true,
    hasOverview: overviewEntries.length > 0,
    hasFlexParts: overviewEntries.length === 0 && foundRows.some((r) => r.pages.length > 0 && r.instrument.part !== undefined),
  };
}

export function computeVoiceValidationSummary(
  expectedInstruments: ExpectedInstrument[] | null,
  pages: PageEntry[],
): VoiceValidationSummary {
  const hasExpected =
    expectedInstruments !== null && expectedInstruments.length > 0;
  const built = hasExpected
    ? buildExpectedSections(expectedInstruments, pages)
    : buildPageSummary(pages);
  const scoreRow = buildScoreRow(pages);
  // Part pages with no voice yet are parts all the same: not a score alone.
  const scoreOnly =
    scoreRow !== null &&
    built.sections.every((s) => s.rows.every((r) => r.pages.length === 0)) &&
    unplacedPages(built.sections, pages, scoreRow).length === 0;
  const summary = scoreOnly ? withoutEmptyVoices(built) : built;
  return {
    ...summary,
    unplacedCount: unplacedPages(summary.sections, pages, scoreRow).length,
    scoreRow,
    scoreOnly,
  };
}

/** The score's pages as one row, "Partitur", in scan order. */
function buildScoreRow(pages: PageEntry[]): InstrumentRow | null {
  const scorePages = pages.filter((p) => p.pageCategory === "score");
  if (scorePages.length === 0) return null;
  return {
    key: SCORE_ROW_KEY,
    label: "Partitur",
    raw: "",
    pages: [...scorePages].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)),
    sortName: "",
    sortVoice: 0,
    group: "dirigent",
    source: "scan-only",
    isStructurallyShort: false,
    isMissing: false,
    isOptional: false,
    missingRehearsalLetters: null,
    instrument: { name: "", key: "", voice: 0 },
    isScore: true,
  };
}

/** A set with only a score: the voices the score names are not missing, so
 *  their empty rows go. A voice made by hand stays: a person added it. */
function withoutEmptyVoices(summary: VoiceRowsSummary): VoiceRowsSummary {
  const sections = summary.sections
    .map((s) => ({ ...s, rows: s.rows.filter((r) => r.source === "manual") }))
    .filter((s) => s.rows.length > 0);
  const orderedRows = sections.flatMap((s) => s.rows).filter((r) => r.pages.length > 0);
  return {
    ...summary,
    sections,
    orderedRows,
    foundCount: 0,
    totalCount: 0,
    missingNames: [],
    shortNames: [],
  };
}

function buildPageSummary(pages: PageEntry[]): VoiceRowsSummary {
  const sections = buildPageSections(pages);
  const orderedRows = sections.flatMap((s) => s.rows);
  const missing = orderedRows.filter((r) => r.isMissing);
  return {
    sections,
    orderedRows,
    foundCount: orderedRows.length - missing.length,
    totalCount: orderedRows.length,
    missingNames: missing.map((r) => r.label),
    shortNames: [],
    hasExpected: false,
    hasOverview: false,
    hasFlexParts: orderedRows.some((r) => r.pages.length > 0 && r.instrument.part !== undefined),
  };
}

/**
 * The pages with no voice: what the set's page lists under "Ukategorisert",
 * and what the status warns about ("5 ukategorisert"). A page is unplaced
 * when it is shown (not ignored, not a duplicate of another page), sits in no
 * voice row nor the score row, and is neither a cover nor an overview page.
 *
 * Asking the rows, not the page's category, also catches a page marked
 * "instrument" that has no voice or whose voice has no row: it would
 * otherwise show nowhere. The section and the stored count both come from
 * here, so they cannot disagree.
 */
export function unplacedPages(
  sections: ReadonlyArray<GroupedSection>,
  pages: ReadonlyArray<PageEntry>,
  scoreRow: InstrumentRow | null = null,
): PageEntry[] {
  const inRow = new Set(
    [...sections.flatMap((s) => s.rows), ...(scoreRow ? [scoreRow] : [])].flatMap((r) =>
      r.pages.map((p) => p.id),
    ),
  );
  return pages.filter(
    (p) =>
      !p.ignoredAt &&
      !p.duplicateOfId &&
      p.pageCategory !== "cover" &&
      p.pageCategory !== "overview" &&
      !inRow.has(p.id),
  );
}

/** The pages the voice table shows, each once: every page that sits in a
 *  voice's row or in the score row, the pages page review counts. Overview,
 *  cover and voiceless pages are not among them. */
export function voiceRowPages(summary: VoiceValidationSummary): PageEntry[] {
  const byId = new Map<string, PageEntry>();
  for (const page of summary.scoreRow?.pages ?? []) byId.set(page.id, page);
  for (const section of summary.sections) {
    for (const row of section.rows) {
      for (const page of row.pages) byId.set(page.id, page);
    }
  }
  return [...byId.values()];
}

/** Whether some voice (or the score) has an approved page: "Last opp til
 *  Styreportalen" sends each voice with its approved pages, so without one
 *  the default upload would send nothing. */
export function hasApprovedPage(summary: VoiceValidationSummary): boolean {
  return voiceRowPages(summary).some((page) => countPageReview([page]).approved > 0);
}

/** DOM id for a voice row, so a link can scroll to it. */
export function voiceRowDomId(rowKey: string): string {
  return `voice-row-${rowKey.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
}
