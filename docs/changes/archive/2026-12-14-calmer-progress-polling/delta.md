# Delta: Calmer progress polling on the set's page

The text to add, change or remove in the two source-of-truth documents. One
entry per section touched. Name the section by its heading. Write the text as it
will stand in the document.

`docs/use-cases.md` stays as it is: it says progress shows while processing runs,
not how often it is fetched.

## docs/spec/processing-pipeline.md

### Changed: *Ingestion: pull queue & autoscale* (the *Web/worker process groups* bullet)

Was:

> `/api/ingest/process` is reduced to a thin **recovery re-kick** (→ `kickProcessing`) that the client's resume loop pokes if a returned-to set's drain may have died.

Becomes:

> `/api/ingest/process` is a thin **recovery re-kick** (→ `kickProcessing`) with no caller in the app: recovery is the server's recovery sweep (*Deploys and shutdown*).

### Changed: *Client safe-to-leave contract* (under *Ingestion: pull queue & autoscale*)

Was:

> The UI (`note-set-detail.tsx`) is a pure observer — per-file progress comes from polling `getFileStatuses`/`getNoteSetStatus` every 3s, not from the kick. It holds the user only **before pages land** (`queued`/`uploading`/`splitting`: bytes/split live only in the in-flight request) via a `beforeunload` guard + a confirm on the in-page back link. After pages are `pending`, leaving is safe; a returned-to/reloaded tab runs a discover-and-resume loop that `router.refresh()`es to surface newly-split files and, as recovery only, re-kicks `/api/ingest/process`.

Becomes:

> The UI (`note-set-detail.tsx`) is a pure observer: progress comes from one polling loop per tab, not from the kick. It holds the user only **before pages land** (`queued`/`uploading`/`splitting`: bytes/split live only in the in-flight request) via a `beforeunload` guard + a confirm on the in-page back link. After pages are `pending`, leaving is safe, and a returned-to or reloaded tab only watches: the server's recovery sweep restarts a set that stalled.
>
> **Polling is light, because the `web` machine pays for it.** Every request runs the session and org check and a database read on the one shared vCPU that also serves every other page (*Fast requests on the web machine*). On 2026-12-14 three loops on the set's page (a status poll, a `router.refresh()` with a re-kick, and the activity pill), each every 3 s, sent about 100 requests a minute per tab during a 208-page re-read. Two or three tabs used up the machine's CPU balance in 6 minutes, and the approvals that followed got the cold-start splash. So:
>
> - One loop per tab. Each tick asks `POST /api/ingest/progress` (`lib/note-set-progress.ts`) for the set's status, its page count and the status of the pages that are not done; a page that has just finished is sent in full once, with its signed image links. It is a route, not a server action: Next runs a tab's server actions one at a time, so a poll as an action holds up every save behind it.
> - The page is rendered again (`router.refresh()`) only when the page count or the phase changes, never on a timer.
> - The loop runs every 3 s for its first minute, then every 10 s.
> - A hidden tab polls nothing and polls at once when it is shown again. The same holds for the list pages that refresh while something processes (`AutoRefresh` on `/notesett` and `/filer`). The upload heartbeat (`/api/ingest/uploading`) is the exception: it keeps going in a hidden tab, since it holds Phase 2 back until the upload is done.

## docs/spec/external-sync.md

### Changed: the activity pill (under *Synchronization*, the paragraph that starts "The rules are the pure `app/_components/activity-model.ts`")

Was:

> The pill polls every 3 s while anything runs and every 30 s otherwise, and at once when a page queues a sync (`nudgeSyncQueue`), on navigation and when the tab comes back.

Becomes:

> The pill polls every 10 s while anything runs and every 30 s otherwise, not at all in a hidden tab, and at once when a page queues a sync (`nudgeSyncQueue`), on navigation and when the tab comes back. Every open tab polls, so the pace is kept slow (see *Processing pipeline* → *Client safe-to-leave contract*).
