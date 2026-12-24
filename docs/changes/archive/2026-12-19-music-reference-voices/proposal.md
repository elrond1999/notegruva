# Two voices of each sure note set, read as its music reference

Status: done <!-- proposed | approved | building | done -->
Date: 2026-12-19

## Why

When the text on a page does not say which song it belongs to, Notegruva compares its music with the band's note sets. That only works when each set has good pages to compare with. Today a set is represented by pages that print the song's name or catalog number, whichever they are, and at least three of them are read. They can be three first pages of three instruments, so a stray page 2 finds nothing that looks like it: page 2 of a part has other bars than page 1. Continuation pages are also the ones that most often print no title, so the pages that need the music most are the ones it serves worst.

## What changes

1. **A set we are sure about gets a music reference: two whole voices, every page of them.** They are wind parts from two instrument families (a flute part and a clarinet part, say), read when the set's analysis is done. They are then ready before any stray page arrives.
2. **"Sure" is something the music proves.** The two voices must match each other: every page of the shorter voice matches a page of the other at 25, the level that places a page today. If they do not match, a third voice is tried. If no two match, the set gets no reference and works as today.
3. **Stray pages are compared with the reference too**, beside the named pages used today. The levels for moving and suggesting a page do not change.

The director sees no new screen or button. More stray pages end up in the right set.

## What the numbers say

Measured on 2026-12-19 on the pilot org, read-only: 3,056 shown pages scored against each other. Each part page of a set with ten pages or more was treated as a stray and compared with all 117 sets that have a page read. Pages used as a reference in the plans were left out of the test.

"Hard pages" are the 393 that do not name their song. "Right" means music alone would place the page in the set it is in today.

| what stands for each set | pages read | hard pages right | hard pages to another set | pages numbered 2 or higher, right |
|---|---|---|---|---|
| **Band that starts fresh** | | | | |
| three named pages (today) | 287 | 84 (21%) | 7 | 77 of 361 |
| one whole voice only | 185 | 123 (31%) | 6 | 118 |
| two matching voices, and the named pages read (proposed) | 486 | 193 (49%) | 9 | 205 |
| **Pilot org, where nearly every page is read** | | | | |
| every named page (today) | 1,643 | 137 (35%) | 3 | 200 |
| two matching voices, and every named page (proposed) | 1,677 | 201 (51%) | 4 | 245 |

- 59 of the 117 sets get a reference, 46 of the 55 with ten pages or more. Most of the rest are very small.
- **Most pages that went "to another set" do not look like music errors.** Many go between *Musikk fra TV-serien Stjernestøv* and *Stjernestøv*, which look like one piece split over sets. Others score 3 or 4 against the set they are in and far above 25 against another, so they may be misplaced today (a *New kids on the block!* page that matches *A klezmer karnival*). Nobody has checked those against the paper. The known real error is the two carol books that share carols.
- With the page's own set taken away, so that every placement is wrong, 17 hard pages were placed (14 today), and 16 (14 today) with everything read.

**Limits.** One band. The set a page is in today counts as the truth. The replay uses no staff width and no arranger check, which the real pass has, and the choice of voices was tuned on the same data.

## Out of scope

- The levels for placing (25, and 15 ahead) and suggesting.
- Sets made by the same upload. They have no voices yet when the music is compared, so they keep today's named pages.
- Percussion, scores and covers: the reader reads them badly.
- Reading the music before the text is tried. Text still goes first.

## Decisions

- 2026-12-19: Two voices, not one. One voice alone places 31% of the hard pages, two with the named pages 49%. A set's score is the mean of its two best pages, so with one voice a stray page 2 has one good page to match and the mean is halved. Two voices also check each other: one voice cannot show that it is in the right set.
- 2026-12-19: A page that does not name its song may be a reference when it is in one of the two voices and matches a page of the other voice at 25. Until now only named pages could be, since a stray used as a reference pulls in more strays (*Musikk fra Snøfall* pages in *Highlights from FROZEN*, 2026-12-11). Here the second voice vouches for the page.
- 2026-12-19: The voices are picked by instrument (flute, clarinet, saxophone and trumpet first), not by how many bars they hold: that is only known after reading.
- 2026-12-19 (owner): Pages already waiting in *Usorterte sider* are compared again when a set gets its reference. Only pages the music has not matched before, and never pages a person put there.
- 2026-12-19 (owner): The sets the band already has get a reference at once, with one operator command after the deploy.
- 2026-12-19: The work is driven by the minute sweep, not by the last page that is read. The pages of a new set are often queued by its batch's own music pass already, so no single answer tells that a voice is complete. What a set waits for is kept in a column, so a deploy loses nothing.
- 2026-12-19: Reference pages join the reading queue only while fewer than 100 pages wait there. The service reads the oldest page first and gives up a page after two hours, so a large upload would otherwise lose pages, and the next upload would stand behind the references.
- 2026-12-19: A page the reader could not read is left out of its voice, as in the replay. It neither vouches for the voice nor stops it.
- 2026-12-19: The built picker was run read-only on the pilot library. It found a reference for 50 of the 117 sets; 7 more wait for 16 unread pages. With those 50, 190 of the 393 hard pages are placed right (137 today), and 3 go to another set (3 today).

## Open questions

None.
