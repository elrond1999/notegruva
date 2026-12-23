/**
 * Which pages of a set lost their header on the way in? Reads the top of each
 * page's source scan with local OCR and lists the pages whose stored text
 * lacks those words. Read-only; prints OCR text, never an image, and no page
 * leaves this machine.
 *
 *   cd apps/web
 *   npx tsx --env-file=.env.local ../../.claude/skills/diagnose/source-tops.mts <noteSetId> [<noteSetId> ...]
 *
 * It does not trust `clean_analysis.crop`, so it also works for a page that was
 * read again ("OCR + Analyse" reads the cut image and stores a new crop measured
 * in it), which `pnpm ops restore-cut-headers` can not judge. 3 to 5 s a page:
 * run a few sets side by side, not all of them in one process.
 *
 * PART = a lost word is a part name; text = no word of the top is in the stored
 * text. Handwriting and a page that lies sideways can give noise as "text".
 */
import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const web = join(here, "../../../apps/web")
const root = join(here, "../../..")
const { db } = await import(join(web, "src/db/index.ts"))
const { getStorage } = await import(join(web, "src/lib/storage/index.ts"))
const { openPdfDocument, extractPageImage } = await import(join(web, "src/lib/pdf-split.ts"))
const { findCutHeader } = await import(join(root, "packages/core/src/clean/index.ts"))
const { detectWithPaddle } = await import(join(root, "packages/ocr/src/index.ts"))
const { sql } = createRequire(join(web, "package.json"))("drizzle-orm") as typeof import("drizzle-orm")
const sharp = createRequire(join(root, "packages/image/package.json"))("sharp") as typeof import("sharp")

const ids = process.argv.slice(2)
if (ids.length === 0 || ids.some((id) => !/^[A-Za-z0-9_-]{6,40}$/.test(id))) {
  console.error("usage: source-tops.mts <noteSetId> [<noteSetId> ...]")
  process.exit(2)
}

interface Page {
  id: string
  title: string | null
  so: string
  source: string
  page: number
  mode: "remote" | "local"
  wide: boolean | null
  text: string | null
}
const pages = (
  await db.execute(sql`
    select f.id, n.title, f.sort_order::text so, f.source_id source, f.source_page_number page, n.storage_mode mode,
           (f.clean_analysis->'crop'->>'width')::numeric > (f.clean_analysis->'crop'->>'height')::numeric wide,
           (select string_agg(l->>'text', ' ') from jsonb_array_elements(sr.result->'rawLines') l) text
    from files f join note_sets n on n.id = f.note_set_id
    left join stage_runs sr on sr.file_id = f.id and sr.stage = 'extract'
    where f.note_set_id in (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})
      and f.source_id is not null and f.source_page_number is not null
      and f.duplicate_of_id is null and f.ignored_at is null
    order by f.source_id, f.source_page_number`)
).rows as Page[]

const PART =
  /flute|oboe|clarinet|sax|horn|cornet|trumpet|trombone|baritone|euphonium|tuba|bass|percussion|drum|timpani|mallet|bells|xylophone|part|score|conductor|solo|piccolo|fløyte|klarinett|kornett/
const wordsOf = (text: string) => text.toLowerCase().match(/[a-zæøåéü]{4,}/g) ?? []
/** Shared letter pairs, 0 to 1: OCR reads one word a little differently twice. */
function alike(a: string, b: string): number {
  const pairs = (word: string) => Array.from({ length: word.length - 1 }, (_, i) => word.slice(i, i + 2))
  const rest = pairs(b)
  let shared = 0
  for (const pair of pairs(a)) {
    const at = rest.indexOf(pair)
    if (at < 0) continue
    rest.splice(at, 1)
    shared++
  }
  return (2 * shared) / (a.length + b.length - 2)
}

/** The words in the top 110 rows (of a page 800 px wide) of the page's print. */
async function topWords(image: Buffer, turn: number): Promise<string[]> {
  const page = turn === 0 ? image : await sharp(image).rotate(turn).png({ compressionLevel: 1 }).toBuffer()
  const { width = 0, height = 0 } = await sharp(page).metadata()
  const k = width / Math.min(800, width)
  // A crop no page reaches: what comes back is where the print starts today.
  const found = await findCutHeader(page, { left: 0, top: 100_000, width: 1, height: 1 })
  if (!found) return []
  const left = Math.round(found.crop.left * k)
  const top = Math.max(0, Math.round((found.from - 6) * k))
  const strip = await sharp(page)
    .extract({
      left,
      top,
      width: Math.min(width - left, Math.round(found.crop.width * k)),
      height: Math.min(height - top, Math.round(110 * k)),
    })
    .flatten({ background: "#ffffff" })
    .extend({ top: 60, bottom: 60, left: 40, right: 40, background: "#ffffff" })
    .png()
    .toBuffer()
  const lines = (await detectWithPaddle(strip)) as { text: string }[]
  return wordsOf(lines.map((line) => line.text).join(" "))
}

let lost = 0
let unread = 0
for (const source of new Set(pages.map((p) => p.source))) {
  const ofSource = pages.filter((p) => p.source === source)
  const pdf = await openPdfDocument(await getStorage(ofSource[0].mode).read(source, "source", 120_000))
  for (const page of ofSource) {
    try {
      const { image } = await extractPageImage(pdf, page.page)
      const { width = 0, height = 0 } = await sharp(image).metadata()
      const stored = wordsOf(page.text ?? "")
      const joined = stored.join("")
      const known = (word: string) => joined.includes(word) || stored.some((other) => alike(word, other) >= 0.7)
      // Which way up the page was scanned is not stored after a second read:
      // the right way is the one with known words, or with a part name.
      const sideways = page.wide !== null && width > height !== page.wide
      let best: { score: number; turn: number; lost: string[]; kept: number } | null = null
      for (const turn of sideways ? [90, 270] : [0, 180]) {
        const words = await topWords(image, turn)
        const missing = words.filter((word) => !known(word))
        const kept = words.length - missing.length
        const score = kept * 200 + words.filter((word) => PART.test(word)).length * 300 + words.length
        if (!best || score > best.score) best = { score, turn, lost: missing, kept }
      }
      if (!best) continue
      const part = best.lost.some((word) => PART.test(word))
      if (!part && (best.kept > 0 || best.lost.length < 2)) continue
      lost++
      console.log(part ? "PART" : "text", page.id, `#${page.so}`, page.title ?? "-", `turn ${best.turn}`, "|", best.lost.slice(0, 10).join(" "))
    } catch (error) {
      unread++
      console.log("not read", page.id, error instanceof Error ? error.message : String(error))
    }
  }
  await pdf.destroy()
}
console.log(`${pages.length} pages, ${lost} with a top the stored text lacks, ${unread} not read`)
process.exit(0)
