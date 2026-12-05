---
name: validate-sftp-ingest
description: Drive the SFTP ingestion channel as a printer would, using the real OpenSSH sftp client against apps/sftp-gateway, posting to a fake app or the real local app. Use after changing apps/sftp-gateway, /api/ingest/sftp/*, lib/ingest-batch.ts, lib/ingest-grouping.ts or lib/batch-notify.ts, before claiming it works. Grouping is shared by the home-page drop zone and email, so it is also the way to exercise batch sorting without a browser. Also read it when a real printer scan fails or to check whether the channel is live in production (Fly app, DNS, secrets, printer error codes).
---

# Validate SFTP ingestion

Unit tests (`pnpm --filter @notegruva/sftp-gateway test`) use the ssh2 client.
A printer is closer to OpenSSH: it uploads under a temp name, renames, makes
folders and may list the directory. `drive.sh` scripts the real `sftp` binary
with `expect` (both ship with macOS), so that is the proof.

```sh
S=.claude/skills/validate-sftp-ingest/drive.sh
$S fake-app &                         # :3999, records calls; password "pw" is right
$S gateway &                          # :2299 -> http://127.0.0.1:3999, makes a host key once
$S scan /tmp/a.pdf 300                # fake scan: PDF magic bytes + random data
$S put ngabcdefgh pw scans /tmp/a.pdf # upload like a printer, then ls
$S login ngabcdefgh pw                # just the handshake: ACCEPTED / REFUSED (exit 1)
```

`login` is the smoke test for a gateway started with `pnpm dev:sftp`
(`PORT=2222 $S login ...`): REFUSED with `ECONNREFUSED` in the gateway log
means the gateway is fine and the app on `:3000` is not up.

The fake app prints `CALL /sweep` as soon as the gateway is up (and every
`SWEEP_SECONDS`, default 60; it never answers `busy`, so the gateway keeps that minute tick), `CALL /auth`, `UPLOAD <name> <type> <bytes>`, and,
about 2 s after its 500 ms quiet time, `CALL /close`. That is the full gateway
contract.

**Against the real app:** `pnpm dev` (writes `SFTP_INGEST_TOKEN=dev` and
`SFTP_BATCH_QUIET_SECONDS=20` into `apps/web/.env.local` itself), then
`pnpm dev:sftp` for a gateway on `:2222` with its own generated host key (or
`$S gateway http://localhost:3000` for one on `:2299`). Create a login under
`/innstillinger` → *Skanning fra skriveren*, and `put` with it (`PORT=2222`
for the `pnpm dev:sftp` one). Real scans are needed for grouping: the fake
`scan` output has no text to read.

**Keep production out of it.** `pnpm dev` points the app at the production
database and bucket, so a real scan pushed through it becomes a real note set
for a real org. Run the app against a throwaway database instead (`pnpm dev:db`
plus `DATABASE_URL=… DEFAULT_STORAGE_MODE=local pnpm --filter @notegruva/web
run dev`; the `dev-env` skill has the details), create the login there, and
drive the gateway at that. Grouping, "Sorter nå", the "Ny" markers and the
files view can then be exercised end to end and thrown away.

**A made-up org cannot log in.** `/api/ingest/sftp/auth` and `/upload` ask WorkOS
for the org's plan (`getOrgPlan`), and an org id WorkOS does not know answers 500,
so the gateway says `login refused` and `drive.sh put` hangs for minutes, one
expect timeout per step (seen 2026-11-05). A real org id would work,
but the "ready" email then goes to its real members. To prove what happens to a
file after intake, without any of that, call `receiveBatchFile` + `drainQueue` in
a `*.db.test.ts` with local blobs: `src/lib/original-scan-flow.pixel.db.test.ts` is the
pattern, and it also calls a route's `GET` directly.

Usernames must look like the issued ones (`ng` + 8 chars of
`abcdefghjkmnpqrstuvwxyz23456789`): the gateway refuses others without asking
the app, so `put root ...` fails by design.

## Grouping on real data

`apps/web/scripts/eval-sftp-grouping.mts` replays finished prod note sets as
fake batches and counts exact / split / merged. Needs prod `DATABASE_URL`
(see the `diagnose` skill / prod access notes). Run it before changing the
thresholds in `packages/core/src/pipeline/group-pages.ts`.

For a change to the grouping rules themselves, compare the old and the new
code over every real batch, offline: save each batch once with
`replay-batch-grouping.mts --save <file> <batchId>`, then run
`.claude/skills/diagnose/compare-grouping.mts <dir>`. The steps, and the
batches that caught regressions on 2026-11-17, are in the `diagnose` skill
(*Measuring a grouping change*).

When one real batch was sorted wrong, replay just that batch:
`npx tsx --env-file=.env.local scripts/replay-batch-grouping.mts <batchId>`
(from `apps/web`, after `pnpm --filter "@notegruva/core..." build`). It prints the
title, page type and arrangers parse reads on every page, file by file, and the
group each page lands in with the current code. Pass several ids (earlier
batches first, the batch being grouped last) to replay the way production
feeds earlier batches' unsorted pages in: the earlier ones are marked
`earlier`, so their pages join a group only by a matching title or the same
catalog number, never by scan order (spec, *Pages from earlier batches*). It
feeds every page of an earlier batch, also the ones placed since. An unsure
group prints its reason and weak titles.
A worktree has no `.env.local`; `--env-file=/Users/hkn/code/private/notegruva/apps/web/.env.local`
(the main checkout's) works. That is how the "mp mp" /
"soli" split of 2026-10-19 was found. A group marked `(stays unsorted)` has no
strong title: in production its pages stay in the batch's staging set
(`ingest_batches.unsorted_pages`, see docs/spec.md *Unsorted pages*) and are
tried again with every later batch, which a one-batch replay does not show.

## Grouping without the gateway or a browser

`apps/web/src/lib/ingest-grouping.db.test.ts` seeds closed batches straight
into the test database (one `extract` stage run per page with the OCR lines
the parser should read) and calls `groupBatch` / `placeUnsortedPages`
directly: the fastest way to prove a sorting rule, a regrouping across
batches, or a hand placement, with no SFTP session, no OCR and no UI. Copy its
`seedClosedBatch` to add a case. `ingest-queue.db.test.ts` does the same
through `startPipelineIfReady`, which is the path production takes. Run with
`npx vitest run src/lib/ingest-grouping.db.test.ts` from `apps/web`; the global
setup starts a throwaway Postgres. DB test files run one at a time
(`fileParallelism: false` in `vitest.config.ts`) because they share that
database and each truncates it in `beforeEach`: a new `*.db.test.ts` must not
undo that, or two files' resets race (seen 2026-10-25, two tests flaky only in
the full run).

## Is it live in production? (set up 2026-10-19)

Local proof says nothing about prod. The channel works there only when all of
this holds. On 2026-10-19 the gateway app was created and deployed (one
machine, dedicated IPv4 `149.248.216.24`, IPv6 `2a09:8280:1::1bf:21af:0`, host
key `SHA256:Sfq57R+mxmvGyKvgepA0fjimOR1D6g3nxMuyRo4u+DA`). Check:

```sh
fly logs -a notegruva-sftp --no-tail | grep 'login attempt'  # ip must be the client's, not 172.16.28.42
fly apps list                                                  # must list notegruva-sftp
fly secrets list --app notegruva | grep SFTP_INGEST_TOKEN     # must be Deployed, not Staged
fly secrets list --app notegruva-sftp                          # SFTP_HOST_KEY + INGEST_TOKEN
dig +short sftp.notegruva.no A @1.1.1.1                       # must print the Fly IPv4
fly logs -a notegruva-sftp --no-tail | grep sweep               # 'sweep failed ... 503' = app lacks the token
```

The DNS record must be added by the user in the Cloudflare dashboard (DNS
only, grey cloud): the wrangler OAuth token has only `zone (read)`, no DNS
write. The dedicated IPv4 and the rest of the
one-time setup is in `apps/sftp-gateway/README.md`. Without `SFTP_INGEST_TOKEN`
the app's `/api/ingest/sftp/*` routes answer 503 (fail closed), while
*Innstillinger* still offers "Lag SFTP-tilgang" against `sftp.notegruva.no`, so
a director can create a login no server accepts. The "ready" email needs the
outbound-mail credentials too: see `email-channel-ops` → *Outbound*.

### What a real printer prints when it fails

The club's printer is a **Lexmark CX923**. A failed scan prints a Norwegian
"Skannelogg" page. Map its error to the missing piece above:

| printout | meaning | missing piece |
|---|---|---|
| `Tilkoblingsfeil: -11` / "Kan ikke tyde serveradressen" | DNS lookup failed | no A record for `sftp.notegruva.no` (seen 2026-10-19, nothing was set up) |

| gateway log: `login attempt` from `SSH-2.0-JSCH-…`, then `JSchException: Auth fail`, and no `login refused` line | the gateway rejected before asking the app: the per-IP lockout (`FailureLimiter`, 10 fails / 15 min) is full | not a wrong password. Every client shows up as the Fly proxy IP (`172.16.28.42`), so internet bots guessing `root`/`admin` on port 22 fill the one shared bucket and lock out the printer (seen 2026-11-18). Fixed by #227 (non-`ng…` names are not counted) and #229 (Fly `proxy_proto`, so each client has its own IP). If `login attempt` lines show `172.16.28.42` again, the `proxy_proto` handler or `PROXY_PROTOCOL=1` in `fly.toml` was lost |

Add rows as new codes show up (refused connection, host key, login, write).

**Diagnose a refused printer login** from the gateway log: `login attempt`
(the username has our `ng…` shape) followed by `login refused` means the app
said no (wrong password or deleted login); with neither `login refused` nor
`login check failed` the gateway rejected on its own (lockout above, or a
non-password auth method). One test login from your machine with a fake
`ng`-shaped user (`ssh -o PreferredAuthentications=password ngtesttest@sftp.notegruva.no`)
shows which: a `login refused` line appears only if the lockout is not active.
No CI job deploys the gateway: after a merge that touches `apps/sftp-gateway/**`,
run `pnpm deploy:sftp` from a clean checkout of `origin/main` (release v3 on
2026-11-18 was the first from git; v2 had an uncommitted log line). If the Fly
remote builder fails with `rpc error ... EOF`, just run it again. To see what
is really running: `fly ssh console -a notegruva-sftp -C "grep -n ... /app/apps/sftp-gateway/dist/server.js"`.

`ingest_batches` existing in the prod database does not mean the branch is
deployed: local `pnpm dev` runs against the prod database and the boot-time
schema sync creates the tables from a developer machine.
