/**
 * Per-voice structural completeness — does this voice row have enough music
 * compared to its peers in the same note set?
 *
 * Three signals feed the check:
 *
 *  1. **Final barline.** Each page is scanned for the thin–thick double bar
 *     publishers print at the end of a piece. If any page of the voice
 *     carries one, the voice has its ending → structurally complete by
 *     definition, regardless of how thin the part is. This is the strong
 *     signal and overrides the staff-count check.
 *
 *  2. **Staff-system count.** Total staves across the voice's pages,
 *     compared to the median across the set. The naive "page count below
 *     the mode" signal misfires on publishers who cram sparse parts
 *     (piccolo, percussion II) onto one dense page, so we use total staves
 *     as a structural proxy for "how much music is here". A voice falls
 *     below the threshold (≈0.45 × median) → looks short.
 *
 *  3. **Rehearsal-mark coverage.** Single uppercase letters A–Z printed
 *     inside a circle or box at the start of staff systems. Publishers
 *     print the same letters on every voice — they're shared navigation
 *     cues for the conductor — so a letter that appears on multiple
 *     sibling voices but not on this one's pages means a physical page
 *     is missing. This is ground truth and overrides the final-barline
 *     "complete" signal: a voice can carry its ending and still be
 *     missing an interior page. The detector (Claude Vision) has very
 *     high but imperfect recall, so we tolerate a single missing letter
 *     mid-sequence as a likely OCR miss — see
 *     `missingLettersIndicateMissingPages`.
 *
 * A voice flags when (3) judges the missing-letter pattern concerning
 * OR when it looks short on (2) and (1) doesn't rescue it. Otherwise no
 * warning.
 *
 * A song book adds a fourth: the song numbers of its headings, which every
 * voice holds alike (`missingSongs`).
 */

/** Voice row reduced to the minimum needed for the completeness check. */
export interface VoiceCompletenessInput {
  /** Total staff systems across all of the voice's pages. */
  totalStaves: number;
  /** True when at least one page has a known staff count. Voices with no
   *  staff data (pre-staff-count backfill or still-processing files) are
   *  excluded from both the threshold and the per-row check so a partial
   *  rollout doesn't flag everything. */
  hasStaffData: boolean;
  /** True when at least one page of this voice has a detected final
   *  barline. A voice with an ending is structurally complete regardless
   *  of staff count. */
  hasFinalBarline: boolean;
  /** True when the voice owns at least one page with an explicit
   *  pageIndex ≥ 2 but no sibling page covering the earlier index(es).
   *  An unmarked page is treated as covering "page 1", so a voice with a
   *  page-1 scan (no marker) and a page-2 scan (marker) has no gap. The
   *  page markers are ground truth — when this fires, the voice is
   *  missing pages regardless of staff count or final-barline signals
   *  (a page-2 scan that ends with the piece can still be missing
   *  page 1's intro). */
  hasSequenceGap: boolean;
  /** True when the voice's missing-letter pattern is concerning enough
   *  to flag a missing page. Computed by
   *  `missingLettersIndicateMissingPages` at the set level, which
   *  tolerates a single mid-sequence OCR miss but flags multi-letter
   *  gaps or a missing terminal letter. */
  missingPagesLikely: boolean;
  /** True when the voice of a song book lacks songs the other voices have
   *  (`missingSongs`). Ground truth like a page-number gap. */
  hasMissingSongs?: boolean;
}

/**
 * Below this multiplier of median total-staves, a voice looks short. Tuned
 * to clear sparse-but-complete percussion II parts (≈6 staves on a single
 * page in a set whose median runs ~13) while still catching voices that
 * genuinely lost a page (3 staves on alto sax v1 in the same set).
 */
export const STAFF_SHORT_THRESHOLD_RATIO = 0.45;

/** Minimum number of voices with staff data before we'll claim a threshold. */
export const MIN_VOICES_FOR_THRESHOLD = 3;

/** Absolute floor on the number of distinct voices that must share a
 *  letter for it to enter the set-wide rehearsal-mark consensus. Acts as
 *  a minimum even in tiny sets — a one-off OCR misread (`8` → `B`,
 *  `0` → `O`, …) must not drive a "missing pages" flag elsewhere. */
export const MIN_VOICES_FOR_LETTER_CONSENSUS = 3;

/** Fraction of voices that must independently register a letter before we
 *  treat it as a set-wide rehearsal mark. The detector's recall on
 *  circled/boxed letters is well below 100% — PaddleOCR misses many
 *  glyphs that the eye reads easily — so a letter that fires on only a
 *  handful of voices is more likely a detector-recall artifact than a
 *  real shared mark. Requiring a majority of voices to agree prevents
 *  low-recall sets from cascading into false-positive "missing" flags on
 *  voices whose scans are actually complete (observed on A Starlit
 *  Fantasy: letter "C" detected on 3 of ~30 voices flagged 27 voices as
 *  missing the C, including Flute 1 in C, which had every page). */
export const LETTER_CONSENSUS_MAJORITY_FRACTION = 0.5;

