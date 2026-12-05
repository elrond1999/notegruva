/**
 * The mark that says an image may be shown to an AI model.
 *
 * `.claude/hooks/sheet-image-gate.sh` lets an agent open an image only when
 * the file holds this text. `maskSheetImage` is what writes it for a page.
 * The hook and `.claude/hooks/mark-image.mjs` spell the same text: change all
 * three together.
 */
export const IMAGE_OK_MARK = "notegruva:image-ok:"

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

function crc32(bytes: Buffer): number {
  let c = 0xffffffff
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/**
 * Add the mark to a PNG as a text chunk, right after the header chunk.
 * `kind` says what the image is ("masked", "text-only").
 */
export function stampPng(png: Buffer, kind: string): Buffer {
  if (png.length < 33 || !png.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error("stampPng: not a PNG")
  }
  const typeAndData = Buffer.concat([
    Buffer.from("tEXt", "latin1"),
    Buffer.from("notegruva\0", "latin1"),
    Buffer.from(`${IMAGE_OK_MARK}${kind}`, "latin1"),
  ])
  const length = Buffer.alloc(4)
  length.writeUInt32BE(typeAndData.length - 4)
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(typeAndData))
  // The header chunk (IHDR) is always first and always 25 bytes long.
  const afterHeader = 8 + 25
  return Buffer.concat([png.subarray(0, afterHeader), length, typeAndData, crc, png.subarray(afterHeader)])
}

/** Does the file hold the mark? */
export function hasImageOkMark(file: Buffer): boolean {
  return file.includes(IMAGE_OK_MARK, 0, "latin1")
}
