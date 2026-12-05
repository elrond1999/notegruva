/**
 * Anthropic Claude Vision provider. Extracted verbatim from core's
 * `claude-vision.ts`: the client, the `downscaleForVision` step (now routed
 * through @notegruva/image), and the model id. The sheet-music prompts live in
 * core — this only answers whatever prompt it's handed.
 *
 * Model: Claude Haiku 5.5. It is in Anthropic's high-resolution vision tier
 * (2576px long edge, up to 4784 visual tokens) where Haiku 4.5 was resampled
 * to 1568px / ~1.15MP, and costs a tenth per token. It thinks by default, and
 * thinking counts toward `max_tokens`: these are transcription tasks, so
 * effort is pinned to `low` and the caller's answer budget gets
 * THINKING_HEADROOM on top, so a short cap (rehearsal marks ask for 256) is
 * never spent before the answer starts.
 */
import Anthropic from "@anthropic-ai/sdk"
import { getImageOps } from "@notegruva/image"
import type { VlmProvider, VlmReply, VlmRequest } from "./types.js"

const MAX_DIMENSION = 2576
const DEFAULT_MAX_TOKENS = 1024
const THINKING_HEADROOM = 4096
const MODEL = "claude-haiku-5-5"

/**
 * Downscale an image so neither dimension exceeds MAX_DIMENSION.
 * Returns a JPEG buffer (smaller than PNG for API transfer).
 */
async function downscaleForVision(imageBuffer: Buffer): Promise<Buffer> {
  const ops = getImageOps()
  const { width: w, height: h } = await ops.metadata(imageBuffer)

  if (w <= MAX_DIMENSION && h <= MAX_DIMENSION) {
    // Already small enough — just convert to JPEG
    return ops.toJpeg(imageBuffer, 85)
  }

  const resized = await ops.resize(imageBuffer, {
    width: w >= h ? MAX_DIMENSION : undefined,
    height: h > w ? MAX_DIMENSION : undefined,
    fit: "inside",
    withoutEnlargement: true,
  })
  return ops.toJpeg(resized, 85)
}

export function createAnthropicVlmProvider(): VlmProvider {
  return {
    name: "anthropic",

    available() {
      return !!process.env.ANTHROPIC_API_KEY
    },

    async transcribe({ image, prompt, maxTokens }: VlmRequest): Promise<VlmReply> {
      const apiKey = process.env.ANTHROPIC_API_KEY
      if (!apiKey) return { text: null }

      const client = new Anthropic({ apiKey })

      const scaled = await downscaleForVision(image)
      const base64 = scaled.toString("base64")

      const response = await client.messages.create({
        model: MODEL,
        max_tokens: (maxTokens ?? DEFAULT_MAX_TOKENS) + THINKING_HEADROOM,
        output_config: { effort: "low" },
        messages: [
          {
            role: "user",
            content: [
              {
                type: "image",
                source: {
                  type: "base64",
                  media_type: "image/jpeg",
                  data: base64,
                },
              },
              { type: "text", text: prompt },
            ],
          },
        ],
      })

      const textBlock = response.content.find((block) => block.type === "text")
      return {
        text: textBlock && textBlock.type === "text" ? textBlock.text : null,
        model: response.model,
        usage: {
          inputTokens: response.usage.input_tokens ?? 0,
          outputTokens: response.usage.output_tokens,
          cacheReadTokens: response.usage.cache_read_input_tokens ?? 0,
          cacheWriteTokens: response.usage.cache_creation_input_tokens ?? 0,
        },
      }
    },
  }
}
