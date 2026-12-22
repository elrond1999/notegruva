/**
 * Which web machine made a page, so the page gets its files from the same build.
 *
 * During a deploy the old and the new web machines answer side by side for
 * about 10 s, and Fly spreads the requests over them (docs/spec.md, *Deploys
 * and shutdown*). A page from one build then asks the other for its scripts and
 * styles, which are not there: in a trial nearly every page opened in that time
 * missed a file. So every page answer names its machine in a short-lived cookie
 * (proxy.ts), and a machine asked for a build file it does not have passes the
 * request on to the machine named there (server.ts).
 *
 * Relative imports only: server.ts loads this file under tsx.
 */
import { readdirSync } from "node:fs"
import type { IncomingHttpHeaders } from "node:http"
import { join, relative } from "node:path"

const COOKIE = "notegruva-web"

/** Longer than the time both builds answer, and short enough that a tab from
 *  before the deploy does not ask for a machine that is gone. */
const COOKIE_SECONDS = 60

const FILES_PATH = "/_next/static/"

/** The cookie that names this machine, or null outside Fly. */
export function machineCookie(machineId: string | undefined): string | null {
  if (!machineId) return null
  return `${COOKIE}=${machineId}; Path=/; Max-Age=${COOKIE_SECONDS}; HttpOnly; Secure; SameSite=Lax`
}

/** The addresses of the scripts, styles and fonts in this build. */
export function buildFiles(distDir: string): Set<string> {
  const root = join(distDir, "static")
  const files = readdirSync(root, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
  return new Set(files.map((file) => FILES_PATH + relative(root, join(file.parentPath, file.name))))
}

/**
 * The `fly-replay` answer that sends a request for a missing build file to the
 * machine that made the page, or null when this machine must answer itself.
 * A request that was passed on once is never passed on again.
 */
export function replayToPageMachine(
  request: { url?: string; headers: IncomingHttpHeaders },
  files: ReadonlySet<string>,
  machineId: string | undefined,
): string | null {
  const path = request.url?.split("?")[0] ?? ""
  if (!path.startsWith(FILES_PATH) || files.has(decoded(path))) return null
  if (request.headers["fly-replay-src"] || request.headers["fly-replay-failed"]) return null
  const maker = new RegExp(`(?:^|; )${COOKIE}=([0-9a-f]+)(?:;|$)`).exec(request.headers.cookie ?? "")?.[1]
  if (!maker || maker === machineId) return null
  return `instance=${maker};timeout=2s;fallback=force_self`
}

function decoded(path: string): string {
  try {
    return decodeURIComponent(path)
  } catch {
    return path
  }
}
