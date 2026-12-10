# The back of a sheet follows its front, and Junior parts are their own

Status: done
Date: 2026-12-10

## Why

*Chicken Run* has 69 pages scanned, and the app says 12 of 30 voices are missing.
Part of that is true, and part is our reading:

- The second page of each part prints no title and no part name, so 16 pages of
  2026-12-10 wait under *Ukategorisert*. Each one is the back of a sheet whose front
  names the part.
- The publisher prints an easier **Junior Flute** beside the **1st Flute**. We read
  both as Flute 1, take them for two scans of the same page, and hide the real 1st
  Flute.
- **C Bass** (a tuba part) is not read as any instrument.
- Two backs of the 1st Flute say "à déf. Picc." in the music (French: play this if
  there is no piccolo). We file them under Piccolo.

## What changes

- **Backs.** A page with no title and no part name of its own gets the part printed
  on the other side of its sheet. This happens only when the whole file is scanned
  that way: on every sheet, one side prints the title and the other does not.
- **Junior parts.** "Junior Flute" is its own voice, *junior*, beside Flute 1, the
  way a solo part is.
- **C Bass** is read as the tuba in C.
- **"à déf."** names another part, like "Cue:" does.

### How safe is the rule for backs?

Taking the part from the other side on every sheet would be wrong. In all scans so
far, where both sides name a part, they name the same one 445 times and different
ones 495 times: many files hold two parts on one sheet, or start one page off.

With the limit above, 21 files follow the rule. In them 50 backs do name
a part, and it was the front's part all 50 times. The rule gives a part to 20
pages that have none today (16 from 2026-12-10, 4 from 2026-11-19) and moves the
two "à déf." pages to the 1st Flute. All of them are in *Chicken Run*. One
*Chicken Run* file of 2026-11-19 breaks the pattern in the middle. The limit leaves
it alone, so its backs keep waiting for a person.

These numbers come from the stored text of all scans, not from the finished code.
The build replays the real code on the same pages before anything is merged.

**What the replay showed (2026-12-10).** Old and new code ran on a local copy of all
107 analyzed sets. Two sets change:

- *Chicken Run*: pages with no voice go from 31 to 11. 19 backs get their part (16
  from 2026-12-10, 3 from 2026-11-19), and 7 of those are then hidden, since their
  fronts are extra copies of a part that is already there. The 1st Flute shows
  again. 9 of the 11 pages left are in the file that breaks the pattern.
- *Snow White Fantasy*, an approved set: 1 page. It is a second copy of the
  flute part's page 2, and is hidden behind the first. The estimate above counted
  it as a *Chicken Run* page. It changes only if someone runs the analysis again.

All 8 newly hidden pages were checked against the page they hide behind, by the
part name on their fronts.

## Out of scope

- Files where only some sheets follow the pattern.
- Sorting pages into songs. This is only about the part, inside one set.
- Running the analysis again on *Chicken Run*. That needs its own OK after the
  deploy.

## Decisions

- The title decides which side is the front, not the part name (2026-12-10): words
  in the music ("Cue: Horn", "à déf. Picc.") can look like a part name, but not like
  the song's title.
- One sheet that breaks the pattern stops the rule for the whole file (2026-12-10).
  A page with no voice shows up as a warning. A page on the wrong voice does not.
- A person's choice always wins, also "Flytt til Ukategorisert" (2026-12-10).
- Junior is a voice of the same instrument, not a new instrument (2026-12-10), so
  it sits in the same family in the voice table and needs no new section.

## Open questions

None.
