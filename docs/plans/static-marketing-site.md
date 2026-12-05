# Plan: Static marketing site (Cloudflare Pages), app on `app.notegruva.no`

Status: **implemented** (code; the dashboard/DNS work is out-of-band).
Branch: `static-fly-nextjs`.

> **Update (2026-06-17): host changed from Tigris to Cloudflare Pages.** The
> original plan (below) served the apex from a public Tigris bucket. In practice
> Tigris's custom-domain binding has to verify the apex CNAME by DNS lookup and
> won't issue a cert behind a TLS-terminating proxy, which fought Cloudflare. The
> apex is already on Cloudflare, so we moved the static host to **Cloudflare
> Pages**: apex serving and TLS are native (no cross-provider verification), it's
> free, and deploy is `npx wrangler@4 pages deploy`. The Tigris-specific sections
> below (Step 2's S3 sync, Step 4's bucket + apex-CNAME-to-Tigris steps) are
> superseded — see *Step 2/4 (Cloudflare Pages)* immediately after them. The
> Goal, framework (Astro), the `app.` split, and the app-side changes are
> unchanged.

## Goal

Move the public marketing surface off the heavyweight, scale-to-zero Fly app so
anonymous visitors never wake an OCR/VNC machine just to read a landing page.
Marketing is served **directly from a public Tigris bucket** (no VM, no Fly app
in the request path) on the apex `notegruva.no`; the existing dynamic app moves
to `app.notegruva.no`, otherwise untouched. The cold-start cost then only ever
falls on signed-in users, who expect a brief wake.

## Why this approach

- **Static export does not solve cold starts for the app itself.** The web tier
  runs request-time auth (WorkOS), DB-backed SSR, Server Actions, the ingest
  route handlers, and a custom Node server (`server.ts`) hosting the noVNC login
  bridge. None of that survives `output: export`. The only thing that can go
  static is the marketing/landing surface.
- **Fly `[[statics]]` + Tigris still needs a running machine.** The Fly proxy
  routes those requests through a live Fly machine; scale-to-zero makes the
  assets unreachable. It is not a VM-less path.
- **Tigris-native website hosting is genuinely VM-less.** A public bucket + custom
  domain served over Tigris's own CDN has no Fly app in the path. Tigris bills
  through Fly, so it stays one provider / one bill.
- **Apex on Cloudflare is fine.** Cloudflare CNAME-flattening lets the bare apex
  `notegruva.no` use a CNAME to the bucket, so no separate `www` site is needed
  (one redirect rule covers `www`).

## Architecture

```
notegruva.no  (apex)        →  public Tigris bucket, served over Tigris CDN  — no VM
app.notegruva.no            →  existing Fly app `notegruva` (unchanged)
notegruva.flycast:8080      →  worker group (unchanged)
```

The existing app's `server.ts`, VNC bridge, worker process group, and ingest
pull-queue are all unchanged.

## Decisions locked

- **Host:** ~~Tigris-native static website hosting~~ → **Cloudflare Pages** (see
  the 2026-06-17 update at the top). Still VM-less; _not_ Fly `[[statics]]`, _not_
  a GoStatic/nginx machine.
- **Domain:** marketing on the bare apex `notegruva.no` (Pages custom domain;
  Cloudflare manages the apex record + TLS); `www → apex` via a Cloudflare
  Redirect Rule; app on `app.notegruva.no`.
- **Framework:** **Astro** for the marketing site (static HTML by default, no
  React runtime shipped). _Not_ a Next static-export app.

## Work breakdown

### Step 1 — `apps/marketing` (Astro)

- New workspace package `apps/marketing` using Astro; add to `pnpm-workspace.yaml`.
  Static output by default — no adapter, no SSR.
- `src/pages/index.astro` ports the current landing (`apps/web/src/app/page.tsx`):
  `Velkommen` heading, "Digitaliser og synkroniser noteark til korpsets arkiv.", and a "Logg inn" button.
- Port the minimal CSS subset (`page-shell`, `top-bar`, `brand-mark*`,
  `editorial-title`) from `apps/web/src/app/globals.css` into a scoped Astro
  stylesheet. Embed the Fraunces woff2 subset via `@font-face` (the exact subset
  `next/font` ships, already in `apps/web/public/fonts/`) so the wordmark renders
  in the real serif with zero external requests. Comment the CSS origin so brand
  tweaks stay in sync.
- "Logg inn" → absolute link to `${PUBLIC_APP_URL}/login` (Astro env var;
  default `https://app.notegruva.no`).
- Copy `favicon.ico` + the Fraunces woff2 into `apps/marketing/public/`.
- Do **not** pull in the app's auth'd layout, Radix app chrome,
  `ColdStartGuard`, or the service worker.
- `package.json` scripts: `dev` (`astro dev --port 3001`), `build`
  (`astro build`), `preview` (`astro preview`). The web app dev server stays on
  3000, so 3001 avoids a clash.

### Step 1b — Boot the marketing site as part of `pnpm dev`

Today the root `dev` script is filtered to the web app only:

```
"dev": "pnpm env:pull --if-needed && turbo run dev --filter=@notegruva/web"
```

