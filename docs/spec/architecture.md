# Architecture

Part of the technical specification. The index is `docs/spec.md`.

## Runtime environments

The application runs in three distinct environments. The core processing logic lives in shared packages and is invoked identically across all runtimes — only the I/O boundary (storage, database, scheduling) differs.

### Web app (Next.js on Fly.io)

The primary runtime. A Next.js 16 App Router application packaged as a Docker image and deployed to Fly.io.

- **Container**: extends `mcr.microsoft.com/playwright:<ver>-noble` so Chromium, Node, and the Playwright system libraries come pre-baked. The image also installs `poppler-utils` and `tesseract-ocr` (+ `eng`/`nor` language packs) for PDF extraction and OCR. Tesseract comes from `ppa:alex-p/tesseract-ocr5` (5.5.x), not noble's stock 5.3.4 — the orient vote thresholds are tuned against 5.5.x confidence scores (the Homebrew engine on dev machines), and 5.3.4 reads sparse continuation pages at ~⅓ the confidence, silently dropping the tesseract rescue vote. CI installs from the same PPA so tests exercise the prod engine.
- **Custom server** (`apps/web/server.ts`): wraps Next.js on port 8080 so error reporting starts before Next boots, running work gets to finish or hand itself back on the stop signal, and the machine's uptime is recorded (see *Deploys and shutdown*). The `sync` machine stops itself through the same shutdown path (see *Synchronization* → *Sync queue*).
- **Three process groups, one app** (`fly.toml`, see *Ingestion: pull queue & autoscale* below): a small **`web`** group (`shared-cpu-1x`, 2 GB) serves the UI/reads/uploads and fires the processing kick but does no rendering, sharp, OCR or Chromium (uploads just land `pending` rows; `launchChromium` refuses to run in the `web` group); a powerful **`worker`** group (`performance-4x`, 8 GB RAM, 4 vCPU) runs only the drain — all the heavy per-page work (render, orient, clean, split, OCR); and one small **`sync`** machine (`performance-1x`, 4 GB) runs every Chromium the app starts: the Styreportalen sync queue, the check before an upload and the portal login, so Chromium never slows the pages on `web`. Until 2026-12-13 the check and the login still ran on `web`: the check used up the shared vCPU's balance in two minutes, the machine was throttled, `/api/health` timed out and the app showed the "gjør seg klar" splash while the check itself timed out. Its CPU is dedicated because Fly throttles a shared vCPU to 1/16 once its burst balance is spent, which Chromium does in about 2 minutes: on a shared machine a long sync ran throttled and the portal's pages loaded too slowly for the sync's waits (2026-11-11). All run the same image/command — the role is decided by which service routes the request. `web` uses `auto_stop_machines = 'stop'` with `min_machines_running = 0`, so it scales to zero between use and cold-starts on the next request; `worker` and `sync` also start on a request (a claim or a kick over flycast) but stop themselves once their queue has been empty a while, since their work runs with no request open (see *Ingestion: pull queue & autoscale* → *Workers own their lifetime* and *Synchronization* → *Sync queue*). Async work that outlives a response can still be cut short by VM shutdown (a deploy, auto-stop, a crash); every kind of work is built to be taken again elsewhere, see *Deploys and shutdown* below and *Synchronization* → *Sync queue*. The worker is `performance-4x` because OCR throughput (the dominant ingest cost) is gated by `OCR_CONCURRENCY`, which is CPU-bound; see `docs/ocr-vlm-analysis.md` for the analysis and the post-deploy concurrency-tuning procedure.
- **Server Components** fetch data directly from the database (no API layer for reads).
- **Server Actions** handle mutations (create note set, update metadata, delete files).
- **Route Handlers** handle file upload (with SSE streaming for progress), the pull-queue claim/kick endpoints, file serving, and pipeline diagnostics.
- **No per-request duration limit**: native binaries (poppler, tesseract), on-disk temp files, and long-running pipeline work are all available. Buffers-in-memory remains the default style where convenient, but it's a performance choice now, not a runtime-compatibility requirement.
- **Database**: PostgreSQL via Drizzle ORM over **node-postgres** (`drizzle-orm/node-postgres` with a `pg.Pool`, `db/index.ts`), so any Postgres host works. A bounded pool (one per machine, `max = DB_POOL_MAX`) reuses a small set of sockets instead of opening one connection per query, essential once ingest fans out across a worker pool, where an old per-query HTTP driver exhausted ephemeral ports (`EADDRNOTAVAIL`). `DATABASE_URL` must point at the host's PgBouncer pooler (Neon: the `-pooler` host; PlanetScale: port 6432) so total connections across the fleet stay bounded; `instrumentation.ts` warns at startup if it doesn't.
- **Blob storage**: S3 by default (`DEFAULT_STORAGE_MODE=remote`), local filesystem available for development.

