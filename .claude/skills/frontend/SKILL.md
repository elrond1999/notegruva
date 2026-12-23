---
name: frontend
description: React, Radix UI Themes, and Next.js patterns for the apps/web package
---

# Frontend Conventions

Read `.claude/skills/common/SKILL.md` first — it covers shared TypeScript and code style.

## Next.js App Router

- Next.js 16 with App Router (`src/app/` directory)
- Server Components by default — only add `"use client"` for interactive features (state, effects, browser APIs, event handlers)
- Data fetching directly in Server Components using `db` queries (no API routes for reads)
- Data mutations via Server Actions (`"use server"`) in colocated `actions.ts` files
- **A small change saves in the background** (owner, 2026-12-16/17, the whole app since 2026-12-22). Send it through the tab's save queue (`app/_components/save-queue.ts`): `useBackgroundSavesContext()?.save({ failText, patch, run })` on the set's page, `useSaveView("staging", …)` in the staging area, `useLightboxSaves()` in the lightbox. The patch (`set-view-patches.ts`, `staging-patches.ts`: add one there with a test) shows the change at once; the queue counts it in "Lagrer …", sends it again when no answer came, drops the patch and shows the error if the save fails, and refreshes the page once when its last save is in. Never await the action, never `router.refresh()` yourself, and the action calls no `revalidatePath` at all: any `revalidatePath`, whatever path it names, re-renders the calling page in the action response. **An action in the queue must be safe to run twice**: it sets a value, or it is a move through `lib/move-once.ts` with ids the browser picked. Add it to `src/test/save-queue-actions.db.test.ts`. An image edit is not safe to run twice, so it stays outside. A step that reads what the changes stored (analysis, merge, upload, delete) goes through `afterSaves(step)`, or it overtakes them. Only wait when the answer decides what happens next (`saves.ask` for a rename the server may question; a move that empties the set). Keep the old awaited path when the context is null (Storybook).
- `revalidatePath()` after mutations to refresh server-rendered data, except in an action a member fires many times a minute: any `revalidatePath` in an action re-renders the whole page it was called from in the response. Keep that change on the client and `router.refresh()` once at the end (`setPageVerdict` + the lightbox's `handleClose`). On 2026-12-14 a set-page render per Enter in the lightbox, about 25 a minute, throttled the web vCPU and showed the splash.
- **Never `router.refresh()` after an action that calls `revalidatePath`**: the action's answer already carries the page drawn again, so the refresh loads it a second time. One of the two, not both. On 2026-12-22 the staging area, **Analyser på nytt** and gathering pages all did both. Before you add a refresh, look for `revalidatePath` in the action.
- **A page reads its data side by side**, in one `Promise.all`, not `await` after `await`. A Drizzle query does not start until it is awaited, so `const rows = db.select()…` with no `await` can be built first and handed to the `Promise.all` (`app/notesett/page.tsx`). Keep a read that others depend on before it (`closeQuietBatches`, the set's own row).
- **Key a lightbox component by the page's own id, never by its duplicate group's id.** The group id is the id of the version in use, so it changes when a render brings a new pick, and the component starts over: on 2026-12-22 an open "Flere handlinger" menu closed by itself (`PageCard`, found by `version-pick-check.mjs`).
- A Server Action the set's page calls must return fast: save what the member chose, never run OCR, a vision model or Phase 2 inline. Heavy work goes to the worker queue and a stamp on the row says it waits (`lib/image-edits.ts` is the pattern; docs/spec.md, *Fast requests on the web machine*). On 2026-11-12 an 8 to 19 s OCR inside `applyImageEdit` made the web machine show the cold-start splash after every image edit.
- Image work the browser can do, the browser does: "Rediger bilde" is drawn on a canvas at full size (`lib/image-edit-render.ts`) and `storeImageEdit` only checks headers and stores it, with `applyImageEdit` (sharp) as the fallback (`lib/image-edit-save.ts`, docs/spec.md *Image edits*). Two traps: a canvas that drew an image from the S3 bucket can not be read back (the bucket has no CORS; `toBlob` throws), so load the image from this origin (`editableImageUrl`, `serveBytes`); and Safari's `toBlob("image/webp")` quietly gives a PNG, so check `blob.type`.
- A Server Action that changes a note set or its pages logs it: `observe(noteSetId, fileIds)` before the change, `recordManualAction({ action, orgId, noteSetId, fileIds, seen, after })` after it (`lib/manual-actions.ts`). A new kind of action gets a name in `MANUAL_ACTIONS`. `src/test/manual-action-coverage.test.ts` fails on an action that records nothing. It reads the text of each exported action, so the `recordManualAction(` call must be in the action's own body: two actions sharing a helper that records both fail it (2026-11-13, `applyImageEdit` / `storeImageEdit`). Share the store step, record in each action.

## React 19

- Use latest React 19 patterns (use hook, server actions, etc.)
- `useCallback` for stable references passed to third-party components

## Radix UI Themes

All UI primitives come from `@radix-ui/themes`. Never import from `@radix-ui/react-*` primitives directly.

Common components: `Box`, `Flex`, `Text`, `Heading`, `Button`, `Badge`, `Table`, `Separator`, `Spinner`, `IconButton`

Layout and spacing via component props:
```tsx
<Flex direction="column" gap="4">
<Box py="2" px="3" mb="4">
<Text size="3" weight="medium">
```

Current theme configuration:
```tsx
<Theme accentColor="bronze" grayColor="sand" radius="small" panelBackground="translucent">
```

CSS variables for dynamic/conditional styles — always use `--accent-*` (not `--orange-*` or `--blue-*`) so colors follow the theme:
```tsx
style={{
  background: focused ? "var(--accent-a3)" : "transparent",
  borderRadius: "var(--radius-2)",
  border: "2px dashed var(--gray-a7)",
}}
```

Background layering: sidebar uses `var(--gray-3)`, main content uses `var(--gray-2)`. Table `variant="surface"` and Card components sit on this warm base as white panels.

Status colors follow the pattern:
```tsx
const STATUS_COLOR: Record<string, "orange" | "green" | "red"> = {
  pending: "orange",
  approved: "green",
  rejected: "red",
}
<Badge color={STATUS_COLOR[status]} size="1">{status}</Badge>
```

A note set's stage is always shown with `NoteSetStatusBadge` (`app/_components/note-set-status-badge.tsx`), on every surface including the home page card. Don't render it as plain colored text: the director asked for badges because text does not stand out. *Publisert* (`solid: true` in `NOTE_SET_STATUS_TEXT`) is the only filled badge, with a check mark (`CheckMark`); keep the other stages soft so the end of the workflow stands apart.

A fact about a set that needs a look but is not a stage (pages with no voice, "5 ukategorisert") is a warning beside the status, never a new status: its text comes from `noteSetStatusWarning()` in `lib/note-set-status.ts`, and it shows as an amber soft `Badge` next to the status badge on cards and lists, and as orange medium text in the set's `StatusLine` (like the rescan note). A new surface that shows the status shows the warning too.

A small page preview that must not leave the page (the suggestion banner's thumbnails) is a Radix `Dialog` with `maxWidth`, not the full `lightbox.tsx`: see `notesett/[id]/_components/suggestion-page-preview.tsx` (← → over the list, step logic in a `.ts` model). A Radix `Dialog` focuses its first button on open, which draws a focus ring on it; when the dialog is driven by keys, use `onOpenAutoFocus` to `preventDefault()` and focus the content (`event.target`) instead (2026-12-16).

## Server and client code

- **A new action or route that changes a note set or its pages** checks access with `requireEditableNoteSet` / `requireEditableFile` (routes: `requireEditableNoteSetOrResponse`), not the plain `requireNoteSetOrgId` / `requireFileOrg`, and checks the other set of a move or merge with `assertNotSyncLocked`. They also refuse a set the Styreportalen sync holds (`lib/sync-lock.ts`). Pipeline code checks `isSyncLocked` itself, since `note-set-access.ts` pulls in the auth layer.

- **A value both a server action and a client component need** (a limit, an enum) goes in its own pure module with no imports, e.g. `lib/note-set-feedback-limit.ts`. Importing it from a `lib/` file that also imports `mail.ts`, `log.ts` or `db` pulls that code into the browser bundle; importing it from a `"use client"` file gives the server a client reference, not the value.
- **A dynamic import in `src/instrumentation.ts` must sit inside an inline `if (process.env.NEXT_RUNTIME === "nodejs")`** when the module reaches Node-only code (Playwright, `node:*`). Next builds instrumentation for edge too and drops only a block guarded right at the import; an early `return` at the top of `register()` is not enough. Missed, `next build` fails with "Module not found: chromium-bidi / electron" under "Edge Instrumentation" (seen 2026-10-28). Pattern: `startSyncQueue()`.
- **App code under `src/` imports other `src/` modules as `@/lib/x` (no extension), not `./x.js`.** `next build` cannot resolve a `.js` path to a `.ts` file and fails with "Module not found", even though `tsc` and vitest accept it. The only exception is the `server.ts` import graph below. `src/test/no-js-imports.test.ts` enforces this in CI.
- **`server.ts` is outside `tsconfig.json`'s `include`**, so `tsc --noEmit` does not check it. After editing it, run `.claude/skills/dev-env/check-server-types.sh`, and smoke-run it with `.claude/skills/dev-env/local-web.sh` after `next build` (own throwaway database; a plain run reads `.env.local`, which is production). Its own imports are relative with `.js` (`./src/lib/….js`). A module it loads lives in `src/`, so Next bundles it too: it imports its siblings relative with no extension (`./headroom`), which tsx and `next build` both resolve. A `./x.js` there passed CI and failed every Fly deploy from 2026-11-09 (`lib/metrics/machine.ts`); `no-js-imports.test.ts` now rejects any relative `.js` under `src/`.
- **In-memory state shared by `server.ts` and route code** (a token, a running process) goes on `globalThis` under a `Symbol.for(...)` key, never in a module-level `let`. In prod `server.ts` runs under tsx and routes are bundled by Next, so each loads its own copy of the module. Pattern: `lib/shutdown.ts` (`beginShutdown`/`isShuttingDown`/`onShutdown`, shared by `server.ts`, the ingest drain and the sync queue).
- **Background work on a `worker` machine must hold the process busy** (`holdBusy()` from `lib/process-busy.ts`, release when done). Workers stop themselves after `WORKER_IDLE_EXIT_MS` with no held work (`lib/worker-loop.ts`, since 2026-11-09), so a fire-and-forget task that holds nothing (a timer, an unawaited promise) can be cut off. The drain and the ready-check (settle timer through Phase 2) already hold it.
- **Mail to the Notegruva team** (not to members): follow `lib/demo-signup-notify.ts` / `lib/note-set-feedback.ts`, a `compose…Email` pure function plus a send, recipient from an env var defaulting to `hei@notegruva.no`. `MailMessage.replyTo` sets the reply address.
- **A disabled `Button` inside `DropdownMenu.Trigger` looks active.** Radix Themes styles a disabled button by `data-disabled`, and the trigger passes `data-disabled={undefined}` down, which clears the one the button set. The button is disabled (clicks do nothing) but keeps its colour. Pass `disabled` to the trigger too: `<DropdownMenu.Trigger disabled={x}>` (seen 2026-12-04, `upload-button.tsx`). To check a story, read `data-disabled` and the background colour of the button, not only `disabled`.
- **Radix `Tooltip` wraps `content` in a `<p>`.** Rich content (a title line plus a body) must be spans: `<Flex as="span" direction="column">` with `<Text as="span">`, or React logs a nested `<div>`/`<p>` error (seen 2026-11-02, `note-set-count-view.tsx`).
- **A poll costs the `web` machine one request per tab per tick.** Never put `router.refresh()` on a timer (it renders the whole page on the server), skip ticks while `document.hidden`, and slow down once a job has run a minute. The set's page polls `POST /api/ingest/progress` through the rules in `notesett/[id]/_components/progress-poll-model.ts`; reuse them for a new progress view. On 2026-12-14 three 3 s loops on the set's page (about 100 requests a minute per tab) used up the web vCPU's balance and showed the cold-start splash (docs/spec/processing-pipeline.md, *Client safe-to-leave contract*).
- **A read that runs by itself goes in a route handler, not a server action** (one on every page turn, for instance). Next runs a client's server actions one at a time, so a slow read holds up the next save. A route can also be aborted. Example: `app/api/files/[id]/lines/route.ts`.
- **A message thrown from a server action never reaches the user in prod.** Next replaces it with "An error occurred in the Server Components render…" plus a digest, and the browser logs a 500 on the page's POST. Dev shows the real text, so it looks fine locally. Many actions (`movePages*`, `lib/note-set-split.ts`, `NoteSetPicker`'s caller) still throw Norwegian messages the UI then shows as that generic line (seen 2026-10-30, moving every page to *Usorterte*). For a refusal the user should read, return it as a value (`{ error }`) or make the case allowed; do not add new `throw new Error("<user text>")` in actions.
- **Turn a caught error into UI text with `errorMessage(err, fallback)`** (`lib/error-message.ts`), not `err instanceof Error ? err.message : fallback`. That is for client code only: it imports a `next/navigation` helper that does not exist on the server, so a server action that imports it breaks `next build` while `tsc` and vitest pass (2026-11-17, `acceptSuggestion`). In a server action that returns `{ error }`, use the plain `instanceof` pattern. A tab opened before a deploy that renamed an action gets Next's English "Server Action … was not found on the server"; the helper shows "Notegruva er oppdatert. Last inn siden på nytt og prøv igjen." instead (seen 2026-11-09 in the lightbox). Deploys keep action IDs stable through `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` (docs/spec.md, *Deploys and shutdown*), so this is now only for an action whose file or export name changed. To check whether two builds share action IDs, compare the keys of `apps/web/.next/server/server-reference-manifest.json` (`.node`), and `rm -rf .next` before each build: locally Next caches the key in `.next/cache`, so local builds look stable even without the env var, while the Docker build (`.next` is in `.dockerignore`) gets a new key every time.
- **An action that deletes the page it runs on must `redirect()` itself.** An action that calls `revalidatePath` re-renders the route it was called from in the same response, so `await action(); router.push(...)` first renders that route, and a deleted note set's page is a 404 (seen 2026-10-30, "Flytt til usorterte" on a whole set, and again 2026-11-02, "Slett notesett" in the set menu). Call `redirect("/target")` at the end of the action instead. On the client the awaited call then rejects with a redirect error, so a `catch` around it must call `unstable_rethrow(err)` (from `next/navigation`) first.
- **A `redirect()` to the page you are already on does not start the set's progress polling.** `useNoteSetState` reads the pipeline status only when it mounts, so the page keeps showing the old result while the new analysis runs. An action that leaves the user on the same set returns instead, and the client calls `startPipelinePolling("file_processing")` and `router.refresh()`. Example: `mergeEdition` in `note-set-detail.tsx`, which uses `moveIntoNoteSet` when this set stays and `mergeNoteSetIntoAndLeave` when it goes away (found by reading the code, 2026-12-23; no test covers `.tsx` wiring).
- **Dates and times always set `timeZone: "Europe/Oslo"`** (`Intl.DateTimeFormat`, `toLocaleString`). The server on Fly runs in UTC and the browser in Oslo time, so a `"use client"` component that formats a date without it renders a different hour on each side and React throws hydration error #418 in prod. Server-only pages need it too, or they show UTC hours. Reuse `formatWhen` in `lib/batch-labels.ts` where it fits. Never render `new Date()` / `Date.now()` in client render output; compute it in a `useEffect`.

## File structure

- Colocated `_components/` folders alongside each route's `page.tsx`
- Server Actions in `actions.ts` next to the page that uses them
- Shared utilities in `src/lib/`
- **View/logic rule: a `.tsx` file only renders, logic lives in a `.ts` file with a test.** CI skips the web tests when a PR changes only `.tsx`, `.css`, `public/` or `.storybook/` files, so logic inside a `.tsx` file is never tested. Put rules and state machines in a `.ts` file beside the component (`sync-queue-model.ts`, `voice-filter.ts`) and test that. A `.ts` file never imports a value from a `.tsx` file (`import type` is fine) and a test is never named `.test.tsx`; `src/test/view-imports.test.ts` fails otherwise.
- Database schema and connection in `src/db/`

## Database

- Drizzle ORM with node-postgres (`pg` pool, any Postgres; see `src/db/index.ts`)
- Schema in `src/db/schema.ts`, connection in `src/db/index.ts`
- Query directly in Server Components: `await db.select().from(table).where(...)`
- `text("id").primaryKey()` with nanoid-generated IDs (not auto-increment)
- `pgEnum` for status columns
- `timestamp("created_at", { withTimezone: true }).notNull().defaultNow()` pattern
- **Adding a column** takes three places: the field in `src/db/schema.ts` (with a comment on what it is for), an idempotent `ALTER TABLE … ADD COLUMN IF NOT EXISTS` in `syncSchema()` in `src/instrumentation.ts` (that is what really changes prod at boot, and what the DB tests run), and a hand-written `drizzle/00NN_<name>.sql`. Since 0008 the `.sql` files are not in `drizzle/meta/_journal.json`; don't run `drizzle-kit generate` to add one.
- **Adding a table with org data** takes the same three places and three more: `ORG_ROW_SETS` in `src/lib/org-data.ts` (so deleting an org deletes its rows), a seeded row in `src/lib/org-data.db.test.ts` (it fails for a table with no row), and the `TRUNCATE` list in `src/test/db.ts`. Missed on 2026-12-11: only the full suite found it.
- **Removing a column takes two changes.** `syncSchema` runs when a new machine boots, while old machines still serve during the deploy, and drizzle writes every column the old schema knows. A `DROP COLUMN` in the same change makes the old machines' inserts fail for the deploy's length. First change: take the field out of `schema.ts` and stop writing it (clear old values with an idempotent `UPDATE` in `syncSchema` if they must go). A later change: `ALTER TABLE … DROP COLUMN IF EXISTS` and remove it from the `CREATE TABLE`. Done this way for `voice_name_corrections.changed_by` (2026-11-13).
- **Correlated subqueries lose their table names in a single-table select.** `db.select({ n: sql\`(select count(*) from ${files} where ${files.noteSetId} = ${noteSets.id})\` }).from(noteSets)` renders `"note_set_id" = "id"`, and `"id"` binds to `files.id`: a wrong count with no error. It works in `notesett/page.tsx` only because that select has a join, which makes drizzle qualify columns. Use a separate grouped query instead (`countPages` in `lib/note-set-duplicates.ts`), or write the outer column by hand as plain SQL (`sr.file_id = files.id`, as in `abortNoteSetProcessing` in `lib/reprocess.ts`). Hit again 2026-11-03: `${files.id}` inside an `EXISTS (… stage_runs sr …)` bound to `stage_runs.id`, and only a DB test caught it.

- **A DB test of code that imports `lib/external/sync-queue.ts`** (`listSyncQueue`, as `lib/activity.ts` does) fails with "Cannot find module …/next/cache": the module reaches the auth layer and the browser runner. Mock `./external/browser-sink`, `./external/ingest-files` and `@/lib/note-set-approval` like `sync-queue.db.test.ts` (2026-11-28, `activity.db.test.ts`). The "pool after calling end" lines after such a test are the queue kick, not a failure.

## Reusable pieces to reach for

- **Filter pills with a count** (the home page's status chips, a set's voice
  chips): `FilterChip` in `app/_components/filter-chip.tsx`. Every filter bar
  in the app uses it, so they all look the same: soft and round in their own
  colour, with a ring (`.filter-chip` in `globals.css`) on the picked one.
  Do not build a filter bar from a plain `Button` (owner, 2026-12-14).
- **Picking one of the org's note sets** (search on title and arranger, likely
  matches first, optional "Nytt notesett" row): `NoteSetPicker` in
  `app/notesett/_components/note-set-picker.tsx`. The caller owns `open` and
  the action; an `onPick` that `redirect()`s (as "Slå sammen med…" in the set
  menu does) is let through with `unstable_rethrow`; the dialog shows any other thrown error (in prod only the generic text, see the server-action gotcha above). `listPickableSets(orgId)` in
  `lib/pickable-sets.ts` loads the list server-side. It is a combobox (↑ ↓
  Enter from the search; rules in `note-set-picker-model.ts`, story
  `note-set-picker--plain`). A Radix dialog opened while the lightbox is up
  lands on top of it, so "Flytt til annet notesett…" opens it over the
  lightbox, which then stays open on the next page (`use-lightbox-focus.ts`).
- **A new lightbox on a set's page** passes `onMovePage` and
  `onMovePageToStaging` (the detail page's `movePageFromLightbox` and
  `movePageToStagingFromLightbox`), so its menu has **Flytt til annet
  notesett…** and **Flytt til usorterte**. The cover and the overview
  lightboxes once had neither, and the director could not move a stray cover
  (2026-11-17). `src/test/lightbox-move-coverage.test.ts` checks every
  `<Lightbox` under `notesett/[id]/_components`.
- **Filtering the home page's sets**: `NoteSetSearchProvider` and
  `SearchableSection` (`app/notesett/_components/note-set-search.tsx`). The
  server builds each set's text with `noteSetSearchText` (`lib/note-set-search.ts`)
  and each set's stage (`entries`, for the filter chips), and the browser
  filters, so typing and clicking a chip have no round trip. `matches(id)`
  is the query and the chip together. A new group on the home
  page goes through `SearchableSection`, so it filters and counts like the
  others. Shift-click ranges in `SetSelectionProvider` skip hidden sets. The query is kept per tab in
  `sessionStorage` (`search-memory.ts`), read after mount so the first render
  matches the server's, so it survives going to a set and back.
- **Every action that has a key shows the key on its button** (owner,
  2026-11-18): a key chip after the label, `Kbd` from
  `page-review-controls.tsx` on the lightbox's dark surface, Radix `Kbd`
  (`size="1"`) on a light dialog; plus `aria-keyshortcuts`. One key per
  action, the same key everywhere: ticking is Space (grid and lightbox),
  closing is Esc, picking the marked row is Enter. Chips are left out on
  touch, where there is no keyboard.
- **Ticking things and acting on them**: always `useMultiSelect`
  (`app/_components/use-multi-select.ts`), never a hand-rolled set of ids or a
  "select mode" button. It gives tick boxes, shift-click ranges, click-ticks
  while anything is ticked, arrow keys (and W A S D) across grids, Space/Enter,
  Cmd/Ctrl+A and Escape (docs/spec.md, *Selecting several things*). A key that
  moves in a direction is read with `keyDirection` (`direction-keys.ts`), the
  one rule for the grids and the lightbox, never by matching `e.key` by hand. Spread `containerProps`
  on the element around the items and `itemProps(id)` on each item; pass
  `value`/`onChange` when the host's bar acts on the ids. Items that hold
  links (home page rows) use only `checkboxProps` and the bare `onKeyDown`.
  Then a fixed bar at the bottom (`set-selection-view.tsx` for note set cards,
  `page-selection-bar.tsx` for pages, the staging area's own) with the count,
  "Avbryt" first, the primary action last in solid bronze. Keep the bar
  presentational and storied.
- **A step of the Styreportalen sync before the upload** (login, the voice and entry check, the confirmation): wrap it in `SyncFlowCard` (`app/_components/sync-flow-card.tsx`) with its `step`, not in a coloured `Callout`. The card shows "Logg inn › Sjekk › Bekreft › Last opp" across the top; `SyncCheckCard` is the ready-made check step. Red `Callout` stays for a run that failed.
- **Anything that runs on the server and outlives the page** (files arriving, sorting, reading, the sync queue): show it in the header's activity pill (`app/_components/activity-pill.tsx`, data from `GET /api/activity` / `lib/activity.ts`, rules in the pure `activity-model.ts`), not in a callout or a status line on one page. The owner asked (2026-11-28) for one place that shows only while something runs; a new kind of background work becomes a new list in `Activity` and a group in the popover. An uploading set's row on the home page shows the same line as the pill (`sync` prop on the row); take its text from `activeSyncLine` in `sync-queue-model.ts` so the row and the pill never disagree.
- **The home page's list is server-rendered** (`app/notesett/page.tsx`: *Trenger tilsyn* above, then one list whose order keeps work, uploading and published sets apart through `group` in `lib/note-set-ranking.ts`, and filter chips by `noteSetStatus`). There is no status strip and no heading per stage: the chips (`StatusFilterChips`, rules in `status-filter.ts`) are the overview (owner, 2026-11-28). A client action that changes a set's status must call `router.refresh()` once the server has the change, or the row keeps its old badge and chip until a reload. `AutoRefresh` only polls when the page *already* had a busy set at render, so it does not cover the first step. Example: `useBulkSync` refreshes when `queued` flips true, and again as each set settles.
- **Loading images before the user gets there**: `useProximityPreload(images)`
  (`app/_components/use-proximity-preload.ts`) takes images ordered nearest
  first (`rippleOrder(count, center)` builds that order) and warms them three
  at a time. Pass the same `src`/`srcSet`/`sizes` the `<img>` will use, or the
  browser picks another candidate and the warm-up is wasted; in the lightbox
  both go through `pageImageSources`.
- **A page thumbnail that can be ticked**: pass
  `selection={{ item: multi.itemProps(id), checkbox: multi.checkboxProps(id), selecting: multi.selecting }}`
  to `PageThumbnail`; the hook decides whether a click opens or ticks.
  `showCategory={false}` for pages no analysis has seen (the staging area).
- **A page thumbnail's processing states** (`cleanStatus` in `PageThumbnail`):
  waiting (`queued`/`pending`) is a dashed border, a faint sheet-music
  placeholder (`SheetPlaceholder`) when there is no image yet, and a solid
  "I kø" `Badge` pill; working (`cleaning`) is the bronze pulsing border plus
  the scan bar. Never put state text straight on the tile in white: it
  disappears on the light gray placeholder (the old "I kø" did). Screenshot
  `page-thumbnail--queued` (preview-ui) to see all states side by side.

- **A slow, optional block on the set's page** (the unsorted-pages suggestion
  banner reads and parses the whole staging area): load it in an async server
  component and pass it to `NoteSetDetail` as a `ReactNode` prop inside
  `<Suspense fallback={null}>` (`unsorted-suggestion-slot.tsx`), so the set's
  page renders without waiting for it. Don't add the load to `page.tsx`'s
  chain of awaits.
- **A `LinkComponent` prop used with `Button asChild`** must be typed
  `ComponentType<AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }>`
  and the story's stand-in must spread its props (`(props) => <a {...props} />`).
  A stand-in that only takes `href` and `children` drops the button's class,
  and the story shows a bare blue link (seen 2026-11-17, "Se sidene").

- **`ScanGuide`** (`app/_components/scan-guide.tsx`): the one place the app says how to scan (settings, tips). Shown on the empty home page and under *Innstillinger* → *Skanning*. Link to it with `SCAN_GUIDE_HREF`; do not write scan advice anywhere else, add it to the guide.

## One place per question

For one question or action, the user looks in the same place whatever the state is. A state changes what that place shows, not where it is. Example: the right end of the bar above the voice table (`voice-filter-bar.tsx`) holds the "Oversikt" button, and when the set has no overview page the warning about that stands in the same spot. Keep such a warning short (a triangle and two or three words) and put the why in a `Tooltip`: the person may not know the term. Do not move a fact to a status line, a banner or a footnote because the state changed, and do not say it twice on one page.

The same holds for a status: say it once on a page, and in the same words on
every surface. On 2026-12-16 the owner found a set being processed reported five
times on its own page (pill, status line, panel, a hint, a disabled button), with
one step named "Kategoriserer" in the panel and "Finner stemmene" in the pill's
list. Before adding or rewording a status text, grep for the others: the status
line, `processingLine` in `activity-model.ts`, the home page row, the badge's
tooltip and the upload button's reason. Put the words in
`lib/note-set-status.ts` (the processing steps are `processingStep()`), not in a
component. Surfaces that poll on their own timers can also disagree for a while:
`useProcessingSteps` (`app/_components/processing-steps.ts`) makes the pill, the
set's page and the two list pages ask at once when another of them sees a new
step. A new surface that shows the step joins it. To prove it, seed a set in
`pnpm dev:db`, move its `pipeline_status` with `psql` and watch both texts with
a `MutationObserver` in the page (2026-12-16: the other followed within 30 ms).

## A result the user asked for is a success, not a warning

When an action did exactly what the person chose, show a plain success line ("✓ De godkjente sidene ble lastet opp.") and nothing about what the choice left out. Do not list it, do not explain it, do not use amber. Keep warnings for what went differently from what they asked. Owner, 2026-12-03, after a director read "Lastet opp 2 av 3 sider: resten er ikke godkjent" on 14 voices as a failed upload (`ApprovedPagesUploaded` in `external-ingest-panel.tsx`).

## Voice rows and their names

Every surface that lists a note set's voices (the voice picker, the voice
table in the categorised view, the lightbox's voice carousel via
`getVoiceLabel`) reads its rows from `computeVoiceValidationSummary` in
`notesett/[id]/_components/voice-validation-summary.ts`. Change a voice's name
or grouping there, never per surface. A voice's status goes on its row in
the voice table (`voice-table.tsx`), and the chips above it count the rows by
kind (`voice-filter.ts`). The director asked for this on 2026-11-02, after the
page had a status badge, a banner, a colour strip and a long orange list all
saying the same things: don't add a new page-level list or banner for a
per-voice state, add a chip and show it on the row. Rules that bit us (2026-10-27):

