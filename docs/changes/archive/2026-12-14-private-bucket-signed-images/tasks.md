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
