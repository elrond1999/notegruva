/**
 * Login page object. The one way in is `signInWithPassword`: the director
 * types email + password into Notegruva's own form and we fill the portal's
 * form in a headless browser, and again with the saved login (WorkOS Vault,
 * `saved-login.ts`) when a stored session has expired.
 * The portal's other logins (mobile, Tutti) are not supported.
 * See `docs/specs/third-party-ingest-styreportalen.md#authentication`.
 */
import type { BrowserContext, Page } from "playwright"
import { withDeadline } from "../../deadline"
import type { StorageState } from "../../session-store"

export const ROOM_URL = "https://drift.styreportalen.no/room/owFvtNPNcJ53bndQfXRN"

export class LoginPage {
  constructor(private readonly page: Page) {}

  async open(): Promise<void> {
    await this.page.goto(ROOM_URL, { waitUntil: "domcontentloaded" })
  }
}

export type PasswordSignInOutcome =
  | { kind: "signed-in" }
  /** The portal kept the form up; `message` is its error text when we found one. */
  | { kind: "rejected"; message: string | null }

/** Reading the login out of the browser takes well under a second. */
const STORAGE_STATE_MS = 30_000

/** Time from the click to "the portal did not let us in". */
const SIGN_IN_SETTLE_MS = 20_000

/**
 * Fill and submit the portal's email + password form on a fresh page. Waits
 * until the logged-in markers show (signed in) or the portal shows an error
 * or keeps the form up (rejected). Throws on a page that never shows the form.
 */
export async function signInWithPassword(
  page: Page,
  email: string,
  password: string,
): Promise<PasswordSignInOutcome> {
  await page.goto(ROOM_URL, { waitUntil: "domcontentloaded" })
  // A splash logo shows for a few seconds before the form.
  const emailInput = page.getByPlaceholder("E-mail").first()
  await emailInput.waitFor({ state: "visible", timeout: 60_000 })
  await emailInput.fill(email)
  await page.getByPlaceholder("Passord").first().fill(password)
  // `exact`: "Logg inn med mobil" and "Logg inn med tutti" match too otherwise.
  await page.getByRole("button", { name: "Logg inn", exact: true }).click()

  const deadline = Date.now() + SIGN_IN_SETTLE_MS
  while (Date.now() < deadline) {
    if (await hasSignedInMarkers(page)) return { kind: "signed-in" }
    const message = await visibleLoginError(page)
    if (message) return { kind: "rejected", message }
    await sleep(500)
  }
  if (await hasSignedInMarkers(page)) return { kind: "signed-in" }
  return { kind: "rejected", message: await visibleLoginError(page) }
}

/** The text of an error the login form shows, if any. */
async function visibleLoginError(page: Page): Promise<string | null> {
  const candidates = page.locator(
    '[role="alert"], .alert-danger, .invalid-feedback, .text-danger, .Toastify__toast',
  )
  try {
    const count = await candidates.count()
    for (let i = 0; i < count; i++) {
      const el = candidates.nth(i)
      if (!(await el.isVisible())) continue
      const text = (await el.innerText()).trim()
      if (text) return text
    }
  } catch {
    // The page moved on mid-read; the next poll tries again.
  }
  return null
}

/**
 * The context's login as Playwright can restore it, including IndexedDB:
 * the portal is a Firebase app and Firebase Auth keeps its login in the
 * `firebaseLocalStorageDb` database, which plain `storageState()` leaves out.
 */
export async function captureStorageState(context: BrowserContext): Promise<StorageState> {
  // Playwright gives this call no timeout of its own.
  const state = await withDeadline(
    context.storageState({ indexedDB: true }),
    STORAGE_STATE_MS,
    "storageState",
  )
  return state as StorageState
}

/** Something only a logged-in portal shows. */
async function hasSignedInMarkers(page: Page): Promise<boolean> {
  if (page.isClosed()) return false
  if (await isVisibleSafe(page.getByRole("button", { name: "Moduler" }).first())) return true
  if (await isVisibleSafe(page.getByRole("link", { name: "Notearkiv" }).first())) return true
  if (await isVisibleSafe(page.getByText(/Logg ut/i).first())) return true
  return false
}

async function isVisibleSafe(locator: ReturnType<Page["locator"]>): Promise<boolean> {
  try {
    return await locator.isVisible({ timeout: 200 })
  } catch {
    return false
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
