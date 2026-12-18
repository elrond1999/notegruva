# Delta: No Chromium on the web machine

`docs/use-cases.md` is not touched: what the director sees stays the same.

## docs/spec/architecture.md

### Changed: Web app (Next.js on Fly.io) → Three process groups, one app

Was:

> a small **`web`** group (`shared-cpu-1x`, 2 GB) serves the UI/reads/uploads and fires the processing kick but does no rendering, sharp, or OCR (uploads just land `pending` rows);

Becomes:

> a small **`web`** group (`shared-cpu-1x`, 2 GB) serves the UI/reads/uploads and fires the processing kick but does no rendering, sharp, OCR or Chromium (uploads just land `pending` rows; `launchChromium` refuses to run in the `web` group);

Was:

> and one small **`sync`** machine (`performance-1x`, 2 GB) runs only the Styreportalen sync queue, so the Chromium an upload drives never slows the pages on `web`.

Becomes:

> and one small **`sync`** machine (`performance-1x`, 4 GB) runs every Chromium the app starts: the Styreportalen sync queue, the check before an upload and the portal login, so Chromium never slows the pages on `web`. On 2026-12-13 the check still ran on `web`: it used up the shared vCPU's balance in two minutes, the machine was throttled, `/api/health` timed out and the app showed the "gjør seg klar" splash while the check itself timed out.

## docs/spec/external-sync.md

### Changed: Routes & sessions → `POST /api/external/login/password`

Was:

> The director types their Styreportalen email and password into Notegruva's own form (`app/_components/portal-login.tsx`); the route fills the portal's form in a **headless** Chromium (`signInWithPassword` in `styreportalen/pages/login.ts`) and saves the session.

Becomes:

> The director types their Styreportalen email and password into Notegruva's own form (`app/_components/portal-login.tsx`). The route checks the director's session and takes the org from it, then passes the email, password, **Husk passordet** and org on to the sync machine (`POST /api/external/login/run` at `SYNC_URL`, answered only on the sync machine, which has no public address; `INGEST_CLAIM_TOKEN` is checked when set) and waits for its answer, which it returns as it is. That reaches Fly's private network only, and nothing on the way stores or logs the body. A stopped sync machine is started by the request, which adds about 15 s. On the sync machine (or in the one process in dev) the login fills the portal's form in a **headless** Chromium (`signInWithPassword` in `styreportalen/pages/login.ts`) and saves the session.

### Changed: Routes & sessions → The stored check

Was:

> - `startSyncCheck` writes `{ state: "checking", id, startedAt, pages }` and runs the check in the background of the `web` process that took the request (not awaited). It waits for that machine's `browser` mutex instead of answering `BUSY`.

Becomes:

> - `startSyncCheck` writes `{ state: "checking", id, startedAt, pages }` and kicks the sync queue (*Sync queue* → *Where it runs*); it runs no check itself. The sync machine takes open checks before queued uploads, since a person waits for the answer: it marks the check taken (`takenAt`, conditional on the check id and on `takenAt` being empty, so two drains never run the same check) and runs it, apart from the uploads (`lib/external/check-queue.ts`). Off Fly, or with no `SYNC_URL`, the process that was kicked runs it.

Was:

> - There is no heartbeat. `readSyncCheck` reads a check still `checking` after 3 minutes as failed ("Sjekken mot Styreportalen stoppet"), which covers a `web` machine that stopped under it (the route's own limit is 120 s).

Becomes:

> - There is no heartbeat. `readSyncCheck` reads a check still `checking` 3 minutes after it was taken as failed ("Sjekken mot Styreportalen stoppet"), which covers a sync machine that stopped under it (the check's own limit is 120 s). A check not taken yet is not failed by this: it waits for the sync machine to boot or for its browser slot. A check that nobody took for 10 minutes fails with the same text, so a lost kick does not leave it waiting for good.

### Changed: Routes & sessions → The stored bulk run → The run

Was:

> `runBulkCheck` runs `checkBeforeSync` over the sets in the background of the `web` process that took the request.

Becomes:

> `startBulkCheck` kicks the sync queue, and the sync machine runs `runBulkCheck` (`checkBeforeSync` over the sets), taking the run the same way as a single set's check (`takenAt` on the run) and before any queued upload.

### Changed: Sync queue → Where it runs

Was:

> - **Where it runs.** On Fly only the **`sync`** machine drains the queue.

Becomes:

> - **Where it runs.** On Fly only the **`sync`** machine drains the queue, and the queue holds the open checks (a set's stored check, an org's stored bulk run) as well as the uploads; a drain takes the checks first.

### Changed: Sync queue → Browser per machine

Was:

> - **Browser per machine.** The password login and the voice check (a stored check, for one set or a bulk run, runs in the background of a `web` process, see *The stored check*) still run their own Chromium on `web`, behind the per-machine `browser` mutex; they no longer wait for a sync, which runs on another machine.

Becomes:

> - **Browsers on the sync machine.** The sync machine has two browser slots (`lib/external/mutex.ts`): one for an upload (`browser`), one for a check or a login (`browser-check`). So a check or a login never waits for an upload, which can take an hour; a login waits only for a check, and the other way round. `web` starts no Chromium at all: `launchChromium` throws in any Fly process group but `sync`.

### Changed: Sync queue → Run

Was:

> waits for the per-machine `browser` mutex (one Chromium per machine; in dev, where everything runs in one process, a voice check or login there finishes first, and itself gets `BUSY` while a sync runs),

Becomes:

> waits for the machine's upload browser slot (*Browsers on the sync machine* below),
