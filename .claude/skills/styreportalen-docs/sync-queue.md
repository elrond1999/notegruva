# The sync queue in prod

The design is in `docs/spec.md`, *Synchronization* → *Sync queue*. This is how to look at it.

## What is queued or running

Read-only, with the prod `DATABASE_URL` (see the `diagnose` skill for access):

```sql
SELECT id, title, external_ingest_status, external_ingest_queued_at,
       external_ingest_run_id, external_ingest_heartbeat_at,
       now() - external_ingest_heartbeat_at AS since_beat,
       external_ingest_progress->'trail'->'current' AS step
FROM note_sets
WHERE external_ingest_status IN ('queued', 'running')
ORDER BY external_ingest_queued_at;
```

- `running` with `since_beat` over 60 s: the run's machine died. The next kick (a page that
  shows the set, a new upload, a boot) takes it again and resumes from `external_parts`.
- `running` with a fresh `since_beat` but the same `step` for minutes: the run hangs. The
  heartbeat is a timer of its own (every 10 s), so it says "the machine is alive", not "the
  sync moves". The page keeps the same percent (3 % = `rehydrate`, the "Kobler til
  Styreportalen" row). Since the stall watch (`stallMs` in `sync-queue.ts`, 6 min with no new
  step) such a run fails by itself with code `STALLED`; before it, it hung until **Avbryt**.
  To see where it hangs: `fly logs -a notegruva --no-tail | grep external-sync` prints one
  `step <name>` line per step, and inside `rehydrate` also `session probe: in|out|unknown`,
  `saved login read, signing in again`, `trace dropped before the sign-in` and
  `failed (<code>), storing the debug bundle`. The last line printed is the call before the
  hang. Seen 2026-11-12 on `rehydrate` (9+ min) before those lines existed, so the call was
  not found; the ones with no timeout there are the WorkOS Vault read (`loadLogin`),
  `tracing.stop` (`dropTrace`, `stopTrace`), `storageState` and the bundle upload.
  `fly ssh console` to look at the machine's processes is denied in auto mode; ask the owner.
  - **Save the logs at once.** `fly logs --no-tail` gives only the last ~100 lines of the
    whole app, so a hang is gone from it within the hour (2026-11-12: nothing left 50 min
    later). Redirect it to a file while the run still hangs. There is no log drain.
  - **How the run ended narrows it.** The `external.sync` row in `stage_timings` has
    `outcome` and `stepsMs`. `aborted` after **Avbryt** means the hung call was a Playwright
    one (cancel only closes the page, context and browser), so not the Vault read or a DB
    write. That was the case on 2026-11-12 (44.6 min on `rehydrate`), which leaves
    `tracing.stop` and `storageState`. Both now have a limit (`withDeadline`,
    `lib/external/deadline.ts`): an error "tracing.stop did not finish in 30 s" or
    "storageState did not finish in 30 s" on a set names the one that hung.
  - An aborted run sends nothing to Sentry. The Sentry connector in a Claude session may
    also point at another organisation: check the org before trusting an empty search.
- `running` with no `external_ingest_run_id`: left from before the queue (the old SSE route).
  The queue never takes it; **Avbryt** on the set's page resets it.
- `queued` and nothing running: no machine has kicked the queue. Opening the set's page does.

Which machine ran a finished or failed sync, how long each step took, and the error: one
`external.sync` row per run in `stage_timings` (`detail` has `machine`, `stepsMs`, `bytes`,
`files`, `error`). `external_ingest_error` on the set has the user-facing message.

```sql
SELECT recorded_at, duration_ms, success, detail
FROM stage_timings
WHERE note_set_id = '<id>' AND stage LIKE 'external.%'
ORDER BY recorded_at;
```

When the portal login was last used: `SELECT portal, captured_at, last_seen_valid_at FROM
external_sessions`. Never `SELECT *` there: the row holds the session cookies, and auto mode
denies it as credential materialization.

## The sync machine (moved off `web` on 2026-10-28)

The queue runs on its own Fly process group, `sync`: one `performance-1x` machine (dedicated CPU since 2026-11-11, a shared one got throttled) that
`web` wakes with `POST http://notegruva.flycast:8081/api/external/sync/kick` and that
stops itself 2 minutes after the queue is empty (autostop is disabled for it). See
`docs/spec.md`, *Sync queue* → *Where it runs* / *Stopping*.

```sh
fly status -a notegruva                     # the `sync` row: started while a set syncs, stopped after
fly logs -a notegruva --no-tail | grep -E "sync-queue|external-sync|external-ingest|sync kick"
```

- `sync kick forward failed` (on `web`): the kick did not reach the sync machine. Check that
  the `sync` group has a machine (`fly scale count 1 --process-group sync`), and that
  `SYNC_URL` is set. Sets wait as `queued`; nothing is lost.
- `sync queue empty, stopping the machine` then a `SIGTERM received`: the normal stop.
- The sync machine restarting right after that log line means the restart policy is not
  `on-failure` for `sync` (fly.toml `[[restart]]`).
- `/api/external/sync/kick` and `/api/ingest/claim` share `INGEST_CLAIM_TOKEN`. When the
  secret is unset, both routes accept any caller. `/api/external/login/run` checks it too
  when set; on Fly it answers only on the sync machine, which has no public address.
  The secret was not set in production on 2026-12-13.
- Since 2026-12-13 the sync machine also runs the check before an upload and the portal
  login, so no Chromium runs on `web` (`launchChromium` throws there). A check waits as
  `checking` with no `takenAt` until the sync machine takes it
  (`lib/external/check-queue.ts`); a check that stays untaken means the kick did not
  arrive (see the forward failure above). It reads as stopped after 10 min untaken, or
  3 min after it was taken. Checks and logins have their own browser slot, so they never
  wait for an upload.

## "Vi oppdaterer Notegruva" (seen 2026-10-28, before the move)

The service worker (`apps/web/public/sw.js`) shows the `offline.html` splash for any
navigation over 3 s or any 5xx, and after two quick retries parks on a "try again" text
(now "Notegruva svarer tregt akkurat nå …"; it used to say "Vi oppdaterer …"). While the
sync ran on the single `shared-cpu-1x` web machine, the Chromium pushed page renders over
3 s and users got that text with no deploy running. `/api/health` still answered in ~0.4 s.
If it comes back, look for what else is loading `web` the same way. It did on 2026-12-13:
the check before an upload still ran its Chromium on `web` (fixed the same day, see above).
