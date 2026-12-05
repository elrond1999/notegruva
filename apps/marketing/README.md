# @notegruva/marketing

The public marketing surface for Notegruva — a **static** Astro site served
VM-less from [Cloudflare Pages](https://pages.cloudflare.com/) on the apex
`notegruva.no`. Anonymous visitors read the landing page straight off
Cloudflare's edge, so they never wake the heavyweight Fly app (which lives on
`app.notegruva.no`). See `docs/plans/static-marketing-site.md` for the full
rationale (including why we moved off a Tigris bucket).

It is one page (`src/pages/index.astro`): a full Norwegian marketing landing
(hero, what-it-does, four-step workflow, a *Fungerer med Styreportalen* section,
feature grid, audience list, FAQ, and a "Prøv Notegruva" section) that
doubles as the product's public value proposition. It ships the Fraunces
wordmark font, a favicon, `robots.txt`, `sitemap.xml`, and `llms.txt` — no React
runtime, no auth, no app chrome, zero external requests.

Anyone can try it: the "Prøv gratis" and "Logg inn" CTAs link to
`${PUBLIC_APP_URL}/login` (the actual sign-in flow lives on the app domain),
and a new account with no organization gets a free demo with three note sets.
Full access is by agreement: the "Send e-post" CTA is a
`mailto:hei@notegruva.no`.

Discoverability is built in for search crawlers and LLM answer engines: visible
copy stays Norwegian, but the metadata is bilingual (NO + EN) — `description`/
`keywords`, Open Graph + Twitter Card tags, a `canonical`, and a JSON-LD
`@graph` (`WebSite` + `Organization` + `SoftwareApplication` + `HowTo` +
`FAQPage`). The FAQ array in the frontmatter is the single source for both the
visible `<details>` and the `FAQPage` structured data, and the `workflow` array
likewise feeds both the visible steps and the `HowTo`, so neither pair can
drift. `public/llms.txt` is the plain-text brief for LLM crawlers, and
`robots.txt` names the AI crawlers explicitly so their allow is unambiguous.

**Styreportalen is a named destination, not the positioning.** The archive
connector is swappable (`docs/spec.md`, *Synchronization to an external archive*),
so the hero, `<title>` and workflow stay archive-neutral — "Fra papir til arkiv".
But "does this work with Styreportalen?" is what people type into a search box or
ask an LLM, so the page answers it in those words where it belongs: a dedicated
*Fungerer med Styreportalen* section, four FAQ entries (including "can it sync to
other archives?"), the keyword spread, and — machine-readably — the
`SoftwareApplication`'s `isRelatedTo` / `softwareRequirements` / `featureList`.
The `validate-marketing` skill asserts both halves on the built HTML: that
Styreportalen is discoverable, *and* that the hero and title stay neutral.

The neutrality matters because Notegruva is not tied to one archive: the
destination is swappable, and a site positioned as "the Styreportalen add-on"
would say otherwise. So: name Styreportalen wherever someone is searching for it,
never in the sentence that says what the product *is*.

## Develop

```bash
pnpm dev            # from the repo root: web on :3000, marketing on :3001
pnpm dev:www        # marketing only, on :3001
```

## Environment

| Var              | Default                    | Purpose                                           |
| ---------------- | -------------------------- | ------------------------------------------------- |
| `PUBLIC_APP_URL` | `https://app.notegruva.no` | Origin the "Logg inn" CTA points at (build time). |

`PUBLIC_*` vars are inlined by Astro at build time. Set `PUBLIC_APP_URL` when
building against a non-prod app origin, e.g.
`PUBLIC_APP_URL=http://localhost:3000 pnpm build`.
In `astro dev` the committed `.env.development` already sets it to
`http://localhost:3000`, so the local landing page signs in to the local app.

## Build & deploy

```bash
pnpm --filter @notegruva/marketing build   # → apps/marketing/dist/
pnpm deploy:www                            # wrangler pages deploy → Cloudflare Pages
```

**CI does this for you** — `pnpm deploy:www` is the manual escape hatch, not the
normal path:

| workflow | trigger | result |
| -------- | ------- | ------ |
| `.github/workflows/pages-deploy.yml` | push to `main` touching `apps/marketing/**` | production deploy to the apex |
| `.github/workflows/marketing-preview.yml` | PR touching `apps/marketing/**` | preview at the stable `pr-<number>` alias, posted as a sticky PR comment that updates on every push |
| `.github/workflows/marketing-preview-teardown.yml` | PR closed | deletes that PR's preview deployments |

So a marketing PR gets a reviewable URL automatically — link it rather than
asking a reviewer to build locally. Fork PRs skip the preview (no access to repo
secrets). Both workflows read the project name and output dir from
`wrangler.toml` and share `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID`.

`deploy:www` (root `package.json`) delegates to the marketing package's `deploy`
script, which runs `npx wrangler@4 pages deploy --branch main`. Wrangler reads
the project name (`notegruva-marketing`) and output dir (`dist`) from
`wrangler.toml`. `--branch main` matches the project's production branch, so every
`pnpm deploy:www` publishes to production (the custom domain) regardless of the
local git branch — without it, deploys from a feature branch would land as a
`*.pages.dev` preview. Wrangler is invoked via `npx` rather than added as a
dependency — it's a deploy-time CLI, not part of the app, and keeping it out of
the workspace avoids its Cloudflare-published deps tripping the `minimumReleaseAge`
cooldown. There is **no Dockerfile and no `fly.toml`** for this app.

Wrangler needs Cloudflare auth — either run `npx wrangler@4 login` once
(interactive OAuth, stored in your keychain) or set `CLOUDFLARE_API_TOKEN`
(+ `CLOUDFLARE_ACCOUNT_ID`) for CI.

## Out-of-band setup (done once, by a human)

Cloudflare Pages serves the apex natively — same provider as DNS, so there's no
cross-provider cert/verification dance.

1. Create the Pages project (first `pnpm deploy:www` creates
   `notegruva-marketing` automatically, or create it in the Cloudflare
   dashboard → Workers & Pages).
2. Cloudflare dashboard → the Pages project → **Custom domains** → add
   `notegruva.no`. Cloudflare provisions the apex DNS record and TLS cert
   automatically. Remove the old apex `A`/`AAAA` records that pointed at Fly
   first if they conflict.
3. `www → apex`: add a Cloudflare Redirect Rule
   (`www.notegruva.no` → `https://notegruva.no/${path}`), or add `www` as a
   second custom domain on the project.
4. App side (already done): `app` CNAME → the Fly app, `fly certs add
   app.notegruva.no`, and the WorkOS redirect URI set to
   `https://app.notegruva.no/callback`.

## Keep in sync

The styling is a hand-copied subset of the app's brand tokens
(`apps/web/src/app/globals.css` — `.page-shell`, `.top-bar`, `.brand-mark*`,
`.editorial-title`) with Radix variables resolved to literal values, mirroring
`apps/web/public/offline.html`. A brand tweak must be mirrored across all three.
