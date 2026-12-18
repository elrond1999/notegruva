import { identify, drums, midiDrum, pitchedPercussion } from "./instruments"
import { measureHints } from "./key-signature"
import { signs, type Signs } from "./navigation"
const value = (el: Element, tag: string) => el.querySelector(tag)?.textContent ?? ""
export const steps = ["C", "D", "E", "F", "G", "A", "B"]
export const lengths = [
  ["whole", 4, "Hel"],
  ["half", 2, "Halv"],
  ["quarter", 1, "Firedel"],
  ["eighth", 0.5, "Åttedel"],
  ["16th", 0.25, "Sekstendel"],
  ["32nd", 0.125, "32-del"],
] as const
export function midi(step: string, octave: number, alter: number) {
  return 12 * (octave + 1) + [0, 2, 4, 5, 7, 9, 11][steps.indexOf(step)] + alter
}
export type Hit = {
  id: string
  bar: number
  beat: number
  duration: number
  voice: string
  step: string
  octave: number
  keyHint?: number
  alter: number
  shift: number
  instrument?: string
  clef?: string
  drum: boolean
  rest: boolean
  type: string
  dot: boolean
  dynamic?: number
  accent: boolean
  staccato: boolean
  tied: boolean
  grace: boolean
  divisions: number
}
export type Bar = { signs?: Signs; hits: Hit[]; beats: number; issue: boolean; check: boolean }
export type Score = {
  bars: Bar[]
  xml: string
  title: string
  name: string
  description?: string
  unpitched?: boolean
}

