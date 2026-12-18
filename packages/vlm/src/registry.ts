/**
 * VLM provider registry. A provider is a vision model on our own machines:
 * a page image never goes to a model vendor (docs/spec/organizations.md,
 * *Model vendors get text, never a page*), so this package holds no vendor
 * provider and none is registered here. `registerVlmProvider()` adds a local
 * model; `getVlmProvider()` resolves the one named by the `VLM_PROVIDER` env
 * var. Mirrors `getImageOps`/`getOcrProvider`.
 */
import type { VlmProvider } from "./types.js"

type VlmProviderFactory = () => VlmProvider

const registry = new Map<string, VlmProviderFactory>()
const instances = new Map<string, VlmProvider>()

/** What `getVlmProvider()` answers when no model is installed: it is never
 *  available, so every vision task degrades to no data. */
const NO_PROVIDER: VlmProvider = {
  name: "none",
  available: () => false,
  transcribe: async () => ({ text: null }),
}

/** Register (or replace) a VLM provider factory under `name`. The model must
 *  run on our own machines: never register one that calls a vendor. */
export function registerVlmProvider(name: string, factory: VlmProviderFactory): void {
  registry.set(name, factory)
  instances.delete(name)
}

/**
 * Resolve the active VLM provider: the one `VLM_PROVIDER` names. Unset, or a
 * name nothing registered, gives the provider that is never available.
 * Instances are cached per provider name.
 */
export function getVlmProvider(): VlmProvider {
  const name = process.env.VLM_PROVIDER?.trim()
  const factory = name ? registry.get(name) : undefined
  if (!name || !factory) return NO_PROVIDER
  const cached = instances.get(name)
  if (cached) return cached
  const instance = factory()
  instances.set(name, instance)
  return instance
}
