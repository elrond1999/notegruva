# Running titles place a page

Status: done <!-- proposed | approved | building | done -->
Date: 2026-12-10

## Why

Many part pages print the song's name only in a small line at the top or bottom, beside the page number ("Mambo - 2"). Grouping reads one title per page, the one the parser picks, so it never sees that line. The page then waits unsorted, or follows the page scanned before it.

In six hard printer batches (study of 2026-12-10, `docs/ideas/grouping-by-music.md`) 193 pages are unsorted, and for about 60 of them such a line names a song of the same batch. Checked on the 180 pages that sit in a set with no title or catalog number of their own: the line named the right set for 78 and a wrong one for none.

## What changes

- Grouping also reads each page's **running titles**: the lines in the top 10% and the bottom 12% of the page that print a page number at their start or end, with the number taken off.
- A page that no title or footer places joins the song its running titles name, when they name exactly one song of the batch. This holds for a loose page and for an unsorted page from an earlier batch.
- A page that scan order alone put in a song leaves it for the song its running title names.
- The staging area suggests a note set that already exists for a waiting page whose running title is the set's title.
- A running title never starts a song, names a set or cuts a file. Only the title the parser picks does that. A page it places teaches the song nothing: its own title and footer do not pull other pages after it.

Nothing new is shown. More pages land in the right set, and the staging area suggests more.

## Out of scope

- **The part label rule** ("the only song in this upload that prints *3rd B♭ Clarinet*"). Right for 45 pages in the study, but when the page's own song is not in the batch it picks a wrong one (16 of 178 tried).
- **Shared words and bar numbers** between a page and a set. 39 pages in the study and 1 wrong, and it needs thresholds.
- Staff width and reading the music: `docs/changes/archive/2026-12-10-music-suggestions/`.

## Decisions

- 2026-12-10: Running titles are handed to grouping as a list beside the title, not made the page's title. The parser's title also names sets and cuts files, and a small footer line should not.
- 2026-12-10: A running title beats scan order, although the study held no such page. A printed song name is the same kind of evidence as a credited part title, which already takes a page out of a song (*Another song's part inside a song*). The replay over every saved batch must list each page this moves before the change merges.
- 2026-12-10: No flag. It reads stored text, costs nothing, and is proven by replay like every grouping rule before it.
- 2026-12-10, from the build: **A line counts only when it prints a page number.** The first text took every line in the two bands. Replayed on 33 batches (6,888 pages) that moved 134 pages, some wrongly: a playing instruction at the top of a page ("(stagger breathing)") took it out of its song, and exercise headings ("Flexibility 3") joined another exercise. With the number required 84 pages move, each to the song its line prints. It is also what the study measured (the 78 right and 0 wrong were lines with a page number). About ten right moves are lost: a title at the top of a part's first page that the parser did not pick. That is a parser question, for a change of its own. This is narrower than the text the owner approved, so he is asked before the change merges.
- 2026-12-10, from the build: **A running title points at a song's name only, and their numbers must agree.** Not at every title the group is matched by: a group can hold two stray pages that agree on another title, and small print should not carry more pages after them. On the 33 batches both ways move the same 84 pages, so the narrower one costs nothing. "Flexibility 3" is one letter from "Flexibility 1" and another piece.
- 2026-12-10, from the build: **A page placed by a running title joins without speaking.** Its own title, credit and footer are not added to what the song is matched by. In the first replay such pages renamed a group ("Musikk fra TV-serien" became "Stjernestøv") through the titles they brought along, which the rule "never names a group" forbids.
- 2026-12-10, from the build: **The page's own print wins.** A running title says nothing when the page's own title names another song, when it credits another arranger than the song, or when its footer says another piece. A page whose own title or footer placed it stays where it is.

## Open questions

None.
