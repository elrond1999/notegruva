/**
 * `ImageOps` — a provider interface for the handful of raster operations the
 * codebase actually needs, hiding `sharp` behind a swappable seam. The default
 * implementation (`SharpImageOps`) is registered automatically; `registerImageOps`
 * lets a test or an alternate backend swap it out. Mirrors the factory + module
 * registry pattern used by the OCR and VLM packages and the web app's storage.
 *
 * All operations take and return in-memory buffers (no temp files), matching the
 * project's buffer-only image-processing style.
 */
import sharp from "sharp"

export interface ImageMetadata {
  width: number
  height: number
}

export interface RawImage {
  /** Single-channel grayscale pixels, row-major. */
  data: Uint8Array
  width: number
  height: number
}

export interface RgbRawImage {
  /** Interleaved pixels with `channels` samples each, row-major. */
  data: Uint8Array
  width: number
  height: number
  channels: number
}

export interface ResizeOptions {
  width?: number
  height?: number
  /** Matches sharp's fit modes. Defaults to sharp's own default ("cover"). */
  fit?: "inside" | "fill" | "cover" | "outside" | "contain"
  withoutEnlargement?: boolean
  /** Apply a mild sharpen after resizing — counteracts the softening a big
   *  downscale inflicts on thin strokes (small glyphs stay legible). */
  sharpen?: boolean
}

export interface ExtractRegion {
  left: number
  top: number
  width: number
  height: number
}

export interface CompositeOverlay {
  input: Buffer
  top: number
  left: number
}

export interface ImageOps {
  /** Intrinsic pixel dimensions (0 when unknown). */
  metadata(buf: Buffer): Promise<ImageMetadata>
  /** Resize and re-encode to PNG (lossless, so chained ops stay bit-stable). */
  resize(buf: Buffer, opts: ResizeOptions): Promise<Buffer>
  /** Crop a rectangular region and re-encode to PNG. */
  extract(buf: Buffer, region: ExtractRegion): Promise<Buffer>
  /** Rotate by an arbitrary angle, filling exposed corners with white. PNG out. */
  rotate(buf: Buffer, deg: number): Promise<Buffer>
  /**
   * Resize (fit "fill", only when both w & h given), grayscale, and return raw
   * single-channel pixels. Resize-then-grayscale ordering matches the existing
   * `sharp(...).resize(w,h).grayscale().raw()` call sites exactly.
   */
  grayscaleRaw(buf: Buffer, w?: number, h?: number): Promise<RawImage>
  /** Encode raw single-channel pixels back to PNG — the inverse of
   *  `grayscaleRaw`, for handing pixel-domain edits to encoders/OCR. */
  fromGrayRaw(raw: RawImage): Promise<Buffer>
  /**
   * Resize (fit "fill", only when both w & h given), drop alpha, and return raw
   * interleaved color pixels with the channel count. Used by saturation-based
   * analysis that needs the original RGB, not a grayscale projection.
   */
  rgbRaw(buf: Buffer, w?: number, h?: number): Promise<RgbRawImage>
  toPng(buf: Buffer): Promise<Buffer>
  toJpeg(buf: Buffer, quality: number): Promise<Buffer>
  /** Resize to `width` (without enlargement) and encode WebP at quality 80. */
  /** Resized to at most `width` wide (never enlarged), WebP at `quality` (default 80). */
  toWebp(buf: Buffer, width: number, quality?: number): Promise<Buffer>
  stats(buf: Buffer): Promise<{ stdev: number }>
  /** Composite overlays onto the base image and encode PNG. */
  composite(buf: Buffer, overlays: CompositeOverlay[]): Promise<Buffer>
}

/** Default `ImageOps` backed by sharp (libvips). */
export const SharpImageOps: ImageOps = {
  async metadata(buf) {
    const meta = await sharp(buf).metadata()
    return { width: meta.width ?? 0, height: meta.height ?? 0 }
  },

  async resize(buf, opts) {
    const { sharpen, ...resizeOpts } = opts
    let pipeline = sharp(buf).resize(resizeOpts)
    if (sharpen) pipeline = pipeline.sharpen()
    return pipeline.png().toBuffer()
  },

  async extract(buf, region) {
    return sharp(buf).extract(region).png().toBuffer()
  },

  async rotate(buf, deg) {
    return sharp(buf).rotate(deg, { background: "#ffffff" }).png().toBuffer()
  },

  async grayscaleRaw(buf, w, h) {
    let pipeline = sharp(buf)
    if (w !== undefined && h !== undefined) {
      pipeline = pipeline.resize(w, h, { fit: "fill" })
    }
    const { data, info } = await pipeline
      .grayscale()
      .raw()
      .toBuffer({ resolveWithObject: true })
    return {
      data: new Uint8Array(data.buffer, data.byteOffset, data.length),
      width: info.width,
      height: info.height,
    }
  },

  async fromGrayRaw(raw) {
    return sharp(Buffer.from(raw.data.buffer, raw.data.byteOffset, raw.data.length), {
      raw: { width: raw.width, height: raw.height, channels: 1 },
    })
      .png()
      .toBuffer()
  },

  async rgbRaw(buf, w, h) {
    let pipeline = sharp(buf)
    if (w !== undefined && h !== undefined) {
      pipeline = pipeline.resize(w, h, { fit: "fill" })
    }
    const { data, info } = await pipeline
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true })
    return {
      data: new Uint8Array(data.buffer, data.byteOffset, data.length),
      width: info.width,
      height: info.height,
      channels: info.channels,
    }
  },

  async toPng(buf) {
    return sharp(buf).png().toBuffer()
  },

  async toJpeg(buf, quality) {
    return sharp(buf).jpeg({ quality }).toBuffer()
  },

  async toWebp(buf, width, quality = 80) {
    return sharp(buf)
      .resize({ width, withoutEnlargement: true })
      .webp({ quality })
      .toBuffer()
  },

  async stats(buf) {
    const stats = await sharp(buf).stats()
    // Mean of per-channel standard deviations — matches sharp's `channels[].stdev`.
    const stdev =
      stats.channels.reduce((sum, c) => sum + c.stdev, 0) /
      Math.max(1, stats.channels.length)
    return { stdev }
  },

  async composite(buf, overlays) {
    return sharp(buf).composite(overlays).png().toBuffer()
  },
}

let activeImageOps: ImageOps = SharpImageOps

/** The currently registered `ImageOps` (defaults to `SharpImageOps`). */
export function getImageOps(): ImageOps {
  return activeImageOps
}

/** Swap the active `ImageOps` implementation (tests, alternate backends). */
export function registerImageOps(ops: ImageOps): void {
  activeImageOps = ops
}
