import { cleanOcrCreditNames } from "../../credit-names.js"
import Anthropic from "@anthropic-ai/sdk"
import { recordLlmCall } from "@notegruva/telemetry"
import { aiAllowed } from "@notegruva/vlm"
import type { Clef, Credits, FlexPart, PageType, InstrumentGroupKey, InstrumentEntry, TurnedLine } from "@notegruva/parser"
import {
  barNumberHint,
  footerPageNumber,
  getInstrumentGroup,
  getInstrumentGroupDefinition,
  hasCopyrightFooter,
  hasScoreKeyword,
  hasVariableClef,
  isSharedPart,
  marginPageNumber,
  readCutLabel,
  sharedPartNames,
  songNumbers,
} from "@notegruva/parser"
import { hammingDistance } from "@notegruva/image"
import type { ImageType } from "../../clean/types.js"
import type { InstrumentSummary } from "./validate-stage.js"
import type { OcrLine } from "./extract-stage.js"
import { normalizeTitle, titlesMatch } from "../group-pages.js"
import { sheetBackParts } from "../sheet-backs.js"
import { applyFlexParts } from "../flex-parts.js"

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface AnalyzeFileInput {
  fileId: string
  ocrText: string
  lines: OcrLine[]
  /** Denoised OCR lines before spatial filtering. Used for instrument matching
   *  on conductor-score pages where instrument labels sit inside music regions. */
  rawLines?: OcrLine[]
  pageHeight: number
  isDuplicate: boolean
  /** Pre-computed dHash hex from the extract stage; used for visual outlier detection. */
  imageHash?: string
  /** Saturation-based visual classification from the orient stage. Used to veto
   *  false-positive cover classifications on pure-notation pages where OCR
   *  artifacts (rehearsal marks, symbols) get mistaken for a title. */
  imageType?: ImageType
  /** Clef detected by template matching; passed through to the parser as a
   *  fallback when the OCR'd header text lacks clef info. */
  detectedClef?: Clef
  /** Lines OCR read with the page turned (extract stage), where a score's
   *  staff labels printed on their side are read. */
  turnedLines?: TurnedLine[]
  /** Where the page sits in the PDF it came from, which tells the two sides of
   *  a sheet. Left out for an image file and for a page cut into several parts. */
  sheet?: { sourceId: string; pageNumber: number }
  /** The voice a person put the page on. The page itself is not touched here;
   *  the back of its sheet follows it. */
  placedOn?: PagePart
}

/** A part as a page is filed under it. */
export interface PagePart {
  name: string
  key: string
  voice: number
  /** Only a voice a person made has one the name does not tell. */
  group?: InstrumentGroupKey
  clef?: Clef
  label?: string
}

export interface AnalyzeStageInput {
  files: AnalyzeFileInput[]
  /** Which note set this is for; stamped on the `llm.call` cost row. */
  context?: { noteSetId?: string }
}

/** A page's own evidence of where it sits in its part, strongest first. */
export interface PageOrderHints {
  /** The printed page number: the label's marker, else a running footer,
   *  else a number alone in the margin. */
  page?: number
  /** The page prints the piece's credits ("Arranged by ...") or a copyright
   *  line in its footer: a part's first page. */
  first?: true
  /** The song numbers of a song book's headings ("5. Stille Nacht"), lowest
   *  first (`songNumbers` in the parser). */
  songs?: number[]
  /** `barNumberHint`: rises from page to page of one part. */
  bar?: number
}

export interface AnalyzePageResult {
  fileId: string
  /** Canonical instrument name; for a shared part every name on its label
   *  joined with "+" (`sharedPartNames` in @notegruva/parser). */
  instrument: string
  /** The printed label of a shared part ("Trombones / Baritone BC /
   *  Bassoon"): the voice's name in the voice table. */
  label?: string
  key: string
  voice: number
  pageType: PageType | null
  group: InstrumentGroupKey
  /** Clef when the page disambiguates between same-name parts (e.g. Baritone
   *  bass clef vs treble clef). Populated from the parser's OCR clef token
   *  or from the extract stage's template-detected clef. */
  clef?: Clef
  /** The part of a flex set the sheet plays ("3", "super", "solo 1"): with
   *  the instrument it makes the voice. Only on the pages of a flex set. */
  part?: string
  /** How many numbered parts the piece has, on a page that lists them (a flex
   *  score, the info sheet of a flex series). Only in a flex set. */
  partCount?: number
  /** 1-based physical page number within the voice. Undefined = page 1.
   *  Only a number printed with words counts (the label's marker or a running
   *  footer), because two scans with different numbers are never folded. */
  pageIndex?: number
  /** What the page itself says about its place in its part, for the order
   *  of a voice's pages (docs/spec.md, *Page order within a voice*). Read on
   *  every page, with or without a voice. */
  pageOrder?: PageOrderHints
  /** The title the parser read on this page ("" when none). Part headers
   *  repeat the piece's title, so the per-page reading tells pieces apart
   *  (piece-cluster-stage.ts). */
  title: string
  /** Arranger names the parser found on this page. */
  arrangers: string[]
}

export interface OverviewInstrument {
  name: string
  key: string
  voice: number
  group: InstrumentGroupKey
  clef?: Clef
  /** The original OCR text from the overview page for this instrument. */
  raw: string
  /** The printed label when the list line names several instruments ("C
   *  Flute-Piccolo"): one shared part. */
  label?: string
}

export interface AnalyzeStageOutput {
  title: string
  credits: Credits
  /** Additional metadata extracted from cover/overview pages (fixed key set). */
  metadata: Record<string, string>
  pages: AnalyzePageResult[]
  instruments: InstrumentSummary[]
  /** Instruments detected on overview pages, preserving the raw OCR text. */
  overviewInstruments: OverviewInstrument[]
  /** The set is flexible music: its sheets have a `part`. */
  isFlex: boolean
  source: "llm" | "heuristic"
  /** Where the title came from: most pages' headers agreeing on it, the
   *  LLM, or the heuristic's cover / weak-vote pick. */
  titleSource: "headers" | "llm" | "heuristic"
  confidence: number
  /** Why the LLM metadata call was skipped or failed, when the title and
   *  credits fell back to the heuristic. The caller reports it. */
  llmError?: string
}

// ---------------------------------------------------------------------------
// Allowed loose metadata keys
// ---------------------------------------------------------------------------

const ALLOWED_METADATA_KEYS = new Set([
  "year",
  "publisher",
  "copyright",
  "tempo",
  "genre",
  "difficulty",
  "catalog_number",
  "duration",
  "notes",
])

/**
 * Explicit OCR clef markers in an instrument entry's raw text: Vision symbol
 * tokens, parenthetical disambiguators, a written-out "Treble Clef" / "Bass
 * Clef", or bare B.C./T.C. abbreviations. When
 * one of these is present we trust the clef came from real OCR, not from the
 * page-clef template fallback — which matters on cover pages where the
 * fallback can mis-stamp a clef pulled from a stray glyph in the title art.
 */
const OCR_CLEF_MARKER_PATTERN =
  /\[(?:treble|bass|c|percussion)-clef\]|\(\s*[bt]\.?\s*c\.?\s*\)|\b(?:treble|bass)\s+clef\b|\b[bt]\.\s*c\.?(?!\w)/i

/**
 * Whether two overview entries of the same name and voice can be the same
 * part as far as their clefs go. Two clefs must agree. A clef on one entry
 * and none on the other is a different edition, except across pages for an
 * instrument with T.C. and B.C. editions (`hasVariableClef`: baritone,
 * euphonium), where a bare "Baritone" on a cover may well be the list's
 * "Baritone T.C.". On one list page the two are always separate lines, so
 * separate parts. Every other instrument has one fixed clef, so a label
 * that prints one is the other edition. Seen on a "World Parts" list that
 * printed "Tuba", "Tuba in Eb Treble Clef" and "Tuba in Bb Treble Clef":
 * the first two had merged into one "Tuba (Eb)".
 */
function overviewClefsCompatible(
  name: string,
  a: Clef | undefined,
  b: Clef | undefined,
  samePage: boolean,
): boolean {
  if (a === b) return true
  if (a && b) return false
  return !samePage && hasVariableClef(name)
}

