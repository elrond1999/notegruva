import type { GatherLine } from "@/lib/text-gather-types"
import type { PickedLine } from "./text-gather-model"

/** The lines of text on the page that can be tapped (globals.css,
 *  `.gather-line`): a frame under the mouse, a marker pen over a picked one.
 *  Drawn over the page image; the tap itself is found by the lightbox. */
export function TextGatherMarks({ lines, picks }: { lines: GatherLine[]; picks: PickedLine[] }) {
  return lines.map(({ box }, i) => (
    <div
      key={i}
      className="gather-line"
      data-picked={picks.some((p) => p.line === i) ? "" : undefined}
      style={{
        left: `${box.left * 100}%`,
        top: `${box.top * 100}%`,
        width: `${box.width * 100}%`,
        height: `${box.height * 100}%`,
      }}
    />
  ))
}
