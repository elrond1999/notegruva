---
name: validate-email-ingest
description: Drive the email ingestion channel end-to-end without a mail server — send a synthetic delivery to /api/ingest/email exactly as the Cloudflare Email Worker does, then read the delivery log. Use after changing anything under the email channel (the route, lib/org-inbox.ts, lib/ingest-intake.ts, lib/email-subject.ts, apps/email-worker) before claiming it works.
---

# Validate email ingestion

Mail is the one ingestion channel you cannot exercise from the browser, and a
green build proves nothing about it: the route is machine-to-machine, it fails
*closed* when unconfigured, and every interesting behaviour is a rejection.
`deliver.mjs` is the same caller the Cloudflare Email Worker is, so driving it
is real proof — mail → note set → pipeline.

## Setup

The route refuses everything unless `EMAIL_INGEST_TOKEN` is set **in the running
app's environment** (unset → HTTP 503, by design). For local dev put it in
`apps/web/.env.local` and restart `pnpm dev`; the CLI reads the same file, so no
exports are needed.

```sh
echo "EMAIL_INGEST_TOKEN=$(openssl rand -hex 16)" >> apps/web/.env.local
```

Get an org's address from `/innstillinger` in the app, or:

```sh
node .claude/skills/validate-email-ingest/deliver.mjs address --org org_01ABC…
```

The address only exists once someone has opened `/innstillinger` for that org —
it is created lazily. It has the shape `noter+<token>@post.notegruva.no`: the
token is the `+tag`, because one static Cloudflare rule on `noter@` routes every
org (see `.claude/skills/email-channel-ops/SKILL.md` for why).

## Commands

`node .claude/skills/validate-email-ingest/deliver.mjs <cmd>`:

| command | flags | does |
|---|---|---|
| `send` | `--to --from [--subject] [--attach FILE …] [--inline FILE …] [--text S] [--html S] [--share-link URL …] [--base URL] [--token T]` | POSTs one synthetic delivery. Prints the HTTP status and the verdict JSON. |
| `log` | `[--org ORG] [--limit N]` | Reads `email_deliveries` — what arrived, any share links found in the body, and why anything was refused. |
| `address` | `--org ORG` | The org's current inbound address. |

`--base` defaults to `http://localhost:3000`. Repeat `--attach` / `--inline` per
file; order is preserved, which matters because the route pairs each attachment
with the `disposition` field at the same index.

**`--share-link URL` is the one to reach for** when testing the "notes arrived
as a cloud link" path. It builds the body Gmail actually sends — the Drive chip
in the **HTML part only**, with an HTML-escaped `href` — rather than making you
hand-write it, which is how the unescaping bug gets missed. Repeat it for
several links. `--text` / `--html` set the parts directly when you need a shape
the flag doesn't cover.

## What to actually check

A pass is not "HTTP 200" — a *refusal* is also HTTP 200 (`accepted:false`), so
the channel can look healthy while letting nothing through. Drive both sides:

```sh
D=".claude/skills/validate-email-ingest/deliver.mjs"
A=$(node $D address --org org_01ABC…)

# accepted — a member sending a real scan
node $D send --to "$A" --from din@epost.no --subject "Loch Lomond" \
  --attach data/inbox/side1.png

# refused — each gate, each with its own reason in the verdict
node $D send --to "noter+ukjent@post.notegruva.no" --from din@epost.no --attach data/inbox/side1.png
node $D send --to "$A" --from fremmed@example.com --attach data/inbox/side1.png
node $D send --to "$A" --from din@epost.no                       # no attachments
node $D send --to "$A" --from din@epost.no --attach README.md    # unsupported type

# refused, but for the right reason: the notes were sent, as a Drive link.
# Expect status rejected_share_link, not rejected_no_attachments.
node $D send --to "$A" --from din@epost.no --subject "ny skanning" \
  --share-link "https://drive.google.com/file/d/1AbCdEfGhIj/view?usp=drive_web&authuser=0"

node $D log --limit 10   # every attempt above, with its reason
```

Then confirm the accepted one really became work, not just a row: the note set
appears on `/notesett`, its pages reach `done`, and the title came from the
subject. `.claude/skills/diagnose/SKILL.md` covers chasing a stalled pipeline
from there.

## Gotchas

- **The app reads `EMAIL_INGEST_TOKEN` at request time**, but `next dev` only
  picks up a new `.env.local` key on restart. A 503 after you added the token
  means the server is still running with the old env.
- **`--from` is the envelope sender**, matched against the org's WorkOS member
  emails uncached. Use an address that is actually a member of that org in the
  WorkOS dashboard, not just any address you own.
- **Inline attachments under 20 KB are dropped** as signature logos. Testing the
  inline path needs a file bigger than that, or it looks like "no attachments".
- **A share link only changes the verdict when there are no usable
  attachments.** Send `--share-link` *with* an `--attach` and the mail is simply
  accepted — that is correct (the files arrived), but it means a share-link
  check with a stray attachment silently proves nothing.
- **Share links are matched by host plus, on hosts that also serve ordinary
  pages, a path test.** A link to `docs.google.com/forms/about/` is deliberately
  ignored. Adding a provider means a rule *and* a test — see
  `.claude/skills/email-share-links/SKILL.md`.
- **`log` and `address` shell out to `psql`** with `DATABASE_URL` (read-only
  queries). In this project that is the Neon prod/dev database — see
  `.claude/skills/diagnose/SKILL.md` for how it is provisioned.
- The CLI cannot test the Worker half (MIME parsing, `setReject`, the 25 MB
  ceiling). For that, `pnpm --filter @notegruva/email-worker tail` shows live
  logs from a deployed Worker.
- **If real mail isn't arriving at all**, the problem is upstream of this tool —
  DNS, the Cloudflare routing rule, or a staged-not-applied Fly secret. See
  `.claude/skills/email-channel-ops/SKILL.md` (`status.sh` prints all of it).
