import { kit } from "./instruments"
import { shiftFor } from "@/lib/studio/types"
import { midi, type Score } from "./score"
import type { Line } from "./ensemble"

type Source = { name: string; fifths?: number; clef: string; explicit?: number; metadata?: number }
const pc = (v: number) => ((v % 12) + 12) % 12

// Give unambiguous parts more weight. Never infer a key from the title or number of measures.
function choices(s: Source): number[] {
  if (s.explicit !== undefined) return [s.explicit]
  if (s.metadata) return [s.metadata]
  const n = s.name.toLowerCase().replaceAll("♭", "b").replace("saksofon", "sax")
  if (s.clef === "percussion" || /percussion|slagverk/.test(n)) return []
  if (s.clef === "F") return [0]
  if (s.clef !== "G") return []
  const key = n.match(/(?:^|[ (])(bb|b|ess|eb|f|c|db|dess)\b/)?.[1]
  if (key) {
    const k = (
      { b: "Bb", bb: "Bb", eb: "Eb", ess: "Eb", f: "F", db: "Db", dess: "Db", c: "C" } as Record<
        string,
        string
      >
    )[key]
    return [shiftFor(n.replace(/^(tuba)\b.*/, "tuba"), k, "treble")]
  }
  if (/piccolo/.test(n)) return [12, 13]
  if (/bass?\s*(clar|klar)|bassklar|tenor.*sax|euphon|baryton(?!.*sax)|baritone(?!.*sax)/.test(n))
    return [-14]
  if (/sax/.test(n)) return /bar[yi]/.test(n) ? [-21] : /alto?/.test(n) ? [-9] : /sopran/.test(n) ? [-2] : []
  if (/clarinet|klarinett|cornet|kornett/.test(n)) return [-2, 3]
  if (/trombone/.test(n)) return [0, -14]
  if (/flugel|flygel|trumpet|trompet/.test(n)) return [-2, 0]
  if (/horn/.test(n)) return [-7, -9]
  if (/tuba/.test(n)) return [-21, -26]
  if (/flute|fløyte|oboe|violin/.test(n)) return [0]
  return []
}

export function shifts(parts: Source[]) {
  const options = parts.map(choices)
  const votes = Array<number>(12).fill(0)
  parts.forEach(({ fifths }, i) => {
    if (fifths === undefined) return
    for (const shift of options[i]) votes[pc(7 * fifths + shift)] += options[i].length === 1 ? 3 : 1
  })
  const best = Math.max(...votes)
  const key = votes.indexOf(best)
  const clear = best >= 3 && votes.lastIndexOf(best) === key
  return parts.map(({ fifths, explicit }, i) => {
    if (explicit !== undefined) return explicit
    const opts = options[i]
    if (opts.length === 1) return opts[0]
    if (!clear || fifths === undefined) return 0
    return opts.find((v) => pc(7 * fifths + v) === key) ?? 0
  })
}

export function metadata(xml: string, name: string, metadata?: number): Source {
  const doc = new DOMParser().parseFromString(xml, "application/xml")
  const first = doc.querySelector("part measure attributes")
  const key = first?.querySelector("key fifths")
  const t = doc.querySelector("part transpose")
  return {
    name,
    metadata,
    clef: first?.querySelector("clef sign")?.textContent ?? "",
    fifths: key ? Number(key.textContent) : undefined,
    explicit: t
      ? Number(t.querySelector("chromatic")?.textContent ?? 0) +
        12 * Number(t.querySelector("octave-change")?.textContent ?? 0)
      : undefined,
  }
}

// Dynamic transpositions belong to the individual events, including changes after the first bar.
export function adjust(score: Score, offset: number) {
  if (!offset) return score
  return {
    ...score,
    bars: score.bars.map((b) => ({ ...b, hits: b.hits.map((h) => ({ ...h, shift: h.shift + offset })) })),
  }
}

// Ignore passing notes. Report only repeated same-register semitone conflicts on simultaneous attacks.
export function clashes(lines: Line[], suggestions = previewKeys(lines)) {
  const issues: { bar: number; names: string[] }[] = []
  if (lines.length < 2) return issues
  lines[0].score.bars.forEach((_, i) => {
    const attacks = new Map<number, Map<number, Map<string, number>>>()
    for (const line of lines) {
      if (unpitched(line)) continue
      for (const h of line.score.bars[i]?.hits ?? []) {
        if (h.rest || h.grace || h.drum || h.tied || h.duration < 0.5) continue
        const tick = Math.round(h.beat * 96)
        const chord = attacks.get(tick) ?? new Map<number, Map<string, number>>()
        attacks.set(tick, chord)
        const note = midi(h.step, h.octave, h.alter) + (line.transpose ?? h.shift)
        const pitch = pc(note)
        const names = chord.get(pitch) ?? new Map<string, number>()
        names.set(line.name, note)
        chord.set(pitch, names)
      }
    }
    const count = new Map<string, number>()
    const suspect = new Set<string>()
    for (const chord of attacks.values()) {
      for (const [pitch, left] of chord) {
        const right = chord.get(pc(pitch + 1))
        if (!right) continue
        for (const [a, low] of left)
          for (const [b, high] of right) {
            if (a === b || high - low !== 1) continue
            const pair = JSON.stringify([a, b])
            const n = (count.get(pair) ?? 0) + 1
            count.set(pair, n)
            if (n >= 2) {
              suspect.add(a)
              suspect.add(b)
            }
          }
      }
    }
    lines.forEach((line, j) => {
      if (line.score.bars[i]?.hits.some((h, k) => suggestions.corrected[j].score.bars[i].hits[k] !== h))
        suspect.add(line.name)
    })
    if (suspect.size)
      issues.push({ bar: i + 1, names: lines.map((l) => l.name).filter((name) => suspect.has(name)) })
  })
  return issues
}

export function withShift(xml: string, shift: number) {
  if (!shift) return xml
  const doc = new DOMParser().parseFromString(xml, "application/xml")
  const attr = doc.querySelector("part measure attributes")
  if (!attr || doc.querySelector("part transpose")) return xml
  const t = doc.createElement("transpose")
  const chromatic = doc.createElement("chromatic")
  chromatic.textContent = String(shift % 12)
  t.append(chromatic)
  if (Math.abs(shift) >= 12) {
    const octave = doc.createElement("octave-change")
    octave.textContent = String(Math.trunc(shift / 12))
    t.append(octave)
  }
  attr.append(t)
  return new XMLSerializer().serializeToString(doc)
}

export function unpitched(line: Line) {
  return kit(line.sound) || /^(percussion|slagverk)( |$)/i.test(line.name)
}

// Audition only. Require both an unmarked natural outside the key and a corroborating
// simultaneous attack from another part. Never modify the source XML or saved score.
export function previewKeys<T extends Line>(lines: T[]) {
  let count = 0
  const attacks = new Map<string, Set<string>>()
  const key = (i: number, beat: number, pitch: number) => [i, Math.round(beat * 96), pc(pitch)].join("/")
  for (const l of lines) {
    if (unpitched(l)) continue
    l.score.bars.forEach((b, i) => {
      for (const h of b.hits) {
        if (h.drum || h.rest || h.tied || h.grace) continue
        const k = key(i, h.beat, midi(h.step, h.octave, h.alter) + (l.transpose ?? h.shift))
        const names = attacks.get(k) ?? new Set<string>()
        names.add(l.name)
        attacks.set(k, names)
      }
    })
  }
  const corrected = lines.map((l) => ({
    ...l,
    score: {
      ...l.score,
      bars: l.score.bars.map((b, i) => ({
        ...b,
        hits: b.hits.map((h) => {
          if (unpitched(l) || !h.keyHint || h.alter || h.drum || h.rest || h.grace || h.tied) return h
          const k = key(i, h.beat, midi(h.step, h.octave, h.keyHint) + (l.transpose ?? h.shift))
          if (![...(attacks.get(k) ?? [])].some((name) => name !== l.name)) return h
          count++
          return { ...h, alter: h.keyHint }
        }),
      })),
    },
  }))
  return { count, corrected }
}