#### Offline cold-start splash

The `web` group scales to zero (`min_machines_running = 0`), so a returning user's first request after an idle period pays a VM cold start — the browser would otherwise show a blank page for the seconds it takes Next.js to boot. The origin can't fill that gap (it's what's booting), so a **service worker** (`apps/web/public/sw.js`, registered in production by `ServiceWorkerRegister` in the layout) carries the message instead:

- On a warm visit it precaches a self-contained splash (`apps/web/public/offline.html`) plus its display font (`public/fonts/fraunces-latin-var.woff2`, the exact Fraunces subset `next/font` ships) — no external requests, so the wordmark and greeting render in the real serif with zero network even fully offline. The font is declared `style: normal` and slanted with CSS `font-style: italic`, exactly mirroring the app's faux-italic `.brand-mark`.
- On a navigation it races the network against `NAV_TIMEOUT_MS` (3s). A warm server wins and the real page loads untouched; on a cold start the timeout wins and the worker returns the cached splash instantly while the original navigation request stays in flight (it *is* the wake signal).
- The splash greets by the visitor's local clock (Norwegian, time-of-day) with a "getting ready" line ("Notegruva gjør seg klar …", then a line that says it may be an update on its way in and that the notes are safe; the wording claims no single cause, because the same splash shows for a cold start, a deploy and a slow server, and it does not promise that all work is saved, because an action in flight may be lost), polls `GET /api/health` (a body-less, no-store liveness probe that does no DB work), and reloads into the real app the moment the machine answers.
- After two auto-reloads within a minute it parks on "Notegruva svarer tregt akkurat nå … Prøv igjen om litt." with a manual retry. The text stays neutral because the splash shows for any navigation over 3 s or any 5xx: a live but busy server gets it too, not only a deploy.

Only returning users carry the worker, so this naturally scopes to them; a first-time visitor falls back to the plain cold-start wait. Bump the `CACHE` constant in `sw.js` when the splash changes so clients drop the stale precache on activate.

The service worker only covers **hard** document navigations. A user looking at an *already-loaded* (stale) tab who clicks a `<Link>` (a client-side RSC fetch), calls `router.push`, or submits a Server Action gets none of that — the request hangs against the cold VM and the UI just sits there; the SW can't help, since returning HTML for an RSC/action request would corrupt it. `ColdStartGuard` (`apps/web/src/app/_components/cold-start-guard.tsx`, also production-only) handles that case from the client: it passively watches same-origin app requests (without altering them — long-lived `/api/ingest` SSE, `/api/external`, image and static routes are excluded), and when a *user-initiated* one stalls past a threshold it confirms the machine is actually down by probing `/api/health`. Only then does it portal the same splash over the page, poll health, and resume — navigating to the clicked link's destination, or reloading — once the machine answers. The health probe is the gate that stops a merely-slow-but-alive server from ever flashing the splash. The splash's design (layout, greeting, dot animation) is mirrored by the `WakingScreen` React component (`apps/web/src/app/_components/waking-screen.tsx`) so it can be iterated in Storybook (`waking-screen.stories.tsx`); `offline.html` is the canonical served copy and the two must be kept in visual sync.

