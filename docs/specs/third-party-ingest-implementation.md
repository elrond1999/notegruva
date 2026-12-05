# Third-party note set ingest — implementation plan

Concrete working plan for the third-party ingest feature. Reads as a checklist a developer (or a future Claude session) can pick up and execute milestone by milestone.

> **Update 2026-10-28:** two parts of this design are gone. The noVNC login capture was removed: the only login is the email + password form (`POST /api/external/login/password`). And the sync no longer runs over the director's SSE request: it is queued and run on the server, so the page may be closed. `docs/spec.md` (*Synchronization to an external archive*, *Sync queue*) describes what is built now; where this document disagrees, `spec.md` wins.

This document references — does not restate — the two specs:

- `docs/specs/third-party-ingest.md` — the **architecture** spec. Contracts, runtime decisions, error model, package placement, resolved decisions. The "why".
- `docs/specs/third-party-ingest-styreportalen.md` — the **portal** spec. URLs, selectors, data-model mapping, quirks specific to Styreportalen. The "what".

If a fact lives in either spec, link to it from here rather than copying. If a decision changes, update the spec first, then this plan.

Status: **pre-implementation.** Update milestone checkboxes (`[ ]` → `[x]`) and trim resolved TODOs as work lands.

## Live-portal upload findings (2026-05-08)

Walked through the upload page with browser automation against `https://drift.styreportalen.no/notearchive/upload_notefiles/<id>`. Recorded in detail at `third-party-ingest-styreportalen.md#upload-mechanism-verified-live-2026-05-08`. The short version:

- The portal uploads to **Firebase Storage** (`firebasestorage.googleapis.com/v0/b/styreportalen-drift.appspot.com`) via resumable chunked uploads — **not** a multipart POST to its own backend. Each file = one upload session + ~2 MB chunks.
- A single `setInputFiles([f1, f2, …])` opens N parallel Firebase upload sessions. Verified live with 2 × 16 MB PDFs: 18 firebasestorage POSTs, all 200 OK.
- After upload, the file input is **removed from the DOM**. To add more files in the same session, reload the page.
- Signal that upload is done = the **`Knytt stemmer til fil`** button appears in the Filer card. The portal does **not** auto-redirect to `/noteset/<id>` — we navigate ourselves.
- Files render in `<table class="table">` rows; filenames are inside `<button class="btn-link">` text nodes (so `getByText` works on the entry detail page).

**Failure mode worth defending against**: invalid/malformed PDFs trigger the React state transition (input removed, spinner shown) but **no upload XHR is fired** — the page sits on the loading dots forever. Implication for our code: validate PDFs before `setInputFiles` (open with `pdf-lib`, assert ≥ 1 page) and time-bound the wait for `Knytt stemmer til fil` so we surface a clear error on hang.

## Milestone map at a glance

| # | Milestone | Touches | Demoable on | WorkOS needed |
|---|---|---|---|---|
| M1 | [x] DB schema (`note_sets.external*`, `external_sessions`) | `apps/web/src/db/schema.ts`, `instrumentation.ts` | local | no |
| M2 | [x] `NoteSetSink` interface + `BrowserSink` skeleton + `launchChromium` | `apps/web/src/lib/external/` | local | no |
| M3 | [x] Page objects + `instrument-map.ts` + `pdf-assemble.ts` | `apps/web/src/lib/external/styreportalen/`, `pages/` | local (against real portal) | no |
| M4 | [x] Settings page + local headed-login button | `apps/web/src/app/settings/`, `/api/external/login` | local | no |
| M5 | [x] Ingest route handler `POST /api/ingest/external` (SSE) | `apps/web/src/app/api/ingest/external/` | local end-to-end | no |
| M6 | [x] Note set UI affordances (button, status, banner, home grouping) | `apps/web/src/app/notesett/[id]/`, home page | local end-to-end | no |
| M7 | [x] Fly.io deploy (Dockerfile, `fly.toml`, env) | repo root | Fly | no |
| M8 | [~] noVNC login flow on Fly | new sidecar bits + iframe component | Fly | no |
| M9 | [ ] Failure-mode shakeout | tests / manual scenarios | Fly | no |
| M10 | [x] WorkOS auth gate | `src/proxy.ts`, env vars | local + Fly | yes |

M1–M6 are entirely local. M7 stands up production. M8 is the only piece that genuinely needs the Fly environment to validate. M10 is a prerequisite for treating the deployment as publicly addressable, not for the pipeline working.

