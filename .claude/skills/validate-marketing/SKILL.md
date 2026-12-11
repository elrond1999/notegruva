---
name: validate-marketing
description: Validate the static marketing site (apps/marketing) both ways a change can break it — as a search crawler / LLM sees it (title, meta tags, JSON-LD, robots/sitemap/llms.txt, CTAs in the built HTML) and as a visitor sees it (headless screenshots of the built page). Use after changing apps/marketing/src/pages/*.astro, before claiming SEO/marketing/copy work is done.
---

# Drive & validate the marketing site

The marketing site (`apps/marketing`, Astro → Cloudflare Pages on apex
`notegruva.no`) is the product's public SEO / LLM-discoverability surface. A
build or typecheck pass proves nothing about whether the `<title>`, meta tags,
or JSON-LD actually emitted, and the browser driver (`mcp__claude-in-chrome`) is
often unavailable in agent sessions. This skill drives the **real built output**
— the HTML a crawler/LLM receives — instead.

## Run

```bash
# 1. build so dist/ reflects current source
pnpm --filter @notegruva/marketing build

# 2. assert the SEO invariants on the generated HTML
node .claude/skills/validate-marketing/validate.mjs check apps/marketing/dist/index.html
```

`check` asserts: `<title>`, meta `description`/`keywords`/`robots`, `canonical`,
Open Graph + Twitter Card tags, a valid JSON-LD `@graph` containing `WebSite` +
`Organization` (with contact email) + `SoftwareApplication` + `HowTo` (with
steps) + `FAQPage` (with questions), `robots.txt` + `sitemap.xml` + `llms.txt`
shipped to `dist/`, the Styreportalen compatibility claim where it belongs *and*
an archive-neutral hero/title, and the login and mailto CTAs. Exit 0 = all pass,
1 = a failure, 2 = bad usage / missing file.

Other commands (grow this CLI as new surfaces appear):

| command | purpose |
|---------|---------|
| `meta <file> <name>` | print one `<meta name\|property="…">` content (works in either attribute order) |
| `jsonld <file>` | parse the JSON-LD block and print its `@graph` node types |

## See it

`check` proves the crawler-facing half. `shot.mjs` proves the human-facing half —
it serves `dist/` and screenshots the real built page. **Look at the PNG**; a copy
or layout change isn't validated until you have.

```bash
# playwright lives in apps/web — that is the only cwd this runs from
cd apps/web
node ../../.claude/skills/validate-marketing/shot.mjs --out /tmp/www \
  --section "Fungerer med Styreportalen"
```

Flags: `--dist <dir>` (default `../marketing/dist`), `--page <path>`, `--out <dir>`,
`--section "<text>"` (repeatable — crops the `<section>` containing that text),
`--full`, `--width`/`--height`, `--port`. Exit 1 on a page error or a missing
section; it also warns when the stylesheet didn't apply.

`--section` crops the first `<section>` whose text contains the string. A section
heading that is also a FAQ question (e.g. "Åpen kildekode") matches the FAQ first,
so pass a phrase only that section has (its button text, say).

**Gotcha it exists to avoid:** opening `dist/index.html` over `file://`, or through
a server that serves everything as `octet-stream`, renders the page **unstyled** —
Astro extracts `<style is:global>` to `/_astro/*.css`, and a browser silently drops
a stylesheet with the wrong `Content-Type`, no console error. The screenshot then
looks broken when the page is fine. `shot.mjs` sets the MIME types and flags the
symptom.

## Invariants this protects (easy to break, not caught by the build)

- **Bilingual discoverability**: visible copy is Norwegian, but `description`/
  `keywords`/OG/JSON-LD carry NO + EN so English search/LLM queries surface it.
  `public/llms.txt` is the plain-text brief for LLM crawlers and carries both.
- **Styreportalen: named, but not the positioning.** The destination connector
  is swappable (`docs/spec.md`, *Synchronization to an external archive*), and
  Styreportalen is one supported destination — so the hero ("Fra papir til
  arkiv"), the `<title>` and workflow step 4 stay archive-neutral. The
  compatibility question *is* asked in those words, so it is answered literally
  in the *Fungerer med Styreportalen* section, the FAQ, the keywords, and the
  `SoftwareApplication`'s `isRelatedTo`/`softwareRequirements`/`featureList` —
  always paired with the swappability. Both directions are asserted: don't bury
  Styreportalen, and don't let it climb back into the hero or title. See
  `apps/marketing/README.md` before rewriting the positioning.
- **FAQ / workflow single-source**: the `faq` and `workflow` arrays in
  `index.astro` frontmatter feed both the visible markup and the `FAQPage` /
  `HowTo` JSON-LD — they must not drift.
- **Brand-token mirror**: the page's CSS is a hand-copied subset of the app's
  tokens, duplicated across three files — `apps/web/src/app/globals.css`,
  `apps/web/public/offline.html`, and `apps/marketing/src/pages/index.astro`
  (+ `404.astro`). A brand tweak must be mirrored across all of them.
- **Zero external requests**: everything (font, styles, grain SVG) is inline or
  self-hosted under `/fonts`. Don't introduce a CDN/external `<link>`/`<script>`.
- **Free demo, full access by mail**: the primary CTA "Prøv gratis" links to
  `${PUBLIC_APP_URL}/login` (a new account with no org gets the demo, UC-8), as
  does "Logg inn"; full access is a `mailto:hei@notegruva.no`.

Source of truth for the page's value proposition is `docs/use-cases.md`
(Purpose / Workflow / Use cases); the build/deploy mechanics are in
`apps/marketing/README.md` and `docs/spec.md` (*Marketing site*).
