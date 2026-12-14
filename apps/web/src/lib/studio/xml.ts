import { DOMImplementation, DOMParser, XMLSerializer, type Document, type Element } from "@xmldom/xmldom"
import { transcript } from "@/app/api/notestudio/read/transcript"
import type { Voice } from "./types"

const elements = (e: Document | Element, tag: string) => Array.from(e.getElementsByTagName(tag))
const serialize = (doc: Document) => new XMLSerializer().serializeToString(doc.documentElement!)
export function parseScore(text: string) {
  if (
    typeof text !== "string" ||
    text.length > 3000000 ||
    /<!ENTITY|<!DOCTYPE[^>]*\[|<\?xml-stylesheet/i.test(text)
  )
    throw Error("Ugyldig XML")
  const doc = new DOMParser({
    onError() {
      throw Error("Ugyldig XML")
    },
  }).parseFromString(text, "application/xml")
  const parts = elements(doc, "part")
  if (
    doc.documentElement?.tagName !== "score-partwise" ||
    !parts.length ||
    parts.length > 40 ||
    elements(doc, "score-part").length !== parts.length ||
    elements(doc, "part-list").length !== 1
  )
    throw Error("Ugyldig partitur")
  const ids = new Set()
  for (const p of parts) {
    const id = p.getAttribute("id")
    if (
      !id ||
      ids.has(id) ||
      !elements(doc, "score-part").some((d) => d.getAttribute("id") === id) ||
      !elements(p, "measure").length ||
      !elements(p, "note").length
    )
      throw Error("Ugyldig stemme")
    ids.add(id)
  }
  for (const node of elements(doc, "*")) {
    if (
      ["image", "link", "opus", "script", "style"].includes(node.localName ?? "") ||
      Array.from(node.attributes).some((a) => /^on/i.test(a.name) || a.localName === "href")
    )
      throw Error("Eksterne ressurser")
  }
  return doc
}
export function measureCount(text: string) {
  return elements(elements(parseScore(text), "part")[0], "measure").length
}
export function cleanXML(text: string) {
  return serialize(parseScore(text))
}

function label(doc: Document, name: string, shift: number) {
  const def = elements(doc, "score-part")[0]
  const caption = elements(def, "part-name")[0] ?? def.appendChild(doc.createElement("part-name"))
  caption.textContent = name
  const attr = elements(doc, "attributes")[0]
  if (shift && attr && !elements(doc, "transpose").length) {
    const transpose = doc.createElement("transpose")
    const pitch = doc.createElement("chromatic")
    pitch.textContent = String(shift)
    transpose.appendChild(pitch)
    attr.appendChild(transpose)
  }
}

// A score page has one compact transcription per printed instrument.
// Reject inconsistent counts instead of silently dropping a staff.
export function scoreResponse(text: string) {
  const raw = JSON.parse(
    text
      .trim()
      .replace(/^\x60{3}(?:json)?\s*/i, "")
      .replace(/\s*\x60{3}$/, ""),
  )
  if (!Array.isArray(raw.parts) || raw.parts.length < 2 || raw.parts.length > 40)
    throw Error("Ufullstendig partitur")
  const doc = new DOMImplementation().createDocument(null, "score-partwise", null)
  const root = doc.documentElement!,
    list = doc.createElement("part-list")
  root.appendChild(list)
  for (const [index, data] of raw.parts.entries()) {
    if (
      typeof data.name !== "string" ||
      !data.name.trim() ||
      data.name.length > 100 ||
      data.bars.length !== raw.parts[0].bars.length
    )
      throw Error("Kontroller instrumentene")
    const line = parseScore(transcript(JSON.stringify(data)))
    label(line, data.name, Number.isInteger(data.shift) && Math.abs(data.shift) <= 36 ? data.shift : 0)
    for (const tag of ["score-part", "part"]) {
      const node = doc.importNode(elements(line, tag)[0], true)
      node.setAttribute("id", "P" + (index + 1))
      const parent = tag === "part" ? root : list
      parent.appendChild(node)
    }
  }
  root.setAttribute("version", "4.0")
  return serialize(doc)
}

export function combinePages(pages: string[], voice: Voice) {
  const doc = parseScore(pages[0])
  const parts = elements(doc, "part")
  if (!voice.score) {
    if (parts.length !== 1) throw Error("Flere stemmer")
    label(doc, voice.name, voice.shift)
  }
  const names = (d: Document) => JSON.stringify(elements(d, "part-name").map((n) => n.textContent?.trim()))
  for (const text of pages.slice(1)) {
    const next = parseScore(text),
      more = elements(next, "part")
    if (more.length !== parts.length || (voice.score && names(doc) !== names(next)))
      throw Error("Ulike stemmer")
    more.forEach((part, i) => {
      for (const bar of elements(part, "measure")) parts[i].appendChild(doc.importNode(bar, true))
    })
  }
  for (const part of parts)
    elements(part, "measure").forEach((bar, i) => bar.setAttribute("number", String(i + 1)))
  const xml = serialize(doc)
  if (xml.length > 3000000) throw Error("For stort partitur")
  return xml
}

// homr may emit a system break or volta stop as a separate, empty measure.
// Move only these two unambiguous markers. Preserve all rests, including multirests.
export function cleanHomrPage(xml: string) {
  const doc = parseScore(xml)
  const parts = elements(doc, "part")
  if (parts.length !== 1) return xml
  const bars = elements(parts[0], "measure")
  for (const [i, bar] of bars.entries()) {
    const children = Array.from(bar.childNodes).filter((n) => n.nodeType === 1) as Element[]
    const next = bars[i + 1],
      prev = bars[i - 1]
    if (children.length !== 1) continue
    const marker = children[0]
    if (
      marker.tagName === "print" &&
      marker.getAttribute("new-system") === "yes" &&
      next &&
      elements(next, "repeat").some((r) => r.getAttribute("direction") === "forward") &&
      !elements(next, "print").length
    ) {
      next.insertBefore(marker, next.firstChild)
      parts[0].removeChild(bar)
    } else if (
      marker.tagName === "barline" &&
      prev &&
      elements(marker, "*").length === 1 &&
      elements(marker, "ending")[0]?.getAttribute("type") === "stop"
    ) {
      const repeat = elements(prev, "repeat").find((r) => r.getAttribute("direction") === "backward")
      if (repeat && !elements(prev, "ending").some((e) => e.getAttribute("type") === "stop")) {
        repeat.parentNode!.insertBefore(elements(marker, "ending")[0], repeat)
        parts[0].removeChild(bar)
      }
    }
  }
  return serialize(doc)
}
