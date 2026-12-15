# Operations

Part of the technical specification. The index is `docs/spec.md`.

## Configuration

### Staging deploys

GitHub Actions deploys changes to app code or deployment configuration on `main` to the staging Fly app. `.github/workflows/staging-deploy.yml` builds `Dockerfile` with `fly.staging.toml`, rolls the web process group, and checks the staging database health endpoint. A manual run can redeploy `main`. Production release setup is deferred.

Store an app-scoped Fly deploy token as `FLY_STAGING_API_TOKEN` in the GitHub `staging` environment. A `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` in that environment keeps server action IDs stable across staging builds. The staging Fly app holds its own database, WorkOS, Tigris and worker secrets.

Staging uses a private Tigris bucket behind `local` storage references, so the web app and on-demand workers share the same blobs. The `library` prefix and existing `local:///` references still address those objects. `NOTEGRUVA_APPROVED_ORGANIZATION_ID` limits app access to active members of the staging organization and disables demo signup.

### Automated staging sign-in

Run `node apps/web/scripts/staging-check.mjs member` or `admin` with
`STAGING_QA_SIGNER` pointing to the authorized workspace's private Ed25519
key. The public key is in the staging configuration. The private key never
leaves the test workspace. Rotate the public key to replace a lost signer.

The staging server accepts only a time-limited signature for a fixed role.
The replay cache and concurrency limit are per process. No target URL,
script, login cookie or page data crosses this interface. The runner uses
the WorkOS SDK with a dedicated account, checks the user, organization and
role, opens a fresh mobile browser context, and revokes its session on exit.
It checks the archive, unsorted files, Notestudio and activity, and expects
the pipeline status API to return 403 for a member and 200 for an admin.
The browser is restricted to same-origin GET requests without sheet images.

The staging-only Fly secret `STAGING_QA_ACCOUNTS` is a JSON object with
`client` and `org` identifiers and one object per configured role containing
`user` (the pinned WorkOS user ID), `email` and `password`. Missing roles
fail closed. Never put this value in Git, tickets or logs. Disable by
removing the secret and redeploying. Disable the test accounts in WorkOS
to revoke their access independently.

### Environment variables

