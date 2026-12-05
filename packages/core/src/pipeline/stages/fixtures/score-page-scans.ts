import { readFileSync } from "node:fs"
import { join } from "node:path"
import type { PageBox } from "../score-page-match.js"

/**
 * OCR boxes of real score pages from production (2026-11-17), from the
 * extract stage's `rawLines`, as [text, centerX, centerY, height], with the
 * page's image hash. The store footer's buyer name is replaced by
 * "<member>".
 *
 * *Home for Christmas* was scanned twice: `homeForChristmasP2` and
 * `homeForChristmasP2Rescan` are one page, so are `homeForChristmasP4` and
 * `homeForChristmasP4Rescan`; `homeForChristmasP7` is another page of the
 * same score. `mamboP20` and `mamboP21` are two pages of *Mambo* that print
 * the same music in the same layout (a repeated section), only the bars
 * differ.
 */
export interface ScanFixture {
  imageHash: string
  boxes: Array<[text: string, centerX: number, centerY: number, height: number]>
}

export type ScoreScanName =
  | "homeForChristmasP2"
  | "homeForChristmasP2Rescan"
  | "homeForChristmasP4"
  | "homeForChristmasP4Rescan"
  | "homeForChristmasP7"
  | "mamboP20"
  | "mamboP21"

export function loadScoreScans(): Record<ScoreScanName, ScanFixture> {
  const path = join(import.meta.dirname, "score-page-scans.json")
  return JSON.parse(readFileSync(path, "utf8")) as Record<ScoreScanName, ScanFixture>
}

export function boxesOf(fixture: ScanFixture): PageBox[] {
  return fixture.boxes.map(([text, centerX, centerY, height]) => ({ text, centerX, centerY, height }))
}
