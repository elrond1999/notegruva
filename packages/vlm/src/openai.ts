/**
 * OpenAI Vision provider — a skeleton that implements the `VlmProvider`
 * interface to prove the seam is swappable (`VLM_PROVIDER=openai`). The
 * transport is intentionally unimplemented: wiring it up means adding the
 * `openai` dependency and filling in `transcribe` with a multimodal Responses
 * call that downscales `req.image` (route it through `@notegruva/image`, like
 * the Anthropic provider) and returns the text.
 *
 * Until then `available()` reports whether a key is configured; with no key the
 * registry caller degrades cleanly to `null`.
 */
import type { VlmProvider, VlmReply, VlmRequest } from "./types.js"

export function createOpenAiVlmProvider(): VlmProvider {
  return {
    name: "openai",

    available() {
      return !!process.env.OPENAI_API_KEY
    },

    async transcribe(_req: VlmRequest): Promise<VlmReply> {
      throw new Error(
        "OpenAiVlmProvider is a skeleton: implement the OpenAI multimodal call before enabling VLM_PROVIDER=openai",
      )
    },
  }
}