| Variable | Default | Purpose |
|----------|---------|---------|
| `DATABASE_URL` | — | PostgreSQL connection string, through the PgBouncer pooler (Neon `-pooler` host, PlanetScale port 6432) |
| `AWS_ACCESS_KEY_ID` | — | S3 credentials |
| `AWS_SECRET_ACCESS_KEY` | — | S3 credentials |
| `S3_BUCKET` | — | S3 bucket name |
| `S3_REGION` | `eu-west-1` | S3 region |
| `BLOB_PATH_PREFIX` | `development` | Object key prefix in S3 / subdirectory for local storage |
| `LOCAL_BLOB_DIR` | `../../data/blobs` | Directory for local blob storage |
| `DEFAULT_STORAGE_MODE` | `remote` | `local` or `remote` — default for new note sets |
| `TIGRIS_BLOB_BUCKET` | — (Fly secret) | Private Tigris bucket used for `local` storage references when set. |
| `TIGRIS_ENDPOINT` | `https://t3.storage.dev` | Tigris S3-compatible endpoint. |
| `TIGRIS_ACCESS_KEY_ID`, `TIGRIS_SECRET_ACCESS_KEY` | — (Fly secrets) | Credentials for the private Tigris bucket. |
| `NOTEGRUVA_APPROVED_ORGANIZATION_ID` | — (Fly secret) | WorkOS organization whose active members may use the deployment. Setting it also disables demo signup. |
| `INGEST_CONCURRENCY` | `3` | Max concurrent page work (PDF split → blob/DB writes) in the upload handler |
| `OCR_CONCURRENCY` | `2` (prod sets `1` in `fly.toml`) | Per-machine drain width — workers in `drainQueue`, and the global cap on concurrent PaddleOCR calls. Each page-pipeline already spawns several multi-threaded OCR subprocesses (orient fires 2 paddle concurrently, plus 2 tesseract only on legible-but-paddle-uncertain pages; extract fans out primary + one 2400 secondary pass), so on the 4-vCPU worker prod runs **`1`**: one page at a time per worker, with fleet-level parallelism doing the scaling (8 workers × 1 page). `4` thrashed the cores (load avg 33, zero completions — see `docs/ocr-vlm-analysis.md`). Memory no longer sets this: since 2026-11-09 two pages at once peak near 1.5 GB, so `2` fits an 8 GB worker; CPU is the open question (about 1.24x pages per worker in a 4-CPU test, see the diagnose skill, *Per-page memory peak*). Only meaningful on the `worker` group (web runs no OCR). |
| `OMP_NUM_THREADS` | — (prod sets `2` in `fly.toml`) | Caps OpenMP threads per OCR subprocess so the orient paddle pair doesn't fan out to all cores. Honoured by `onnxruntime`/paddle when built with OpenMP. **Tesseract ignores it**: the spawn site hard-sets `OMP_THREAD_LIMIT=1` on its children, because the OpenMP tesseract build collapses under multi-process contention (orient's concurrent 0°/180° pair spin-waited past 120 s on the 4-vCPU worker; single-threaded the pair takes ~1.3 s). Worker-only. |
| `ORIENT_TESSERACT_TIMEOUT_MS` | `30000` | Hard cap on each secondary orient Tesseract call (`--psm 11` can spin ~2 min/call on dense sheet-music pages); on timeout the child is SIGKILL'd and the call falls back to `[]`. The cap must be generous: the only pages that reach Tesseract are the legible-but-paddle-uncertain rescue band, whose flip hinges on its vote — an earlier 8 s cap (sized to idle-machine cost) fired on every call during a real ingest burst (cold worker boot + paddle model download contention) and shipped sparse continuation pages upside down (Loch Lomond, set `XYcfQek_W6dHc3GLr3F0J`). Post-gate Tesseract runs on a handful of pages per set, so 30 s costs little in the worst case. Timeouts are recorded as `success=false` rows in `stage_timings` (`stage=orient.tesseract`). `0` disables the cap. |
| `CLAIM_FANOUT_URL` | — (set in prod `fly.toml`) | Flycast address for a provisioned worker pool (e.g. `http://notegruva.flycast:8080`). When on-demand scaling is disabled, this sends claims to the provisioned pool. With both settings unset, the app drains the queue in-process. |
| `FLY_EPHEMERAL_WORKER_REGION` | — | Enables creation and automatic removal of ingest Machines in the specified Fly region. Requires an app-scoped `MACHINES_API_TOKEN` and `INGEST_CLAIM_TOKEN`. |
| `FLY_EPHEMERAL_WORKER_CPU_KIND` | `performance` | CPU class for on-demand workers. Set `shared` to use shared CPUs. |
| `FLY_EPHEMERAL_WORKER_CPUS` | `1` | Number of vCPUs per on-demand worker. |
| `FLY_EPHEMERAL_WORKER_MEMORY_MB` | `2048` | Memory per on-demand worker in MB. Choose a RAM and CPU combination supported by Fly. |
| `MACHINES_API_TOKEN` | none (Fly secret) | App-scoped Fly deploy token. Allows the kick to create on-demand workers or start stopped workers in a provisioned pool through the Fly Machines API. Not pulled into `.env.local`. |
| `MAX_FLEET` | `8` | Maximum worker count requested by intake. Use the provisioned count for a fixed fleet or the desired cap for on-demand workers. Staging sets `4`. |
| `PAGES_PER_MACHINE` | `10` | Target pages per drainer. Staging starts one worker per 20 outstanding pages, up to `MAX_FLEET`. |
| `MAX_PAGE_CRASHES` | `4` | How many times a page's worker may die with it (a stale-claim take-over) before the claim fails the page instead of handing it out again (`lib/ingest-queue.ts`). |
| `CLAIM_VISIBILITY_TIMEOUT` | `300` (prod sets `90` in `fly.toml`) | Seconds a file may sit `processing` before a sibling worker reclaims it (stale-claim sweep). Must exceed worst-case single-file extract (measured p95 ~17s, max ~41s) but stay small so a reaped/crashed worker's straggler is reclaimed fast — at 300s one stalled page added ~5 min to a 74-page set (`docs/plans/flyio-performance-tuning.md`). |
| `WORKER_IDLE_EXIT_MS` | `120000` | A worker machine with no page finished (and no warm poke) for this long, and no work running, stops itself. See *Ingestion: pull queue & autoscale* → *Workers own their lifetime*. |
| `WORKER_STALL_EXIT_MS` | `1800000` | A worker whose work made no progress for this long stops itself; the shutdown hands its pages back. See *Workers own their lifetime*. |
| `WORKER_UPTIME_ALERT_MS` | `7200000` | A worker up this long reports an error (once). See *Cost alerts*. |
| `WORKER_MAX_UPTIME_MS` | `14400000` | A worker up this long stops itself, working or not; its pages go back to the queue. See *Cost alerts*. |
| `MACHINE_MAX_UPTIME_MS` | `17100000` | A `worker` or `sync` process up this long stops itself, whatever it does. See *Cost alerts*. |
| `WORKER_IDLE_HOURS_ALERT` | `4` | Worker machine hours in 24 hours not spent on pages (`machine.life` minus `worker.page`) above which the sweep reports an error, when they are also more than half of the hours the workers were alive. See *Cost alerts*. |
| `WORKER_HOURS_ALERT` | `48` | Worker machine hours in 24 hours (from `machine.life`) above which the sweep reports an error, busy or not. See *Cost alerts*. |
| `USD_NOK` | `9.75` | Kroner per dollar in the cost report and the *Kostnad* tab. See *Cost telemetry*. |
| `FLY_PRICE_FACTOR` | `1` | What the Fly invoice says over the list price. |
| `SHARED_SHARE` | `1` | Notegruva's part, 0 to 1, of the database and Cloudflare plans. |
| `DB_POOL_MAX` | `10` | Max connections in each machine's database pool. Fleet budget ≈ `(MAX_FLEET + web machines) × DB_POOL_MAX`; keep under the pooler's limit. |
| `OCR_PROVIDER` | `paddle` | Selects the `@notegruva/ocr` provider (`paddle` \| `tesseract`). Unknown values fall back to Paddle. |
| `VLM_PROVIDER` | `anthropic` | Selects the `@notegruva/vlm` provider for vision tasks (`anthropic` \| `gemini` \| `openai`). Unknown values fall back to Anthropic. |
| `GEMINI_API_KEY` | — | Gates the Gemini VLM provider (`GOOGLE_API_KEY` accepted as fallback). Absent → the provider reports unavailable and vision tasks degrade to no-data. |
| `GEMINI_MODEL` | `gemini-3.5-flash` | Gemini model id for the VLM provider. |
| `GEMINI_MEDIA_RESOLUTION` | `high` | Per-image token budget for Gemini vision: `low` \| `medium` \| `high` \| `ultra`. Fine-detail tasks (small circled rehearsal letters on full pages) are the case for `high`/`ultra`. |
| `OPENAI_API_KEY` | — | Project service-account key for the Luna vision provider. Store it as a Fly secret. |
| `OPENAI_VLM_SERVICE_TIER` | `standard` | `standard` or `flex`. Unrecognized values disable the OpenAI provider. |
| `REHEARSAL_VLM_MIN_GAP_MS` | `3000` | Minimum spacing between rehearsal-mark VLM fallback calls, process-wide (~20 calls/min at the default). Bounds the task's input-token rate so a large upload can't saturate the provider's per-minute budget; the local-first detector makes these calls rare. `0` disables (tests). |
| `EMAIL_INGEST_TOKEN` | — | Shared secret the Cloudflare Email Worker presents to `/api/ingest/email`; must equal the Worker's `INGEST_TOKEN`. **Unset → the route fails closed** (503) and no mail is accepted. |
| `EMAIL_INGEST_DOMAIN` | `post.notegruva.no` | Domain the inbound MX + Email Worker serve. Changing it invalidates every address already handed out. |
| `EMAIL_INGEST_MAILBOX` | `noter` | Local part of the single Email Routing rule all org mail arrives on; each org's address is `<this>+<token>@<domain>`. Changing it requires changing the Cloudflare rule to match, and invalidates every address already handed out. |
| `SFTP_INGEST_TOKEN` | (none) | Shared secret the SFTP gateway presents to `/api/ingest/sftp/*`; must equal the gateway's `INGEST_TOKEN`. **Unset → the routes fail closed** (503). |
| `SFTP_BATCH_QUIET_SECONDS` | `300` | How long an SFTP batch must go without a new file before it counts as complete and is grouped. See *Batch ingestion*. |
| `SFTP_PUBLIC_HOST` | `sftp.notegruva.no` | Server name shown in *Innstillinger* for the printer setup. |
| `OMR_SECRET` | none | Shared secret between the web app and the OMR service. Without it `/api/omr/*` answers 404 and the music pass queues nothing. |
| `OMR_APP` | `notegruva-omr` | The Fly app whose machine the music pass starts. |
| `OMR_MACHINES_TOKEN` | none | A deploy token of the OMR app, for starting its machine. Without it no machine is started (in local development the service is run by hand). |
| `CLOUDFLARE_EMAIL_API_TOKEN` | (none) | Cloudflare API token with Email Sending permission. Unset → `sendMail` only logs. See *Outbound email*. |
| `CLOUDFLARE_ACCOUNT_ID` | (none) | Cloudflare account the sending domain lives in. |
| `MAIL_FROM` | `Notegruva <varsel@notegruva.no>` | Sender of outbound mail; the domain must be onboarded to Email Sending. |
| `APP_URL` | `https://app.notegruva.no` | Base for links in outbound mail. |
| `METRICS_SINK` | `db` (web) / `none` (core) | Pipeline timing destination: `db` (Postgres `stage_timings`), `file` (JSONL), `console`, or `none`. The web app installs `DbMetricsSink` for `db`; other values fall through to the `@notegruva/telemetry` registry. |
| `METRICS_FILE` | `data/metrics/timings.jsonl` | Path for the `file` sink's JSON Lines output. |
| `SENTRY_DSN` | — | Turns on operational alerting. Set as a Fly **secret** on production only; absent (local dev, CI) means failures are logged and never reported. See *Operational alerting*. |
| `SENTRY_ENVIRONMENT` | `NODE_ENV` | Environment name stamped on every Sentry event (`production` in `fly.toml`, and a wrangler var on the email Worker), so one environment's noise can be filtered from another's. |
| `WORKER_CONCURRENCY` | `4` | Max concurrent jobs in local worker |
| `WORKER_TARGET` | — | URL for worker to poll (hybrid setup) |

