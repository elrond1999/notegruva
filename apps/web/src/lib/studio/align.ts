import { XMLSerializer, type Element } from "@xmldom/xmldom"
import { parseScore } from "./xml"

const children = (node: Element) => Array.from(node.childNodes).filter((n) => n.nodeType === 1) as Element[]
const tags = (node: Element, name: string) => Array.from(node.getElementsByTagName(name))
function measures(xml: string) {
  const parts = parseScore(xml).getElementsByTagName("part")
  return parts.length === 1 ? tags(parts[0], "measure") : []
}
function anchors(bars: Element[], offset = 0) {
  const marks = bars.flatMap((b, i) =>
    tags(b, "repeat").map((r) => [i - offset, r.getAttribute("direction")] as const),
  )
  if (!marks.some(([i, d]) => d === "forward" && i > 0) || !marks.some(([, d]) => d === "backward")) return
  return JSON.stringify(marks)
}
export function consensus(xmls: string[]) {
  const votes = new Map<string, number>()
  for (const xml of xmls) {
    const k = anchors(measures(xml))
    if (k) votes.set(k, (votes.get(k) ?? 0) + 1)
  }
  const best = [...votes].sort((a, b) => b[1] - a[1])[0]
  if (best && best[1] >= 3 && best[1] > xmls.length / 2) return best[0]
}

// Only the tail of an explicitly expanded leading multirest can be shortened.
// Require matching forward and backward repeats and preserve all printed directions.
export function alignRest(xml: string, count: number, reference: string) {
  const bars = measures(xml)
  const extra = bars.length - count
  if (extra < 1 || extra > 8 || !reference || anchors(bars, extra) !== reference) return
  const end = bars.findIndex((m) => tags(m, "pitch").length || tags(m, "unpitched").length)
  if (end <= extra) return
  let start = end - 1
  while (start >= 0 && tags(bars[start], "multiple-rest").length !== 1) start--
  if (start < 0 || end - start <= extra) return
  const mark = tags(bars[start], "multiple-rest")[0]
  if (Number(mark.textContent) !== end - start) return
  for (let i = start; i < end; i++) {
    const m = bars[i]
    if (
      tags(m, "note").length !== 1 ||
      tags(m, "rest")[0]?.getAttribute("measure") !== "yes" ||
      tags(m, "forward").length ||
      tags(m, "backup").length
    )
      return
    if (
      i >= end - extra &&
      (children(m).length !== 1 ||
        children(tags(m, "note")[0]).some(
          (n) => !["rest", "duration", "staff", "voice", "type"].includes(n.tagName),
        ))
    )
      return
  }
  mark.textContent = String(end - start - extra)
  for (const b of bars.slice(end - extra, end)) b.parentNode!.removeChild(b)
  for (let i = end; i < bars.length; i++)
    if (bars[i].getAttribute("number") === String(i + 1))
      bars[i].setAttribute("number", String(i + 1 - extra))
  return new XMLSerializer().serializeToString(bars[0].ownerDocument!.documentElement!)
}
