# Delta: flex parts know their part number

## docs/use-cases.md

### Added: *Flex sets*, a new section under *Page types*, after *Scores*

Flexible music is printed for bands of any size. It has numbered parts, and each part comes as a sheet for many instruments ("Part 3 in F: Horn"). The band needs every number played, not every sheet.

- **A voice is an instrument and its part.** "F Horn, Part 3" and "F Horn, Part 4" are two voices. The beginners' sheet ("Super Part") and "Soloist 1" and "Soloist 2" are parts of their own too.
- **On the set's page** the voice table is grouped by part ("Part 1", "Part 2", ...) instead of by instrument family, with Super Part and the soloists last and voices with no part after them.
- **What is missing** is a part, not an instrument: a part number with no sheet at all shows as "Part 5: Mangler", and the set is *Mangler stemmer*. One sheet is enough. How many parts there are comes from the score, the info sheet of the series, or the highest number found. Super Part and soloists are never missing. When the set has an instrument list, the list decides instead, as for any set.
- **In the archive** a sheet goes under its part and key, "Part 4 in F", with the instrument in the file name: "Part 4 in F (Horn)". These voices are shared by all flex sets. A sheet with no part (percussion) goes under its instrument.

### Changed: *5. Synchronize to the archive*

Was:

> A flex part that names no instrument is always "Part 3 in Eb".

Becomes:

> A sheet of a flex set goes under its part and key, "Part 3 in Eb", whether or not it names an instrument (decided 2026-12-11): the band hands out parts, and who plays them changes. The instrument is in the file name.

## docs/spec/ocr-and-images.md

### Changed: *Flex parts*

Was:

> How they should be modelled is not decided (it waits for the band's director). Until then a person can file a flex sheet by hand with "Ny stemme": the label becomes the voice's name, in the section they pick.

Becomes:

> Their part is stored on the voice, see *Flex sets* in `docs/spec/processing-pipeline.md`. A person can still file a flex sheet by hand with "Ny stemme": the label becomes the voice's name, in the section they pick.

## docs/spec/processing-pipeline.md

### Changed: *Shared parts*, the point *Flex parts with named instruments*

Was:

> The part's number is not stored.

Becomes:

> The part's number is stored, see *Flex sets*.

### Added: *Flex sets*, after *Shared parts*

**Data shape.** An optional `part` on `InstrumentEntry`, `AnalyzePageResult`, `files.assigned_instrument` and the entries of `note_sets.expected_instruments` (jsonb, so no migration): `"1"` to `"9"`, `"super"`, or `"solo 1"` and `"solo 2"`. A letter after the number ("Part 7a") is not kept in `part`: 7a and 7b both cover part 7, and their key or instrument tells them apart. A part that names no instrument ("Part 6 in Eb") keeps its name (`part 6`) and gets `part` too.

**Reading it.** From a line in the top 30 % of the page that opens with the part: "Part 3 in F", "Part 1, Bb", "3 in C", "PART 3", "Super Part in Eb", "Soloist 2". A page that prints two different parts there gets none (a flex score prints them all).

**Which sets.** `part` is used only in a flex set: at least half of the voices carry a part, and the set has two different part numbers, or one and a page that lists the parts (a flex score or a series info sheet). In any other set the analyze stage takes `part` off again, so a stray "3 in C" changes nothing. On 2026-12-11 this held for 12 of 115 stored sets, all of them flexible music.

**A page with no part of its own.** The later pages of a part often leave the number out. Such a page takes the part of the voice with the same name, key, voice number and clef when exactly one part has that voice. With several it keeps none. A page a person placed takes the part in the voice's own name ("1 in Bb", typed with "Ny stemme"), else the one printed on it, when it is on the instrument the page names. `applyFlexPageParts` (`run-analyze.ts`, rules in `lib/flex-parts.ts`) does this after `applyKeyConsensus` and before voice dedupe.

**Identity.** `part` is one more field of the voice's identity wherever name, key, number and clef are: `voiceSlot`, the expected list and its variants, the rows of the voice table, the rescan list and `voiceNameId`. It is added only when set, so every id of a voice without a part stays as it was. A rename or merge stored under the id without a part is moved to the new id by the analysis that finds the part, when exactly one part has the voice. A voice made by hand gets the part in its own line of the expected list too. Matching a page to an instrument list line treats `part` as it treats the clef: a line that has none fits any part.

**Missing parts.** In a flex set with no `source: "overview"` rows, the parts run from 1 to the highest of: the numbers on the part pages, the unbroken run from 1 on a flex score, and the number in the series' name on an info sheet ("Flex-7": its chart goes on to "Part 8", the percussion). A number with no voice that has pages gives an empty row, "Part N", which counts as missing in the ratio, the **Mangler** chip and the set's status. The count from a score or info sheet is stored on that page (`cleanAnalysis.flexPartCount`); the rows are worked out when shown and never stored. `hasOverview` stays false, but the set has something to check against, so "⚠ Ingen oversiktsside" is not shown. The archive's `Komplett` still needs a real instrument list: the highest number found may not be the last part.

## docs/specs/third-party-ingest-styreportalen.md

### Changed: *A flex part is "Part N in key"*

Was:

> A flex part with no instrument name (`docs/spec.md`, *Flex parts with no instrument name*) is offered as "Part 6 in Eb" (`flexPartName`), also when a person typed it as "6 in Eb" with "Ny stemme".

Becomes:

> Every voice of a flex set that has a `part` (`docs/spec/processing-pipeline.md`, *Flex sets*) is offered as its part and key: "Part 6 in Eb", "Super Part in F", "Soloist 1 in C" (`flexPartName`), also when a person typed it as "6 in Eb" with "Ny stemme". A part with no known key is "Part 6". It is never also tagged with the instrument's voice. The file name is the voice with the instrument after it, "Part 4 in F (Horn)", and for a part that names no instrument just the voice. Two sheets of one part and key ("Part 7 in Bb" for tuba and for bass clarinet) are two files under one voice, and the new file's id is found as for the files under "Annet". The part key is the file name, so a part that names no instrument keeps the key earlier syncs recorded. A sync that finds a file under the part's voice keeps the band's own, as always, but not when another part of the same set put it there (`isSiblingFile`): that one is ours, and this part still goes up.

> That is a small closed set, shared by every flex set, in the Instrumentgruppe *Annet*, so they stand together (one a person typed keeps the section they picked).
