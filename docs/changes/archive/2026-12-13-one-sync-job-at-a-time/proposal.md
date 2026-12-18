# One Styreportalen job at a time

Status: done
Date: 2026-12-13

## Why

The owner queued two sets for Styreportalen and the pill showed both as
"Sjekker stemmer og oppføringer i Styreportalen" at once. The owner: "We should
always do max one job at the time."

Today the sync machine has two lines that run side by side: the checks before
an upload (one at a time) and the uploads (one at a time). So a check runs
while an upload runs, two browsers are open against the same portal login, and
a check that has not started yet is shown as if it runs.

## What changes

- The sync machine runs one Styreportalen job at a time: a check before an
  upload, a bulk check, or an upload. One line, not two.
- When the running job ends, the next one is an open check if there is one (a
  person waits for its answer), else the oldest queued upload. A check no
  longer runs beside an upload: it waits for the upload to finish.
- A check that waits its turn shows as "Venter på tur" in the pill and on the
  set's page, like a queued upload. Only the one that runs says "Sjekker
  stemmer og oppføringer i Styreportalen".
- The two browser slots become: one for the running job, one for a portal
  login.

## Out of scope

- The portal login (the director types email and password). It stays outside
  the line with a browser of its own, since a person sits at the form and it
  takes seconds. See *Open questions*.
- How long an upload takes, and the stall watch.

## Decisions

- Checks go before queued uploads, but never stop a running upload. A running
  upload is not paused for a check: resuming costs a new login and a new
  rehydrate. (2026-12-13)
- A check can now wait as long as the upload ahead of it (up to an hour). The
  limit for a check nobody takes (10 minutes, "Sjekken mot Styreportalen
  stoppet") then fails good checks, so a check waiting behind a running job is
  not failed by that limit; the limit only applies while no job runs.
  (2026-12-13)

- The portal login keeps a browser slot of its own and does not wait in the
  line: a person sits at the form, and it takes seconds. Owner approved
  2026-12-13 ("Go").
- Waiting does not count toward the 10-minute "lost check" limit through a
  stamp, not a lookup of running jobs: while the drain runs, it stamps
  `waitSeenAt` on the checks that wait every minute. A machine that died
  stops stamping, so a lost check still fails. (2026-12-13)

## Open questions

None.
