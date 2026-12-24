import { hammingDistance } from "@notegruva/image"
import { textSimilarity, normalizeOcrText } from "../../text/similarity.js"
import { detectBoilerplateLines, stripBoilerplateLines } from "../../text/boilerplate.js"
import { CLIPPED_MARGIN, lettersGained, preferWholeCopies } from "../clipped-copy.js"
import { preferCleanCopies } from "../pencil-copy.js"
import type { Clef } from "@notegruva/parser"
import { pageDifference, readPageIdentity, type PageIdentity } from "../page-identity.js"

export interface VoiceDedupeFileInput {
  fileId: string
  /** Slot key identifying the voice bucket, e.g. `${name}|${key}|${voice}`. */
  slot: string
  ocrText: string
  /** Every line OCR read on the page, unfiltered (`rawLines` of the extract
   *  run, joined): tempo marks, dynamics, rehearsal numbers, footer. Unlike
   *  `ocrText`, which is often just the header label, it tells two pages of
   *  one voice apart. A near-identical full text merges two scans even when
   *  their dHashes disagree (see `fullTextThreshold`). */
  fullText?: string
  /** The same lines one by one (`rawLines`, text only). Their numbered
   *  titles and part lines say when two pages of one slot hold different
   *  music: another song of a song book, or another part that got the same
   *  voice (`page-identity.ts`). Such pages are never merged. */
  rawLines?: readonly string[]
  /** The page's header and footer lines (`edgeLines` in clipped-copy.ts),
   *  where a copy cut before scanning shows its cut. Without them the copy
   *  takes no part in that rank. */
  edgeLines?: readonly string[]
  /** Pre-computed dHash hex from the extract stage. Optional — pages without
   *  a hash fall back to text similarity only. */
  imageHash?: string
  /** The scanner cut this page off (`files.scan_cut`, docs/spec.md *Scan
   *  check*). Of two scans of one page, a cut one never becomes the primary
   *  over one that is not: it lacks what the other shows. */
  scanCut?: boolean
  /** Pencil stroke pixels on the scan (`files.pencil_marks`, docs/spec.md
   *  *Dedupe*: **Copies with pencil marks lose canonical**), or undefined
   *  when it was not measured. Of two copies that rank the same on approval,
   *  scanner cut and clipped text, the clean one is the primary. */
  pencil?: number
  /** When a member approved this scan (`files.page_approved_at`), in
   *  milliseconds since epoch. An approved scan becomes the primary over any
   *  that is not, the latest approval first: the member chose this version. */
  approvedAtMs?: number
  placedByHand?: boolean
  softStaffLines?: boolean
  /** When a member picked this scan as the one to use ("Bruk denne",
   *  `files.version_picked_at`), in milliseconds since epoch. Ranks right
   *  after an approval, the latest pick first. */
  pickedAtMs?: number
  /** Sort key after `scanCut`. Earliest becomes the slot's primary. */
  sortOrder: number
  /** Tiebreak for equal sortOrder. Milliseconds since epoch. */
  createdAtMs: number
  /** 1-based physical page number parsed from the header (e.g. "3rd Bb
   *  Clarinet - 2"). Two files in the same slot with different pageIndex
   *  values are never merged — they're sequential pages of the same voice. */
  pageIndex?: number
  /** The page prints the piece's credits or a copyright line
   *  (`pageOrder.first` from analyze): it is a part's first page. Of a page
   *  with no `pageIndex`, this is what says it is page 1 and not a page
   *  whose number OCR missed (see `unnumberedDhashThreshold`). */
  firstPage?: boolean
  /** Clef detected for the page. When two files in the same slot have a
   *  clef set and the clefs differ, they are different physical parts
   *  (e.g. "baritone" in treble vs bass clef are distinct transpositions
   *  of the same voice) and are never merged. Missing on either side
   *  disables this guard — most pages legitimately don't carry a clef
   *  detection (the template detector often misses one of two scans of a
   *  baritone page). For an instrument with one fixed clef the web caller
   *  puts the clef into `slot` instead, so a printed clef always separates. */
  clef?: Clef
}

