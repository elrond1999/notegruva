# A new analysis never takes the review away

Status: done
Date: 2026-12-22

## Why

A member who moves a page out of a set, or runs **Analyser på nytt**, loses the
set they were reviewing: the voice table goes away and the page shows
"Behandles" until the analysis is done. From 12 Nov to 20 Dec that took 16
seconds in the middle case, and for all 10 page moves one of the two sets
waited over two minutes (that part is a lost wake-up, fixed on its own). It
happens in the middle of the review, which the guiding principle says must
never be.

The cause: a re-run starts by deleting the old result (voices, page types,
links between versions), so there is nothing to show until the new one is
written.

## What changes

- **The old result stays until the new one is ready.** The voice table, the
  open page and all buttons keep working while a set that has a result is
  analyzed again. The badge still says *Behandles* and the step.
- **The new result comes in one step.** The table changes once. An open
  lightbox stays on the page it shows.
- **What a person did during the run wins.** A verdict, a voice, a page type
  or a page taken off its voice while the analysis runs is kept as it is.
- **Pages can be moved while a set is analyzed again**, and the lightbox stays
  open after a move and goes on to the next page.
- **Several moves lead to one analysis.** It starts 5 seconds after the last
  move, not after each one.
- **A failed re-run leaves the old result in place**, with the badge *Feilet*
  and the re-run button as today.

## Out of scope

- A set's first analysis. There is no result to keep, so its page looks as it
  does today, and its pages can not be moved until it is done.
- **OCR + Analyse**. It reads every page again, takes minutes and is started
  on purpose. It keeps the old result too, but nothing makes it faster.
- The upload to Styreportalen stays disabled until the analysis is done.

## Decisions

- The analysis works on a copy in memory and writes it in one transaction at
  the end (2026-12-22). The other way was to save the old result beside the
  live columns and show that during a run. Then every reader and every action
  has to know which of the two it should use. Running the whole analysis in one
  long transaction was dropped too: it would lock the pages for the 10 seconds
  it takes, so a verdict would wait.
- If pages came or went during the run, the result is thrown away and the
  analysis runs once more, instead of being fitted to the new pages
  (2026-12-22). It costs about 10 seconds of a worker and can not give a wrong
  set.
- A version picked with "Bruk denne" stays in use after a new analysis, also
  when it is not approved (owner, 2026-12-22, as recommended). A person chose
  it. It costs one column, `files.version_picked_at`.
- While building (2026-12-22): a page that came to the set after the last
  result shows under *Hele settet* only, not under *Ukategorisert*, until the
  new result places it. **Slå sammen**, **Hører til…** and moving a whole set
  still wait for the analysis to end.
- While building (2026-12-22): this change goes in without **Neste notesett**
  (`next-set`, not merged). If that one comes later, a set that is analyzed again
  should be offered there too: it has a result to review.

## Open questions

None.
