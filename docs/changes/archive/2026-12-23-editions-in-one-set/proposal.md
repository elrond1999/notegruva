# Two editions of one song in one note set

Status: done
Date: 2026-12-23

## Why

Some songs come in more than one edition: one for full band, and one with
numbered parts ("Part 1 in Bb") for a band of any size. When all the sheets are
scanned together they land in one note set, because they print the same title.
The set then has two "Trombone 1" that are different sheets, the part numbers
are thrown away, and sheets of one edition can be hidden as copies of the other.
*New kids on the block!* holds three editions today, and no one can see from the
voice list which sheet belongs to which.

Notegruva already offers to split a set with two songs, but never one with two
editions: the same title on both sides stops it.

## What changes

- **The numbered edition gets a note set of its own, by itself.** When the
  analysis finds a full set of numbered sheets and a full set of ordinary ones
  for the same instruments, it moves the numbered sheets out. The new set is
  named "New kids on the block! (flex)". Both sets are analyzed again, so each
  gets the right voices and the right missing parts.
- **The set's page says what happened**, with a link to the new set and the
  button **Slå sammen igjen**. After that button the set is never split this
  way again.
- **Notegruva asks first when someone has worked on the set.** If a page is
  approved, a voice is set by hand, pages were moved in by hand, or the set is
  uploaded, the banner with **Del opp**,
  **Se sidene** and **Avvis** shows instead, and nothing moves.
- **A third edition is only suggested.** Sheets that print the header of neither
  edition show in the same banner as a piece of their own. The signs are too
  weak to act on.
- **"Aspirant Solo 2 in Eb" is read as Soloist 2 in Eb.** Today these sheets
  have no voice.
- **The two sets stay apart.** Notegruva does not ask whether they are the same
  song, and does not merge them.

## Out of scope

- Two editions that both have ordinary part names and no numbered one. Nothing
  tested tells them apart safely (see *Decisions*). They stay in one set, and a
  person splits them with the tick boxes.
- Finding editions while the pages are sorted, before the first analysis.
- Pages stored with their part name cut off. They need a new run from the
  source file, which is separate work.

## Decisions

- Editions become separate note sets, not groups inside one set (2026-12-23). A
  note set is one arrangement everywhere else: missing parts, title, score and
  upload all count on it.
- Printed part numbers are the only sign Notegruva acts on (2026-12-23). Tested
  on the 87 stored sets big enough to hold two editions (10 pages or more), the
  rule finds *New kids on the block!* and no other. With looser levels (3 voices
  on each side, 98 sets) the answer is the same.
- Two weaker signs were tried and dropped as triggers. Header lines that only
  some sheets print point at 15 of the 87 sets, and 14 of them do not hold two
  editions. Sheets with no usual
  header line whose music fits together point at 24 of 67 sets, nearly all of
  them ordinary sets with page 2s.
- Once the numbered edition is found, the header sorts the sheets with no number
  (2026-12-23). Compared as printed, "Fanfare & Funk!" and "Fanfare & Funk" are
  two editions. In *New kids on the block!* this puts 3 percussion sheets with
  the numbered edition and 24 sheets with the full band edition. 25 pages print
  neither: the small band edition with its score, and 3 pages of other songs.
- The "Aspirant Solo" sheets go with the numbered edition (2026-12-23): all 12
  print its header.
- Notegruva splits by itself when nobody has worked on the set (owner,
  2026-12-23, as recommended). The sign is clear and one click undoes it.
- The new set gets "(flex)" after the title (owner, 2026-12-23, as recommended).

- "Worked on" covers every choice a person made on the set, not only a verdict or
  an upload (2026-12-23, while building): a split by itself would go over the
  head of those too. That pages were added is no sign, since the printer does it.

## Open questions

None.
