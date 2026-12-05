/**
 * Cross-file key consensus within a voice.
 *
 * When a publisher prints page 2 of a part with a shortened running header
 * (e.g. "1st Alto Saxophone - 2" instead of "1st Eb Alto Saxophone"), the
 * parser correctly extracts name + voice + page index but stores `key=""`
 * for that file. Page 1 of the same voice still carries `key="Eb"`. The
 * two files then live under different (name, key, voice) tuples and show
 * as separate rows in the UI.
 *
 * This module reconciles those by inheriting the key from the other pages
 * of the same voice. It only fills in *empty* keys — it never overrides a
 * non-empty key, so two genuinely-distinct same-name/voice parts (e.g.
 * "Clarinet in Bb" and "Clarinet in A") remain separate.
 *
 * Pure: takes in a flat list of (file, parsed instrument) tuples and
 * returns the keys to overwrite. The DB-touching wrapper lives in
 * `run-analyze.ts`.
 */

/**
 * Valid transposition keys the parser emits (canonical forms from
 * `KEY_PATTERNS` in @notegruva/parser). Two distinct entries from this set in
 * one (name, voice, clef) bucket mean the voice spans real transpositions;
 * anything outside it is OCR noise. Kept as a local mirror so this pure module
 * stays dependency-free.
 */
const CANONICAL_KEYS = new Set(["Bb", "Eb", "Ab", "Db", "F", "C", "G", "D"]);

export interface KeyConsensusInput {
  fileId: string;
  name: string;
  /** Empty string when the OCR header didn't yield a key. */
  key: string;
  voice: number;
  clef?: string;
  /** Skip files the user has manually pinned. */
  isManual: boolean;
}

export interface KeyConsensusResult {
  fileId: string;
  newKey: string;
}

function bucketOf(input: {
  name: string;
  voice: number;
  clef?: string;
}): string {
  return `${input.name}|${input.voice}|${input.clef ?? ""}`;
}

/**
 * Look at the assigned instrument for every non-manual file in the set,
 * group by (name, voice, clef), and pick a single canonical key per group:
 * the most frequent non-empty key. Then emit overwrites for each file whose
 * key is currently empty.
 *
 * Returns an empty list when there are no files to fix (e.g. every file
 * already has a key or every file's key is empty).
 */
export function reconcileKeysWithinVoice(
  inputs: readonly KeyConsensusInput[],
): KeyConsensusResult[] {
  const tallies = new Map<string, Map<string, number>>();
  for (const i of inputs) {
    if (!i.name) continue;
    if (!i.key) continue;
    const bk = bucketOf(i);
    let counts = tallies.get(bk);
    if (!counts) {
      counts = new Map();
      tallies.set(bk, counts);
    }
    counts.set(i.key, (counts.get(i.key) ?? 0) + 1);
  }

  // Decide the key to inherit per bucket. The original case this fixes is a
  // page-2 running header that dropped the key designator ("1st Alto Saxophone
  // - 2"): there's one true key on the voice and the blank page inherits it.
  //
  // Flex / brass-band arrangements break the "one key per (name, voice)"
  // assumption: the same instrument-voice is printed in several transpositions
  // (Eb Bass and Bb Bass are both "tuba, voice 1"; Bb and Eb clarinet both
  // "clarinet, voice 1"). When a bucket genuinely spans two or more *valid*
  // transpositions, an empty key is ambiguous — guessing mis-files the page
  // onto the wrong transposition and the dedupe stages drop it as a false
  // duplicate. Abstain in that case.
  //
  // A non-canonical key (e.g. a bare "B" from a misread "Bb") is OCR noise,
  // not a competing transposition: it doesn't block consensus, and when it's
  // the only thing alongside a real key the real key still wins.
  const chosen = new Map<string, string>();
  for (const [bk, counts] of tallies) {
    const canonicalKeys = [...counts.keys()].filter((k) => CANONICAL_KEYS.has(k));
    if (canonicalKeys.length >= 2) continue; // genuine multi-transposition voice
    if (canonicalKeys.length === 1) {
      chosen.set(bk, canonicalKeys[0]);
      continue;
    }
    // No canonical key present — all readings are noise. Fall back to the most
    // frequent raw value (alphabetical tie-break) so a unanimous misread still
    // consolidates rather than splitting the voice into per-typo rows.
    let bestKey = "";
    let bestCount = 0;
    for (const [k, c] of [...counts.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      if (c > bestCount) {
        bestKey = k;
        bestCount = c;
      }
    }
    if (bestKey) chosen.set(bk, bestKey);
  }

  const out: KeyConsensusResult[] = [];
  for (const i of inputs) {
    if (i.isManual) continue;
    if (!i.name) continue;
    if (i.key) continue;
    const newKey = chosen.get(bucketOf(i));
    if (newKey) out.push({ fileId: i.fileId, newKey });
  }
  return out;
}