### Staging example for on-demand OCR workers

These are the worker settings in Notegruva's staging Fly configuration. Add them to the app's `[env]` section.

```toml
[env]
  FLY_EPHEMERAL_WORKER_REGION = 'fra'
  FLY_EPHEMERAL_WORKER_CPU_KIND = 'performance'
  FLY_EPHEMERAL_WORKER_CPUS = '1'
  FLY_EPHEMERAL_WORKER_MEMORY_MB = '2048'
  MAX_FLEET = '4'
  PAGES_PER_MACHINE = '20'
  OCR_CONCURRENCY = '1'
  WORKER_IDLE_EXIT_MS = '120000'
```

The app starts one worker during upload and scales up to four as the queue grows. Each worker processes one page at a time and exits after two idle minutes. Set `MACHINES_API_TOKEN` and `INGEST_CLAIM_TOKEN` as Fly secrets.

### Luna in staging

Add these settings to the staging app's existing `[env]` section and install the project service-account key as the Fly secret `OPENAI_API_KEY`.

```toml
[env]
  VLM_PROVIDER = 'openai'
  OPENAI_VLM_SERVICE_TIER = 'standard'
```

Confirm that any orgs with AI enabled have agreed to OpenAI before changing provider. Configure **Enforce a hard limit** in the OpenAI project and disable auto-recharge in prepaid billing if the goal is to stay within existing credits. Allow for delayed usage accounting when setting the limit.

