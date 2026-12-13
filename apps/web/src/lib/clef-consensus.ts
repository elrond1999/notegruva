/**
 * Cross-file clef consensus within a voice, for instruments printed in a
 * treble-clef and a bass-clef edition (baritone, euphonium).
 *
 * The clef is part of a voice's identity there, so a page whose header did
 * not show it ("EUPHONIUM - 2") lands in another row than page 1 ("EUPHONIUM"
 * with a bass clef). When every page of the voice that has a clef agrees on
 * one, the pages with none inherit it, so the part shows as one row. Two
 * clefs on one voice are two real editions: a page with none is then left
 * alone. "c" counts as no clef: these editions are treble or bass only, and
 * a "c" is a template misread.
 *
 * Pure, like `key-consensus.ts`; the DB wrapper lives in `run-analyze.ts`.
 */

export interface ClefConsensusInput {
  fileId: string;
  name: string;
  key: string;
  voice: number;
  clef?: string;
  /** Skip files the user has manually pinned. */
  isManual: boolean;
}

export interface ClefConsensusResult {
  fileId: string;
  newClef: "treble" | "bass";
}

const EDITION_CLEFS = new Set(["treble", "bass"]);

export function reconcileClefsWithinVoice(
  inputs: readonly ClefConsensusInput[],
  hasVariableClef: (name: string) => boolean,
): ClefConsensusResult[] {
  const bucketOf = (i: ClefConsensusInput) => `${i.name}|${i.key}|${i.voice}`;
  const clefs = new Map<string, Set<string>>();
  for (const i of inputs) {
    if (!i.name || !hasVariableClef(i.name) || !i.clef || !EDITION_CLEFS.has(i.clef)) continue;
    const bk = bucketOf(i);
    if (!clefs.has(bk)) clefs.set(bk, new Set());
    clefs.get(bk)!.add(i.clef);
  }

  const out: ClefConsensusResult[] = [];
  for (const i of inputs) {
    if (i.isManual || !i.name || !hasVariableClef(i.name)) continue;
    if (i.clef && EDITION_CLEFS.has(i.clef)) continue;
    const found = clefs.get(bucketOf(i));
    if (found?.size !== 1) continue;
    const [clef] = found;
    out.push({ fileId: i.fileId, newClef: clef as "treble" | "bass" });
  }
  return out;
}
