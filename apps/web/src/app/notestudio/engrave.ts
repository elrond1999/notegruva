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
export async function engrave(score: Pick<Score, "xml">, full = false) {
  const tk = await (toolkit ??= init())
  tk.setOptions({
    pageWidth: full ? 2130 : 1850,
    pageHeight: full ? 3300 : 3250,
    scale: 50,
    breaks: "auto",
    header: "none",
    footer: "none",
    adjustPageHeight: true,
    svgViewBox: true,
    spacingSystem: 6,
    spacingStaff: full ? 9 : 6,
    systemMaxPerPage: full ? 1 : 0,
    svgBoundingBoxes: true,
  })
  if (!tk.loadData(score.xml)) throw Error("Kunne ikke sette notene.")
  const pages = []
  for (let i = 1; i <= tk.getPageCount(); i++) {
    const svg = new DOMParser().parseFromString(tk.renderToSVG(i), "image/svg+xml").documentElement
    if (svg.localName !== "svg") throw Error("Ugyldig notebilde.")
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
    pages.push(svg.outerHTML)
  }
  if (!pages.length) throw Error("Notebildet mangler.")
  return pages.join("")
}
