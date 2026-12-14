import { musicFont, prepareNotation } from "./notation"
import type { VerovioToolkit } from "verovio/esm"
import type { Score } from "./score"
async function init() {
  const [{ default: create }, { VerovioToolkit }] = await Promise.all([
    import("verovio/wasm"),
    import("verovio/esm"),
  ])
  return new VerovioToolkit(await create())
}
let toolkit: Promise<VerovioToolkit> | undefined
export async function engrave(score: Pick<Score, "xml">, full = false, systems = true) {
  const tk = await (toolkit ??= init())
  const doc = new DOMParser().parseFromString(score.xml, "application/xml")
  prepareNotation(doc)
  tk.setOptions({
    mnumInterval: full ? 0 : 1,
    smuflTextFont: "embedded",
    pageWidth: full ? 2130 : 1850,
    pageHeight: full ? 3300 : 3250,
    scale: 50,
    breaks:
      !full && systems && doc.querySelector('print[new-system="yes"],print[new-page="yes"]')
        ? "encoded"
        : "auto",
    header: "none",
    footer: "none",
    adjustPageHeight: true,
    svgViewBox: true,
    spacingSystem: 6,
    spacingStaff: full ? 9 : 6,
    systemMaxPerPage: 0,
    svgBoundingBoxes: true,
  })
  if (!tk.loadData(new XMLSerializer().serializeToString(doc))) throw Error("Kunne ikke sette notene.")
  const pages = []
  for (let i = 1; i <= tk.getPageCount(); i++) {
    const svg = new DOMParser().parseFromString(tk.renderToSVG(i), "image/svg+xml").documentElement
    if (svg.localName !== "svg") throw Error("Ugyldig notebilde.")
    const font = Array.from(svg.querySelectorAll("style"), (el) => musicFont(el.textContent ?? "")).find(
      Boolean,
    )
    // Keep only local vector geometry and text from the engraver.
    for (const node of [svg, ...svg.querySelectorAll("*")]) {
      if (
        ![
          "svg",
          "g",
          "defs",
          "use",
          "path",
          "text",
          "tspan",
          "rect",
          "line",
          "circle",
          "ellipse",
          "polygon",
          "polyline",
          "desc",
          "title",
          "symbol",
        ].includes(node.localName)
      ) {
        node.remove()
        continue
      }
      for (const attr of [...node.attributes]) {
        if (
          /^on/i.test(attr.name) ||
          (attr.localName === "href" && !attr.value.startsWith("#")) ||
          /url\s*\(|@import|javascript:/i.test(attr.value)
        )
          node.removeAttributeNode(attr)
      }
    }
    outlineTempo(svg)
    if (font) {
      const style = svg.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "style")
      style.textContent = font
      svg.prepend(style)
    }
    pages.push(svg.outerHTML)
  }
  if (!pages.length) throw Error("Notebildet mangler.")
  return pages.join("")
}

// A quarter-note metronome mark can fall back to a missing glyph when a
// stand-alone SVG is decoded as an image (PDF export, some mobile viewers).
function outlineTempo(svg: Element) {
  for (const text of svg.querySelectorAll(".tempo > text")) {
    const glyph = text.querySelector('tspan[font-family="Leipzig"]')
    if (!glyph || glyph.textContent !== "\uECA5" || !text.textContent?.trimStart().startsWith("\uECA5"))
      continue
    const size = parseFloat(glyph.getAttribute("font-size") ?? "")
    const x = Number(text.getAttribute("x")),
      y = Number(text.getAttribute("y"))
    if (!(size > 0) || ![x, y, size].every(Number.isFinite)) continue
    const note = svg.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "path")
    note.setAttribute("transform", `translate(${x} ${y}) scale(${size / 720})`)
    note.setAttribute("d", "M190 -47 C190 17 14 86 6 3 C-1 -66 144 -124 174 -79 L174 -477 H190 Z")
    note.setAttribute("fill", "currentColor")
    note.setAttribute("stroke-width", "0")
    text.before(note)
    glyph.remove()
    text.setAttribute("x", String(x + size * 0.31))
  }
}