**M8 status (`[~]`)**: the code is committed — `novnc-bridge.ts`, the WS proxy in `server.ts`, the `novnc-iframe` component, and the `xvfb`/`x11vnc`/`novnc` Dockerfile deps — but the flow has not yet been validated against a live Fly deploy. That live check folds into M9.

**M10 was pulled ahead of M8/M9 validation** (the spec ordered it last). It has no code dependency on either: it's request-gating in `src/proxy.ts` plus env vars. WorkOS is provisioned; the gate is implemented and builds clean. Pulling it forward means the deployment can be exposed publicly the moment M8/M9 are signed off, rather than waiting on a second auth pass.

See `docs/specs/third-party-ingest.md#implementation-order-when-we-start` for the same list with the rationale.

## Cross-cutting decisions — read once, apply throughout

Anchored in the specs; called out here because every milestone touches at least one.

- **Package placement**: everything under `apps/web/src/lib/external/`. CLI does **not** import this code — see `docs/specs/third-party-ingest.md#package-placement`.
- **Browser launcher**: a single `launchChromium({ headless })` (`apps/web/src/lib/external/launcher.ts`). Headed only in the local-login flow and in noVNC. Everything else is headless.
- **Concurrency**: one ingest at a time per VM. In-memory mutex on the string `'browser'`, plus a Postgres advisory lock on `noteSetId` for cross-VM safety. Login takes the same mutex. Spec: `third-party-ingest.md#concurrency`.
- **Abort**: every ingest call accepts `AbortSignal`. After every awaited Playwright step the sink calls `checkAborted(signal)` which throws `IngestAbortedError` if cancelled. The portal entry created so far is left in place — no auto-rollback. Spec: `third-party-ingest.md#error-handling`, `third-party-ingest.md` resolved decision "Cancel mid-flow".
- **SSE pattern**: match the existing reextract/ingest SSE pipe (search `apps/web/src/app/api/ingest/` for the precedent). Progress events are objects shaped `{ type: 'step', step: string, fileIndex?: number, total?: number }`. Closing event carries `{ type: 'done' | 'failed', externalUrl?, error? }`.
- **Errors**: custom classes from `apps/web/src/lib/external/errors.ts`. Never throw raw `Error`. List: `SessionExpiredError`, `RemoteValidationError`, `UploadFailedError`, `RemoteRateLimitError`, `IngestAbortedError`, `UnexpectedRemoteShapeError`. On failure the sink sets `debug` on the error (step, URL, debug bundle id); see `third-party-ingest-styreportalen.md#debugging-a-failed-sync`.
- **TypeScript**: strict, never `any`, ESM with `.js` import suffixes (project rule from `CLAUDE.md`).
- **Selectors**: `getByRole` / `getByLabel` / `getByText` first; CSS only when nothing else works and only inside one page-object module.

---

## M1 — DB schema

Adds the columns + table the rest of the work needs.

**Files**
- `apps/web/src/db/schema.ts` — drizzle column + table additions.
- `apps/web/src/instrumentation.ts` — idempotent DDL guarded by `IF NOT EXISTS`. Follow the pattern already in the file (DO blocks for enums, `CREATE TABLE IF NOT EXISTS`, column-level guards).

**Schema delta**

```ts
// schema.ts additions
export const externalIngestStatusEnum = pgEnum("external_ingest_status", [
  "idle", "running", "failed", "done",
])

// On noteSets:
externalId: text("external_id"),
externalUrl: text("external_url"),
externalIngestedAt: timestamp("external_ingested_at", { withTimezone: true }),
externalIngestStatus: externalIngestStatusEnum("external_ingest_status").notNull().default("idle"),
externalIngestError: jsonb("external_ingest_error"),

// New table:
export const externalSessions = pgTable("external_sessions", {
  orgId: text("org_id").notNull(),
  portal: text("portal").notNull(),
  storageState: jsonb("storage_state").notNull(),
  capturedAt: timestamp("captured_at", { withTimezone: true }).notNull().defaultNow(),
  lastSeenValidAt: timestamp("last_seen_valid_at", { withTimezone: true }),
}, (t) => ({ pk: primaryKey({ columns: [t.orgId, t.portal] }) }))
```

