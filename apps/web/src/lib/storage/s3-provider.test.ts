import { describe, expect, it } from "vitest"
import { S3BlobStorage } from "./s3-provider"

const URL_ = "https://bucket.s3.eu-north-1.amazonaws.com/files/abc/cleaned.png"

describe("S3BlobStorage.serve", () => {
  const storage = new S3BlobStorage()

  it("redirects with a day-long private cache when the URL is versioned", async () => {
    const res = await storage.serve(URL_, "1730000000")
    expect(res.status).toBe(302)
    expect(res.headers.get("Location")).toBe(`${URL_}?v=1730000000`)
    expect(res.headers.get("Cache-Control")).toBe("private, max-age=86400")
  })

  it("caches an unversioned redirect only briefly", async () => {
    const res = await storage.serve(URL_)
    expect(res.headers.get("Location")).toBe(URL_)
    expect(res.headers.get("Cache-Control")).toBe("private, max-age=300")
  })
})
