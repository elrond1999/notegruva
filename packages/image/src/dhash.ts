import { getImageOps } from "./ops.js"

/** Hamming distance threshold — ≤ 5 means "quite identical". */
export const DHASH_THRESHOLD = 5

/**
 * Compute a 64-bit difference hash (dHash) for an image.
 * Resize to 9×8 grayscale, compare each pixel to its right neighbor.
 * Pre-downscales large images to 256px to avoid sharp grinding on
 * full-resolution scanned pages (3000×4000+).
 */
export async function computeDHash(buffer: Buffer): Promise<bigint> {
  const ops = getImageOps()
  // Pre-downscale to ≤256px (a perf step) then to the 9×8 hash grid, grayscaled.
  const small = await ops.resize(buffer, {
    width: 256,
    height: 256,
    fit: "inside",
    withoutEnlargement: true,
  })
  const { data } = await ops.grayscaleRaw(small, 9, 8)

  let hash = 0n
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const idx = row * 9 + col
      if (data[idx] < data[idx + 1]) {
        hash |= 1n << BigInt(row * 8 + col)
      }
    }
  }

  return hash
}

/** Count the number of differing bits between two dHash values. */
export function hammingDistance(a: bigint, b: bigint): number {
  let xor = a ^ b
  let count = 0
  while (xor > 0n) {
    count += Number(xor & 1n)
    xor >>= 1n
  }
  return count
}