**Acceptance**
- `pnpm dev` starts cleanly; `instrumentation.ts` applies the new DDL idempotently against an already-running DB.
- A manual `INSERT` into `external_sessions` and a manual `UPDATE` to `note_sets.externalId` both succeed.
- Column types and enum match `third-party-ingest.md#idempotency--re-runs`.

---

## M2 — `NoteSetSink` interface + `BrowserSink` skeleton

The contract every caller depends on. No portal logic yet.

**Files**
- `apps/web/src/lib/external/types.ts` — `NoteSetSink`, `IngestPayload`, `IngestOptions`, `IngestResult`, `SessionStatus`, `IngestProgress`. Verbatim from `third-party-ingest.md#layers` (item 1).
- `apps/web/src/lib/external/launcher.ts` — `launchChromium({ headless })`.
- `apps/web/src/lib/external/errors.ts` — the six error classes listed in cross-cutting.
- `apps/web/src/lib/external/browser-sink.ts` — class skeleton implementing `NoteSetSink`. `ingest()` returns a not-implemented error for now; `verifySession()` rehydrates `storageState` and probes the sentinel.
- `apps/web/src/lib/external/session-store.ts` — `loadSession(orgId, portal)` / `saveSession(orgId, portal, storageState)` reading/writing the new `external_sessions` table.
- `apps/web/src/lib/external/mutex.ts` — in-memory `'browser'` mutex with `acquire()` / `release()`.

**Acceptance**
- `pnpm -r build` passes with no `any`.
- A scratch `pnpm tsx` script can `import { BrowserSink } from "@/lib/external/browser-sink"`, instantiate it, call `verifySession()`, and get `SessionExpiredError` (because `external_sessions` is empty) — which is the expected pre-login state.

---

## M3 — Page objects, instrument map, PDF assembler

The portal-touching code. This is where `third-party-ingest-styreportalen.md` is the operating manual.

**Files** (`apps/web/src/lib/external/`)
- `pdf-assemble.ts` — `assemblePdf(pages: { png: Buffer }[]): Promise<Buffer>`. Uses `pdf-lib`. A4 portrait, fit-to-page with white background. Math from `third-party-ingest-styreportalen.md#pdf-page-size`.
- `styreportalen/instrument-map.ts` — Notegruva `assignedInstrument.group` → portal `Instrumentgruppe`. Hand-written lookup, fallback `Annet`. Stemme list per gruppe: capture during this milestone by walking the live portal (open question 1 in both specs).
- `styreportalen/voice-label.ts` — `formatVoiceLabel(assigned)` per `third-party-ingest-styreportalen.md#filename-convention-on-the-portal`.
- `styreportalen/pages/login.ts` — `LoginPage` (sentinel only — no automated form fill in v1; that lives in the login-capture flow).
- `styreportalen/pages/create.ts` — `CreatePage`: `fillMetadata(payload)`, `submit()`. Includes the `pickOrCreateInCombobox` helper (`third-party-ingest-styreportalen.md#combobox-interaction-react-select`).
- `styreportalen/pages/upload.ts` — `UploadPage`: `defuseBeforeUnload()`, `uploadAll(pdfs)`, `waitForRowsAppeared(filenames)`.
- `styreportalen/pages/entry.ts` — `EntryPage`: `openEditModal(filename)`, `assignVoices(rows)`, `readBackUrl()`, `delete()`.
- `styreportalen/portal-sink.ts` — composes the page objects into the end-to-end ingest flow listed at `third-party-ingest-styreportalen.md#end-to-end-ingest-flow` (steps 1–10). This is the body of `BrowserSink.ingest()`.

**Selector source of truth**: `third-party-ingest-styreportalen.md#selectors-at-a-glance`. Each `fragile`-marked selector becomes a `// TODO(stability):` comment in the page object so we can grep them later.

**Acceptance**
- Calling `BrowserSink.ingest(payload)` with a manually captured `storageState` and a small payload (one PNG, one voice) creates a real entry in Styreportalen, with title set, composer/arranger filled if provided, and one notefil tagged with the right (gruppe, stemme).
- Re-running with `note_sets.externalId` already set keeps the entry and uploads only new or changed parts (superseded 2026-10-20; was "deletes the old entry first"; `third-party-ingest-styreportalen.md#re-ingest-policy`).
- `assemblePdf` produces a valid PDF that opens in macOS Preview and renders the source PNGs centred on white A4 pages.
- `instrument-map.ts` covers every value of `assignedInstrument.group` we currently emit (cross-check by grepping the parser output / DB).

