---
name: email-channel-ops
description: Read and operate the external systems the email ingestion channel runs on — Cloudflare Email Routing on notegruva.no, the notegruva-email Worker, the app's Fly secrets, and Cloudflare Email Sending (outbound, set up 2026-10-20). Use before changing anything about inbound mail routing or adding outbound mail, when mail isn't arriving, or when setting the channel up in a new environment. Auth is already in place (wrangler login + fly auth); no credential needed.
---

# Email channel ops

The transport half of email ingestion. `validate-email-ingest` proves the *app*
behaves; this one is about the systems in front of it. Both `wrangler` and `fly`
are already authenticated for this account — the wrangler token carries
`email_routing (write)`, so nothing here needs a credential from the user.

## One command for the whole picture

```sh
bash .claude/skills/email-channel-ops/status.sh          # defaults: notegruva.no / post.notegruva.no
bash .claude/skills/email-channel-ops/status.sh other.no post.other.no
```

Read-only. Prints DNS, the routing zones, every rule + the catch-all, the
Worker's deployments and secret names, and the app's `EMAIL_INGEST_*` Fly
secrets. Assembling this by hand is five CLI calls and a `dig`.

## The live setup (verified 2026-09-01)

**`notegruva.no` is a real mailbox domain, not a spare one.** Email Routing has
been on the apex since June:

| address | action |
|---|---|
| `hei@notegruva.no` | forward → the owner's private mailbox |
| `dev@notegruva.no` | forward → the owner's private mailbox |
| catch-all | **disabled / drop** |

So ingestion lives on **`post.notegruva.no`**, a subdomain of the same zone,
precisely so the apex is untouched. Never point the apex catch-all at the
Worker: that would turn every typo'd address at their real domain into a
Norwegian Notegruva bounce, where today it silently drops.

**The subdomain alone does not isolate anything — the `+tag` does.** Cloudflare's
catch-all exists *only at the zone apex*; there is no per-subdomain catch-all,
and custom-address rules match literals, never wildcards. The isolation comes
from RFC 5233 subaddressing instead: one literal rule routes a shared mailbox,
and each org is a `+tag` on it.

| rule (on zone `notegruva.no`) | action |
|---|---|
| `to: noter@post.notegruva.no` | worker `notegruva-email` |

Org addresses are `noter+<token>@post.notegruva.no`. Cloudflare matches them
against the `noter@` rule and preserves the tag in `message.to`, which the app
reads (`inboxTokenFromAddress`). Adding an org needs **no** Cloudflare change —
that is the whole point of this shape. **This requires the zone's Subaddressing
setting to be on** (see Gotchas); it is off by default and the design silently
does not work without it.

Deployed: Worker `notegruva-email` (`workers_dev = false` — it exports only
`email()`, so an HTTP URL could only error), `INGEST_TOKEN` set on it, and
`EMAIL_INGEST_TOKEN` / `EMAIL_INGEST_DOMAIN` set on Fly app `notegruva`.

The Worker also reports its failures to Sentry (`SENTRY_DSN`, a second Worker
secret; docs/spec.md — *Operational alerting*). So when mail is not arriving
there are now three places to look, in this order: the Sentry issue list
(area `email-worker`), `wrangler tail` for the live reject reasons, and the
app's `email_deliveries` rows for anything that got as far as the app. A
delivery that fails *before* the app leaves no row — that gap is exactly what
the Sentry half closes.

## Command surface

Build on `wrangler email routing` — don't wrap it. `<domain>` is required and
must be a **zone**:

| command | notes |
|---|---|
| `list` | zones with Email Routing, + zone ids |
| `settings <domain>` | enabled / status / created |
| `rules list <domain>` | all rules, ends with the catch-all summary |
| `rules get <domain> catch-all` | the catch-all's actions |
| `rules create\|update\|delete <domain> [id]` | **mutating** — `update <domain> catch-all` is the one that redirects all unmatched mail |
| `addresses list` | verified forwarding destinations (account-wide) |
| `email routing enable\|disable <domain>` | **mutating**, zone-level |

Worker side, run from `apps/email-worker` so wrangler.toml supplies the name:
`wrangler deploy`, `wrangler secret put/list`, `wrangler tail --format pretty`
(live `email()` logs incl. reject reasons), `wrangler deployments list`.

`tail` takes the worker as a **positional**, not `--name` (`wrangler tail
notegruva-email`) — `--name` fails with *"Unknown argument: name"*. `secret` and
`deployments` do take `--name`. Easiest is to run from the package directory and
pass neither.

## Outbound: Cloudflare Email Sending (set up 2026-10-20)

The code is in place (`apps/web/src/lib/mail.ts`, `sendMail()`, used for the
SFTP batch "ready for review" email in `lib/batch-notify.ts`). Without
`CLOUDFLARE_EMAIL_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID` on Fly it only logs.
Sender is `MAIL_FROM` (default `varsel@notegruva.no`).

