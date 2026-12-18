import { midi, type Bar, type Score, type Hit } from "./score"

// Compare the live parts so corrections also update the score notice.
export function unequalBars(lines: { score: Score }[]) {
  if (lines.length < 2) return []
  return lines[0].score.bars.flatMap((bar, i) =>
    lines.some((line) => Math.abs(line.score.bars[i].beats - bar.beats) > 0.01) ? [i + 1] : [],
  )
}

function symbol(h: Hit, shift?: number) {
  return h.rest
    ? "r"
    : h.drum
      ? "d" + h.voice
      : String(midi(h.step, h.octave, h.alter) + (shift ?? h.shift ?? 0))
}
function signature(b: Bar, shift?: number) {
  return b.hits.map((h) => [h.beat, h.duration, symbol(h, shift)].join("/")).join(" ")
}
// Never silently shift an OMR comparison after a missing or inserted bar.
export function agreement(bar: Bar, reader: Score | undefined, i: number, count: number) {
  if (!reader || reader.bars.length !== count || bar.hits.some((h) => h.drum)) return null
  return signature(bar) === signature(reader.bars[i])
}
export function reviewKey(bar: Bar) {
  return JSON.stringify(
    bar.hits.map((h) => [symbol(h), h.voice, h.beat, h.duration, h.staccato, h.accent, h.tied]),
  )
}
export function sounding(bar: Bar, shift?: number) {
  return bar.hits
    .filter((h) => !h.grace)
    .map((h) => {
      if (h.rest) return "–"
      if (h.drum) return h.voice === "1" ? "Ø" : "N"
      const m = midi(h.step, h.octave, h.alter) + (shift ?? h.shift ?? 0)
      return (
        ["C", "D♭", "D", "E♭", "E", "F", "G♭", "G", "A♭", "A", "B♭", "H"][((m % 12) + 12) % 12] +
        (Math.floor(m / 12) - 1)
      )
    })
    .join(" ")
}
export function compareLine(a: Bar, b: Bar, left?: number, right?: number) {
  if (!a || !b || a.hits.some((h) => h.drum) || b.hits.some((h) => h.drum)) return ""
  const x = a.hits.filter((h) => !h.grace),
    y = b.hits.filter((h) => !h.grace)
  if (
    !x.some((h) => !h.rest) ||
    x.length !== y.length ||
    x.some((h, i) => h.rest !== y[i].rest || h.beat !== y[i].beat || h.duration !== y[i].duration)
  )
    return ""
  return x.every((h, i) => h.rest || (Number(symbol(h, left)) - Number(symbol(y[i], right))) % 12 === 0)
    ? "Samme toner¹"
    : "Samme rytme"
}
export type Line = { name: string; score: Score; sound: string; transpose?: number }
export function joinParts(lines: Line[]) {
  const xmls = lines.map((l) => new DOMParser().parseFromString(l.score.xml, "application/xml"))
  const doc = xmls[0].cloneNode(true) as Document
  const list = doc.querySelector("part-list")!
  list.replaceChildren()
  doc.querySelectorAll("part").forEach((n) => n.remove())
  const title = doc.querySelector("movement-title")
  if (title)
    title.textContent = (doc.querySelector("work-title")?.textContent || "Partitur") + " · Kontrollutkast"
  doc.querySelectorAll("source").forEach((n) => n.remove())
  xmls.forEach((part, i) => {
    const info = part.querySelector("score-part")!
    const data = part.querySelector("part")!
    // Prefix both xml ids and MusicXML references, including instruments on percussion notes.
    for (const e of part.querySelectorAll("[id]")) e.id = "s" + (i + 1) + "-" + e.id
    info.querySelector("part-name")!.textContent = lines[i].name
    if (!info.querySelector("part-abbreviation")) {
      const abbr = part.createElement("part-abbreviation")
      abbr.textContent = lines[i].name
        .replace("klarinett", "kl.")
        .replace("Klarinett", "Kl.")
        .replace("kornett", "korn.")
        .replace("Kornett", "Korn.")
        .replace(" (trombone)", "")
        .replace("Barytonsaksofon", "Bar.sax")
      info.querySelector("part-name")!.after(abbr)
    }
    // Page breaks from another part must not force breaks in the full score.
    // Preserve part-specific markings, including tempo changes and expression.
    if (i > 0) data.querySelectorAll("print").forEach((el) => el.remove())
    list.append(info)
    doc.documentElement.append(data)
  })
  return new XMLSerializer().serializeToString(doc)
}
export function splitParts(xml: string) {
  if (/<!ENTITY/i.test(xml)) throw Error("XML-entiteter støttes ikke.")
  const doc = new DOMParser().parseFromString(xml, "application/xml")
  const parts = [...doc.querySelectorAll("score-partwise > part")]
  if (parts.length <= 1) return [xml]
  if (parts.length > 40) throw Error("Velg et partitur med maksimalt 40 stemmer.")
  const list = doc.querySelector("part-list")!
  const definitions = [...list.querySelectorAll("score-part")]
  list.replaceChildren()
  parts.forEach((p) => p.remove())
  return parts.map((p) => {
    const info = definitions.find((el) => el.id === p.id)
    if (!info) throw Error("Stemme uten instrumentinfo.")
    list.replaceChildren(info)
    doc.documentElement.append(p)
    const text = new XMLSerializer().serializeToString(doc)
    p.remove()
    return text
  })
}

// Identify sustained doubling across the arrangement before flagging an isolated difference.
// Matching octave equivalents is intentional: piccolo and clarinet can double in different registers.
export function parallelChecks(lines: Line[], selected: string) {
  const line = lines.find((t) => t.name === selected)
  if (!line || line.score.bars.length < 12) return []
  const warnings: string[][] = line.score.bars.map(() => [])
  for (const other of lines) {
    if (other === line || other.score.bars.length !== line.score.bars.length) continue
    let matches = 0
    const differs: number[] = []
    line.score.bars.forEach((b, i) => {
      const right = other.score.bars[i]
      if (![...b.hits, ...right.hits].some((h) => !h.rest && !h.drum)) return
      const result = compareLine(b, right, line.transpose, other.transpose)
      if (result === "Samme toner¹") matches++
      else differs.push(i)
    })
    if (matches >= 10 && matches >= 4 * differs.length) {
      for (const i of differs) warnings[i].push(other.name)
    }
  }
  return warnings
}
