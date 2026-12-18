# Notegruva

A digitalization and synchronization tool for sheet music. An ensemble's repertoire arrives as scanned paper note sets; upload them through the web app, and the pipeline automatically crops, orients, deskews, OCRs, and classifies each page by song, arranger, instrument, and part number — then synchronizes the finished set to an external archive tool (currently Styreportalen, via a swappable connector). Notegruva owns the *paper → digital → organized → synced* workflow; the long-term library lives in the destination archive. Marching bands are one use case; the same workflow fits orchestras, concert/wind bands, choirs, music schools, and church music programs.

## How it works

1. Scan your sheet music (phone camera, flatbed scanner, etc.)
2. Upload through the web interface
3. The pipeline cleans each page (crop, orient, deskew), runs OCR, and extracts metadata
4. Review and correct any metadata
5. Synchronize the finished set to the external archive, where musicians find their parts

## Project structure

pnpm monorepo managed with Turborepo.

```
apps/web/          Next.js web application (upload, processing status, validation)
packages/core/     Image processing, OCR, and file organization logic
packages/parser/   OCR text parsing (title, instrument, arranger extraction)
packages/cli/      CLI wrapper for batch processing
```

### Web app (`apps/web`)

Next.js app with pages for uploading scans, monitoring processing status via SSE, and validating parsed metadata. Uses Radix UI Themes, Drizzle ORM with Postgres.

### Core (`packages/core`)

All image processing runs in-memory and returns buffers (no temp files), so it's compatible with serverless environments like Vercel.

**Clean pipeline** (`src/clean/`): Processes scanned sheet music images through crop detection, orientation correction, and deskew.

- **Crop**: Scans inward from each edge to find content boundaries, adds uniform padding.
- **Orientation**: Sobel edge energy classifies staff lines as horizontal or vertical. Disambiguation (0 vs 180, 90 vs 270) uses text gravity — connected-component analysis measures center-of-mass offset of text-sized ink blobs. Upside-down glyphs have measurably different gravity than upright ones. Falls back to crop-relative ink density for near-blank pages.
- **Skew**: Projects the ink onto rows at each tilt from -15° to 15° and turns the page back by the one with the sharpest profile, which is the tilt of the staff lines.
- **Apply**: Runs crop and rotation in a single sharp pipeline, returns a PNG buffer.

**OCR** (`src/ocr/`): PaddleOCR PP-OCRv5 (primary, via `ppu-paddle-ocr`) with PP-OCRv4 fallback (`@gutenye/ocr-node`). Tesseract provides an additional text-quality signal for orientation detection. Musical symbols (clefs, key signatures) come from template matching. No page image goes to an AI model vendor.

**Library** (`src/library/`): Deterministic naming (`<song>--arr-<arranger>/<instrument>-<part>.png`).

### Parser (`packages/parser`)

Pure-function text parsing pipeline: credits, instruments, then title extraction. Each phase excludes lines matched by prior phases. Confidence scoring (0-1) based on fraction of fields extracted.

## Scanning settings

For best results, scan at **400 DPI**. The clean pipeline and PDF splitting are calibrated for this resolution.

## Supported file types

- Images: PNG, JPG, JPEG, TIFF, TIF, BMP, WebP
- Documents: PDF (split into per-page PNGs before processing)

## Prerequisites

- **Node.js** >= 18
- **pnpm** >= 9

### System dependencies (macOS)

```sh
brew install poppler           # PDF splitting (pdfimages, pdftoppm, pdfinfo)
brew install tesseract         # OCR for orientation detection (eng included)
brew install tesseract-lang    # Additional languages (Norwegian, etc.)
```

**poppler** is required for PDF support. The pipeline uses `pdfimages` to extract embedded raster images from scanned PDFs (fast path), falling back to `pdftoppm` for vector PDFs.

**tesseract** is optional but recommended. When available, it provides an additional text-quality signal for orientation detection (0/180 disambiguation) using sparse text mode. The pipeline works without it — PaddleOCR handles OCR on its own.

### System dependencies (Linux)

```sh
# Debian/Ubuntu
apt-get install poppler-utils tesseract-ocr tesseract-ocr-eng tesseract-ocr-nor

# Fedora
dnf install poppler-utils tesseract tesseract-langpack-eng tesseract-langpack-nor
```

## Development

```sh
pnpm install
pnpm -r build          # compile all packages
pnpm dev               # start web app dev server
```

`pnpm dev` runs `pnpm env:pull --dev` first: it refreshes `apps/web/.env.local`
from the Fly.io app on **every** start (requires `flyctl` + `fly auth login`), so
dev always runs against current secrets. When Fly is unavailable it warns —
naming the vars still missing — and starts the dev server anyway.

A managed var you override locally is protected by marking its line `# keep`:

```sh
DATABASE_URL=postgresql://localhost/notegruva   # keep
```

Two vars are never pulled, because dev needs its own value: the WorkOS redirect
URI (localhost) and `WORKOS_COOKIE_PASSWORD` (a fixed, non-secret dev default —
it's only the local encryption key for the session cookie). Both are written
automatically without touching Fly, so a fresh worktree boots offline.

Pull (or refresh) secrets manually with:

```sh
pnpm env:pull          # add only the vars missing from .env.local
pnpm env:pull --force  # also refresh existing managed vars from Fly
pnpm env:pull --dev    # --force, but never blocks when Fly is unavailable
```

### Stories

```sh
pnpm story             # Storybook at http://localhost:61000: component states
```

Transient UI (upload / processing / error states) is developed against Storybook
stories, since those states are hard to reach in the running app. See
`.claude/skills/preview-ui/SKILL.md` for headless screenshots.

### Testing

```sh
pnpm test                                              # all tests
npx vitest run packages/core/src/clean/clean.pixel.test.ts   # clean pipeline only
```

## CLI

The CLI lives in `packages/cli` and is run via `npx tsx` during development (no global install needed).

```sh
# Clean scanned pages (crop, orient, deskew) without OCR
npx tsx packages/cli/src/index.ts clean <input> <output>

# Full pipeline: split, clean, OCR, and save with metadata filenames
npx tsx packages/cli/src/index.ts process <input> <output>

# Split a PDF into individual page PNGs
npx tsx packages/cli/src/index.ts split <input.pdf> <output-dir>

# OCR inbox images and preview results
npx tsx packages/cli/src/index.ts scan --inbox data/inbox

# Move inbox images to library with auto-naming
npx tsx packages/cli/src/index.ts organize --inbox data/inbox --library data/library

# Browse the library
npx tsx packages/cli/src/index.ts list --library data/library
npx tsx packages/cli/src/index.ts list --title "stars" --instrument "trumpet"
```

`<input>` can be a single file or a directory of PDFs/images.

## Library structure

```
<song>--arr-<arranger>/
  <instrument>-<part>.png
```

Example:

```
stars-and-stripes-forever--arr-johnson/
  trumpet-1.png
  trumpet-2.png
  clarinet-1.png
hey-baby--arr-smith/
  alto-sax-1.png
  snare-1.png
```

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). A change in behavior starts as a proposal under `docs/changes/` and is approved before any code.

## License

Notegruva is free software under the [GNU Affero General Public License v3.0](LICENSE) (`AGPL-3.0-only`). You may run, change and share it. If you run a changed version as a service for others, you must offer them its source code under the same license.

Copyright (C) 2026 Håkon Krogh.
