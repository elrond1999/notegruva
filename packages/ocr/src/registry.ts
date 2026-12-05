/**
 * OCR provider registry. `getOcrProvider()` resolves the engine named by the
 * `OCR_PROVIDER` env var (default `paddle`); `registerOcrProvider()` adds or
 * replaces an implementation. Mirrors the `getImageOps`/`getVlmProvider`
 * factory + module-registry pattern.
 */
import type { OcrProvider } from "./types.js"
import { paddleOcrProvider } from "./paddle.js"
import { tesseractOcrProvider } from "./tesseract.js"

type OcrProviderFactory = () => OcrProvider

const DEFAULT_PROVIDER = "paddle"

const registry = new Map<string, OcrProviderFactory>()
const instances = new Map<string, OcrProvider>()

/** Register (or replace) an OCR provider factory under `name`. */
export function registerOcrProvider(name: string, factory: OcrProviderFactory): void {
  registry.set(name, factory)
  instances.delete(name)
}

registerOcrProvider(DEFAULT_PROVIDER, () => paddleOcrProvider)
registerOcrProvider("tesseract", () => tesseractOcrProvider)

/**
 * Resolve the active OCR provider. Selected by `OCR_PROVIDER`, falling back to
 * Paddle when unset or unknown. Instances are cached so engine init runs once.
 */
export async function getOcrProvider(): Promise<OcrProvider> {
  const name = process.env.OCR_PROVIDER?.trim() || DEFAULT_PROVIDER
  const factory = registry.get(name) ?? registry.get(DEFAULT_PROVIDER)!
  const key = registry.has(name) ? name : DEFAULT_PROVIDER
  let instance = instances.get(key)
  if (!instance) {
    instance = factory()
    instances.set(key, instance)
  }
  return instance
}
