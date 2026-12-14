import { beforeAll, describe, expect, it } from "vitest"
import { pageImageLinks, previewLinkById } from "./page-image-links"
import { fileImageUrl, pageImageSrc } from "./file-image"

const BASE = "https://bucket.s3.eu-north-1.amazonaws.com/prod"
const addr = (kind: string, id = "p1", ext = "webp") => `${BASE}/${kind}/${id}.${ext}`

// Presigning is local work, so fake credentials are enough.
beforeAll(() => {
  process.env.S3_BUCKET = "bucket"
  process.env.S3_REGION = "eu-north-1"
  process.env.BLOB_PATH_PREFIX = "prod"
  process.env.AWS_ACCESS_KEY_ID = "AKIDEXAMPLE"
  process.env.AWS_SECRET_ACCESS_KEY = "secret"
})

const pathOf = (link: string | undefined) => (link ? new URL(link).pathname : undefined)

describe("pageImageLinks", () => {
  it("signs each kind a cleaned page shows, with the version", async () => {
    const links = await pageImageLinks(
      {
        previewBlobUrl: addr("preview"),
        displayBlobUrl: addr("display"),
        cleanedBlobUrl: addr("cleaned", "p1", "png"),
        rawBlobUrl: addr("raw", "p1", "png"),
      },
      42,
    )
    expect(pathOf(links?.preview)).toBe("/prod/preview/p1.webp")
    expect(pathOf(links?.display)).toBe("/prod/display/p1.webp")
    expect(pathOf(links?.cleaned)).toBe("/prod/cleaned/p1.png")
    // A cleaned page never shows its raw scan, like the image route.
    expect(pathOf(links?.raw)).toBe("/prod/cleaned/p1.png")
    expect(new URL(links?.preview ?? "").searchParams.get("v")).toBe("42")
    expect(new URL(links?.preview ?? "").searchParams.get("X-Amz-Signature")).toBeTruthy()
  })

  it("shows the cleaned page in the display place until the page has a display image", async () => {
    const links = await pageImageLinks(
      { previewBlobUrl: addr("preview"), displayBlobUrl: null, cleanedBlobUrl: addr("cleaned", "p1", "png") },
      1,
    )
    expect(pathOf(links?.display)).toBe("/prod/cleaned/p1.png")
  })

  it("signs the raw scan of a page that is not cleaned yet", async () => {
    const links = await pageImageLinks({ rawBlobUrl: addr("raw", "p1", "png") }, null)
    expect(pathOf(links?.raw)).toBe("/prod/raw/p1.png")
    expect(links?.preview).toBeUndefined()
  })

  it("leaves out an address that is not in the bucket instead of failing the page", async () => {
    const links = await pageImageLinks({ previewBlobUrl: addr("preview"), rawBlobUrl: "blob://raw" }, 1)
    expect(pathOf(links?.preview)).toBe("/prod/preview/p1.webp")
    expect(links?.raw).toBeUndefined()
  })

  it("has no links for local storage, so the browser uses the image route", async () => {
    expect(await pageImageLinks({ cleanedBlobUrl: "local:///cleaned/p1.png" }, 1)).toBeUndefined()
    expect(await pageImageLinks({}, 1)).toBeUndefined()
  })
})

describe("previewLinkById", () => {
  it("signs a cover's preview from its id alone", async () => {
    expect(pathOf(await previewLinkById("c9", 5, "remote"))).toBe("/prod/preview/c9.webp")
    expect(await previewLinkById(null, 5, "remote")).toBeUndefined()
  })
})

describe("pageImageSrc", () => {
  it("uses the signed link when the page has one, the image route otherwise", () => {
    const page = { id: "p1", updatedAt: 7, images: { preview: "https://signed/preview" } }
    expect(pageImageSrc(page, "preview")).toBe("https://signed/preview")
    expect(pageImageSrc(page, "cleaned")).toBe(fileImageUrl("p1", "cleaned", 7))
    expect(pageImageSrc({ id: "p2" }, "display")).toBe("/api/files/p2/image?variant=display")
  })
})
