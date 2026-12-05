# Fly.io Ingestion Autoscale — Progress Tracker

> Living checklist for the pull-queue + autoscale work. Companion to the
> **plan** (`flyio-ingestion-autoscale-plan.md`, the *how*) and the **decision
> record** (`flyio-ingestion-autoscale.md`, the *why*). Update this file as
> steps land — it's the at-a-glance status, not the source of truth for design.
>
> Last updated: **2026-06-05**.

Legend: ✅ done · 🟡 in progress · ⬜ not started · 🔬 empirical / needs a real deploy

## Phase 1 — Queue core (single-machine correctness) — ✅ shipped

Plan steps 1, 2, 6, 8 + tests. All zero-Fly-risk; works today on one machine.

- ✅ **1. Schema `claimed_at`** — column in `schema.ts`, idempotent migration + partial
  index `files_claim_idx` in `instrumentation.ts`.
- ✅ **2. Pull queue** — `lib/ingest-queue.ts` (`claimNextFile` atomic `FOR UPDATE SKIP
  LOCKED` + stale reclaim; `drainQueue` worker pool) and `lib/claim-row.ts` (pure row
  mapping). New route `app/api/ingest/claim/route.ts`.
- ✅ **(Phase-1 slice of 3)** `/api/ingest/process` rewired to drive the local
  `drainQueue` with the existing SSE progress events. *Fan-out is Phase 2.*
- ✅ **6. Single images through the queue** — `api/ingest/route.ts` enqueues `pending` via
  `uploadPreCleanedBlob` (like PDF pages); UI no longer marks them done on upload.
- ✅ **8. Cleanup** — `worker.ts` repointed to `/api/ingest/claim` (takes
  `WORKER_NOTE_SET_ID`); deleted `lib/clean-queue.ts`.
