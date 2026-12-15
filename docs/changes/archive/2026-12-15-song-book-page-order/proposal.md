# Song books: page order and missing songs

Status: done <!-- proposed | approved | building | done -->
Date: 2026-12-15

## Why

A member of a school band asked whether the pages of a voice can be ordered by
page number. Their set, "18 Christmas Songs", is a song book: every part page
holds one to three short songs, each under a numbered heading ("5. Stille
Nacht"). The stack was scanned in the right order, and Notegruva shows 8 of its
9 voices scrambled. In the same set one voice has 1 page where the others have
11, and the voice table says 9 of 9 voices, none of them short.

The order is worked out from what each page prints. Three of those signs fail
on a song book:

- The pages print no page number (0 of 89 part pages).
- The "first page" sign is on nearly every page: every page starts a new song
  with its own title and "Arr.:" line.
- The bar number sign reads tempo marks. A tempo mark says how fast to play: a
  note sign, "=" and a number ("♩ = 92"). OCR loses the note sign and reads
  "= 92". The rule that skips tempo marks looks only at the character right
  before the digits, so "=92" is skipped and "= 92" is not. The pages are then
  sorted by how fast each song goes.

The one thing that does say the order, the song number in each heading, is read
by no rule today.

## What changes

Nothing here needs an AI model. Both steps are plain rules on OCR text that is
already stored.

### Step 1: page order

**Song numbers order the pages.** A new sign is read on every page: the numbers
of its song headings. In a voice, the page whose lowest song number is lower
comes first. It ranks just below a printed page number and above the "first
page" sign. An order a person dragged, and a printed page number, still win.

**What counts as a song heading.** A line of the page's OCR text that:

1. starts with a number from 1 to 99, a full stop and a name ("17. We Wish You
   A Merry Christmas"). This is the shape the parser already knows as a
   numbered movement title. "17. mai" is a date and does not count.
2. has a name that starts with a capital letter. A zero that OCR read for a
   capital O counts ("16. 0 Tannenbaum").
3. has a word of four letters or more in the name, and does not open with a
   word of the music ("1. Solo", "2. Play", "1. Opt.").
4. does not open with an instrument's name: "3. Bass Clarinet" and "2. Oboe"
   are part labels. A title that holds an instrument further in still counts
   ("7. Jingle Bells").
5. is not in the footer.

A suite that numbers its movements the same way ("2. Andante", "3. Waltz") is
read the same way, and its numbers rise through the part too.

**How much evidence a voice needs.** The song numbers order a voice only when
three or more of its pages start with three different numbers. Below that the
voice is ordered as today.

**A page with no song number** in such a voice (the end of a song that runs
over the page turn) keeps its place: it takes the song number of the page
scanned before it, so it stays right after that page. Bar numbers, which also
only some pages have, work as slots: the pages with a bar number are put in
order among themselves, and a page without one stays where the weaker signs put
it. This fixes
a fault in today's sort: when only some pages of a voice have a bar number, the
pairwise comparison is not one consistent order, and the result can depend on
the order the pages came in. 8 of 197 voices with three or more pages have such
a loop today.

**Tempo marks stop counting as bar numbers.** A number after "=" is a tempo
mark, with or without a space ("=92", "= 92", "Andante = 84").

### Step 2: a warning for missing songs

Built after step 1, on the same stored song numbers, and shipped in the same
PR.

In a song book (a set where some voice passes the three-page rule above), a
voice **may be missing songs** when it does not read a song number that at
least half of the other voices read, and either

- two or more such songs are in a row, or
- one such song is the first on a page in at least half of the other voices
  (a lost page that held one song).

One unread number in the middle of a page is taken as a heading OCR missed.

**What the member sees.** The voice's row says which songs, in the place where
"kan mangle sider" stands today: "1 side, kan mangle sang 1 til 16". The voice
counts under the chip **Kan mangle sider**, and the set is *Mangler stemmer*
with the detail it has today ("1 stemme kan mangle sider"). No new chip, no new
status. The set list reads the same stored summary as today
(`note_sets.voice_summary.short`), so it needs no new field. As for any voice
that may be missing pages, the set can still be uploaded, and the archive entry
is then not marked complete.

**What it does not flag.**

- A voice with a page where no song number was read: that page may hold the
  songs.
- A voice that reads no song numbers at all.
- A song that fewer than half of the other voices read (one voice's misread
  number makes no other voice short).
- The score. A score is not a part: only the first score page of each song
  prints the heading, and the "Partitur" row is never short today. The score
  does not vote on which songs the set has either.
- Any set that is not a song book. An ordinary piece, and a suite with two or
  three numbered movements, are left alone.

Known limit: a part that leaves out a song it rests in (prints nothing, not
even the heading with "tacet") will be told it may be missing that song. The
words stay "kan mangle", and nothing blocks the upload. A part that prints the
heading of a song it rests in is fine.

### Existing sets

The headings are in the stored OCR lines (`rawLines`) of each page, so a set
gets the new order from **Kjør på nytt → Analyse**, with no new OCR. A set that
is not analysed again keeps its stored signs: the consistent sort applies to it
at once, the song numbers, the tempo fix and the warning when it is next
analysed. No command re-reads every set: after the deploy, Analyse is run on the
two song books by hand, after a replay shows what it would change.

- **"18 Christmas Songs"** after Analyse: the 8 scrambled voices are shown in
  song order, which is the order they were scanned in (440 of 440 page pairs).
  The flute voice (1 page, songs 17 and 18) says "kan mangle sang 1 til 16". The set is uploaded already, and an analysis adds no pages, so it
  stays *Publisert*. Its archive files were built in scan order, so they are
  in the right order today.
- **"12 Easy Christmas Songs"** after Analyse: the clarinet and trumpet voice
  (4 pages) is shown 1 to 12 where it starts with songs 4 to 6 today. The flute
  voice (3 pages) is already shown 4 to 6, 7 to 9, 10 to 12, by luck of the
  tempos, and stays so. That is the opposite of scan order, and the headings
  say it is right: the page with "4. Il est né le divin enfant" came in a later
  upload, after the pages with songs 7 to 12. The flute voice says "kan mangle
  sang 1 til 3". The set is *Mangler stemmer* already (six voices
  of its instrument list have no page).

## Evidence

Replayed on 2026-12-15 on the stored OCR text of every done set (125 sets, 2,684
part pages, 736 voices with two pages or more). The replay scripts are a spike
and are not part of the change.

- `song-number-census.mts` (diagnose skill) gives what the first session saw:
  the order rule acts on 2 sets and gives no false hit.
- With the heading shape above, a song number is read on 89 of 89 part pages of
  "18 Christmas Songs" and 7 of 7 of "12 Easy Christmas Songs", and no song of
  any page is lost. 10 voices pass the three-page rule, all in those two sets.
  Outside them the lines that count are the movement headings of suites in
  five sets ("1. Vignett", "2. Nordstjerna", "3. Jos Tema", "1. Heis
  seilene!", "2. Andante"), one cue ("1. One player") and one part label that
  OCR garbled ("1. ALTSaXOFON i Ess"). None of them gives a voice three
  different numbers. The shape drops over 100 noise lines ("2. e", "0. D0",
  "1. Wws.", "2. Play 83") and two part labels.
- The missing-songs rule looks at 11 voices and flags 2, both true.
- Tempo marks are in the bar number sign of 331 part pages in 24 sets. The
  proof of the fix is the march below. It does no harm where the order is
  known: on the 831 pairs of pages of one voice with different printed page
  numbers, ordered without that number and with the signs read fresh from the
  stored text, the rules put 791 right and 40 wrong with or without the fix.
  The consistent sort makes it 794 and 37. (Scan order alone: 615 and 216.)
- Found on the way: the signs stored today are older than the stored text on
  101 pages in 9 sets (63 of them in "The Great Locomotive Chase"). With the
  stored signs the same count is 764 and 67. It does not show in the app,
  since those pages have a printed page number, and it goes away when a set is
  analysed again.
- Outside the two song books, step 1 re-orders 11 voices in 6 sets (some at
  deploy, the rest when the set is next analysed). Two voices of a march get
  their first page first: its tempo, "= 116", had sorted it behind page 2. The
  others cannot be checked against a printed number; the build lists them, old
  order beside new, before merge.

## Out of scope

- Books that number their sections with roman numerals, such as the warm-up
  book "PLAY" ("IV Another Kind of Harmony"). "Horn I" and "Part III" make
  roman numerals risky to read as headings, and one book in the library uses
  them. Today's rules put 49 of 75 of its page pairs right, this change 48.
- A model that reads a set's OCR text to find gaps and misfiled pages (an idea
  from the first session). It waits for this change.
- The order of a score's pages, and a warning on the score. It would be a true
  hit here (the score of "18 Christmas Songs" reads songs 2 to 18 and no page
  of song 1), but it is one sample, and it changes the rule that the score row
  is never short.
- Changing the rule that keeps two scans apart by their numbered titles
  (`page-identity.ts`). It has its own, looser shape, and it only ever keeps
  pages apart.
- The order of pages in the archive file. Found on the way: the upload builds a
  voice's file in scan order, not in the order the set's page shows. The owner
  decided on 2026-12-15 that the upload shall follow the shown order. That is a
  change of its own, with its own proposal. It must not ship before this one:
  until "18 Christmas Songs" is analysed again, its shown order is the tempo
  order, and its archive files are right as they are.
- Reordering pages by hand. It stays not offered.

## Decisions

- Two steps in one proposal: page order first, then the missing-songs warning.
  The owner, 2026-12-15.
- No AI model: the song numbers are in the OCR text, and a plain rule reads
  them on every page of both sets. 2026-12-15.
- A stricter heading shape than the one that keeps two scans apart: this rule
  moves pages, that one only keeps them apart. The replay showed cues and part
  labels passing the looser shape. 2026-12-15.
- "Partial" signs (song number, bar number) order the pages that have them and
  leave the others in place. Of three ways to make the sort one consistent
  order, this one did best on the 831 known pairs (794 right; the other two 789
  and 786). 2026-12-15.
- Found while building: for song numbers, the slots of the bar numbers would
  put a page that only ends a song last in the voice. It has no credits, so the
  first-page sign, which is weaker than the song numbers, puts it after every
  page that starts a song. So a page with no song number takes the number of
  the page scanned before it, which is what the approved text promised ("stays
  after the page it was scanned after"). Bar numbers keep the slots. No stored
  voice has such a page today, so the replay is the same either way.
  2026-12-15.
- Found while building: `movementNumber` read "8. Deck The Halls" as a date,
  because any word that starts like a month counted ("Dec"). A month is now a
  whole month name or its short form. That rule also keeps two scans apart
  (`page-identity.ts`), where the fix only lets more numbered titles count.
  2026-12-15.
- The owner approved the proposal on 2026-12-15 and answered its seven open
  questions the same day:
  1. The order rule needs three pages with three different numbers, not two.
     On today's library both give the same result, and three is safer against
     a cue line read as a heading on an ordinary two-page part.
  2. Roman numerals are left out for now.
  3. The inconsistent sort is fixed in step 1. A few voices whose order is a
     matter of chance today change their shown order at deploy.
  4. The "Partitur" row gets no missing-songs warning in this change.
  5. Existing sets: Analyse on the two song books by hand. No command that
     re-reads every set.
  6. The words on the row are "kan mangle sang 1 til 16", "kan mangle sang 5",
     "kan mangle sang 1 til 3, 9".
  7. One PR, not two. The recommendation was two; the owner chose one. The
     steps stay as the build order inside it.

## Open questions

None.
