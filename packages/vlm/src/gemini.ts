/**
 * Google Gemini Vision provider (`VLM_PROVIDER=gemini`).
 *
 * Why a Gemini option exists: Gemini models top the 2026 OCR leaderboards,
 * and the Gemini API's image pipeline differs from Anthropic's in a way
 * that matters for sheet music — Anthropic resamples every image to
 * ~1.15MP server-side (which is what made small circled rehearsal letters
 * unreadable and forced the banding workaround in core's vlm-tasks),
 * while Gemini processes high-resolution input natively under a per-image
 * token budget selected by media resolution. Gemini 3 Flash is also ~3×
 * cheaper per page than claude-haiku for these tasks.
 *
 * Accordingly this provider sends the image at FULL resolution — no
 * client-side downscale. The only transformation is a JPEG re-encode
 * (quality 90) to keep the inline payload small; resolution delivery is
 * the model's job here, governed by `GEMINI_MEDIA_RESOLUTION`.
 *
 * Configuration:
 * - `GEMINI_API_KEY` (or `GOOGLE_API_KEY`) — gates `available()`.
 * - `GEMINI_MODEL` — model id, default `gemini-3.5-flash`.
 * - `GEMINI_MEDIA_RESOLUTION` — `low` | `medium` | `high` (default) |
 *   `ultra`. Google's guidance: document OCR saturates at `medium`, but
 *   fine detail (small glyphs on large pages — our rehearsal marks) is
 *   exactly the case for `high`/`ultra`. Applied per image part because
 *   ULTRA_HIGH is not accepted as a global generation-config value.
 *
 * Status: validated 2026-06-12 against the 7-page rehearsal-mark eval
 * (scripts/eval-rehearsal-marks.mts) — single-shot full pages scored
 * 21/21 perfect (two complete passes plus a third read of the K/L
 * regression page that single-image Anthropic fails deterministically;
 * the free-tier daily quota ended the 28-run protocol early, with zero
 * misses and zero spurious letters up to that point). The provider
 * declares `fullResolution` so core skips banding entirely.
 *
 * NOTE: the provisioned API key is on the Gemini free tier (5 req/min and
 * a ~20 req/day cap on gemini-3.5-flash as of 2026-06). Enable billing on
 * the underlying Google Cloud project before pointing prod ingestion at
 * this provider.
 */
import { GoogleGenAI, PartMediaResolutionLevel, ThinkingLevel, createPartFromBase64 } from "@google/genai"
import { getImageOps } from "@notegruva/image"
import type { VlmProvider, VlmReply, VlmRequest } from "./types.js"

const DEFAULT_MODEL = "gemini-3.5-flash"
const JPEG_QUALITY = 90

const RESOLUTION_LEVELS: Record<string, PartMediaResolutionLevel> = {
  low: PartMediaResolutionLevel.MEDIA_RESOLUTION_LOW,
  medium: PartMediaResolutionLevel.MEDIA_RESOLUTION_MEDIUM,
  high: PartMediaResolutionLevel.MEDIA_RESOLUTION_HIGH,
  ultra: PartMediaResolutionLevel.MEDIA_RESOLUTION_ULTRA_HIGH,
}

function resolveApiKey(): string | undefined {
  return process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || undefined
}

function resolveMediaResolution(): PartMediaResolutionLevel {
  const raw = process.env.GEMINI_MEDIA_RESOLUTION?.trim().toLowerCase()
  return (raw && RESOLUTION_LEVELS[raw]) || PartMediaResolutionLevel.MEDIA_RESOLUTION_HIGH
}

export function createGeminiVlmProvider(): VlmProvider {
  return {
    name: "gemini",

    // Validated 2026-06-12: single-shot full pages read the 7-page
    // rehearsal-mark eval 21/21 perfect (see header) — core skips the
    // banding path when this is set.
    fullResolution: true,

    available() {
      return !!resolveApiKey()
    },

    async transcribe({ image, prompt, maxTokens }: VlmRequest): Promise<VlmReply> {
      const apiKey = resolveApiKey()
      if (!apiKey) return { text: null }

      const client = new GoogleGenAI({ apiKey })

      const jpeg = await getImageOps().toJpeg(image, JPEG_QUALITY)

      const model = process.env.GEMINI_MODEL?.trim() || DEFAULT_MODEL
      const response = await client.models.generateContent({
        model,
        contents: [
          {
            role: "user",
            parts: [
              createPartFromBase64(jpeg.toString("base64"), "image/jpeg", resolveMediaResolution()),
              { text: prompt },
            ],
          },
        ],
        config: {
          // Gemini 3 models think by default and thoughts draw from the
          // output budget; these tasks are pure transcription, so thinking
          // is pinned to minimal and the caller's cap (tuned for Claude's
          // non-thinking output) gets a generous floor.
          maxOutputTokens: Math.max(1024, maxTokens ?? 1024),
          thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
        },
      })

      const text = response.text
      // Thoughts are billed as output tokens, so they count toward the cost
      // even though the thinking level is pinned to minimal.
      const meta = response.usageMetadata
      return {
        text: text === undefined || text.length === 0 ? null : text,
        model,
        usage: meta
          ? {
              inputTokens: meta.promptTokenCount ?? 0,
              outputTokens: (meta.candidatesTokenCount ?? 0) + (meta.thoughtsTokenCount ?? 0),
              cacheReadTokens: meta.cachedContentTokenCount ?? 0,
            }
          : undefined,
      }
    },
  }
}
