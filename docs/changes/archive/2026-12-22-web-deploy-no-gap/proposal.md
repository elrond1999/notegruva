# A deploy never leaves the app without a web machine

Status: done
Date: 2026-12-22

## Why

Every merge deploys, often several times a day, and a deploy can leave nothing
to answer for up to 24 seconds (seen 2026-12-16). Anyone who opens a page then
gets the "gjør seg klar" splash. The web group has one machine running and one
stopped. A rolling deploy updates the stopped one at the same time as the
running one, so both are away together. The first page after that took 12 to 13
seconds, because the health check says yes before the pages are loaded.

## What changes

- **The web machines are replaced blue-green**: the new ones start and pass
  their check before the old ones go away.
- **The check for a new machine waits until its pages are loaded.**
- The workers and the sync machine are deployed as today, one at a time.

## Out of scope

- A web machine that always runs. Scale to zero stays.

## Decisions

- Two deploy commands from one image, `web` first and then the rest
  (2026-12-22): the strategy is chosen per command, and Fly's blue-green needs
  a health check, which only `web` has.
- The first task is a trial on a throwaway Fly app with one running and one
  stopped machine. Fly's docs do not say how blue-green treats a stopped
  machine. If the trial leaves a gap, this proposal comes back to the owner.
- The trial left no gap (2026-12-22). With a stand-in that is ready 14 s after
  its start, a rolling deploy gave 64 of 593 requests over 1.5 s, the slowest
  19 s. Blue-green gave none in 672, the slowest 82 ms. The stopped machine was
  replaced too. A release that never got ready failed after about 5 minutes and
  left the old machines in place.
- A page gets its files from the machine that made it (2026-12-22). The trial
  showed that the old and the new machines answer side by side for about 10 s,
  and 28 of 33 pages opened in that time missed a script or a style. With a
  cookie that names the page's machine, and Fly passing the request on to it, 0
  of 35 did. Passing it on to any other machine was tried and dropped: it woke
  the sleeping one, which took 9 s.
- The check is answered in `server.ts`, not by a route: it asks Node which of
  Next's pages are loaded. It covers every page, not only the first few, and
  stops waiting after 30 s, so one broken page cannot stop every deploy.

## Open questions

None.