Flex can be selected with `OPENAI_VLM_SERVICE_TIER=flex`. Each request has a 30-second timeout and makes one attempt at the selected tier. The app uses its normal local OCR result when vision OCR fails.

## Diagnostics

Pipeline diagnostics are available via `GET /api/dev/pipeline`:

- Overview: all note sets with stuck or failed stages.
- Detail: `?id=<noteSetId>` for per-file, per-stage breakdown.
- Abort: `DELETE /api/dev/pipeline?id=<noteSetId>` to cancel a stuck run.
- Reset & retry: `POST /api/dev/pipeline?id=<noteSetId>` to abort, reset, and re-trigger.

All pipeline stages emit structured JSON logs prefixed with `[pipeline]`. The `pipelineTimed()` wrapper logs start, completion, and failure with duration for every async operation.

Per-stage durations are also persisted as a historical record in the `stage_timings` table via the telemetry `MetricsSink` (see *Pipeline timing & telemetry*). Query it to find bottlenecks across real note sets, e.g. average `duration_ms` grouped by `stage`, or the `pdf-split` `embedded`-vs-`render` split by `detail->>'method'`. What a note set or a period cost (compute and model calls) is `apps/web/scripts/cost-report.mts` (see *Cost telemetry*).

## Operational alerting

Diagnostics above are **pull** — someone has to go and look. Operational alerting is the **push** half: the product telling its operator that something went wrong, without being asked. The pipeline does its expensive work on burst workers that scale to zero, minutes after the director closed the tab; a night where every page failed OCR must not look the same as a night where nothing was uploaded.

