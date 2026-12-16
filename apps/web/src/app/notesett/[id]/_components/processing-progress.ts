import type { ProcessingStep } from "@/lib/note-set-status"

/**
 * How far a set being processed has come, as the status line on its page shows
 * it (docs/spec/note-set-status.md, *Processing steps*). Only this page counts
 * the pages read: the pill asks on another timer and would show another number.
 */
export interface ProcessingProgress {
  step: ProcessingStep
  /** Pages read so far, while the pages are read (step 1). */
  pages: { done: number; total: number } | null
}

/** "Leser sidene, 34 av 36" while the pages are read, else the step's own words. */
export function processingProgressText({ step, pages }: ProcessingProgress): string {
  if (step.number === 1 && pages && pages.total > 0) return `${step.text}, ${pages.done} av ${pages.total}`
  return step.text
}

/** One part of the bar under the status line. */
export interface BarPart {
  /** Share of the bar's width, against the other parts. */
  weight: number
  /** How much of the part is filled, 0 to 1. */
  fill: number
  /** The step that runs now: its fill pulses. */
  running: boolean
}

/**
 * One part per step. Reading the pages is the long step, so its part is half
 * the bar and fills page by page. Nothing measures how far the other steps
 * are, so their parts are only done, running or waiting.
 */
export function processingBarParts({ step, pages }: ProcessingProgress): BarPart[] {
  return Array.from({ length: step.total }, (_, i) => {
    const number = i + 1
    const weight = number === 1 ? step.total - 1 : 1
    if (number < step.number) return { weight, fill: 1, running: false }
    if (number > step.number) return { weight, fill: 0, running: false }
    const fill = number === 1 && pages && pages.total > 0 ? Math.min(1, pages.done / pages.total) : 1
    return { weight, fill, running: true }
  })
}