/**
 * Descriptive cover prose: ensemble keywords ("Concert Band", "Janitsjar"),
 * "Solo with/for", or series labels ("Instrumental Solo Series"). Used by the
 * visual-promote rule to distinguish a real English-language cover ("Bb
 * Trumpet Solo with Concert Band / Arranged by Art Dedrick") from a music
 * page whose per-voice publisher header reads "Title / Arranged by X /
 * INSTRUMENT" — both have imageType=cover (the music page if its staff count
 * fell below the structural threshold, e.g. a single-line percussion part)
 * and only-arranger credits, so the matched-instrument-from-prose check is
 * the only signal that separates them.
 */
const COVER_PROSE_PATTERN =
  /\b(?:concert|symphonic|wind|brass|marching|fanfare|school|military|jazz|stage|string|youth)[\s-]+(?:band|ensemble|orchestra|choir|korps)\b|\b(?:janitsjar(?:orkester|korps)?|brassband|musikkorps|skolekorps)\b|\bsolo\s+(?:with|for)\b|\binstrumental\s+solo\s+series\b/i

// ---------------------------------------------------------------------------
// Visual outlier detection via dHash
// ---------------------------------------------------------------------------

interface VisualOutlierResult {
  fileId: string
  medianDistance: number
  isOutlier: boolean
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

/**
 * Detect pages that are visual outliers — their dHash is far from the majority.
 * Uses median-of-distances with MAD-based threshold. Requires >= 3 pages with
 * hashes; returns all non-outlier for fewer pages or missing hashes.
 */
export function detectVisualOutliers(
  files: ReadonlyArray<{ fileId: string; imageHash?: string }>,
): VisualOutlierResult[] {
  const withHashes = files
    .filter((f): f is { fileId: string; imageHash: string } => typeof f.imageHash === "string")
    .map((f) => ({ fileId: f.fileId, hash: BigInt(`0x${f.imageHash}`) }))

  if (withHashes.length < 3) {
    return files.map((f) => ({ fileId: f.fileId, medianDistance: 0, isOutlier: false }))
  }

  const fileMedians = withHashes.map((page, i) => {
    const dists: number[] = []
    for (let j = 0; j < withHashes.length; j++) {
      if (i !== j) dists.push(hammingDistance(page.hash, withHashes[j].hash))
    }
    return { fileId: page.fileId, medianDistance: median(dists) }
  })

  const allMedians = fileMedians.map((fm) => fm.medianDistance)
  const groupMedian = median(allMedians)
  const mad = median(allMedians.map((m) => Math.abs(m - groupMedian)))
  const threshold = Math.max(groupMedian + 3 * Math.max(mad, 1), 10)

  const resultMap = new Map<string, VisualOutlierResult>()
  for (const fm of fileMedians) {
    resultMap.set(fm.fileId, { ...fm, isOutlier: fm.medianDistance > threshold })
  }

  return files.map((f) => resultMap.get(f.fileId) ?? { fileId: f.fileId, medianDistance: 0, isOutlier: false })
}

// ---------------------------------------------------------------------------
// LLM prompt
// ---------------------------------------------------------------------------

const SYSTEM_PROMPT = `You are a sheet music metadata extractor. You receive OCR text from cover, overview, or poster pages of a marching band note set. Extract the note set's title, credits, and any additional metadata.

Return a single JSON object with this exact structure:
{
  "title": "string — the title of the piece",
  "credits": {
    "composers": ["string array"],
    "lyricists": ["string array"],
    "arrangers": ["string array"],
    "recordingArtists": ["string array"]
  },
  "metadata": {
    "key": "value — additional metadata found on these pages"
  },
  "confidence": 0.0
}

Rules:
- Normalize casing: OCR text is often ALL CAPS or inconsistently cased. Normalize all returned text to natural casing. For titles, use sentence case (capitalize the first letter, lowercase the rest — unless a word is a proper noun or acronym). For person names, capitalize normally (e.g., "John Smith", not "JOHN SMITH" or "john smith"). Do not reproduce the OCR casing verbatim.
- Title: correlate partial titles across pages if multiple are provided. A long title may be split across two consecutive lines on a cover (e.g. "DET GÅR ET FESTTOG" / "GJENNOM LANDET!") — join them when they share visual styling and read as one phrase. Ensemble / series / grade designations like "Concert Band", "Wind Ensemble", "Brass Band", "Symphonic Band", "Janitsjar", "Full Score", "Grade 3" are NEVER the song title — they describe the target ensemble or difficulty and are often rendered larger than the title itself on covers. A descriptive subtitle line (e.g. "Jubileumssang for Grunnlovsjubileet 2014") below the title is also not the title.
- Credits: look for "arranged by", "arr.", "composed by", "words by", "as recorded by" etc. Return ONLY the person's name — strip prefixes like "by", "arranged by", "arr." from the value. Deduplicate misspellings and pick the most common/correct spelling. Each person should appear only once.
- Never invent or guess credits. Every name in composers / lyricists / arrangers / recordingArtists MUST come from an explicit credit line on the page. Tempo markings ("Light and Spiritedly", "Andante", "Allegro moderato"), dynamic and expression markings, instrument names, song titles, publisher names, and copyright-notice text are NEVER credits — never extract those into any name field. If nothing on the page credits a composer, leave composers empty (subject to the Traditional rule below).
- Traditional pieces: when the title is a well-known traditional folk song, hymn, anthem, or public-domain melody (examples: "Loch Lomond", "Greensleeves", "Amazing Grace", "Auld Lang Syne", "Danny Boy", "Scarborough Fair", "Shenandoah", "Wayfaring Stranger", "Battle Hymn of the Republic", "When the Saints Go Marching In", "Swing Low, Sweet Chariot") and no composer is credited on the provided pages, return composers: ["Traditional"]. Be conservative — only apply this when you are confident the piece is genuinely traditional / public-domain, not when a known composer's work merely sounds folk-like. An arranger credit alone (e.g. "arranged by Sammy Nestico") does not contradict a Traditional source.
- Norwegian credit forms — treat these as equivalents: "Musikk:" or "Musikk av" → composers; "Tekst:" or "Tekst av" → lyricists; "Tekst og musikk av" → both composers AND lyricists; "Arrangert av" or "Arrangert for <ensemble> av <name>" → arrangers (the ensemble phrase between "Arrangert" and "av" is target instrumentation, not a person).
- Multiple roles often share one line, separated by "." or ",". Example: "Musikk: Carl-Andreas Næss. Tekst: Grethe Myhre Skottene" → composer "Carl-Andreas Næss", lyricist "Grethe Myhre Skottene". Do not let one role's name swallow the next.
- metadata: extract any additional information found on these pages. Use ONLY these keys: year (publication/copyright year), publisher (publishing company), copyright (copyright notice text), tempo (tempo marking), genre (musical genre/style), difficulty (difficulty level), catalog_number (publisher catalog/order number), duration (duration if indicated), notes (other relevant notes). Only include keys you actually find — do not invent values.
- Confidence: 0.0 to 1.0 reflecting how confident you are in the overall extraction.
- Return ONLY the JSON object, no markdown fences, no commentary.`

/** Strip machine-generated symbol tokens (clef/key) from OCR text. */
function stripSymbolTokens(text: string): string {
  return text.replace(/\[(treble|bass|c|percussion)-clef\]/gi, "").replace(/\[key:[A-Ga-g][b#]?\]/g, "").replace(/  +/g, " ").trim()
}

/** Strip symbol tokens from all files' ocrText in-place so both LLM and heuristic paths get clean text. */
function sanitizeInput(input: AnalyzeStageInput): AnalyzeStageInput {
  return {
    files: input.files.map((f) => ({
      ...f,
      ocrText: stripSymbolTokens(f.ocrText),
    })),
  }
}

export function buildUserMessage(files: AnalyzeFileInput[]): string {
  const parts: string[] = []
  for (const f of files) {
    if (f.isDuplicate) continue
    const rawJoined = f.rawLines?.map((l) => l.text).join("\n").trim() ?? ""
    const text = f.ocrText || "(no OCR text)"
    // The spatial filter that produces ocrText is tuned for metadata-on-top,
    // notation-on-bottom. On back-cover / "Dear Director" pages the
    // instrumentation and credits sit below the fold, so ocrText is thin.
    // When rawLines carry substantially more text, append them so title /
    // credits extraction isn't flying blind.
    const rawIsMuchLonger =
      rawJoined.length > 0 && rawJoined.length > f.ocrText.length * 3
    const body = rawIsMuchLonger
      ? `${text}\n\n--- additional OCR lines (below-the-fold) ---\n${rawJoined}`
      : text
    parts.push(`=== FILE: ${f.fileId} ===\n${body}`)
  }
  return parts.join("\n\n")
}

// ---------------------------------------------------------------------------
// LLM call
// ---------------------------------------------------------------------------

/** Metadata-only result from the LLM call. */
interface LlmMetadataResult {
  title: string
  credits: Credits
  metadata: Record<string, string>
  confidence: number
}

async function callLlmMetadata(
  files: AnalyzeFileInput[],
  apiKey: string,
  model: string,
  context: { noteSetId?: string } = {},
): Promise<LlmMetadataResult | null> {
  const client = new Anthropic({ apiKey })

  // One `llm.call` row per call, with the tokens Anthropic billed, so the
  // analyze LLM shows up in the per-note-set cost next to the vision calls.
  const start = performance.now()
  const detail = { task: "analyze-metadata", provider: "anthropic", model }
  let response: Anthropic.Message
  try {
    response = await client.messages.create({
      model,
      max_tokens: 4096,
      messages: [
        {
          role: "user",
          content: buildUserMessage(files),
        },
      ],
      system: SYSTEM_PROMPT,
    })
  } catch (err) {
    recordLlmCall(context, detail, performance.now() - start, false, err)
    throw err
  }
  recordLlmCall(
    context,
    {
      ...detail,
      model: response.model,
      usage: {
        inputTokens: response.usage.input_tokens ?? 0,
        outputTokens: response.usage.output_tokens,
        cacheReadTokens: response.usage.cache_read_input_tokens ?? 0,
        cacheWriteTokens: response.usage.cache_creation_input_tokens ?? 0,
      },
    },
    performance.now() - start,
    true,
  )

  const textBlock = response.content.find((block) => block.type === "text")
  if (!textBlock) return null

  return parseLlmMetadataResponse(textBlock.text)
}

// ---------------------------------------------------------------------------
// JSON parsing with type narrowing (no `any`)
// ---------------------------------------------------------------------------

/** Strip ```json or ``` code fences that Haiku occasionally wraps around the
 *  JSON despite the explicit "no markdown fences" instruction. Returns the
 *  inner content trimmed; if no fence is present, returns the input as-is. */
function stripCodeFence(text: string): string {
  const fenced = text.match(/^\s*```(?:json)?\s*\n?([\s\S]*?)\n?\s*```\s*$/i)
  return fenced ? fenced[1].trim() : text.trim()
}

export function parseLlmMetadataResponse(raw: string): LlmMetadataResult | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(stripCodeFence(raw))
  } catch {
    return null
  }

  if (typeof parsed !== "object" || parsed === null) return null

  const obj = parsed as Record<string, unknown>

  const title = typeof obj.title === "string" ? obj.title : ""
  const confidence = typeof obj.confidence === "number" ? obj.confidence : 0

  // Parse credits
  const rawCredits = typeof obj.credits === "object" && obj.credits !== null
    ? obj.credits as Record<string, unknown>
    : {}
  const credits: Credits = {
    composers: toStringArray(rawCredits.composers),
    lyricists: toStringArray(rawCredits.lyricists),
    arrangers: toStringArray(rawCredits.arrangers),
    recordingArtists: toStringArray(rawCredits.recordingArtists),
  }

  // Parse metadata (loose key-value pairs, filtered to allowed keys)
  const rawMetadata = typeof obj.metadata === "object" && obj.metadata !== null
    ? obj.metadata as Record<string, unknown>
    : {}
  const metadata: Record<string, string> = {}
  for (const [key, value] of Object.entries(rawMetadata)) {
    if (typeof value === "string" && value.trim() && ALLOWED_METADATA_KEYS.has(key)) {
      metadata[key] = value.trim()
    }
  }

  return { title, credits, metadata, confidence }
}

function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((v): v is string => typeof v === "string")
}

// ---------------------------------------------------------------------------
// Instrument grouping
// ---------------------------------------------------------------------------

function groupInstruments(pages: AnalyzePageResult[]): InstrumentSummary[] {
  const map = new Map<string, InstrumentSummary>()

  for (const p of pages) {
    if (p.pageType !== "instrument" || !p.instrument) continue
    const id = `${p.instrument}:${p.key}:${p.voice}`
    const existing = map.get(id)
    if (existing) {
      if (!existing.fileIds.includes(p.fileId)) {
        existing.fileIds.push(p.fileId)
      }
    } else {
      map.set(id, {
        name: p.instrument,
        key: p.key,
        voice: p.voice,
        fileIds: [p.fileId],
        group: p.group,
      })
    }
  }

  const instruments = [...map.values()]
  instruments.sort((a, b) => {
    const ga = getInstrumentGroupDefinition(a.group)
    const gb = getInstrumentGroupDefinition(b.group)
    return ga.sortOrder - gb.sortOrder || a.name.localeCompare(b.name) || a.voice - b.voice
  })
  return instruments
}

// ---------------------------------------------------------------------------
// Heuristic fallback
// ---------------------------------------------------------------------------

function hasCredits(credits: Credits): boolean {
  return credits.composers.length > 0
    || credits.lyricists.length > 0
    || credits.arrangers.length > 0
    || credits.recordingArtists.length > 0
}

/**
 * Pick the entry that identifies an instrument page. Normally the first
 * parsed entry, but a percussion part page lists its component instruments
 * ("Percussion II: Finger Cymbals / Bells") — when every entry is
 * percussion-family and one of them is the "percussion" umbrella, the
 * umbrella is the part's identity; the sub-names are equipment, not voices.
 */
export function pickPageInstrument(
  instruments: InstrumentEntry[],
): InstrumentEntry | undefined {
  const first = instruments[0]
  if (!first) return undefined
  const allPercussion = instruments.every(
    (i) => getInstrumentGroup(i.name) === "slagverk",
  )
  if (!allPercussion) return first
  return instruments.find((i) => PERCUSSION_UMBRELLAS.has(i.name)) ?? first
}

/** Percussion part names that list their equipment after them. */
const PERCUSSION_UMBRELLAS = new Set(["percussion", "mallet percussion"])

/** True when every name of `part` is in `whole`, in the same order, and
 *  `whole` names more. */
function isPartOfLabel(part: string[], whole: string[]): boolean {
  if (part.length >= whole.length) return false
  let at = 0
  for (const name of whole) if (name === part[at]) at++
  return at === part.length
}

/**
 * Give a shared part that was read with a line of its label lost the voice of
 * the full label. One sheet's label "Trombones / Baritone BC / Bassoon" reads
 * as "Baritone BC / Bassoon" on a scan where OCR missed the first line; left
 * alone that scan is another voice than the other scans of the same sheet.
 *
 * A page moves only when it is itself a shared part (two or more names), its
 * names are in one other shared part of the set in the same order, and the
 * voice number is the same. A plain "Bassoon" page never moves: the set can
 * have a bassoon part of its own.
 *
 * Two pages that print different flex parts are two sheets: "C Trombone /
 * Baritone 1", Part 3, is no scan of "C Trombone / Baritone 2, String Bass",
 * Part 4. `parts` holds what each page prints, by file id.
 */
export function foldPartialSharedParts(
  pages: AnalyzePageResult[],
  parts: ReadonlyMap<string, FlexPart | undefined> = new Map(),
): AnalyzePageResult[] {
  const shared = pages.filter((p) => p.pageType === "instrument" && isSharedPart(p.instrument))
  if (shared.length < 2) return pages
  return pages.map((page) => {
    if (!shared.includes(page)) return page
    const names = sharedPartNames(page.instrument)
    const part = parts.get(page.fileId)
    const samePart = (o: AnalyzePageResult) => {
      const other = parts.get(o.fileId)
      return !part || !other || part === other
    }
    const fuller = shared.filter(
      (o) =>
        o.voice === page.voice &&
        samePart(o) &&
        (!o.key || !page.key || o.key === page.key) &&
        isPartOfLabel(names, sharedPartNames(o.instrument)),
    )
    const targets = new Set(fuller.map((o) => o.instrument))
    if (targets.size !== 1) return page
    const target = fuller[0]
    // The clef goes with the label's first instrument, so it is the full
    // label's: a clef read for "Baritone BC" says nothing about "Trombones".
    const { clef: _partialClef, label: _partialLabel, ...rest } = page
    return {
      ...rest,
      instrument: target.instrument,
      group: target.group,
      key: page.key || target.key,
      ...(target.label ? { label: target.label } : {}),
      ...(target.clef ? { clef: target.clef } : {}),
    }
  })
}

/** What a page's label says about percussion, for `separateEquipmentParts`. */
export interface PercussionLabel {
  /** The label is a stacked block of equipment names with no "Percussion"
   *  line: the names (`InstrumentEntry.equipment`). */
  equipmentOnly: boolean
  /** Every percussion instrument the page's label names, the umbrella left out. */
  names: string[]
}

/**
 * Give a percussion part that is labelled by its equipment only its own voice
 * when the set also has a printed "Percussion" part.
 *
 * The parser reads a stacked block of percussion names with no "Percussion"
 * line ("Snare Drum" / "Bass Drum") as the percussion part, voice 1, so that
 * scans of one page read with different lines of the block stay one voice. In
 * a set where another sheet is labelled "Percussion" (cymbals and the rest)
 * the two then shared a voice and showed as its page 1 and 2 ("Little Drummer
 * Boy", 2026-12-04). They are two sheets for two players.
 *
 * The equipment pages of a voice move, together, to the first percussion
 * voice number the set does not use, when:
 *
 *  - a printed "Percussion" page of the same voice is a part's first page (it
 *    reads a title or an arranger, and no page number above 1),
 *  - one of the equipment pages is a first page too: two first pages are two
 *    parts, while a later page of the printed part can open with staff labels
 *    that read as an equipment block,
 *  - no printed "Percussion" page of that voice names any of the same
 *    equipment. "Percussion" over "Snare Drum" / "Bass Drum" with the first
 *    line lost on one scan is the same sheet, and stays.
 */
export function separateEquipmentParts(
  pages: AnalyzePageResult[],
  labels: ReadonlyMap<string, PercussionLabel>,
): AnalyzePageResult[] {
  const percussion = pages.filter((p) => p.pageType === "instrument" && p.instrument === "percussion")
  const isFirstPage = (p: AnalyzePageResult) =>
    (p.pageIndex ?? 1) === 1 && (p.title !== "" || p.arrangers.length > 0 || p.pageOrder?.first === true)
  const equipmentOnly = (p: AnalyzePageResult) => labels.get(p.fileId)?.equipmentOnly === true
  const slotOf = (p: AnalyzePageResult) => `${p.key}|${p.voice}`

  const moved = new Map<string, number>()
  const usedVoices = new Set(percussion.map((p) => p.voice))
  for (const slot of new Set(percussion.filter(equipmentOnly).map(slotOf))) {
    const inSlot = percussion.filter((p) => slotOf(p) === slot)
    const equipmentPages = inSlot.filter(equipmentOnly)
    const printed = inSlot.filter((p) => !equipmentOnly(p))
    if (!printed.some(isFirstPage) || !equipmentPages.some(isFirstPage)) continue
    const printedNames = new Set(printed.flatMap((p) => labels.get(p.fileId)?.names ?? []))
    const equipmentNames = equipmentPages.flatMap((p) => labels.get(p.fileId)?.names ?? [])
    if (equipmentNames.some((n) => printedNames.has(n))) continue
    let voice = 2
    while (usedVoices.has(voice)) voice++
    usedVoices.add(voice)
    for (const p of equipmentPages) moved.set(p.fileId, voice)
  }
  if (moved.size === 0) return pages
  return pages.map((p) => (moved.has(p.fileId) ? { ...p, voice: moved.get(p.fileId) ?? p.voice } : p))
}

/** A part's label is printed in this top share of the page (the same share
 *  as the parser's stacked label block). */
const CUT_LABEL_TOP_SHARE = 0.3

/** A line as other pages would print it: letters and digits only. */
const lineKey = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "")