**Open during M3**
- Stemme list per gruppe (open question 1).
- `Slett notefil` confirm-dialog wording (open question 4 in `third-party-ingest-styreportalen.md`).

---

## M4 — Settings page + local headed-login button

Minimal UI to capture `storageState`. Local-mode only at this point.

**Files**
- `apps/web/src/app/settings/page.tsx` — single section "Tilkoblinger" with a "Logg inn på Styreportalen" button + status text ("Ikke logget inn" / "Logget inn — siste fornyelse <ts>"). Match Radix UI patterns already in the app.
- `apps/web/src/app/api/external/login/route.ts` — POST handler. When `process.env.NOTEGRUVA_LOCAL === "1"`:
  1. Acquire `'browser'` mutex.
  2. `launchChromium({ headless: false })`, open `https://drift.styreportalen.no/room/owFvtNPNcJ53bndQfXRN`.
  3. Poll the sentinel every 1 s with a 10-minute timeout.
  4. On detection: `context.storageState()` → `saveSession('sbsk', 'styreportalen', state)`, close browser, release mutex, return 200.
  5. On timeout / abort: close browser, release mutex, return 408.

  Production (Fly) path is wired in M8.
- `apps/web/src/app/_components/connection-status.tsx` (or similar) — small client component that polls/SSE-streams the login status while it's running.

**Acceptance**
- `NOTEGRUVA_LOCAL=1 pnpm dev` → click button → real Chromium pops up on the desktop → director logs in → window closes → settings page reflects "Logget inn — <ts>" within a couple seconds.
- `external_sessions` row exists with non-trivial `storageState`.
- `BrowserSink.verifySession()` now returns `valid` against the captured session.

---

## M5 — Ingest route handler with SSE progress

The endpoint the UI calls. Composes M2/M3.

**Files**
- `apps/web/src/app/api/ingest/external/route.ts`:
  - `POST /api/ingest/external` body: `{ noteSetId: string }`.
  - Validate preconditions: `pipelineStatus === 'done'` AND `title` is non-empty (decision in `third-party-ingest.md#resolved-decisions`). 400 with structured body otherwise.
  - Take Postgres advisory lock on `hashtext(noteSetId)`. If another ingest is running on this VM (mutex held) or another VM (advisory lock held), 409.
  - Set `externalIngestStatus = 'running'`, `externalIngestError = NULL` immediately.
  - Load note set + ordered files; for each `instrument`/`cover` file fetch the cleaned PNG buffer from blob storage (use `apps/web/src/lib/blob.ts`).
  - Build `IngestPayload`. Drop `overview` files (`third-party-ingest-styreportalen.md#cover-and-overview-handling`).
  - Stream SSE: yield `{ type: 'step', step: 'rehydrate' }`, `{ type: 'step', step: 'create-entry' }`, `{ type: 'step', step: 'upload', fileIndex, total }` per PDF, `{ type: 'step', step: 'assign-voices' }`, then `done` or `failed`.
  - On success: persist `externalId`, `externalUrl`, `externalIngestedAt`, `externalIngestStatus = 'done'`.
  - On `IngestAbortedError`: write `externalIngestStatus = 'idle'` (or `'failed'` with reason="aborted" — pick one and document; lean toward `'idle'` so the button re-enables).
  - On other errors: write `externalIngestStatus = 'failed'`, `externalIngestError = { code, message, step, fileIndex, total, url, bundleId }`.

**Acceptance**
- `curl -N -X POST localhost:3000/api/ingest/external -d '{"noteSetId":"<id>"}'` produces the expected SSE stream and ends with a real Styreportalen URL.
- A second concurrent request returns 409 immediately.
- Killing the curl mid-flight aborts on the server (`page.close()` in `finally`); `externalIngestStatus` returns to `'idle'`.

---

## M6 — Note set UI affordances

Wires the existing detail/home pages to the new endpoint.

**Files**
- `apps/web/src/app/notesett/[id]/page.tsx` — add the "Last opp til Styreportalen" button. Disabled with tooltip when preconditions fail (`third-party-ingest.md#resolved-decisions` "Ingest preconditions"). When `externalIngestStatus = 'running'`, swap for the inline progress banner with "Avbryt".
- A new `<IngestBanner />` client component listening to the SSE stream and rendering "Laster opp til Styreportalen… (N / M filer)".
- Toast handling on success/failure (`completion notice` decision; existing toast infra). On `SessionExpiredError`, the toast text is "Sesjon utløpt" with a "Logg inn på nytt" link to `/settings` (`session-expired UX` decision).
- Home page card list (`apps/web/src/app/page.tsx` or its data source): group "un-ingested" first, "ingested" below; disable the per-card upload button while another ingest is running anywhere (decision "Concurrent ingest").
- Failed-ingest indicator: small badge on the detail page card, click to see the structured error.

