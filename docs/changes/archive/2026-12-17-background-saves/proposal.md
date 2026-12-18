# Small changes on a set save in the background

Status: done
Date: 2026-12-16

## Why

The owner, 2026-12-16: small adjustments on a note set (ignoring a page,
approving it, moving it to unsorted, and the like) must happen in the
background. A spinner may say that something is being saved, but the member
must never be stopped from working on the set. Today about half of these
actions hold the screen until the server answers: a picker that will not
close, a dialog with a busy button, a bar that is disabled. On a slow or busy
web machine that is seconds per click, and twice the same day it ended in
the "svarer tregt" splash.

## What changes

- **Every small change on a set shows at once and is saved behind it.** The
  picker, dialog or menu closes when the member chooses, and the page shows
  the result right away: the page on its new voice, the new voice in the
  table, the renamed voice, the removed voice, the page marked for a rescan,
  the pages gone from the set after a move, the suggestion's pages in the
  set, the duplicate unlinked, the new page category, the new cover. The
  member can go on with the next page, open the lightbox, or leave the set.
- **One small indicator says what is still being saved.** While any save is
  on its way, a quiet "Lagrer …" with a spinner shows in the set's header
  (with a count when there is more than one). It goes away when all are in.
  It never covers anything and never needs a click.
- **A failed save undoes itself and says so.** The page goes back to how it
  was before that change, and the indicator turns into a short error ("Kunne
  ikke flytte siden. Prøv igjen.") that the member can close.
- **Leaving is safe.** Saves go on when the member opens another set or
  page in the app. Only closing the tab or reloading while a save is on its
  way asks "Endringer lagres fortsatt. Vil du forlate siden?".
- **The page catches up once, not after every click.** The actions no longer
  re-render the set page in their answer (`revalidatePath`). When the last
  save is in, the page refreshes once, so what the server worked out (voice
  counts, the order, the status) replaces the guess.

The actions this touches, from a map of the code made 2026-12-16: choosing
or clearing a page's voice, **Ny stemme**, renaming and merging a voice,
removing a voice, **Ny skann** on a voice or score row and on the cut-scan
notice, **Flytt til notesett…**, **Flytt til nytt notesett**, **Flytt til
usorterte**, **Del opp** on a split suggestion, **Legg til** on a suggestion
of unsorted pages, unlinking a duplicate, changing a page's category, and
choosing the cover. The verdicts, image edits, **Ikke her**, hiding a split
suggestion and the title fields already work this way and move onto the
same mechanism.

## Out of scope

- Work that is not a small change: **Analyser på nytt**, **OCR + Analyse**,
  the upload to Styreportalen, merging or deleting a whole set. They start
  background work already and show it in the top bar's pill.
- Saving while offline, or keeping unsaved changes after the tab closes.
- The staging area (*Usorterte sider*). It can use the same mechanism later.

## Decisions

- One shared queue for the set's page rather than each button keeping its
  own busy flag (2026-12-16). Next.js already runs one tab's server actions
  one at a time, so the order of saves is kept for free; the queue only adds
  the indicator, the undo on failure and the one refresh at the end.
- Renaming a voice still waits for the server's check of the new name
  (2026-12-17, while building): the check can come back with a question
  ("the same as Trumpet 2: move the pages there?"), which needs the
  member's answer before anything is saved. Once the name is saved, or
  kept, the rest goes on in the background.
- The indicator sits in the set's header, next to the title (owner,
  2026-12-16).
- A move that takes every page out of the set still waits for the server
  with a short spinner, since there is no set left to work on (owner,
  2026-12-16).
- One PR for all of it (owner, 2026-12-16, against the recommendation of two:
  the queue and voice actions first, then the rest).

## Open questions

None.