- ✅ **Tests** — `lib/claim-row.test.ts` (pure) + `lib/ingest-queue.db.test.ts` (DB).
- ✅ **Resume on reload (UX)** — returning to / reloading an unfinished set, with no live
  upload session in the tab, runs a discover-and-resume loop (`note-set-detail.tsx`):
  while the *note set* is `file_processing` (not the client's view of "known files done"),
  periodic `router.refresh()` surfaces files created after page load (e.g. an in-flight
  PDF split) and a single-in-flight re-kick of `/api/ingest/process` drains them — so it
  keeps surfacing/draining pages the split is still inserting. Stops when Phase 2 starts,
  after a stable all-done window, or (when still 0 files) a few refreshes. A 0-file set is
  shown as the plain dropzone, never a "processing" state — a brand-new "New Note Set" is
  indistinguishable from a not-yet-first-page upload, so we don't mislabel it. Safe to
  re-kick (idempotent claims).
- ✅ **Leave-while-uploading guard (UX)** — while any upload job is still
  `queued`/`uploading`/`splitting` (bytes not fully on the server, or a PDF still
  splitting), leaving loses unlanded work, so we hold the user on the page: a
  `beforeunload` handler guards hard navigation (reload / tab-close / external
  link) and a confirm guards the in-page back link (Next soft-nav doesn't fire
  `beforeunload`). The guard lifts the instant every page has landed as a
  `pending` row — from there the pull queue / resume loop drains safely, so a
  reload is fine. `complete`/`error` jobs don't count.
- ✅ **reextract ↔ queue isolation** — `/api/ingest/reextract` clears `claimed_at` when it
  marks files `processing`, so the queue's stale-claim sweep can't reclaim a file reextract
  is reprocessing inline (which would overwrite the from-raw result with a stale
  cleaned-blob extract). Delete / dev-reset delete whole rows, so `claimed_at` rides along.

## DB test harness — ✅ shipped (added beyond the original plan)

Real ephemeral Postgres so `SKIP LOCKED` / stale sweep test faithfully.

- ✅ `vitest.config.ts` (`@/` alias + globalSetup), `src/test/pg-cluster.ts`,
  `src/test/pg-global-setup.ts`, `src/test/db.ts`. `__setDbForTests` seam in `db/index.ts`;
  `syncSchema()` extracted from `instrumentation.ts`; `drainQueue` `processFile` override.
- ✅ Covers: claim atomicity (concurrent), stale sweep, ordering, scope, drain + failure
  handling, ready-check fires Phase 2 once. Convention documented in `common/SKILL.md`.
- ⬜ **Not covered:** idempotency of `processExtractOnly` *itself* (S3/DB last-write-wins) —
  needs real OCR + storage; the DB-state idempotency it guarantees is covered.

## Phase 2 — Fan-out + width + machine split — 🟡 code/config done, awaiting deploy

Plan steps 3 (remainder), 4, 5, 7. Turns on multi-machine parallelism. **Design decided**
(web/worker process-group split, both scale-to-zero, worker = `performance-4x`) — see the
plan's *Why split web/worker* and step 4. All code + `fly.toml` config has landed; what
remains is the **deploy itself** (one-time worker pool provisioning) and the empirical
tuning that needs a real burst (R2 flycast spread, R4 visibility timeout, boot tax `b`).

- ✅ **3 (remainder). Kick fan-out** — `lib/ingest-fanout.ts` (`getFanoutUrl`,
  `computeFanoutWidth`, `fanOutClaims`) fires `N` fire-and-forget claim requests at
  `CLAIM_FANOUT_URL`. Width `N = clamp(ceil(pending / PAGES_PER_MACHINE), 1, MAX_FLEET)`
  (defaults 10 / 8). Unit-tested (`ingest-fanout.test.ts`). No local drain / ready-check on
  the fan-out path — the workers (last-one-idle) own that.
- ✅ **Server-driven kick** (2026-06-05) — `lib/ingest-kick.ts` `kickProcessing(noteSetId)`
  is the single entry point: counts queued files, then fans out (prod) or starts a
  single-flight background `drainQueue` + ready-check (dev). The **upload route**
  (`/api/ingest`) calls it the moment its `pending` rows land — for the image path and after
  PDF `split_done` — so **processing is driven entirely server-to-server; the client never
  kicks the happy path**. See *Server-driven kick* in the decisions log.
- ✅ **`/api/ingest/process` → recovery re-kick** — reduced from the SSE drain to a thin
  wrapper over `kickProcessing` returning JSON. It's the **thin client re-kick** fallback
  (chosen 2026-06-05): the resume loop in `note-set-detail.tsx` pokes it when a returned-to
  set's drain may have died (workers gone / split still inserting). `processQueue` no longer
  calls it — uploads self-kick.
- ✅ **Progress reporting (R1)** — satisfied by existing DB polling: `useNoteSetState` polls
  `getFileStatuses`/`getNoteSetStatus` every 3s for all non-terminal pages, so per-file
  progress never depended on the kick's SSE (now removed entirely). The client is a pure
  observer; `triggerProcessing`/SSE handling deleted, `pageDone` no longer used here.
- ✅ **Thin web + per-page (source-PDF) fan-out** (2026-06-05) — *found when the first
  real prod upload OOM-killed the web tier*. The web tier was never actually thin: the
  upload route ran PDF split (pdfjs/canvas render) + per-page orient/clean/split inline,
  spiking >1.6 GB and OOMing the `web` VM (exit 137); only OCR had been moved to workers.
  Worse, the natural "one job per uploaded file" fix would serialize the dominant case (a
  100 MB, ~95%-of-pages PDF) on a single worker. Fix: the **page is the unit of work**.
  `/api/ingest` now stores the PDF once as a `source` blob, reads only the page count
  (`getPdfPageCount` — no render), and lands one `pending` page row per page carrying
  `(source_id, source_page_number)`; images land one raw row. A worker claims each page and
  does the whole heavy pipeline itself — render-from-source (`lib/source-cache.ts`, a
  ref-counted per-worker PDF-proxy cache) → orient → clean → split → extract
  (`preparePageAndStore`), multi-voice slices fanned out on the worker. So a big PDF's pages
  spread across the whole pool, self-balancing via `SKIP LOCKED`, and the web tier does no
  rendering/sharp/OCR. New `files.source_id`/`source_page_number` (+ migration) and a
  `source` blob category. SSE event shape preserved → no client change. Build clean; 123
  tests (claim returns source fields; firstClaimRow maps them).
- ✅ **Web VM 1gb→2gb** (2026-06-05, PR #10) — the 1 GB `web` VM OOM-killed even at idle
  boot (Next loads sharp/onnxruntime/pdfjs native bindings); bumped to 2 GB (shared-cpu-1x
  max). Applied live (`fly scale memory`) + persisted in `fly.toml`. Still the right size
  once web went thin (boot baseline, no per-upload spike).
- ✅ **Ready-check race fix** (2026-06-05) — *bug found diagnosing a real multi-PDF upload*:
  the server-driven per-upload self-kick let the drain empty between sequential uploads, so
  `checkNoteSetReady` fired Phase 2 on a partial set (e.g. 2 of 52 files) and never re-ran.
  Fixed with two composing guards: **(a) upload gate** — `note_sets.uploading_until` (new
  column + migration), set/heartbeated by the client via `POST /api/ingest/uploading` and
  bumped defensively by the upload route; `startPipelineIfReady` defers while it's in the
  future. **(b) re-runnable Phase 2** — if files reach `done` after a prior run completed,
  the ready-check resets (`resetNoteSetAnalysis`, shared with reprocess) and re-runs; it
  re-arms itself after each run to catch stragglers, converging when stable. Explicit re-run
  paths bypass the gate. Also fixed `processClaimedFile` leaving `clean`/`orient` stage_runs
  stuck in `processing` on the pre-cleaned path (only `extract` should flip). 5 new DB tests.
- ✅ **4. `fly.toml` process groups** — `web` (`shared-cpu-1x`/1gb) + `worker`
  (`performance-4x`), both `pnpm … tsx server.ts` (role decided by routing); public
  `[http_service]` → web, internal flycast `[[services]]` (port 8080, no handlers,
  `soft_limit=1`/`hard_limit=4`, tcp check) → worker. New `[env]`: `CLAIM_FANOUT_URL`
  (`http://notegruva.flycast:8080`), `MAX_FLEET=8`, `PAGES_PER_MACHINE=10`,
  `CLAIM_VISIBILITY_TIMEOUT=300`, `DB_POOL_MAX=10`. TOML validated. OCR_CONCURRENCY left
  global (inert on web — no `FLY_PROCESS_GROUP` branch needed since web never drains).
- ✅ **4. Pool provisioning** — deployed 2026-06-05; `fly scale count 8 --process-group worker`
  done (8 worker machines, scale-to-zero confirmed). `web` at 2 GB (see OOM fix above).
  `DATABASE_URL` confirmed on the Neon `-pooler` host live (`...-pooler.c-2...neon.tech`).
- ✅ **5. Stale-claim sweep semantics** — `CLAIM_VISIBILITY_TIMEOUT` default 300s, wired in
  the claim query (`lib/ingest-queue.ts`) and surfaced in `fly.toml` `[env]`. Tuning (R4)
  needs a real deploy.
- ✅ **7. Neon ceiling guard** — `Pool({ max: DB_POOL_MAX })` (default 10) bounds per-machine
  connections (`db/index.ts`); `instrumentation.ts` warns at startup if `DATABASE_URL` is a
  non-pooled `.neon.tech` host. Budget documented in `fly.toml` (≈ `MAX_FLEET × DB_POOL_MAX`
  + web). Confirming the live `DATABASE_URL` uses `-pooler` is a deploy check.

## Phase 3 — Polish — 🟡 docs/tests done, deploy-measurement pending

Plan steps 9, 10 (remaining), 11.

- ✅ **9. Docs** — `spec.md` rewritten: new *Ingestion: pull queue & autoscale* section (pull
  queue, claim, `claimed_at` + stale sweep, server-driven kick, fan-out, web/worker split,
  autostart config, client safe-to-leave contract); corrected the stale Neon-HTTP note (now
  pooled WS + `-pooler`) in both the runtime and Database sections; per-slice processing and
  the local worker description updated; env table gained `CLAIM_FANOUT_URL`, `MAX_FLEET`,
  `PAGES_PER_MACHINE`, `CLAIM_VISIBILITY_TIMEOUT`, `DB_POOL_MAX`. Decision record → "implemented"
  still pending the measured boot tax `b` (step 11).
- ✅ **10. Remaining tests** — `ingest-fanout.test.ts` now also covers `getFanoutUrl` (dev/prod
  switch, trailing-slash strip) and `fanOutClaims` (fires N POSTs to the claim endpoint with
  the right body; swallows rejections). Suite: 116 passing. The dev `kickProcessing`
  single-flight + drain is exercised by the existing `drainQueue` DB tests.
- 🔬 **11. Measure boot tax `b`** — time cold-start + Paddle ONNX init per worker after
  deploy; feeds the cost model. Then flip `flyio-ingestion-autoscale.md` to "implemented".

## Empirical / needs a real deploy 🔬

- 🔬 **R2 — flycast fan-out** — verify the claim burst reaches the `worker` group (not
  `web`) and spreads across the pool; tune `soft_limit`/`hard_limit`.
- 🔬 **R4 — visibility timeout** — tune `CLAIM_VISIBILITY_TIMEOUT` against measured
  per-file extract p99.
- 🔬 **onnxruntime threading** — confirm per-machine `OCR_CONCURRENCY` (does one Paddle
  call already saturate >1 core?).

## Decisions log

- **The page is the unit of work; the web tier is thin** (2026-06-05) — a real upload is a
  few files but dominated by one large scanned PDF. Splitting on upload (web) OOMed the web
  VM, and per-*file* jobs would pin that PDF to one worker. So the queue item is the page:
  web stores the PDF once + lands one `pending` page row per page; each worker renders and
  processes its own pages. Spreads render+OCR across the pool; web does no image work.
  Trade-off: workers re-read the source per page — mitigated by free R2 egress, embedded-image
  extract (not canvas render) for scanned pages, and a ref-counted per-worker proxy cache.
- **Server-driven kick** (2026-06-05) — the kick fires server-side from the upload route
  (`/api/ingest` → `kickProcessing`) once `pending` rows land, not from the browser. The
  client only *observes* (DB-status polling). A **thin client re-kick** survives as a
  recovery-only fallback (resume loop → `/api/ingest/process`) for sets whose drain died
  while no tab was driving. Rationale: the browser must not be responsible for whether work
  gets processed; once pages are `pending` the server owns the drain. This also makes the
  "safe to leave once pending" contract real — closing the tab right after upload no longer
  risks an un-started drain.
- **Autostart, not imperative scaling** — concurrency burst = scaling signal (plan).
- **Web/worker process-group split** (2026-06-04) — small `web` + powerful `worker`, both
  scale-to-zero, worker `performance-4x`. Rationale: idle is the real cost; the always-
  reachable surface should be cheap, the OCR box should only exist during a burst.
- **DB test harness on a real ephemeral Postgres** (2026-06-04) — over pglite, because
  only a real postmaster reproduces concurrent `SKIP LOCKED`.
- **Neon already on the pooled WebSocket driver** — de-risks going wide (`spec.md` is
  stale on this; correct it in Phase 3).
