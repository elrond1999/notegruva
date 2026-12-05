/**
 * Try the headless Styreportalen password login without the app or a database.
 *
 *   cd apps/web && npx tsx scripts/portal-login-check.mts
 *
 * Asks for email and password in the terminal (the password is not echoed),
 * runs `signInWithPassword` in headless Chromium, captures the session the
 * way the route does (`captureStorageState`, with IndexedDB), then opens that
 * session in a fresh headless browser and checks it is still logged in. Saves
 * nothing and prints no secrets: only the outcome, the session's size, and
 * which cookies/IndexedDB databases it holds.
 */
import { createInterface } from "node:readline"
import { chromium } from "playwright"
import {
  captureStorageState,
  ROOM_URL,
  signInWithPassword,
} from "../src/lib/external/styreportalen/pages/login.js"

function ask(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close()
      resolve(answer)
    })
  })
}

/**
 * Read a line with nothing echoed. Raw mode on stdin, so the terminal never
 * shows the keys (readline's own echo can't be silenced reliably: patching
 * `_writeToOutput` printed the password in clear on 2026-10-27).
 */
function askHidden(question: string): Promise<string> {
  const stdin = process.stdin
  if (!stdin.isTTY) throw new Error("Run this in a terminal: the password is read without echo.")
  process.stdout.write(question)
  stdin.setRawMode(true)
  stdin.resume()
  stdin.setEncoding("utf8")
  return new Promise((resolve) => {
    let value = ""
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === "\u0003") {
          stdin.setRawMode(false)
          process.stdout.write("\n")
          process.exit(130)
        } else if (ch === "\r" || ch === "\n") {
          stdin.off("data", onData)
          stdin.setRawMode(false)
          stdin.pause()
          process.stdout.write("\n")
          resolve(value)
          return
        } else if (ch === "\u007f" || ch === "\b") {
          value = value.slice(0, -1)
        } else {
          value += ch
        }
      }
    }
    stdin.on("data", onData)
  })
}

const email = (await ask("Styreportalen e-post: ")).trim()
const password = await askHidden("Passord (vises ikke): ")
if (!email || !password) {
  console.log("Need both email and password.")
  process.exit(1)
}

const browser = await chromium.launch({ headless: true })
try {
  const context = await browser.newContext()
  const page = await context.newPage()
  const started = Date.now()
  const outcome = await signInWithPassword(page, email, password)
  console.log(`sign-in: ${outcome.kind} after ${((Date.now() - started) / 1000).toFixed(1)} s`)
  if (outcome.kind === "rejected") {
    console.log(`portal message: ${outcome.message ?? "(none found)"}`)
    process.exitCode = 1
  } else {
    const state = await captureStorageState(context)
    const origins = state.origins ?? []
    console.log(`session size: ${(JSON.stringify(state).length / 1024).toFixed(1)} KB`)
    console.log(`cookies: ${state.cookies?.map((c) => `${c.domain} ${c.name}`).join(", ") || "(none)"}`)
    for (const origin of origins) {
      const dbs = (origin as { indexedDB?: { name: string }[] }).indexedDB ?? []
      console.log(`${origin.origin}: localStorage ${origin.localStorage.length} keys, IndexedDB ${dbs.map((d) => d.name).join(", ") || "(none)"}`)
    }

    // The real proof: a new browser with only the saved session is logged in.
    const fresh = await browser.newContext({ storageState: state })
    const probe = await fresh.newPage()
    await probe.goto(ROOM_URL, { waitUntil: "domcontentloaded" })
    const winner = await Promise.race([
      probe.getByRole("button", { name: "Moduler" }).first().waitFor({ state: "visible", timeout: 60_000 }).then(() => "logged in"),
      probe.getByPlaceholder("E-mail").first().waitFor({ state: "visible", timeout: 60_000 }).then(() => "logged OUT"),
    ]).catch(() => "no answer")
    console.log(`restored session: ${winner}`)
    if (winner !== "logged in") process.exitCode = 1
  }
} finally {
  await browser.close()
}
