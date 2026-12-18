import { withShift } from "./pitch"
import type { Hit } from "./score"

export function correctedXML(xml: string, delta: number, changes: Hit[]) {
  const doc = new DOMParser().parseFromString(xml, "application/xml")
  const serialize = () => new XMLSerializer().serializeToString(doc)
  for (const h of changes) {
    const pitch = doc.getElementById(h.id)?.querySelector("pitch")
    if (!pitch) throw Error("Noten er endret. Åpne stemmen på nytt.")
    let alter = pitch.querySelector("alter")
    if (!alter) {
      alter = doc.createElement("alter")
      pitch.querySelector("step")!.after(alter)
    }
    alter.textContent = String(h.alter)
  }
  if (!delta) return serialize()
  const nodes = [...doc.querySelectorAll("part transpose")]
  if (!nodes.length) return withShift(serialize(), delta)
  for (const t of nodes) {
    const chrom = t.querySelector("chromatic")
    if (!chrom || t.querySelector("double")) throw Error("Denne stemmingen må redigeres i en noteeditor.")
    const octave = t.querySelector("octave-change")
    const shift = Number(chrom.textContent) + 12 * Number(octave?.textContent ?? 0) + delta
    t.querySelector("diatonic")?.remove()
    chrom.textContent = String(shift % 12)
    octave?.remove()
    if (Math.abs(shift) >= 12) {
      const o = doc.createElement("octave-change")
      o.textContent = String(Math.trunc(shift / 12))
      chrom.after(o)
    }
  }
  return serialize()
}

// A common homr error on percussion is an open-looking head read as a whole
// note. Only audition a repair when several adjacent bars have the same unique
// duration error and explicit rests. Never shift a barline or delete a note.
export function percussionRepair(xml: string) {
  const doc = new DOMParser().parseFromString(xml, "application/xml")
  const bars = [...doc.querySelectorAll("part measure")]
  let div = 0,
    beats = 0,
    unit = 0
  const candidates = bars.map((m) => {
    const val = (s: string) => Number(m.querySelector(s)?.textContent)
    div = val("attributes divisions") || div
    beats = val("time beats") || beats
    unit = val("time beat-type") || unit
    if (
      !div ||
      beats !== 4 ||
      unit !== 4 ||
      m.getAttribute("implicit") === "yes" ||
      m.querySelector("backup, forward, chord, grace, tie, tied, dot, time-modification, measure-repeat")
    )
      return
    const notes = [...m.querySelectorAll("note")]
    const whole = notes.filter(
      (n) => n.querySelector("type")?.textContent === "whole" && !n.querySelector("rest"),
    )
    if (
      whole.length !== 1 ||
      !m.querySelector("rest") ||
      notes.some((n) => n.querySelector("staff") && n.querySelector("staff")?.textContent !== "1")
    )
      return
    const duration = (n: Element) => Number(n.querySelector("duration")?.textContent)
    if (duration(whole[0]) !== 4 * div || notes.reduce((sum, n) => sum + duration(n), 0) !== 7 * div) return
    const v = whole[0].querySelector("voice")?.textContent ?? "1"
    const other = notes.filter((n) => (n.querySelector("voice")?.textContent ?? "1") !== v)
    if (other.some((n) => !n.querySelector("rest"))) return
    return { note: whole[0], div, other, v }
  })
  const fixed: number[] = []
  candidates.forEach((c, i) => {
    if (
      !c ||
      !(
        (candidates[i - 1] && candidates[i - 2]) ||
        (candidates[i + 1] && candidates[i + 2]) ||
        (candidates[i - 1] && candidates[i + 1])
      )
    )
      return
    c.note.querySelector("duration")!.textContent = String(c.div)
    c.note.querySelector("type")!.textContent = "quarter"
    for (const rest of c.other) {
      const voice = rest.querySelector("voice")
      if (voice) voice.textContent = c.v
    }
    fixed.push(i + 1)
  })
  return { xml: fixed.length ? new XMLSerializer().serializeToString(doc) : xml, fixed }
}
