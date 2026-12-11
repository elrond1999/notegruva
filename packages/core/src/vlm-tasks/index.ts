/**
 * Sheet-music vision tasks. The prompts and result parsing live here in core
 * (the caller owns *what we ask*); the model that answers comes from
 * `@notegruva/vlm`'s registry (`VLM_PROVIDER`), so a different VLM can serve the
 * same task unchanged. This is the package's active swap seam.
 */
import { getImageOps } from "@notegruva/image"
import { aiAllowed, getVlmProvider, type VlmProvider, type VlmReply, type VlmRequest } from "@notegruva/vlm"
import { recordLlmCall } from "@notegruva/telemetry"

/** What the call is for; stamped on every `llm.call` row so cost is attributable. */
export interface VlmTaskContext {
  noteSetId?: string
  fileId?: string
  pageNumber?: number
}

/**
 * Make one provider call and record it as an `llm.call` timing event (wall
 * time, success, the provider's token usage) before handing the reply back.
 * Every model call in core goes through here, so the cost report sees all of
 * them; errors are recorded and re-thrown unchanged.
 */
async function transcribeRecorded(
  provider: VlmProvider,
  task: string,
  req: VlmRequest,
  context: VlmTaskContext,
): Promise<VlmReply> {
  const start = performance.now()
  try {
    const reply = await provider.transcribe(req)
    recordLlmCall(
      context,
      { task, provider: provider.name, model: reply.model, serviceTier: reply.serviceTier, usage: reply.usage },
      performance.now() - start,
      reply.text !== null,
      "Provider returned no usable text",
    )
    return reply
  } catch (err) {
    recordLlmCall(context, { task, provider: provider.name }, performance.now() - start, false, err)
    throw err
  }
}

const SYSTEM_PROMPT = `You are a sheet music OCR assistant. Transcribe all visible text on this scanned sheet music page exactly as it appears, reading top-to-bottom, left-to-right.

Additionally, detect musical symbols and insert standardized inline tokens:

CLEFS (these are the large symbols at the start of each staff):
- Bass clef (F-clef): looks like a reversed C or stylized "?" with two dots — emit [bass-clef]
- Treble clef (G-clef): looks like a fancy cursive & or S — emit [treble-clef]
- C-clef (alto or tenor clef): looks like a tall bracket with curved lobes — emit [c-clef]
- Percussion clef: two thick vertical parallel bars — emit [percussion-clef]

KEY SIGNATURES (sharps or flats right after the clef on the staff):
- Count the flats or sharps and identify the key — emit [key:Bb], [key:Eb], [key:F], etc.
- Common: 2 flats = Bb major, 3 flats = Eb, 1 flat = F, 1 sharp = G, 2 sharps = D

ACCIDENTALS (individual sharp/flat/natural signs next to notes in the music):
- Do NOT transcribe individual accidentals on notes — only transcribe the key signature once per staff system.

Rules:
- Output one line per visual text line
- Place clef tokens at the beginning of the line containing the instrument name
- Place [key:X] token right after the clef token or instrument name
- If a clef appears on every staff, only include it on the first line (the instrument/title line)
- Only output the transcribed lines — no commentary, no labels, no explanation`

/**
 * Send an image to a VLM for OCR with musical symbol detection.
 * Returns text with inline symbol tokens, or null if unavailable or the
 * work may not use AI (`aiAllowed`).
 * `provider` defaults to the registry selection (`VLM_PROVIDER`); callers can
 * inject one for tests or per-run overrides.
 */
export async function detectWithVision(
  imageBuffer: Buffer,
  provider: VlmProvider = getVlmProvider(),
  context: VlmTaskContext = {},
): Promise<string | null> {
  if (!aiAllowed() || !provider.available()) return null
  const reply = await transcribeRecorded(
    provider,
    "ocr-vision",
    { image: imageBuffer, prompt: SYSTEM_PROMPT, maxTokens: 1024 },
    context,
  )
  return reply.text
}

