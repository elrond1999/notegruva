// Made-up note sets with their OCR, and made-up member edits, for comparing two
// versions of the analysis (compare-phase2.sh). No real page, title or name.
//   DATABASE_URL=<local> node made-up-sets.mjs sets|marks <seed>
// `sets` fills an empty database; `marks` does what members do between two runs
// (verdicts, voices, categories, new scans), by the same rules as the app: a
// page in use with older versions is never ignored alone, and a page made a
// cover has no voice.
import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"
const require = createRequire(fileURLToPath(new URL("../../../apps/web/package.json", import.meta.url)))
const pg = require("pg")
const url = process.env.DATABASE_URL ?? ""
if (!URL.canParse(url) || new URL(url).hostname !== "127.0.0.1") throw new Error("DATABASE_URL must be on 127.0.0.1")
const c = new pg.Client({ connectionString: url })
await c.connect()
let s = Number(process.argv[3] ?? 1)
const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; let x = s; x ^= x >>> 15; x = Math.imul(x, 0x2c1b3c6d) >>> 0; x ^= x >>> 12; return (x >>> 0) / 2 ** 32 }
const int = (n) => Math.floor(rnd() * n)
const pick = (a) => a[int(a.length)]
const hash = () => Array.from({ length: 16 }, () => int(16).toString(16)).join("")
const flip = (h, bits) => { const b = [...h].map((x) => parseInt(x, 16)); const seen = new Set(); while (seen.size < bits) { const at = int(64); if (seen.has(at)) continue; seen.add(at); b[at >> 2] ^= 1 << (at & 3) } return b.map((x) => x.toString(16)).join("") }
const WORDS = "mf cresc dolce marcato sempre poco rit a tempo pizz arco solo tutti legato staccato espressivo rubato vivo lento".split(" ")
const words = (n) => Array.from({ length: n }, () => pick(WORDS)).join(" ")
const PARTS = ["Flute", "Oboe", "Bb Clarinet 1", "Bb Clarinet 2", "Bb Clarinet 3", "Alto Saxophone 1", "Alto Saxophone 2", "Tenor Saxophone", "Bb Trumpet 1", "Bb Trumpet 2", "F Horn 1", "F Horn 2", "Trombone 1", "Trombone 2", "Tuba", "Percussion 1", "Percussion 2", "Timpani", "Bassoon", "Euphonium"]
const TITLES = ["River Song", "March of the Lamps", "Evening Air", "Winter Suite", "The Tin Bridge", "Harbour Light"]
const T0 = Date.parse("2026-10-01T10:00:00Z")
async function page(set, id, sort, at, lines, h, extra = {}) {
  const row = { id, note_set_id: set, original_name: `${id}.png`, mime_type: "image/png", file_size: 1000, status: "done", sort_order: sort, raw_blob_url: `raw/${id}`, cleaned_blob_url: `clean/${id}`, clean_analysis: JSON.stringify({ isBlank: extra.blank === true }), created_at: new Date(at), updated_at: new Date(at) }
  if (extra.cut) row.scan_cut = JSON.stringify(extra.cut)
  const k = Object.keys(row)
  await c.query(`insert into files (${k.join(",")}) values (${k.map((_, i) => `$${i + 1}`).join(",")})`, Object.values(row))
  const ocr = lines.map((text, i) => ({ text, centerY: 40 + i * 50, height: 12 }))
  await c.query("insert into stage_runs (id, stage, file_id, note_set_id, status, result, created_at, updated_at) values ($1,'extract',$2,$3,'done',$4,$5,$5)", [`x-${id}`, id, set, JSON.stringify({ ocrText: lines.join("\n"), lines: ocr, rawLines: ocr, pageHeight: 1000, imageHash: h, ocrUpscaled: true }), new Date(at)])
}
if (process.argv[2] === "sets") {
  for (let n = 0; n < 80; n++) {
    const set = `set${String(n).padStart(3, "0")}`, title = pick(TITLES)
    await c.query("insert into note_sets (id, org_id, title, pipeline_status, storage_mode, created_at, updated_at) values ($1,'org',null,'done','local',$2,$2)", [set, new Date(T0)])
    for (const st of ["dedupe", "analyze", "store"]) await c.query("insert into stage_runs (id, stage, note_set_id, status, created_at, updated_at) values ($1,$2,$3,'done',$4,$4)", [`${st}-${set}`, st, set, new Date(T0)])
    let sort = 0, k = 0
    const next = () => `${set}-${String(Math.floor(rnd() * 1e6)).padStart(6, "0")}${k++}`
    if (rnd() < 0.5) await page(set, next(), sort++, T0 + int(1e6), [title, "for Concert Band", "Music by A. Writer", "arranged by B. Arranger"], hash())
    const parts = [...PARTS].sort(() => rnd() - 0.5).slice(0, 3 + int(9))
    if (rnd() < 0.5) await page(set, next(), sort++, T0 + int(1e6), ["INSTRUMENTATION", ...[...parts, "Piccolo"].map((p) => `1 - ${p}`)], hash())
    for (const part of parts) {
      for (let p = 1; p <= 1 + int(3); p++) {
        const label = rnd() < 0.1 ? [] : [part]
        const base = [...label, ...(p === 1 ? [title, "arranged by B. Arranger"] : [`- ${p} -`]), words(5), words(6), words(4)]
        const h = hash()
        const copies = rnd() < 0.35 ? 2 + int(3) : 1
        for (let v = 0; v < copies; v++) {
          const lines = v === 0 ? base : base.map((l) => (rnd() < 0.15 ? words(3) : l))
          const cut = rnd() < 0.1 ? { edge: pick(["left", "right", "top", "bottom"]), gap: int(5) / 1000 } : null
          await page(set, next(), sort++, T0 + int(5e8), lines, v === 0 ? h : flip(h, pick([0, 1, 3, 5, 6, 9, 11, 14, 15, 17])), { cut })
        }
      }
    }
    if (rnd() < 0.3) await page(set, next(), sort++, T0 + int(1e6), [], "0000000000000000", { blank: true })
  }
} else {
  // What people do between two runs, on what the last run left.
  const now = Date.parse("2026-11-01T10:00:00Z") + Number(process.argv[3]) * 864e5
  const sets = (await c.query("select id from note_sets order by id")).rows
  let count = {}
  const did = (w) => (count[w] = (count[w] ?? 0) + 1)
  for (const { id: set } of sets) {
    const files = (await c.query("select f.*, s.result->>'imageHash' h, s.result->'lines' lines from files f join stage_runs s on s.file_id=f.id and s.stage='extract' where f.note_set_id=$1 order by f.id", [set])).rows
    let k = 0
    for (const f of files) {
      const r = rnd(), at = new Date(now + int(1e6)), older = f.duplicate_of_id !== null
      const alone = !files.some((g) => g.duplicate_of_id === f.id)
      const q = (sql, ...v) => c.query(`update files set ${sql} where id = $1`, [f.id, ...v])
      if (r < 0.08 && !older) { await q("page_approved_at = $2, rescan_requested_at = null", at); did("approve") }
      else if (r < 0.12 && !older) { await q("rescan_requested_at = $2, page_approved_at = null", at); did("rescan") }
      else if (r < 0.15 && !older) { await q("page_category = null, page_category_source = 'manual', assigned_instrument = null, assigned_instrument_source = null, voice_unassigned_at = $2", at); did("off voice") }
      else if (r < 0.19 && alone) { await q("ignored_at = $2, ignored_source = 'manual', page_approved_at = null", at); did("ignore") }
      else if (r < 0.22 && f.assigned_instrument) { await q("assigned_instrument = $2, assigned_instrument_source = 'manual', page_category='instrument', page_category_source='manual'", JSON.stringify({ ...f.assigned_instrument, voice: 1 + int(3) })); did("voice") }
      else if (r < 0.24) { const cat = pick(["cover", "overview", "instrument"]); await q("page_category = $2, page_category_source = 'manual'" + (cat === "instrument" ? "" : ", assigned_instrument = null, assigned_instrument_source = null"), cat); did("category") }
      else if (r < 0.26 && f.ignored_at) { await q("ignored_at = null, ignored_source = 'manual'"); did("include") }
      if (rnd() < 0.08) { // a new scan of the page
        const lines = f.lines.map((l) => l.text)
        await page(set, `${set}-new${process.argv[3]}-${k++}-${f.id.slice(-4)}`, 900 + k, now + 2e6 + int(1e6), lines.map((l) => (rnd() < 0.1 ? words(3) : l)), flip(f.h, pick([0, 2, 4, 8, 13]))); did("new scan")
      }
    }
  }
  console.log(JSON.stringify(count))
}
console.log((await c.query("select count(*) n, count(duplicate_of_id) dup, count(ignored_at) ign, count(assigned_instrument) voiced from files")).rows[0])
await c.end()
