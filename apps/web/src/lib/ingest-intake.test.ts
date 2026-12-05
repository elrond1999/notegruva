import { describe, it, expect } from "vitest"
import { classifyUpload } from "./ingest-intake.js"

describe("classifyUpload", () => {
  it("recognizes a PDF by type or by extension", () => {
    expect(classifyUpload("scan.pdf", "application/pdf")).toBe("pdf")
    expect(classifyUpload("scan.PDF", null)).toBe("pdf")
  })

  it("recognizes images by type", () => {
    expect(classifyUpload("side1.png", "image/png")).toBe("image")
    expect(classifyUpload("side1.jpg", "image/jpeg")).toBe("image")
  })

  it("falls back to the extension when the sender declares octet-stream", () => {
    // Scanners and mail clients routinely send this for real attachments.
    expect(classifyUpload("scan0001.pdf", "application/octet-stream")).toBe("pdf")
    expect(classifyUpload("scan0001.tif", "application/octet-stream")).toBe("image")
  })

  it("rejects formats the pipeline cannot read", () => {
    expect(classifyUpload("notes.docx", "application/vnd.openxmlformats")).toBe("unsupported")
    expect(classifyUpload("photo.heic", "image/heic")).toBe("unsupported")
    expect(classifyUpload("noextension", null)).toBe("unsupported")
  })
})