export interface VoiceDedupeOptions {
  /** Text similarity required to flag as duplicate. Default 0.5. */
  textThreshold?: number
  /** Minimum trimmed OCR length to participate on both sides of a text-sim
   *  comparison. Default 10. */
  minTextLen?: number
  /** Hamming distance at or below which two dHashes are treated as "same
   *  physical page". Default 15 — more lenient than the global dedupe's 5
   *  because shared slot membership already screens out cross-voice noise,
   *  and calibrated to the measured within-slot gap: re-scans of the same
   *  physical sheet land ≤ ~13 bits apart even with crop/scale variance and
   *  handwritten marks, while genuinely different pages of the same voice
   *  sit ≥ 17 (e.g. three distinct percussion parts collapsed into one
   *  "drums" slot at 17–19, and production page-1/page-2 sequences at 25–28).
   *  15 sits in that gap. See voice-dedupe-stage.test.ts "...self-similar
   *  arrangement..." for the real hashes behind these numbers. */
  dhashThreshold?: number
  /** Similarity of the full page text (`fullText`) at or above which two
   *  pages are the same physical page, whatever their dHash says. Default
   *  0.90. A rescan at another scale or aspect ratio lands 16-19 dHash bits
   *  from its twin, past `dhashThreshold`, while the full text stays at
   *  0.93-0.98 (set `NfT2szZwPNfmlBYP4_iUp`, Clarinet 1 and Trumpet 3).
   *  Measured on every same-slot pair in production 2026-11-18: 271
   *  page-1/page-2 pairs reach at most 0.82, and different pages with no
   *  page marker at most 0.86 (alike vocal pages). Without the key in the
   *  slot, transposed editions (Horn in F / in Eb) reach 0.92, so this
   *  match relies on the slot keeping keys apart. */
  fullTextThreshold?: number
  /** Minimum normalized `fullText` length on both sides for the full-text
   *  match. Default 80: a page with little text gives no evidence. */
  minFullTextLen?: number
  /** Hamming distance at or below which a page with no page number and no
   *  first-page sign pairs with a page numbered 2 or more. Default 13. A
   *  rescan whose footer ("Holiday Cheer - 2") OCR did not read has no
   *  number while its twin has one (set `LixLBCbG-SKWAiO2x0VWH`, 14 voices,
   *  2026-11-22); such twins sit 3 to 13 bits apart. Real neighbouring pages
   *  with one of them unnumbered reach 14 to 15 bits (prod 2026-12-03), so
   *  this is tighter than `dhashThreshold`, and no text signal carries such
   *  a pair: only the image does. */
  unnumberedDhashThreshold?: number
  /**
   * Optional hard cap on pages per slot after the main pass. Overflow pages
   * are demoted to the primary with the smallest dHash distance. Use this
   * to leverage a domain heuristic like "each voice has at most N physical
   * pages" — any scan past that is almost certainly a duplicate we couldn't
   * detect via OCR or dHash alone.
   */
  maxPagesPerSlot?: number
}

export interface VoiceDedupePair {
  fileId: string
  duplicateOfId: string
  slot: string
  textSimilarity: number
  imageDistance: number
  /** Similarity of the two pages' full text, 0 when either side had too
   *  little of it. */
  fullTextSimilarity: number
}

export interface VoiceDedupeStageInput {
  files: VoiceDedupeFileInput[]
}

export interface VoiceDedupeStageOutput {
  duplicates: VoiceDedupePair[]
}

const DEFAULT_TEXT_THRESHOLD = 0.5
const DEFAULT_MIN_TEXT_LEN = 10
const DEFAULT_DHASH_THRESHOLD = 15
const DEFAULT_FULL_TEXT_THRESHOLD = 0.9
const DEFAULT_MIN_FULL_TEXT_LEN = 80
const DEFAULT_UNNUMBERED_DHASH_THRESHOLD = 13

