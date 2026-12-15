import type { PaddleLine } from "@notegruva/ocr"
import { hasScoreKeyword, matchInstruments } from "@notegruva/parser"

// Only rescue a single, explicit part label. A score's first staff, equipment
// lists and ambiguous abbreviations are unsafe evidence for filing the page.
const instrument = /\b(?:flute|oboe|bassoon|clarinet|saxophone|trumpet|cornet|horn|trombone|tuba|baritone|euphonium|timpani|percussion|piccolo|xylophone|vibraphone|marimba|piano|harp|flugelhorn)\b/i
const score = (line: string) => hasScoreKeyword(line) || /\b(?:choir|kor|conductor|partitur)\b/i.test(line)

export async function scannerLabel(
  header: Buffer,
  current: string[],
  read: (image: Buffer) => Promise<PaddleLine[]>,
): Promise<string | undefined> {
  if (current.some(line => score(line) || instrument.test(line)) || matchInstruments(current).entries.length) return
  const lines = await read(header)
  if (lines.some(l => score(l.text))) return
  const candidates = lines.filter(l => instrument.test(l.text))
  if (candidates.length !== 1) return
  const { text, mean, box } = candidates[0]
  if (!(mean >= 0.92) || text.length > 40 || !box || /[/,;:()]/.test(text)) return
  const { entries, distinctNames } = matchInstruments([text])
  if (entries.length === 1 && distinctNames === 1) return text.trim()
}
