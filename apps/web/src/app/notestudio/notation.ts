// Derive missing engraving marks on a display copy. Keep the saved MusicXML unchanged.
const elements = (node: Document | Element, tag: string) => Array.from(node.getElementsByTagName(tag))
const first = (node: Element, tag: string) => node.getElementsByTagName(tag)[0]
const text = (node: Element, tag: string) => first(node, tag)?.textContent?.trim()

function beamGroup(notes: Element[]) {
  if (notes.length < 2) return
  const levels = notes.map((n) => ["", "eighth", "16th", "32nd"].indexOf(text(n, "type") ?? ""))
  notes.forEach((n, i) => {
    const before = first(n, "notations") ?? first(n, "lyric") ?? null
    for (let level = 1; level <= levels[i]; level++) {
      const left = levels[i - 1] >= level,
        right = levels[i + 1] >= level
      const beam = n.ownerDocument.createElement("beam")
      beam.setAttribute("number", String(level))
      beam.textContent = left
        ? right
          ? "continue"
          : "end"
        : right
          ? "begin"
          : i
            ? "backward hook"
            : "forward hook"
      n.insertBefore(beam, before)
    }
  })
}

function drawTies(note: Element) {
  for (const tie of elements(note, "tie")) {
    const type = tie.getAttribute("type")
    if (type !== "start" && type !== "stop") continue
    if (
      elements(note, "tied").some(
        (t) => t.getAttribute("type") === type || t.getAttribute("type") === "continue",
      )
    )
      continue
    const doc = note.ownerDocument
    const notation =
      first(note, "notations") ??
      note.insertBefore(doc.createElement("notations"), first(note, "lyric") ?? null)
    const tied = doc.createElement("tied")
    tied.setAttribute("type", type)
    notation.insertBefore(tied, notation.firstChild)
  }
  // A continuation releases the incoming tie before starting the next.
  // homr sometimes writes the reverse order, producing a self-tie in Verovio.
  for (const parent of [note, ...elements(note, "notations")]) {
    const tags = Array.from(parent.childNodes).filter(
      (n) => n.nodeName === (parent === note ? "tie" : "tied"),
    ) as Element[]
    if (
      tags.length === 2 &&
      tags[0].getAttribute("type") === "start" &&
      tags[1].getAttribute("type") === "stop"
    )
      parent.insertBefore(tags[1], tags[0])
  }
}

export function prepareNotation(doc: Document) {
  for (const part of elements(doc, "part")) {
    let divisions = 1,
      pulse = 1
    for (const measure of elements(part, "measure")) {
      const notes = elements(measure, "note")
      // Verovio expects a double tremolo to join consecutive notes of one voice.
      const pending = new Map<string, Element>()
      for (const note of notes) {
        if (first(note, "chord")) continue
        const voice = (text(note, "staff") ?? "1") + "/" + (text(note, "voice") ?? "1")
        const trem = first(note, "tremolo")
        const last = pending.get(voice)
        pending.delete(voice)
        if (trem?.getAttribute("type") === "stop") {
          if (!last) trem.parentNode?.removeChild(trem)
          continue
        }
        if (last) last.parentNode?.removeChild(last)
        if (trem?.getAttribute("type") === "start") pending.set(voice, trem)
      }
      for (const t of pending.values()) t.parentNode?.removeChild(t)
      notes.forEach(drawTies)
      divisions = Number(text(measure, "divisions")) || divisions
      const time = first(measure, "time")
      if (time) {
        const count = Number(text(time, "beats")),
          unit = Number(text(time, "beat-type"))
        pulse =
          count > 0 && unit > 0 && elements(time, "beats").length === 1
            ? (count >= 6 && count % 3 === 0 && unit >= 8 ? 12 : 4) / unit
            : 0
      }
      // Preserve authored beaming. Do not guess at tuplets or polyphonic timing.
      if (
        !pulse ||
        ["beam", "backup", "forward", "time-modification", "grace", "chord", "lyric"].some((tag) =>
          first(measure, tag),
        )
      )
        continue
      const width = pulse * divisions
      let pos = 0,
        group: Element[] = []
      for (const note of notes) {
        const duration = Number(text(note, "duration"))
        if (!(duration > 0)) break
        const short = !first(note, "rest") && ["eighth", "16th", "32nd"].includes(text(note, "type") ?? "")
        const fits = (pos % width) + duration <= width
        const prev = group.at(-1)
        if (
          !short ||
          !fits ||
          pos % width === 0 ||
          (prev && ["voice", "staff"].some((k) => text(note, k) !== text(prev, k)))
        ) {
          beamGroup(group)
          group = []
        }
        if (short && fits) group.push(note)
        pos += duration
      }
      beamGroup(group)
    }
  }
}

// Only reconstruct Verovio's bundled Leipzig font. Never pass arbitrary SVG CSS through.
export function musicFont(css: string) {
  const data = css.match(
    /^@font-face\s*\{\s*font-family: 'Leipzig';\s*src: url\(data:application\/font-woff2;charset=utf-8;base64,(d09GMg[A-Za-z0-9+/=]+)\) format\('woff2'\);/,
  )
  return data
    ? `@font-face{font-family:'Leipzig';src:url(data:font/woff2;base64,${data[1]}) format('woff2')}`
    : ""
}
