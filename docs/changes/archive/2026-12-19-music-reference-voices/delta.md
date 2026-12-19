# Delta: Two voices of each sure note set, read as its music reference

The owner said yes to both open questions on 2026-12-19.

## docs/use-cases.md

### Changed: the staging area, the paragraph "Notegruva also says where waiting pages may belong"

Was:

> This works for wind parts. Percussion parts, scores and covers are rarely matched.

Becomes:

> To have something good to compare with, Notegruva reads two whole voices of each note set it is sure about, as soon as the set is analyzed. It is sure when the two voices fit each other bar by bar. Pages that already wait in the staging area are then compared with that set too. This works for wind parts. Percussion parts, scores and covers are rarely matched.

## docs/spec/batch-ingestion.md

### Changed: *Matching by music*, the bullet **When.**

Was:

> Not for pages of earlier batches, and never for a page a person put in the staging area

Becomes:

> Pages of earlier batches are only looked at when a set gets its music reference (below), and never a page a person put in the staging area

### Changed: *Matching by music*, the bullet **Scoring.**

Was:

> Against another set the page is scored with up to six of its read named pages (the same printed page first, then the nearest number of bars played)

Becomes:

> Against another set the page is scored with up to six of its read named pages and reference pages (the same printed page first, then the nearest number of bars played)

### Added: *Matching by music*, a bullet after **Reading.**

> - **The music reference of a set.** Named pages are often first pages, and page 2 of a part shares no bars with page 1 of another, so a set also gets two whole voices to compare with (`lib/music-reference.ts`, rules in `@notegruva/core/music`). When a set's analysis is done, up to three voices are candidates: not percussion, each with a named page, each from its own instrument family, with a page count near the set's usual one, and in the order flute, clarinet, alto saxophone, trumpet, then the other winds. The first two are read whole. A page the reader failed on is left out of its voice. When every page of the shorter one scores at least 25 against a page of the other, the set is **sure**, and the pages of both voices that score 25 against the other voice are its reference pages (`note_sets.music_reference`). Otherwise the third voice is read and tried with each of the two. When no two voices match, the set has no reference and only its named pages count. A reference page need not name the song: the other voice vouches for it. The minute sweep does the work: `note_sets.music_reference_step` says what a set waits for (`pick` from the end of its analysis, `compare` once it is sure), so pages queued by a batch's own pass count too and a deploy loses nothing. The jobs carry the id `reference:no-batch`. Reference pages are queued only while fewer than 100 pages wait in the queue, so an upload is never far behind them. A new analysis picks again, and reads only pages not read before; the old reference counts until then. A reference page that has left the set, is ignored or is an older version no longer counts. Sets of the batch being sorted have no voices yet, so there only named pages are used. In the replay of 2026-12-19 (pilot library, each page treated as a stray, every page read) this took the pages that do not name their song from 137 to 201 placed right, of 393, with 4 placed in another set against 3 before.
> - **Waiting pages, when a set becomes sure.** When no set of the org waits to be picked any more, the unsorted pages with no row in `music_matches` are scored against the sets that just became sure. A page that scores 20 or more against one of them is then judged against every set, under the same rules and levels as another set in the pass. A page that is not read yet is queued first. Left out: pages in a `moved` holder, pages a person has handled, and any set a person refused for the page (**Ikke her**). A new analysis that gives a set the same reference pages compares nothing again.
> - **Sets from before the reference existed** get one with `pnpm ops music-reference --org <orgId>` (dry run by default: it says how many sets and pages).

## docs/spec/organizations.md

### Changed: *Music reading is opt-in per organization*, **What the flag gates.**

Was:

> The music pass after a batch is grouped, the pages it places or moves and the suggestions it makes (*Batch ingestion* → *Matching by music*).

Becomes:

> The music pass after a batch is grouped, the reading of two voices of each analyzed set, the pages music places or moves and the suggestions it makes (*Batch ingestion* → *Matching by music*).

## docs/spec/storage-and-database.md

### Added: after the `music_matches` bullet

> - **`note_sets.music_reference`** (jsonb, null until picked): the file ids of the set's music reference, or an empty list when no two of its voices matched. Ids only, never what was read. **`note_sets.music_reference_step`** (text, null when nothing waits) is `pick` or `compare`: what the sweep has left to do for it.
