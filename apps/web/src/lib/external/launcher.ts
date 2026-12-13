/**
 * Single Chromium launcher for the external ingest pipeline.
 *
 * Default policy:
 * - Production (`NODE_ENV=production`): headless, always. There is no
 *   display on the machine.
 * - Dev: headed by default so the operator can see ingest progress and
 *   debug visually. Override with `HEADLESS=1`.
 *
 * On Fly only the `sync` machine starts Chromium. On a `web` machine (one
 * shared vCPU) it used up the CPU balance in two minutes, Fly throttled the
 * machine and every page stalled (2026-12-13). So it throws anywhere else on
 * Fly, and a new call on the wrong machine fails at once instead of slowing
 * the app down (docs/spec/architecture.md, *Three process groups*).
 */
import type { Browser } from "playwright"

/** Why this process may not start Chromium, or null. Exported for the tests. */
export function chromiumRefusal(group = process.env.FLY_PROCESS_GROUP): string | null {
  if (!group || group === "sync") return null
  return `Chromium runs only on the sync machine, not in the ${group} process group`
}

export async function launchChromium(opts?: { headless?: boolean }): Promise<Browser> {
  const refusal = chromiumRefusal()
  if (refusal) throw new Error(refusal)
  const { chromium } = await import("playwright")
  return chromium.launch({ headless: opts?.headless ?? defaultHeadless() })
}

function defaultHeadless(): boolean {
  if (process.env.HEADLESS === "1") return true
  if (process.env.HEADED === "1") return false
  return process.env.NODE_ENV === "production"
}