**Acceptance**
- End-to-end: open a note set in `pnpm dev`, click "Last opp", watch the banner progress, see the success toast, click the link to verify the entry on Styreportalen.
- Disabling logic: deleting the title disables the button with the right tooltip.
- Cancel button cleanly stops mid-ingest (the entry created so far stays put — verify in the portal).

---

## M7 — Fly.io deploy

First time the code runs anywhere but localhost.

**Files**
- `Dockerfile` (repo root) — based on `mcr.microsoft.com/playwright:v<version>-noble`, which already ships Chromium + system deps + Node. Adds pnpm via corepack and the M8 noVNC bridge bits (`xvfb`, `x11vnc`, `websockify`) up front so M8 needs no Dockerfile changes.
- `.dockerignore` (repo root).
- `fly.toml` — single VM, `vm.size = "performance-1x"`, `primary_region = "arn"`, `auto_stop_machines = "stop"` + `min_machines_running = 0` (workload is weekly/monthly — cold start is acceptable).
- Drop the three `export const maxDuration = 300` declarations on `apps/web/src/app/api/ingest/{route,process/route,reextract/route}.ts` — dead annotations on Fly.io.
- Env-var migration: copy DATABASE_URL, AWS_*, S3_*, BLOB_PATH_PREFIX, etc. into `fly secrets`. Non-secret values (S3_BUCKET, S3_REGION, BLOB_PATH_PREFIX, DEFAULT_STORAGE_MODE) live in `[env]` of `fly.toml`.

**Acceptance**
- `fly deploy` succeeds; `fly logs` shows the app booted; `/` responds.
- The local headed-login flow obviously will not work on Fly yet (no display) — that's M8.
- A direct cURL of `/api/ingest/external` against the Fly URL fails fast with `SessionExpiredError` because no session has been captured on this deployment yet — proves the rehydrate path runs.
- Deployment URL is treated as a soft secret (no DNS, no public link) until M10.

---

## M8 — noVNC login flow on Fly

Productionises login capture.

**Files**
- `apps/web/src/lib/external/novnc-bridge.ts` — `startBridge()` boots `Xvfb :99`, `x11vnc` against it, `websockify` exposing 6080→5900. Returns a one-time signed URL valid ~10 min. `stopBridge()` tears them down. (Binaries already installed in the M7 Dockerfile.)
- `apps/web/src/app/api/external/login/route.ts` — production branch: launch Chromium with `DISPLAY=:99`, start the bridge, return the bridge URL to the client. Same polling-for-sentinel logic as M4; on detection, save state and tear down.
- `apps/web/src/app/_components/novnc-iframe.tsx` — a noVNC client (e.g. `noVNC` JS package) embedded in an iframe pointed at the bridge URL.

**Acceptance**
- Fly deployment + click "Logg inn på Styreportalen" in the iframe → live Chromium visible → director logs in → iframe closes → `external_sessions` populated on Fly.
- A second login click works (no zombie Xvfb / x11vnc processes).
- Browser/VNC ports are not bound to the public Fly interface (verify with `fly ssh console` + `ss -ltn`).

**Open during M8**
- Concrete noVNC bridge implementation choice (open question 4, parent spec). Validate on Fly during this milestone.

---

## M9 — Failure-mode shakeout

Adversarial pass before declaring v1 done.

Run each scenario manually against the Fly deployment; document each as a one-paragraph note in this file under an "Observed failure modes" section so we have a starting point for tests later.

- Kill the ingest tab mid-flow → server cleanup happens, status returns to `idle`.
- Expire the session in DB by stamping garbage into `storageState` → ingest fails with `SessionExpiredError`, toast deep-links to `/settings`, re-login fixes it.
- Truncate Title to empty between page load and click → button disabled.
- Submit a malformed `noteSetId` → 404 with structured body.
- Force the portal to 5xx (block its domain in DevTools network panel mid-upload) → `UploadFailedError`, the half-created entry is preserved (decision: no rollback), toast says so.
- Two ingests in quick succession on different note sets → second 409s.
- Director triggers re-ingest on an already-ingested set → same entry, only new or changed parts uploaded, `externalId` unchanged.