/**
 * Compute the minimum total-staff-system count a voice needs to look
 * structurally complete in this set. Returns `null` when there's too little
 * data to make a claim — in that case no row should be flagged.
 */
export function computeStaffShortThreshold(
  voices: ReadonlyArray<{ totalStaves: number; hasStaffData: boolean }>,
): number | null {
  const totals = voices
    .filter((v) => v.hasStaffData)
    .map((v) => v.totalStaves)
    .sort((a, b) => a - b);
  if (totals.length < MIN_VOICES_FOR_THRESHOLD) return null;
  const median = totals[Math.floor(totals.length / 2)];
  return median * STAFF_SHORT_THRESHOLD_RATIO;
}

/**
 * Compute the set-wide rehearsal-mark consensus: letters that appear on a
 * majority of voices in the set, with `MIN_VOICES_FOR_LETTER_CONSENSUS` as
 * an absolute floor.
 *
 * Callers must pass only voices whose letters are KNOWN — i.e. every page
 * was actually analysed (`rehearsalMarks` non-null). Voices with unknown
 * letters can neither vote nor be flagged; see `voiceLetters` in
 * voice-validation-summary.
 *
 * Two guards keep this robust to detector noise:
 *
 *  1. The denominator is **all** known voices, not just voices that
 *     happened to register a letter. If the detector picks up letters on a
 *     small minority of voices, no letter can clear `voices.length * 0.5`
 *     and the consensus comes back empty (no voice flags), which is the
 *     correct behaviour when recall is low.
 *  2. The absolute floor still applies, so a 4-voice set with a single
 *     spurious shared letter (2 out of 4 = 50%) still won't flag.
 *
 * Returns `null` when there are fewer voices than the absolute floor —
 * too little data to make any claim.
 */
export function computeSetLetterConsensus(
  voices: ReadonlyArray<{ voiceLetters: ReadonlyArray<string> }>,
): string[] | null {
  if (voices.length < MIN_VOICES_FOR_LETTER_CONSENSUS) return null;

  const counts = new Map<string, number>();
  for (const v of voices) {
    const seen = new Set<string>();
    for (const letter of v.voiceLetters) {
      if (seen.has(letter)) continue;
      seen.add(letter);
      counts.set(letter, (counts.get(letter) ?? 0) + 1);
    }
  }

  const minVoices = Math.max(
    MIN_VOICES_FOR_LETTER_CONSENSUS,
    Math.ceil(voices.length * LETTER_CONSENSUS_MAJORITY_FRACTION),
  );

  const consensus: string[] = [];
  for (const [letter, count] of counts) {
    if (count >= minVoices) consensus.push(letter);
  }
  consensus.sort();
  return consensus;
}

/**
 * Derive the letters this voice is missing relative to the set consensus.
 * Returns `null` (no claim) when the consensus is null. An empty array
 * means the voice has every consensus letter — i.e. structurally complete
 * on this signal.
 *
 * The returned list is used for UI display (the hover tooltip on the
 * warning). Whether the missing-letter pattern is *concerning enough to
 * actually flag the voice* is a separate question — see
 * `missingLettersIndicateMissingPages`.
 */
export function deriveMissingRehearsalLetters(
  voiceLetters: ReadonlyArray<string>,
  consensus: ReadonlyArray<string> | null,
): string[] | null {
  if (consensus === null) return null;
  const have = new Set(voiceLetters);
  return consensus.filter((l) => !have.has(l));
}

/**
 * Decide whether the missing-letter pattern actually warrants flagging the
 * voice as structurally short. Vision's recall isn't perfect — it
 * occasionally misses a single letter mid-page on otherwise complete
 * scans. We tolerate that, but a real missing page leaves a much more
 * recognisable signature:
 *
 * - **2 or more letters missing** → flag. A single OCR miss is plausible;
 *   two in the same voice almost never is.
 * - **Exactly 1 missing AND it is the last consensus letter** → flag. The
 *   end of the piece dropped off, so the voice is likely missing its
 *   final page.
 * - **Exactly 1 missing AND that letter is anywhere else in the
 *   sequence** → don't flag. The voice has letters after the gap, so
 *   the page that *would* contain the missing letter is almost certainly
 *   present and Vision just didn't recognise the letter on it.
 */
export function missingLettersIndicateMissingPages(
  voiceLetters: ReadonlyArray<string>,
  consensus: ReadonlyArray<string> | null,
): boolean {
  if (consensus === null || consensus.length === 0) return false;
  const have = new Set(voiceLetters);
  const missing = consensus.filter((l) => !have.has(l));
  if (missing.length === 0) return false;
  if (missing.length >= 2) return true;
  return missing[0] === consensus[consensus.length - 1];
}

/**
 * Returns true when this voice's total staff count falls below the
 * structural-completeness threshold for the set AND the voice has no
 * detected final barline on any of its pages — OR when the voice is
 * missing rehearsal-mark letters relative to the set consensus.
 *
 * A confirmed final barline trumps the staff-count signal (a part can be
 * legitimately short and still complete if it ends), but does NOT trump
 * missing rehearsal letters — a voice can carry its ending and still be
 * missing an interior page. Voices without staff data and sets without a
 * threshold are still subject to the rehearsal-letter and sequence-gap
 * signals, which are ground truth.
 */
