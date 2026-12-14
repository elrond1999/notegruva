# Time saved in the top bar facts

Status: done
Date: 2026-12-14

## Why

The owner wants the top bar's facts (*Arkivet i tall*) to say what Notegruva is
worth to the band, not only how big the archive is: how much time it has saved
them.

## What changes

The top bar gets one more fact, *spart*: the hours Notegruva has saved, worked
out as 2 minutes for every scanned page. Today's org (7 174 pages, 239 hours) would show
"1 måned og 2 uker spart". It turns with the other facts, right after *sider skannet*,
and the popover gives it a line saying how it is worked out, so nobody reads it
as a measured number.

## Out of scope

- Measuring real time spent (how long a director spends in the app, or how long
  sorting by hand takes). The number is an estimate and says so.
- A per-set or per-upload part (time saved on preparing and uploading to
  Styreportalen). Left out for one simple assumption to defend.
- Showing the fact anywhere but the top bar and its popover.

## Decisions

- Based on scanned pages, not published sets (owner, 2026-12-14): it grows as
  soon as people scan, like the paper facts, and one assumption is easy to say
  in one line.
- 2 minutes per page (owner, 2026-12-14): the time to sort, name and file one
  page by hand.
- Counts the same pages as *sider skannet*, copies and ignored pages included
  (2026-12-14): each was handled by Notegruva instead of by a person, and the
  facts then agree with each other.
- Shown in minutes under an hour, hours under a working day, and above that as
  whole working years, months, weeks and days ("1 måned og 2 uker"), with days
  as the finest unit (owner, 2026-12-14: hours beside days made it harder to
  read). The hours left over are dropped, so it never says more than was saved.
  It counts working time (7.5-hour day, 37.5-hour week, 52 weeks a year),
  because saved time is work: calendar days would make 240 hours read as
  "10 dager". The popover line says so and gives the total in hours.

## Open questions

None.
