import { aiAllowed } from "./ai-policy.js"
import { getImageOps } from "@notegruva/image"
import type { VlmProvider, VlmReply, VlmRequest } from "./types.js"

const imageSettings = { size: 2048, quality: 90, detail: "high" } as const
export const studioReader = { ...imageSettings, model: "gpt-6.2-sol", effort: "medium" } as const
const ocrReader = { ...imageSettings, model: "gpt-6-luna", effort: "none" } as const
const TIMEOUT_MS = 30_000

function resolveServiceTier(): "default" | "flex" | undefined {
  const tier = process.env.OPENAI_VLM_SERVICE_TIER?.trim().toLowerCase()
  if (!tier || tier === "standard") return "default"
  if (tier === "flex") return "flex"
}

interface ResponsesReply {
  status?: string
  model?: string
  service_tier?: string
  output?: Array<{
    type: string
    role?: string
    content?: Array<{ type: string; text?: string }>
  }>
  usage?: {
    input_tokens: number
    input_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number }
    output_tokens: number
  }
}

function responseText(response: ResponsesReply): string | null {
  if (response.status !== "completed") return null
  const content = response.output
    ?.filter((item) => item.type === "message" && item.role === "assistant")
    .flatMap((item) => item.content ?? [])
  if (content?.some((part) => part.type === "refusal")) return null
  return content
    ?.filter((part) => part.type === "output_text")
    .map((part) => part.text)
    .join("\n")
    .trim() || null
}

export function createOpenAiVlmProvider(mode: "ocr" | "studio" = "ocr"): VlmProvider {
  const reader = mode === "studio" ? studioReader : ocrReader
  return {
    name: "openai",

    available() {
      return !!(process.env.OPENAI_API_KEY?.trim() && resolveServiceTier())
    },

    async transcribe({ image, prompt, maxTokens }: VlmRequest): Promise<VlmReply> {
      if (mode === "studio" && !aiAllowed()) return { text: null }
      const apiKey = process.env.OPENAI_API_KEY?.trim()
      const serviceTier = resolveServiceTier()
      if (!apiKey || !serviceTier) return { text: null }

      const ops = getImageOps()
      const resized = await ops.resize(image, {
        width: reader.size,
        height: reader.size,
        fit: "inside",
        withoutEnlargement: true,
      })
      const jpeg = await ops.toJpeg(resized, reader.quality)

      const response = await fetch("https://api.openai.com/v1/responses", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: reader.model,
          service_tier: mode === "studio" ? "default" : serviceTier,
          store: false,
          // Each scan is a one-shot request with no reusable image prefix.
          prompt_cache_options: { mode: "explicit" },
          reasoning: { effort: reader.effort },
          max_output_tokens: maxTokens ?? 1024,
          instructions: prompt,
          input: [{
            role: "user",
            content: [{
              type: "input_image",
              image_url: `data:image/jpeg;base64,${jpeg.toString("base64")}`,
              detail: reader.detail,
            }],
          }],
        }),
        redirect: "error",
        signal: AbortSignal.timeout(mode === "studio" ? 180_000 : TIMEOUT_MS),
      })
      if (!response.ok) {
        await response.body?.cancel().catch(() => {})
        throw new Error(`OpenAI vision request failed (HTTP ${response.status})`)
      }

      const result: ResponsesReply = await response.json()
      const usage = result.usage
      // Responses includes cache reads and writes in input_tokens.
      const cachedTokens = usage?.input_tokens_details?.cached_tokens ?? 0
      const cacheWriteTokens = usage?.input_tokens_details?.cache_write_tokens ?? 0
      return {
        text: responseText(result),
        model: result.model ?? reader.model,
        serviceTier: result.service_tier,
        usage: usage && {
          inputTokens: Math.max(0, usage.input_tokens - cachedTokens - cacheWriteTokens),
          outputTokens: usage.output_tokens,
          cacheReadTokens: cachedTokens,
          cacheWriteTokens,
        },
      }
    },
  }
}