Opened from the iOS home screen, the app runs standalone (`metadata.appleWebApp.capable` in `layout.tsx`) and iOS shows a static launch image while the page loads: the pixel note centered on paper, one PNG per iPhone screen size in `apps/web/public/splash/` (iOS only uses an exact size match). The size list is `apps/web/src/lib/splash-screens.ts`; `.claude/skills/brand/build-splash.mjs` draws the images from it. This is separate from the cold-start splash above: iOS removes the launch image at first paint, and a cold VM after that still gets `offline.html`. `/splash/` is excluded from the auth gate in `proxy.ts`.

**Page images.** The bucket is private (see *S3 provider*), so a browser can only load a page image by a signed link. The server puts one in every page it builds: the page data for thumbnails, covers and the lightbox carries a signed link per image kind (`preview`, `display`, `cleaned`, `raw`), and the browser loads it straight from the bucket, so these images never reach the web machine. A link opens one object, is signed in the server with no database read, and is made for a fixed 12-hour window: every link for an image signed in the same window is the same, so the browser cache keeps working, and it is valid for 24 hours. The page's `v` version token, which changes on every edit, is part of the signed link. Why: on 2026-12-13 and 2026-12-14 the image requests, 100 to 640 a minute, used up the web machine's CPU and members got the splash; and a public object could be read by anyone who had its address.

The image route `/api/files/[id]/image?variant=…&v=…` (`fileImageUrl` in `lib/file-image.ts`) stays as the fallback. It checks the org, reads the file row and answers with a 302 to a fresh signed link, with `Cache-Control: private` (12 hours with a `v` token, so the cached redirect never outlives the link; five minutes without). The browser goes there when a signed link fails to load (a tab open past its expiry), for the two short lists that show few images (the rescan list, the pages a gather would move), for `original` (404 after 7 days), for the image editor's `editableImageUrl` (its canvas needs the bytes from this origin, so the route streams them) and for `raw-full`. With local storage (development, Storybook) every image uses the route. The lightbox loads in proximity order: the voice on screen loads first, then `useProximityPreload` (`app/_components/use-proximity-preload.ts`) warms the big image of every other page, nearest voice first and three at a time, until the whole set is in. Moving to another page rebuilds the queue from the new position. Each big image shows its small `preview` first (usually cached by the thumbnail strip) and swaps to the `display` image (at most 1,600 px wide, about 200 KB) when that arrives; the preloader warms the same `display` images. The full cleaned page (a scan at full size, median 3474 × 4660 px and 2.9 MB, measured 2026-12-13) is asked for only when a page is zoomed. A page without a `display` image (`files.display_blob_url` empty) falls back to the cleaned page: its page data carries the `cleaned` link in the `display` place. `pnpm ops backfill-display-images` makes the missing ones.

### Marketing site (static, on Cloudflare Pages)

