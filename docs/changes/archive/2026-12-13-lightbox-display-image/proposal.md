# A display-size image for the lightbox

Status: done <!-- proposed | approved | building | done -->
Date: 2026-12-13

## Why

The owner, reviewing on an iPad (2026-12-13): "iPad performance UX is shit". Pages take long to load, the swipe stutters, the page is blank for a moment after a swipe, and it jumps when it lands. The lightbox's big image is the cleaned page at full scan size: on 200 random pages from production the median is 3474 × 4660 px and 2.86 MB (PNG), which is about 64 MB of memory once decoded (124 MB at the 90th percentile). An iPad screen needs about 1,600 px of width. The `srcset` calls that image `2000w`, so a retina iPad picks it every time.

## What changes

- Each page gets a third image next to the preview and the cleaned page: the **display image**, the cleaned page at most 1,600 px wide, WebP quality 85.
- It is made wherever the 600 px preview is made: when a worker reads a page, and when an image edit is saved (in the browser, with the same server fallback as the preview).
- The lightbox shows the display image (with the small preview first, as now). The full cleaned page is loaded only when the page is zoomed. The proximity preloader warms display images, so a set loads about 14 times fewer bytes.
- A page without a display image (not backfilled yet, or its upload failed) shows the cleaned page, as today.
- An operator command, `pnpm ops backfill-display-images`, makes the display image for existing pages: dry run by default, `--execute` to write.

Measured on those 200 pages (`.claude/skills/diagnose/image-variant-cost.mts`): median 201 KB, 7 % of the cleaned page's bytes, made in 230 ms on one core of a Mac. For the 7,263 pages in production that is about 1.3 GB, about 0.3 kr a month of storage, and one backfill run of 30 to 90 minutes of one core.

## Out of scope

- The way a page turn is drawn in the lightbox (keeping the page that slid in on screen until the new one has painted). That is a bug fix toward *The lightbox on touch* and goes in its own PR, with no folder.
- Thumbnails (they stay on the 600 px preview), the original scan (**Vis original**) and the image editor (it still loads the full cleaned page).
- Shrinking or deleting the cleaned page. It stays the master for OCR, edits, zoom and sync.

## Decisions

- 1,600 px at WebP quality 85 (2026-12-13, measured). 1,400 px at quality 75 is 127 KB but soft on a 12.9" iPad held upright (1,024 css px × 2). 2,000 px is 278 KB and only better when zoomed, where the cleaned page takes over anyway.
- The cleaned page is left out of the `srcset` (2026-12-13). An iPad upright is 820 to 1,024 css px wide at 2× density, so a browser would pick a 1,600 px display copy over the cleaned page only some of the time. With two candidates (preview 600w, display 1600w) the display copy is always the biggest it can pick.
- A column, `files.display_blob_url`, like `preview_blob_url` (2026-12-13). The image route must know, without a request to the bucket, whether a page has one, so it can fall back to the cleaned page.
- Safari cannot write WebP from a canvas, so an edit saved in Safari sends a 1,600 px PNG and the server turns it into WebP, as it already does for the 600 px preview (2026-12-13). That is under a second of work on the `web` machine and keeps *Fast requests on the web machine* true for the heavy part. The display upload may be up to 6 MB (Safari's PNG), which with the 40 MB cleaned limit and the 4 MB preview stays inside the server action's 50 MB body limit.
- The backfill runs on the owner's Mac, not on a worker (owner, 2026-12-13): no Fly cost.
- The backfill does not bump `files.updated_at`. A browser that opened a page before the backfill keeps the cached redirect of its `display` URL to the cleaned page for up to a day (the redirect's `Cache-Control`), then gets the display image. Bumping it would refetch every image of every page, and a page that changed meanwhile is told apart by that column.
- A display image that fails to be made or stored does not fail the page: the column stays null (or, after a new cleaned page, is set to null) and the lightbox shows the cleaned page.

## Open questions

None.
