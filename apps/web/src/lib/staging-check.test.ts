import { generateKeyPairSync, sign } from "node:crypto"
import { describe, it, expect } from "vitest"
import { stagingOnly, signedCheck, checkPath, origin } from "./staging-check.js"

const pair = generateKeyPairSync("ed25519")
const key = pair.publicKey.export({ format: "der", type: "spki" }).toString("base64")
const now = Date.now()
const nonce = "a".repeat(32)
const signFor = (role: string) => {
  const fields = [role, now, nonce]
  const signature = sign(null, Buffer.from([origin + checkPath, ...fields].join("\n")), pair.privateKey)
  return [...fields, signature.toString("base64url")].join(".")
}

describe("staging checks", () => {
  it("requires the exact app, callback, origin and opt-in keys", () => {
    const env = { FLY_APP_NAME: "notegruva-elrond1999", APP_URL: origin,
      NEXT_PUBLIC_WORKOS_REDIRECT_URI: origin + "/callback", STAGING_QA_PUBLIC_KEY: key, STAGING_QA_ACCOUNTS: "test" }
    expect(stagingOnly(env)).toBe(true)
    for (const name of Object.keys(env)) expect(stagingOnly({ ...env, [name]: "" })).toBe(false)
    expect(stagingOnly({ ...env, FLY_APP_NAME: "notegruva" })).toBe(false)
  })
  it("rejects forged, stale, wrong-role and malformed requests", () => {
    const header = signFor("member")
    expect(signedCheck(key, header, now)).toBe("member")
    expect(signedCheck(key, signFor("admin"), now)).toBe("admin")
    expect(signedCheck(key, signFor("owner"), now)).toBeNull()
    expect(signedCheck(key, header.replace("member","admin"), now)).toBeNull()
    expect(signedCheck(key, header, now + 60001)).toBeNull()
    expect(signedCheck(key, header, now - 60001)).toBeNull()
    expect(signedCheck("bad", header, now)).toBeNull()
    expect(signedCheck(key, "", now)).toBeNull()
  })
})

it("rejects a repeated signed check without a second login", async () => {
  const { vi } = await import("vitest")
  const runRole = vi.fn(async () => ({ ok: true, role: "member" }))
  vi.doMock("./staging-browser", () => ({ runRole }))
  const { checkRoles } = await import("./staging-check.js")
  const response = { setHeader: vi.fn(), writeHead: vi.fn(), end: vi.fn() }
  const req = { method: "POST", headers: { host: new URL(origin).host, authorization: signFor("member") } }
  try {
    vi.stubEnv("FLY_APP_NAME", "notegruva-elrond1999")
    vi.stubEnv("APP_URL", origin)
    vi.stubEnv("NEXT_PUBLIC_WORKOS_REDIRECT_URI", origin + "/callback")
    vi.stubEnv("STAGING_QA_PUBLIC_KEY", key)
    vi.stubEnv("STAGING_QA_ACCOUNTS", "test")
    for (let i = 0; i < 2; i++) {
      await checkRoles(req as Parameters<typeof checkRoles>[0], response as unknown as Parameters<typeof checkRoles>[1])
    }
    expect(response.writeHead.mock.calls).toEqual([[200], [409]])
    expect(runRole).toHaveBeenCalledTimes(1)
  } finally {
    vi.unstubAllEnvs()
    vi.doUnmock("./staging-browser")
  }
})