function parseHash(hex: string | undefined): bigint | null {
  if (!hex) return null
  try {
    return BigInt(`0x${hex}`)
  } catch {
    return null
  }
}

/**
 * How the page numbers of two files in one voice slot relate:
 * - `distinct`: both are known and differ. Never merged.
 * - `same`: both known and equal, or neither known.
 * - `unknown`: one is numbered 2 or more, the other has no number and no
 *   first-page sign. OCR may have missed the other's number (a rescan whose
 *   footer was not read), so only a close image pairs them.
 *
 * Page-1 headers almost never print a "- 1" marker, so a page with no number
 * counts as page 1 against another page with none, or against page 1. A page
 * with the piece's credits is page 1 whatever its marker. Without that, a
 * page-1 scan with no marker would match a page-2 scan whose shared
 * instrument label inflates text similarity.
 */
type PageRelation = "same" | "distinct" | "unknown"

function knownPage(f: VoiceDedupeFileInput): number | undefined {
  return f.pageIndex ?? (f.firstPage ? 1 : undefined)
}

function pageRelation(
  a: VoiceDedupeFileInput,
  b: VoiceDedupeFileInput,
): PageRelation {
  const pa = knownPage(a)
  const pb = knownPage(b)
  if (pa === undefined && pb !== undefined && pb >= 2) return "unknown"
  if (pb === undefined && pa !== undefined && pa >= 2) return "unknown"
  return (pa ?? 1) === (pb ?? 1) ? "same" : "distinct"
}

/**
 * Two files in the same voice slot are physically different parts when both
 * have a clef detected and the clefs differ. This catches instruments that
 * share a name across transpositions — "baritone" reads in treble clef as
 * a B♭ transposing line and in bass clef as the concert-pitch line, and
 * these are different physical sheets even though they share name / voice
 * / key. Missing clef on either side is treated as "unknown, can't tell"
 * and does NOT mark the pair as distinct (clef detection is best-effort,
 * so a one-sided detection shouldn't fragment a slot).
 */
function hasDistinctClef(
  a: VoiceDedupeFileInput,
  b: VoiceDedupeFileInput,
): boolean {
  if (!a.clef || !b.clef) return false
  return a.clef !== b.clef
}

/**
 * Within-voice dedupe: group files by `slot`, then cluster near-duplicate
 * pages within each slot using image dHash as the primary signal and OCR
 * text similarity as a secondary signal.
 *
 * dHash is decisive for pages with empty/garbled OCR: two scans of the same
 * physical page have nearly-identical dHashes regardless of OCR quality,
 * while page 1 and page 2 of the same voice have very different dHashes.
 *
 * Text similarity still helps when dHash differs slightly (lighting, crop,
 * scanner wobble) but OCR reads cleanly.
 *
 * The full page text (`fullText`) settles a rescan at another scale, whose
 * dHash drifts past the threshold: two scans of one page read the same tempo
 * marks, dynamics and rehearsal numbers, page 1 and page 2 do not.
 *
 * Two pages that print different numbered titles ("6. Il Est Né" and
 * "15. Still, Still, Still") or different part lines ("PART 3" and "PART 4")
 * are never merged, in the main pass or under the cap: one voice of a song
 * book holds many pages with the same layout, and the dHash cannot tell them
 * apart (*18 Christmas Songs*, 46 pages hidden behind another song,
 * 2026-12-10).
 *
 * Pure / sync / stateless. Primary in each cluster is a scan a member
 * approved (the latest approval), then a scan the scanner did not cut, then
 * the least clipped copy (`preferWholeCopies`, by at least `CLIPPED_MARGIN`
 * letters: a photocopy cut before scanning), then the earliest file by
 * `(sortOrder, createdAtMs, fileId)`. An
 * earlier scan in too small a format would otherwise hide a later, complete
 * rescan of the same page (set `4AiMZ2mamfd97EJ2UltwG`, 2026-11-09).
 */
