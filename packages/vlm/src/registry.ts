/**
 * VLM provider registry. `getVlmProvider()` resolves the provider named by the
 * `VLM_PROVIDER` env var (default `anthropic`); `registerVlmProvider()` adds or
 * replaces an implementation. Mirrors `getImageOps`/`getOcrProvider`.
 */
import type { VlmProvider } from "./types.js"
import { createAnthropicVlmProvider } from "./anthropic.js"
import { createGeminiVlmProvider } from "./gemini.js"
import { createOpenAiVlmProvider } from "./openai.js"

type VlmProviderFactory = () => VlmProvider

const DEFAULT_PROVIDER = "anthropic"

const registry = new Map<string, VlmProviderFactory>()
const instances = new Map<string, VlmProvider>()

/** Register (or replace) a VLM provider factory under `name`. */
export function registerVlmProvider(name: string, factory: VlmProviderFactory): void {
  registry.set(name, factory)
  instances.delete(name)
}

registerVlmProvider(DEFAULT_PROVIDER, createAnthropicVlmProvider)
registerVlmProvider("gemini", createGeminiVlmProvider)
registerVlmProvider("openai", () => createOpenAiVlmProvider())

/**
 * Resolve the active VLM provider. Selected by `VLM_PROVIDER`, falling back to
 * Anthropic when unset or unknown. Instances are cached per provider name.
 */
export function getVlmProvider(): VlmProvider {
  const name = process.env.VLM_PROVIDER?.trim() || DEFAULT_PROVIDER
  const key = registry.has(name) ? name : DEFAULT_PROVIDER
  const factory = registry.get(key)!
  let instance = instances.get(key)
  if (!instance) {
    instance = factory()
    instances.set(key, instance)
  }
  return instance
}
