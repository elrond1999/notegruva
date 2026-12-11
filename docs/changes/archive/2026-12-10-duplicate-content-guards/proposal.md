# Pages with different songs or parts are never duplicates

Status: done <!-- proposed | approved | building | done -->
Date: 2026-12-10

## Why

A page marked as a duplicate is hidden from members. In production, 108 of the
2,984 duplicate marks (3.6 %) hide a page that is not a second scan of the page
it sits behind: it is another song of a song book, another part, or another
page of the same part (read from the stored OCR text, 2026-12-10). The member
who plays that part opens the set and the song or the part is not there, and
nothing tells the director.

104 of the 108 come from voice dedupe, 4 from the dedupe stage. Voice dedupe
says: two pages with the same part label are one printed page when their image
fingerprint (64 bits, very coarse) is at most 15 bits apart, or when their text
is at least 0.90 alike. It never checks that the two pages hold the same music.
For an ordinary piece that is safe, because a part has one or two pages and
they look different. It fails in three cases:

| Cause | Marks | Example |
|---|---|---|
| Another song or movement of a book. One part label holds many pages with the same layout. | 69 | *18 Christmas Songs*: "15. Still, Still, Still" hidden behind "6. Il Est Né Le Divin Enfant", both labelled Part 1. 46 of the set's 48 marks are false. |
| Another part that got the same voice. | 35 | "PART 4 F Horn" behind "PART 3", "Soloist 2 in Bb" behind "Soloist 1 in Bb", "Super Part in C" behind "Part 3 in C", "Mallets (high)" behind "(low)", "Baritone T.C." behind "B.C.", 9 percussion parts read as one "Percussion". |
| Another page of the same part, where no page number was read. | 4 | Xylophone page 1 behind a later page (*Marum*). |

The count is a lower bound. The text can only show a difference that is
printed in words. Two parts that print the same words and differ only in the
notes are not counted.

In the two printer batches from the study: the first has 48 marks, 46
false (all "another song of the book"). The second has 22 marks,
18 false (17 another song of a book, 1 another part).

## What changes

Two rules, used by both steps (the dedupe stage and voice dedupe). Each is
checked before any image or text match, and no match can overrule it.

1. **Different numbered titles are different pages.** A song book or a suite
   prints a number and a name over each song or movement ("11. O Holy Night",
   "IV Another Kind of Harmony"). When both pages have at least one such title
   and they share none, the pages are never duplicates. A page can hold two or
   three songs, so every numbered title on the page counts. Two pages that
   share a numbered title are compared as today. A page where no numbered
   title was read is compared as today.
2. **Different part lines are different parts.** The part line is the line the
   page's own label was read from, and the line of a flex part ("Part 3 in C",
   "Soloist 1 in Bb", "Super Part in F"; a flex arrangement prints numbered
   parts that several instruments can play). Two pages are never duplicates
   when their part lines differ in a number ("Part 3" and "Part 4", "1e
   Trombone" and "2e Trombone"), in a clef word ("T.C." and "B.C.", the two
   ways a baritone part is written), in a word in brackets ("(high)" and
   "(low)"), or, for a flex part, in the name or the key ("Super Part in C" and
   "Part 3 in C"). A line both pages print is not a difference: a score page
   and an instrument list print many labels.

What a member sees: every song of a song book shows under its part, and a part
that was hidden behind its neighbour shows as its own row or under
*Ukategorisert* when Notegruva does not know its name. A second scan of a page
is still hidden behind the first, as today.

Measured on the stored pages of all of production (2026-12-10, prototype
outside the repo):

- Rule 1 separates 69 of the stored pairs. All 69 are false marks. 88 pairs
  where both pages have numbered titles share one and stay paired.
- Rule 2 separates 25 of the stored pairs. All 25 are false marks. 77 pairs
  with the same flex part line stay paired.
- Together: 94 of the 108 false marks, and no real second scan.
- A replay of voice dedupe over every set, with both rules: of the 104 false
  marks it made, 17 are no longer made by today's code (an analysis run alone
  brings those pages back), 67 pages come back shown, 7 are second scans that
  now sit behind their own twin (which is right), 13 stay wrong. No page that
  is a real second scan in production today comes back as a second copy.

What stays wrong after this change (14 marks, listed in the repair plan):

- 9 percussion parts read as one "Percussion" voice (*Uprising* 7, *Crazy
  train* 2). The label is read from a credit line ("Percussion by ..."), so
  the pages carry no part line that differs.
- 1 "Trombone 1" behind "Trombone 3" in a Dutch set, where the label was not
  read as a line of its own.
- 4 other pages of the same part with no page number read.

## Repair of the pages hidden today

Not part of the code change. Nothing runs until the owner says so.