Change it to fan out to both apps so `pnpm dev` boots the marketing site
alongside the web app (turbo runs both persistent `dev` tasks in parallel,
streamed via `ui: "stream"`):

```
"dev": "pnpm env:pull --if-needed && turbo run dev --filter=@notegruva/web --filter=@notegruva/marketing"
```

- Keep `dev:web` (web only) for when the marketing site isn't needed; add a
  `dev:www` (`turbo run dev --filter=@notegruva/marketing`) for marketing only.
- The turbo `dev` task already has `persistent: true` + `cache: false`, and
  Astro's `dev` script slots straight into it — no `turbo.json` change needed.
- Result: `pnpm dev` → web on :3000, marketing on :3001.

### Step 2 — Build & deploy (no container) — _superseded; see Step 2/4 (Cloudflare Pages)_

- `pnpm --filter @notegruva/marketing build` → static `dist/`.
- ~~`deploy:www` script: `aws s3 sync dist/ s3://<bucket> --endpoint-url
  https://t3.storage.dev --delete` (Tigris is S3-compatible).~~ Now
  `npx wrangler@4 pages deploy` (Cloudflare Pages).
- `apps/marketing/README.md` documenting build + deploy + env vars + the
  out-of-band checklist.
- No Dockerfile, no `fly.toml` for marketing.

### Step 3 — App side (`apps/web`)

- `apps/web/src/app/page.tsx` (`/`): landing now lives in marketing, so on the
  app domain `/` should redirect — signed-in users to `/notesett`, anonymous to
  sign-in. Pick the cleaner of (a) redirect in the page, or (b) drop `/` from
  `unauthenticatedPaths` in `proxy.ts` and let the gate send anon users to
  sign-in. Behavior is identical (anon → sign-in).
- `fly.toml`: `NEXT_PUBLIC_WORKOS_REDIRECT_URI` →
  `https://app.notegruva.no/callback`.
- Everything else unchanged.

### Step 4 — Out-of-band checklist (Tigris) — _superseded; see Step 2/4 (Cloudflare Pages)_

The original Tigris checklist (bucket creation, public + website config, apex
CNAME to `<bucket>.t3.tigrisbucket.io` DNS-only, custom-domain verification in
the Tigris dashboard) is replaced by the Cloudflare Pages steps below. The
app-side items (3 + 4) still apply and are done:

3. Cloudflare: CNAME `app` → the Fly app; `fly certs add app.notegruva.no`. ✅
4. WorkOS dashboard: redirect URI = `https://app.notegruva.no/callback`. ✅

### Step 2/4 (Cloudflare Pages) — build, deploy & cutover

- **Auth:** `npx wrangler@4 login` once (interactive OAuth), or set
  `CLOUDFLARE_API_TOKEN` (+ `CLOUDFLARE_ACCOUNT_ID`) for CI.
- **Deploy:** `pnpm --filter @notegruva/marketing build && pnpm deploy:www`. The
  first deploy creates the `notegruva-marketing` Pages project; the project name
  and `dist/` output dir come from `apps/marketing/wrangler.toml`.
- **Apex (cutover):** Cloudflare dashboard → the Pages project → **Custom
  domains** → add `notegruva.no`. Cloudflare provisions the apex record + TLS
  automatically; remove the old apex `A`/`AAAA` (Fly) records if they conflict.
- **`www → apex`:** a Cloudflare Redirect Rule
  (`www.notegruva.no` → `https://notegruva.no/${path}`), or add `www` as a second
  custom domain.
- **Cleanup:** the unused Tigris project `notegruva-marketing` can be deleted
  (`flyctl storage destroy` / Tigris dashboard).

### Step 5 — Docs (required by CLAUDE.md)

- `docs/spec.md`: new "Marketing site" subsection under *Runtime environments*
  describing the Tigris-served static apex, the `app.` subdomain split, and the
  redirect-URI change.
- `docs/use-cases.md`: brief note that the public landing is now a separate
  static marketing surface and the app lives on `app.notegruva.no`.

## Verification

- `pnpm --filter @notegruva/marketing build` produces `dist/index.html` with the
  font inlined and the CTA pointing at the app domain.
- `pnpm -r build` still green for the rest of the monorepo.

## Risks / call-outs

- **Apex CNAME** relies on Cloudflare flattening — fine for this stack.
- **Tigris cert issuance** needs the record DNS-only first; if Cloudflare proxy
  is later enabled, use SSL mode Full (strict).
- **Design drift:** marketing copies a CSS subset, so future brand tweaks must be
  mirrored in two places. Keep the subset small and comment its origin. A shared
  `@notegruva/ui` package is possible later but is scope creep now.
- **No SPA fallback needed** — Astro emits real per-route HTML; `index_document`
  covers directory requests.

## Scope summary

~5 new files in `apps/marketing`, two small edits in `apps/web` (`page.tsx`,
`fly.toml`), root `package.json` dev-script edits (`dev` fans out to both apps,
plus `dev:www`), `pnpm-workspace.yaml`, two doc updates. Steps 1–3 + 5 are code
(can be done by Claude); Step 4 is dashboard/DNS/secret work done by a human.
