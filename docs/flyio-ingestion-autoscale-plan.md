# Fly.io Ingestion Autoscale — Implementation Plan

> Companion to `docs/flyio-ingestion-autoscale.md` (the decision record). That doc
> argued *why* (going wide is cost-neutral; the real obstacle is the single-machine
> processing loop) and committed to a **pull queue**. This doc is *how* we build it.
> Update `docs/spec.md` as the queue ships — this plan is scaffolding, not the spec.

## Locked decisions (from review)

| Question | Decision |
|---|---|
| How extra machines start | **Concurrency-based autostart**: a low `[http_service.concurrency].soft_limit` + `auto_start_machines` means the burst of concurrent claim requests *is* the scaling signal. The proxy starts machines and spreads load; `auto_stop_machines` reaps them when idle. A one-time `fly scale count N` provisions the pool (machines sit *stopped* until woken). Revised from an earlier "imperative `fly scale count` at burst start" call — see *Why autostart, not imperative scaling* below. |
| Who drives the claim loop | **Server self-loop + fan-out**: the **upload route** (`/api/ingest`), server-side, fires N parallel claim requests through the Fly proxy once its `pending` rows land; each machine loops claim→extract→claim until the queue is empty. The browser never drives the drain (it only observes); a thin client re-kick survives as a recovery-only fallback |
| Crash recovery | **`claimed_at` timestamp + stale sweep**: re-claim files stuck in `processing` past a visibility timeout |
| Scope | **Route everything through the queue** — single images land as `pending` too, not just PDF bursts |
| Machine roles | **Split into two Fly process groups in one app**: a small **`web`** group (UI, reads, uploads, the kick — *no OCR*) and a powerful **`worker`** group (`performance-4x`, runs the drain). Both scale to zero. The expensive box only exists during a burst; the always-reachable surface is cheap. See *Why split web/worker* below. |

### Why autostart, not imperative scaling

The work burst and the scaling signal are the same event. When a note set upload kicks
off, the driver fires a burst of concurrent claim requests — that concurrency spike is
exactly what the Fly proxy autostarts on. While the user is just browsing there are no
claim requests, so machines stay asleep at the floor (`min_machines_running = 0`). We
never have to predict load or call the Fly API at burst time; queue depth expressed as
concurrent claim requests drives the fleet directly, and the same config that *starts*
machines also *spreads* the requests across them — which dissolves Risk R2 rather than
working around it. Width is still controlled directly: it's how many concurrent claim
requests the kick fires (`N`). `fly scale count` is reduced to a one-time pool-provisioning
command; the decision record explicitly does not want pre-warmed machines (cold start is
pennies, idle is dollars), which was imperative scaling's only real advantage here.

### Why split web/worker

Today the machine that receives an upload is both the web server *and* the OCR box — a
single `performance-4x`. That conflates two workloads with opposite cost profiles: the
web surface must be *reachable* (ideally cheap to keep around) but is otherwise idle;
the OCR work is *bursty and CPU-hungry* but only exists during ingestion. The decision
record is explicit that **idle is the real cost** (one always-on `performance-4x` is
~$128/mo — more than all burst compute combined), so paying `performance-4x` rates for a
box that's mostly serving a status poll is exactly the waste to avoid.

Fly **process groups** let one app run two machine shapes from the same image, with the
role decided by which service routes the request:

- **`web`** — small VM (e.g. `shared-cpu-1x`). Serves the UI, reads, image serving,
  status polling, uploads, and *fires the kick*. Runs no OCR. Scale-to-zero: the upload
  request itself wakes a web machine.
- **`worker`** — `performance-4x`, the burst pool. Runs only `/api/ingest/claim`.
  Scale-to-zero; autostarted by the claim burst, reaped by `auto_stop_machines` when the
  queue drains.

The catch with autostart: **the Fly proxy only autostarts a group for requests aimed at
*that group's* service.** So the kick can no longer fan out to the public URL (that
routes to `web`); it fans out at the **worker group's internal flycast service**, whose
low `concurrency.soft_limit` both starts the powerful workers and spreads the burst
across them. The "concurrency spike = scaling signal" mechanism is unchanged — just
redirected from the public service to the worker service. Two follow-ons: the web machine
**does not run a local drain** (it's small now — the kick only fans out), and per-role
runtime config keys off Fly's `FLY_PROCESS_GROUP` env (e.g. `OCR_CONCURRENCY` is only
meaningful on `worker`). Claim stays **internal-only** (flycast / 6PN), never a public
route — a small security win too.