/** The lines in the top share of a page, as OCR read them (unfiltered when
 *  the page has them: the label is often in the left margin). */
function topLines(file: AnalyzeFileInput): string[] {
  if (file.pageHeight <= 0) return []
  return (file.rawLines ?? file.lines)
    .filter((l) => l.centerY / file.pageHeight <= CUT_LABEL_TOP_SHARE)
    .map((l) => l.text)
}

/**
 * Give a music page whose label the scanner cut at the left edge the voice
 * the rest of the label names: "LARINET 3" is Clarinet 3 (set
 * `rgvFSS4Ao0BPPYCjjuIaz`, 2026-11-12). The parser reads no instrument on
 * such a page, so it showed under "Ukategorisert".
 *
 * What is left of a label does not say which instrument it was: "LARINET"
 * ends the clarinet's name and the alto and the bass clarinet's. So the set
 * decides. The page gets a voice only when exactly one voice the set knows
 * fits, from its other part pages and its instrument list: an instrument
 * whose name ends that way, with the voice number the line prints (any voice
 * when it prints none: a number in front of the name is cut off with it),
 * and not in another clef than the line prints. Two voices that fit, or the
 * same voice in two keys, clefs or editions, leave the page as it is.
 *
 * Only a page that reads no part at all (`pageType` null) is looked at, or
 * one read only as the family a cut word stood in front of ("ARITONE
 * SAXOPHONE" reads as a plain saxophone: `CutLabel.covers`). Only the top of
 * it, and never a line that another page with a voice prints too: that is the
 * piece's title or a tempo mark, not a label.
 */