- **A row's identity includes the clef.** A T.C. and a B.C. part of the same
  instrument and voice are two rows. Every row key (overview, variant,
  scan-only, no-overview) must carry `clef`, and so must
  `row.instrument`, because a drop assigns exactly `row.instrument`
  (`updateAssignedInstrument`); without the clef the page lands in whichever
  row the matcher tries first.
- **Names come from `formatVoiceHeading`** (`lib/voice-heading.ts`).
  `disambiguateByClef` adds "(TC)"/"(BC)" only to rows whose plain name
  collides; a unique voice keeps the short name.
- The voice table's row heading in `category-view.tsx` prefers the cleaned
  overview text (`voiceRowHeading`), so it can differ from `row.label`; the
  board shows `row.label`.
- In tests, a page with `group: ""` is dropped from the no-overview sections
  (no family matches), so give it a real group key such as
  `"baryton-euphonium"`. The `voice-picker--no-voice-yet` story has a B.C. and
  a T.C. baritone: screenshot it (preview-ui) to see naming and grouping in
  the real picker.

- **A voice made by hand** ("Ny stemme", `lib/custom-voice.ts`) has a name the
  parser does not know, so `getInstrumentGroup(name)` gives "ikke-instrument".
  Read a voice's section with `voiceGroupOf({ name, group })`, which uses the
  stored group for such a voice. An empty row with `source: "manual"` is not
  missing: show it quiet ("Ingen sider"), like an unfilled optional part.