## Current-state findings (verified in code)

These change the work from what the decision record assumed:

1. **Neon is already on the pooled WebSocket driver.** `apps/web/src/db/index.ts` uses
   `drizzle-orm/neon-serverless` with a `Pool`, not the HTTP driver. This is the single
   biggest de-risker for going wide (Risk #1 in the decision record — `EADDRNOTAVAIL`
   port exhaustion). **`spec.md` is stale** — it still says "Neon serverless HTTP driver
   (stateless, no pool)". Action: correct spec, and confirm `DATABASE_URL` points at the
   `-pooler` host so Neon's PgBouncer bounds total connections across the fleet.
2. **`processExtractOnly` is already idempotent.** It updates the file row and the existing
   `extract` stage_run *by `fileId`* and overwrites blobs by key (S3 `PutObject` is
   last-write-wins). Re-processing a re-claimed file duplicates *work*, never corrupts
   state. So crash recovery needs **only** the stale sweep, not a write-path audit.
3. **`/api/clean-next` does not exist.** `apps/web/worker.ts` and
   `apps/web/src/lib/clean-queue.ts` (`triggerCleanChain`, unused) both reference it —
   dead scaffolding from an earlier design. Repurpose `worker.ts` against the new claim
   endpoint; delete `clean-queue.ts`.
4. **`/api/ingest/process` is the thing being replaced.** It claims *all* pending files
   (`status='pending'`) with `pLimit(INGEST_CONCURRENCY)` on the receiving machine.
   `checkNoteSetReady`/`startNoteSetPipeline` (the Phase-2 trigger) stay as-is.

## Architecture after the change

```
[web group — small VM, scale-to-zero]
/api/ingest  =  upload (image OR pdf) → files row status='pending', cleaned blob in S3
                (single images now pre-cleaned + queued, like PDF pages)
        │       then, once pending rows land, the route itself calls
        ▼       kickProcessing(noteSetId)  =  the KICK (server-driven; web runs NO local drain)
kickProcessing (lib/ingest-kick.ts)
   fire N parallel POST /api/ingest/claim at the WORKER flycast service
     → the burst exceeds the worker service's soft_limit
     → Fly proxy auto-starts worker-pool machines (stopped → running)
       AND distributes the claim requests across them
   (client never kicks the happy path; per-file progress via DB-status polling.
    /api/ingest/process is a thin recovery re-kick → kickProcessing, used only
    by the resume loop)
        │
        ▼  (on every WORKER machine, independently)
[worker group — performance-4x, scale-to-zero]
/api/ingest/claim  =  the DRAIN loop
   while queue not empty:
     atomically claim 1 file  (FOR UPDATE SKIP LOCKED, also reclaims stale)
     processExtractOnly(file)
   when claim returns idle → checkNoteSetReady(noteSetId)   ← whoever drains last wins
        │
        ▼
Phase 2 (dedupe → analyze → store)  — unchanged, single machine, ~18s
        │
        ▼
idle workers get no work → auto_stop_machines='stop' reaps the worker pool → floor 0
(worker pool size set once via `fly scale count N --process-group worker`;
 web returns to 0 too once the user leaves)
```

## Client contract — when is it safe to leave?

The pull queue moves the "who finishes the work" boundary off the browser: once a
page exists as a `pending` (or further-along) `files` row, **any** machine can drain
it, so the tab that started the upload no longer has to stay alive for processing to
complete. That redraws the client's responsibility into two phases:

- **Before pages land (`queued`/`uploading`/`splitting`)** — the bytes/PDF split live
  only in the in-flight request. Leaving aborts it and the work is lost. The UI **holds
  the user here**: a `beforeunload` guard (reload / tab-close / external nav) plus a
  confirm on the in-page back link (Next soft-nav doesn't fire `beforeunload`).
- **After pages are `pending`** — the queue owns the work and the **server already kicked
  the drain** (the upload route called `kickProcessing` when the rows landed), so leaving is
  safe. Returning or reloading runs a **discover-and-resume loop** in `note-set-detail.tsx`
  purely as recovery: while the note set is `file_processing` it periodically
  `router.refresh()`es (surfacing files an in-flight PDF split is still inserting) and, as a
  fallback, re-kicks via `/api/ingest/process` → `kickProcessing` (idempotent, single in
  flight) in case the original drain's workers died. It stops once Phase 2 starts or the
  known files stay all-done for a stable window.

Both shipped in Phase 1 (single-machine). They become *more* load-bearing under Phase 2:
the resume loop is what a returned-to `web` tab uses to observe progress workers are
making on other machines, which is why step 3's per-file progress moves to DB-status
polling (Risk R1) — SSE from the kicking machine can't see sibling workers.

## Running locally

The web/worker split is a **Fly deployment** concern, not a code-path that has to be
reproduced on a laptop. Locally everything is one process:

- **`pnpm dev`** runs a single Next process that is *both* roles. There are no process
  groups, no flycast, no Fly proxy. With `CLAIM_FANOUT_URL` unset, the kick
  (`/api/ingest/process`) runs the drain **in-process** (the Phase 1 path): upload →
  `pending` → kick → drain → Phase 2, all in the one process. This is what's shipping
  today and needs nothing extra.
- **A real Postgres is required** (the claim uses `FOR UPDATE SKIP LOCKED` /
  `make_interval`). Point `DATABASE_URL` in `.env.local` at a Neon dev branch or a local
  Postgres — the same connection the rest of dev already uses.
- **Optional: simulate the split.** Because the queue is a pull model with `SKIP LOCKED`,
  any number of consumers is safe. To mimic prod, either run a second instance as a worker
  (`PORT=3001 pnpm start`) and set `CLAIM_FANOUT_URL=http://localhost:3001`, or run
  `WORKER_NOTE_SET_ID=<id> pnpm worker` as an extra claim consumer against the dev server.
  Neither is needed for normal local work.
- **Tests** need no setup: `pnpm test` stands up an ephemeral local Postgres for the DB
  integration tests (or uses `TEST_DATABASE_URL` if set) and self-skips them when no
  Postgres binaries are present. See `.claude/skills/common/SKILL.md` → *DB integration tests*.

## Work breakdown

### 1. Schema — `claimed_at`
- `apps/web/src/db/schema.ts`: add `claimedAt: timestamp("claimed_at", { withTimezone: true })` to `files`.
- `apps/web/src/instrumentation.ts`: add an idempotent `ALTER TABLE "files" ADD COLUMN IF NOT EXISTS "claimed_at" ...` block (this is the only migration mechanism per spec).
- Add a partial index for the claim query: `CREATE INDEX IF NOT EXISTS files_claim_idx ON files (note_set_id, status, claimed_at)`.

### 2. `/api/ingest/claim` — the drain loop (new route)
- `POST { noteSetId, batchSize? }`. `batchSize` defaults to `OCR_CONCURRENCY` (keep cores fed); claim **1 file per query** inside a `pLimit(batchSize)` loop so the shared queue self-balances the high-variance OCR tail (decision-record rationale: pull beats static partition).
- Atomic claim (raw SQL — Drizzle needs `sql` for `FOR UPDATE SKIP LOCKED`):
  ```sql
  UPDATE files SET status='processing', claimed_at=now(), updated_at=now()
  WHERE id = (
    SELECT id FROM files
    WHERE note_set_id = $1
      AND ( status='pending'
            OR (status='processing' AND claimed_at < now() - ($2 || ' seconds')::interval) )
    ORDER BY sort_order, id
    LIMIT 1
    FOR UPDATE SKIP LOCKED
  )
  RETURNING id, cleaned_blob_url, clean_analysis;
  ```
- For each claimed file: mark its `fileStages` stage_runs `processing` (as `/process` does today), then `processExtractOnly(file)` when `cleanedBlobUrl` is present, else `processAndStore` from raw. On error → `status='failed'` + `errorMessage` (terminal; ready-check already excludes failed).
- Loop until a claim returns no row. Then call `checkNoteSetReady(noteSetId)` (cheap, idempotent — re-checks "all files terminal?"; whichever machine drains last triggers Phase 2).
- Return JSON summary `{ claimed, failed }` (or `{ status: 'idle' }`). Keep it short-lived — the loop ends when the queue is dry, so it naturally fits within a request.

### 3. Server-driven kick + fan-out ✅ (implemented 2026-06-05)
- **The kick is server-driven, not client-driven.** It lives in `lib/ingest-kick.ts`
  `kickProcessing(noteSetId)`, called by the **upload route** (`/api/ingest`) the moment its
  `pending` rows land (image path + after PDF `split_done`). The browser never triggers the
  happy path — it only observes via DB-status polling. (Earlier drafts had the client POST
  `/api/ingest/process` to start the drain; that put the browser in charge of *whether* work
  ran, which we explicitly rejected — see *Server-driven kick* in the progress doc's
  decisions log.)
- `kickProcessing`: count queued files (`status IN ('pending','processing')`), then:
  - **fanout (prod, `CLAIM_FANOUT_URL` set):** fire `N` fire-and-forget `POST /api/ingest/claim`
    at the **worker group's flycast service** (so the Fly proxy auto-starts *worker* machines
    and load-balances onto them). **No local drain** — on `web` (small VM) the kick only fans
    out; the workers do all OCR and the last one idle runs the ready-check. No Fly API call —
    the request burst is the scaling signal.
  - **local (dev, unset):** single process, no proxy — run `drainQueue` in the background
    (not awaited, so the upload response returns immediately), single-flight per note set,
    then `checkNoteSetReady`. Exactly Phase 1's behavior, minus the SSE.
  - `CLAIM_FANOUT_URL` presence is the dev/prod switch. So Phase 2 is purely additive: keeps
    the local-drain path and layers the prod fan-out on top.
