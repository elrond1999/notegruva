#!/usr/bin/env node
/**
 * Drive the email ingestion channel the way the Cloudflare Email Worker does.
 *
 * The channel's real interface is `POST /api/ingest/email` — a multipart body
 * carrying envelope addresses, subject, and attachments, authenticated with the
 * shared secret. This CLI *is* that caller, so a change to the channel can be
 * proven end-to-end (mail → note set → pipeline) without owning a mail server.
 *
 * Generic on purpose: every future check should be a new invocation, not a new
 * script. Add verbs here when a new surface appears, and document them in
 * SKILL.md.
 *
 *   node deliver.mjs send    --to <addr> --from <email> [--subject S]
 *                            [--attach FILE ...] [--inline FILE ...]
 *                            [--text S] [--html S] [--share-link URL]
 *                            [--base URL] [--token T]
 *   node deliver.mjs log     [--org ORG] [--limit N]
 *   node deliver.mjs address [--org ORG]
 *   node deliver.mjs members [--org ORG]
 *
 * `--org` is optional wherever exactly one org has an inbox — the common case.
 *
 * Env: EMAIL_INGEST_TOKEN (send), DATABASE_URL (log/address/members),
 * WORKOS_API_KEY (members). All read from apps/web/.env.local when not already
 * exported.
 */
import { readFile } from "node:fs/promises"
import { basename, extname, join, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import { execFile } from "node:child_process"
import { promisify } from "node:util"

const run = promisify(execFile)
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..")

const MIME = {
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".tif": "image/tiff",
  ".tiff": "image/tiff",
  ".bmp": "image/bmp",
  ".webp": "image/webp",
}

/** Parse `--flag value` pairs; repeated flags collect into an array. */
function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith("--")) continue
    const key = argv[i].slice(2)
    const value = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : "true"
    if (key in out) out[key] = [].concat(out[key], value)
    else out[key] = value
  }
  return out
}

const list = (v) => (v === undefined ? [] : [].concat(v))