export function readScore(xml: string): Score {
  if (xml.length > 3000000 || /<!ENTITY/i.test(xml))
    throw Error("Filen er for stor eller inneholder XML-entiteter.")
  const doc = new DOMParser().parseFromString(xml, "application/xml")
  const parts = doc.querySelectorAll("score-partwise > part")
  if (doc.querySelector("parsererror") || parts.length !== 1)
    throw Error("Velg en ukomprimert MusicXML-fil med én stemme (score-partwise).")
  if (doc.querySelector("image,link,opus")) throw Error("Eksterne ressurser støttes ikke.")
  const ids = new Map<string, string>()
  for (const e of doc.querySelectorAll("score-instrument")) {
    const id = e.getAttribute("id")
    const sound = identify(value(e, "instrument-name"))
    if (id && sound && (drums.includes(sound) || pitchedPercussion.includes(sound))) ids.set(id, sound)
  }
  for (const e of doc.querySelectorAll("midi-instrument")) {
    const id = e.getAttribute("id")
    const sound = midiDrum(Number(value(e, "midi-unpitched")))
    if (id && sound) ids.set(id, sound)
  }
  let cue: string | undefined,
    clef = ""
  let dynamic = 1
  const wedges = new Map<string, { start: number; factor: number; level: number }>()
  const events: Hit[] = []
  let changeAt = -1
  const levels: Record<string, number> = {
    ppp: 0.32,
    pp: 0.45,
    p: 0.6,
    mp: 0.75,
    mf: 0.88,
    f: 1,
    ff: 1.17,
    fff: 1.28,
  }
  let divisions = 1,
    fifths = 0,
    meter = 4,
    shift = 0,
    serial = 0
  const bars = Array.from(parts[0].querySelectorAll("measure"), (m, index) => {
    m.id = "bar" + (index + 1)
    let pos = 0,
      prev = 0,
      end = 0
    const hits: Hit[] = []
    const voices = new Map<string, number>()
    let hint = measureHints()
    for (const el of m.children) {
      if (el.tagName === "direction") {
        for (const word of el.querySelectorAll("direction-type > words")) {
          const label = identify(word.textContent ?? "")
          if (label && (drums.includes(label) || pitchedPercussion.includes(label))) cue = label
        }
        const mark = el.querySelector("direction-type > dynamics")?.firstElementChild?.tagName
        if (mark) {
          dynamic = levels[mark] ?? dynamic
          changeAt = events.length
        }
        for (const wedge of el.querySelectorAll("direction-type > wedge")) {
          const key = wedge.getAttribute("number") ?? "1"
          const type = wedge.getAttribute("type")
          if (type === "crescendo" || type === "diminuendo") {
            wedges.set(key, {
              start: events.length,
              level: dynamic,
              factor: type === "crescendo" ? 1.35 : 0.72,
            })
          } else if (type === "stop") {
            const active = wedges.get(key)
            wedges.delete(key)
            if (!active || active.start >= events.length) continue
            const { level, start, factor } = active
            const target = changeAt > start ? dynamic : Math.min(1.4, Math.max(0.25, level * factor))
            for (let k = start; k < events.length; k++)
              events[k].dynamic = level + ((target - level) * (k - start)) / (events.length - start)
            dynamic = target
          }
        }
      }
      if (el.tagName === "attributes") {
        clef = value(el, "sign") || clef
        divisions = Number(value(el, "divisions")) || divisions
        if (el.querySelector("time > beats"))
          meter = (Number(value(el, "beats")) * 4) / Number(value(el, "beat-type")) || meter
        if (el.querySelector("key")) {
          fifths = Number(value(el, "fifths"))
          hint = measureHints()
        }
        if (el.querySelector("transpose"))
          shift = Number(value(el, "chromatic")) + 12 * Number(value(el, "octave-change"))
        continue
      }
      const duration = Number(value(el, "duration")) / divisions
      if (!Number.isFinite(duration) || duration < 0 || duration > 128) throw Error("Ugyldig notelengde.")
      if (el.tagName === "backup") pos = Math.max(0, pos - duration)
      if (el.tagName === "forward") {
        pos += duration
        end = Math.max(end, pos)
      }
      if (el.tagName !== "note") continue
      el.id = "hit" + ++serial
      const beat = el.querySelector("chord") ? prev : pos
      prev = beat
      pos = beat + duration
      end = Math.max(pos, end)
      const voice = value(el, "voice") || "1"
      voices.set(voice, Math.max(voices.get(voice) || 0, pos))
      hits.push({
        id: el.id,
        bar: index + 1,
        beat,
        duration,
        voice,
        divisions,
        shift,
        step: value(el, "step") || value(el, "display-step") || "C",
        octave: Number(value(el, "octave") || value(el, "display-octave") || 4),
        keyHint: hint(el, fifths),
        alter: Number(value(el, "alter")),
        rest: !!el.querySelector("rest"),
        clef,
        instrument: ids.get(el.querySelector("instrument")?.getAttribute("id") ?? "") ?? cue,
        drum: !!el.querySelector("unpitched"),
        dot: !!el.querySelector("dot"),
        type: value(el, "type"),
        dynamic,
        accent: !!el.querySelector("accent"),
        staccato: !!el.querySelector("staccato"),
        tied: !!el.querySelector('tie[type="stop"],tied[type="stop"],tied[type="continue"]'),
        grace: !!el.querySelector("grace"),
      })
      events.push(hits[hits.length - 1])
    }
    const expected = m.getAttribute("implicit") === "yes" && end ? end : meter
    return {
      hits,
      signs: signs(m),
      beats: Math.max(expected, end),
      issue:
        Math.abs(end - expected) > 0.001 || [...voices.values()].some((n) => Math.abs(n - expected) > 0.001),
      check: [...m.querySelectorAll("words")].some((w) => w.textContent?.includes("?")),
    }
  })
  if (!bars.length || !serial || serial > 8000) throw Error("Velg en stemme med 1–8000 noter og pauser.")
  return {
    bars,
    xml: new XMLSerializer().serializeToString(doc),
    title: value(doc.documentElement, "work-title") || value(doc.documentElement, "movement-title"),
    name: value(doc.documentElement, "part-name"),
    description: value(doc.documentElement, "instrument-name"),
    unpitched: !!doc.querySelector("unpitched, midi-unpitched") || clef === "percussion",
  }
}

