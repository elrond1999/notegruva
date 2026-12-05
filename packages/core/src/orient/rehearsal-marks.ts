/**
 * Detect rehearsal marks — uppercase letters A–Z printed inside a circle or
 * square frame at the left of a staff system. Concert and brass band
 * publishers carry the same set of letters on every voice (they're shared
 * navigation aids for the conductor), so letters seen on one voice but not
 * another are a strong signal that the lagging voice is physically missing
 * pages.
 *
 * Detection is local-first:
 *
 *  1. **Pixel + OCR (free, primary).** `detectRehearsalMarksLocal` finds
 *     frame-shaped components and reads the glyph inside each with the OCR
 *     provider — no network, no API cost, 10/10 perfect on the eval set
 *     (scripts/eval-rehearsal-marks.mts). Earlier attempts that ran OCR on
 *     the full page (V1, PaddleOCR text lines) or matched frames with a
 *     single geometric heuristic (V2, connected-component rings) had
 *     unusable recall; isolating the frame first and OCRing only its
 *     interior is what made local detection work.
 *
 *  2. **VLM fallback (bounded).** Only when the local pass finds zero
 *     letters — a page from a publisher whose framing the local detector
 *     doesn't handle, or a local error — the page goes to the active VLM
 *     (banded for providers that resample server-side). VLM calls are
 *     rate-limited in vlm-tasks; the prior all-VLM design saturated the
 *     org's per-minute token budget on large uploads, and the resulting
 *     429s silently wiped letters from a third of a production run.
 *
 * The result distinguishes *absence* from *failure*: `marks: []` is a
 * positive claim that the page has no letters (local analysis ran fine and
 * any VLM fallback agreed or was unavailable); `marks: null` means no
 * detector could analyse the page, so downstream completeness checks must
 * treat the page's letters as unknown rather than missing. Conflating the
 * two is what turned an API outage into false "missing pages" flags.
 *
 * Both passes report to the metrics sink (`rehearsal.local` /
 * `rehearsal.vlm` in stage_timings) so partial failures are visible in
 * production instead of silent.
 */

import { timed } from "@notegruva/telemetry"
import { detectRehearsalMarksWithVision } from "../vlm-tasks/index.js"
import { detectRehearsalMarksLocal } from "./rehearsal-local.js"

export interface RehearsalMark {
  /** Single uppercase letter A–Z. */
  letter: string
  /** Mark centre as a fraction of page width/height. Local detection fills
   *  real positions; VLM-sourced marks carry 0 (Vision doesn't localise). */
  xFrac: number
  /** See `xFrac`. */
  yFrac: number
  /** OCR confidence for locally-read marks; 1.0 for VLM-sourced marks
   *  (Vision either reports a letter or it doesn't). */
  confidence: number
}

export interface RehearsalMarkResult {
  /** Detected marks; empty array = "this page has no letters" (a positive
   *  claim), null = "no detector could analyse this page" (unknown). */
  marks: RehearsalMark[] | null
}

/** Which page the detection is for; stamped on the timing and `llm.call`
 *  rows so a page's cost can be traced to its note set. */
export interface RehearsalMarkContext {
  noteSetId?: string
  fileId?: string
  pageNumber?: number
}

export async function detectRehearsalMarks(
  buf: Buffer,
  context: RehearsalMarkContext = {},
): Promise<RehearsalMarkResult> {
  let local: RehearsalMark[] | null = null
  try {
    local = await timed({ stage: "rehearsal.local", ...context }, () => detectRehearsalMarksLocal(buf))
  } catch {
    // recorded as a failed rehearsal.local timing row; fall through to VLM
  }
  if (local !== null && local.length > 0) return { marks: local }

  // Local found nothing (or failed) — let the VLM look. `null` means no
  // provider is configured; API errors throw (and land as a failed
  // rehearsal.vlm timing row with the real error message).
  try {
    const vlmLetters = await timed(
      {
        stage: "rehearsal.vlm",
        ...context,
        detail: { trigger: local === null ? "local-failed" : "local-empty" },
      },
      () => detectRehearsalMarksWithVision(buf, undefined, context),
    )
    if (vlmLetters !== null) {
      return {
        marks: vlmLetters.map((letter) => ({ letter, xFrac: 0, yFrac: 0, confidence: 1 })),
      }
    }
  } catch {
    // fall through — the local observation (if any) is all we have
  }

  // No VLM available or it failed. A clean local run that found nothing is
  // a real "no letters" observation; with a failed local run we're blind.
  return { marks: local !== null ? [] : null }
}
