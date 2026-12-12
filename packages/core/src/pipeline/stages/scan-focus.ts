import sharp from "sharp"

/**
 * Staff lines have strong vertical intensity changes. At a fixed page width,
 * weight each step by its strength so white margins and sparse parts have
 * little influence. Skip the header, footer and outer edges (stamps, shadows).
 * Only penalise severe blur: Wonka's blurred horn measured 22, the clear copy
 * 146, and percussion 117. This is a ranking hint, never a duplicate test.
 */
export async function hasSoftStaffLines(buffer: Buffer): Promise<boolean> {
  const { data, info: { width, height } } = await sharp(buffer)
    .resize(1200, 1800, { fit: "inside" }).removeAlpha().greyscale().raw()
    .toBuffer({ resolveWithObject: true })
  let total = 0
  let squared = 0
  const margin = Math.floor(width / 10)
  for (let y = Math.max(1, Math.floor(height * 0.2)); y < height * 0.87; y++) {
    for (let x = margin; x < width - margin; x++) {
      const i = y * width + x
      const step = data[i] - data[i - width]
      total += Math.abs(step)
      squared += step * step
    }
  }
  return total > width * height && squared / total < 65
}
