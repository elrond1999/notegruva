import { WorkOS } from "@workos-inc/node"
import { chromium } from "playwright"
import { origin, type Role } from "./staging-check"

export async function runRole(role: Role) {
  const env = process.env
  const accounts = JSON.parse(env.STAGING_QA_ACCOUNTS!)
  const account = accounts[role]
  if (!account || !env.WORKOS_API_KEY || !env.WORKOS_COOKIE_PASSWORD ||
      !env.WORKOS_CLIENT_ID || env.WORKOS_CLIENT_ID !== accounts.client) {
    return { ok: false, phase: "configuration" }
  }
  const workos = new WorkOS(env.WORKOS_API_KEY, { clientId: accounts.client, timeout: 10000 })
  const users = workos.userManagement
  let phase = "authenticate"
  let sessionId: string | undefined
  try {
    const auth = await users.authenticateWithPassword({
      clientId: accounts.client, email: account.email, password: account.password,
      session: { sealSession: true, cookiePassword: env.WORKOS_COOKIE_PASSWORD },
    })
    // This response comes directly from WorkOS over TLS, never the requester.
    const claims = JSON.parse(Buffer.from(auth.accessToken.split(".")[1], "base64url").toString())
    sessionId = claims.sid
    phase = "identity"
    if (!sessionId || !auth.sealedSession || auth.user.id !== account.user || !auth.user.emailVerified ||
        claims.org_id !== accounts.org || claims.role !== role || auth.impersonator) return { ok: false, phase }
    phase = "launch"
    const browser = await chromium.launch({ timeout: 35000, env: { PATH: env.PATH, HOME: env.HOME } })
    try {
      const context = await browser.newContext({ serviceWorkers: "block", viewport: { width: 390, height: 844 } })
      await context.route("**/*", route => {
        const request = route.request()
        return new URL(request.url()).origin === origin && request.method() === "GET" &&
          !["image", "media"].includes(request.resourceType()) ? route.continue() : route.abort()
      })
      await context.addCookies([{ name: env.WORKOS_COOKIE_NAME || "wos-session", value: auth.sealedSession,
        url: origin + "/", secure: true, httpOnly: true, sameSite: "Lax", expires: Math.floor(Date.now()/1000) + 120 }])
      const page = await context.newPage()
      let errors = 0
      page.on("pageerror", () => { errors++ })
      page.on("requestfailed", request => {
        if (request.resourceType() === "script" && new URL(request.url()).origin === origin) errors++
      })
      const checks: Record<string, number> = {}
      for (const path of ["/notesett", "/filer?fane=usorterte", "/notestudio"]) {
        phase = path
        const response = await page.goto(origin + path, { waitUntil: "load", timeout: 15000 })
        checks[path] = response?.status() ?? 0
        if (!response?.ok() || page.url() !== origin + path || await page.getByText(/Application error|server-side exception/i).count()) {
          return { ok: false, phase, checks }
        }
        const heading = path === "/notesett" ? "Notesett" : path === "/notestudio" ? "MusicXML" : "Usorterte sider"
        await page.getByRole("heading", { name: heading, exact: true }).waitFor({ state: "visible", timeout: 8000 })
        // The studio heading is client-only. On server-rendered lists also
        // require the refresh component to have mounted on this document.
        if (path !== "/notestudio") {
          await page.waitForFunction(() => performance.getEntriesByName("notegruva:refresh-mounted").length > 0,
            undefined, { timeout: 8000 })
        }
      }
      for (const path of ["/api/activity", "/api/dev/pipeline"]) {
        phase = path
        const response = await context.request.get(origin + path, { maxRedirects: 0, timeout: 8000 })
        checks[path] = response.status()
        const expected = path === "/api/dev/pipeline" && role === "member" ? 403 : 200
        if (response.status() !== expected || !response.headers()["content-type"]?.includes("application/json")) {
          return { ok: false, phase, checks }
        }
      }
      return { ok: errors === 0, role, checks, errors }
    } finally { await browser.close() }
  } catch {
    return { ok: false, phase }
  } finally {
    if (sessionId) await users.revokeSession({ sessionId })
  }
}