**Rules**

- **Every failure that leaves the record wrong reaches the operator.** A page that failed in the drain, a note-set pipeline (dedupe → analyze → store) that threw, a boot-time misconfiguration that silently degrades throughput.
- **A worker the kernel killed is reported by the one that takes its page over.** An out-of-memory kill gives the process no chance to report, so the claim reports it: every take-over of a stale claim is a warning (`page taken over from a worker that died or stalled`, with the file id and its crash count), and a page failed at `MAX_PAGE_CRASHES` is an error (`page failed: its worker died with it repeatedly`). See *Ingestion: pull queue & autoscale* → the claim.
- **Every event names its area** (`ingest`, `pipeline`, `reextract`, `metrics`, `server`, `boot`, `cost`, and `external-sync` / `external-voices` for the Styreportalen sync and the check before it), so an alert says where to look before anything is opened.
- **Events carry identifiers and counts, never a user's material.** Note-set ids, file ids, stage names, hostnames. Never the scans themselves, the OCR text, or a director's name or email: events leave the building through a vendor.
- **Only deployed environments speak, and each says which one it is.** A developer's machine cannot report, by construction rather than convention: `SENTRY_DSN` is a Fly secret and is deliberately absent from `scripts/env-pull.sh`'s pull list, so no `.env.local` ever receives it. Every event is stamped with `SENTRY_ENVIRONMENT`, plus the Fly process group (`web` vs `worker`), region and machine id.
- **Alerting must never become the outage.** A sink that throws is caught and the remaining sinks still run; a vendor being down or unconfigured degrades to plain console logging and never breaks an upload, a page view, or a drain.
- **The vendor is an implementation choice and stays swappable.** Behaviour is defined by these rules, not by Sentry's feature set.

**How it is built**

`packages/log` is the vendor-neutral layer, and no vendor is a dependency of it. Code takes an area-stamped logger at module scope and logs against the `Logger` interface:

```ts
const log = logger("ingest")
log.error("page failed in drain", error, { fileId, noteSetId })
```

The logger fans each `LogEvent` out to every configured `LogSink`, guarding each one — a throwing sink is reported to the console and the others still run. The area must be a lowercase slug; the package throws at module load otherwise, so a bad area is caught where it is written, not in a dashboard months later.

