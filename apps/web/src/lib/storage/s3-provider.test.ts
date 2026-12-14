import { beforeAll, describe, expect, it } from "vitest"
import { S3BlobStorage } from "./s3-provider"
import { signingWindow, SIGNING_WINDOW_MS, SIGNED_LINK_TTL_S } from "./signed-link"

const URL_ = "https://bucket.s3.eu-north-1.amazonaws.com/files/cleaned/abc.png"

// Presigning is local (an HMAC over the request), so fake credentials are
// enough; nothing here reaches AWS.
beforeAll(() => {
  process.env.S3_BUCKET = "bucket"
  process.env.S3_REGION = "eu-north-1"
  process.env.AWS_ACCESS_KEY_ID = "AKIDEXAMPLE"
  process.env.AWS_SECRET_ACCESS_KEY = "secret"
})

describe("signingWindow", () => {
  it("starts every link of a 12-hour window at the same moment", () => {
    const a = signingWindow(new Date("2026-12-14T00:00:01Z"))
    const b = signingWindow(new Date("2026-12-14T11:59:59Z"))
    expect(a.toISOString()).toBe("2026-12-14T00:00:00.000Z")
    expect(b).toEqual(a)
    expect(signingWindow(new Date("2026-12-14T12:00:00Z")).getTime()).toBe(a.getTime() + SIGNING_WINDOW_MS)
  })

  it("leaves a link at least half a day of life when handed out at the end of a window", () => {
    expect(SIGNED_LINK_TTL_S * 1000 - SIGNING_WINDOW_MS).toBeGreaterThanOrEqual(12 * 60 * 60 * 1000)
  })
})

describe("S3BlobStorage.signedUrl", () => {
  it("gives the same link for one object within a window, so the browser cache works", async () => {
    const storage = new S3BlobStorage()
    const a = await storage.signedUrl(URL_, "1", new Date("2026-12-14T01:00:00Z"))
    const b = await storage.signedUrl(URL_, "1", new Date("2026-12-14T09:00:00Z"))
    expect(a).toBe(b)
    const next = await storage.signedUrl(URL_, "1", new Date("2026-12-14T13:00:00Z"))
    expect(next).not.toBe(a)
  })

  it("signs the version in, so an edited page gets a new link", async () => {
    const storage = new S3BlobStorage()
    const at = new Date("2026-12-14T01:00:00Z")
    const a = new URL(await storage.signedUrl(URL_, "1", at))
    const b = new URL(await storage.signedUrl(URL_, "2", at))
    expect(a.searchParams.get("v")).toBe("1")
    expect(a.searchParams.get("X-Amz-Signature")).not.toBe(b.searchParams.get("X-Amz-Signature"))
    expect(a.pathname).toBe("/files/cleaned/abc.png")
    expect(a.searchParams.get("X-Amz-Expires")).toBe(String(SIGNED_LINK_TTL_S))
    expect(a.searchParams.get("response-cache-control")).toBe("private, max-age=86400")
  })

  it("refuses an address outside the bucket", async () => {
    await expect(new S3BlobStorage().signedUrl("https://example.com/x.png")).rejects.toThrow()
  })
})

describe("S3BlobStorage.serve", () => {
  it("redirects to a signed link, cached privately for half a day when versioned", async () => {
    const res = await new S3BlobStorage().serve(URL_, "1730000000")
    expect(res.status).toBe(302)
    const location = new URL(res.headers.get("Location") ?? "")
    expect(location.searchParams.get("v")).toBe("1730000000")
    expect(location.searchParams.get("X-Amz-Signature")).toBeTruthy()
    expect(res.headers.get("Cache-Control")).toBe("private, max-age=43200")
  })

  it("caches an unversioned redirect only briefly", async () => {
    const res = await new S3BlobStorage().serve(URL_)
    expect(new URL(res.headers.get("Location") ?? "").searchParams.has("v")).toBe(false)
    expect(res.headers.get("Cache-Control")).toBe("private, max-age=300")
  })
})
