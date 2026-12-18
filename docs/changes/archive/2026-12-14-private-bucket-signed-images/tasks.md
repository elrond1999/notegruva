# Tasks: a private bucket, and page images by signed link

Approved by the owner 2026-12-14 ("Approved, try closing it with the app's key").

In order. Tick each task when it is done and checked.

- [x] S3 provider reads with credentials (`GetObjectCommand`) in `read`, `readHead` and `serveBytes`; `readBlobUrl(url)` for callers that hold an address (proof: `s3-provider.test.ts`)
- [x] `signedUrl(url, version)`: presigned `GetObject`, 12-hour window, valid 24 hours, version signed in, `ResponseCacheControl` set; `serve()` redirects to it (proof: `s3-provider.test.ts`, and a signed link loads from the real bucket)
- [x] Page data carries signed links (`images`) for the set page, the lightbox and the home page covers; the client uses them and falls back to the image route when a link is missing or fails to load (proof: unit tests on the link picker; the app in the browser shows images with no `/api/files/*/image` requests)
- [x] The other image places carry links too (review cards, set cover, overview banner, staging area), or keep the route on purpose (rescan list, gather pages: few images)
- [x] Operator scripts and diagnose tools read by `readBlobUrl`, never by a plain fetch of an object address
- [x] Tests, typecheck and lint pass (web: 1,544 tests, tsc; the repo has no lint step)
- [x] `delta.md` is applied to `docs/use-cases.md` and `docs/spec/`
- [x] Folder moved to `docs/changes/archive/<YYYY-MM-DD>-<name>/`, status `done`

After the deploy (not in the PR):

- [ ] Close the bucket: delete the `PublicReadGetObject` policy, enable *Block public access* (all four), then check that an anonymous request answers 403 and the app still shows images

## Upstream rollout questions

1. **Who closes the bucket?** It is one setting in the AWS console (*Block
   public access* on the `notegruva` bucket, plus removing the public-read
   policy). You can do it, or I can do it with the app's AWS key if it has the
   rights. It must happen after the deploy, never before: until the new code
   is out, the app reads by public address and would break.
2. **The `display` backfill.** No page has a `display` image yet (0 of 7,263):
   the backfill from PR 44 has not run. Until it does, the lightbox loads the
   full cleaned page (median 2.9 MB) for every page. Run
   `pnpm ops backfill-display-images --execute` before this ships?