## Path alias

- `@/*` maps to `./src/*` (e.g., `import { db } from "@/db/index"`)

## Package imports

- Import business logic from `@notegruva/core` and `@notegruva/parser`
- Never duplicate core/parser logic in the web app

## Tabs on a page

Server-rendered tabs use Radix `TabNav` with `TabNav.Link asChild` around a Next `<Link>`, and keep the open tab in a search param (`/innstillinger?fane=sftp`), so a tab is linkable and survives reload. The page reads `searchParams` (a Promise in Next 16), falls back to the first allowed tab, and renders only the open tab's async server component so other tabs' data is never fetched. Examples: `app/innstillinger/page.tsx`, `app/filer/page.tsx` (its tab row is `filer/_components/filer-header.tsx`, storied).

## The top bar

The bar is short: the brand and its facts, the activity pill (only while something runs), **Filer**, then the cog (`GearIcon`, an `IconButton` with `aria-label="Innstillinger"`). The owner asked on 2026-11-28 to take everything else out: **Logg ut** and the org switcher are at the top of every *Innstillinger* tab (`innstillinger/_components/account-bar.tsx`), and **Ny skann** is a button on the home page beside **Last opp filer**. Without an org (picker, demo offer) there is no settings page, so `layout.tsx` keeps **Logg ut** in the bar there; never remove that, or a user with no org is trapped. Do not add a new button to the bar for something that waits: it goes in the activity pill if it runs, or on the page it belongs to. A page that lives in a tab gets no button of its own: its waiting count rides as an amber badge on its parent's button and on the tab (the unsorted pages on **Filer**, `files-nav-link.tsx`). There is no icon library; draw a small icon as an inline SVG in `currentColor`, like `gear-icon.tsx`. `files-nav-link-view.stories.tsx` shows the bar.

