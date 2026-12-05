/**
 * Generate reference template images for clef and accidental detection.
 * Run once: npx tsx packages/core/src/ocr/generate-templates.ts
 *
 * Uses SVG renderings of standard musical symbols (simplified but distinctive shapes)
 * sized to match typical staff-system proportions at 800px analysis width.
 */
import sharp from "sharp"
import { writeFile, mkdir } from "node:fs/promises"
import path from "node:path"

const TEMPLATES_DIR = path.resolve(import.meta.dirname, "templates")

interface TemplateDef {
  name: string
  width: number
  height: number
  svg: string
}

// Treble clef (G-clef): vertical stem with upper teardrop loop, S-curve body,
// and bottom curl. Sized ~30x70 to capture the full vertical extent.
const trebleClef: TemplateDef = {
  name: "treble-clef",
  width: 30,
  height: 70,
  svg: `<svg xmlns="http://www.w3.org/2000/svg" width="30" height="70" viewBox="0 0 30 70">
    <!-- Vertical stem -->
    <line x1="15" y1="3" x2="15" y2="63" stroke="black" stroke-width="2"/>
    <!-- Upper teardrop loop (closed, angled) -->
    <path d="M15 3 C20 3 25 8 24 14 C23 20 17 18 15 14 C13 10 14 5 15 3 Z"
          fill="black"/>
    <!-- S-curve body: upper bowl curving left, lower bowl curving right -->
    <path d="M15 14 C6 18 3 26 7 32 C10 37 15 38 15 38
             C15 38 20 39 23 44 C27 50 22 58 15 58"
          fill="none" stroke="black" stroke-width="3"/>
    <!-- Lower curl -->
    <path d="M15 58 C8 58 5 53 7 49 C9 45 14 46 15 49 C16 52 13 55 10 54"
          fill="none" stroke="black" stroke-width="2.5"/>
    <!-- Bottom ball -->
    <circle cx="10" cy="64" r="3" fill="black"/>
  </svg>`,
}

// Bass clef (F-clef): thick filled reversed-C curve with dot on top-left and two dots on right
const bassClef: TemplateDef = {
  name: "bass-clef",
  width: 40,
  height: 44,
  svg: `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="44" viewBox="0 0 40 44">
    <circle cx="11" cy="5" r="4" fill="black"/>
    <path d="M11 9 C22 9 30 12 30 20 C30 30 20 36 6 40 C4 40.5 2 39 3 37 C14 34 24 28 24 20 C24 14 18 11 11 13 C6 14.5 3 18 3 22 C3 25 5 27 8 27 C11 27 13 25 13 22 C13 20 11 18 9 18" fill="black"/>
    <circle cx="34" cy="14" r="3" fill="black"/>
    <circle cx="34" cy="24" r="3" fill="black"/>
  </svg>`,
}

// C-clef (covers both alto and tenor): bracket shape with two curved lobes
const cClef: TemplateDef = {
  name: "c-clef",
  width: 24,
  height: 48,
  svg: `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="48" viewBox="0 0 24 48">
    <rect x="1" y="2" width="3" height="44" fill="black"/>
    <rect x="6" y="2" width="2" height="44" fill="black"/>
    <path d="M10 2 C22 8 22 20 10 24 C22 28 22 40 10 46" fill="none" stroke="black" stroke-width="2.5"/>
  </svg>`,
}

// Percussion clef: two very thick vertical parallel bars with clear gap.
// Bars must be much wider than barlines or staff lines to avoid false positives.
const percussionClef: TemplateDef = {
  name: "percussion-clef",
  width: 28,
  height: 40,
  svg: `<svg xmlns="http://www.w3.org/2000/svg" width="28" height="40" viewBox="0 0 28 40">
    <rect x="2" y="2" width="8" height="36" fill="black"/>
    <rect x="18" y="2" width="8" height="36" fill="black"/>
  </svg>`,
}

// Sharp sign: # shape
const sharpSign: TemplateDef = {
  name: "sharp-sign",
  width: 14,
  height: 24,
  svg: `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="24" viewBox="0 0 14 24">
    <line x1="4" y1="1" x2="4" y2="23" stroke="black" stroke-width="1.5"/>
    <line x1="10" y1="1" x2="10" y2="23" stroke="black" stroke-width="1.5"/>
    <line x1="1" y1="8" x2="13" y2="6" stroke="black" stroke-width="2.5"/>
    <line x1="1" y1="18" x2="13" y2="16" stroke="black" stroke-width="2.5"/>
  </svg>`,
}

// Flat sign: b shape
const flatSign: TemplateDef = {
  name: "flat-sign",
  width: 12,
  height: 24,
  svg: `<svg xmlns="http://www.w3.org/2000/svg" width="12" height="24" viewBox="0 0 12 24">
    <line x1="2" y1="1" x2="2" y2="22" stroke="black" stroke-width="2"/>
    <path d="M2 12 C8 12 10 15 10 17 C10 19 8 21 2 22" fill="none" stroke="black" stroke-width="2"/>
  </svg>`,
}

const templates: TemplateDef[] = [trebleClef, bassClef, cClef, percussionClef, sharpSign, flatSign]

async function main() {
  await mkdir(TEMPLATES_DIR, { recursive: true })

  for (const tmpl of templates) {
    const buffer = await sharp(Buffer.from(tmpl.svg))
      .flatten({ background: { r: 255, g: 255, b: 255 } })
      .grayscale()
      .png()
      .toBuffer()

    const outPath = path.join(TEMPLATES_DIR, `${tmpl.name}.png`)
    await writeFile(outPath, buffer)
    console.log(`Generated ${tmpl.name}.png (${tmpl.width}x${tmpl.height})`)
  }
}

main().catch(console.error)