export function completeCutLabels(
  pages: AnalyzePageResult[],
  overviewInstruments: OverviewInstrument[],
  files: AnalyzeFileInput[],
): AnalyzePageResult[] {
  const filesById = new Map(files.map((f) => [f.fileId, f]))
  /** A page read only as the family its cut label names more closely. */
  const familyOnly = (p: AnalyzePageResult): boolean => {
    const file = filesById.get(p.fileId)
    return !!p.instrument && !!file && topLines(file).some((t) => readCutLabel(t)?.covers === p.instrument)
  }
  const unread = pages.filter((p) => (p.pageType === null && !p.instrument) || familyOnly(p))
  if (unread.length === 0) return pages

  const read = pages.filter((p) => p.pageType === "instrument" && p.instrument)
  const known = [
    ...read.map((p) => ({ name: p.instrument, key: p.key, voice: p.voice, clef: p.clef })),
    ...overviewInstruments.map((o) => ({ name: o.name, key: o.key, voice: o.voice, clef: o.clef })),
  ]
  // Which read pages print each top line: a page's own label is no title.
  const printedOn = new Map<string, Set<string>>()
  for (const p of read) {
    const file = filesById.get(p.fileId)
    for (const line of file ? topLines(file) : []) {
      const key = lineKey(line)
      printedOn.set(key, (printedOn.get(key) ?? new Set()).add(p.fileId))
    }
  }
  const printedElsewhere = (line: string, fileId: string): boolean =>
    [...(printedOn.get(lineKey(line)) ?? [])].some((id) => id !== fileId)

  return pages.map((page) => {
    const file = filesById.get(page.fileId)
    if (!file || !unread.includes(page)) return page

    const found = topLines(file).flatMap((text) => {
      if (printedElsewhere(text, page.fileId)) return []
      const cut = readCutLabel(text)
      if (!cut) return []
      // A page read as a family is only made more exact by its own family.
      if (page.instrument && cut.covers !== page.instrument) return []
      const fits = known.filter(
        (v) =>
          cut.names.includes(v.name) &&
          (cut.voice === undefined || v.voice === cut.voice) &&
          (cut.clef === undefined || v.clef === undefined || v.clef === cut.clef),
      )
      const voices = new Set(fits.map((v) => `${v.name}|${v.voice}`))
      const keys = new Set(fits.flatMap((v) => (v.key ? [v.key] : [])))
      const clefs = new Set(fits.flatMap((v) => (v.clef ? [v.clef] : [])))
      // On an instrument with one fixed clef, a clef on a label is another
      // edition of the part ("B Trombone Treble Clef" next to "Trombone"),
      // so a voice with a clef and one without are two voices. On a baritone
      // or euphonium a missing clef is only a clef that was not read.
      const editions = new Set(fits.map((v) => (hasVariableClef(v.name) ? "" : (v.clef ?? ""))))
      if (voices.size !== 1 || keys.size > 1 || clefs.size > 1 || editions.size > 1) return []
      const [key = ""] = keys
      const [clef] = clefs
      return [{ name: fits[0].name, voice: fits[0].voice, key, clef, pageIndex: cut.pageIndex }]
    })
    // Two lines that name different voices say nothing.
    if (new Set(found.map((v) => `${v.name}|${v.voice}`)).size !== 1) return page

    const voice = found[0]
    const pageIndex = voice.pageIndex ?? footerPageNumber(file.rawLines ?? [], file.pageHeight)
    return {
      ...page,
      instrument: voice.name,
      key: voice.key,
      voice: voice.voice,
      pageType: "instrument" as const,
      group: getInstrumentGroup(voice.name),
      ...(voice.clef ? { clef: voice.clef } : {}),
      ...(pageIndex !== undefined ? { pageIndex } : {}),
      // The label's own marker ("ROMBONE 2 - 2") is the strongest page number.
      ...(voice.pageIndex !== undefined ? { pageOrder: { ...page.pageOrder, page: voice.pageIndex } } : {}),
    }
  })
}