The fact beside the brand rotates (owner, 2026-11-23: the header should be a fun place): published sets, pages scanned, and paper facts worked out from the page count, with a popover for all of them. A new fact goes in `headerFacts` (`app/_components/header-stats-model.ts`) with a value, a short label and a detail line; it then shows in the rotation and the popover by itself. Below 640px the bar stays one line (owner, 2026-11-25: show the facts on phones too, but no taller header): the note alone stands for the brand (`top-bar-brand.tsx`) and the facts are an icon button (`stats-icon.tsx`) that opens the same popover. Stories: `header-stats--turning`, `header-stats--overview`, `header-stats--full-bar` (shoot that one at phone width).

## Moving a page to a voice (no drag and drop)

The director asked on 2026-11-12 to take drag and drop out: on a phone a finger that wanted to scroll picked a page up, and a thumbnail is too small to tell which voice a page is. `@dnd-kit` and the assign board are gone. Do not bring dragging back for this, and do not make a page thumbnail anything but "click to open".

- **A move is a button, then a choice, with the page in full view.** "Velg stemme" opens the list of voices beside the page in the lightbox (`voice-picker-panel.tsx`, rules in `voice-picker-model.ts`, docs/spec.md *Putting a page on a voice*): a panel on the right on a big screen, a sheet over the lower part on a phone. The director was shown three designs (a dialog with a grid of every voice, this one, and a two-step instrument-then-voice dialog) and picked this one, because the part's name can be read on the page itself while choosing. Do not turn it into a dialog that covers the page.
- **The lightbox gives a panel its place; the host renders what is in it.** `Lightbox` takes `voicePicker: { open, onOpenChange, render(page) }`. The lightbox owns the layout (side panel or sheet, the light Theme inside its dark one, Escape and back closing the panel first). The host (`category-view.tsx`) owns the open flag, the data and the server actions. A new panel beside the page should follow the same split, since `lightbox.tsx` cannot be storied but the panel's content can.
- **How easy an action is to reach follows how often it is right.** A page with no voice gets the button in plain view (under the page in *Ukategorisert*, above the verdicts in the lightbox). A page that is already on a voice has been decided once, so its move sits in "Flere handlinger". Use the same rule for other corrections.
- **A dialog opened from the lightbox is on top of it only because the lightbox has no `z-index`.** Radix gives a dialog overlay, a menu and a select list no z-index: they stack by their place in `<body>`. The lightbox had `z-index: 1000` until 2026-11-12, and a dialog opened from it landed behind it (the screenshot showed nothing, while the keys still worked). The lightbox covers the app without one, because the app's root Theme is a stacking context (`z-index: 0`). So: no z-index on the lightbox root, none on a dialog or menu to "lift" it.
- **Keys in a panel or dialog must not reach the lightbox.** `isShortcutBlocked` in `lightbox.tsx` skips a key whose target is inside `role="dialog"`, `role="menu"` or `[data-voice-picker]`. Without it, Enter on a voice also approved the page behind. Where the focus is cannot be the only guard: a Radix menu gives the focus back to its own button when it closes, so after "Flytt til annen stemme…" a typed "s" or "i" would have marked the page (found in review, 2026-11-12). So the verdict keys are off while the list is open, and the menu's `onCloseAutoFocus` sends the focus to the list's search.
- **A panel that follows the page is one instance, not one per page.** `VoicePickerPanel` has no `key`: with one, a save still running when the reviewer turned the page ended in an unmounted panel, closed the next page's list and dropped its error. Tag state with its page instead.
- **On touch, do not focus a search field when a panel opens**: the keyboard would cover the list. And scope `:hover` styles to `@media (hover: hover)`, or the last tapped row stays highlighted on a phone.
- **Count the rows a phone really shows.** The sheet first showed three and a half voices on an iPhone 13 (664 px of viewport in Safari). It got to five by taking 70 % of the screen and leaving out the verdict banner while open; on a phone on its side the panel drops its title and scrolls its buttons with the list. Shoot with `--device "iPhone 13"` and `"iPhone 13 landscape"` before calling a list done.
- **What the reviewer compares stands next to each other.** The voice's name is above the page's top left corner, where the part prints its own name (the director asked on 2026-11-13: with the name centred in the header the eyes had to travel on every page). On a big screen the row is padded to the drawn page's left edge, not the frame's (`page-edge-model.ts`, docs/spec.md *Where the voice's name stands*). Put a new fact the reviewer checks against the page in that row or near that corner, not centred and not under the page.
- **A status has one fixed place.** The verdict pill ends at the frame's top right corner on every page. The director asked for this the same day, after the pill first followed the voice's name and so moved with the name's length. A thing the reviewer looks for on every page must not sit after text of varying length, and not on an edge that moves with the page's shape.
- **A row above the page must not change height with its width.** The row's height decides the page's size, and the page's width decides where the row starts: a name that wrapped shrank the page, which narrowed the row, which wrapped the name again, until the page was gone (1024 px wide, 2026-11-13). So the name is one line, cut with "…". Only the harness check found this; a screenshot at one size did not.
- **Pointing at something on the page** goes through the page's stored OCR, which the set's page already sends whole to the browser (`extract` on `PageEntry`: `lines`, `rawLines`, `pageHeight`, `pageWidth`, more than the `ExtractMetadata` type lists). `lib/printed-name.ts` is the pattern: read it as `unknown`, run the parser on it in the browser, and trust a line's place only when it has `centerX` (docs/spec.md, *Pointing at the printed name*). Draw the mark in the margin beside the page (`nameMarkPlace`), inside `PageImage` so it follows a zoom, never on top of the page where there is a margin.
- **A lightbox on a set's page walks the whole set.** Every host passes the same `stripPages` (`orderSetPages` in `lightbox-strip-model.ts`) and holds the open page by id with `useLightboxFocus`, never by index: a verdict or a merge reorders the list under an open lightbox. A new host does the same, not its own subset of pages.

## Touch gestures

- **A row of touch buttons is ordered for a right thumb.** The action used most goes last and widest, at the far right; rare ones (the ⋯ menu) go far left. The director asked for this on 2026-11-09 for the lightbox's review buttons (design A, `TouchReviewRow` in `page-review-controls.tsx`): soft `THUMB_SURFACE` buttons with an icon over the word, the primary one solid. The desktop row keeps its own order, since it is driven by keys.
- **A callback that a gesture handler calls goes through a ref.** In `page-gesture-stage.tsx` an inline `onZoomed` made `showView` a new function each render, so the effect resetting the zoom ran on every render and the first zoom undid itself (seen 2026-11-06, caught by `gesture-check.mjs`, not by the types or the unit tests).
- **Fingers rarely lift together.** Pointer-up comes once per finger, so a pinch must settle when the first finger lifts too, or a pinch that ended below fit stays small.
- **Decide by `e.pointerType`, per pointer, not by device.** A laptop with a touch screen has both. `(hover: none)` is for layout only.
- **The lightbox shows the `display` image (1600 px WebP, about 200 KB), not the cleaned scan** (since 2026-12-13, docs/changes/archive/2026-12-13-lightbox-display-image). The `cleaned` blob is the scan at full size (3,200 to 4,700 px wide, 2 to 9 MB, up to ~120 MB decoded) and loads only on zoom; keep it out of the `srcset`, or a retina iPad picks it again. A page with no display image yet falls back to cleaned in the image route. Before this the owner saw slow loads, stutter, a blank page after a swipe and a jump when the page lands on iPad. Each turn also remounts `PageCard` (`key={groupId}`), so the image the neighbour panel had decoded is dropped. Keep both in mind before blaming the gesture code.
- Validate with `gesture-check.mjs` and real iOS Safari (preview-ui, *Touch gestures in the lightbox*).

## Visual states (Storybook)

Transient UI (upload/processing/error states) is developed and verified in Storybook
stories (`apps/web/src/**/*.stories.tsx`, config in `apps/web/.storybook/`), because those
states are hard to reach in the running app. Read `.claude/skills/preview-ui/SKILL.md`
before changing how anything looks: it covers running Storybook, headless screenshots,
and why a component that imports server actions can't be storied (keep the
presentational half in a leaf component).

