---
name: brand
description: Notegruva brand facts (palette, wordmark, fonts, where the brand mark is mirrored) and the pixel-art logo pipeline (grids.mjs + pixel-logo.mjs render the eighth-note logo to SVG/PNG with no dependencies). Load before touching the logo, favicon, wordmark or brand colours in apps/web, apps/marketing or offline.html.
---

# Brand

## Palette and type

Values come from the Radix theme in `apps/web/src/app/layout.tsx`
(`accentColor="bronze" grayColor="sand"`) and are hardcoded as CSS variables in
`apps/marketing/src/pages/index.astro` `:root`:

| token | hex | use |
|-------|-----|-----|
| paper (`--paper`, sand gray-1) | `#faf9f7` | page background |
| paper-2 | `#f3f1ec` | raised surface |
| ink (`--ink`, gray-12) | `#21201c` | text, the "Note" half of the wordmark |
| muted | `#6f6a62` | secondary text |
| bronze solid (`--accent-9`) | `#a18072` | buttons, fills |
| bronze hover (`--accent-10`) | `#947261` | |
| bronze text (`--accent-11`) | `#7d5e54` | the "gruva" half of the wordmark |

Fonts: Fraunces (italic, weight 500, variable `opsz`) for headings and the
wordmark, Inter Tight for body. Both apps self-host `fraunces-latin-var.woff2`
under `public/fonts/`.

## The wordmark is mirrored in three places

`.brand-mark` / `.brand-mark-accent` (italic serif, "Note" in ink, "gruva" in
bronze text) is defined in:

1. `apps/web/src/app/globals.css` (the source of truth, used by `layout.tsx`)
2. `apps/marketing/src/pages/index.astro` (an exact replica, plus `404.astro`)
3. `apps/web/public/offline.html`

Outbound email has a fourth copy with inline styles and hex colours,
`apps/web/src/lib/mail-layout.ts` (16 px `logo-512.png` from the marketing
site beside a 20 px wordmark). A brand tweak must land in all of them. The marketing site is validated with the
`validate-marketing` skill.

## Logo and icons (chosen 2026-10-16: variant `a-slim`)

The logo is a pixel-art eighth note (ball, stem, flag) drawn on a 16 by 16
grid: 1 px stem and flag in ink, which follows `currentColor` so it is paper
in dark mode. The grid is the single source of truth; everything below is
generated from it.

| file | what | how it is used |
|------|------|----------------|
| `.claude/skills/brand/grids.mjs` | the pixel grids (`a-slim` shipped; `b-bold`, `c-tile` were the rejected candidates) | edit here, then rebuild |
| `apps/web/src/app/icon.svg` | ink, flips to paper via an embedded `prefers-color-scheme` media query | Next.js file convention, emits `<link rel="icon" type="image/svg+xml">` |
| `apps/web/src/app/favicon.ico` | 16 + 32 px PNG-in-ICO, ink, no dark variant | Safari and legacy fallback (`sizes="32x32"`) |
| `apps/web/src/app/apple-icon.png` | 180 px, note at 9x on a paper square | iOS home screen (`apple-touch-icon`) |
| `apps/marketing/public/{icon.svg,favicon.ico,apple-touch-icon.png}` | same three files | linked by hand in `index.astro` and `404.astro` |
| `apps/marketing/public/logo-512.png` | 512 px on paper | `Organization.logo` in the landing page JSON-LD |
| `apps/web/public/splash/splash-WxH.png` | note at a whole-pixel scale near 30% of the width, centered on paper, one per iPhone size in `apps/web/src/lib/splash-screens.ts` | iOS launch image for the home screen app (`apple-touch-startup-image`, via `metadata.appleWebApp` in `layout.tsx`). Built by `build-splash.mjs`; bump `SPLASH_VERSION` after a rebuild |
| `apps/web/src/app/_components/logo-mark.tsx` | inline `<svg>` with `fill="currentColor"` | `layout.tsx` header through `top-bar-brand.tsx`: 16 px before the 18 px wordmark, and alone at 32 px on a phone (wordmark visually hidden) |

