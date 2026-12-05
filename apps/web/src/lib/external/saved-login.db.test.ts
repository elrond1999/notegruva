import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest"
import { hasTestDb, connectTestDb, disconnectTestDb, resetDb } from "../../test/db.js"

// An in-memory Vault with WorkOS's shapes: a missing object throws with status 404.
interface Stored {
  id: string
  name: string
  value: string
  context: Record<string, string>
}
const objects = new Map<string, Stored>()
function notFound(): Error {
  return Object.assign(new Error("Not found"), { status: 404 })
}
const vault = {
  createObject: vi.fn(async (o: { name: string; value: string; context: Record<string, string> }) => {
    const id = `secret_${objects.size + 1}`
    objects.set(id, { id, ...o })
    return { id }
  }),
  readObjectByName: vi.fn(async (name: string) => {
    const found = [...objects.values()].find((o) => o.name === name)
    if (!found) throw notFound()
    return found
  }),
  updateObject: vi.fn(async (o: { id: string; value: string }) => {
    const found = objects.get(o.id)
    if (!found) throw notFound()
    found.value = o.value
    return found
  }),
  deleteObject: vi.fn(async (o: { id: string }) => {
    if (!objects.delete(o.id)) throw notFound()
  }),
}
vi.mock("@workos-inc/authkit-nextjs", () => ({ getWorkOS: () => ({ vault }) }))

const { forgetLogin, loadLogin, saveLogin, savedLoginInfo } = await import("./saved-login.js")
const { saveSession } = await import("./session-store.js")

const ORG = "org_01TEST"
const PORTAL = "styreportalen"
const STATE = { cookies: [], origins: [] }

describe.skipIf(!hasTestDb)("saved portal login", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    await resetDb()
    objects.clear()
    vi.clearAllMocks()
    await saveSession(ORG, PORTAL, STATE)
  })

  it("loads nothing and asks Vault nothing when no login is saved", async () => {
    expect(await loadLogin(ORG, PORTAL)).toBeNull()
    expect(await savedLoginInfo(ORG, PORTAL)).toBeNull()
    expect(vault.readObjectByName).not.toHaveBeenCalled()
  })

  it("saves the login in Vault under the org's key and marks the session row", async () => {
    await saveLogin(ORG, PORTAL, { email: "d@example.no", password: "hemmelig" })

    expect(vault.createObject).toHaveBeenCalledWith({
      name: `styreportalen-login-${ORG}`,
      value: JSON.stringify({ email: "d@example.no", password: "hemmelig" }),
      context: { organization_id: ORG },
    })
    expect((await savedLoginInfo(ORG, PORTAL))?.email).toBe("d@example.no")
    expect(await loadLogin(ORG, PORTAL)).toEqual({ email: "d@example.no", password: "hemmelig" })
  })

  it("replaces a saved login instead of making a second object", async () => {
    await saveLogin(ORG, PORTAL, { email: "d@example.no", password: "gammelt" })
    await saveLogin(ORG, PORTAL, { email: "d@example.no", password: "nytt" })

    expect(objects.size).toBe(1)
    expect(vault.updateObject).toHaveBeenCalledTimes(1)
    expect((await loadLogin(ORG, PORTAL))?.password).toBe("nytt")
  })

  it("forgets the login in Vault and on the session row, and keeps the session", async () => {
    await saveLogin(ORG, PORTAL, { email: "d@example.no", password: "hemmelig" })
    await forgetLogin(ORG, PORTAL)

    expect(objects.size).toBe(0)
    expect(await savedLoginInfo(ORG, PORTAL)).toBeNull()
    expect(await loadLogin(ORG, PORTAL)).toBeNull()
    const { loadSession } = await import("./session-store.js")
    expect(await loadSession(ORG, PORTAL)).not.toBeNull()
  })

  it("forgets quietly when nothing is saved", async () => {
    await expect(forgetLogin(ORG, PORTAL)).resolves.toBeUndefined()
  })

  it("loads null when the object is gone from Vault but the row still marks it", async () => {
    await saveLogin(ORG, PORTAL, { email: "d@example.no", password: "hemmelig" })
    objects.clear()
    expect(await loadLogin(ORG, PORTAL)).toBeNull()
  })

  it("does not swallow other Vault errors", async () => {
    await saveLogin(ORG, PORTAL, { email: "d@example.no", password: "hemmelig" })
    vault.readObjectByName.mockRejectedValueOnce(Object.assign(new Error("Forbidden"), { status: 403 }))
    await expect(loadLogin(ORG, PORTAL)).rejects.toThrow("Forbidden")
  })
})
