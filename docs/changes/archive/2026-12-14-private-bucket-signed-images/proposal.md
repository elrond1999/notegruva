# A private bucket, and page images by signed link

Status: done <!-- proposed | approved | building | done -->
Date: 2026-12-14

## Why

Two problems with one cause: how page images are served.

1. **The pages are public.** The bucket objects can be read by anyone who has
   the address, with no login (checked 2026-12-14: an anonymous request for a
   page's preview answered `200`). Listing the bucket is blocked and page ids
   are 21 random characters, so nobody can guess one. But an address that
   leaks (browser history, a copied link, a log line, the redirect every image
   request answers with) works forever, for anyone. The notes are licensed:
   that is not acceptable.
2. **Images use up the web machine.** On 2026-12-13 and 2026-12-14 members got
   the "Notegruva gjør seg klar" splash because the web machine ran out of CPU.
   It was answering 100 to 640 image requests a minute, each one a login check,
   a database read and a redirect to the bucket.

## What changes

- **The bucket becomes private.** Public access is blocked, so an object
  address alone gives nothing. Every address that has leaked so far stops
  working.
- **The server reads and writes with its own credentials.** Reads go through
  the S3 API instead of a plain fetch of the public address. The same goes for
  the operator scripts and diagnose tools that fetch a page by its address
  today: they get one helper that reads with credentials.
- **The browser gets signed links.** When the server builds a page (a set's
  pages, the home page covers, the review lists), it puts a signed link for
  each image in it. A signed link works for one object, for a limited time,
  and is made on the server without any database read or network call. The
  browser then loads the image straight from the bucket, so thumbnails and the
  lightbox no longer reach the web machine.
- **Links stay the same for a while, so the browser can cache them.** Links
  are signed for fixed time windows: every link made in the same 12-hour window
  is the same, and it works for 24 hours. The page's version token is signed
  into the link, so an edited page gets a new one.
- **The image route stays, as the fallback.** It checks the login and the org
  as today, and answers with a fresh signed link instead of the public address.
  The browser uses it when a signed link fails (a tab left open past the
  expiry), for a missing `display` image (it falls back to `cleaned`), for
  original scans (404 after 7 days), for the image editor (which needs the
  bytes from our own origin), and in development with local storage.
- Members see no difference, except that images load faster.

## Out of scope

- Giving the web machine its own CPU (`performance-1x`). A separate,
  one-line change.
- A CDN in front of the bucket. See *Decisions*.
- Moving the app to a client-side app (discussed 2026-12-14: it would not
  remove this load, since the images and data still come from a server).

## Decisions

- Signed links, not a CDN with signed cookies (2026-12-14). A cookie would open
  every page in the bucket to any signed-in member who has a page id, across
  orgs, and it adds an AWS service. A signed link opens one object.
- A link works for 24 hours (2026-12-14). A member can pass a link on for that
  long. That is no worse than what a member can already do (save the image),
  and it never works for someone who only finds an old address.
- The page ids in the database stay as stored (`files.*_blob_url`). They are
  object keys from now on, not links a browser may use.

## Open questions

1. **Who closes the bucket?** It is one setting in the AWS console (*Block
   public access* on the `notegruva` bucket, plus removing the public-read
   policy). You can do it, or I can do it with the app's AWS key if it has the
   rights. It must happen after the deploy, never before: until the new code
   is out, the app reads by public address and would break.
2. **The `display` backfill.** No page has a `display` image yet (0 of 7,263):
   the backfill from PR 44 has not run. Until it does, the lightbox loads the
   full cleaned page (median 2.9 MB) for every page. Run
   `pnpm ops backfill-display-images --execute` before this ships?