- `N = clamp(ceil(pendingCount / PAGES_PER_MACHINE), 1, MAX_FLEET)` (`lib/ingest-fanout.ts`,
  `computeFanoutWidth`). Envs `MAX_FLEET` (default 8) and `PAGES_PER_MACHINE` (default 10).
- **`/api/ingest/process` is now a thin recovery re-kick** → `kickProcessing`, returning JSON.
  Used only by the resume loop as a fallback when a returned-to set's drain may have died.
- **Progress reporting (R1):** the UI is a pure observer. `useNoteSetState` already DB-polls
  `getFileStatuses`/`getNoteSetStatus` every 3s for all non-terminal pages, so per-file
  progress needs no SSE from the kick. The route's per-file SSE was removed; `triggerProcessing`
  became a plain recovery re-kick (no `readSSE`).

### 4. Fly process groups + autostart config + pool provisioning
- **Two process groups, one app** (`fly.toml`):
  ```toml
  [processes]
    web    = "pnpm start"   # same image/command — role is decided by routing
    worker = "pnpm start"

  # Public service → web group. Scale-to-zero; the upload request wakes it.
  [http_service]
    internal_port = 8080
    processes = ["web"]
    auto_start_machines = true
    auto_stop_machines  = 'stop'
    min_machines_running = 0

  # Internal (flycast-only) claim service → worker group. The claim burst
  # autostarts workers; the low soft_limit also spreads it across them.
  [[services]]
    internal_port = 8080
    processes = ["worker"]
    auto_start_machines = true
    auto_stop_machines  = 'stop'
    min_machines_running = 0
    [[services.ports]]            # flycast only — no public handlers
      port = 8080
    [services.concurrency]
      type = "requests"
      soft_limit = 1              # start low, tune empirically (R2)
      hard_limit = 4

  [[vm]]                          # cheap web tier
    size = 'shared-cpu-1x'
    memory = '1gb'
    processes = ['web']

  [[vm]]                          # powerful burst tier
    size = 'performance-4x'
    processes = ['worker']
  ```