/**
 * Give the back of a sheet the part its front prints (`sheetBackParts`). The
 * front may be a hidden copy, which is not among `pages`: `hidden` reads those.
 * Only a page that reads no part at all gets one, as in `completeCutLabels`.
 */
function completeSheetBacks(
  pages: AnalyzePageResult[],
  files: AnalyzeFileInput[],
  setTitle: string,
  hidden: (fileId: string) => { part: PagePart | null; pageType: PageType | null },
): AnalyzePageResult[] {
  const pagesById = new Map(pages.map((p) => [p.fileId, p]))
  const parts = sheetBackParts(
    files.flatMap((file) => {
      if (!file.sheet) return []
      const page = pagesById.get(file.fileId)
      const own = page
        ? {
            part: page.instrument
              ? { name: page.instrument, key: page.key, voice: page.voice, clef: page.clef, label: page.label }
              : null,
            pageType: page.pageType,
          }
        : hidden(file.fileId)
      return [
        {
          fileId: file.fileId,
          ...file.sheet,
          lines: (file.rawLines ?? file.lines).map((l) => l.text),
          part: file.placedOn ?? own.part,
          placed: file.placedOn !== undefined,
          notAPart: own.pageType === "cover" || own.pageType === "overview" || own.pageType === "score",
        },
      ]
    }),
    setTitle,
  )
  return pages.map((page) => {
    const part = parts.get(page.fileId)
    if (!part || page.pageType !== null || page.instrument) return page
    return {
      ...page,
      instrument: part.name,
      key: part.key,
      voice: part.voice,
      pageType: "instrument" as const,
      group: part.group ?? getInstrumentGroup(part.name),
      ...(part.label ? { label: part.label } : {}),
      ...(part.clef ? { clef: part.clef } : {}),
      // The front prints the title, so it is page 1 and this is page 2. Said
      // here, so voice dedupe never takes the two for scans of one page.
      pageIndex: page.pageOrder?.page ?? 2,
    }
  })
}

/**
 * On a full score every staff label is followed by the clef, key and time
 * signature, and the OCR sometimes glues a time-signature digit onto the
 * label: "Bass Trombone 3" and "Tuba 4" on a 3/4 score ("Den store stjerna",
 * 2026-11-16). Read as voices, they become expected parts no page can fill.
 *
 * A real voice number comes with its lower voices on the same list ("Horn
 * 1", "Horn 2", "Horn 3"). So an entry whose voice (2 or more) is only a
 * bare trailing digit, with no lower voice of the same instrument beside it,
 * is read as the unnumbered part (voice 1). So is a digit with a colon right
 * after the label ("Tbn. 2:52 b"): that is how OCR reads a bass clef. Ordinals
 * and Roman numerals ("3rd Trombone", "Trombone III") are left alone.
 *
 * On a score page (`isScore`), "beside it" is the same row of staves. Such a
 * page often prints two rows under each other, and the trombone of the other
 * row is this trombone again, not a lower voice of it ("Tbn.  2" over "Tbn.
 * 6 D", *New kids on the block*, 2026-12-23).
 */
export function dropStrayScoreVoices(entries: InstrumentEntry[], isScore = false): InstrumentEntry[] {
  return (isScore ? staffRows(entries) : [entries]).flatMap((row) =>
    row.map((entry) => {
      if (entry.voice < 2 || strayDigit(entry) !== entry.voice) return entry
      // A solo voice (SOLO_VOICE, 0) counts as lower: "Solo Cornet" then
      // "Cornet 2" is a real second cornet.
      const hasLowerVoice = row.some((other) => other.name === entry.name && other.voice < entry.voice)
      return hasLowerVoice ? entry : { ...entry, voice: 1 }
    }),
  )
}

/** The digit of a label that can be a time signature or a clef. */
function strayDigit(entry: InstrumentEntry): number | null {
  // A digit glued to a letter ("Clarinet in B3") is the label's own voice.
  const trailing = /(?:^|\s)(\d)\s*$/.exec(entry.raw)
  // "Percussion 2:" heads its equipment on a list, and has no bass clef.
  const clef = getInstrumentGroup(entry.name) === "slagverk" ? null : /^\D*\s(\d)\s*:/.exec(entry.raw)
  const digit = trailing?.[1] ?? clef?.[1]
  return digit === undefined ? null : Number(digit)
}

/** Instruments written at concert pitch: a lone letter after the name is no key. */
const CONCERT_PITCH = new Set([
  "flute", "piccolo", "oboe", "bassoon", "trombone", "bass trombone", "euphonium", "baritone",
])

/**
 * Drop what OCR read off the staff after a score's label: "Horn in F 6",
 * "Cornet in Bb 6", "Percussion HH", "Flute O" (*New kids on the block*,
 * 2026-12-23). The label is the voice's name on the set's page.
 *
 * Only whole words at the end go: a digit that is no voice of this label, a
 * bass clef read as "2:", and the letters a clef or a note head is read as.
 * After an instrument at concert pitch any lone letter A to G goes too, with
 * the key it gave: "Fl. D" on one page made the expected flute a flute in D,
 * and the real flute page got a second row.
 */
export function trimStaffNoise(entries: InstrumentEntry[]): InstrumentEntry[] {
  return entries.map((entry) => {
    const voices = new Set(entries.flatMap((e) => (e.raw === entry.raw ? [String(e.voice)] : [])))
    const isPercussion = getInstrumentGroup(entry.name) === "slagverk"
    const noKey = isPercussion || CONCERT_PITCH.has(entry.name)
    const words = entry.raw.trim().split(/\s+/)
    let key = entry.key
    while (words.length > 1) {
      const last = words[words.length - 1]
      const before = words[words.length - 2]
      // "Horn 1 & 2", "Trombone 1 - 2", "Horn in F": the word belongs to the label.
      if (/^(?:in|&|\+|-|og|and)$|[,/&-]$/i.test(before)) break
      const letter = /^([A-G]):?$/.exec(last)?.[1]
      const isNoise =
        (/^\d{1,2}$/.test(last) && !voices.has(last)) ||
        (/^\d:$/.test(last) && !isPercussion && (!voices.has(last[0]) || before === last[0])) ||
        /^(?:H|HH|HE|O|[a-ho])$/.test(last) ||
        (letter !== undefined && noKey)
      if (!isNoise) break
      if (letter !== undefined && key === letter) key = ""
      words.pop()
    }
    const raw = words.join(" ")
    return raw === entry.raw.trim().replace(/\s+/g, " ") ? entry : { ...entry, raw, key }
  })
}

/** How many instruments every row of staves must share to count as a row. */
const MIN_ROW_REPEATS = 3

/**
 * The rows of staves on a score page. Every row starts with the same staff, so
 * a new one starts where the first instrument comes back after another one. An
 * instrument can come back within one row too ("Horn 1", "Flute", "Horn 2"),
 * so the page counts as rows only when each of them repeats three instruments.
 */
function staffRows(entries: InstrumentEntry[]): InstrumentEntry[][] {
  const starts = entries.flatMap((e, i) =>
    i === 0 || (e.name === entries[0].name && entries[i - 1].name !== e.name) ? [i] : [],
  )
  const rows = starts.map((start, i) => entries.slice(start, starts[i + 1]))
  const first = new Set(rows[0]?.map((e) => e.name))
  const repeats = rows.every((row) => new Set(row.flatMap((e) => (first.has(e.name) ? [e.name] : []))).size >= MIN_ROW_REPEATS)
  return repeats ? rows : [entries]
}

