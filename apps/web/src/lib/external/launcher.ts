/**
 * Single Chromium launcher for the external ingest pipeline.
 *
 * Default policy:
 * - Production (`NODE_ENV=production`): headless, always. There is no
 *   display on the machine.
 * - Dev: headed by default so the operator can see ingest progress and
 *   debug visually. Override with `HEADLESS=1`.
 */
import type { Browser } from "playwright"

export async function launchChromium(opts?: { headless?: boolean }): Promise<Browser> {
  const { chromium } = await import("playwright")
  return chromium.launch({ headless: opts?.headless ?? defaultHeadless() })
}

function defaultHeadless(): boolean {
  if (process.env.HEADLESS === "1") return true
  if (process.env.HEADED === "1") return false
  return process.env.NODE_ENV === "production"
}
