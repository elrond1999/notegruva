/**
 * Multi-pass matching of instrument pages to expected voice slots.
 *
 * Pass 1 — exact match (name + key + voice + clef + flex part)
 * Pass 2 — name + voice + clef (ignore key differences like Bb vs B.C.)
 * Pass 3 — name-only (pick the closest unfilled slot by voice number)
 *
 * Clef is part of the slot identity because publisher instrumentation lists
 * routinely include same-name/voice parts that differ only by clef — most
 * commonly "Baritone (Bass Clef)" and "Baritone (Treble Clef)" as two
 * distinct voice-1 entries. Without clef in the slot key both expected
 * entries collapse to the same slot, a single B.C. scan fills it, and the
 * UI ends up showing that scan under the T.C. label too.
 */

import { isSharedPart, JUNIOR_VOICE, sharedPartNames } from "@notegruva/parser";
import { voiceNameId } from "@/lib/voice-names";

export interface ExpectedVoice {
  name: string;
  key: string;
  voice: number;
  clef?: string;
  /** The part of a flex set (lib/flex-parts.ts). */
  part?: string;
}

export interface PageInstrument {
  id: string;
  name: string;
  key: string;
  voice: number;
  clef?: string;
  /** The part of a flex set (lib/flex-parts.ts). */
  part?: string;
}

export interface MatchResult {
  /** Map from slot key (`voiceNameId`) to matched page IDs. */
  slotMatches: Map<string, string[]>;
  /** Page IDs that didn't match any expected slot. */
  unmatchedPageIds: string[];
}

/**
 * A page is clef-compatible with a slot when the clefs match exactly, when
 * either side has no clef (we only know the clef when the parser or template
 * detector picked one up — missing clef shouldn't block matching), or when
 * either side is "c" (C clef). C clef is rare in band repertoire and a
 * frequent template-detector misread, so we treat it as a soft hint rather
 * than a hard constraint — otherwise a Vision misclassification on a cover
 * page (e.g. tagging a Bb trumpet solo as alto-clef) silently drops the
 * matching part page, which is exactly the regression this guard exists to
 * prevent.
 */
function clefCompatible(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return true;
  if (a === "c" || b === "c") return true;
  return a === b;
}

/** A line of an instrument list names no flex part, so it fits any. */
function partCompatible(a: string | undefined, b: string | undefined): boolean {
  return !a || !b || a === b;
}

export function matchPagesToExpectedSlots(
  expected: ExpectedVoice[],
  pages: PageInstrument[],
): MatchResult {
  // Deduplicate expected slots
  const slots = new Map<string, string[]>();
  for (const inst of expected) {
    const key = voiceNameId(inst);
    if (!slots.has(key)) slots.set(key, []);
  }

  const matchedPageIds = new Set<string>();

  // Pass 1: exact match (name + key + voice + clef)
  for (const p of pages) {
    const key = voiceNameId(p);
    const slot = slots.get(key);
    if (slot) {
      slot.push(p.id);
      matchedPageIds.add(p.id);
    }
  }

  // Pass 2: name + voice, ignore key; respect clef when both sides have one
  for (const p of pages) {
    if (matchedPageIds.has(p.id)) continue;
    for (const [key, ids] of slots) {
      if (ids.length > 0) continue; // already filled
      const [slotName, , slotVoiceStr, slotClef, slotPart] = key.split("|");
      if (p.name === slotName && p.voice === Number(slotVoiceStr)
        && clefCompatible(p.clef, slotClef || undefined) && partCompatible(p.part, slotPart)) {
        ids.push(p.id);
        matchedPageIds.add(p.id);
        break;
      }
    }
  }

  // Shared parts: the list names one sheet for several instruments ("C
  // Flute-Piccolo"), so a plain "Flute" page of that voice number is a page
  // of that sheet. Every such page lands there, also when the slot already
  // holds one (page 2 of the part, or the piccolo's copy).
  for (const p of pages) {
    if (matchedPageIds.has(p.id) || isSharedPart(p.name)) continue;
    for (const [key, ids] of slots) {
      const [slotName, , slotVoiceStr] = key.split("|");
      if (!isSharedPart(slotName) || p.voice !== Number(slotVoiceStr)) continue;
      if (!sharedPartNames(slotName).includes(p.name)) continue;
      ids.push(p.id);
      matchedPageIds.add(p.id);
      break;
    }
  }

  // Pass 3: name-only, closest unfilled slot by voice number; still respect clef
  for (const p of pages) {
    if (matchedPageIds.has(p.id)) continue;
    let bestKey: string | null = null;
    let bestDiff = Infinity;
    for (const [key, ids] of slots) {
      if (ids.length > 0) continue;
      const [slotName, , slotVoiceStr, slotClef, slotPart] = key.split("|");
      if (p.name !== slotName) continue;
      if (!clefCompatible(p.clef, slotClef || undefined) || !partCompatible(p.part, slotPart)) continue;
      // A junior part is an easier version, never a numbered part's page.
      if ((p.voice === JUNIOR_VOICE) !== (Number(slotVoiceStr) === JUNIOR_VOICE)) continue;
      const diff = Math.abs(p.voice - Number(slotVoiceStr));
      if (diff < bestDiff) {
        bestDiff = diff;
        bestKey = key;
      }
    }
    if (bestKey) {
      slots.get(bestKey)!.push(p.id);
      matchedPageIds.add(p.id);
    }
  }

  const unmatchedPageIds = pages
    .filter((p) => !matchedPageIds.has(p.id))
    .map((p) => p.id);

  return { slotMatches: slots, unmatchedPageIds };
}
