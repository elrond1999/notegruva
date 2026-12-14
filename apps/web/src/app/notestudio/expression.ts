import type { Hit, Score } from "./score"

export const dynamics = ["ppp", "pp", "p", "mp", "mf", "f", "ff", "fff"] as const
export const spans = { slur: "Legatobue", tie: "Bindebue", crescendo: "Crescendo", diminuendo: "Diminuendo" }
export type Span = keyof typeof spans
export type Mark = "dynamic" | "rehearsal" | "system"
function locate(doc: Document, id: string) {
  const note = doc.querySelector(`note[id="${id}"]`)
  if (!note) throw Error("Velg en note.")
  return note
}

function before(note: Element, tag: string) {
  for (let el = note.previousElementSibling; el; el = el.previousElementSibling) {
    if (["note", "backup", "forward"].includes(el.tagName)) break
    const mark = el.querySelector("direction-type > " + tag)
    if (mark) return mark
  }
}
function read(score: Score) {
  return new DOMParser().parseFromString(score.xml, "application/xml")
}
function save(doc: Document) {
  return new XMLSerializer().serializeToString(doc)
}
export function marksAt(score: Score, hit: Hit) {
  const n = locate(read(score), hit.id),
    m = n.parentElement!
  return {
    dynamic: before(n, "dynamics")?.firstElementChild?.tagName ?? "",
    rehearsal: m.querySelector("direction-type > rehearsal")?.textContent ?? "",
    system: !!m.querySelector('print[new-system="yes"]'),
  }
}
function remove(el: Element) {
  const parent = el.parentElement
  el.remove()
  if (!parent) return
  if (parent.tagName === "direction-type" && !parent.childElementCount) {
    const direction = parent.parentElement!
    parent.remove()
    if (!direction.querySelector("direction-type,sound")) direction.remove()
  } else if (parent.tagName === "notations" && !parent.childElementCount) parent.remove()
}
function direction(n: Element, tag: string, above = false) {
  const doc = n.ownerDocument
  const d = doc.createElement("direction"),
    type = doc.createElement("direction-type"),
    mark = doc.createElement(tag)
  d.setAttribute("placement", above ? "above" : "below")
  d.append(type)
  type.append(mark)
  n.before(d)
  return mark
}
export function editMark(score: Score, hit: Hit, kind: Mark, value: string) {
  const doc = read(score),
    n = locate(doc, hit.id),
    m = n.parentElement!
  if (kind === "system") {
    let print = m.querySelector("print")
    if (value) {
      if (!print) {
        print = doc.createElement("print")
        m.prepend(print)
      }
      print.setAttribute("new-system", "yes")
    } else if (print) {
      print.removeAttribute("new-system")
      if (!print.attributes.length && !print.childElementCount) print.remove()
    }
  } else if (kind === "rehearsal") {
    const old = m.querySelector("direction-type > rehearsal")
    if (!value) {
      if (old) remove(old)
    } else {
      const label = old ?? direction(m.querySelector("note")!, "rehearsal", true)
      label.textContent = value.trim().slice(0, 16)
      label.setAttribute("enclosure", "rectangle")
    }
  } else {
    const old = before(n, "dynamics")
    if (!value) {
      if (old) remove(old)
    } else {
      const level = dynamics.find((v) => v === value)
      if (!level) throw Error("Ukjent dynamikk.")
      const mark = old ?? direction(n, "dynamics")
      mark.replaceChildren(doc.createElement(level))
    }
  }
  return save(doc)
}
function notation(n: Element, tag: string, type: string, num?: string) {
  let nt = n.querySelector("notations")
  if (!nt) {
    nt = n.ownerDocument.createElement("notations")
    n.insertBefore(nt, n.querySelector("lyric,play,listen"))
  }
  const el = n.ownerDocument.createElement(tag)
  el.setAttribute("type", type)
  if (num) el.setAttribute("number", num)
  nt.append(el)
}
function tie(n: Element, type: string) {
  const sound = n.ownerDocument.createElement("tie")
  sound.setAttribute("type", type)
  const last = [...n.querySelectorAll("duration,tie")].at(-1)
  if (!last) throw Error("Noten mangler varighet.")
  last.after(sound)
  notation(n, "tied", type)
}
export function editSpan(score: Score, a: Hit, b: Hit, kind: Span) {
  const line = score.bars.flatMap((m) => m.hits).filter((h) => h.voice === a.voice)
  const i = line.indexOf(a),
    j = line.indexOf(b)
  if (a.rest || b.rest || a.grace || b.grace || i < 0 || j <= i)
    throw Error("Velg en senere tone i samme stemme.")
  const doc = read(score),
    first = locate(doc, a.id),
    last = locate(doc, b.id)
  if (kind === "tie") {
    if (
      j !== i + 1 ||
      a.step !== b.step ||
      a.octave !== b.octave ||
      a.alter !== b.alter ||
      a.drum ||
      b.drum ||
      b.bar > a.bar + 1 ||
      Math.abs(a.beat + a.duration - (a.bar === b.bar ? b.beat : score.bars[a.bar - 1].beats + b.beat)) >
        0.001
    )
      throw Error("En bindebue krever to påfølgende noter med samme tonehøyde.")
    const start = first.querySelectorAll('tie[type="start"],tied[type="start"]')
    const stop = last.querySelectorAll('tie[type="stop"],tied[type="stop"]')
    if (start.length && stop.length) [...start, ...stop].forEach(remove)
    else if (start.length || stop.length) throw Error("Kontroller den eksisterende bindebuen først.")
    else {
      tie(first, "start")
      tie(last, "stop")
    }
  } else {
    const slur = kind === "slur",
      tag = slur ? "slur" : "wedge"
    const at = (note: Element, type: string) =>
      slur ? note.querySelector(`notations > slur[type="${type}"]`) : before(note, `wedge[type="${type}"]`)
    const start = at(first, slur ? "start" : kind),
      stop = at(last, "stop")
    const number = (e: Element) => e.getAttribute("number") ?? "1"
    if (start && stop && number(start) === number(stop)) {
      const markers = [...doc.querySelectorAll(tag)].filter(
        (el) => number(el) === number(start) && el.getAttribute("type") !== "continue",
      )
      if (markers[markers.indexOf(start) + 1] !== stop)
        throw Error("Velg sluttnoten til samme bue eller kile.")
      remove(start)
      remove(stop)
    } else {
      if (start || stop)
        throw Error("Dette punktet er allerede i bruk. Velg begge endepunktene for å fjerne markeringen.")
      // Reserve only numbers that overlap the requested interval.
      const used = new Set<string>()
      const active = new Set<string>()
      for (const el of doc.querySelectorAll(tag)) {
        if (last.compareDocumentPosition(el) & 4) break
        const key = number(el)
        if (first.compareDocumentPosition(el) & 4) used.add(key)
        if (el.getAttribute("type") === "stop") active.delete(key)
        else active.add(key)
      }
      for (const key of active) used.add(key)
      const id = Array.from({ length: 16 }, (_, k) => String(k + 1)).find((k) => !used.has(k))
      if (!id) throw Error("Ingen ledige nummer til denne markeringen.")
      if (slur) {
        notation(first, tag, "start", id)
        notation(last, tag, "stop", id)
      } else
        for (const [n, t] of [
          [first, kind],
          [last, "stop"],
        ] as const) {
          const el = direction(n, "wedge")
          el.setAttribute("type", t)
          el.setAttribute("number", id)
        }
    }
  }
  return save(doc)
}