---

## M10 — WorkOS auth gate ✅

App-level auth via WorkOS AuthKit. Implemented; pulled ahead of M8/M9 validation (see the milestone-map note). Built with `@workos-inc/authkit-nextjs@^4.1.1`.

**Files (as built)**
- `apps/web/package.json` — `@workos-inc/authkit-nextjs`.
- `apps/web/src/proxy.ts` — the gate. Next 16 renamed `middleware.ts` → `proxy.ts` and runs it in the **Node.js runtime by default**, so all `WORKOS_*` are read at request time from the container env (Fly secrets) — no secrets baked into the image. `authkitProxy({ middlewareAuth: { enabled: true, unauthenticatedPaths: ['/callback', '/api/health'] } })`. The matcher excludes Next internals, public static assets, and `/novnc/*`.
- `apps/web/src/app/callback/route.ts` — `handleAuth({ returnPathname: '/notesett' })`. The WorkOS dashboard redirect URI points here.
- **Routing**: `/` is the public landing (sign-in CTA; redirects authenticated users to `/notesett`); the app home (note-set archive) moved from `/` to `apps/web/src/app/notesett/page.tsx`. Internal home links + `revalidatePath('/')` calls were repointed to `/notesett`.
- `apps/web/src/app/layout.tsx` — now async; renders the app chrome (pipeline indicator, reset, sign-out) only for a signed-in session, so the public landing doesn't fire session-gated requests. Brand links to `/notesett` when signed in, else `/`.
- **Machine-to-machine**: `/api/ingest/claim` is exempt from the session gate (worker drain, no session) and instead guarded by a shared `INGEST_CLAIM_TOKEN` header, sent by the fanout caller (`apps/web/src/lib/ingest-fanout.ts`). Without this the WorkOS gate would 302 the worker's claim POSTs and break ingest.
- **Org attribution (enforced tenant boundary)**: note sets are a hard per-organization boundary. `note_sets.org_id` is **NOT NULL** — every set is stamped at creation with the WorkOS org of the creating session via `getOrgId()` in `apps/web/src/lib/auth.ts` (the session's `organizationId` claim when present, else the user's sole org membership via the WorkOS API, cached). Every session-reachable read, server action, and API route is org-scoped through the helpers in `apps/web/src/lib/note-set-access.ts` (`requireNoteSetOrgId` / `requireFileOrg`, which derive the caller's org from `getOrgId()` and 404 anything outside it — files are scoped transitively via their parent note set, including `/api/files/[id]/image`). Out-of-org access returns **404**, never leaking that the id exists. The worker drain (`/api/ingest/claim`, token-authed, no session) and the rest of the pipeline spine (`ingest-kick` → `ingest-queue` → `note-set-ready` → `run-dedupe`/`run-analyze`, plus `pipeline-log`, `reprocess`, and the Styreportalen `portal-sink`) carry the org id explicitly and org-scope their `note_sets` writes; for the worker the org is read from the note-set row it claims (the note set is the unit of authorization, fixed at creation). The Styreportalen session store and the detail page now key on the session org (the hardcoded `sbsk` is gone). The only intentionally cross-org path is the director-only `/api/dev/reset` "wipe the dev database" tool. Cross-org isolation is covered by `apps/web/src/lib/note-set-access.db.test.ts`.
- **Org selection (multi-org users)**: the active org is the WorkOS `organizationId` session claim. `resolveOrgContext()` (`apps/web/src/lib/auth.ts`) returns `ok` (claim present, or the user's only org), `select` (belongs to several, none active yet), or `none` (no membership). The root layout renders the app only for `ok`; `select` shows a forced picker (`app/_components/org-picker.tsx`) and `none` the contact-support message. The header shows an org switcher (`app/_components/org-switcher.tsx`) when the user belongs to >1 org. Both call the `selectOrganization` server action (`app/_components/org-actions.ts`), which validates membership and calls AuthKit's `switchToOrganization` to re-mint an org-scoped session and redirect into `/notesett`. Memberships (with names) come from `listMemberships()` — `userManagement.listOrganizationMemberships({ statuses: ["active"] })`, cached per user for the process lifetime (a newly-added membership shows after the next restart; the *active* org is session-based so switching is immediate). Multi-org users are never silently attributed to an arbitrary org (the prior "first membership" fallback is gone).
- `apps/web/src/lib/auth.ts` — `assertDirector()` / `directorGuard()` / `NotDirectorError`. 403s unless the session holds the WorkOS `admin` role on its organization membership — the role claim from `withAuth()` when present, else the membership's role via the WorkOS API (cached per user). Roles are managed in the WorkOS dashboard, not in our env or DB (this replaced the earlier `DIRECTOR_EMAIL` env check).
- The destructive dev routes (`/api/dev/reset`, `/api/dev/pipeline`) call `directorGuard()` first; non-director sessions get 403. The Styreportalen upload routes (`/api/external/login/password`, `/api/ingest/external`, `/api/ingest/external/check`, `/api/ingest/external/bulk`) call `memberGuard()`: any member of the org may upload (since 2026-12-01).
- `apps/web/src/app/layout.tsx` + `_components/auth-controls.tsx` — `AuthKitProvider` wrapper and a top-bar "Logg ut" control showing the director email.
- `Dockerfile` + `fly.toml [build.args]` — `NEXT_PUBLIC_WORKOS_REDIRECT_URI` is baked at build time (Next inlines `NEXT_PUBLIC_*`; it's a non-secret URL). The secret `WORKOS_*` values stay runtime-only.
- `fly.toml` health check — repointed from `/` to `/api/health` so the probe stays a 200 once `/` redirects anonymous traffic to sign-in.

**Auth is enforced everywhere, including local dev** — there is no env-based escape hatch. `WORKOS_API_KEY` / `WORKOS_CLIENT_ID` must be set (locally in `.env.local`, on Fly as secrets) for the app to run; without them the first request 500s ("WorkOS requires either an API key or a clientId"). `pnpm dev` refreshes them from Fly on every start (`pnpm env:pull --dev`). The other two are dev-local and never pulled: `NEXT_PUBLIC_WORKOS_REDIRECT_URI` (localhost callback) and `WORKOS_COOKIE_PASSWORD`, which `scripts/env-pull.sh` defaults to a fixed non-secret dev value — it is only the local encryption key for the session cookie, never verified against WorkOS, so a Fly-less start no longer dies on "cookie password ... at least 32 characters". The only auth value that stays optional locally is `INGEST_CLAIM_TOKEN`, since the dev drain runs in-process and never hits the HTTP claim endpoint.

**Custom-server caveat**: `/novnc/*` and the WS `/api/external/login/vnc` are handled by `server.ts` before Next's pipeline, so the proxy never sees them. They stay protected by the one-time bridge token, which is only minted by the (now gated) `/api/external/login`.

**Deploy steps (manual, once)**
- WorkOS dashboard: set the redirect URI to `https://notegruva.no/callback`; provision the director account and give its organization membership the `admin` role (director-only routes check this role, no env var involved); keep sign-up disabled / membership invitation-only; set the sign-out redirect.
- Fly: attach the custom domain — `fly certs add notegruva.no` and point DNS (A/AAAA or CNAME per `fly certs show`) at the app. The redirect URI's host must resolve to this deployment.
- `fly secrets set WORKOS_API_KEY=… WORKOS_CLIENT_ID=… WORKOS_COOKIE_PASSWORD=… INGEST_CLAIM_TOKEN=…` (cookie password ≥ 32 chars: `openssl rand -base64 32`; claim token any high-entropy string, shared by the web + worker groups).
- `NEXT_PUBLIC_WORKOS_REDIRECT_URI` is already wired via `fly.toml [build.args]`; no secret needed for it.

**Acceptance**
- [x] Anonymous request to any gated route redirects to WorkOS sign-in (proxy gate, builds clean). — _live verification pending the same Fly pass as M8/M9._
- [ ] Director account signs in, lands on the Notegruva home page, ingest works as before. — _verify on Fly._
- [ ] The deployment URL can be advertised publicly without exposing the noVNC or ingest routes. — _verify on Fly._

---

## Conventions for this document

- Keep milestone status in sync with reality: `[ ]` → `[x]` after a milestone genuinely demos end-to-end.
- When a milestone resolves an open question, **delete it from the spec** (don't move it here) — the spec stays canonical.
- "Observed failure modes" in M9 is an append-only log; entries become test names later.
- If a milestone reveals a missing piece in either spec, update the spec in the same change as the implementation work.
