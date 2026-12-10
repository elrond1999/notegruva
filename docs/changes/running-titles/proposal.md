# Running titles place a page

Status: approved <!-- proposed | approved | building | done -->
Date: 2026-12-10

## Why

Many part pages print the song's name only in a small line at the top or bottom, beside the page number ("Mambo - 2"). Grouping reads one title per page, the one the parser picks, so it never sees that line. The page then waits unsorted, or follows the page scanned before it.

In six hard printer batches (study of 2026-12-10, `docs/ideas/grouping-by-music.md`) 193 pages are unsorted, and for about 60 of them such a line names a song of the same batch. Checked on the 180 pages that sit in a set with no title or catalog number of their own: the line named the right set for 78 and a wrong one for none.

## What changes

- Grouping also reads each page's **running titles**: the lines in the top 10% and the bottom 12% of the page, with a page number at the end taken off.
- A page that no title or footer places joins the song its running titles name, when they name exactly one song of the batch. This holds for a loose page and for an unsorted page from an earlier batch.
- A page that scan order alone put in a song leaves it for the song its running title names.
- The staging area suggests a note set that already exists for a waiting page whose running title is the set's title.
- A running title never starts a song, names a set or cuts a file. Only the title the parser picks does that.

Nothing new is shown. More pages land in the right set, and the staging area suggests more.

## Out of scope

- **The part label rule** ("the only song in this upload that prints *3rd B♭ Clarinet*"). Right for 45 pages in the study, but when the page's own song is not in the batch it picks a wrong one (16 of 178 tried).
- **Shared words and bar numbers** between a page and a set. 39 pages in the study and 1 wrong, and it needs thresholds.
- Staff width and reading the music: `docs/changes/music-suggestions/`.

## Decisions

- 2026-12-10: Running titles are handed to grouping as a list beside the title, not made the page's title. The parser's title also names sets and cuts files, and a small footer line should not.
- 2026-12-10: A running title beats scan order, although the study held no such page. A printed song name is the same kind of evidence as a credited part title, which already takes a page out of a song (*Another song's part inside a song*). The replay over every saved batch must list each page this moves before the change merges.
- 2026-12-10: No flag. It reads stored text, costs nothing, and is proven by replay like every grouping rule before it.

## Open questions

None.
