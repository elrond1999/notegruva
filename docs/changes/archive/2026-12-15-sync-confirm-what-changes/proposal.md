# The question before a re-sync says which voices are replaced, and why

Status: done
Date: 2026-12-15

## Why

Before a re-sync the question says "Bare endringene lastes opp (1 fil: 1
erstattes med ny versjon). 23 stemmer er uendret og blir liggende." The
director is about to swap a file the musicians already use, and cannot see
which voice it is or what is different in it. The owner asked on 2026-12-15,
at the first re-sync after `archive-page-order`: "To see what is being replaced
here, can we show a bit more information? What voice is this? Which page?"

Two things are missing. The question does not name the voice, though the check
knows it. And the check cannot say what changed in a voice: the record of an
upload holds one fingerprint for the whole file, so "a page was rotated" and
"the pages lie in a new order" look the same.

## What changes

**The question names what is replaced.** On a re-sync, after "Dette lastes ikke
opp" (unchanged, still first), the question lists the voices whose file in
Styreportalen is replaced, each with what changed:

> Dette erstattes i Styreportalen:
> - **Klarinett 2**: samme sider i ny rekkefølge (side 1 og 2 har byttet plass).
> - **Trompet 1**: side 2 er endret, side 4 er ny.
>
> Nye stemmer: Horn 3.
> 23 stemmer er uendret og blir liggende.

Voices with the same reason share a line ("**Fløyte 1, Obo og Tuba**: samme
sider i ny rekkefølge."), so a set where 30 voices only changed order does not
give 30 lines. New voices are named in one line. Unchanged voices are counted,
as today. A first upload is as today: it only counts what goes up.

**What it can say about a voice:**

| What changed | Text | Known for |
|---|---|---|
| Same pages, new order | "samme sider i ny rekkefølge", and "(side 1 og 2 har byttet plass)" when exactly two pages changed place | every file, also the ones in the archive today |
| The voice was renamed, pages the same | "nytt filnavn" | every file |
| A page was edited (rotated, cropped, cleaned again) | "side 2 er endret" | files uploaded after this change |
| A page is another scan than before | "side 2 er byttet ut med en annen skanning" | files uploaded after this change |
| A page was added or taken out | "side 4 er ny", "1 side er tatt ut" | files uploaded after this change |
| Other, for a file uploaded before this change | "har nå 3 sider, filen i Styreportalen har 2", or "en eller flere sider er endret" | files in the archive today |

A page number here is the page's place in the voice as the set's page shows
it.

**The record of an upload holds each page.** From this change on, the record
of an uploaded part also holds, per page in the order sent, the page's id and
its hash. That is what lets a later re-sync say which page was edited, swapped,
added or removed. The files in the archive today have no such list. For them
the check still finds the most common case exactly: it puts today's pages in
scan order, and when that gives the recorded fingerprint, the pages are the
same and only the order is new (every file went up in scan order until
`archive-page-order`).

## Out of scope

- The voice names are not links, and the question shows no page pictures. The
  voice table is on the same page.
- The bulk upload on the home page: it offers only sets not uploaded yet, so
  it never replaces a file.
- No set is uploaded again by this change, and no record is filled in for
  files already in the archive.
- What the set's page says after the upload.

## Decisions

- 2026-12-15: this changes one part of the decision of 2026-12-12 ("the
  confirm names what will not go up and counts the rest"). Its point stays:
  what does not go up comes first, and a first upload still only counts. A
  replaced file is something the director decides on too, since it swaps what
  the musicians have, so it is named. The owner approved it with the proposal
  ("Yes, record pages", 2026-12-15).
- 2026-12-15: voices with the same reason share one line. Why: 30 of the
  voices in "The hunchback of notre dame" are replaced for the order alone,
  and the 2026-12-12 decision came from a long list hiding two lines that
  mattered.
- 2026-12-15: the record holds the page's id and its hash, not the hash alone.
  Why: the id tells "the same page, edited" from "another scan in its place",
  which is the most common reason a file changes after a rescan. About 100
  bytes a page in the set's row; no new column, `external_parts` is JSON.
- 2026-12-15: the reason is worked out in the check (`summarizeChanges`), in
  code with tests, and stored with the check's result. The component only
  prints it. A stored check from before the change has no reasons and shows
  the count, as today.

- 2026-12-15: uploads record each sent page from now on. The owner chose it
  ("Yes, record pages") over a question that only says what it can work out
  from today's record. Without the list the question could name every replaced
  voice and say "same pages, new order", but never which page changed after a
  rescan or an edit.

## Open questions

None.