/**
 * Fold percussion sub-instrument entries on an overview/cover page into the
 * "Percussion N" umbrella entry directly above them. Instrumentation lists
 * print the equipment as indented lines under the part row ("Percussion I:"
 * / "Snare Drum" / "Bass Drum"), and each of those lines would otherwise
 * become its own expected voice that no scanned page can ever cover. The
 * fold is adjacency-scoped: a run of percussion-family entries immediately
 * following an umbrella is absorbed (their raw text enriches the umbrella's
 * label); any other entry ends the run, so an independent "4-Bells" row
 * elsewhere on the list survives as its own voice.
 *
 * The umbrella must carry the list-header signature — a trailing colon
 * ("Percussion II:") — before it absorbs anything. A conductor score's
 * left-column labels ("Timpani" / "Bells" / "Percussion") are separate
 * staves and thus separate voices; none of them ends with a colon, so a
 * score page keeps its full voice list.
 */
export function foldPercussionSubInstruments(
  instruments: InstrumentEntry[],
): InstrumentEntry[] {
  const result: InstrumentEntry[] = []
  let umbrella: InstrumentEntry | null = null
  for (const inst of instruments) {
    if (PERCUSSION_UMBRELLAS.has(inst.name) && /:$/.test(inst.raw.trim())) {
      umbrella = { ...inst }
      result.push(umbrella)
      continue
    }
    if (umbrella && getInstrumentGroup(inst.name) === "slagverk") {
      const sep = /[:,]\s*$/.test(umbrella.raw.trim()) ? " " : ", "
      umbrella.raw = `${umbrella.raw.trim()}${sep}${inst.raw.trim()}`
      continue
    }
    umbrella = null
    result.push(inst)
  }
  return result
}