export function executeVoiceDedupeStage(
  input: VoiceDedupeStageInput,
  options: VoiceDedupeOptions = {},
): VoiceDedupeStageOutput {
  const textThreshold = options.textThreshold ?? DEFAULT_TEXT_THRESHOLD
  const minTextLen = options.minTextLen ?? DEFAULT_MIN_TEXT_LEN
  const dhashThreshold = options.dhashThreshold ?? DEFAULT_DHASH_THRESHOLD
  const maxPagesPerSlot = options.maxPagesPerSlot
  const fullTextThreshold = options.fullTextThreshold ?? DEFAULT_FULL_TEXT_THRESHOLD
  const minFullTextLen = options.minFullTextLen ?? DEFAULT_MIN_FULL_TEXT_LEN
  const unnumberedDhashThreshold =
    options.unnumberedDhashThreshold ?? DEFAULT_UNNUMBERED_DHASH_THRESHOLD
  // Full-text similarity of two pages, 0 when either has too little text.
  const fullTextSim = (a: VoiceDedupeFileInput, b: VoiceDedupeFileInput): number => {
    const ta = a.fullText ?? ""
    const tb = b.fullText ?? ""
    if (normalizeOcrText(ta).length < minFullTextLen) return 0
    if (normalizeOcrText(tb).length < minFullTextLen) return 0
    return textSimilarity(ta, tb)
  }

  // Strip set-wide OCR boilerplate from every page's text before similarity
  // scoring. Without this, two pages in the same voice slot whose OCR text
  // is mostly the publisher footer / "arranged by …" header look textually
  // identical even when their music notation differs — voice-dedupe then
  // collapses unrelated physical pages onto the slot's primary. The raised
  // minPages keeps the heuristic from firing on tiny homogeneous corpora
  // (e.g. test fixtures with three identical pages) where every line would
  // be flagged as boilerplate and there would be no signal left.
  const boilerplate = detectBoilerplateLines(
    input.files.map((f) => f.ocrText),
    { minPages: 6 },
  )
  const strippedById = new Map<string, string>()
  for (const f of input.files) {
    strippedById.set(f.fileId, stripBoilerplateLines(f.ocrText, boilerplate))
  }
  const textFor = (f: VoiceDedupeFileInput): string =>
    strippedById.get(f.fileId) ?? f.ocrText
  const hasMinText = (f: VoiceDedupeFileInput): boolean =>
    normalizeOcrText(textFor(f)).length >= minTextLen

  // What each page prints that says which page it is, read when first asked.
  const identities = new Map<string, PageIdentity>()
  const identityOf = (f: VoiceDedupeFileInput): PageIdentity => {
    let identity = identities.get(f.fileId)
    if (!identity) {
      identity = readPageIdentity({ rawLines: f.rawLines ?? [], ocrText: f.ocrText })
      identities.set(f.fileId, identity)
    }
    return identity
  }
  /** Another song or another part: never the same printed page. */
  const printsOtherMusic = (a: VoiceDedupeFileInput, b: VoiceDedupeFileInput): boolean =>
    pageDifference(identityOf(a), identityOf(b)) !== undefined

  const groups = new Map<string, VoiceDedupeFileInput[]>()
  for (const f of input.files) {
    if (!groups.has(f.slot)) groups.set(f.slot, [])
    groups.get(f.slot)!.push(f)
  }

  const duplicates: VoiceDedupePair[] = []

  for (const [slot, members] of groups) {
    if (members.length < 2) continue
    const sorted = [...members].sort(
      (a, b) =>
        (b.approvedAtMs ?? 0) - (a.approvedAtMs ?? 0) ||
        (b.pickedAtMs ?? 0) - (a.pickedAtMs ?? 0) ||
        Number(a.scanCut ?? false) - Number(b.scanCut ?? false) ||
        Number(!!b.placedByHand) - Number(!!a.placedByHand) ||
        Number(!!a.softStaffLines) - Number(!!b.softStaffLines) ||
        a.sortOrder - b.sortOrder ||
        a.createdAtMs - b.createdAtMs ||
        a.fileId.localeCompare(b.fileId),
    )

    const hashes = new Map<string, bigint>()
    for (const f of sorted) {
      const h = parseHash(f.imageHash)
      if (h !== null) hashes.set(f.fileId, h)
    }

    const demoted = new Set<string>()
    const primaries: VoiceDedupeFileInput[] = []

    // Main pass: assign each page to the best-matching primary, or promote
    // it to a new primary if nothing matches.
    for (const page of sorted) {
      let best: {
        primary: VoiceDedupeFileInput
        imageDistance: number
        textSimilarity: number
        fullTextSimilarity: number
      } | null = null

      for (const primary of primaries) {
        const relation = pageRelation(page, primary)
        if (relation === "distinct") continue
        if (hasDistinctClef(page, primary)) continue
        if (printsOtherMusic(page, primary)) continue
        const pageHash = hashes.get(page.fileId)
        const primaryHash = hashes.get(primary.fileId)
        const imageDistance =
          pageHash !== undefined && primaryHash !== undefined
            ? hammingDistance(pageHash, primaryHash)
            : Number.POSITIVE_INFINITY

        const bothHaveText = hasMinText(page) && hasMinText(primary)
        const textSim = bothHaveText
          ? textSimilarity(textFor(page), textFor(primary))
          : 0

        const dhashMatch = imageDistance <= dhashThreshold
        const textMatch = bothHaveText && textSim >= textThreshold
        // When both sides have a dHash, treat it as ground truth. Boilerplate
        // stripping (set-wide title/arranger/composer) can reduce page 1 and
        // page 2 of the same voice to just the shared instrument label, which
        // then scores ~1.0 in textSim — but their dHashes differ widely
        // because the physical pages are different. Falling back to text
        // alone in that situation collapses real page sequences. Text is
        // only allowed to carry a merge when at least one side has no hash.
        const hashesPresent = pageHash !== undefined && primaryHash !== undefined
        const textCarries = textMatch && !hashesPresent
        // The full page text (tempo marks, dynamics, rehearsal numbers) is
        // the one text signal that differs between page 1 and page 2, so a
        // near-identical full text carries a merge over a far dHash: a
        // rescan at another scale moves the hash, not the text.
        const fullSim = fullTextSim(page, primary)
        const fullTextCarries = fullSim >= fullTextThreshold

        if (relation === "unknown") {
          if (imageDistance > unnumberedDhashThreshold) continue
        } else if (!dhashMatch && !textCarries && !fullTextCarries) continue

        // Prefer the primary with the smallest image distance; break ties by
        // highest text similarity so OCR-rich pairs win when hashes are equal.
        if (
          best === null ||
          imageDistance < best.imageDistance ||
          (imageDistance === best.imageDistance && textSim > best.textSimilarity)
        ) {
          best = { primary, imageDistance, textSimilarity: textSim, fullTextSimilarity: fullSim }
        }
      }

      if (best) {
        duplicates.push({
          fileId: page.fileId,
          duplicateOfId: best.primary.fileId,
          slot,
          textSimilarity: best.textSimilarity,
          imageDistance: best.imageDistance,
          fullTextSimilarity: best.fullTextSimilarity,
        })
        demoted.add(page.fileId)
      } else {
        primaries.push(page)
      }
    }

    // Optional hard cap: if a slot still has more than maxPagesPerSlot
    // primaries, the extras are almost likely duplicates we couldn't match
    // via dHash or text in the main pass. Demote each overflow to the
    // closest compatible primary by dHash — but only when that closest
    // primary is itself within the dHash threshold. Two scans of the same
    // physical page can never differ by more than a handful of dHash bits;
    // a distance well beyond the threshold proves the overflow is a
    // legitimate different physical page (e.g. an unmarked page 1 that
    // happens to share slot/clef with a page 2), not a re-scan. Without
    // this gate, the hard cap silently collapses legitimate page sequences
    // when the parser failed to attach a distinguishing pageIndex.
    //
    // Primaries with an explicit distinct page number or a distinct clef
    // remain protected by the `compatible` filter as before, and so do
    // pages that print another numbered title or part line: a voice of a
    // song book has far more than two pages, all of them real.
    if (maxPagesPerSlot !== undefined && primaries.length > maxPagesPerSlot) {
      const keep = primaries.slice(0, maxPagesPerSlot)
      const overflow = primaries.slice(maxPagesPerSlot)
      for (const page of overflow) {
        const compatible = keep.filter(
          (k) => pageRelation(page, k) !== "distinct" && !hasDistinctClef(page, k) && !printsOtherMusic(page, k),
        )
        if (compatible.length === 0) continue

        let bestPrimary = compatible[0]
        let bestDist = Number.POSITIVE_INFINITY
        let bestText = 0
        const pageHash = hashes.get(page.fileId)
        for (const primary of compatible) {
          const primaryHash = hashes.get(primary.fileId)
          const dist =
            pageHash !== undefined && primaryHash !== undefined
              ? hammingDistance(pageHash, primaryHash)
              : Number.POSITIVE_INFINITY
          const textSim = hasMinText(page) && hasMinText(primary)
            ? textSimilarity(textFor(page), textFor(primary))
            : 0
          if (
            dist < bestDist ||
            (dist === bestDist && textSim > bestText)
          ) {
            bestDist = dist
            bestText = textSim
            bestPrimary = primary
          }
        }

        // Require image proximity to the chosen primary before demoting. If
        // both pages had hashes and their distance exceeds the threshold,
        // they are physically different sheets — leave the overflow in
        // place. If either side has no hash, the strong text-sim signal
        // (>= textThreshold) from the same-slot match is allowed to carry,
        // since hash-less inputs typically come from synthetic fixtures.
        const bestFull = fullTextSim(page, bestPrimary)
        if (pageRelation(page, bestPrimary) === "unknown") {
          if (bestDist > unnumberedDhashThreshold) continue
        } else if (bestDist > dhashThreshold && bestFull < fullTextThreshold) {
          const textCarries =
            bestDist === Number.POSITIVE_INFINITY && bestText >= textThreshold
          if (!textCarries) continue
        }

        duplicates.push({
          fileId: page.fileId,
          duplicateOfId: bestPrimary.fileId,
          slot,
          textSimilarity: bestText,
          imageDistance: bestDist,
          fullTextSimilarity: bestFull,
        })
        demoted.add(page.fileId)
      }
    }
  }

  // Of the copies of one page, the least clipped one is the primary, when it
  // ranks the same on approval, pick and scanner cut (clipped-copy.ts): a photocopy
  // cut before scanning has no `scanCut`, but its text lacks letters.
  const byId = new Map(input.files.map((f) => [f.fileId, f]))
  const sameRankBeforeClipped = (inUse: string, candidate: string): boolean => {
    const a = byId.get(inUse)
    const b = byId.get(candidate)
    const chosen = (f: VoiceDedupeFileInput) => f.approvedAtMs !== undefined || f.pickedAtMs !== undefined
    return !!a && !!b && !chosen(a) && !chosen(b) && !!a.scanCut === !!b.scanCut
  }
  const { duplicates: whole } = preferWholeCopies(duplicates, {
    textOf: (id) => {
      const lines = byId.get(id)?.edgeLines
      return lines ? { lines } : undefined
    },
    sameRank: sameRankBeforeClipped,
  })
  // Then the clean one (pencil-copy.ts): a copy written on in pencil loses
  // to one that is not, unless that one is clipped against it.
  const { duplicates: settled } = preferCleanCopies(whole, {
    pencilOf: (id) => byId.get(id)?.pencil,
    sameRank: (inUse, candidate) => {
      if (!sameRankBeforeClipped(inUse, candidate)) return false
      const a = byId.get(inUse)?.edgeLines
      const b = byId.get(candidate)?.edgeLines
      return !a || !b || lettersGained({ id: inUse, lines: a }, { id: candidate, lines: b }) > -CLIPPED_MARGIN
    },
  })
  return { duplicates: settled }
}
