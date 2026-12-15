# Notegruva

Read `docs/use-cases.md` and the spec before making changes. `use-cases.md` describes what we're building and why. The spec describes how the architecture works technically: `docs/spec.md` is its index, and the text is in `docs/spec/<area>.md`, one file per area. Read the index, then the files for the areas you touch. These documents are the source of truth: code is a best-effort implementation of the goals described in them. If your changes alter intended behavior, user-facing workflows, or architectural decisions, update the relevant document(s) as part of the same change.

## Changes start as markdown

A change that alters what those two documents say (behavior, a workflow, architecture, a data model, a pipeline rule, a vendor) starts as a folder under `docs/changes/<name>/`: a proposal, a delta to the two documents, and a task list. Write no code until the owner has approved the proposal and the delta. The same PR that holds the code applies the delta to the two documents and moves the folder to `docs/changes/archive/`. A bug fix toward what the documents already say, a refactor, tooling and styling need no folder. Rules: `docs/changes/README.md`. How to run it: the `spec-change` skill. A hook (`.claude/hooks/spec-change-gate.sh`) stops `gh pr create` once when a branch changes code with no change folder, or leaves one open.

## Project structure

pnpm monorepo:

- `packages/image` — provider-swappable raster ops (`ImageOps`/`getImageOps`, hides sharp) plus pure-pixel algorithms (dhash, template matching, projection profiles, photo detection, preview). Leaf package, no internal deps.
- `packages/ocr` — `OcrProvider` registry (`getOcrProvider`, env `OCR_PROVIDER`) with Paddle (v5→v4) and Tesseract engines, plus clef/key template detection. Depends on `@notegruva/image`.
- `packages/vlm`: `VlmProvider` registry (`getVlmProvider`, env `VLM_PROVIDER`) for vision models on our own machines. None is installed, and no provider may call a model vendor (a page image never goes to one). Also the ambient AI policy (`aiAllowed`). Prompts live in core. Depends on `@notegruva/image`.
- `packages/core`: orchestration + sheet-music domain logic (orient/clean/split, pipeline stages, vlm-tasks prompts, library search, and `mask`: the staves-covered copy of a page that an agent may look at). Imports from image/ocr/vlm/parser and stays the facade clients import from.
- `packages/parser` — pure text parsing (OCR text → metadata). No I/O, no deps.
- `packages/log` — vendor-neutral logging: an area-stamped `Logger` fanning `LogEvent`s out to `LogSink`s (console always, Sentry when a DSN is set). Leaf package, no vendor dependency; the web app picks the vendor in `apps/web/src/lib/log.ts`. See `docs/spec.md` — *Operational alerting*.
- `packages/cli` — thin CLI wrapper that delegates to core.
- `apps/web` — the Next.js app on `app.notegruva.no` (auth'd, dynamic; also owns the external-archive sync under `src/lib/external/`).
- `apps/email-worker` — the Cloudflare Email Worker for the email ingestion channel. Parses inbound mail and POSTs it to the web app's `/api/ingest/email`; holds no policy of its own.
- `apps/sftp-gateway`: the SFTP server printers upload scans to (own Fly app, `notegruva-sftp`). Checks logins and posts each file to the web app's `/api/ingest/sftp/*`; holds no policy of its own.
- `apps/omr`: the Python service that reads the music on a page with homr (own Fly app, `notegruva-omr`). Asks the web app's `/api/omr/*` for a page and posts back its bar facts; holds no policy of its own. Its tests need Python only: `cd apps/omr && python3 -m unittest test_bar_facts test_service`. They use a stand-in for homr; the `validate-omr` skill runs the real reader.
- `apps/marketing` — the static Astro landing page on the apex `notegruva.no`, served from Cloudflare Pages. It is the product's public SEO / LLM-discoverability surface and is where the value proposition is stated publicly; validate changes with the `validate-marketing` skill.

Dependency direction is acyclic: `image` is the leaf; `ocr` and `vlm` depend only on `image`; `core` depends on all of them; `apps/web` and `cli` import only from `@notegruva/core` / `@notegruva/parser` (plus the standalone leaves `@notegruva/telemetry` and `@notegruva/log`).

## Conventions

- TypeScript strict mode, never use `any`
- ESM throughout (`"type": "module"`). In `packages/*`, relative imports end in `.js`. In `apps/web/src`, import other app modules as `@/lib/x` with no extension: `next build` cannot resolve `./x.js` to `x.ts` and the deploy fails (only `server.ts` and what it loads use relative `.js`). `src/test/no-js-imports.test.ts` enforces this.
- In `apps/web`, a `.tsx` file is view code and a `.ts` file is logic. CI skips the web tests for a PR that changes only view files (`.tsx`, `.css`, `public/`), so keep logic and its tests in `.ts` files. `src/test/view-imports.test.ts` enforces this.
- A test that runs OCR or heavy pixel work on a page image is named `*.pixel.test.ts` (`*.pixel.db.test.ts` in the web app). CI runs those only when the code they cover changes (`.github/workflows/ci-pixel.yml`), and every other test on each PR, so a fast test must not use tesseract, poppler or PaddleOCR.
- `data/inbox/` is where scanned images go, `data/library/` is the organized output
- Library naming: `<song>--arr-<arranger>/<instrument>-<voice>.png`
- New client code (web, API, etc.) should import from `@notegruva/core`, not duplicate logic

## Real pages never go to an AI model

Sheet music is licensed. The staves and notes of a real page must never be sent to an AI model vendor, and an agent that opens an image sends it. So never open a page as scanned: not a blob downloaded from storage, not a test fixture page, not a source PDF, and no browser screenshot of the app with real pages in view. To look at a page, make a masked copy (staves covered) with `npx tsx .claude/skills/diagnose/mask-page.mts <image or URL>` and open that. OCR text is fine. A hook (`.claude/hooks/sheet-image-gate.sh`) refuses the unmasked Reads; the diagnose skill has the details, `docs/spec.md` (*Pages shown to a development agent*) how the mask works.

## Dev

- `npx tsx packages/cli/src/index.ts <command>` to run during dev
- `pnpm -r build` to compile all packages

## Skills

Deeper guidance for writing code lives in skill files. Read the relevant skill before writing code:

- `.claude/skills/spec-change/SKILL.md`: the spec-driven flow (propose, approve, build, fold in, archive). Read before writing code for anything that changes behavior
- `.claude/skills/common/SKILL.md` — shared TypeScript and code style conventions
- `.claude/skills/frontend/SKILL.md` — React, Radix UI, Next.js patterns (for `apps/web/`)
- `.claude/skills/backend/SKILL.md` — core, parser, CLI package patterns (for `packages/`)
- `.claude/skills/dev-env/SKILL.md` — getting the app running: worktree bootstrap, `.env.local` from Fly, what the startup errors mean. Also read it before opening a PR: the shape of a commit and a PR, and screenshots for a significant visual change (`pr-shots.sh`)
- `.claude/skills/preview-ui/SKILL.md` — seeing UI states for real (Storybook + headless screenshots)
- `.claude/skills/brand/SKILL.md` — palette, wordmark, favicon state and the pixel-art logo pipeline
- `.claude/skills/privacy-docs/SKILL.md`: where personal data lives, which vendors receive it, and the decisions for the data processing agreement. Read before adding a log, column or vendor that touches member or sender data
- `.claude/skills/ops-cli/SKILL.md`: operator commands (`pnpm ops <command>`): typed flags, dry run by default, `--execute` to write. Read before adding or running a script against production

When you notice a change in coding preferences, conventions, or patterns during a conversation, silently update the relevant skill file(s) to reflect the change. Keep skills accurate and current.
