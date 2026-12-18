# Debugging a failed sync

The design is in `docs/specs/third-party-ingest-styreportalen.md#debugging-a-failed-sync`
(added 2026-10-28). This doc is the how-to.

## Find out what broke

1. Sentry: area `external-sync` (the sync) or `external-voices` (the check before it).
   The event has `step`, `fileIndex`/`total`, `url`, `bundleId`, and the Playwright
   stack, which names the page object (`pages/upload.ts`, ...) and the locator it waited for.
   The Sentry MCP in Claude sessions can't reach the `notegruva-web` project (it only sees
   org `projectx-as`, checked 2026-10-28), and the alert email shows the stack but not the
   note set id or `bundleId`: use `--latest` in step 2 (the last failed sync).
   `fly logs` only keeps minutes of output, so a failure from half an hour ago is gone.
2. Pull the bundle (needs `pnpm env:pull` for the prod DB and bucket; a fresh worktree has
   no `apps/web/.env.local` and no `node_modules`: run `pnpm install`, and `--env-file` can
   point at the main checkout's `apps/web/.env.local`):
   ```sh
   npx tsx --env-file=apps/web/.env.local apps/web/scripts/sync-debug.mts <noteSetId>
   npx tsx --env-file=apps/web/.env.local apps/web/scripts/sync-debug.mts --bundle <bundleId>
   npx tsx --env-file=apps/web/.env.local apps/web/scripts/sync-debug.mts --latest
   ```
   Run these from `apps/web` (`cd apps/web && npx tsx --env-file=.env.local scripts/sync-debug.mts ...`):
   from the repo root tsx can't resolve the app's `@/lib` imports ("Cannot find package '@/lib'",
   seen 2026-12-02). The bundle still lands in the repo root's `data/sync-debug/`.
   It prints step, URL and error and unpacks to `data/sync-debug/<id>/`.
3. Compare `page.aria.yml` (what is on the page now) with the locator in the stack. Most
   UI changes are a renamed button or label. For more, open `trace.zip`:
   `npx playwright show-trace <dir>/trace.zip` (or `--open` on the script).
   A timeout on a locator that IS on the captured page means the portal was slow, not
   changed: list the trace's calls with their timings and the portal's console timings
   (`setPersonsThunk…: <ms>`, normally ~2 s) with
   `python3 .claude/skills/styreportalen-docs/trace-calls.py <bundle dir> [last N]`. The capture is taken after the
   timeout, so it can show a search box state from an earlier load.
   Slow can also be our own machine, not the portal. On 2026-11-11 (and most likely on
   2026-10-28) the `sync` machine was a shared-CPU one and Fly throttled it: clicks took
   6 s and the last page load over 78 s. Signs in the trace: plain `click`/`fill` calls
   taking seconds, and the slowness starting a few minutes into the sync. Check Fly's
   metrics for the time of the sync (`fly machine list` gives the sync machine's id):
   ```sh
   T=$(fly auth token | tail -1)
   curl -s -G https://api.fly.io/prometheus/personal/api/v1/query_range \
     -H "Authorization: FlyV1 $T" --data-urlencode "step=60" \
     --data-urlencode "start=<ISO>" --data-urlencode "end=<ISO>" \
     --data-urlencode 'query=fly_instance_cpu_balance{app="notegruva",instance="<machine id>"}'
   ```
   A balance near 0 (or `rate(fly_instance_cpu_throttle{...}[2m])` above 0) means throttled.
   The header must be `FlyV1 <token>`; `Bearer` answers 401.
4. Fix the page object, then prove it live with `portal.mts` (see SKILL.md).

Warnings with no failed sync (area `external-sync`, level warning) are the early signs:
"could not tell the new file's id", "entry is gone from the portal", "could not read the
voice list". Treat them like failures.

## Gotchas

- The trace viewer needs a service worker. The Claude in-app browser pane can't register
  it (blank page, "Failed to register a ServiceWorker"). Use the `show-trace` window, or
  drive `show-trace --host 127.0.0.1 --port 9323` with headless Playwright.
- No bundle for a `STALLED` run (`SyncStalledError`, the 6 min watchdog in `sync-queue.ts`):
  the watchdog aborts the browser and `stage_timings` (`stage='external.sync'`, `detail->>'error'
  = 'STALLED'`) has no `bundleId`. A later successful sync also overwrites
  `note_sets.external_ingest_error`, so `<noteSetId>` / `--latest` fetch nothing. Check whether the
  sync machine had just stopped (`machine.life` rows for its id) and read `fly logs` while they last.
  Seen on `rehydrate` 2026-11-12 and 2026-12-02 (right after a cold start; the retry worked).
- «Komplett» on the create form can reset to checked after we pick "Create \"<name>\"" for a new
  composer or arranger (the portal reloads people, `setPersonsThunk` in the console). Then
  `setChecked(false)` fails with "Clicking the checkbox did not change its state" (2026-12-02,
  bundle `546d6e30-…`). Not a portal UI change: the entry was never saved, so a retry is safe.
- "Why does the question say this voice is replaced?" (or: which voice is "1 erstattes"): run
  `npx tsx --tsconfig apps/web/tsconfig.json .claude/skills/diagnose/resync-preview.mts "<set title>"`.
  It plans against the set's record as the check does and prints the question's lines, read-only.
  The reason comes from `whyChanged` (`notefil-plan.ts`) and the words from
  `app/_components/sync-changes-text.ts`. A part uploaded since 2026-12-15 has `sent` on its record
  (each page's id and hash), so the reason is exact per page. An older record has only the
  fingerprint: "same pages, new order" is still found (the pages in scan order give the old
  fingerprint), anything else reads "en eller flere sider er endret" or the page count. A check
  stored before that date has no `why` and shows only the count.
- "The portal did not accept some voices" with no failed sync: the main upload button sends
  only approved pages (2026-12-01: only voices with every page approved; since 2026-12-02 each
  voice with its approved pages, held back when none is approved or the archive file is longer). Compare `note_sets.external_parts` (what
  went up) with the voices, then list pages that block a voice:
  `select id, assigned_instrument, page_approved_at, scan_cut is not null cut, original_name from files
  where note_set_id='<id>' and assigned_instrument is not null and page_approved_at is null`.
  On Yuletide (2026-12-02) 10 voices each had an unnumbered leftover page (no `pageIndex`) from a
  cut first scan that the rescan did not replace, so the member saw a third slot per voice; the
  old rule held those voices back, which led to the per-page rule.
- No bundle for `SessionExpiredError` (the stored login expired): that is not a portal
  change. The director logs in again with the password form (see login.md).
- Bundles from before 2026-10-28 don't exist; older failures only have `code` and
  `message` in `note_sets.external_ingest_error`.
- `lib/external/zip.ts` is our own small zip reader/writer. `pnpm add` failed that day
  (`ERR_PNPM_MISSING_TIME` on typescript's registry metadata, from apps/marketing), so no
  zip package was added.

## Prove the capture itself still works

After changing `debug-bundle.ts`, `trace-redact.ts`, `zip.ts` or the recorder wiring, run
(from `apps/web`, no env needed, touches no DB or S3):

```sh
npx tsx ../../.claude/skills/styreportalen-docs/capture-check.mts
```

It drives a fake portal page holding a fake session, makes a locator time out, stores the
bundle locally and scans every file (and the unzipped trace) for the fake secrets. "OK" and
exit 0, or FAIL with what leaked or is missing. Add a secret kind there when the portal's
auth gains a new place to keep one.
