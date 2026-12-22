/**
 * Whether this process has its pages in memory. `server.ts` answers
 * `/api/health/ready` with it, the check a new web machine must pass before a
 * deploy takes the old ones away (docs/spec.md, *Deploys and shutdown*).
 *
 * Next loads every page and route in the background once it listens
 * (`experimental.preloadEntriesOnStart`, its default), and does not say when it
 * is done. On the small `web` machine that takes seconds, and the first
 * requests wait for it: `/api/health` says yes long before. Each page is a
 * CommonJS file, so Node's own module cache tells which ones are in.
 *
 * Relative imports only: server.ts loads this file under tsx.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"

/**
 * How long a page may keep the machine from being ready (the first page after a
 * start took 12 to 13 s on `web`, 2026-12-16). A page that cannot load, or a Next that
 * loads its pages another way, must not stop every deploy, nor hold back the
 * first visit after a sleep, which Fly also keeps waiting for this check: the
 * machine then counts as ready, as before the check existed.
 */
const GIVE_UP_MS = 30_000

/** Node's module cache, as much of it as is read here. */
export type ModuleCache = Record<string, { loaded: boolean } | undefined>

/** The files of all pages and routes in a production build. */
export function pageFiles(distDir: string): string[] {
  const server = join(distDir, "server")
  const manifest: unknown = JSON.parse(readFileSync(join(server, "app-paths-manifest.json"), "utf8"))
  if (typeof manifest !== "object" || manifest === null) return []
  return Object.values(manifest).flatMap((file) => (typeof file === "string" ? [join(server, file)] : []))
}

/**
 * A question to ask again until it says yes. `gaveUp` is called once, with the
 * files that never came, when the time is up.
 */
export function pageWarmup(
  files: readonly string[],
  cache: ModuleCache,
  gaveUp: (missing: string[]) => void,
): () => boolean {
  const start = Date.now()
  let ready = false
  return () => {
    if (ready) return true
    const missing = files.filter((file) => !cache[file]?.loaded)
    ready = missing.length === 0
    if (!ready && Date.now() - start > GIVE_UP_MS) {
      ready = true
      gaveUp(missing)
    }
    return ready
  }
}