export const REHEARSAL_PROMPT = `You are reading a sheet music page. List every rehearsal letter on the page.

A rehearsal letter is a single uppercase letter (A through Z) printed inside a circle or square frame at the START of a staff system. Publishers use them as section markers so conductors can say "from B!".

Do NOT include:
- Single letters used as dynamics or articulations (p, f, mf, ff, sf, etc.)
- Letters from titles, instrument names, credits, or footers
- Note-name letters labelled on individual pitches
- Numbers — only letters

Respond with ONLY a JSON array of the letter strings, in top-to-bottom order. Examples:
- A page with circled G, H, I, J at the left of four staff systems → ["G", "H", "I", "J"]
- A page with no rehearsal letters → []

Output the JSON array on a single line, no commentary, no markdown fences.`

/**
 * The Anthropic API resamples any image down to ~1.15 megapixels (and a
 * 1568px long edge) server-side before the model sees it. On a full
 * portrait sheet-music page that leaves a circled rehearsal letter ~25px
 * tall — small enough that the model deterministically misreads marginal
 * glyphs (observed on Loch Lomond's bass-clef baritone page 2: circled K
 * read as the neighbouring multirest "8" → "B", circled L dropped, on
 * every attempt). Splitting the page into two overlapping horizontal
 * bands gives each band its own pixel budget, roughly doubling the
 * delivered glyph size; the same page then reads perfectly on every
 * attempt (28/28 across a 7-page eval, zero misses, zero spurious).
 * Prompt-only fixes were also evaluated and did NOT help — at full-page
 * resolution the model still missed K/L and started hallucinating
 * sequence-completion letters, so the prompt is left unchanged.
 */
const REHEARSAL_MAX_LONG_EDGE = 1568
const REHEARSAL_MAX_PIXELS = 1.15e6
/** Band overlap as a fraction of page height — a mark on the seam
 *  (~2% of page height) must appear whole in at least one band. */
const REHEARSAL_BAND_OVERLAP_FRAC = 0.04

/**
 * Split a page into two overlapping horizontal bands, each pre-resized
 * client-side (lanczos + mild sharpen) to the API's per-image budget so the
 * server-side resampler never touches it. Pages already within the budget —
 * and buffers whose dimensions can't be read — pass through as a single
 * full-page image, preserving the original single-call behaviour.
 */
async function prepareRehearsalBands(imageBuffer: Buffer): Promise<Buffer[]> {
  const ops = getImageOps()
  let width: number
  let height: number
  try {
    ;({ width, height } = await ops.metadata(imageBuffer))
  } catch {
    return [imageBuffer]
  }
  if (width <= 0 || height <= 0) return [imageBuffer]
  if (Math.max(width, height) <= REHEARSAL_MAX_LONG_EDGE && width * height <= REHEARSAL_MAX_PIXELS) {
    return [imageBuffer]
  }

  const overlap = Math.round(height * REHEARSAL_BAND_OVERLAP_FRAC)
  const half = Math.ceil(height / 2)
  const regions = [
    { left: 0, top: 0, width, height: Math.min(height, half + overlap) },
    { left: 0, top: Math.max(0, half - overlap), width, height: height - Math.max(0, half - overlap) },
  ]
  return Promise.all(
    regions.map(async (region) => {
      const band = await ops.extract(imageBuffer, region)
      const scale = Math.min(
        REHEARSAL_MAX_LONG_EDGE / Math.max(region.width, region.height),
        Math.sqrt(REHEARSAL_MAX_PIXELS / (region.width * region.height)),
        1,
      )
      if (scale >= 1) return band
      return ops.resize(band, {
        width: Math.round(region.width * scale),
        height: Math.round(region.height * scale),
        fit: "fill",
        sharpen: true,
      })
    }),
  )
}

/** Parse one VLM reply into validated single uppercase letters. Models that
 *  think (Haiku 5.5) sometimes reason in prose before the array despite the
 *  prompt, so when the whole reply isn't JSON the LAST bracketed array wins;
 *  dropping such a reply would read downstream as "this page has no letters". */