export function isVoiceStructurallyShort(
  voice: VoiceCompletenessInput,
  threshold: number | null,
): boolean {
  if (voice.hasSequenceGap) return true;
  if (voice.missingPagesLikely) return true;
  if (voice.hasMissingSongs) return true;
  if (threshold === null) return false;
  if (!voice.hasStaffData) return false;
  if (voice.hasFinalBarline) return false;
  return voice.totalStaves < threshold;
}

/**
 * Returns true when the voice's pages don't cover a contiguous sequence
 * starting at page 1. Each scan contributes a 1-based page index — explicit
 * markers ("Baritone - 2") give the true index, while a missing marker is
 * treated as page 1 (publishers almost never print "- 1" on the opening
 * page). The voice is gap-free when every index from 1 to max(pageIndex)
 * has at least one page; otherwise some physical page is missing.
 *
 * The detector intentionally allows duplicate coverage of the same index
 * (two unmarked scans, two scans both marked "- 2") — over-coverage is not
 * a completeness problem. Only under-coverage is.
 */
export function detectVoiceSequenceGap(
  pageIndices: ReadonlyArray<number | undefined>,
): boolean {
  if (pageIndices.length === 0) return false;
  const present = new Set<number>();
  let maxIndex = 1;
  for (const raw of pageIndices) {
    const idx = raw ?? 1;
    if (!Number.isFinite(idx) || idx < 1) continue;
    present.add(idx);
    if (idx > maxIndex) maxIndex = idx;
  }
  for (let i = 1; i <= maxIndex; i++) {
    if (!present.has(i)) return true;
  }
  return false;
}

/** One voice of a song book, for `missingSongs`. */
export interface SongVoiceInput {
  key: string;
  /** The song numbers each page of the voice reads; [] for a page that reads
   *  none. */
  pageSongs: ReadonlyArray<ReadonlyArray<number>>;
}

/**
 * The songs each voice of a song book may be missing (docs/spec/note-set-status.md,
 * *Missing songs in a song book*), by voice key. A voice that is not in the
 * map is not flagged. `songBook`: some voice of the set passes the
 * three-page test of the page order (`isSongBookVoice`); in any other set
 * nothing is flagged.
 *
 * - The voices that count read a song number on some page. A voice is judged
 *   only when every one of its pages reads one: a page with no number read
 *   may hold the songs.
 * - A song is missing from a voice when it reads the number on no page and
 *   at least half of the other voices that count do (rounded up, at least
 *   one). So one voice's misread number makes no other voice short.
 * - The voice is flagged when two or more missing songs are in a row, or
 *   when one missing song is the lowest number on a page in at least half of
 *   the other voices (a lost page that held one song). One missing number
 *   alone is a heading OCR did not read. Only the songs of a flagged run are
 *   returned.
 */
export function missingSongs(
  voices: ReadonlyArray<SongVoiceInput>,
  songBook: boolean,
): Map<string, number[]> {
  const flagged = new Map<string, number[]>();
  if (!songBook) return flagged;
  const counting = voices.filter((v) => v.pageSongs.some((songs) => songs.length > 0));
  for (const voice of counting) {
    if (voice.pageSongs.some((songs) => songs.length === 0)) continue;
    const others = counting.filter((v) => v.key !== voice.key);
    const half = Math.max(1, Math.ceil(others.length / 2));
    const readBy = new Map<number, number>();
    const startBy = new Map<number, number>();
    for (const other of others) {
      for (const n of new Set(other.pageSongs.flat())) readBy.set(n, (readBy.get(n) ?? 0) + 1);
      const starts = new Set(other.pageSongs.filter((s) => s.length > 0).map((s) => Math.min(...s)));
      for (const n of starts) startBy.set(n, (startBy.get(n) ?? 0) + 1);
    }
    const have = new Set(voice.pageSongs.flat());
    const missing = [...readBy]
      .filter(([n, count]) => count >= half && !have.has(n))
      .map(([n]) => n)
      .sort((a, b) => a - b);
    const hits = songRuns(missing).filter((run) => run.length >= 2 || (startBy.get(run[0]) ?? 0) >= half);
    if (hits.length > 0) flagged.set(voice.key, hits.flat());
  }
  return flagged;
}

/** Numbers in a row, as runs: [1, 2, 3, 9] gives [[1, 2, 3], [9]]. */
function songRuns(numbers: ReadonlyArray<number>): number[][] {
  const runs: number[][] = [];
  for (const n of numbers) {
    const last = runs[runs.length - 1];
    if (last && last[last.length - 1] === n - 1) last.push(n);
    else runs.push([n]);
  }
  return runs;
}

/** The songs a voice may be missing, as the voice table says them: "1 til 3,
 *  9". */
export function songRangeText(numbers: ReadonlyArray<number>): string {
  return songRuns([...numbers].sort((a, b) => a - b))
    .map((run) => (run.length === 1 ? `${run[0]}` : `${run[0]} til ${run[run.length - 1]}`))
    .join(", ");
}
