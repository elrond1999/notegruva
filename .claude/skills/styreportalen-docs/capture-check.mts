/**
 * Prove the sync's debug capture (`lib/external/debug-bundle.ts`) end to end
 * without the live portal: a fake portal page in headless Chromium holds a
 * fake session (cookie, Firebase-like localStorage token, an Authorization
 * header, a token refresh, a typed password), a locator times out the way a
 * renamed button would, `SyncRecorder.capture()` stores the bundle, and every
 * file in it (and in its trace.zip) is scanned for the fake secrets.
 *
 * From apps/web (no .env.local needed, nothing touches the DB or S3):
 *
 *   npx tsx ../../.claude/skills/styreportalen-docs/capture-check.mts
 *
 * Exit 0 and "OK" when the bundle has the trace, screenshot, role tree and
 * info, the URL is intact and no secret leaked. Prints the bundle path so
 * `npx playwright show-trace <dir>/trace.zip` can show what was kept.
 */
import { mkdtempSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Browser } from "playwright"

const requireWeb = createRequire(`${process.cwd()}/`)
const { chromium } = requireWeb("playwright") as typeof import("playwright")

const dir = mkdtempSync(join(tmpdir(), "capture-check-"))
process.env.DEFAULT_STORAGE_MODE = "local"
process.env.LOCAL_BLOB_DIR = dir
process.env.BLOB_PATH_PREFIX = "check"

const { SyncRecorder } = await import("@/lib/external/debug-bundle")
const { getStorage } = await import("@/lib/storage")
const { readZip } = await import("@/lib/external/zip")

const SECRETS = {
  cookie: "cookie-SECRET-AAAAAAAAAAAAAAAA",
  idToken: "eyJidtoken.SECRET-ID-TOKEN-BBBBBBBB.sig",
  refresh: "refresh-SECRET-CCCCCCCCCCCCCCCC",
  password: "typed-SECRET-PASSWORD",
}
const PAGE_URL = "https://drift.styreportalen.no/notearchive/upload_notefiles/abc123"

let browser: Browser | null = null
try {
  browser = await chromium.launch({ headless: true })
  const context = await browser.newContext()
  await context.addCookies([{ name: "sid", value: SECRETS.cookie, url: "https://drift.styreportalen.no" }])
  await context.route("https://drift.styreportalen.no/**", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<html><body><h1>Last opp notefiler</h1><button>Lagre</button>
        <input type="password" id="pw">
        <script>
          document.getElementById("pw").value = ${JSON.stringify(SECRETS.password)}
          localStorage.setItem("firebase:authUser", JSON.stringify({ authDomain: "drift.styreportalen.no",
            stsTokenManager: { accessToken: ${JSON.stringify(SECRETS.idToken)}, refreshToken: ${JSON.stringify(SECRETS.refresh)} } }))
          fetch("https://firestore.googleapis.com/v1/x?%24httpHeaders=Authorization%3ABearer%20${SECRETS.idToken}",
            { headers: { Authorization: "Bearer ${SECRETS.idToken}" } }).catch(() => {})
          fetch("https://securetoken.googleapis.com/v1/token", { method: "POST",
            body: "grant_type=refresh_token&refresh_token=${SECRETS.refresh}" }).catch(() => {})
          console.log("portal booted")
        </script></body></html>`,
    }),
  )
  await context.route("https://*.googleapis.com/**", (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ id_token: SECRETS.idToken, refresh_token: SECRETS.refresh }),
    }),
  )

  const recorder = new SyncRecorder(context, "sync", { portal: "styreportalen", noteSetId: "capture-check" })
  const page = await context.newPage()
  recorder.watch(page)
  await recorder.startTrace()
  recorder.onProgress({ type: "step", step: "upload", fileIndex: 2, total: 5 })
  await page.goto(PAGE_URL)
  await page.waitForTimeout(500)

  let info: Awaited<ReturnType<typeof recorder.capture>> | null = null
  try {
    await page.getByRole("button", { name: "Knytt stemmer til fil" }).click({ timeout: 2000 })
  } catch (err) {
    info = await recorder.capture(page, err)
  }
  if (!info?.bundleId) throw new Error(`no bundle stored: ${JSON.stringify(info)}`)

  const outer = readZip(await getStorage("local").read(info.bundleId, "external-debug"))
  const trace = outer.get("trace.zip")
  const files = new Map([...outer, ...(trace ? [...readZip(trace)].map(([n, b]) => [`trace.zip/${n}`, b] as const) : [])])

  const problems: string[] = []
  for (const want of ["trace.zip", "screenshot.png", "page.aria.yml", "page.html", "info.json"]) {
    if (!outer.has(want)) problems.push(`missing ${want}`)
  }
  for (const [name, content] of files) {
    for (const [kind, secret] of Object.entries(SECRETS)) {
      if (content.includes(secret)) problems.push(`${kind} leaked in ${name}`)
    }
  }
  if (info.url !== PAGE_URL) problems.push(`url mangled: ${info.url}`)
  if (info.step !== "upload" || info.fileIndex !== 2) problems.push(`wrong step: ${JSON.stringify(info)}`)

  console.log(`bundle: ${join(dir, "check", "external-debug", `${info.bundleId}.zip`)}`)
  console.log(`files: ${[...files.keys()].join(", ")}`)
  if (problems.length > 0) {
    console.error(`FAIL\n  ${problems.join("\n  ")}`)
    process.exitCode = 1
  } else {
    console.log("OK: bundle complete, URL intact, no secret leaked")
  }
} finally {
  await browser?.close()
}
