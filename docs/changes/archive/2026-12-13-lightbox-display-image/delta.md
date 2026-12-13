# Delta: A display-size image for the lightbox

## docs/spec/storage-and-database.md

### Changed: Blob categories

Was:

> Each page produces up to four blobs (keyed by file id), plus one shared per-upload `source` blob for PDFs (keyed by `sourceId`):

Becomes:

> Each page produces several blobs (keyed by file id), plus one shared per-upload `source` blob for PDFs (keyed by `sourceId`):

Added, a row after `preview`:

> | `display` | The cleaned image at screen size, for the lightbox: at most 1,600 px wide, never enlarged. Made with the preview, recorded in `files.display_blob_url`. A page without one shows `cleaned` | WebP, quality 85 |

## docs/spec/architecture.md

### Changed: Page images (the paragraph that starts "**Page images.**")

Was:

> Each big image shows its small `preview` first (usually cached by the thumbnail strip) and swaps to full resolution when that arrives.

Becomes:

> Each big image shows its small `preview` first (usually cached by the thumbnail strip) and swaps to the `display` image (at most 1,600 px wide, about 200 KB) when that arrives; the preloader warms the same `display` images. The full cleaned page (a scan at full size, median 3474 × 4660 px and 2.9 MB, measured 2026-12-13) is asked for only when a page is zoomed. A page without a `display` image (`files.display_blob_url` empty) falls back to the cleaned page: the `display` variant of the image route redirects there. `pnpm ops backfill-display-images` makes the missing ones.

## docs/spec/note-set-status.md

### Changed: The lightbox on touch

Was:

> The first zoom drops the `srcset`, so the full image is asked for even where the preview would do (`sizes` already says 100vw up to 900 px wide).

Becomes:

> The `srcset` has the 600 px preview and the 1,600 px `display` image; the cleaned page is not in it, since a retina tablet would pick a full scan of several MB. The first zoom swaps to the cleaned page, at full size.

### Changed: Image edits (the paragraph that starts "**Image edits.**")

Was:

> "Rediger bilde" (rotate, crop) replaces the page's cleaned and preview images, stamps `files.image_edited_at`, and does nothing else.

Becomes:

> "Rediger bilde" (rotate, crop) replaces the page's cleaned, display and preview images, stamps `files.image_edited_at`, and does nothing else.

Was:

> It encodes a PNG (the cleaned image) and the 600 px preview at WebP quality 0.8, as `generatePreview` does. Safari can not write WebP from a canvas and writes PNG; the server turns that 600 px PNG into WebP, the one bit of image work left on this path.

Becomes:

> It encodes a PNG (the cleaned image), the 1,600 px display image at WebP quality 0.85 and the 600 px preview at WebP quality 0.8, as the worker does. Safari can not write WebP from a canvas and writes PNG; the server turns those two small PNGs into WebP, the one bit of image work left on this path.

Was:

> both files must be whole PNG or WebP files, under the byte limits (40 MB and 4 MB), and exactly the size the edit gives for the stored image

Becomes:

> all three files must be whole PNG or WebP files, under the byte limits (40 MB for the cleaned image, 6 MB for the display image, 4 MB for the preview), and exactly the size the edit gives for the stored image

## docs/use-cases.md

No change. *Guiding principle: never stop the work* ("must feel instant") already asks for this.
