# Delta: a private bucket, and page images by signed link

`docs/use-cases.md` does not change.

## docs/spec/architecture.md

### Changed: Runtime environments → Web app (Next.js on Fly.io), the *Page images* paragraph

Was:

> **Page images.** Every page image goes through `/api/files/[id]/image?variant=…&v=…` (`fileImageUrl` in `lib/file-image.ts`). The route checks the org and reads the file row, then S3 storage answers with a 302 to the public object. The 302 carries `Cache-Control: private` (one day when the URL has the `v` version token, which changes on every edit; five minutes without it), so a page seen again skips the access check and DB read.

Becomes:

> **Page images.** The bucket is private (see *S3 provider*), so a browser can only load a page image by a signed link. The server puts one in every page it builds: the page data for thumbnails, covers and the lightbox carries a signed link per image kind (`preview`, `display`, `cleaned`, `raw`), and the browser loads it straight from the bucket, so these images never reach the web machine. A link opens one object, is signed in the server with no database read, and is made for a fixed 12-hour window: every link for an image signed in the same window is the same, so the browser cache keeps working, and it is valid for 24 hours. The page's `v` version token, which changes on every edit, is part of the signed link. Why: on 2026-12-13 and 2026-12-14 the image requests, 100 to 640 a minute, used up the web machine's CPU and members got the splash; and a public object could be read by anyone who had its address.
>
> The image route `/api/files/[id]/image?variant=…&v=…` (`fileImageUrl` in `lib/file-image.ts`) stays as the fallback. It checks the org, reads the file row and answers with a 302 to a fresh signed link, with `Cache-Control: private` (12 hours with a `v` token, so the cached redirect never outlives the link; five minutes without). The browser goes there when a signed link fails to load (a tab open past its expiry), for the two short lists that show few images (the rescan list, the pages a gather would move), for `original` (404 after 7 days), for the image editor's `editableImageUrl` (its canvas needs the bytes from this origin, so the route streams them) and for `raw-full`. With local storage (development, Storybook) every image uses the route.

(The rest of the paragraph, from "The lightbox loads in proximity order", stays. Its last sentences change:)

Was:

> A page without a `display` image (`files.display_blob_url` empty) falls back to the cleaned page: the `display` variant of the image route redirects there.

Becomes:

> A page without a `display` image (`files.display_blob_url` empty) falls back to the cleaned page: its page data carries the `cleaned` link in the `display` place.

## docs/spec/storage-and-database.md

### Changed: Storage → Blob storage abstraction

Was:

> - `serve(url)` → HTTP Response (redirect for S3, stream for local)

Becomes:

> - `serve(url)` → HTTP Response (redirect to a signed link for S3, stream for local)
> - `signedUrl(url, version)` → a link a browser may load for a limited time (S3 only; local storage has none, and callers use the image route)

### Changed: Storage → S3 provider (production)

Was:

> - Public URLs: `https://<bucket>.s3.<region>.amazonaws.com/<prefix>/<category>/<fileId>.<ext>`.
> - Reads via HTTP fetch (with 30s timeout). Writes via `PutObjectCommand`.
> - `serve()` returns a 302 redirect to the S3 URL.

Becomes:

> - The bucket is private: *Block public access* is on and there is no public-read policy, so an object's address alone opens nothing. The notes are licensed; a page must never be readable without a login.
> - Object addresses: `https://<bucket>.s3.<region>.amazonaws.com/<prefix>/<category>/<fileId>.<ext>`. The `files.*_blob_url` columns store them as keys, not as links a browser may use.
> - Reads via `GetObjectCommand` (with 30s timeout), writes via `PutObjectCommand`, both with the app's credentials. Operator scripts and diagnose tools that read a page by its address use the same reader (`readBlobUrl`), never a plain fetch.
> - `signedUrl()` presigns a `GetObject` for the 12-hour window the current time falls in, valid for 24 hours, with the version token signed in. `serve()` returns a 302 redirect to it.