## Styling

- Radix component props for layout (spacing, alignment, text sizing)
- Inline `style` with CSS variables for dynamic values (hover states, conditional backgrounds)
- `globals.css` for page-level layout classes only (sidebar, main-content)
- `@import "@radix-ui/themes/styles.css"` in globals.css
- Third-party Radix-based widgets (WorkOS Widgets) take the same theme props as the root `<Theme>`; keep them in sync with `layout.tsx`.

## Waiting and leaving

- **Spinner**: `NoteSpinner` (`app/_components/note-spinner.tsx`) is the app's one spinner: a still eighth note in a spinning ring, always in the accent colour. Use it for every wait with no known progress, never Radix `Spinner` or a hand-made one. Sizes: 14 px in a table or beside a badge, 18 px as a step mark in a list (same as a check circle), default `1.25em` inline in text. The director rejected moving notes (three bobbing notes jumped too much in a list), so keep the note still and let only the ring turn. Radix `Button loading` keeps its built-in spinner.
- **A long task that dies if the page closes** (the Styreportalen sync): show only the task while it runs, guard leaving with `useLeaveGuard(active, message, onLeave)` (`app/_components/use-leave-guard.ts`), and keep the screen on with `useWakeLock(active)` (`app/_components/use-wake-lock.ts`). The guard covers `beforeunload`, in-app `<Link>` clicks and the back button; `beforeunload` alone misses client-side navigation. A task whose state outlives the page in a module store (the bulk sync) needs only `beforeunload` plus the wake lock.
- **The "gjør seg klar" splash** (server asleep, deploy or slow): the text lives in two places that must match, `public/offline.html` (what the service worker serves) and `app/_components/waking-screen.tsx` (the copy `ColdStartGuard` shows in a loaded tab). After any edit to `offline.html`, bump `CACHE` in `public/sw.js` (`notegruva-offline-vN`): the worker caches the file at install, and install runs again only when `sw.js` itself changes, so without the bump returning users keep the old splash. Do not state one cause as fact: the browser cannot tell a cold start from a deploy, so the text says an update "kan være" on its way. Do not promise that all work is saved either (an action in flight may be lost); "Notene dine ligger trygt" is the claim that always holds. Check the look with `node .claude/skills/brand/shot-html.mjs apps/web/public/offline.html tmp/offline-splash.png`.

## Phone layout of a note set's page

Below 640px (`globals.css`, "A note set's page on a phone"): the title runs full
width above a 72px cover, empty credits fold into one "+ Legg til" line, the status
line is a column, and the next step (`.set-primary-actions`: Godkjenn, or Last opp)
is pinned to the bottom of the screen. A button that cannot be used yet gets
`hide-on-mobile` instead of showing disabled (no tooltip on touch). A new primary
action on that page goes in `.set-primary-actions`; secondary ones go in the ⋮ menu.
The bar's CSS stretches direct `.rt-Button` children, so a wrapped control (the
upload's split button, `.upload-split` in `upload-button.tsx`, 2026-12-01) needs its
own rule there for the main part to take the width.