The 108 false marks sit in 17 note sets. An analysis run clears a set's
duplicate marks and makes them again, so with the new rules live it brings the
pages back and gives them their voice.

- 15 sets are not approved, not in the archive, and have few or no hand edits:
  run analysis again ("Kjør analyse på nytt", or
  `apps/web/scripts/reanalyze-sets.mts <ids> --any-batch --write`). Look at the
  titles first with `eval-titles.mts`, since a new run writes the title again.
  Two of them are staging sets (*Kleine Speelmuziek*, *Rail riffs*): the
  script refuses those, so use the button.
- 2 sets are approved and in the archive with many hand edits (*The hunchback
  of notre dame*, 116 edits, 2 pages; *Holiday cheer*, 55 edits, 1 page): do
  not run analysis. Remove the 3 duplicate marks by hand in the app and sync
  the set again.
- The 14 marks the rules do not cover are removed by hand in the app (5 sets).

The full list (page, the page it sits behind, set, batch, cause) is in the
hand-over note of the session that did the study, not in the repo, because it
is production data.

## Out of scope

- Reading percussion labels right (a credit line read as the label, drum line
  names). That is a parser fix of its own and would clear 9 of the 14.
- A finer image comparison for parts that print the same words and differ only
  in the notes. Idea only, no numbers yet.
- The thresholds (15 bits, 0.90, 13 bits) and the cap of two pages per voice
  stay as they are. See *Decisions*.
- No new UI. The director already sees duplicate marks and can remove one.

## Decisions

- 2026-12-10: Two narrow rules that read what is printed, not a tighter image
  threshold. 404 real second scans in production sit 6 to 15 bits apart, the
  same range as the false marks, so a lower threshold would show hundreds of
  pages twice. (Measured, proposed by the agent.)
- 2026-12-10: No general text floor. Real second scans with poor OCR reach
  down to 0.6 text likeness, false marks up to 0.98. Of 61 pairs with low text
  likeness, about 41 were real second scans. (Measured, proposed by the agent.)
- 2026-12-10: Rule 1 counts only titles with a number (arabic or roman) and a
  word of three letters or more. A title in quotes without a number was tried
  and separated 20 real second scans, because OCR drops the quotes on one
  scan. (Measured, proposed by the agent.)
- 2026-12-10: The cap of two pages per voice is not the cause. The replay
  makes the same marks with and without it. With the rules, the cap also skips
  a pair the rules keep apart.

- 2026-12-10: Approved by the owner ("approved, build it"). The three open
  questions below were not answered and do not block the build: none of them
  changes the two rules.
- 2026-12-10 (build): The label line is taken from the page's `rawLines`, not
  from the parser's `raw`. `raw` drops a count in front, so "1 Trombone Bb"
  and "2 Trombone Bb" read the same, and it joins the label with lines under
  it, so two scans of "Percussion II - 2" with the bar counts "(4)" and "(8)"
  read in another order looked like two parts (*The Great Locomotive Chase*,
  4 bits apart: the one real second scan the first build separated).
- 2026-12-10 (build): A label the scanner cut ("RITONE T.C.") and a bare
  "PART 4" line over the instrument's name are part lines too, and one word
  may stand in front of a flex part line ("Aspirant Solo 2 in C"). The
  prototype found these with a word list over the top lines, which fired on
  score pages. Read this way the rules mark the same 94 of the 108, and 6
  more stored links the study had missed (a "3 Trombone" and a "1 Trombone"
  behind "2 Trombone" in *Kleine Speelmuziek*, four "Aspirant Solo 2" pages
  in Eb and F behind the one in C in *New kids on the block!*). So at least
  114 of the 2,984 links are false, and the rules cover 100.
- 2026-12-10 (build): The rules are asked before the score-page box match,
  as proposed. The replay of the dedupe stage showed why: that match had
  paired three pairs of different songs of one book (*Org.*, 0.25 to 0.27).
  No real second scan of a score page is lost in the replay.
- 2026-12-10 (build): Replays with the built rules. Voice dedupe: 1,103
  pairs before, 1,033 after. 71 pages are no longer hidden (70 false marks
  and one page 2 of a suite that production already shows), one second scan
  is newly hidden behind its twin, 13 false marks stay (the 14 of the repair
  plan without one page of *Kleine Speelmuziek*, which today's code no
  longer hides).
  Dedupe stage: 1,985 pairs before, 1,981 after, changes in four sets, all
  right (read pair by pair in the stored text).

## Open questions

1. Is the repair plan right: analysis again for the sets that are not
   approved, by hand for the two approved sets?
2. A song book then shows many pages under one part (15 or more under
   "Part 1" in *18 Christmas Songs*). Is one long row per part fine for now, or
   should a song book be split into one set per song before members see it?
   This change does not split anything.
3. Should the percussion label fix (9 of the 14 left) be the next change, or
   wait?
