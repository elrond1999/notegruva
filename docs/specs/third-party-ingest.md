# Third-party note set ingest

Status: **draft / pre-implementation**. This spec describes how Notegruva pushes a finished note set into an external portal that has no public API. Read `docs/use-cases.md` and `docs/spec.md` first for surrounding context. This document is the source of truth for the ingest client; update it as part of any change that alters its contract or architecture.

> **Update 2026-10-28:** two parts of this design are gone. The noVNC login capture was removed: the only login is the email + password form (`POST /api/external/login/password`). And the sync no longer runs over the director's SSE request: it is queued and run on the server, so the page may be closed. `docs/spec.md` (*Synchronization to an external archive*, *Sync queue*) describes what is built now; where this document disagrees, `spec.md` wins.

## Goal

After a director has reviewed a note set in Notegruva and is satisfied with the cleaned files, page categories, and instrument assignments, they trigger a one-click ingest. Notegruva pushes the note set into the external portal — uploading each file, filling in metadata (title, composer, arranger, etc.), and recording the external ID/URL back on the `note_sets` row so the entry is linked.

The portal has no public API. It only offers a web UI behind a login. Our ingest client therefore drives a real browser. The client is structured so that **when (if) the portal exposes an API, swapping the implementation is a one-file change**.

## Scope

In scope for the first iteration:

- One note set at a time, manually triggered from the note set detail page.
- File upload + metadata form-fill + read-back of the resulting URL/external ID.
- Run from both the developer's local machine **and** the production-hosted Notegruva (Fly.io, see "Runtime").
- Persisted login session (no re-auth per ingest), captured via an in-app noVNC dance.
- Surfacing structured failures (session expired, upload rejected, network error) to the UI.

Out of scope for now:

- Bulk/backfill (the architecture should not preclude it, but tuning for hundreds of sets is a follow-up).
- Replaying / undoing a botched ingest.
- Automated 2FA / SSO challenge handling. The design assumes a one-time interactive login captures session state; re-auth is a manual operation when state expires.

## Runtime

**Decision (2026-05-07): the entire Notegruva web app runs on Fly.io as one long-running Node container.** Vercel was the original target but the browser-automation requirements (long-lived Chromium, persistent state, in-app noVNC for login) are awkward to nothing on a stateless serverless platform. The migration off Vercel is small — the codebase has minimal Vercel-specific coupling:

- `@neondatabase/serverless` HTTP driver in `apps/web/src/db/index.ts` continues to work on a long-lived process; can later be swapped to plain `pg` with pooling for efficiency.
- Three `export const maxDuration = 300` declarations on existing ingest routes are dead annotations on Fly.io and can be removed.
- No edge runtime, no `@vercel/*` packages, no Vercel KV / Edge Config.

Fly.io gives us:

- A real Firecracker VM, not a Lambda function. Long-running. Persistent `/tmp` between requests as long as the VM is up.
- No 250 MB function-bundle limit. Full Playwright + bundled Chromium (~280 MB on disk) ships in the Docker image without `@sparticuz/chromium` gymnastics.
- No 15-minute or 300-second hard cap on requests.
- Scale-to-zero is on (`auto_stop_machines = "stop"`, `min_machines_running = 0`). Expected workload is one ingest per week or month, so a multi-second cold-start on the first request is acceptable — paying for a warm VM 24/7 is not.
- The same VM that serves the web UI hosts the Chromium that drives the portal — same origin, same auth boundary, no cross-service trust dance.

**Stormkit was considered and rejected.** It is an open-source Vercel-clone running on AWS Lambda — same ~250 MB unzipped / 15-minute Lambda ceilings — and it dropped managed Next.js SSR support in May 2023; full Next.js only runs on the self-hosted Stormkit edition. For browser automation it points users at Browserless as an external paid service. Nothing it offers helps our use case; Fly.io is unambiguously better.

**Browserbase / Browserless / hosted-browser SaaS were considered and rejected** — preference is free / self-hosted (per the user). Could be revisited if Fly.io operations prove painful.

Database stays on Neon. Blob storage stays on S3.

## Constraints