async function runHeuristicClassification(
  input: AnalyzeStageInput,
  outlierIds: Set<string>,
): Promise<AnalyzeStageOutput> {
  const { executeParseStage } = await import("./parse-stage.js")
  const { executeMergeStage } = await import("./merge-stage.js")
  const { executeValidateStage } = await import("./validate-stage.js")

  const parseInput = {
    files: input.files.map((f) => ({
      fileId: f.fileId,
      ocrText: f.ocrText,
      lines: f.lines,
      rawLines: f.rawLines,
      pageHeight: f.pageHeight,
      detectedClef: f.detectedClef,
      turnedLines: f.turnedLines,
    })),
  }

  const parseOutput = await executeParseStage(parseInput)

  const imageTypeById = new Map(input.files.map((f) => [f.fileId, f.imageType]))
  const filesById = new Map(input.files.map((f) => [f.fileId, f]))

  // Apply the visual veto before merging so sheet pages with OCR artifacts
  // that the parser mistook for a cover don't end up as the title source.
  // A printed "Full Score" / "Partitur" title page reads visually as a sheet
  // (white background, black text) but explicitly self-labels — those bypass
  // the veto so the title source survives merge.
  const vetoedParseResults = parseOutput.results.map((r) => {
    if (
      r.parseResult.pageType === "cover" &&
      imageTypeById.get(r.fileId) === "sheet" &&
      !hasScoreKeyword(r.parseResult.raw)
    ) {
      return { ...r.parseResult, pageType: null }
    }
    return r.parseResult
  })

  const mergeOutput = executeMergeStage({
    parseResults: vetoedParseResults,
  })

  const validateOutput = executeValidateStage({
    files: parseOutput.results.map((r) => ({
      fileId: r.fileId,
      parseResult: r.parseResult,
      isDuplicate: input.files.find((f) => f.fileId === r.fileId)?.isDuplicate ?? false,
    })),
  })

  // Convert parse results to AnalyzePageResult format, excluding duplicates
  const duplicateFileIds = new Set(
    input.files.filter((f) => f.isDuplicate).map((f) => f.fileId),
  )
  const percussionLabels = new Map<string, PercussionLabel>()
  const readPages: AnalyzePageResult[] = parseOutput.results
    .filter((r) => !duplicateFileIds.has(r.fileId))
    .map((r) => {
      const firstInst = pickPageInstrument(r.parseResult.instruments)
      if (firstInst?.name === "percussion") {
        percussionLabels.set(r.fileId, {
          equipmentOnly: firstInst.equipment !== undefined,
          names: [
            ...(firstInst.equipment ?? []),
            ...r.parseResult.instruments
              .map((i) => i.name)
              .filter((n) => getInstrumentGroup(n) === "slagverk" && !PERCUSSION_UMBRELLAS.has(n)),
          ],
        })
      }
      const instrument = firstInst?.name ?? ""
      // The page within the part: the label's own marker ("Baritone - 2")
      // first, else the running footer ("Themes from Jurassic Park - 2").
      const file = filesById.get(r.fileId)
      const rawLines = file?.rawLines ?? []
      const pageHeight = file?.pageHeight ?? 0
      const pageIndex = firstInst?.pageIndex ?? footerPageNumber(rawLines, pageHeight)
      const credits = r.parseResult.credits
      const printedPage = pageIndex ?? marginPageNumber(rawLines, pageHeight)
      const bar = barNumberHint(rawLines, pageHeight)
      const songs = songNumbers(rawLines, pageHeight)
      const pageOrder: PageOrderHints = {
        ...(printedPage !== undefined ? { page: printedPage } : {}),
        ...(songs.length > 0 ? { songs } : {}),
        ...(credits.composers.length + credits.arrangers.length + credits.lyricists.length > 0 ||
        hasCopyrightFooter(rawLines, pageHeight)
          ? { first: true as const }
          : {}),
        ...(bar !== undefined ? { bar } : {}),
      }
      let pageType = r.parseResult.pageType

      // Visual outlier override: promote ambiguous instrument pages to "overview".
      // Only applies when the parser found instruments but couldn't determine
      // the specific one — pages with no content (pageType === null) are left
      // as-is since rawLines now handles conductor-score instrument detection.
      if (outlierIds.has(r.fileId)) {
        if (pageType === "instrument" && !instrument) {
          pageType = "overview"
        }
      }

      // Visual veto: if the page is visually a sheet (monochrome notation),
      // reject a text-only "cover" classification. OCR artifacts on part
      // pages (rehearsal marks, symbols) often get treated as a title by
      // the parser and falsely promote the page to cover.
      // Exception: a printed title page that self-labels with a score
      // keyword ("Full Score", "Partitur", "Dirigent") looks like a sheet
      // to the visual classifier but is intentionally a cover.
      if (
        pageType === "cover" &&
        imageTypeById.get(r.fileId) === "sheet" &&
        !hasScoreKeyword(r.parseResult.raw)
      ) {
        pageType = instrument ? "instrument" : null
      }

      // Visual promote: a page visually identified as a cover (saturated
      // colors or no detectable staff systems) should classify as "cover"
      // when OCR was thin. "Thin" means the parser couldn't extract a
      // specific instrument AND didn't classify as overview — a horns part
      // page with a legible "1st & 2nd Horns in F" header is an instrument
      // page regardless of how colorful the scan is, and a back-cover
      // instrumentation list is overview.
      //
      // Also promote when the parser DID match an instrument BUT the only
      // credits are arranger/recording-artist AND the OCR contains
      // descriptive cover prose (ensemble keyword, "Solo with", series
      // label). That triad is the signature of an English-language cover
      // ("Bb Trumpet Solo with Concert Band / Arranged by Art Dedrick"),
      // where the parser's instrument match comes from descriptive title
      // prose. Without the cover-prose check, an instrument-part page
      // whose imageType fell to "cover" (e.g. a percussion voice with
      // only 1–2 staves, below the structural staff threshold) and whose
      // publisher header reads "Title / Arranged by X / INSTRUMENT" trips
      // the same arranger-only condition and gets falsely promoted.
      //
      // Composer or lyricist credits, on the other hand, signal a
      // publisher-header instrument page (e.g. Noteservice Norwegian
      // parts: "Musikk: ... / Tekst: ... / Arr: ..." printed in colored
      // ink at the top of every voice). Trust the parser's specific
      // instrument match in that case — the page is an instrument.
      const hasComposerOrLyricist =
        r.parseResult.credits.composers.length > 0 ||
        r.parseResult.credits.lyricists.length > 0
      const hasArrangerOrRecording =
        r.parseResult.credits.arrangers.length > 0 ||
        r.parseResult.credits.recordingArtists.length > 0
      const onlyArrangerCredits = hasArrangerOrRecording && !hasComposerOrLyricist
      const hasCoverProse = COVER_PROSE_PATTERN.test(r.parseResult.raw)
      if (
        imageTypeById.get(r.fileId) === "cover" &&
        pageType !== "cover" &&
        pageType !== "overview" &&
        pageType !== "score" &&
        (!instrument || (onlyArrangerCredits && hasCoverProse))
      ) {
        pageType = "cover"
      }

      return {
        fileId: r.fileId,
        instrument,
        key: firstInst?.key ?? "",
        voice: firstInst?.voice ?? 1,
        pageType,
        group: getInstrumentGroup(instrument),
        ...(firstInst?.label ? { label: firstInst.label } : {}),
        ...(firstInst?.clef ? { clef: firstInst.clef } : {}),
        ...(instrument && pageIndex !== undefined ? { pageIndex } : {}),
        ...(Object.keys(pageOrder).length > 0 ? { pageOrder } : {}),
        title: r.parseResult.title,
        arrangers: cleanOcrCreditNames(r.parseResult.credits.arrangers),
      }
    })
  const printedParts = new Map(parseOutput.results.map((r) => [r.fileId, r.parseResult.flexPart]))
  const pages = separateEquipmentParts(foldPartialSharedParts(readPages, printedParts), percussionLabels)

  // Single-cover invariant: a note set has exactly one cover page. When
  // multiple pages get classified as cover — typically when an actual
  // title page coexists with a bleeding/noise scan that the visual
  // classifier mistakenly flagged as imageType=cover — keep only the
  // strongest candidate and demote the rest. Strength scores parser
  // evidence (title, credits) higher than visual-only signals so a
  // monochrome printed cover with a clean title wins over a colorful
  // back-of-page bleed that has no extractable text.
  const coverCandidates = pages.filter((p) => p.pageType === "cover")
  if (coverCandidates.length > 1) {
    // Credits dominate the score because they are hard to fake from OCR
    // noise — a bleeding-through page that the visual classifier called
    // cover will not coincidentally produce a recognizable "arranged by
    // <Name>" line, but a stray garbage line can absolutely parse as a
    // bare "title". A score keyword ("Full Score" / "Partitur" /
    // "Dirigent") in the raw OCR is the highest-value signal: only the
    // canonical title page carries that self-label, so it outranks an
    // English-language descriptive cover that happens to mention an
    // instrument inside its title prose.
    const scoreCover = (fileId: string): number => {
      const parse = parseOutput.results.find((r) => r.fileId === fileId)?.parseResult
      if (!parse) return 0
      let score = 0
      if (parse.title.trim().length > 0) score += 2
      score += parse.credits.composers.length > 0 ? 5 : 0
      score += parse.credits.lyricists.length > 0 ? 5 : 0
      score += parse.credits.arrangers.length > 0 ? 3 : 0
      score += parse.credits.recordingArtists.length > 0 ? 3 : 0
      if (hasScoreKeyword(parse.raw)) score += 5
      if (imageTypeById.get(fileId) === "cover") score += 2
      return score
    }
    const ranked = coverCandidates
      .map((p, index) => ({ id: p.fileId, score: scoreCover(p.fileId), index }))
      .sort((a, b) => b.score - a.score || a.index - b.index)
    const keeperId = ranked[0].id
    for (const page of pages) {
      if (page.pageType !== "cover" || page.fileId === keeperId) continue
      page.pageType = page.instrument ? "instrument" : null
    }
  }

  // Collect instruments from overview and cover pages with their raw OCR
  // text. Cover pages often carry the instrumentation list on the back, so
  // they contribute to expected instruments even though the page itself is
  // the note set's title page.
  // Dedup by name + voice with compatible keys: entries with the same
  // name+voice merge when at least one has no key or both keys agree. Two
  // non-empty disagreeing keys (e.g. Eb vs Bb clarinet voice 1) are kept
  // as distinct instruments. Clefs follow `overviewClefsCompatible`.
  //
  // An instrument list names exactly the parts the set holds, so when the
  // set has one, the list (with the covers) alone gives the expected voices.
  // A score's staff labels are looser ("Fls.", one staff for "Clarinet 2,3",
  // abbreviations on every page after the first) and would add voices no
  // part page fills, so score pages count only in a set with no list
  // (decided 2026-11-17). They are read like a list then.
  // Only a page the parser itself read as a list: the visual-outlier rule
  // also makes "overview" of an ambiguous part page, which is no list. And
  // only one that names instruments: the info sheet of a flex series does not.
  const hasInstrumentList = pages.some((p) => {
    if (p.pageType !== "overview") return false
    const parsed = parseOutput.results.find((r) => r.fileId === p.fileId)?.parseResult
    return parsed?.pageType === "overview" && parsed.instruments.length > 0
  })
  const overviewSourceByIdx: Array<"overview" | "cover"> = []
  const overviewFileByIdx: string[] = []
  const overviewInstruments: OverviewInstrument[] = []
  for (const r of parseOutput.results) {
    const pageResult = pages.find((p) => p.fileId === r.fileId)
    const pageType = pageResult?.pageType
    const listsVoices =
      pageType === "overview" || pageType === "cover" || (pageType === "score" && !hasInstrumentList)
    if (!pageResult || !listsVoices) continue
    const entrySource: "overview" | "cover" = pageType === "cover" ? "cover" : "overview"
    const pageEntries = foldPercussionSubInstruments(r.parseResult.instruments)
    const voiceEntries = entrySource === "overview" ? dropStrayScoreVoices(pageEntries, pageType === "score") : pageEntries
    for (const inst of pageType === "score" ? trimStaffNoise(voiceEntries) : voiceEntries) {
      // The parser's page-clef fallback stamps the page's template-detected
      // clef onto a single parsed instrument entry. That's correct for part
      // pages where the staff IS the entry, but on cover pages the parsed
      // entry typically comes from descriptive prose ("Bb Trumpet Solo with
      // Concert Band") with no real staff — a stray glyph the template
      // detector misreads as a clef must not stamp a misleading clef onto an
      // expected-instrument entry, or the matching part page (with its own,
      // correct clef) will be dropped at the UI matcher. Trust an OCR clef
      // marker in the raw text (parenthetical, glyph, or bare B.C./T.C.) but
      // strip clef otherwise when the page is visually a cover.
      const hasOcrClefMarker = OCR_CLEF_MARKER_PATTERN.test(inst.raw)
      const clef =
        pageResult.pageType === "cover" && !hasOcrClefMarker ? undefined : inst.clef
      const existingIdx = overviewInstruments.findIndex(
        (e, idx) =>
          e.name === inst.name &&
          e.voice === inst.voice &&
          (!e.key || !inst.key || e.key === inst.key) &&
          overviewClefsCompatible(inst.name, e.clef, clef, overviewFileByIdx[idx] === r.fileId),
      )
      if (existingIdx >= 0) {
        const existing = overviewInstruments[existingIdx]
        const existingSource = overviewSourceByIdx[existingIdx]
        // Prefer the entry with a key (more specific OCR reading); apply the
        // same upgrade policy to clef so a bare "Baritone" later tagged with
        // a clef inherits the disambiguator.
        const needsKeyUpgrade = !existing.key && !!inst.key
        const needsClefUpgrade = !existing.clef && !!clef
        // Cover pages can produce a "trumpet voice 1" hit from descriptive
        // title prose ("Bb Trumpet Solo with Concert Band") whose raw OCR
        // reads as a sentence, not an instrumentation list entry. The same
        // happens within an overview page when paren-continuation joins the
        // song title with a subtitle like "(Trumpet Solo with Concert Band)"
        // — the parser surfaces it as a trumpet match before the real list
        // entry ("I Solo Trumpet") later in the page. Prefer:
        //   - a non-prose raw over a prose raw (regardless of source), and
        //   - an overview-sourced raw over a cover-sourced raw when both are
        //     equally prose-y, so the UI label is the cleaner list-style text.
        const existingIsProse = COVER_PROSE_PATTERN.test(existing.raw)
        const newIsProse = COVER_PROSE_PATTERN.test(inst.raw)
        const proseUpgrade = existingIsProse && !newIsProse
        const sourceUpgrade =
          existingSource === "cover" &&
          entrySource === "overview" &&
          existingIsProse === newIsProse
        const needsRawUpgrade = proseUpgrade || sourceUpgrade
        if (needsKeyUpgrade || needsClefUpgrade || needsRawUpgrade) {
          overviewInstruments[existingIdx] = {
            name: existing.name,
            key: needsKeyUpgrade ? inst.key : existing.key,
            voice: existing.voice,
            group: existing.group,
            raw: needsRawUpgrade ? inst.raw : existing.raw,
            ...(existing.label ? { label: existing.label } : {}),
            ...((existing.clef || clef) ? { clef: existing.clef ?? clef } : {}),
          }
          if (needsRawUpgrade) overviewSourceByIdx[existingIdx] = entrySource
        }
      } else {
        overviewInstruments.push({
          name: inst.name,
          key: inst.key,
          voice: inst.voice,
          group: getInstrumentGroup(inst.name),
          raw: inst.raw,
          ...(inst.label ? { label: inst.label } : {}),
          ...(clef ? { clef } : {}),
        })
        overviewSourceByIdx.push(entrySource)
        overviewFileByIdx.push(r.fileId)
      }
    }
  }

  // After the steps above, so a page they give a voice gets its part too.
  const flex = applyFlexParts(
    completeSheetBacks(
      completeCutLabels(pages, overviewInstruments, input.files),
      input.files,
      mergeOutput.merged.title,
      (fileId) => {
        const read = parseOutput.results.find((r) => r.fileId === fileId)?.parseResult
        return { part: pickPageInstrument(read?.instruments ?? []) ?? null, pageType: read?.pageType ?? null }
      },
    ),
    new Map(
      parseOutput.results.map((r) => [
        r.fileId,
        { part: r.parseResult.flexPart, partCount: r.parseResult.flexPartCount },
      ]),
    ),
  )

  return {
    title: mergeOutput.merged.title,
    titleSource: mergeOutput.titleSource === "headers" ? "headers" : "heuristic",
    credits: mergeOutput.merged.credits,
    metadata: {},
    pages: flex.pages,
    instruments: validateOutput.instruments,
    overviewInstruments,
    isFlex: flex.isFlex,
    source: "heuristic",
    confidence: mergeOutput.merged.confidence,
  }
}