- **Per-role config via `FLY_PROCESS_GROUP`** (Fly sets this at runtime): `OCR_CONCURRENCY` / `INGEST_CONCURRENCY` only matter on `worker`; the web tier ignores them. Keep `[env]` global and branch in code where a value is role-specific.
- **Provision the worker pool once** with `fly scale count 8 --process-group worker` (starting size — the decision record's 8× case is ~5× faster for ~$9/yr extra; revisit empirically once boot tax `b` and a real burst are measured). These sit **stopped** between bursts (rootfs cost only; resume is fast). `web` stays at its own small count (1–2) and also scales to zero. Runtime autostart/autostop wakes and sleeps the worker pool — no per-burst API call, no `FLY_API_TOKEN` in the app.
- `MAX_FLEET` (default 8, = worker pool size) should not exceed the provisioned worker count (firing more claim requests than machines just queues them — harmless, but no extra parallelism).
- Local/dev (single process, no proxy/process groups): `CLAIM_FANOUT_URL` defaults to localhost so the kick loops back and the one dev process drains itself. Works unchanged.

### 5. Stale-claim sweep semantics
- The reclaim clause lives in the claim query (step 2). `CLAIM_VISIBILITY_TIMEOUT` env, default **300s** — must exceed worst-case single-file extract (OCR 4.5–21s/page × upscale passes + retries; 5 min is safe headroom).
- A still-alive machine processing past the timeout *can* have its file re-claimed by a sibling — acceptable because `processExtractOnly` is idempotent (finding #2); cost is wasted work, not corruption. Document this in spec.

### 6. Scope — single images through the queue
- `apps/web/src/app/api/ingest/route.ts`, non-PDF branch: stop calling `processCleanedAndStore` inline. Instead create the file `status='pending'` and write the pre-cleaned blob + orient/clean stage_runs via the existing `uploadPreCleanedBlob` path (same as PDF pages), then return. The kick drains it. Unifies both paths on one queue.

### 7. Concurrency ceiling guard (Neon)
- Even pooled, bound `MAX_FLEET × OCR_CONCURRENCY` against Neon's connection limit; confirm the `-pooler` endpoint. Document the budget in spec's config table. This is the hard ceiling on how wide we can safely go.

### 8. Cleanup dead scaffolding
- Repoint `apps/web/worker.ts` from `/api/clean-next` → `/api/ingest/claim` (keeps it useful as a local/hybrid extra consumer). Delete `apps/web/src/lib/clean-queue.ts` (`triggerCleanChain` is unused).

### 9. Docs
- `spec.md`: (a) correct the Neon driver section (pooled WS, not HTTP); (b) rewrite the ingest section to describe the pull queue, `/api/ingest/claim`, `claimed_at`, the kick/fan-out, the **web/worker process-group split** (small web tier + powerful worker pool, both scale-to-zero), and the worker service's `concurrency` autostart config (+ one-time `fly scale count --process-group worker` pool provisioning); (c) add `MAX_FLEET`, `PAGES_PER_MACHINE`, `CLAIM_VISIBILITY_TIMEOUT`, `CLAIM_FANOUT_URL` to the env table, and note the role-switch on `FLY_PROCESS_GROUP`.
- `flyio-ingestion-autoscale.md`: flip status to "implemented", record measured boot tax `b`.

### 10. Tests
- Claim atomicity: two concurrent claims never grab the same file (`SKIP LOCKED`).
- Stale sweep: a file stuck `processing` with old `claimed_at` is reclaimed; a fresh one is not.
- Idempotency: `processExtractOnly` run twice on one file leaves correct single state.
- Scope: a single-image upload lands `pending` and is drained by the queue.
- Ready-check: last machine to drain triggers Phase 2 once (not N times).

### 11. Measure boot tax `b` (decision-record caveat)
- After deploy, time cold-start + Paddle ONNX init per machine (the recurring per-machine tax). Feeds the cost model; confirms the "+pennies" conclusion. Quick post-deploy task, not a blocker.

## Suggested sequencing

1. **Queue core (correctness on one machine):** steps 1, 2, 6, 8 + tests. Ships value immediately — single-machine drain via the claim loop, all uploads unified, stale recovery — with zero Fly-scaling risk.
2. **Fan-out + width:** steps 3, 4, 5, 7. Turns on multi-machine parallelism (autostart config + pool provisioning).
3. **Polish:** steps 9, 10 (remaining), 11.

## Risks to watch

- **R1 — SSE progress across machines.** Per-file progress must move to DB-status polling; the receiving machine can't observe siblings' SSE. Scoped in step 3.
- **R2 — Proxy spread of fan-out requests.** *Resolved by the autostart strategy* — the low `soft_limit` on the **worker service** is now the primary mechanism, and the same config that starts workers also spreads the burst across them. Remaining task is empirical: verify with a real burst that the worker service's `soft_limit`/`hard_limit` actually fan the claim requests out across the pool (and that flycast addressing reaches the worker group, not web), and tune the limits if requests pile on one worker.
- **R3 — Neon connection ceiling.** `MAX_FLEET × OCR_CONCURRENCY` concurrent DB users must stay under the pooled endpoint's limit (step 7).
- **R4 — Visibility-timeout vs. extract time.** Too-short `CLAIM_VISIBILITY_TIMEOUT` causes redundant re-claims under normal slow OCR; too-long delays recovery from a real crash. Default 300s; tune against measured per-file extract p99.
