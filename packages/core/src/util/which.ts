/**
 * Lazy, cached binary detection.
 *
 * Uses `which` to check if a binary exists on PATH.
 * Results are cached in a module-scope Map so subsequent
 * checks for the same binary are synchronous lookups.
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

export async function hasPdfimages(): Promise<boolean> {
  return hasBinary("pdfimages")
}

export async function hasPdfinfo(): Promise<boolean> {
  return hasBinary("pdfinfo")
}

export async function hasPdftoppm(): Promise<boolean> {
  return hasBinary("pdftoppm")
}

export async function hasTesseract(): Promise<boolean> {
  return hasBinary("tesseract")
}
