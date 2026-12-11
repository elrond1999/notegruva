import { Readable } from "node:stream"
import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3"
import { afterEach, describe, expect, it, vi } from "vitest"
import { S3BlobStorage } from "./s3-provider"

const { send } = vi.hoisted(() => ({ send: vi.fn() }))
vi.mock("@aws-sdk/client-s3", async (importOriginal) => ({
  ...await importOriginal<typeof import("@aws-sdk/client-s3")>(),
  S3Client: class { send = send },
}))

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

describe("private staging blob storage", () => {
  afterEach(() => {
    send.mockReset()
    vi.unstubAllEnvs()
  })

  it("keeps local references and serves the matching private object", async () => {
    vi.stubEnv("BLOB_PATH_PREFIX", "library")
    const body = Buffer.from("synthetic test image")
    send.mockResolvedValueOnce({})
      .mockResolvedValueOnce({
        Body: { transformToWebStream: () => Readable.toWeb(Readable.from([body])) },
        ContentType: "image/png",
        ContentLength: body.length,
      })

    const storage = new S3BlobStorage("test-bucket")
    const url = await storage.upload("page-1", "cleaned", body)
    expect(url).toBe("local:///cleaned/page-1.png")

    const res = await storage.serve(url)
    expect(res.status).toBe(200)
    expect(res.headers.get("Content-Type")).toBe("image/png")
    expect(await res.text()).toBe(body.toString())
    expect(send.mock.calls.map(([command]) => command)).toEqual([
      expect.objectContaining<Partial<PutObjectCommand>>({ input: expect.objectContaining({
        Bucket: "test-bucket", Key: "library/cleaned/page-1.png", Body: body,
      }) }),
      expect.objectContaining<Partial<GetObjectCommand>>({ input: expect.objectContaining({
        Bucket: "test-bucket", Key: "library/cleaned/page-1.png",
      }) }),
    ])
  })
})
