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
): Promise<{ text: string; replace?: string } | undefined> {
  if (current.some(score)) return
  const existing = matchInstruments(current).entries
  const labels = current.filter(line => instrument.test(line))
  // A stamp can leave a recognizable instrument followed by a damaged
  // transposition. Only revisit short, otherwise standalone part headings.
  const damaged = labels.length === 1 && existing.length === 1 && !existing[0].key &&
    /^\s*[1-9IlL]\.\s*[a-z]+\s+in?\s+[a-z0-9 ]{1,6}\s*$/i.test(labels[0])
  if (!damaged && (existing.length || labels.length)) return
  const lines = await read(header)
  if (lines.some(l => score(l.text))) return
  const candidates = lines.filter(l => instrument.test(l.text))
  if (candidates.length !== 1) return
  const { text, mean, box } = candidates[0]
  if (!(mean >= 0.92) || text.length > 40 || !box || /[/,;:()]/.test(text)) return
  const { entries, distinctNames } = matchInstruments([text])
  if (entries.length !== 1 || distinctNames !== 1) return
  if (!damaged) return { text: text.trim() }
  const part = entries[0]
  if (mean >= 0.97 && part.key && part.voice === existing[0].voice && part.name === existing[0].name &&
      /^\s*[1-9]\.\s*[a-z]+\s+in\s+[a-g][b♭#]?\s*$/i.test(text)) {
    return { text: text.trim(), replace: labels[0] }
  }
}