export function changeNote(score: Score, hit: Hit, patch: Partial<Hit>) {
  const doc = new DOMParser().parseFromString(score.xml, "application/xml")
  const n = doc.querySelector("#" + hit.id)!
  const h = { ...hit, ...patch }
  function make(tag: string, txt?: string | number) {
    const e = doc.createElement(tag)
    if (txt !== undefined) e.textContent = String(txt)
    return e
  }
  if (patch.type || patch.dot !== undefined) {
    const len = lengths.find((l) => l[0] === h.type)
    if (!len || hit.grace || n.querySelector("time-modification,chord"))
      throw Error("Denne notelengden kan ikke endres her.")
    const units = len[1] * hit.divisions * (h.dot ? 1.5 : 1)
    const multiplier = [1, 2, 4, 8, 16, 32].find((m) => Number.isInteger(units * m)) ?? 32
    if (multiplier !== 1) {
      for (const e of doc.querySelectorAll("divisions,duration,offset")) {
        if (e.textContent?.trim()) e.textContent = String(Number(e.textContent) * multiplier)
      }
    }
    const duration = n.querySelector("duration")
    if (!duration) throw Error("Mangler varighet i originalfilen.")
    duration.textContent = String(units * multiplier)
    const type = n.querySelector("type") || make("type")
    if (!type.parentElement) n.insertBefore(type, n.querySelector("stem,beam,notations,staff,accidental"))
    type.textContent = h.type
    n.querySelectorAll("dot").forEach((d) => d.remove())
    if (h.dot) type.after(make("dot"))
    if (len[1] >= 1) n.querySelectorAll("beam").forEach((b) => b.remove())
  }
  if (["step", "alter", "octave", "rest", "drum"].some((k) => k in patch)) {
    const old = n.querySelector("pitch,unpitched,rest")!
    const head = make(h.rest ? "rest" : h.drum ? "unpitched" : "pitch")
    old.replaceWith(head)
    n.querySelector("accidental")?.remove()
    if (h.rest) {
      n.querySelectorAll("stem,notehead,instrument,tie,notations > tied,notations > articulations").forEach(
        (e) => e.remove(),
      )
    } else if (h.drum) {
      const other = [...doc.querySelectorAll("note")].find(
        (other) => other !== n && other.querySelector("unpitched") && value(other, "voice") === h.voice,
      )
      const instrument = other?.querySelector("instrument")
      if (instrument && !n.querySelector("instrument"))
        n.insertBefore(instrument.cloneNode(true), n.querySelector("voice"))
      head.append(
        make("display-step", h.voice === "1" ? "C" : "F"),
        make("display-octave", h.voice === "1" ? 5 : 4),
      )
      if (!n.querySelector("stem"))
        n.insertBefore(make("stem", h.voice === "1" ? "up" : "down"), n.querySelector("staff,beam,notations"))
    } else {
      head.append(make("step", h.step), make("alter", h.alter), make("octave", h.octave))
      const acc = make("accidental", ["flat-flat", "flat", "natural", "sharp", "double-sharp"][h.alter + 2])
      n.insertBefore(acc, n.querySelector("time-modification,stem,notehead,staff,beam,notations,lyric"))
    }
  }
  for (const key of ["accent", "staccato"] as const) {
    if (!(key in patch)) continue
    let nt = n.querySelector("notations")
    if (!nt) {
      nt = make("notations")
      n.insertBefore(nt, n.querySelector("lyric"))
    }
    let art = nt.querySelector("articulations")
    if (!art) {
      art = make("articulations")
      nt.append(art)
    }
    art.querySelectorAll(key).forEach((e) => e.remove())
    if (h[key]) art.append(make(key))
    if (!art.childElementCount) art.remove()
    if (!nt.childElementCount) nt.remove()
  }
  n.querySelectorAll("notations").forEach((el) => {
    if (!el.childElementCount) el.remove()
  })
  return new XMLSerializer().serializeToString(doc)
}
