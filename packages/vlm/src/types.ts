/**
 * Vision-language model provider contract. The package owns *which model
 * answers*; the caller (core's vlm-tasks) owns *what we ask* — the prompts and
 * the parsing of the reply stay in core so a different VLM can answer the same
 * sheet-music task unchanged.
 *
 * A provider is a model on our own machines. A request carries a page image,
 * and a page image never goes to a model vendor (docs/spec/organizations.md,
 * *Model vendors get text, never a page*).
 */

export interface VlmRequest {
  /** Image to transcribe. The provider downscales/encodes as it sees fit. */
  image: Buffer
  /** The instruction sent alongside the image. */
  prompt: string
  /** Optional cap on the model's response length. */
  maxTokens?: number
}

/** Token usage of one call, as the provider's API reported it. */
export interface VlmUsage {
  inputTokens: number
  outputTokens: number
  /** Input tokens served from the provider's prompt cache. */
  cacheReadTokens?: number
  /** Input tokens written to the provider's prompt cache. */
  cacheWriteTokens?: number
}

export interface VlmReply {
  /** The model's text, or `null` when no usable response was produced. */
  text: string | null
  /** The model id that answered, as the provider names it. */
  model?: string
  /** Effective service tier, as reported by the API. */
  serviceTier?: string
  /** Absent when the provider reports no usage; the call still counts. */
  usage?: VlmUsage
}

export interface VlmProvider {
  name: string
  /** Whether the provider can run (e.g. its model is loaded). Synchronous. */
  available(): boolean
  /** True when the model sees the image at (or near) the resolution the
   *  provider was given, with no lossy resample on the provider's end.
   *  Callers may then skip workarounds sized for a model that resamples to
   *  about 1.15MP, such as band-splitting large pages for small-glyph
   *  tasks. Absent means assume the resample. */
  fullResolution?: boolean
  /** Transcribe the image per the prompt. The reply's `text` is `null` when
   *  no usable response is produced; `usage` is the tokens the model
   *  counted, so the caller can record the call. May throw; callers decide
   *  whether to degrade. */
  transcribe(req: VlmRequest): Promise<VlmReply>
}
