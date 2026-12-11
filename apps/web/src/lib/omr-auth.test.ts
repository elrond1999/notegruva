import { afterEach, describe, expect, it } from "vitest"
import { omrConfigured, rejectUnlessOmr } from "@/lib/omr-auth"

const request = (authorization?: string) =>
  new Request("http://app.test/api/omr/claim", { method: "POST", headers: authorization ? { authorization } : {} })

afterEach(() => {
  delete process.env.OMR_SECRET
})

describe("the OMR service's secret", () => {
  it("answers 404 for everyone when no secret is set: the routes are not there", () => {
    expect(omrConfigured()).toBe(false)
    expect(rejectUnlessOmr(request())?.status).toBe(404)
    expect(rejectUnlessOmr(request("Bearer anything"))?.status).toBe(404)
    process.env.OMR_SECRET = "   "
    expect(omrConfigured()).toBe(false)
    expect(rejectUnlessOmr(request("Bearer    "))?.status).toBe(404)
  })

  it("lets the right bearer token through and refuses any other", () => {
    process.env.OMR_SECRET = "s3cret"
    expect(omrConfigured()).toBe(true)
    expect(rejectUnlessOmr(request("Bearer s3cret"))).toBeNull()
    expect(rejectUnlessOmr(request("bearer s3cret"))).toBeNull()
    for (const wrong of [undefined, "", "Bearer", "Bearer s3cre", "Bearer s3cret2", "Basic s3cret"]) {
      expect(rejectUnlessOmr(request(wrong))?.status).toBe(401)
    }
  })
})
