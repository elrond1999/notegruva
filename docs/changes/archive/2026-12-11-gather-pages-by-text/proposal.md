# Tap a text on a page to gather the song's pages, behind a flag

Status: done <!-- proposed | approved | building | done -->
Date: 2026-12-11

## Why

Too many pages end up in the wrong note set, and putting them right means
finding and ticking them one by one. A person sees at once which line on a page
is the song's name. Tapping that line should be enough to bring the song's pages
together. Today a tap on a page does nothing.

## What changes

In an organization with the WorkOS feature flag `gather`:

- **Tap a line of text on a page in the large view.** The line is marked, and a
  small panel shows the text as Notegruva read it. The person can correct it, and
  tap more lines. A page must then have all of them.
- **Where the text stands counts too.** A title fits a page that prints it at the top
  or the bottom, not one that has it in the middle of the music. A catalog number or
  an order number fits wherever it is printed, also up the side of the page.
- **The panel says how many pages fit, not which.** On a note set's page: "14
  sider utenfor dette notesettet: 9 usorterte, 5 i «Polar Express»". It also says
  how many of the set's own pages have the text.
- **Hent sidene** brings them into the note set. Unsorted pages are included from
  the start. Pages in another note set are not: each such set is listed by name
  with its page count, and the person ticks the ones to take from.
- **In the staging area** the same tap gathers unsorted pages only, into a new
  note set. When a note set has pages with the text, the panel names it and offers
  to put the pages there.
- **Generic text gets no button.** A text found in more than three other songs, or
  one that is an instrument, a tempo or a credit, says so and asks for one more
  line: "Finnes i 43 notesett. Velg en linje til."
- **A large move asks twice.** When more than 20 pages would move, or pages would
  leave more than one other note set, **Hent sidene** opens a question first: "Flytt
  34 sider? 22 usorterte, 8 fra «Polar Express», 4 fra «Mambo»". The button there
  repeats the number: **Flytt 34 sider**.
- **Angre** puts every page back where it came from.

The count is ready when the person taps, because all the lines on a page are
counted when the page opens.

## Out of scope

- **Stricter automatic sorting.** The other half of the idea: pages placed only by
  scan order would wait as suggestions. It changes sorting for every upload and
  needs a replay on real batches first, so it is the next change.
- Pages with no readable text. Nothing here finds them.
- Text printed sideways other than along the left or right edge (the outer 6% of the
  page). OCR does not read it.
- Misread text. Only the same letters and digits count. A person can correct or
  shorten the text.
- Remembering the text as a rule for later uploads.

## Decisions

- **A real WorkOS feature flag** (owner, 2026-12-11), slug `gather`. The flag alone
  enables it. There is no setting for directors, since nothing happens until a
  person presses a button.
- **Counts for unsorted pages, pictures for pages in other note sets** (owner,
  2026-12-11, after seeing the first version). The first decision was counts only.
  Each set's name is also a link.
- **Pages in other note sets can be taken** (owner, 2026-12-11), but never without
  a tick per set. In the largest organization 51 of 118 set titles are also read in
  another set. A medley, for one, prints the names of its songs.
- **Never taken:** pages of a set that is approved, published, being uploaded or
  being processed. The panel lists such a set with the reason. Nor every page of a
  set: that is **Slå sammen**. Nor a page a person moved out of this set, or said
  "Ikke her" to.
- **Count songs, not pages.** A real song can have 300 pages. Measured: "Tuba" is in
  43 sets, "Flute" in 40. Of 118 titles, 103 are in two other sets or fewer.
- **The limit is three other songs**, a constant. It asks for a second line for 6 of
  those 118 titles. Among unsorted pages, where there are no sets to count, a song
  is a title that at least two of the matching pages read.
- **A large move needs a second confirmation** (owner, 2026-12-11). The limits are
  proposed here: more than 20 pages, or more than one other note set losing pages.
  Measured on the same 118 titles with every other set ticked: 24 would ask, 22 of
  them for the number of sets and 2 for the number of pages. Unsorted pages come on
  top of that. Half the sets hold 18 pages or fewer, so a lower page limit would ask
  for many ordinary songs, and a question that always comes is no longer read.
- **The zone of the page, not the exact place** (asked by the owner, 2026-12-11).
  Measured on the titles of the largest organization's sets, over the pages that
  print them:

  | a page fits when it has the title | pages of the set itself kept | pages in other sets still found |
  |---|---|---|
  | anywhere | 1,777 | 313 |
  | at the top (20%) or the bottom (12%) | 1,740 | 233 |
  | at the top only | 1,406 | 148 |

  Page 2 of a part prints the title small at the edge, not where page 1 has it, so
  asking for the same place loses a fifth of the right pages.
- **Whole words in a line**, so "Mambo" finds "Mambo - 2" but not "Mambolero".
- **No new table for the text.** One tapped text took the database 0.30 to 0.35
  seconds over 2,800 pages, and every line of one page 0.45 to 0.55 seconds
  (2026-12-11, exact lines, without network time). A table of lines is the next
  step if the number of pages grows a lot.
- **The server works the match out again when the button is pressed.** If the pages
  are not the ones the person saw counted, nothing moves and the new count is shown.
- **Text places.** Today a line is stored with its centre and height only. New
  reads also store where it starts and ends and the size of the image. On older
  pages the width is estimated, so nothing has to be read again.

## Must be fixed first

The app reads the text up the side of a page (a store's order number), but the code
that saves the result leaves it out (`process-and-store.ts`, `run-analyze.ts`). No page
in production has it now, so sorting by order number does not work there. The staff
width is left out in the same places. That is a bug against what the documents say, so
it is fixed in a PR of its own before this. Pages that are in already need their edges
read once more, with an operator command.

## Before it works in production

The owner creates the flag in WorkOS, environment *Production*, *Feature Flags*:
slug `gather`, a rule for the organization that should have it serving True,
*Everyone else* on False, enabled for the environment. Until then the app behaves
as today.

## Open questions

None. The owner approved this on 2026-12-11, with the limit of three other songs, that pages in
other note sets start unticked, and when a move asks twice (more than 20 pages, or
more than one other note set).
