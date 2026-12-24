# Require two pages per title for split evidence

## docs/spec/batch-ingestion.md

### Detecting a mixed set

Replace

> Each cut is then scored on its two sides and the sum clamped to 0..1: a different heaviest title on each side 0.5 (**any** title read on one side that matches one read on the other vetoes the cut outright, not only the heaviest: on real scans a tempo marking or a stray word, "56 Gently", "sim.", often out-votes the real title on one side; this is what keeps a suite like *A Christmas Suite* and a set with rescans whole; bare numbers around a title, "239 SNOW WHITE FANTASY 1 13", are dropped before comparing); a score page's title counts only when a page that is not a score reads the same title, since only page 1 of a full score prints the title and every other score page reads a line of notation ("o mip", "20 mf") that differs page by page and would start a run of its own, a cover starting the right side 0.25, recurring slots 0.35 (three or more, or half the smaller side's slots) or 0.15, a rescan across the cut −0.2, arrangers that conflict 0.25 or agree −0.1 (names lowercased, surnames matched at 0.75 similarity so OCR variants of one name, "MUSS" and "MOSS", agree), a recurring footer line of its own on both sides 0.2, on one side 0.1, the same footer on both −0.1 (`detectBoilerplateLines` per side, lines containing a side's title excluded), and a score-order restart 0.1.

With

> Each cut is then scored on its two sides and the sum clamped to 0..1: different titles on the two sides earn 0.5 only when each side has at least two distinct pages supporting its title under `titlesMatch`. Check the raw title with `usableTitle` before dropping bare numbers. This rejects numbered expression marks such as “70 Nydelig” before they can become a title or part header. Check the remaining words again after removing the numbers. Pick the highest-weight qualifying title on each side. A cover counts as one supporting page regardless of its weight. This changes only the title score (**any** title read on one side that matches one read on the other vetoes the cut outright, not only the heaviest: on real scans a tempo marking or a stray word, "56 Gently", "sim.", often out-votes the real title on one side; this is what keeps a suite like *A Christmas Suite* and a set with rescans whole; bare numbers around a title, "239 SNOW WHITE FANTASY 1 13", are dropped before comparing); a score page's title counts only when a page that is not a score reads the same title, since only page 1 of a full score prints the title and every other score page reads a line of notation ("o mip", "20 mf") that differs page by page and would start a run of its own, a cover starting the right side 0.25, recurring slots 0.35 (three or more, or half the smaller side's slots) or 0.15, a rescan across the cut −0.2, arrangers that conflict 0.25 or agree −0.1 (names lowercased, surnames matched at 0.75 similarity so OCR variants of one name, "MUSS" and "MOSS", agree), a recurring footer line of its own on both sides 0.2, on one side 0.1, the same footer on both −0.1 (`detectBoilerplateLines` per side, lines containing a side's title excluded), and a score-order restart 0.1.

Replace

> So a title change alone never fires; a title change plus a second cover, or plus recurring voices, does; and recurring voices with a footer of their own fire with no readable title at all.

With

> A title change alone cannot reach 0.65. When both titles have support from two pages, another cover or recurring voices can bring the score to the threshold. Recurring voices and distinct footer lines can still trigger a split without readable titles.
