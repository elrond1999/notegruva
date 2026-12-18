# No Chromium on the web machine

Status: done
Date: 2026-12-13

## Why

On 2026-12-13 the owner approved a set at 20:32 and the app froze on "Notegruva
gjør seg klar …" while they were working. Its upload then failed with
`VOICE_CHECK_FAILED: page.goto: Timeout 60000ms`. The check before the upload
runs a headless Chromium on the `web` machine, which has one shared vCPU. Within
two minutes Chromium used up the CPU balance, Fly throttled the machine to 1/16 of
a CPU, `/api/health` stopped answering, and the portal page could not load in
time. We moved uploads to the `sync` machine on 2026-11-11 for this exact reason,
but the check and the portal login stayed on `web`. The web server should only
serve pages.

## What changes

- **The stored check (one set) and the stored bulk run run on the `sync`
  machine.** `web` only writes the check as `checking` (as today) and wakes the
  sync machine the way it already wakes it for an upload. The sync machine takes
  open checks before queued uploads, because a person is waiting for the answer.
  What the director sees does not change.
- **The portal login runs on the `sync` machine.** The login route on `web`
  checks the director's session, then passes the email, password and org on to
  the sync machine over Fly's private network and waits for its answer. The form
  works as today. A login that wakes a stopped sync machine takes about 15 s
  longer.
- **`web` can no longer start Chromium.** `launchChromium` refuses to run in the
  `web` process group, so a new call on `web` fails loudly in a test or on the
  first try, instead of slowing the app down quietly.
- Off Fly (dev), or with no `SYNC_URL`, everything still runs in the one process.

## Out of scope

- Page images straight from the bucket, and a lighter boot for `web`. These are
  separate changes.
- A bigger VM for `web`. Once Chromium is gone, the shared vCPU should be enough.
- How the check, the bulk run and the login behave, and what they show.

## Decisions

- The login is passed on and waited for, not stored as a job like the check. It
  is rare and the form needs the answer (a wrong password keeps the form up), so
  a stored job would add a state for nothing. The password crosses only Fly's
  private network and is never stored or logged on the way (2026-12-13).
- A check's 3-minute limit counts from when the sync machine took it, not from
  when the director started it, so time spent waiting for the machine to boot
  does not fail it. A check nobody took for 10 minutes reads as stopped, so a
  lost kick does not leave it waiting for good (2026-12-13).
- The sync machine gets a second browser slot, for checks and logins only, and
  4 GB instead of 2 GB. An upload can take an hour, and a check or a login
  that waited for it would leave the director waiting too. Owner's choice,
  2026-12-13.
- `launchChromium` throws in every Fly process group but `sync`, not only in
  `web`, so a worker can't start one either (2026-12-13).

## Open questions

None.