The public landing surface is a separate **static** site (`apps/marketing`,
[Astro](https://astro.build/)) served VM-less from
[Cloudflare Pages](https://pages.cloudflare.com/) — no Fly machine in the request
path. It lives on the apex `notegruva.no`; the dynamic Next.js app moved to
`app.notegruva.no`. (An earlier iteration targeted a public Tigris bucket; we
moved to Pages because the apex is already on Cloudflare, so apex serving and TLS
are native — no cross-provider custom-domain verification or cert dance.)

- **Why split it out**: the `web` group scales to zero, so an anonymous visitor
  reading a landing page would otherwise cold-start an app machine. None of
  the app's request-time machinery (WorkOS auth, DB-backed SSR, Server Actions,
  the custom `server.ts`) survives `output: export`, so only the
  marketing surface can go static. With it on Pages, the cold-start cost falls
  only on signed-in users, who expect a brief wake.
- **Content**: one page (`src/pages/index.astro`) — a full marketing landing
  that doubles as the product's public value proposition (it tracks
  `docs/use-cases.md` *Purpose / Workflow / Use cases*). Visible copy is
  **Norwegian** (the audience is Norwegian korps, orkestre, kor, musikk-/
  kulturskoler and kirkemusikk): a hero ("Digitaliser noteark — automatisk"),
  a *Hva Notegruva gjør* section, a four-step *Slik fungerer det* flow, a
  feature grid, a *Bygd for* audience list, an FAQ, and a *Prøv Notegruva*
  section. **"Prøv gratis"** and **"Logg inn"** are absolute links to
  `${PUBLIC_APP_URL}/login` (default `https://app.notegruva.no`), since the
  actual sign-in flow lives on the app domain; a new account with no
  organization lands on the free demo (see *Demo orgs*). **"Send e-post"** is a
  `mailto:` to the contact inbox (`hei@notegruva.no`) for full access.
- **Discoverability (SEO + LLM)**: the page is built for search crawlers and
  LLM answer engines. The visible copy stays Norwegian, but the metadata is
  **bilingual** (NO + EN): `description`/`keywords`, Open Graph + Twitter Card
  tags (with `og:locale` `nb_NO` and an `en_US` alternate), a `canonical`, and
  a JSON-LD `@graph` of `WebSite` + `Organization` (carrying the contact email)
  + `SoftwareApplication` (feature list, audience, free-demo `Offer`) +
  `FAQPage` (the FAQ array is the single source for both the visible `<details>`
  and the structured data, so they never drift). `public/robots.txt` (allow-all
  + sitemap pointer) and `public/sitemap.xml` ship as static assets.
- The brand styling is a hand-copied subset of the app's tokens with
  Radix variables resolved to literals (mirrors `apps/web/public/offline.html`);
  the Fraunces wordmark font is self-hosted, so there are zero external
  requests. No React runtime, auth, app chrome, `ColdStartGuard`, or service
  worker ship.
- **Build & deploy**: `pnpm --filter @notegruva/marketing build` emits a static
  `dist/`; `pnpm deploy:www` runs `npx wrangler@4 pages deploy`, which reads the
  project name and output dir from `apps/marketing/wrangler.toml`. Wrangler is
  run via `npx` (not a workspace dependency) so its Cloudflare-published deps
  don't trip the `minimumReleaseAge` cooldown. No Dockerfile, no `fly.toml`.
  Astro emits real per-route HTML, and Pages serves `404.html` for misses, so no
  SPA fallback is needed. Prod publishes via `.github/workflows/pages-deploy.yml`
  (push to `main` touching `apps/marketing/**`).
- **PR previews**: `.github/workflows/marketing-preview.yml` deploys each PR that
  touches `apps/marketing/**` to a Pages preview on branch `pr-<number>` (a deploy
  to any non-production branch is published as a preview), reusing the prod
  project + secrets, and posts/updates a sticky comment with the
  `pr-<number>.notegruva-marketing.pages.dev` link so reviewers needn't run the
  site locally. `.github/workflows/marketing-preview-teardown.yml` deletes those
  deployments when the PR closes (via the Cloudflare API, since wrangler can't
  delete by branch). Both need repo secrets, so they're effective only for
  same-repo PRs (fork PRs get no preview).
- **DNS**: the apex `notegruva.no` is bound to the Pages project as a custom
  domain in the Cloudflare dashboard; Cloudflare provisions the apex record and
  TLS cert automatically (same provider as the zone). `www → apex` is a Redirect
  Rule. `app` CNAMEs to the Fly app.
- **Redirect-URI change**: WorkOS and `fly.toml`'s
  `NEXT_PUBLIC_WORKOS_REDIRECT_URI` now point at
  `https://app.notegruva.no/callback`. On the app domain `/` is no longer a
  page — `apps/web/src/app/page.tsx` redirects signed-in users to `/notesett`
  and anonymous visitors to `/login`.

See `docs/plans/static-marketing-site.md` and `apps/marketing/README.md`.

### Email worker (Cloudflare Worker)

`apps/email-worker` is a Cloudflare **Email Worker** bound to the ingestion domain's catch-all route. It is the transport half of the email ingestion channel and holds no policy: it buffers `message.raw`, parses the MIME with `postal-mime`, and POSTs the envelope addresses + subject + body + attachments to the app's `/api/ingest/email` as `multipart/form-data`, then turns the app's verdict into an SMTP answer (`message.setReject(reason)` on refusal, so the sender gets a real bounce). Deployed with `pnpm deploy:email`; setup and the one-time routing rule live in `apps/email-worker/README.md`. Failures here reach the operator through `@notegruva/log` + `@sentry/cloudflare` — see *Operational alerting*, which also explains why the Worker needs `nodejs_als`. See *Email ingestion*.

### SFTP gateway (Fly app)

`apps/sftp-gateway` is a small long-running Node process, deployed as its own Fly app (`notegruva-sftp`), that printers upload scans to over SFTP. It is the transport half of the SFTP ingestion channel and, like the email Worker, holds no policy: it checks logins against the web app, buffers each uploaded file to a temp file, and POSTs it to `/api/ingest/sftp/upload` when the printer closes it. When the app says a batch will be quiet at a given time, the gateway sets a timer and calls `/api/ingest/sftp/close` then. Built on `ssh2` (MIT). It runs one always-on `shared-cpu-1x` machine (`min_machines_running = 1`), because its timers must outlive the printer's connection, and needs a dedicated IPv4 address, since Fly's shared IPv4 only carries HTTP. Setup lives in `apps/sftp-gateway/README.md`. Locally, `pnpm dev:sftp` runs it against the dev web app with a generated host key and a fixed dev token; the production host key and token are never pulled to a developer machine. See *SFTP ingestion*.

### OMR service (Fly app)

`apps/omr` is a small Python service, deployed as its own Fly app (`notegruva-omr`), that reads the music on a page with homr and answers with the page's **bar facts**: for each bar its rhythm, attack positions, dynamic marks and pitch classes, plus the key and where each system starts. Like the SFTP gateway it holds no policy and never sees an org, a set or a title. It asks the web app for work (`POST /api/omr/claim`, shared secret `OMR_SECRET`), downloads the cleaned page from the path in the answer (`GET /api/omr/page?file=<id>`, which serves a page only while the service has it claimed), reads it, and posts the bar facts or the failure to `/api/omr/result`. A failure is named by its kind only (`NoStaffs`, `PageTimeout`, an error's class name), never by its message. A page that takes more than four minutes is given up. Without `OMR_SECRET` in the web app the four routes answer 404.