/** Values from apps/web/.env.local, so a dev shell needs no exports. */
async function envLocal() {
  try {
    const text = await readFile(join(REPO, "apps/web/.env.local"), "utf8")
    return Object.fromEntries(
      text
        .split("\n")
        .map((line) => line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/))
        .filter(Boolean)
        .map((m) => [m[1], m[2].replace(/^["']|["']$/g, "")]),
    )
  } catch {
    return {}
  }
}

async function need(name, override) {
  if (override && override !== "true") return override
  if (process.env[name]) return process.env[name]
  const value = (await envLocal())[name]
  if (!value) {
    console.error(
      `Missing ${name}. Export it, put it in apps/web/.env.local, or pass it as a flag.`,
    )
    process.exit(2)
  }
  return value
}

/** One read-only psql query; rows come back as JSON. */
async function query(sql) {
  const url = await need("DATABASE_URL")
  const { stdout } = await run("psql", [url, "-At", "-c", sql], { maxBuffer: 32 * 1024 * 1024 })
  return stdout.trim()
}

/** The HTML Gmail leaves behind once it swaps attachments for Drive links. */
function driveChipHtml(urls) {
  const chips = urls
    .map(
      (url) =>
        `<div class="gmail_chip gmail_drive_chip"><a href="${url.replace(/&/g, "&amp;")}" ` +
        `target="_blank"><img src="https://ssl.gstatic.com/docs/doclist/images/icon_11_pdf_list.png">` +
        `noter.pdf</a></div>`,
    )
    .join("")
  return `<div dir="ltr">Her er notene<br clear="all"><div><br></div>${chips}</div>`
}

async function send(args) {
  const base = args.base && args.base !== "true" ? args.base : "http://localhost:3000"
  const token = await need("EMAIL_INGEST_TOKEN", args.token)
  if (!args.to || !args.from) {
    console.error("send needs --to and --from")
    process.exit(2)
  }

  const form = new FormData()
  form.set("to", args.to)
  form.set("from", args.from)
  form.set("subject", args.subject && args.subject !== "true" ? args.subject : "")
  form.set("messageId", `<${Date.now()}@deliver.local>`)

  // The body exists so the route can spot cloud share links left behind when
  // the sender's provider swapped out the attachments. `--share-link` builds
  // the shape that actually arrives — a Gmail Drive chip in the HTML part
  // only, with an HTML-escaped href — because hand-writing that per check is
  // exactly how the escaping bug would be missed.
  const shareLinks = list(args["share-link"])
  form.set("text", args.text && args.text !== "true" ? args.text : "")
  form.set(
    "html",
    args.html && args.html !== "true"
      ? args.html
      : shareLinks.length > 0
        ? driveChipHtml(shareLinks)
        : "",
  )

  // Order matters: the route pairs `attachment[i]` with `disposition[i]`.
  for (const [paths, disposition] of [
    [list(args.attach), "attachment"],
    [list(args.inline), "inline"],
  ]) {
    for (const path of paths) {
      const bytes = await readFile(path)
      const type = MIME[extname(path).toLowerCase()] ?? "application/octet-stream"
      form.append("attachment", new File([bytes], basename(path), { type }))
      form.append("disposition", disposition)
    }
  }

  let response
  try {
    response = await fetch(`${base}/api/ingest/email`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body: form,
    })
  } catch (error) {
    console.error(`Could not reach ${base} — is the app running? (${error.message})`)
    process.exit(1)
  }
  const body = await response.text()
  console.log(`HTTP ${response.status}`)
  console.log(body)
  // A refusal is HTTP 200 with accepted:false — that is the channel working as
  // designed, so only a transport-level failure is a non-zero exit.
  if (!response.ok) process.exit(1)
}

/**
 * The org to act on. Explicit --org wins; otherwise resolve it when the
 * deployment has exactly one inbox, which is the usual case and saves pasting
 * a WorkOS id around.
 */
async function resolveOrg(args) {
  if (args.org && args.org !== "true") return args.org
  const rows = (await query("select org_id from org_inboxes")).split("\n").filter(Boolean)
  if (rows.length === 1) return rows[0]
  if (rows.length === 0) {
    console.error("No org has an inbox yet — open /innstillinger once to mint one.")
    process.exit(2)
  }
  console.error(`Several orgs have inboxes; pass --org <id>:\n  ${rows.join("\n  ")}`)
  process.exit(2)
}

/**
 * The sender allowlist: WorkOS members of the org. This is the gate behind the
 * most common rejection (`rejected_sender`), so being able to read it is the
 * difference between "why was my mail refused" and guessing.
 */
async function members(args) {
  const orgId = await resolveOrg(args)
  const key = await need("WORKOS_API_KEY")
  const response = await fetch(
    `https://api.workos.com/user_management/users?organization_id=${orgId}&limit=100`,
    { headers: { authorization: `Bearer ${key}` } },
  )
  if (!response.ok) {
    console.error(`WorkOS returned HTTP ${response.status}`)
    process.exit(1)
  }
  const body = await response.json()
  const emails = (body.data ?? []).map((u) => u.email)
  console.log(emails.length ? emails.join("\n") : "(no members — nobody may mail this org)")
}

async function log(args) {
  const where = args.org && args.org !== "true" ? `where org_id = '${args.org}'` : ""
  const limit = Number(args.limit) || 20
  const rows = await query(
    `select received_at, status, from_address, coalesce(subject,'-'),
            attachment_count, coalesce(note_set_id,'-'),
            coalesce((select string_agg(l->>'url', ' ')
                      from jsonb_array_elements(share_links) l), '-'),
            coalesce(reason,'')
     from email_deliveries ${where}
     order by received_at desc limit ${limit}`,
  )
  console.log(rows || "(no deliveries)")
}

async function address(args) {
  const orgId = await resolveOrg(args)
  const token = await query(`select token from org_inboxes where org_id = '${orgId}'`)
  if (!token) {
    console.log("(no inbox yet — open /innstillinger as that org to create one)")
    return
  }
  const env = await envLocal()
  const domain = process.env.EMAIL_INGEST_DOMAIN ?? env.EMAIL_INGEST_DOMAIN ?? "post.notegruva.no"
  const mailbox = process.env.EMAIL_INGEST_MAILBOX ?? env.EMAIL_INGEST_MAILBOX ?? "noter"
  // Mirrors lib/org-inbox.ts inboxAddress(): the token is the +tag.
  console.log(`${mailbox}+${token}@${domain}`)
}

const [command, ...rest] = process.argv.slice(2)
const args = parseArgs(rest)
const commands = { send, log, address, members }

if (!commands[command]) {
  console.error("usage: deliver.mjs <send|log|address|members> [--flags]")
  process.exit(2)
}
await commands[command](args)
