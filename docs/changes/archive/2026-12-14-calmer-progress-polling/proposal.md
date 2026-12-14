# Calmer progress polling on the set's page

Status: done <!-- proposed | approved | building | done -->
Date: 2026-12-14

## Why

On 2026-12-14 the owner got the "gjør seg klar" splash right after approving many pages. A re-read of a 208-page set ("Kjør på nytt → OCR + Analyse") had just run. While it ran, the set's page sent the `web` machine about 240 requests a minute for 7 minutes. That used up the shared vCPU's CPU balance. Fly then cut the machine to 1/16 of a CPU, and the approvals a few minutes later pushed it over: page loads took over 3 s and a database connection timed out.

The pages caused this themselves. While a set is processing, one tab runs three loops, each every 3 s:

- the status poll: `getFileStatuses` for every unfinished page (all 208 here), then `getNoteSetStatus`
- the resume loop: `router.refresh()`, which renders the whole set page again on the server (every page, a signed image link for each), and a `POST /api/ingest/process` re-kick
- the activity pill: `GET /api/activity`

That is about 100 requests a minute per tab, and a hidden tab keeps going. The work they watch runs on the workers. The `web` machine only answers questions about it.

## What changes

The set's page shows the same progress, but asks for it far less often:

- **One loop per tab.** The status poll and the resume loop become one loop. Each tick asks one small question: the set's status, how many pages it has, and the status of the pages that are not done yet. A page that has just finished gets its full row once.
- **The page is rendered again only when something new needs it:** when the number of pages changes (a PDF split or an upload brought new pages), and when the set moves on to the next phase (pages read, then analysed, then done). Not on every tick.
- **No re-kick from the browser.** The recovery sweep on the server already re-kicks a set where no page moved for 2 minutes, every minute while ingest is busy. The browser's re-kick every 3 s adds nothing.
- **Slower over time.** Every 3 s for the first minute, then every 10 s. A re-read of a big set takes 10 minutes or more, and a page that finishes 10 s late is fine.
- **Hidden tabs wait.** A tab that is not shown polls nothing, and catches up at once when it is shown again. This also covers the list pages (`/notesett` and `/filer`), which render the whole list again every 5 s while something processes.
- **The activity pill polls every 10 s while work runs** instead of every 3 s. It still polls at once on navigation, when a page queues an upload, and when the tab is shown again.

The upload heartbeat (`/api/ingest/uploading` every 10 s while bytes are sent) stays as it is, also in a hidden tab: it holds Phase 2 back until the upload is done.

Expected: about 10 small requests a minute per tab instead of about 100, and no full page renders between phase changes.

## Out of scope

- A bigger `web` machine (a dedicated vCPU, `performance-1x`). It is worth deciding after this lands, with the new request rate measured.
- The Styreportalen status poll (every 2 s while a set is checked or uploaded, *Synchronization*). It is one small row per tick and was not part of this case.
- Pushing progress from the server (server-sent events or websockets). A held-open connection per tab on a machine that scales to zero needs its own design.
- The database pool's connect timeout. It would turn a slow page into an error, not stop the splash.

## Decisions

- Drop the browser's re-kick, and leave recovery to the server sweep (2026-12-14). The sweep finds a stalled set after 2 minutes. While pages are still queued the workers do not stop (they stop only after 2 minutes with no finished page), so the browser's 3 s re-kick nearly always finds the fleet already running and does nothing. The accepted risk: the sweep runs on the SFTP gateway's tick, so if the gateway is down a stalled set waits for the next deploy's sweep or a new upload's kick. `/api/ingest/process` stays for now as a manual way in, with no caller in the app.
- Render the page again on a change in page count or phase, not on a cursor of changed rows (2026-12-14). Not every write to a page bumps `files.updated_at`, so a cursor would miss changes. The page count and the phase are cheap to read and always right.

- After the first minute the loop polls every 10 s, not 5 s (owner, 2026-12-14).
- The progress read is a route (`POST /api/ingest/progress`), not a server action (2026-12-14). Next runs a tab's server actions one at a time, so the old status poll held up every save behind it, approvals included.
- A finished page's full row carries its signed image links (2026-12-14). Without them the browser loads its thumbnail through the image route, one redirect per page on the `web` machine.

## Open questions
