/**
 * Lazy, cached binary detection (a self-contained copy of core's `util/which`).
 * Kept local so `@notegruva/ocr` doesn't depend on core for the Tesseract check.
 */
import { execFile } from "node:child_process"
import { promisify } from "node:util"

const execFileAsync = promisify(execFile)

const cache = new Map<string, boolean>()

export async function hasBinary(name: string): Promise<boolean> {
  const cached = cache.get(name)
  if (cached !== undefined) return cached

  try {
    await execFileAsync("which", [name])
    cache.set(name, true)
    return true
  } catch {
    cache.set(name, false)
    return false
  }
}

export async function hasTesseract(): Promise<boolean> {
  return hasBinary("tesseract")
}