| Constraint | Implication |
|---|---|
| Free / self-hosted only | We launch our own Chromium. No Browserbase / Browserless dependencies. |
| Fly.io VM memory: 1–2 GB practical for a small instance | One Chromium context per VM; no parallel ingests inside one process. |
| Single deploy target on Fly | The web UI and the browser automation share a process, container, origin, and auth surface. |
| Portal UI may change without notice | Selectors must be resilient (role-based, text-based) and isolated to a single page-object module so breakage is local. |
| Future API swap | The client must be hidden behind an interface so a future `ApiSink` can replace `BrowserSink` without touching call sites. |

## Library choice

**Decision: full `playwright` (the meta-package, with bundled browser binaries), targeting Chromium.**

- We're no longer constrained by serverless function size, so we drop `playwright-core` + `@sparticuz/chromium` in favour of the standard `playwright` package, which manages browsers itself.
- Browser binary install (`npx playwright install --with-deps chromium`) runs as a Dockerfile step at image-build time, baked into the production image. No runtime download.
- `playwright` is preferred over `puppeteer` for: better auto-wait semantics, `getByRole` / `getByLabel` locators (more resilient to DOM churn on a portal we don't control), and Microsoft-funded maintenance.
- `rebrowser-patches` is only relevant for sites with aggressive bot detection (Cloudflare, DataDome). Our target is a logged-in private portal — we skip it unless we hit a wall.

Local development uses the same `playwright` API. The first `pnpm install` triggers the same browser download once on the dev machine. Headed mode is opt-in via `HEADED=1`.

## Architecture

### High level

```
                     ┌────────────────────────────┐
note set detail UI ──► POST /api/ingest/external  │
                     │  (Route Handler, Fly VM)   │
                     └─────────────┬──────────────┘
                                   │
                                   ▼
                     ┌────────────────────────────┐
                     │ NoteSetSink                │  ← interface
                     │   ingest(payload) → result │     (apps/web/src/lib/external/types.ts)
                     └─────────────┬──────────────┘
                                   │
                  ┌────────────────┼─────────────────────┐
                  ▼                                      ▼
        ┌──────────────────┐                  ┌──────────────────┐
        │ BrowserSink      │                  │ ApiSink (future) │
        │  (Playwright)    │                  │                  │
        └──────────────────┘                  └──────────────────┘

settings UI ───► /api/external/login (WebSocket) ───► long-lived Chromium
   │                                                    + noVNC bridge
   ▼
[iframe: live Chromium showing portal login page]
   │ user logs in interactively
   ▼
storageState captured → external_sessions row updated
```

### Layers

1. **`NoteSetSink` interface** (`apps/web/src/lib/external/types.ts`)
   The single contract between Notegruva's pipeline and any external system. Today's implementation is `BrowserSink`; tomorrow's is `ApiSink`. Call sites depend only on the interface.

   ```ts
   export interface NoteSetSink {
     ingest(payload: IngestPayload, opts: IngestOptions): Promise<IngestResult>
     // Optional probes the UI uses for the "session valid?" indicator.
     verifySession(): Promise<SessionStatus>
   }

   export interface IngestPayload {
     noteSetId: string
     title: string
     composer: string[]
     lyricist: string[]
     arranger: string[]
     recordingArtist: string[]
     // Cleaned, ready-to-upload files in display order. Cover first, then
     // overview pages, then instrument pages grouped by instrument.
     files: ReadonlyArray<{
       fileName: string                  // "Trumpet 1 - voice 1.png"
       contentType: string               // "image/png"
       contentBuffer: Buffer
       pageCategory: 'cover' | 'overview' | 'instrument'
       assignedInstrument: AssignedInstrument | null
     }>
   }

   export interface IngestOptions {
     signal?: AbortSignal
     onProgress?: (step: IngestProgress) => void
   }

   export interface IngestResult {
     externalId: string
     externalUrl: string
     ingestedAt: Date
   }
   ```

2. **`BrowserSink`** (`apps/web/src/lib/external/browser-sink.ts`)
   Owns the high-level ingest flow: rehydrate session → navigate → upload → fill metadata → submit → read result. Composed of small page-object modules, one per portal screen (`LoginPage`, `UploadPage`, `MetadataPage`, …) so when the portal changes only one file moves.

3. **Single Playwright launcher** (`apps/web/src/lib/external/launcher.ts`)
   Replaces the earlier two-driver split (no longer needed without serverless). One function:

   ```ts
   export async function launchChromium(opts?: { headless?: boolean }) {
     return chromium.launch({ headless: opts?.headless ?? true })
   }
   ```

   `headless: false` is used only by the noVNC login flow (see "Login capture"). Everything else runs headless.

4. **Page objects** (`apps/web/src/lib/external/pages/*.ts`)
   One class per logical screen. Each owns its selectors and exposes high-level operations:

   ```ts
   class UploadPage {
     constructor(private page: Page) {}
     async open(): Promise<void> { /* nav */ }
     async uploadFile(buffer: Buffer, filename: string): Promise<void> { /* … */ }
   }
   ```

   Selectors prefer `getByRole`, `getByLabel`, `getByText` in that order. Avoid CSS/XPath that depend on layout. Each operation has a single, documented "success signal" (a network response, a confirmation toast, a URL change) — never `waitForTimeout`.

5. **Session state**
   Stored as a `storageState` JSON blob on a new `external_sessions` table. On every `BrowserSink.ingest` call:
   - Load JSON from DB.
   - `browser.newContext({ storageState })`.
   - Hit a "logged-in sentinel" URL (e.g., the dashboard). If we land on a login page, throw `SessionExpiredError`.
   - Run the ingest flow.
   - Re-snapshot `context.storageState()` and write it back, so refreshed cookies are retained.

6. **Login capture flow (noVNC)** (`apps/web/src/app/api/external/login/route.ts` + `apps/web/src/lib/external/login-session.ts`)

   The director clicks **Logg inn på Styreportalen** in a Notegruva settings page. Flow:

   1. The route handler launches a **headed** Chromium instance on the Fly VM via `launchChromium({ headless: false })` and opens the portal's login URL.
   2. A small noVNC bridge (e.g., `x11vnc` + `websockify` running as sidecar processes started lazily) exposes the X display behind a one-time signed WebSocket URL valid for ~10 minutes.
   3. The settings page mounts a noVNC iframe pointed at that URL. The director sees a live Chromium showing Styreportalen's login page and logs in interactively, including any 2FA / SSO prompts.
   4. The route polls `page.url()` and the session sentinel. When login is detected, it captures `context.storageState()`, writes it to the singleton `external_sessions` row, closes the browser, tears down the noVNC sidecar.
   5. The settings page swaps the iframe out for "Logget inn — siste fornyelse <timestamp>".

   Session refresh uses the same flow when a later ingest hits `SessionExpiredError`. The director clicks the settings page button again and re-authenticates.

   Per-VM concurrency: only one login session at a time. Multiple ingests are also serialised (see "Concurrency"), so this fits the existing constraint.

7. **Ingest entry point** (`apps/web/src/app/api/ingest/external/route.ts`)
   - Loads the note set + ordered file list.
   - For each file, fetches the **cleaned** buffer from blob storage.
   - Builds `IngestPayload`.
   - Calls `sink.ingest(...)` with an `AbortController.signal`.
   - Streams progress to the UI via SSE (matching the existing reextract pattern).
   - On success, writes `externalId` / `externalUrl` / `ingestedAt` onto `note_sets` and returns.
   - On failure, writes nothing destructive; surfaces the structured error.

### Idempotency & re-runs

A note set may be re-ingested (e.g., a missing part turned up after a first ingest, or a better scan of a page replaced a poor one). Policy: **send the difference** (changed 2026-10-20, was "delete the entry and create a fresh one"). The entry and its `externalId` are kept; `note_sets.external_parts` records what each earlier sync uploaded per part, and the sink uploads only parts that are new or whose pages changed, replacing the old file of a changed part. Parts gone from Notegruva are never deleted remotely. In-portal additions (audio files, comments) survive. Portal-specific details: `third-party-ingest-styreportalen.md#re-ingest-policy`.

`note_sets` gains:

| Column | Type | Notes |
|---|---|---|
| `externalId` | `text` nullable | Portal's primary identifier for the entry. |
| `externalUrl` | `text` nullable | Direct link the UI can show. |
| `externalIngestedAt` | `timestamptz` nullable | Last successful ingest. |
| `externalIngestStatus` | enum: `idle \| running \| failed \| done` | UI state. |
| `externalIngestError` | `jsonb` nullable | Structured error from the last failed run. |

A new `external_sessions` table holds login state, keyed by org for forward-compat:

| Column | Type | Notes |
|---|---|---|
| `orgId` | `text` primary key | The WorkOS org id (was hard-coded `'sbsk'` until 2026-10-28). |
| `portal` | `text` | Currently `'styreportalen'`. Allows per-org-per-portal sessions if we ever target multiple portals from the same org. Composite PK `(orgId, portal)`. |
| `storageState` | `jsonb` | Playwright `storageState` JSON. |
| `capturedAt` | `timestamptz` | Last successful capture. |
| `lastSeenValidAt` | `timestamptz` nullable | Last time we hit the sentinel and got a logged-in response. |

These migrate via the existing `instrumentation.ts` idempotent-DDL pattern (see `docs/spec.md`).

### Concurrency

For now: **one ingest at a time per VM**. A simple in-memory mutex keyed on `noteSetId` rejects overlapping calls. Cross-VM concurrency is prevented by a Postgres advisory lock on `noteSetId`.

We do not run multiple browser contexts in parallel inside one VM: a single Chromium with one context is plenty for the documented use case (one note set at a time, manually triggered), and the Fly VM memory budget is tight.

The login flow takes a separate exclusive lock — no ingest can run while a login is in progress, and vice versa. Both lock the same `'browser'` mutex.

### Error handling

Custom error classes, all exported from the sink module so callers can branch on them:

- `SessionExpiredError` — storage state is invalid; UI prompts director to re-run the login flow from settings.
- `RemoteValidationError` — the portal rejected the form (missing field, invalid value). Includes which field if scrapable.
- `UploadFailedError` — a file upload step failed (timeout, 5xx, etc.).
- `RemoteRateLimitError` — the portal returned 429 or otherwise asked us to back off.
- `IngestAbortedError` — user cancelled.
- `UnexpectedRemoteShapeError` — the page layout doesn't match what page objects expect; almost always means the portal changed and selectors need updating.

A failed sync or portal read stores a debug bundle (a cleaned Playwright trace, a screenshot, the page's role tree, the step and URL it was on, the console tail) and reports to Sentry, so debugging a flake or a portal UI change doesn't require re-running. See `third-party-ingest-styreportalen.md#debugging-a-failed-sync`.

## Local vs production runtime details

### Local (`pnpm dev`)

- `pnpm install` runs Playwright's postinstall, fetching the Chromium binary into `~/Library/Caches/ms-playwright`.
- `launchChromium({ headless: !process.env.HEADED })` — set `HEADED=1` to see what's happening when debugging page objects.
- The noVNC login flow is unnecessary locally because `headless: false` already pops a real Chromium window in front of you. The settings page detects "running locally" via `process.env.NOTEGRUVA_LOCAL=1` and renders a "Logg inn lokalt" button that just opens a real headed window instead of the iframe.
- Talks to the same Neon Postgres and the same blob storage (S3 or local) production uses.

### Production (Fly.io)

- Dockerfile installs Chromium and its system deps as part of the image build:

  ```Dockerfile
  RUN apt-get update && apt-get install -y \
      chromium-deps... \
      x11vnc xvfb websockify \
      && rm -rf /var/lib/apt/lists/*
  RUN pnpm install --frozen-lockfile
  RUN npx playwright install --with-deps chromium
  ```

- `fly.toml`: single VM, 2 GB memory baseline (provisioned `vm.size = "performance-1x"` or equivalent to leave headroom for Chromium).
- The noVNC login flow uses an `Xvfb` virtual display + `x11vnc` exporter + `websockify` to bridge VNC ↔ WebSocket. All bundled in the same image; started lazily by the login route handler.
- The noVNC bridge listens on a port that is **only** exposed via Fly's internal network; the public route is the websocketed endpoint inside the Next.js app. WorkOS app-level auth has now landed (M10, see "Resolved decisions"), but note the WS upgrade `/api/external/login/vnc` is handled by `server.ts` before Next's proxy — so it is gated indirectly: the one-time bridge token it requires is only minted by the (proxy-gated) `/api/external/login` route, never by an anonymous request.
- Env vars: `DATABASE_URL`, `S3_*`, `BLOB_PATH_PREFIX`, etc. (existing).
- Secrets: stored in Fly's secret store. The portal credentials themselves never leave the director's browser; only `storageState` cookies live in our DB.

## Package placement

Two competing options; recommendation below.

| Option | Where the sink lives | Pros | Cons |
|---|---|---|---|
| A. Inside `apps/web/src/lib/external/` | Lives next to other pipeline I/O code (`run-dedupe.ts`, `process-and-store.ts`). | Browser automation depends on DB + blob storage, which already live in the web app. No new package boundary to maintain. | CLI can't reuse it without an `apps/web` dependency (which the CLI has avoided). |
| B. New package `@notegruva/external` | New `packages/external/`. | CLI can import it. Reusable across runtimes. | Browser automation drags Playwright + DB + storage into a "core" package, which violates the current "core has no I/O" rule. |

**Recommendation: Option A.** The CLI is not in the ingest path; the operator triggers ingest from the web UI. When/if the CLI grows an `external ingest <noteSetId>` command, it can call the same Route Handler over HTTP — keeping the heavy dependency tree out of CLI startup is a feature, not a bug.

## Resolved decisions

These were captured during the 2026-05-07 portal walkthrough; see `docs/specs/third-party-ingest-styreportalen.md` for the portal-specific details.

- **Runtime**: the whole Notegruva app runs on **Fly.io** in a single long-running Node container. Vercel was the original target but its serverless model is a poor fit for browser automation; the codebase has minimal Vercel-specific coupling so the migration is small.
- **Scale-to-zero**: on. `auto_stop_machines = "stop"`, `min_machines_running = 0`. Expected workload is one ingest per week or month; a multi-second cold start on the first request is fine, paying for a warm VM 24/7 is not. Revisit if directors ever report cold-start friction.
- **Browser library**: full `playwright` (with bundled Chromium binaries via `npx playwright install`), not `playwright-core` + `@sparticuz/chromium`.
- **App-level auth**: **WorkOS AuthKit for Next.js** (`@workos-inc/authkit-nextjs`), **implemented** (M10). The gate lives in `apps/web/src/proxy.ts` — in Next 16 the renamed `middleware.ts` runs in the Node.js runtime by default, so the `WORKOS_*` secrets are read at request time from the Fly env, not baked into the image (only the non-secret `NEXT_PUBLIC_WORKOS_REDIRECT_URI` is a build arg). Anonymous requests redirect to WorkOS sign-in; the ingest and login routes (plus the destructive `/api/dev/*` routes) additionally assert the session holds the WorkOS `admin` role on its organization membership (`assertDirector()`/`directorGuard()` in `apps/web/src/lib/auth.ts` — the session's role claim when present, else the membership role via the WorkOS API, cached per user; roles are managed in the WorkOS dashboard, replacing the earlier `DIRECTOR_EMAIL` env check). Sessions are WorkOS-managed cookies — no separate session model in our DB. **Auth is enforced everywhere, including local dev** — there is no env-based escape hatch; `WORKOS_*` must be set for the app to run. **Custom-server caveat**: `/novnc/*` and the WS `/api/external/login/vnc` are served by `server.ts` before Next's pipeline, so the proxy never sees them; they stay protected by the one-time noVNC bridge token, which is only minted by the (gated) `/api/external/login` route. **Health check**: Fly's probe was repointed from `/` to `/api/health` (allowlisted) so it stays a 200 once anonymous traffic is redirected. **Routing model**: `/` is the only session-free page — a public landing that shows a sign-in CTA for anonymous visitors and redirects authenticated users to `/notesett`, which is the app home (the note-set archive, moved off `/`). Sign-in returns to `/notesett` (`handleAuth({ returnPathname })`). Every other page and API route requires a session via the proxy. **Machine-to-machine exception**: `/api/ingest/claim` (the worker drain, fanned out server-side over flycast with no user session) is exempt from the session gate and instead authenticated by a shared `INGEST_CLAIM_TOKEN` header — necessary because the route is also reachable on the public web service. **Org attribution (enforced)**: note sets are a hard per-organization boundary. `note_sets.org_id` is **NOT NULL**, stamped at creation from the session via `getOrgId()` (`apps/web/src/lib/auth.ts`). Every session-reachable read/write is org-scoped through `apps/web/src/lib/note-set-access.ts` (`requireNoteSetOrgId` / `requireFileOrg`); out-of-org access 404s rather than leaking existence, and files are scoped transitively via their parent note set (incl. `/api/files/[id]/image`). The worker drain and the pipeline spine carry the org id and org-scope their `note_sets` writes (the worker derives it from the note-set row it claims). The Styreportalen session store and the note-set detail page now key on the session org — the hardcoded `sbsk` is gone. `/api/dev/reset` is the only intentional cross-org path (director-only DB wipe). **Org selection**: the active org is the WorkOS `organizationId` session claim; `resolveOrgContext()` classifies the session as `ok` / `select` (multi-org, none chosen) / `none`. The root layout shows a forced org picker for `select` and an org switcher in the header for users with >1 org; both call the `selectOrganization` action, which re-mints an org-scoped session via AuthKit's `switchToOrganization`. Multi-org users are no longer silently bound to an arbitrary org.
- **Target portal**: Styreportalen (`drift.styreportalen.no`), a Norwegian band/club admin SaaS. The Notearkiv module is where note sets land.
- **Portal auth**: email + password. (Two SSO options exist — Tutti, "mobil" — but we standardise on email/password.) Session sentinel is DOM-based since the URL doesn't change after login. Session lifetime to be measured in production.
- **Metadata model**: per-set, with notefiler attached. Each notefil can carry one or more (Instrumentgruppe, Stemme) tags.
- **Re-ingest**: send the difference into the same entry. See "Idempotency & re-runs" above.
- **Multi-org**: single-org only for the foreseeable future, but `external_sessions` is keyed by `orgId` (the WorkOS org id since 2026-10-28, `'sbsk'` before) so multi-org is a future migration, not a refactor. No `orgs` table yet; no `note_sets.orgId` yet.
- **Login capture UX**: triggered from a web settings page button in Notegruva. The button opens an in-page noVNC iframe showing a live Chromium running on the Fly VM with the Styreportalen login page open; the director logs in interactively in the iframe; storageState is captured server-side and persisted.
- **Ingest preconditions**: the "Last opp til Styreportalen" button is enabled only when `pipelineStatus = 'done'` **and** `title` is non-empty. Otherwise it shows disabled with a tooltip explaining what's missing.
- **Empty credits**: if `composer[]` is empty, leave Komponist blank in the portal. Same for Arrangør. No "Ukjent" placeholder; no auto-derivation. Director can edit in-portal if needed.
- **Audit trail**: latest state only on `note_sets`. No separate `ingest_runs` history table for v1. The structured `[pipeline]` log stream is the diagnostic surface for debugging individual runs.
- **Trigger model**: ingest is **always manual**. The director clicks the button after reviewing. No auto-publish on pipeline completion in v1; revisit if directors start asking for it.
- **Cancel mid-flow**: an "Avbryt" button is available while an ingest is running. Clicking it cascades the `AbortController` — the next `checkAborted()` yield throws `IngestAbortedError`. The portal entry created up to the abort point is **left in place**; the director may finish the upload manually in Styreportalen or delete the entry there. We do not attempt automatic rollback on abort (cleanup itself can fail and orphan entries; honesty is cleaner than fragile self-healing).
- **Settings page**: minimal. A new `/settings` route with one section, "Tilkoblinger" (Connections), containing the Styreportalen login button + status. Future settings get added when needed; no placeholder sections.
- **Completion notice**: in-app toast on success or failure when the SSE stream closes. No email, no tab-title manipulation. Director must have a Notegruva tab open to see it.
- **Session-expired UX**: when ingest fails with `SessionExpiredError`, the toast says "Sesjon utløpt" with a "Logg inn på nytt" link that deeplinks to `/settings`. After re-login, the director re-clicks "Last opp"; we don't auto-resume.
- **Progress placement**: while an ingest runs, an inline banner sits at the top of the note set detail page showing "Laster opp til Styreportalen… (N / M filer)" and an "Avbryt" button. The file gallery below remains visible. No modal, no side panel.
- **Concurrent ingest**: only one ingest runs at a time per VM. While one is in flight, the "Last opp til Styreportalen" button on other note sets is disabled with a tooltip ("En annen import kjører"). The UI knows about the in-flight ingest via the `externalIngestStatus = 'running'` row state, queried alongside the home-page card list.

## Open questions

1. **Stemme-per-Instrumentgruppe map**: capture the full mapping during implementation (walk each gruppe in the live portal). Land it as `apps/web/src/lib/external/styreportalen/instrument-map.ts`.
2. **Session lifetime**: unknown. Observe in production and document.
3. **Surface portal-only fields in Notegruva UI**: Sjanger, Forlag, Vanskelighetsgrad, Plassering are blank in v1. Revisit if directors ask.
4. **noVNC bridge implementation**: pick a concrete library. Candidates: `xvfb-run` + `x11vnc` + `websockify`, or `@hapi/nes` for the Next.js side, or a minimal hand-rolled WebSocket-VNC proxy. Validate on Fly during implementation.

## Implementation order (when we start)

1. **DB migration**: `note_sets.externalId / externalUrl / externalIngestedAt / externalIngestStatus / externalIngestError`. New `external_sessions` table keyed by `(orgId, portal)`.
2. **`NoteSetSink` interface + minimal `BrowserSink` skeleton + `launchChromium` helper.** Locally headed for development.
3. **Page objects**: `LoginPage` (sentinel only) → `CreatePage` → `UploadPage` → `EntryPage` (read-back). One per portal screen.
4. **Login capture UI (local mode)**: settings page button that, when running locally, just opens a headed Chromium for the director to log in. Enough to test end-to-end ingest without the noVNC plumbing.
5. **Ingest route handler `POST /api/ingest/external`** with SSE progress.
6. **Note set UI affordance**: "Last opp til Styreportalen" button (preconditions wired up), status indicator on the detail page, failed-ingest indicator, home-page grouping (un-ingested first, ingested below).
7. **Fly.io migration**: Dockerfile (Chromium + system deps + Playwright), `fly.toml`, env-var migration, deploy. Verify ingest works end-to-end against a fresh deploy. Until M8/M9 are signed off the deployment URL is still treated as a soft secret — not advertised, not linked from anywhere public — even though the WorkOS gate (step 10) is now in place.
8. **noVNC login flow on Fly**: install `xvfb` + `x11vnc` + `websockify`, wire the route handler, build the iframe component.
9. **Failure-mode shakeout**: kill mid-ingest, expire session mid-ingest, supply a malformed payload, simulate portal 500s, etc.
10. **WorkOS auth gate** ✅ (pulled ahead of 8/9): `@workos-inc/authkit-nextjs` in `apps/web/src/proxy.ts` (Node-runtime proxy) gates every route; `WORKOS_*` set locally and as Fly secrets; director account asserted on the login/ingest routes. See the M10 section in `third-party-ingest-implementation.md` for the full file list and the manual WorkOS-dashboard + `fly secrets` steps.

Steps 1–6 work locally on macOS without touching Fly. Step 7 stands up the production environment. Step 8 is the only piece that genuinely needs the Fly environment to validate end-to-end; up to that point, headed local Chromium is good enough for development. Step 10 is intentionally last and is a prerequisite for treating the deployment as publicly addressable, not for the ingest pipeline itself working.