export function parseRehearsalReply(raw: string | null): string[] {
  if (raw === null) return []
  const text = raw.trim()
  if (text.length === 0) return []

  // Strip optional code fences just in case the model wraps the array.
  const stripped = text.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "").trim()

  const parsed = parseJsonArray(stripped) ?? parseJsonArray(stripped.match(/\[[^[\]]*\]/g)?.at(-1) ?? "")
  if (parsed === null) return []

  const letters: string[] = []
  for (const item of parsed) {
    if (typeof item !== "string") continue
    const t = item.trim().toUpperCase()
    if (/^[A-Z]$/.test(t)) letters.push(t)
  }
  return letters
}

function parseJsonArray(text: string): unknown[] | null {
  try {
    const parsed: unknown = JSON.parse(text)
    return Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

/**
 * Minimum spacing between rehearsal VLM calls, process-wide. Two banded
 * high-resolution images cost ~1.6k input tokens each; with concurrent
 * pages in flight the unthrottled fan-out saturated the org's per-minute
 * token budget on Haiku and the resulting 429s silently wiped letters from
 * a third of a production run. 3s spacing bounds the task to ~20 calls/min
 * (~32k tokens/min), under the 50k/min budget with headroom for the other
 * vision tasks. Local-first detection makes these calls rare anyway.
 */
function rehearsalVlmGapMs(): number {
  const raw = Number(process.env.REHEARSAL_VLM_MIN_GAP_MS ?? 3000)
  return Number.isFinite(raw) && raw >= 0 ? raw : 3000
}

let nextVlmSlot = 0

/** Wait for this process's next rehearsal-VLM slot (simple call spacing). */
async function awaitRehearsalVlmSlot(): Promise<void> {
  const now = Date.now()
  const slot = Math.max(now, nextVlmSlot)
  nextVlmSlot = slot + rehearsalVlmGapMs()
  if (slot > now) await new Promise((resolve) => setTimeout(resolve, slot - now))
}

/**
 * Ask the active VLM to enumerate the circled/boxed rehearsal letters on a
 * page. Large pages are split into two overlapping high-resolution bands
 * (see `prepareRehearsalBands`) and the per-band letters are unioned in
 * top-to-bottom order — unless the provider declares `fullResolution`
 * (no server-side resample to work around), in which case the page goes
 * as one image; Gemini reads the eval set 28/28 that way, matching the
 * banded Anthropic path.
 *
 * Returns `null` when AI is unavailable, disallowed, or any reply has no
 * usable text. Provider/API errors
 * PROPAGATE — including when only ONE band's call fails, since half a
 * page's letters would read downstream as "the other half's marks are
 * missing" and trip a false missing-pages flag. The caller decides what a
 * failure means (`detectRehearsalMarks` maps it to "letters unknown");
 * swallowing errors here is what previously let rate-limit storms
 * masquerade as letterless pages.
 */
export async function detectRehearsalMarksWithVision(
  imageBuffer: Buffer,
  provider: VlmProvider = getVlmProvider(),
  context: VlmTaskContext = {},
): Promise<string[] | null> {
  if (!aiAllowed() || !provider.available()) return null

  let bands: Buffer[]
  if (provider.fullResolution) {
    bands = [imageBuffer]
  } else {
    try {
      bands = await prepareRehearsalBands(imageBuffer)
    } catch {
      bands = [imageBuffer]
    }
  }

  const replies: string[] = []
  for (const band of bands) {
    await awaitRehearsalVlmSlot()
    const reply = await transcribeRecorded(
      provider,
      "rehearsal-marks",
      { image: band, prompt: REHEARSAL_PROMPT, maxTokens: 256 },
      context,
    )
    if (reply.text === null) return null
    replies.push(reply.text)
  }

  const letters: string[] = []
  const seen = new Set<string>()
  for (const reply of replies) {
    for (const letter of parseRehearsalReply(reply)) {
      if (seen.has(letter)) continue
      seen.add(letter)
      letters.push(letter)
    }
  }
  return letters
}