Two sinks ship. `consoleSink()` is always present — that is the machine's stdout, which is what `fly logs` shows. `sentrySink(sentry)` takes anything matching the structural `SentryLike` shape (`captureException` / `captureMessage` / optional `addBreadcrumb`), so the package needs no Sentry import and tests pass a stub. It maps `error` events with a thrown value to `captureException` (the stack trace is what Sentry groups by, so one bad batch is one issue with a count, not 74 alerts), errors without one and warnings to `captureMessage`, and everything below `warn` to a breadcrumb — visible on the next alert, never an alert itself.

`apps/web/src/lib/log.ts` is where the vendor is chosen: `consoleSink()` always, plus `sentrySink(Sentry)` when `SENTRY_DSN` is set. Its `initErrorReporting()` starts `@sentry/node` and is called from both entry points — `server.ts` (the production process, so reporting is live before Next boots) and `instrumentation.ts`'s `register()` (which covers `next dev` / `next start`). It is idempotent and a no-op without a DSN. Tracing is deliberately off; the SDK's default `uncaughtException` / `unhandledRejection` handlers are what make a crashed drain reportable without a call site. `@sentry/node` is in `serverExternalPackages` (`next.config.ts`) — it patches Node internals through OpenTelemetry, which only works on the real `node_modules` copy.

Turning it on: create the Sentry project, then `fly secrets set SENTRY_DSN=...`. Nothing else changes — without the secret the same code logs to stdout only. `initErrorReporting()` prints `[sentry] reporting enabled (environment=…, group=…)` when the DSN was seen; the end-to-end proof is an issue actually appearing in Sentry.

The existing `[pipeline]` JSON logs (`pipelineLog`/`pipelineTimed`) are untouched: they are the per-run diagnostic trail read via `fly logs` and the dev API, and they stay stdout-only. Only the top-level catches — the ones that decide a page or a run is lost — go through the logger, so one failure produces one alert rather than one per stage that re-threw it.

### Cost alerts

Workers (`performance-4x`, the expensive machines) and the `sync` machine stop themselves; Fly's auto-stop does not watch them (see *Ingestion: pull queue & autoscale* → *Workers own their lifetime*). A bug in that code would keep them running and cost money without any page failing, so four checks watch for it, each catching what the one before cannot. Normal use since workers stop themselves (2026-11-09): up to 13 worker machine hours a day, about a quarter of them idle (each lifetime ends with the 2 minute idle wait). Before that: 0.1 to 5.7 hours a day, and no worker lived longer than 41 minutes. The OMR machine stops itself in the same way and is watched by the same checks: `checkWorkerHours` counts the `omr` group, and `fly-cost-watch.yml` also looks at the `notegruva-omr` app (with the repo secret `FLY_OMR_API_TOKEN`, a deploy token of that app; without it that step warns and passes).

