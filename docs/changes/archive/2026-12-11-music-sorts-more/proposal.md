# Music sorts more pages by itself, and suggests less

Status: done <!-- proposed | approved | building | done -->
Date: 2026-12-11

## Why

The owner does not want to move pages by hand. Today the music only looks at pages a batch left unsorted, only against the sets of that batch, places a page only at a score of 30, and suggests anything from 8. In the first real runs (four batches, 2026-12-10) that gave 1 page placed and 40 suggestions, of which 26 were wrong: mostly pages whose song had no set in the batch, so the best wrong set was offered. Meanwhile pages that grouping put in the wrong song by scan order stay there until someone notices. A whole-library check on 2026-12-11 showed that strong music matches are reliable and weak ones are not, and that most misplaced pages belong to a set from another scan session.

## What changes

The music pass still runs right after a batch is grouped, for orgs with the `music` flag. Grouping itself stays text only (see *Decisions*).

1. **One bar for a clear match: a score of 25, and 15 ahead of the next set** (today 30 and 10). A clear match places the page.
2. **Suggestions only from a score of 15** (today 8). Below that the music says nothing.
3. **Two sets that share music are never chosen between by music alone.** When the best set and another set of the same batch have named pages that score 25 against each other (two carol books with the same carol, a medley and the song it quotes), a clear match is a suggestion instead.
4. **The pass looks at every set of the org, not only the batch's.** For a set from another batch, the staff width is not used (it changes between scan sessions), and a suggestion needs 20, not 15.
5. **New: a page that joined its song by scan order alone is checked too.** When another set scores 25 or more for it and is 15 ahead of the page's own set, the page moves there. The pages a person placed, and sets that are approved or held by the sync, are left alone (on either side), as today.

## What the numbers say

All replays are offline and read-only, on the pilot org (7,174 pages, every page with staves read). Tool: `.claude/skills/diagnose/music-matrix.mts` scores every pair of shown pages once; the replay applies the pass's own rules (named reference pages, staff width within 1%, three reference pages, mean of the two best). "Hard pages" are pages that sit in their set by scan order only, the pages the pass exists for: 203 of them have a staff width. Each one is treated as if unsorted, and "song has no set" repeats the replay with the page's own set taken away, so every placement there is wrong.

Hard pages, candidates from the same batch:

| bar for placing | placed right | placed wrong | placed wrong when the song has no set |
|---|---|---|---|
| 30, lead 10 (today) | 19 | 0 | 0 |
| 25, lead 15 (proposed) | 22 | 0 | 0 |
| 25, lead 10 | 23 | 0 | 0 |
| 20, lead 10 | 33 | 0 | 0 |

The highest score a wrong set reached for a hard page was under 20. What goes wrong at each level:

- **At 20**: nothing on these 203 pages, but across the library two pages of *Musikk fra Snøfall* score 21 and 23 for *Veni, Veni Emmanuel* (a tune the medley shares). No margin left.
- **At 25 without the rule on shared music**: pages of one carol book score 22 to 35 for the other carol book (*18 Christmas Songs* and *12 Easy Christmas Songs*, same batch). These pages print their titles, so text places them first, but an untitled page of such a book would go wrong: 6 wrong placements over all 869 pages with a staff width. With the rule: 282 right, 0 wrong, 53 held back as suggestions.
- **At 30 (today)**: right, but it misses a fifth of what 25 places.

Suggestions on the same hard pages, after placing at 25:

| suggest from | right | wrong | wrong when the song has no set |
|---|---|---|---|
| 8 (today) | 55 | 42 | 78 |
| 12 | 38 | 14 | 22 |
| 15 (proposed) | 25 | 3 | 5 |
| 20 | 10 | 0 | 0 |

**Across batches.** The library as it stood before the 2026-12-11 moves, with the moves a person checked against the printed text as the truth:

- Unsorted pages (127 that the checked plan placed): at 25, lead 15, music places 17, all right. At 20, lead 10: 22, all right. None of the pages whose song had no set scored that high.
- Pages in a set by scan order (595): at 25, lead 15, music flags 15 pages and all 15 were in the wrong set (13 moved by the plan, 2 that belong in approved sets and were left for a person on purpose). 0 false flags. At lead 10 there are 2 false flags (a *Kleine Speelmuziek* page to *18 Christmas Songs*, a *Cirque Du Soleil* page to *Fra Jul i Blåfjell*). With candidates from the same batch only, music finds 2 of the 22 misplaced pages: the right set is nearly always from another scan session.

**Who it works for.** Wind parts. Of 30 hard percussion pages, 3 were placed (all right). A reading of under 12 bars never reached 25. Scores and covers almost never match (1 of 34 score pages placed).

**Limits.** One band. The replays across batches use every named page of a set as a reference page (no staff width to pick three by), so the pass will read fewer.  The truth is partly the result of the same music check, cleaned by a person. Only 869 of the 2,487 sorted pages have a stored staff width (older pages were processed before it was measured), so the replays with staff width rest on those. Every placement keeps a row in `music_matches`, and `pnpm ops music-report` counts the ones a person undoes.

## Out of scope

- Music inside `groupPages` itself. Reading takes minutes on another machine; grouping is done by then.
- Pages hidden as copies, and the check for extra copies (`music-check.mts copies`).
- Pages of earlier batches that wait in the staging area, and pages a person put there: the pass leaves them out, as today.
- A failed read of a reference page is swallowed today, and a verdict is written once, so a storage hiccup is permanent (`readBarFacts`). A bug fix toward the spec, its own PR.

## Decisions

- 2026-12-11: Grouping stays text only. The music is read on the OMR machine minutes after grouping, so it acts in the music pass right after, which can still move a page. This answers both of the owner's grouping questions: a page with no readable title goes to the song its music matches (it is unsorted, so the pass sees it), and a page that joined a song only by scan order leaves it when its music clearly says another set.
- 2026-12-11: One bar, 25 and lead 15, for every clear match, in the batch and across the library. 20 placed more in the batch, but leaves no margin above the shared-tune scores seen across the library (21 to 23).
- 2026-12-11: The shared-music rule only looks at candidate sets of the same batch. Across the whole library it held back far too much (a medley of carols shares music with nine sets) and caught no wrong placement the lead of 15 did not catch.
- 2026-12-11: Across batches there is no staff-width filter, so more reference pages must be read: up to three named pages of each set, once, then kept. In the pilot org every page is read already.

- 2026-12-11 (owner): Approved at 25 and lead 15. A page that music moves out of its set just moves, like any page sorting places: no extra notice (the owner's rule that a clear match acts by itself).
- 2026-12-11: For a set of another batch the pass scores the page against at most six of the set's named pages that are read already: the same printed page number first, then the nearest number of bars read. Scoring against every named page costs about 2 ms a pair, near 2,000 pairs a page, too much for the web machine. Replayed: six pages gave the same placements as every page (17 unsorted pages placed right, 13 moved right, the same 2 that belong in approved sets), three pages lost 3. A set with fewer than three read named pages gets up to three of them read once.
- 2026-12-11: A page a person placed (a `manual_actions` row naming it since the batch arrived) is never moved by music.

## Open questions

None.