homr's own output (MusicXML, its log, a teaser image) holds the notes of the page. It stays in a temp folder that is deleted after each page, everything homr prints is thrown away, and the service logs page ids, timings and the kind of a failure only.

It has no always-on machine and nothing connects to it (no Fly service). The web app starts one machine (`performance-2x`, 4 GB) through the Machines API when it queues reading work (`lib/omr-machine.ts`, with `OMR_MACHINES_TOKEN`, a deploy token of the OMR app: the web app's own token does not reach another app). The service stops itself after two minutes with nothing to claim, like a worker, and after four hours whatever happens. It has no database, so when it stops it tells the web app how long it lived (`POST /api/omr/stopped`), and the web app writes its `machine.life` row. homr's ONNX sessions are held to two threads each: with its defaults every session uses every core.

The periodic sweep (`/api/ingest/sftp/sweep`) is the safety net (`sweepMusicPass`): it starts the machine again while pages wait, makes the verdicts for a batch whose last answer was lost, and gives up a page that has waited two hours, so nothing waits for ever when the machine cannot start.

### CLI (local Node.js)

A thin command-line wrapper (`@notegruva/cli`) for batch processing outside the web app. Runs on the developer's machine with full filesystem access.

- Delegates to `@notegruva/core` for all processing.
- Uses the local filesystem as storage — reads from `data/inbox/`, writes to `data/library/`.
- No database — filesystem-as-database with deterministic naming: `<song-slug>--arr-<arranger-slug>/<instrument-slug>-<voice>.ext`.

### Operator commands (local Node.js)

`pnpm ops <command>` runs a command from `apps/web/src/ops/` on the owner's machine, against the environment in `apps/web/.env.local` (production after `pnpm env:pull`). They live in the web app because they use its database and storage code. A command that writes is a dry run until `--execute`, and every write goes through `ctx.apply`, which only reports in a dry run. Flags are typed (`@commander-js/extra-typings`, a dev dependency like the rest of this tooling). How to write one: `defineOpsCommand` in `src/ops/define.ts` and the `ops-cli` skill.
- Has access to system binaries (poppler for PDF splitting, native tesseract). The Fly container installs the same binaries, so the CLI and web app no longer diverge on this axis.
- Run during development: `npx tsx packages/cli/src/index.ts <command>`.

### Worker (local development polling)

A polling process (`apps/web/worker.ts`) that drives the file-processing queue during local development.

- Polls `POST /api/ingest/claim` (the pull-queue drain endpoint) in a loop, scoped to `WORKER_NOTE_SET_ID`.
- Configurable concurrency via `WORKER_CONCURRENCY` (default: 4).
- Can target a remote URL via `WORKER_TARGET` for hybrid local-worker + remote-app setups.
- Not needed in production — the `worker` process group already drains the queue. Useful as an extra claim consumer in dev/hybrid setups (any number of consumers is safe; the claim is `FOR UPDATE SKIP LOCKED`).

## Dependency policy

The Fly+Docker runtime removes most technical limits on which packages we can ship: native binaries, system services, long-lived processes, and on-disk work are all available. The remaining constraint is **legal**. Notegruva is open source under AGPL-3.0-only (`LICENSE`, public repository) and runs as a hosted service that organizations pay for. So every dependency must have a license that lets its code be part of an AGPL-3.0 program and be run for others for money.

Before adding a new runtime dependency, check the license against this list. The same rules apply transitively: if a package pulls in a dependency with a stricter license at runtime, treat the package as having that stricter license.

### Allowed by default

Permissive licenses, and the copyleft licenses that fit AGPL-3.0. Add freely.

- MIT
- Apache-2.0
- BSD-2-Clause, BSD-3-Clause
- ISC
- Unlicense, CC0-1.0
- Zlib
- AGPL-3.0 (our own license)
- GPL-3.0, and GPL-2.0 "or later" (used as GPL-3.0)
- LGPL-2.1, LGPL-3.0
- MPL-2.0
- EUPL-1.2

### Allowed with care

- **A copyleft dependency we change** (AGPL, GPL, LGPL, MPL, EUPL). The changed source must be public under that dependency's own license. Keep the change in this repository, and keep the license text and copyright notices of the files.
- **Source copied into our files** from any dependency keeps its license header and copyright notice.
- **Model weights and data under CC BY 4.0 or CC BY-SA 4.0.** Credit the source (name, author, license, link) in the README of the app or package that uses it. If we share a changed copy of CC BY-SA material, it carries the same license.
- **GPL-2.0-only.** It cannot be combined with AGPL-3.0 in one program. Allowed only as a separate program we call over IPC (see *Process*), never as a package imported into our code.

### Disallowed

Licenses that do not fit AGPL-3.0, or that forbid running the code as a paid service:

- GPL-2.0-only code imported into our code (see *Allowed with care*)
- SSPL, Elastic License v2, BSL: source-available, not open source
- Any "non-commercial use only" / "research use only" / "free for personal use" license, also for model weights and data (CC BY-NC and the like)
- Custom or unspecified license fields in `package.json`

### Build-time / dev-only exceptions

Tools that run only in CI or on a developer machine (linters, formatters, code generators, type checkers, test runners) are not part of what we ship or run for others. GPL-licensed dev tools, GPL-2.0-only included, are acceptable in that role. Anything that ships in a Docker image or in `dependencies` (not just `devDependencies`) is **runtime** for this policy.

### Process

- New runtime dep → confirm the license in `node_modules/<pkg>/package.json` and `LICENSE`, not just on the registry page; many packages have outdated license fields.
- Note the license in the PR description for anything outside the "Allowed by default" list.
- System packages added to the Dockerfile go through the same check. The current additions are `poppler-utils` (GPL-2.0) and `tesseract-ocr` (Apache-2.0). poppler is fine because it runs as a separate program called over IPC, not linked into our code.

## Package architecture

```
apps/web              Next.js app — UI, API routes, DB, storage, pipeline orchestration
packages/core         Orchestration + sheet-music domain logic — orient/clean/split, pipeline stages, vlm-tasks prompts, library
packages/image        Provider-swappable raster ops (ImageOps, hides sharp) + pure-pixel algorithms
packages/ocr          OCR engines behind OcrProvider registry (Paddle, Tesseract) + clef/key template detection
packages/vlm          Vision-language model providers behind VlmProvider registry (Anthropic, Gemini, OpenAI skeleton)
packages/parser       Pure text parsing — OCR output → structured metadata (no I/O, no deps)
packages/log          Vendor-neutral logging — area-stamped Logger + LogSink fan-out (console, Sentry)
packages/cli          CLI wrapper — delegates to core, no business logic
```

Each *action performed on an image* sits behind a stable interface with interchangeable implementations, so providers and techniques can be A/B'd without editing core internals. The near-term driver is swapping VLM providers (cover OCR, rehearsal-mark detection, clef hints); the abstraction also leaves an HTTP-proxied/remote OCR provider as a future drop-in.

### Dependency direction

```
@notegruva/image                       (leaf: sharp + pure-pixel algorithms, no internal deps)
      ▲          ▲
@notegruva/ocr   @notegruva/vlm         (both depend only on image)
      ▲          ▲
      └──────────┴──→  @notegruva/core  →  @notegruva/parser   (core also → image directly)
                              ▲
                   apps/web , packages/cli                     (import only from core / parser)
```

The graph is acyclic. Domain orchestrations that *consume* the generic primitives (orient/clean/split — staff counting, deskew, voice splitting) stay in core; the generic image-manipulation and the model/engine selection live in the leaf packages. Core continues to re-export everything the web app/CLI use today (including the `@notegruva/core/preview` subpath) and re-exposes each package's registry, so the "new client code imports from `@notegruva/core`" rule still holds. The core package has no knowledge of the web app's database, storage providers, or API routes. It accepts buffers and returns buffers + structured results.

### What lives where

| Concern | Location | Why |
|---------|----------|-----|
| Generic raster ops (resize, grayscale, composite) + pixel algorithms | `packages/image/` | Hides sharp behind `ImageOps`; reusable, swappable leaf |
| Sheet-music image orchestration (crop, rotate, deskew, split) | `packages/core/src/clean/`, `orient/`, `split/` | Domain-specific; consumes the generic primitives |
| OCR engines + clef/key detection | `packages/ocr/` | Engine selection behind `OcrProvider`; interface is shared |
| VLM providers | `packages/vlm/` | Which model answers; selected by `VLM_PROVIDER` |
| Sheet-music vision prompts + reply parsing | `packages/core/src/vlm-tasks/` | The caller owns *what we ask*; stays domain-specific |
| Text parsing (OCR → metadata) | `packages/parser/src/` | Pure functions, zero dependencies, fast to test |
| Pipeline stage definitions | `packages/core/src/pipeline/` | DAG shape is universal; execution is runtime-specific |
| Comparing pages by their music (bar facts, the bar score, the plan and the verdict) | `packages/core/src/music/` | Pure functions over bar facts; the web app does the I/O (`lib/music-pass.ts`) |
| Reading the music on a page (homr) | `apps/omr/` | Python, its own Fly app; holds no policy |
| Pipeline orchestration (DB updates, blob I/O) | `apps/web/src/lib/run-*.ts` | Depends on Drizzle, storage providers, SSE |
| Storage abstraction | `apps/web/src/lib/storage/` | S3 and local providers behind `BlobStorage` interface |
| Database schema & migrations | `apps/web/src/db/` | Web-only concern |
| Pipeline timing telemetry | `packages/telemetry/` | `MetricsSink` interface + registry + file/console/noop sinks; a swappable leaf so core can emit timings without a DB dependency |
| Logging & operational alerting | `packages/log/` | `Logger`/`LogSink` interface + console and Sentry sinks; a leaf with no vendor dependency, wired to a vendor in `apps/web/src/lib/log.ts` |

### Swapping a provider

Each capability is a factory + module registry (mirroring `getStorage`):

- **Image**: `getImageOps()` / `registerImageOps(ops)` — default `SharpImageOps`.
- **OCR**: `getOcrProvider()` selects via `OCR_PROVIDER` (default `paddle`); `registerOcrProvider(name, factory)`.
- **VLM**: `getVlmProvider()` selects via `VLM_PROVIDER` (default `anthropic`; `gemini` is validated on the rehearsal-mark eval; `openai` is a skeleton); `registerVlmProvider(name, factory)`.
- **Metrics**: `getMetricsSink()` selects via `METRICS_SINK` (default `none`; built-ins `console`/`file`); `registerMetricsSink(name, factory)`, or `setMetricsSink(instance)` to install a custom sink directly. The web app installs its DB-backed `DbMetricsSink` this way at startup. A third-party analytics backend implements the same `MetricsSink` interface and drops in identically.

To try a different VLM for the vision tasks, implement a `VlmProvider` (a `transcribe(req)` that downscales `req.image` through `@notegruva/image` and answers `req.prompt`), register it, and set `VLM_PROVIDER`. The sheet-music prompts and parsing in `core/src/vlm-tasks/` are unchanged — only *which model answers* differs. Providers are guarded by `available()`; when false the task degrades to no-data (`null`/`[]`) rather than failing. Pipeline stage inputs (e.g. `ExtractStageInput.ocr` / `.vlm`) accept an optional per-run override that defaults to the registry; the web/CLI callers pass nothing.

**Gemini provider** (`VLM_PROVIDER=gemini`, `packages/vlm/src/gemini.ts`): implemented as the first real alternative, motivated by Gemini topping 2026 OCR leaderboards, ~3× lower per-page cost (Gemini 3 Flash), and a structurally different image pipeline — the Anthropic API resamples every image to ~1.15MP server-side (the limitation behind the rehearsal-mark banding in vlm-tasks), while Gemini handles high-resolution input natively under a per-part media-resolution budget. The provider therefore sends images at full resolution (JPEG re-encode only) with `GEMINI_MEDIA_RESOLUTION` (default `high`, `ultra` available per-part) controlling token spend. Thinking is pinned to minimal — these are transcription tasks and Gemini 3 thoughts would otherwise eat the output budget. **Validated 2026-06-12**: single-shot full-page Gemini scored 21/21 perfect on the rehearsal-mark eval (7 known pages from Loch Lomond set `Ekh_ITEUZazKMo9Yugs4Z`, ground truth in the banding PR #35) — two complete passes plus a third read of the K/L regression page that single-image Anthropic fails deterministically, with zero misses and zero spurious letters; the free-tier daily quota ended the full 28-run protocol early. On that evidence the provider declares `fullResolution: true` on the `VlmProvider` contract, which makes `detectRehearsalMarksWithVision` skip the banding path — one call per page instead of two. The default model id is `gemini-3.5-flash` (the originally planned `gemini-3-flash` id never shipped; `gemini-3-flash-preview` exists but the GA 3.5 id is preferred). Operational caveat: the provisioned API key is on the Gemini free tier (5 requests/min and ~20 requests/day per model as of 2026-06) — enable billing on the underlying Google Cloud project before setting `VLM_PROVIDER=gemini` in prod, and pace evals accordingly (`GAP_MS=13000` single-shot).