| Check | Where | Alerts when | How |
|---|---|---|---|
| One worker up for hours | the worker itself (`lib/worker-loop.ts`) | up for `WORKER_UPTIME_ALERT_MS` (2 h): an error, once per process. At `WORKER_MAX_UPTIME_MS` (4 h, plus up to 30 min at random per process so workers booted together do not all stop at once) it stops itself, working or not (its pages go back to the queue), with an error and `stopReason: max-uptime` | Sentry |
| A worker or sync machine whose own stop did not work | `server.ts` (`lib/machine-lifetime.ts`): a plain timer, started before Next boots, with no database and no queue | up for `MACHINE_MAX_UPTIME_MS` (4 h 45 min): it stops itself whatever it does, with an error and `stopReason: max-lifetime`. Covers a machine whose loop never started, an extra machine a deploy left behind, and a hung sync, which had no limit before 2026-11-24. The GitHub check below cannot stop a machine, and does not run while the Actions minutes are used up | Sentry |
| Workers alive without work, or far too long | the sweep (`lib/cost-alerts.ts`, `checkWorkerHours`, on the SFTP gateway's tick) | over the last 24 hours, either (**idle**) the workers' `machine.life` rows minus their `worker.page` rows (each page's time divided by `detail.concurrency`) come to more than `WORKER_IDLE_HOURS_ALERT` (4) hours and to more than half of the `machine.life` hours, or (**total**) the `machine.life` rows alone add up to more than `WORKER_HOURS_ALERT` (48) hours. Idle catches workers that start and stop in a loop, or sit without work, which no single machine shows. The share is there because idle hours grow with the number of uploads, and the hours because a quiet day can be all idle (a few workers woken with no page to take). Total is a backstop far above any real day (about 7,000 pages), for work that repeats and so looks busy. At most once an hour per web machine. A worker killed by the kernel (out of memory) writes no `machine.life` row, so a crash-heavy day counts low. A running worker's pages are counted before its lifetime is (the row is written when it stops), so idle reads low while a batch runs | Sentry |
| A machine the app cannot stop | GitHub Actions, `.github/workflows/fly-cost-watch.yml`, every 3 hours | a started `worker` or `sync` machine has run longer than 5 hours (`.github/scripts/fly-long-running.sh`, from Fly's machine events), or the app has more than 20 machines. Works when the app's own reporting does not (a wedged process, Sentry down, a bad deploy) | the failed run; GitHub emails whoever last changed its cron |

Until 2026-11-20 the sweep's check looked at the total only, with a limit of 12 hours. That is about 1,700 pages, so it fired on a healthy day of printer scanning (13.2 hours alive, 10 of them on 1,830 pages) and said nothing about waste. The limits now come from replaying the rule over 30 days of production rows: quiet on every day since 2026-11-09 (most idle hours in any 24 hours: 3.2), and it reports 2026-11-03 and 2026-11-04, from before workers stopped themselves (7.4 hours alive for 0.7 hours of page work).

`server.ts` flushes Sentry before the process exits, so an error logged just before a machine stops itself (the max-uptime stop) is not lost with it.

### The email Worker

Mail that dies in `apps/email-worker` never reaches the app at all — no `email_deliveries` row, no note set, nothing to find later. So the Worker reports too, through the same `packages/log`, with `@sentry/cloudflare` as the sink's SDK instead of `@sentry/node`; the package's `SentryLike` shape is what makes one sink serve both runtimes.

Three differences from the app side, all forced by the runtime:

- **The logger is built per invocation.** A Worker has no module-scope `env` — it arrives as an argument — so `loggerFor(env)` runs per message instead of once at import.
- **`withSentry` wraps the exported handler**, initializing the SDK per invocation and reporting throws the file doesn't catch. It does instrument `email()`, despite a JSDoc that mentions only `fetch`.
- **`compatibility_flags = ["nodejs_als"]` is required.** `@sentry/cloudflare` imports `node:async_hooks` for async context tracking; without the flag the bundle only *warns* and the Worker throws on its first real message. `nodejs_als` enables AsyncLocalStorage alone rather than the full `nodejs_compat` surface.

Events carry area `email-worker` and the environment from a wrangler var; the DSN is a Worker secret (`wrangler secret put SENTRY_DSN`, never a var — a var would reach a local `wrangler dev`).

**What is deliberately withheld from the vendor.** The sender's address is personal data and the recipient address carries the org's inbox token — anyone holding it can mail into that org — so neither travels to Sentry. Worker events carry the message id and the sender's *domain*; app events carry the org id and note-set id. The full addresses stay in the Cloudflare log (`wrangler tail`) and in the `email_deliveries` row, both of which are ours.

### Notestudio Homr on temporary workers

With `STUDIO_HOMR_WORKERS=true` and Notestudio enabled, the app requests one temporary worker per queued or active shared-storage Homr voice while there is pending work, capped by the existing OCR fleet's `MAX_FLEET` (four on staging). Both queues share the same machine slots and idle shutdown. An idle worker checks OCR first, then claims one Homr version under a row lock and reads its pages in order. The organization and source pages are checked again before each read.

OpenAI and filesystem-only work stay on the web machine. Tigris-backed local storage is shared. The web reader can take over when the fleet is unavailable or a queue has waited three minutes without an active Homr reader. Claimed jobs still expire as failures after ten minutes without progress. Disabling the flag restores web-only reading.
