/**
 * What an uploaded file really is, read from its first bytes.
 *
 * Printers upload under names like `scan_0001.tmp` or with no extension and
 * rename afterwards, so the name cannot be trusted. A file that is none of
 * these (a printer's connection-test file, an empty file) is not a scan.
 */
export interface SniffedType {
  mimeType: string
  extension: string
}

const SIGNATURES: Array<{ bytes: number[]; offset?: number; type: SniffedType }> = [
  { bytes: [0x25, 0x50, 0x44, 0x46], type: { mimeType: "application/pdf", extension: "pdf" } },
  { bytes: [0x89, 0x50, 0x4e, 0x47], type: { mimeType: "image/png", extension: "png" } },
  { bytes: [0xff, 0xd8, 0xff], type: { mimeType: "image/jpeg", extension: "jpg" } },
  { bytes: [0x49, 0x49, 0x2a, 0x00], type: { mimeType: "image/tiff", extension: "tif" } },
  { bytes: [0x4d, 0x4d, 0x00, 0x2a], type: { mimeType: "image/tiff", extension: "tif" } },
  { bytes: [0x42, 0x4d], type: { mimeType: "image/bmp", extension: "bmp" } },
  { bytes: [0x57, 0x45, 0x42, 0x50], offset: 8, type: { mimeType: "image/webp", extension: "webp" } },
]

/** Bytes needed to recognise every supported type. */
export const SNIFF_BYTES = 12

export function sniffType(head: Buffer): SniffedType | null {
  for (const signature of SIGNATURES) {
    const offset = signature.offset ?? 0
    if (head.length < offset + signature.bytes.length) continue
    if (signature.bytes.every((byte, i) => head[offset + i] === byte)) return signature.type
  }
  return null
}

/** The name sent to the app: the uploaded base name, with the real extension
 *  added when the name doesn't already carry it. */
export function uploadName(path: string, type: SniffedType): string {
  const base = path.split("/").filter(Boolean).pop() || "skanning"
  const ext = base.includes(".") ? base.split(".").pop()?.toLowerCase() : undefined
  const same = ext === type.extension || (type.extension === "jpg" && ext === "jpeg") || (type.extension === "tif" && ext === "tiff")
  return same ? base : `${base}.${type.extension}`
}
