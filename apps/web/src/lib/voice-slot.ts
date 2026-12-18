import { hasVariableClef, type Clef } from "@notegruva/parser"

/** The parts of `files.assigned_instrument` a voice slot is made of. */
export interface SlotInstrument {
  name?: string
  key?: string
  voice?: number
  clef?: Clef
  /** The part of a flex set (lib/flex-parts.ts). */
  part?: string
}

/**
 * The voice slot of a page: the bucket voice-dedupe compares scans in, and
 * the slot piece-cluster looks for recurring sheets in (run-analyze.ts).
 *
 * Name, key and voice, plus the clef for an instrument with one fixed clef.
 * There a printed clef ("Tuba T. C.", "Trombone in Bb Treble Clef") is
 * another edition than a label without one (the parser drops a clef that
 * only names the normal one), so the two must never be compared as scans of
 * one page: with the key lost to OCR ("B Tuba T. C.") they shared a bucket
 * with the plain part, the layouts are alike, and the plain part's page
 * vanished as a duplicate. Baritone and euphonium keep the clef out of the
 * slot (`hasVariableClef`): their clef is often only template-detected on one
 * of two scans, and voice-dedupe's own clef guard handles them.
 *
 * In a flex set the part counts too: "Part 3 in F" and "Part 4 in F" are both
 * horn music, and never scans of one page.
 */
export function voiceSlot(inst: SlotInstrument): string {
  const base = `${inst.name}|${inst.key ?? ""}|${inst.voice ?? 1}`
  const slot = inst.name && !hasVariableClef(inst.name) ? `${base}|${inst.clef ?? ""}` : base
  return inst.part ? `${slot}|part ${inst.part}` : slot
}
