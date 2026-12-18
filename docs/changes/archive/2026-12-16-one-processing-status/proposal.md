# One status while a note set is processed, the same everywhere

Status: done
Date: 2026-12-16

## Why

The owner opened a set that was being processed and saw the same thing said
five times: the pill in the top bar, the status line, a centred panel
("Kategoriserer... Steg 2 av 3"), the line "Notesettet er ikke ferdig
prosessert ennå", and a greyed-out upload button. The places do not agree
either. For one and the same step the panel says "Kategoriserer" and the
pill's list says "Finner stemmene".

## What changes

**The set's page says it once, in the status line.** Under the badge
*Behandles* the line names the step and how far it has come, with a thin bar
below:

> **Behandles…** Finner stemmene  (to the right: Steg 3 av 4)

- While pages are read it counts them: "Leser sidene, 34 av 36".
- The centred panel is gone, and the pages move up under the status line.
- "Notesettet er ikke ferdig prosessert ennå" is gone.
- **Last opp til Styreportalen** is hidden until processing has finished, on
  every screen. On a phone it already is.

**One list of steps, used everywhere.** Reading the pages counts as step 1, so
a run is one row of four steps:

| Step | Text | The panel says today | The pill's list says today |
|---|---|---|---|
| 1 | Leser sidene | Behandler filer | Leser sidene |
| 2 | Ser etter like sider | Finner duplikater | Ser etter like sider |
| 3 | Finner stemmene | Kategoriserer | Finner stemmene |
| 4 | Lagrer | Lagrer | Lagrer |

| Place | Today | After |
|---|---|---|
| The set's page | status line and panel, different words | status line: step, "Steg 3 av 4", bar |
| The pill's list | step | the same step, and "steg 3 av 4" |
| The row on the home page | *Behandles*, an empty space where the voice squares go | *Behandles*, and the step in that space |
| The tooltip on the badge (home page, **Filer**) | "Sidene rettes opp, leses og sorteres etter stemme" | the step |

**They change at the same time.** The pill, the set's page and the two lists
(the home page and **Filer**) each ask the server on their own timer, up to 10
seconds apart. When one of them sees a new step, the others ask at once.

**A failed run is also said once.** Today the page shows the badge *Feilet*
with "Åpne notesettet for å prøve på nytt" (on the set's own page), and under
it a red box, "Pipeline feilet". The box goes, and the text becomes
"Behandlingen stoppet. Prøv på nytt fra menyen på notesettets side."

## Out of scope

- The pill itself ("Behandler 1 notesett"). It covers the whole organization
  and shows on every page.
- The animation while files are sent from the browser. The set is then *Samler
  sider*, and the tab must stay open.
- The label on each thumbnail while that page is read ("Rensing…"). It is about
  one page, not the set.
- Cover, title and credits stay hidden while the set is processed, as today.
- The upload to Styreportalen and its own progress view.

## Decisions

- 2026-12-16: the status line carries the progress, not a full-page view like
  the one for the upload. The owner chose it of two sketches. Why: processing
  also starts again after small actions (moving a page, "Analyser på nytt"),
  and a full-page view would take the pages away each time.
- 2026-12-16: the same status in every place that reports it (the owner).
- 2026-12-16: the home page and **Filer** also ask at once when the pill or
  the set's page sees a new step, so a list open next to the pill does not
  lag behind it. Why: the owner asked for the same status in all places.
- 2026-12-16: the words are the ones the pill's list has today. Why: they are
  plain, and "Kategoriserer" does not say what is sorted into what.
- 2026-12-16: only the set's page shows the page count ("34 av 36"). Why: the
  pill is refreshed more slowly, and two different counts on one screen is the
  problem we are fixing. The step changes rarely enough to keep in step.
- 2026-12-16: the bar has four parts and shows no percentage. Reading the pages
  fills the first part page by page, and that part is half the bar, since it is
  the long one. Nothing measures how far the other steps are.

## Open questions

None.