// ---------------------------------------------------------------------------
// Stage executor
// ---------------------------------------------------------------------------

/**
 * Deduplicate names that are likely OCR variants of the same person.
 * Two names are considered the same if their normalized forms share
 * >= 70% of characters via Levenshtein similarity.
 */
function deduplicateNames(names: string[]): string[] {
  const cleaned = cleanOcrCreditNames(names)
  if (cleaned.length <= 1) return cleaned

  const groups: string[][] = []
  for (const name of cleaned) {
    const norm = name.toLowerCase()
    let found = false
    for (const group of groups) {
      const ref = group[0].toLowerCase()
      if (similarity(norm, ref) >= 0.7) {
        group.push(name)
        found = true
        break
      }
    }
    if (!found) groups.push([name])
  }

  // Pick the most common spelling from each group, or the longest
  return groups.map((group) => {
    const counts = new Map<string, number>()
    for (const name of group) {
      counts.set(name, (counts.get(name) ?? 0) + 1)
    }
    let best = group[0]
    let bestCount = 0
    for (const [name, count] of counts) {
      if (count > bestCount || (count === bestCount && name.length > best.length)) {
        best = name
        bestCount = count
      }
    }
    return best
  })
}

/** Levenshtein-based similarity ratio (0–1). */
function similarity(a: string, b: string): number {
  const maxLen = Math.max(a.length, b.length)
  if (maxLen === 0) return 1
  const dp: number[][] = Array.from({ length: a.length + 1 }, () => Array(b.length + 1).fill(0) as number[])
  for (let i = 0; i <= a.length; i++) dp[i][0] = i
  for (let j = 0; j <= b.length; j++) dp[0][j] = j
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = a[i - 1] === b[j - 1]
        ? dp[i - 1][j - 1]
        : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1])
    }
  }
  return 1 - dp[a.length][b.length] / maxLen
}

/** Sentence case: uppercase first character, lowercase the rest. */
function toSentenceCase(text: string): string {
  if (!text) return text
  const lower = text.toLowerCase()
  return lower[0].toUpperCase() + lower.slice(1)
}

/** Clean up the output from either LLM or heuristic path. */
function postProcessOutput(output: AnalyzeStageOutput): AnalyzeStageOutput {
  // Strip any remaining symbol tokens from title and normalize casing
  const raw = stripSymbolTokens(output.title)
  // Apply sentence case only when the title looks like raw OCR (all-caps or all-lower)
  const title = raw === raw.toUpperCase() || raw === raw.toLowerCase()
    ? toSentenceCase(raw)
    : raw

  // Clean and deduplicate credit names
  const credits: typeof output.credits = {
    composers: deduplicateNames(output.credits.composers),
    lyricists: deduplicateNames(output.credits.lyricists),
    arrangers: deduplicateNames(output.credits.arrangers),
    recordingArtists: deduplicateNames(output.credits.recordingArtists),
  }

  return { ...output, title, credits }
}

/**
 * The title when the LLM answered. A clear header vote decides the title
 * and the LLM does not: part pages print the title the same way on every
 * page, so the vote is better evidence than one reading of the cover. The
 * LLM's spelling is still used when it names the same title, since its
 * casing ("A Christmas Suite") beats OCR's ("A CHRISTMAS SUITE").
 */
export function llmTitle(
  heuristic: AnalyzeStageOutput,
  title: string,
): Pick<AnalyzeStageOutput, "title" | "titleSource"> {
  if (heuristic.titleSource === "headers") {
    const sameTitle = titlesMatch(normalizeTitle(title), normalizeTitle(heuristic.title))
    return { title: sameTitle ? title : heuristic.title, titleSource: "headers" }
  }
  return title ? { title, titleSource: "llm" } : { title: heuristic.title, titleSource: heuristic.titleSource }
}

/** Classify pages using only the stored extraction evidence. */
export async function classifyStoredPages(input: AnalyzeStageInput): Promise<AnalyzePageResult[]> {
  const cleaned = sanitizeInput(input)
  const outlierIds = new Set(detectVisualOutliers(cleaned.files).filter((x) => x.isOutlier).map((x) => x.fileId))
  return (await runHeuristicClassification(cleaned, outlierIds)).pages
}

export async function executeAnalyzeStage(
  input: AnalyzeStageInput,
): Promise<AnalyzeStageOutput> {
  const apiKey = process.env.ANTHROPIC_API_KEY
  const model = process.env.NOTEGRUVA_ANALYZE_MODEL ?? "claude-haiku-4-5-20251001"

  // Strip symbol tokens so both LLM and heuristic paths get clean text
  const cleaned = sanitizeInput(input)

  // Compute visual outliers from dHash values
  const outliers = detectVisualOutliers(cleaned.files)
  const outlierIds = new Set(outliers.filter((o) => o.isOutlier).map((o) => o.fileId))

  // Heuristics always handle per-page classification (instrument, key, voice, pageType)
  const heuristic = await runHeuristicClassification(cleaned, outlierIds)

  // LLM handles note-set metadata only, using just the cover/overview pages
  let llmError: string | undefined
  if (!aiAllowed()) {
    // The organization has not opted in to AI: heuristic only, by policy.
    // Not an `llmError`: nothing failed, so nothing is reported.
  } else if (!apiKey) {
    console.error("[analyze] no ANTHROPIC_API_KEY set — using heuristic only")
    llmError = "no ANTHROPIC_API_KEY set"
  } else {
    const metadataPages = outlierIds.size > 0
      ? cleaned.files.filter((f) => outlierIds.has(f.fileId) && !f.isDuplicate)
      : cleaned.files.filter((f) => !f.isDuplicate)

    if (metadataPages.length === 0) {
      console.error("[analyze] no non-duplicate pages to send to LLM — using heuristic")
    } else {
      try {
        const llm = await callLlmMetadata(metadataPages, apiKey, model, input.context)
        if (llm) {
          return postProcessOutput({
            ...heuristic,
            ...llmTitle(heuristic, llm.title),
            credits: hasCredits(llm.credits) ? llm.credits : heuristic.credits,
            metadata: llm.metadata,
            confidence: llm.confidence,
            source: "llm",
          })
        }
        console.error("[analyze] LLM returned unparseable JSON — using heuristic", { model, pages: metadataPages.length })
        llmError = "LLM returned unparseable JSON"
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        console.error("[analyze] LLM call threw — using heuristic", { model, pages: metadataPages.length, error: message })
        llmError = message
      }
    }
  }

  return postProcessOutput({ ...heuristic, ...(llmError ? { llmError } : {}) })
}