The inline `<path d>` is also pasted into `index.astro` (32 px beside the
40 px hero wordmark), `404.astro` (16 px) and `apps/web/public/offline.html`
(16 px). Next to the wordmark the note is smaller than the text and sits on
its baseline (`align-items: baseline`, the svg's bottom edge is its baseline),
so it reads as a glyph rather than an icon. So the logo,
like the wordmark, is mirrored in four places; `build-icons.mjs` prints the
path so a changed grid can be checked against them.

```sh
node .claude/skills/brand/build-icons.mjs a-slim   # regenerates every file in the table
node .claude/skills/brand/build-splash.mjs a-slim  # regenerates the iOS splash images
```

Gotchas learned while wiring it in:

- `apps/web/src/proxy.ts` gates every route behind auth. Icon routes Next
  serves from `src/app` (`/icon.svg`, `/apple-icon.png`) must be listed in the
  matcher's exclusion group, or a signed-out browser gets a 307 to login
  instead of the icon. `favicon.ico` was already excluded.
- There is no public page that renders the app header: `/` and `/login` both
  redirect when signed out, so the header can only be seen signed in (Chrome
  against `localhost:3000`, see the dev-env skill). `next build` plus the
  typecheck is the headless proof; the 404 page on the marketing site shows
  the identical 16 px note next to 18 px wordmark pairing.
- The splash images (copied from the owner's vaerhona repo, `web/scripts/make-splash-screens.mjs`,
  same iPhone size list) only show when the page has `apple-mobile-web-app-capable`
  and an exact `device-width`/`device-height`/ratio match. Signed out you can only
  prove `/splash/*.png` returns 200 (curl a dev server); the `<link
  rel="apple-touch-startup-image">` tags are in the head of the 307 body that `curl
  localhost:3000/` returns signed out (12 links), and the
  launch itself only on a real iPhone (Simulator: add to home screen in Safari).
  Next 16 writes `mobile-web-app-capable` for `appleWebApp.capable`, so `layout.tsx`
  adds `apple-mobile-web-app-capable` through `metadata.other`.
- The `.ico` fallback cannot switch colour, so Safari in dark mode shows an
  ink note on a dark tab. Switch `favicon` in `build-icons.mjs` to bronze if
  that ever matters more than matching the SVG.

## Pixel-art preview pipeline

```sh
node .claude/skills/brand/pixel-logo.mjs tmp/logo        # SVG + 16/32/48/64 px PNG per grid
node .claude/skills/brand/pixel-logo.mjs tmp/logo 24     # composite.png at 24x for a closer look
```

Then view `tmp/logo/composite.png` with the Read tool to judge the shapes. The
encoders in `lib.mjs` (SVG, PNG, ICO) have no dependencies, so this works in a
fresh worktree before `pnpm install`.

Rules that keep the art crisp:

- Keep every grid 16 wide and 16 tall. Render only at integer multiples
  (16, 32, 48, 64, 128 px). Beside a wordmark, pick the multiple just under
  the text's cap height plus a little: 16 px for 18 px text, 32 px for 40 px.
- The SVG uses `shape-rendering="crispEdges"`; set `image-rendering: pixelated`
  on raster copies.
- One `<path>` per colour, so mono variants can take `fill="currentColor"`.

To judge a mock-up (a logo beside type, a wordmark variant) write a plain
HTML file under `tmp/` and shoot it at 2x, then Read the PNG:

```sh
node .claude/skills/brand/shot-html.mjs tmp/<name>/index.html tmp/<name>/shot.png
```

It borrows Playwright from `apps/web` (so `pnpm install` must have run) and
waits for Google Fonts, so Fraunces renders for real. Publish the same file
with `superset pages publish` when the user should pick between options.

## Wordmark experiment (2026-10-19, dropped: the note stays beside the word)

The note can replace the **t** of Note ("No♪egruva"): its stem and flag echo
a t's stem and crossbar, the notehead reads as the foot. Replacing the **r**
of gruva fails: the note towers over the x-height letters g, u, v, a. The
**g** works only lowered (`vertical-align: -0.25em`): the notehead then hangs
below the baseline like the g's loop and the flag tops out near the x-height,
so it has a descender letter's silhouette; on the baseline or one size up it
reads as an icon dropped into the word. Ranking: t in ink, then g lowered.
All of it is on https://app.superset.sh/page/notegruva-wordmark-experiments-r8ksad
(source `tmp/logo-wordmark/build.mjs`, which generates `index.html`). If it
ships: header type goes from 18 px to 20 px so the 16 px note stays on whole
pixels; the hero at 40 px already fits the 32 px note; keep "Notegruva" as
text with only the t wrapped, so assistive tech and crawlers read the word;
keep the standalone note for favicon and touch icon. As a letter the note
needs `margin: 0 -0.04em` to pull its two empty grid columns in.

The three candidates were compared on
https://app.superset.sh/page/notegruva-logo-options-uml1x6 (source
`tmp/logo-options/index.html`, gitignored but inside the workspace so a
republish versions it).
