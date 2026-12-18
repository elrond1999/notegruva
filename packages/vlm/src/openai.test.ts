import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createOpenAiVlmProvider } from "./openai.js"

const imageOps = vi.hoisted(() => ({
  resize: vi.fn().mockResolvedValue(Buffer.from("resized image")),
  toJpeg: vi.fn().mockResolvedValue(Buffer.from("jpeg")),
}))
vi.mock("@notegruva/image", () => ({ getImageOps: () => imageOps }))

import { runWithAi } from "./ai-policy.js"
const provider = createOpenAiVlmProvider("studio")
const read = () => runWithAi(true, () => provider.transcribe(request))
const fetchMock = vi.fn<typeof fetch>()
const request = { image: Buffer.from("test image"), prompt: "Read the title", maxTokens: 256 }
const output = [{
  type: "message",
  role: "assistant",
  content: [
    { type: "output_text", text: "Trumpet" },
    { type: "output_text", text: "Test score" },
  ],
}]
const usage = { input_tokens: 500, input_tokens_details: { cached_tokens: 200, cache_write_tokens: 50 }, output_tokens: 40 }

beforeEach(() => {
  vi.stubEnv("OPENAI_API_KEY", "fake-key")
  vi.stubEnv("FLY_APP_NAME", "notegruva-elrond1999")
  vi.stubEnv("NOTESTUDIO_ENABLED", "true")
  vi.stubGlobal("fetch", fetchMock)
})

afterEach(() => {
  fetchMock.mockReset()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe("OpenAI vision provider", () => {
  it("sends one bounded Standard Responses request and records the billed token breakdown", async () => {
    fetchMock.mockResolvedValue(Response.json({
      status: "completed", output, usage, model: "gpt-6.2-sol-snapshot", service_tier: "default",
    }))

    expect(await read()).toEqual({
      text: "Trumpet\nTest score",
      model: "gpt-6.2-sol-snapshot",
      serviceTier: "default",
      usage: { inputTokens: 250, outputTokens: 40, cacheReadTokens: 200, cacheWriteTokens: 50 },
    })
    expect(imageOps.resize).toHaveBeenCalledWith(request.image, {
      width: 2048, height: 2048, fit: "inside", withoutEnlargement: true,
    })
    expect(imageOps.toJpeg).toHaveBeenCalledWith(Buffer.from("resized image"), 90)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe("https://api.openai.com/v1/responses")
    expect(init).toMatchObject({
      method: "POST",
      headers: { Authorization: "Bearer fake-key", "Content-Type": "application/json" },
    })
    expect(init?.signal).toBeInstanceOf(AbortSignal)
    expect(JSON.parse(String(init?.body))).toEqual({
      model: "gpt-6.2-sol",
      service_tier: "default",
      store: false,
      prompt_cache_options: { mode: "explicit" },
      reasoning: { effort: "medium" },
      max_output_tokens: 256,
      instructions: "Read the title",
      input: [{
        role: "user",
        content: [{ type: "input_image", image_url: "data:image/jpeg;base64,anBlZw==", detail: "high" }],
      }],
    })
  })

  it("does not retry a rejected request", async () => {
    fetchMock.mockResolvedValue(new Response("private provider error body", { status: 429 }))
    await expect(read()).rejects.toThrow(/^OpenAI vision request failed \(HTTP 429\)$/)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it.each(["OPENAI_API_KEY", "FLY_APP_NAME", "NOTESTUDIO_ENABLED"])("blocks orders without %s", async name => {
    vi.stubEnv(name, undefined)
    expect(provider.available()).toBe(false)
    expect(await read()).toEqual({ text: null })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    { status: "incomplete", output },
    {
      status: "completed",
      output: [{ type: "message", role: "assistant", content: [{ type: "refusal", refusal: "refused" }] }],
    },
  ])("keeps usage but drops text when the response is unusable %#", async (result) => {
    fetchMock.mockResolvedValue(Response.json({ ...result, usage }))

    expect(await read()).toMatchObject({
      text: null,
      usage: { inputTokens: 250, outputTokens: 40, cacheReadTokens: 200, cacheWriteTokens: 50 },
    })
  })
})

it("only sends studio pages with permission and disables response storage", async () => {
  const studio = createOpenAiVlmProvider("studio")
  await runWithAi(false, () => studio.transcribe(request))
  expect(fetchMock).not.toHaveBeenCalled()
  fetchMock.mockResolvedValueOnce(Response.json({ status: "completed", output, usage }))
  await runWithAi(true, () => studio.transcribe(request))
  expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toMatchObject({ model: "gpt-6.2-sol", store: false })
})
