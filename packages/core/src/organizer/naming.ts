import { SOLO_VOICE } from "@notegruva/parser"
import type { PageFiling } from "../types.js"
import path from "node:path"

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
}

export function buildTargetPath(
  libraryDir: string,
  filing: PageFiling,
  ext: string = ".png"
): string {
  const { title, arranger, instrument, key, voice } = filing
  const songSlug = slugify(title)
  const arrangerSlug = slugify(arranger)
  const instrumentSlug = slugify(instrument)
  const keySlug = slugify(key)

  const folderName = arrangerSlug
    ? `${songSlug}--arr-${arrangerSlug}`
    : songSlug

  const voiceSlug = voice === SOLO_VOICE ? "solo" : String(voice)
  const fileParts = [instrumentSlug, keySlug, voiceSlug].filter(Boolean)
  const fileName = `${fileParts.join("-")}${ext}`

  return path.join(libraryDir, folderName, fileName)
}