State on 2026-10-20: `notegruva.no` is enabled for sending (`wrangler email
sending enable` run, SPF/DKIM/bounce MX/DMARC added). Both secrets were set
on Fly and deployed (`fly secrets deploy -a notegruva`, restarts prod). A
test send from a prod machine returned 200 with the recipient `queued`.

**Test send from prod** (uses the live secrets, mails a real address):

```
B64=$(sed 's/__TO__/<address>/' .claude/skills/email-channel-ops/send-test.mjs | base64 | tr -d '\n')
fly ssh console -a notegruva --machine <web machine id> -C "sh -c 'echo $B64 | base64 -d | node --input-type=module'"
```

**See an email's look before sending** (no mail, no secrets): every HTML
message goes through `renderMailLayout()` in `apps/web/src/lib/mail-layout.ts`.

```
cd apps/web && npx tsx scripts/preview-batch-email.mts ../../tmp/mail-preview/batch.html && cd ../..
node .claude/skills/brand/shot-html.mjs tmp/mail-preview/batch.html tmp/mail-preview/batch.png
```

Then Read the PNG. This is Chromium with web fonts; Gmail falls back to
Georgia/Arial, so a real send to Gmail is the last check. For that, add
`--send-script <to> ../../tmp/mail-preview/send.mjs` to the preview command and
run the written file on prod exactly like `send-test.mjs` above (base64 it,
`fly ssh console ... node --input-type=module`). A new email type
gets its own preview script next to this one.

Get the web machine id from `fly machines list -a notegruva`. Success looks
like `200 {"success":true,...,"queued":["<address>"]}`.

Re-check status in one go (read-only): `fly secrets list -a notegruva | grep -iE "CLOUDFLARE|MAIL"`
(empty means unset, `Staged` means not live yet) and `npx wrangler email sending list` from `apps/email-worker`.

- **Needs Workers Paid.** On Workers Free it only sends to verified
  destination addresses. Paid includes 3,000 emails/month per account, then
  $0.35 per 1,000. Check the plan before building on it. The account is
  already on Workers Paid (seen in the billing page 2026-10-20); the
  `notegruva.no` zone itself is on the Free plan. Source:
  <https://developers.cloudflare.com/email-service/platform/pricing/>
- **Setup:** `npx wrangler email sending enable notegruva.no` adds SPF and
  DKIM. Verify with `npx wrangler email sending dns get notegruva.no`. The
  `email sending` commands are marked open beta in wrangler 4.151.
