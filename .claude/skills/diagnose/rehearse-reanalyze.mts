/**
 * Rehearse "Kjør på nytt → Analyse" on a local copy of an org's sets, with the
 * app's own code, and print what each set would lose and gain. Production is
 * only read (through prod-sql.sh). How to run it, and what it cannot show:
 * SKILL.md, *Rehearse a re-analysis on a local copy*.
 *
 *   rehearse-reanalyze.mts export <dir> <noteSetId>      every set of that set's org
 *   rehearse-reanalyze.mts load <dir>                    into the local DATABASE_URL
 *   rehearse-reanalyze.mts run <out.json> [--root <checkout>] [noteSetId ...]
 *   rehearse-reanalyze.mts start <out.json>              only what a sort plan left waiting, as the sweep would
 *   rehearse-reanalyze.mts diff <out.json> [<other.json>]
 *   rehearse-reanalyze.mts pages <dir> <old.json> <new.json> [noteSetId ...]
 *   rehearse-reanalyze.mts check <out.json> <noteSetId> [...]   production now against the rehearsed result
 *
 * The files hold OCR text and ids: keep them in the scratchpad.
 */
import { execFileSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const repo = resolve(here, "../../..")
const ID = /^[A-Za-z0-9_-]+$/

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
type Row = Record<string, Json>
interface Snapshot {
  sets: Row[]
  files: Row[]
}
interface Result {
  before: Snapshot
  after: Snapshot
}
interface Client {
  connect(): Promise<void>
  end(): Promise<void>
  query(sql: string, values?: unknown[]): Promise<{ rows: Row[] }>
}

const die = (message: string): never => {
  console.error(message)
  process.exit(1)
}

/** The local copy's URL. The run writes, so anything but this machine is refused,
 *  and so is an environment that could reach a real service. */
function localUrl(): string {
  const url = process.env.DATABASE_URL ?? die("DATABASE_URL is not set: start `pnpm dev:db`")
  if (new URL(url).hostname !== "127.0.0.1") die("DATABASE_URL is not on 127.0.0.1: refused")
  const real = Object.keys(process.env).filter((k) => /^(AWS_|S3_|ANTHROPIC_API|GEMINI_|WORKOS_|SENTRY_|FLY_API|OMR_)/.test(k))
  if (real.length > 0) die(`unset these first, the app's code would use them: ${real.join(", ")}`)
  return url
}

async function connect(): Promise<Client> {
  const pg = createRequire(join(repo, "apps/web/package.json"))("pg") as { Client: new (o: { connectionString: string }) => Client }
  const client = new pg.Client({ connectionString: localUrl() })
  await client.connect()
  return client
}

const TABLES: Array<[table: string, where: (org: string) => string]> = [
  ["note_sets", (org) => `t.org_id = ${org}`],
  ["ingest_batches", (org) => `t.org_id = ${org}`],
  ["ingest_batch_documents", (org) => `t.batch_id in (select id from ingest_batches where org_id = ${org})`],
  ["files", (org) => `t.note_set_id in (select id from note_sets where org_id = ${org})`],
  ["stage_runs", (org) => `t.note_set_id in (select id from note_sets where org_id = ${org})`],
  // The music pass's own rows, for rehearsing it (bar facts stay in storage).
  ["omr_jobs", (org) => `t.file_id in (select f.id from files f join note_sets n on n.id = f.note_set_id where n.org_id = ${org})`],
  ["music_matches", (org) => `t.org_id = ${org}`],
  ["manual_actions", (org) => `t.org_id = ${org}`],
]

/** One jsonb column per row, read from production. Each CSV line is one quoted value (jsonb text has no raw newline). */
function prodRows(sql: string): string[] {
  const csv = execFileSync(join(here, "prod-sql.sh"), ["--csv", sql], { encoding: "utf8", maxBuffer: 2 ** 30 })
  return csv
    .split("\n")
    .slice(1)
    .filter((l) => l.trim() !== "")
    .map((l) => (l.startsWith('"') ? l.slice(1, -1).replaceAll('""', '"') : l))
}

function exportOrg(dir: string, setId: string) {
  if (!ID.test(setId)) die(`bad id: ${setId}`)
  mkdirSync(dir, { recursive: true })
  const org = `(select org_id from note_sets where id = '${setId}')`
  for (const [table, where] of TABLES) {
    const lines = prodRows(`select to_jsonb(t) as row from ${table} t where ${where(org)}`)
    writeFileSync(join(dir, `${table}.jsonl`), lines.join("\n"))
    console.log(`${table}: ${lines.length} rows`)
  }
}

async function load(dir: string) {
  const client = await connect()
  await client.query("set session_replication_role = replica") // no foreign keys: other tables are not copied
  for (const [table] of TABLES) {
    const rows = readFileSync(join(dir, `${table}.jsonl`), "utf8").split("\n").filter(Boolean)
    for (let i = 0; i < rows.length; i += 200) {
      await client.query(`insert into ${table} select * from jsonb_populate_recordset(null::${table}, $1::jsonb)`, [
        `[${rows.slice(i, i + 200).join(",")}]`,
      ])
    }
    console.log(`${table}: ${rows.length} rows`)
  }
  await client.end()
}

const SET_FIELDS =
  "id, title, composer, arranger, lyricist, recording_artist, cover_file_id, review_reason, approved_at, split_suggestion is not null as split"
const FILE_FIELDS =
  "id, note_set_id, duplicate_of_id, ignored_at is not null as ignored, page_category, assigned_instrument, assigned_instrument_source, page_approved_at"

async function snapshot(client: Client): Promise<Snapshot> {
  const sets = await client.query(`select ${SET_FIELDS} from note_sets`)
  const files = await client.query(`select ${FILE_FIELDS} from files`)
  return { sets: sets.rows, files: files.rows }
}

async function run(out: string, args: string[]) {
  const at = args.indexOf("--root")
  const root = at === -1 ? repo : resolve(args.splice(at, 2)[1] ?? die("--root needs a checkout"))
  const client = await connect()
  const ready = (await import(join(root, "apps/web/src/lib/note-set-ready.ts"))) as {
    dropLastRun?(id: string): Promise<unknown>
    /** A checkout from before the draft (December 2026) has this instead. */
    resetNoteSetAnalysis?(id: string): Promise<unknown>
    startPipelineIfReady(id: string, orgId: string, o: { ignoreUploadGate: boolean }): Promise<unknown>
  }
  const reset = ready.dropLastRun ?? ready.resetNoteSetAnalysis ?? die("this checkout has no reset")
  const before = await snapshot(client)
  const analyzed = await client.query(
    "select id, org_id from note_sets n where exists (select 1 from stage_runs s where s.note_set_id = n.id and s.file_id is null) order by created_at",
  )
  const sets = analyzed.rows.filter((s) => args.length === 0 || args.includes(String(s.id)))
  const print = console.log
  const notDone: string[] = []
  for (const set of sets) {
    const id = String(set.id)
    console.log = console.info = console.warn = () => undefined
    try {
      await reset(id)
      await client.query("update note_sets set pipeline_status = 'file_processing' where id = $1", [id])
      await ready.startPipelineIfReady(id, String(set.org_id), { ignoreUploadGate: true })
    } catch (err) {
      notDone.push(`${id}: ${err instanceof Error ? err.message : "error"}`)
    }
    console.log = print
    const status = (await client.query("select pipeline_status from note_sets where id = $1", [id])).rows[0]?.pipeline_status
    if (status !== "done") notDone.push(`${id}: ${String(status ?? "gone (merged)")}`)
  }
  const result: Result = { before, after: await snapshot(client) }
  writeFileSync(out, JSON.stringify(result))
  console.log(`${sets.length} sets run, ${notDone.length} not done`)
  for (const line of notDone) console.log(`  ${line}`)
  process.exit(0) // the app's own pool keeps the process alive
}

/** After `apply-sort-plan` on the copy: analyze the sets it left waiting. A set can be gone afterwards, merged by the duplicate check. */
async function start(out: string) {
  // A closed port: a kick must not run a second analysis here.
  process.env.CLAIM_FANOUT_URL = "http://127.0.0.1:9"
  const client = await connect()
  const ready = (await import(join(repo, "apps/web/src/lib/note-set-ready.ts"))) as {
    startPipelineIfReady(id: string, orgId: string, o: { ignoreUploadGate: boolean }): Promise<unknown>
  }
  const before = await snapshot(client)
  const waiting = await client.query(
    `select id, org_id, title from note_sets n where pipeline_status = 'file_processing'
       and not exists (select 1 from ingest_batches b where b.staging_note_set_id = n.id and (b.status <> 'grouped' or b.unsorted_pages > 0))
     order by created_at`,
  )
  const print = console.log
  for (const set of waiting.rows) {
    let failed = ""
    console.log = console.info = console.warn = () => undefined
    try {
      await ready.startPipelineIfReady(String(set.id), String(set.org_id), { ignoreUploadGate: true })
    } catch (err) {
      failed = err instanceof Error ? `  ${err.message}` : "  error"
    }
    console.log = print
    const now = (await client.query("select title, pipeline_status from note_sets where id = $1", [set.id])).rows[0]
    const result = now ? `${String(now.pipeline_status)}  ${String(set.title)} -> ${String(now.title)}` : `GONE (merged into another set)  ${String(set.title)}`
    console.log(`${String(set.id)}  ${result}${failed}`)
  }
  writeFileSync(out, JSON.stringify({ before, after: await snapshot(client) } satisfies Result))
  process.exit(0) // the app's own pool keeps the process alive
}

/** One file: stored against re-run. Two: the first run against the second (old code, new code). */
function diff(file: string, other?: string) {
  const read = (path: string) => JSON.parse(readFileSync(path, "utf8")) as Result
  const first = read(file)
  const [a, b] = other === undefined ? [first.before, first.after] : [first.after, read(other).after]
  const pages = new Map(b.files.map((f) => [f.id, f]))
  const sets = new Map(b.sets.map((s) => [s.id, s]))
  const shown = (f: Row) => f.duplicate_of_id === null && f.ignored === false
  const same = (x: Json | undefined, y: Json | undefined) => JSON.stringify(x) === JSON.stringify(y)
  const total = new Map<string, number>()
  for (const set of a.sets) {
    const now = sets.get(set.id)
    const counts = new Map<string, number>()
    const count = (what: string) => {
      counts.set(what, (counts.get(what) ?? 0) + 1)
      total.set(what, (total.get(what) ?? 0) + 1)
    }
    for (const page of a.files.filter((f) => f.note_set_id === set.id)) {
      const next = pages.get(page.id)
      if (next === undefined) count("page gone")
      else {
        if (next.note_set_id !== page.note_set_id) count("moved to another set")
        if (shown(page) !== shown(next)) {
          count(shown(next) ? "shown again" : "newly hidden")
          if (!shown(next) && page.assigned_instrument_source === "manual") count("HIDDEN WITH A HAND-SET VOICE")
        } else if (shown(page)) {
          if (!same(page.assigned_instrument, next.assigned_instrument)) count("voice changed")
          if (page.page_category !== next.page_category) count("category changed")
        }
        if (page.page_approved_at !== null && next.page_approved_at === null) count("PAGE APPROVAL LOST")
      }
    }
    const fields = now === undefined ? [] : Object.keys(set).filter((k) => !same(set[k], now[k]))
    if (counts.size === 0 && fields.length === 0 && now !== undefined) continue
    console.log(`${String(set.id)}  ${String(set.title)}${now === undefined ? "  GONE" : ""}`)
    if (counts.size > 0) console.log(`  ${[...counts].map(([k, n]) => `${k} ${n}`).join(", ")}`)
    for (const k of fields) console.log(`  ${k}: ${JSON.stringify(set[k])} -> ${JSON.stringify(now?.[k])}`)
  }
  console.log(`total: ${[...total].map(([k, n]) => `${k} ${n}`).join(", ") || "no page changes"}`)
}

/** Every page that differs between two runs, with its first OCR lines, and for a
 *  newly hidden page the page it hides behind. Each also shows the other side of
 *  its sheet, since a back often prints no part. */
function pages(dir: string, oldFile: string, newFile: string, setIds: string[]) {
  const after = (path: string) => (JSON.parse(readFileSync(path, "utf8")) as Result).after.files
  const table = (name: string) =>
    readFileSync(join(dir, `${name}.jsonl`), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Row)
  const now = new Map(after(newFile).map((f) => [f.id, f]))
  const stored = new Map(table("files").map((f) => [f.id, f]))
  const text = new Map<Json, string>()
  for (const run of table("stage_runs")) {
    const result = run.result as { lines?: Array<{ text: string }>; rawLines?: Array<{ text: string }> } | null
    if (run.stage !== "extract" || !result) continue
    text.set(run.file_id, (result.rawLines ?? result.lines ?? []).slice(0, 7).map((l) => l.text).join(" | ").slice(0, 140))
  }
  const sheetKey = (f: Row, n: number) => `${String(f.source_id)}|${n}`
  const bySheet = new Map([...stored.values()].filter((f) => f.source_id).map((f) => [sheetKey(f, Number(f.source_page_number)), f.id]))
  const voice = (f: Row) => {
    const a = f.assigned_instrument as { name?: string; key?: string; voice?: number } | null
    return a ? `${a.name} ${a.key ?? ""} ${a.voice}`.replace("  ", " ") : "no voice"
  }
  const shown = (f: Row) => f.duplicate_of_id === null && f.ignored === false
  const show = (id: Json): string => {
    const f = stored.get(id)
    const n = Number(f?.source_page_number ?? 0)
    const other = f && n > 0 ? bySheet.get(sheetKey(f, n % 2 === 1 ? n + 1 : n - 1)) : undefined
    const line = (i: Json) => text.get(i) ?? "(no text)"
    return `${String(f?.created_at).slice(0, 10)} p${n}: ${line(id)}${other === undefined ? "" : `\n      other side: ${line(other)}`}`
  }
  for (const page of after(oldFile)) {
    const next = now.get(page.id)
    if (!next || (setIds.length > 0 && !setIds.includes(String(page.note_set_id)))) continue
    const [was, is] = [shown(page), shown(next)]
    if (!was && !is) continue
    if (was === is && voice(page) === voice(next) && page.page_category === next.page_category) continue
    const what = was === is ? "CHANGED" : is ? "SHOWN" : "HIDDEN"
    console.log(`${what} ${String(page.note_set_id)}  ${voice(page)} -> ${voice(next)}\n   ${show(page.id)}`)
    if (!is && next.duplicate_of_id !== null) console.log(`   behind (${voice(now.get(next.duplicate_of_id) ?? next)}) ${show(next.duplicate_of_id)}`)
  }
}

/** After a production re-run: does every page and field equal what the rehearsal gave? */
function check(file: string, setIds: string[]) {
  for (const id of setIds) if (!ID.test(id)) die(`bad id: ${id}`)
  const rehearsed = (JSON.parse(readFileSync(file, "utf8")) as Result).after
  const list = setIds.map((id) => `'${id}'`).join(",")
  const read = (sql: string) => prodRows(`select to_jsonb(t) as row from (${sql}) t`).map((l) => JSON.parse(l) as Row)
  const sets = read(`select ${SET_FIELDS}, pipeline_status from note_sets where id in (${list})`)
  const files = read(`select ${FILE_FIELDS} from files where note_set_id in (${list})`)
  // Object keys come back in another order from jsonb than from the app's rows.
  const sorted = (v: Json | undefined): Json =>
    v !== null && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
      : (v ?? null)
  const same = (x: Json | undefined, y: Json | undefined) => JSON.stringify(sorted(x)) === JSON.stringify(sorted(y))
  let differences = 0
  for (const set of sets) {
    if (set.pipeline_status !== "done") console.log(`NOT DONE  ${String(set.title)}: ${String(set.pipeline_status)}`)
    const want = rehearsed.sets.find((s) => s.id === set.id)
    for (const k of Object.keys(want ?? {})) {
      if (k === "approved_at" || same(set[k], want?.[k])) continue
      differences++
      console.log(`${String(set.title)}  ${k}: ${JSON.stringify(set[k])}, rehearsed ${JSON.stringify(want?.[k])}`)
    }
  }
  const want = new Map(rehearsed.files.map((f) => [f.id, f]))
  const counts = new Map<string, number>()
  for (const page of files) {
    for (const k of ["note_set_id", "duplicate_of_id", "ignored", "page_category", "assigned_instrument"]) {
      if (same(page[k], want.get(page.id)?.[k])) continue
      differences++
      const what = `${String(sets.find((s) => s.id === page.note_set_id)?.title)}  ${k}`
      counts.set(what, (counts.get(what) ?? 0) + 1)
    }
  }
  for (const [what, n] of counts) console.log(`${what}: ${n} pages`)
  console.log(`${sets.length} of ${setIds.length} sets, ${files.length} pages, ${differences} differences from the rehearsal`)
}

const [mode, target, ...rest] = process.argv.slice(2)
if (mode === "export" && target && rest[0]) exportOrg(target, rest[0])
else if (mode === "load" && target) await load(target)
else if (mode === "run" && target) await run(target, rest)
else if (mode === "start" && target) await start(target)
else if (mode === "diff" && target) diff(target, rest[0])
else if (mode === "pages" && target && rest[0] && rest[1]) pages(target, rest[0], rest[1], rest.slice(2))
else if (mode === "check" && target && rest.length > 0) check(target, rest)
else die("usage: rehearse-reanalyze.mts export <dir> <noteSetId> | load <dir> | run <out.json> [--root <checkout>] [id ...] | start <out.json> | diff <out.json> [<other.json>] | pages <dir> <old.json> <new.json> [id ...] | check <out.json> <id> [...]")
