import { createPublicKey, verify } from "node:crypto"
import type { IncomingMessage, ServerResponse } from "node:http"

const app = "notegruva-elrond1999"
export const origin = "https://" + app + ".fly.dev"
export const checkPath = "/_qa/roles"
export type Role = "member" | "admin"

export function stagingOnly(env: Readonly<Record<string, string | undefined>>) {
  return env.FLY_APP_NAME === app && env.APP_URL === origin &&
    env.NEXT_PUBLIC_WORKOS_REDIRECT_URI === origin + "/callback" &&
    !!env.STAGING_QA_PUBLIC_KEY && !!env.STAGING_QA_ACCOUNTS
}

// Only signed, single-purpose requests. No payload, target URL, code or account
// comes from the caller. Keep the browser and all session material on Fly.
export function signedCheck(publicKey: string, header: string, now: number): Role | null {
  const match = /^(member|admin)\.(\d{13})\.([a-f0-9]{32})\.([\w-]{86})$/.exec(header)
  if (!match || Math.abs(now - Number(match[2])) > 60000) return null
  try {
    const key = createPublicKey({ key: Buffer.from(publicKey, "base64"), format: "der", type: "spki" })
    const message = [origin + checkPath, ...match.slice(1, 4)].join("\n")
    return key.asymmetricKeyType === "ed25519" && verify(null, Buffer.from(message), key, Buffer.from(match[4], "base64url"))
      ? match[1] as Role : null
  } catch { return null }
}

const used = new Map<string, number>()
let busy = false
export async function checkRoles(req: IncomingMessage, res: ServerResponse) {
  res.setHeader("Cache-Control", "no-store")
  res.setHeader("Content-Type", "application/json")
  const send = (status: number, result: object) => {
    res.writeHead(status)
    res.end(JSON.stringify(result))
  }
  const env = process.env
  const now = Date.now()
  const header = req.headers.authorization ?? ""
  const role = stagingOnly(env) && req.method === "POST" && req.headers.host === new URL(origin).host
    ? signedCheck(env.STAGING_QA_PUBLIC_KEY!, header, now) : null
  if (!role) return send(404, {})
  for (const [id, until] of used) if (until < now) used.delete(id)
  const nonce = header.split(".")[2]
  if (used.has(nonce)) return send(409, {})
  if (busy || used.size >= 8) return send(429, {})
  used.set(nonce, now + 120000)
  busy = true
  try {
    const { runRole } = await import("./staging-browser")
    const result = await runRole(role)
    send(result.ok ? 200 : 502, result)
  } catch {
    send(502, { ok: false, phase: "runner" })
  } finally { busy = false }
}