- **From the Fly app, use REST, not a binding:** `POST
  https://api.cloudflare.com/client/v4/accounts/<account_id>/email/sending/send`
  with `Authorization: Bearer <token>`. Body: `to`, `from`, `subject`,
  `text`, `html`. The REST API uses snake_case (`reply_to`) and `from:
  {address, name}`, unlike the Workers binding. A token without send
  permission gives error `10102` (HTTP 403). The token needs the
  account-level permission **Account → Email Sending → Edit** (named in the
  SMTP section of
  <https://developers.cloudflare.com/email-service/get-started/send-emails/>;
  the REST page and the general permissions list don't name it).
- **Account ID** (`CLOUDFLARE_ACCOUNT_ID`): `9060f19fa0a38d810a96cda89572ce47`.
  `npx wrangler whoami` prints it. The wrangler OAuth login has `email_sending (write)`
  scope, so `email sending enable` can run from here (it changes DNS: ask first). Max 5 MiB per message. Docs:
  <https://developers.cloudflare.com/email-service/api/send-emails/rest-api/>
- Sending domains count toward the zone's 30-domain limit (see Gotchas).
- **Deliverability (2026-10-20):** the first two test sends landed in Gmail
  spam. DNS was correct: SPF on `notegruva.no` and `cf-bounce.notegruva.no`,
  DKIM selector `cf-bounce` (d=notegruva.no), and DMARC live as `p=none` with
  `rua` to Cloudflare (`wrangler email sending dns get` *suggests* `p=reject`;
  the live record differs). Likely cause: a brand-new sending domain. Check
  with `dig +short TXT <name> @1.1.1.1`, ask the recipient for Gmail's "Show
  original" auth results, and keep test sends few and realistic.
- Recipients and limits: <https://developers.cloudflare.com/email-service/examples/email-sending/recipients/>,
  <https://developers.cloudflare.com/email-service/platform/limits/> (not read yet).

## Gotchas

- **Subaddressing is OPT-IN and off by default.** The whole `+token` design
  depends on it, and without it Cloudflare rejects at SMTP with
  `550 5.1.1 Address does not exist` — the rule never matches, so the Worker is
  never invoked and nothing appears in `email_deliveries` (the bounce is the
  only evidence). Enable at **Compute → Email Service → Email Routing →
  Settings → Subaddressing**; dashboard-only, no wrangler command, no
  documented API. Docs phrase it as "when subaddressing is enabled" — that is a
  precondition, not a description of the default.
- **A rule for a subdomain address is created on the ZONE.** `wrangler email
  routing rules create notegruva.no --match-value noter@post.notegruva.no` is
  correct; passing `post.notegruva.no` as the domain argument fails with *"Could
  not find zone"*, because wrangler resolves that argument to a zone. The same
  is why `settings`/`rules get` can't be pointed at the subdomain at all.
- **A freshly added subdomain looks absent to `dig`.** The resolver negative-
  caches the earlier no-data answer, so `dig +short MX post.notegruva.no`
  stays empty for a while after the dashboard step. Query the authoritative
  nameserver to see the truth: `dig +short MX post.notegruva.no @$(dig +short
  NS notegruva.no | head -1)`.
- **Subdomain enablement is dashboard-only.** No wrangler command, no documented
  API. `wrangler email routing enable post.notegruva.no` fails with *"Could not
  find zone"* — a subdomain is not a zone. It is
  **Compute → Email Service → Email Routing → notegruva.no → Settings →
  Subdomains → add `post`**, and only the user can click it. `dig +short MX
  post.notegruva.no` is empty until it's done. Docs:
  <https://developers.cloudflare.com/email-service/configuration/subdomains/>
- **A zone allows at most 30 configured domains** (apex + subdomains) across
  Email Routing and Email Sending.
- **`fly secrets set` restarts prod machines.** Use `--stage` when the running
  release has no use for the secret yet; it applies on the next `fly deploy`.
  `fly secrets list` marks these `Staged` — a staged `EMAIL_INGEST_TOKEN` is the
  reason a deployed `/api/ingest/email` can still answer 503 (it fails closed).
- **Explicit rules beat the catch-all**, so adding a catch-all does not endanger
  `hei@` / `dev@`. It only changes what happens to everything *else*.
- **The Worker is deployable before the route exists** — with nothing routed to
  it, it receives no mail. Deploy early, wire late.
- **The usable attachment budget is ~18 MB, not 25 MB.** Cloudflare won't
  deliver a message over ~25 MB (checked in the Worker against
  `message.rawSize`, the *wire* size), and MIME base64-encodes attachments,
  adding ~33%. So a 20 MB PDF is ~27 MB on the wire and never arrives.
- **Gmail silently replaces >25 MB attachments with a Google Drive link**
  ("Large files must be shared with Google Drive"). The mail then arrives with
  *zero* attachments and a URL in the body, so it lands in the
  `rejected_no_attachments` path — and that bounce currently reads "Fant ingen
  noter i e-posten", which is unhelpful to a sender who believes they did
  attach something. Hit by the very first real user attempt; the users most
  drawn to email ingestion are exactly the ones with big scans. If a delivery
  log shows `rejected_no_attachments` from a Gmail sender, this is why.
- **`@sentry/cloudflare` needs `compatibility_flags = ["nodejs_als"]`.** It
  imports `node:async_hooks`, and without the flag `wrangler deploy` only
  *warns* ("wasn't found on the file system but is built into node") and
  deploys anyway — the Worker then throws on its first real message. The dry-run
  bundle shows the same warning, so it is catchable in CI; treat that warning as
  an error. `nodejs_als` is AsyncLocalStorage alone, which is all Sentry needs.
- **The Worker's CI install is filtered and must include workspace deps.** It
  now depends on `@notegruva/log`, consumed as built `dist/`, so
  `worker-deploy.yml` installs with `--filter @notegruva/email-worker...` (the
  trailing `...` pulls in dependencies) and runs `pnpm --filter @notegruva/log
  run build` before typecheck and bundle. Without either step the job fails on
  a missing module, in CI only.
- **Mail is rejected, not dropped**, for an unknown recipient — so anyone
  probing `post.notegruva.no` learns the domain runs Notegruva. Acceptable for a
  private ingestion domain; revisit if that ever matters.

## CI

`.github/workflows/worker-deploy.yml` deploys the Worker on pushes to `main`
touching `apps/email-worker/**`, and type-checks + dry-run bundles it on PRs
(needed because `ci.yml`'s `turbo run test` resolves this package to a no-op —
it has no `test` script; see `.claude/skills/dev-env/SKILL.md`, *CI*). It
deploys **code only**: the `INGEST_TOKEN` secret and the
routing rule are one-time setup and are never touched, so a redeploy cannot
break the wiring.

It reuses `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID`, the same secrets the
Pages deploy uses — but that token was minted for Pages, and **deploying a
Worker needs `Workers Scripts: Edit` on top of `Cloudflare Pages: Edit`**. If
the job fails with a `10000` authentication error, that permission is what's
missing. Which Cloudflare token that secret actually is (and the two
similarly-named ones belonging to other projects that must not be touched) is
recorded in `.claude/skills/dev-env/SKILL.md`, *CI credentials*.

## Ordering that actually works

The Cloudflare side can be fully wired while the app still 404s — the Worker
just bounces everything. End-to-end needs: merge the branch → `fly deploy`
(applies staged secrets) → open `/innstillinger` to mint the org's address
(created lazily, not by deploy) → send a test with `validate-email-ingest`.
