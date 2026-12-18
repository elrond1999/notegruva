# Known weak spots: reading a voice, sorting pages into note sets

From a code review on 2026-11-11 (main at `48bf15a`), sized the same day on
all of prod with `ocr-census.mts`: 8 note sets, 909 stored pages (265 shown,
532 duplicates, 115 ignored), 9 batches that still have pages. Every row was
open that day. **Delete a row when it is fixed**; add the date and set when a
new case is seen.

Check a bug report against this list before reading parser code. A probe line
is `npx tsx .claude/skills/diagnose/probe-parser.mts <line>`; in the tables
`\|` stands for a plain `|`. To size a row again:
`ocr-census.mts` (SKILL.md, *Census of every page*).

The headline numbers of 2026-11-11:

- About 22 of roughly 250 part pages had no voice or the wrong one: 14 from
  the parser (rows A to E; A to C are fixed since), 8 from the scan (3 labels cut at the left edge,
  5 pages lying sideways in *All I Want for Christmas*).
- 28 of the 34 "Mangler stemmer" flags were false (22 in *Rockin'*, 4 in *A
  Snowy Christmas Day*, 2 in *Spider-Man*); 4 were not checked.
- Replayed alone, today's `groupPages` put all 772 batch pages in a group that
  maps to one note set. 44 to 78% of the pages in the larger batches read no
  usable title; 17 to 39% had neither title nor footer (78% in *Et lys imot
  mørketida*) and are placed by scan order only. Only one batch held more than
  one song, so "two songs in one scan" is not tested by that data.
- A small sample: one band, about four publishers.

## Fixes the product owner decided on 2026-11-11

Order: F, then A to C (labels naming several instruments), G (the status
warning for pages with no voice: built, row deleted), H. D (flex) is
postponed. One pull request per fix, each with tests and a before/after census
of all pages.

- **F (page taken off a voice):** fixed in PR 173 (merged 2026-11-11) and,
  for scans with no header text, on 2026-11-12 (row F says when to delete it). Analysis never writes a voice back on it. A
  scan of the same page that arrives later is read like any new page, gets its
  voice and becomes the version shown; the old page becomes its hidden older
  version. Versions that existed at the time of the unassign stay hidden.
- **H (unsorted pages):** they join a set by themselves only with evidence: a
  matching title or the same footer catalog number. Scan order alone is not
  enough across batches.
- **A, B, C (shared parts, percussion label blocks): built** on 2026-11-11 (branch
  `hk/shared-part-labels`; rows A, B and C are deleted, what stayed open is
  rows T and U). One sheet is one voice named by its label
  ("Trombones / Baritone BC / Bassoon"), in the family of the first instrument
  named; list lines the label names count as covered. The same rule for every
  label that names several instruments, "1st Bb Cornet/Trumpet" included: the
  owner said not to keep today's reading for the sake of parts already
  uploaded ("design a system that's really good now", few sets are in use, some
  noise in them is accepted). In Styreportalen: one new voice per label, as
  the owner leaned (the portal could also take several voices on one file).
  A stacked block of percussion names with no "Percussion" line is percussion
  voice 1, and "Page N - <instrument> - <title>" is page N. How it works:
  docs/spec.md, *Shared parts*. The stored voice of a shared part is
  `name: "trombone+baritone+bassoon"` plus `label`; existing sets change only
  when they are analyzed again ("Kjør på nytt → Analyse"). Census of
  2026-11-11, parser only: 18 of 265 shown pages change voice (12 in *Snowy*,
  4 Cornet/Trumpet pages in *A Christmas Suite*, 2 "Solo Euphonium/Trombone"
  in *Et lys*), 3 of them from overview to instrument (4 of all 909 pages),
  nothing else moves.
  *Snowy* turned out to print five shared sheets, not one: also "Flute /
  Piccolo", "Eb Baritone Sax / Eb Alto Clarinet" and "Bb Bass Clarinet / Bb
  Baritone TC".
- **D (flex): postponed.** The owner is not a musician and wants the band's
  director to answer first: should a flex sheet be filed as "Part 1 (Bb)" or
  under an instrument, printed or Norwegian name, which portal group. The
  proposal on the table: an own kind of voice identified by part number, key
  and clef, in its own section, missing parts only reported when a list page
  names them, about 15 flex voices created once in the band's portal list.
  Until then flex pages stay under "Ukategorisert" (the "sider uten stemme"
  warning beside the set's status counts them; docs/spec.md, *Pages with no
  voice*) and can be placed by hand.

## How a page gets its voice (short)

- `matchInstruments` (`packages/parser/src/instruments.ts`) matches every OCR
  line against the alias list, longest alias first, one alias per line. A line
  matches when it **contains** an alias at a word start. It does not ask whether
  the line looks like a label.
- A list line that holds two list rows ("4 - Bb Trumpet 1 4 - Bb Trumpet 2",
  OCR read two stacked rows as one tall line) is cut into its rows first
  (`splitGluedListLine`, since 2026-11-11): only a line that opens with
  "<count> -" and has another "<count> -" before an instrument name or
  "Conductor". A row also read as a line of its own is kept once. Census of
  2026-11-12 (1024 stored pages): the full parse result changes on one page,
  the list of *Themes from Jurassic Park*; no other page holds such a line.
- A label that names 2 to 4 different instruments is one **shared part**: on
  one line with "/", "-", "&", "+" or "," between the names ("Oboe-Bells",
  also on a list line), or on stacked lines at the top of the page
  (`foldLabelBlock`: same column, at most 2.5 line heights apart, about the
  same height, in the top 30%, no copy count, at most one other instrument
  named on the page). Its name is the names joined with "+", the first name
  gives key, voice and family, and `label` holds the printed text. A stacked
  block of percussion names with no "Percussion" line is percussion voice 1.
  The census reads the parser only: `foldPartialSharedParts` in the analyze
  stage (a label read with a line lost takes the full label's voice) shows in
  `replay-analyze.mts`, not in the census.
- `parse` (`parse.ts`) runs it on the filtered header lines and on the
  unfiltered `rawLines`, and keeps whichever found more distinct names. The
  label itself is mostly only in `rawLines` (left margin): on 329 of 909 pages
  the filtered lines alone gave no instrument.
- `classifyPage`: 3 or more distinct names (not all percussion) is an
  `overview`, 1 or 2 is an `instrument` page. A shared part counts as one
  name.
- `pickPageInstrument` (`analyze-stage.ts`) takes the **first** entry in line
  order (the percussion umbrella on a percussion page). No model is asked, and
  the set's own instrument list is not used to check or repair the reading.
- A voice is stored only on an `instrument` page. Other pages show under
  "Ukategorisert" on the set's page.

## Seen in prod

| # | Weak spot | Seen 2026-11-11 | Probe or place |
|---|---|---|---|
| D | Flex parts: the part number is kept on the voice since 2026-12-11 (`docs/spec/processing-pipeline.md`, *Flex sets*). "Part 1 in Bb" alone is a voice named by its label since 2026-11-30, and "Part 1, Bb" with a comma since 2026-12-11. Norwegian "Stemme 1 i Bb" becomes the page's title. With an instrument list in brackets the longest name wins and the part number becomes the voice number. | *Rockin'* (`6bxu9IW9IAQOVC2uLikYU`): 3 of 3 part pages ("Part 1, Bb", "Part 1, C") had no voice | `page "Part 1, Bb\|ROCKIN' AROUND THE CHRISTMAS TREE@60"` |
| E | Handwritten or unlisted names give no voice: "Klokke spill", "Rør klokker" seen, and "Bass Line Reinforcement" (Hal Leonard's extra bass part, also on the list page; 4 pages in *Themes from Jurassic Park*, 2026-11-11); Althorn, "Bass i Eb" / "Bass Bb", Trommer, Lilletromme, Gitar, Bassgitar, Bass Guitar, Guitar, Keyboard, Synthesizer, Chimes, Triangle, Tambourine, Flügelhorn (with the umlaut) not seen yet. | *Snowy*: 2 pages | `label "Klokke spill" "Althorn i Eb" "Flügelhorn"` |
| F | A page a person took off a voice: fixed in two steps. PR 173 (2026-11-11): analysis writes no voice back on it and a later scan takes its place. 2026-11-12: the old page also becomes the hidden older version when neither scan has header text (they sat the dedupe stage out before, so the old page stayed under "Ukategorisert" beside its new scan). **Delete this row** once *Spider-Man* is analyzed again after that deploy and its two pages are hidden. | *Spider-Man* (`rgvFSS4Ao0BPPYCjjuIaz`): pages `KKQ1rf_O…` (oboe) and `kde6hdGM…` (alto clarinet), each beside its scan of 2026-10-29 | `apps/web/scripts/replay-dedupe.mts` (lines "mark … replaces …") |
| H | Unsorted pages are fed into every later grouping first, and the next strong title names an untitled group ("a strong title names a current group that has none"). No evidence is asked for, there is no age limit, the new set gets no review flag, and it also takes pages a person moved to the staging area. A test states it as intended (`ingest-grouping.db.test.ts`, "sorts an earlier batch's unsorted pages together with the next batch"), against the placing rule in docs/spec.md (*Unsorted pages*). | *Rockin'*: 4 pages of the upload of 2026-10-29, moved to unsorted on 10-30 (two `moved` batches), made into a set by printer batch `Meewp_74…` on 11-02. One is the instrument list of *A Christmas Suite*: 22 false missing voices. (The order the pages were fed in is inferred, not logged.) | `group "-; P:Rockin\|P:Rockin\|P:Rockin"` gives one group of 4 |
| I | A label cut at the left edge. Since 2026-11-12 the page gets a voice when exactly one voice of the set fits what is left ("LARINET 3" is Clarinet 3; `readCutLabel` in the parser, `completeCutLabels` in the analyze stage; docs/spec.md, *A label cut at the left edge*). Still open: (1) nothing readable left ("E" for the end of "OBOE"): the image hash cannot place it either, other parts of the piece are as near as the right one (6 to 8 bits); (2) a full name still readable after the cut wins: "ENOR SAXOPHONE" is a plain saxophone, "ASS CLARINET" a clarinet; (3) a cut label with an OCR misread on top ("uare Drum"); (4) a cut page that reads another instrument from its music is not looked at; (5) batch grouping and the dedupe stage do not use the rule. | *Spider-Man*: "LARINET 3" placed, 1 page ("E", two scans) still unplaced. Pages from before 2026-11-05 carry no `scan_cut` mark | census section M; `replay-analyze.mts`; a test line: `npx tsx -e` cannot import the parser, write a small `.mts` that calls `readCutLabel` |
| J | "Clarinet in B" (B is B flat in Norwegian and German) reads no key; the parser treats it as B natural. The key after the voice number is read since 2026-11-20 ("Horn 2 in F", "Klarinett 2 i Bb", "Horn III Eb"; a bare letter only when it is a flat, since "F"/"G" there is often a clef glyph). Still lost: "TC" / "BC" without dots is no clef. Two transpositions of one part can then share a voice slot and be folded by voice dedupe. | *In The Bleak Midwinter*: "Clarinet in B 1/2/3", "Trumpet in B 2" on the score page. The other shapes: 0 cases | `label "Clarinet in B 1" "Horn 1 F" "Horn 1 Eb"` |
| Y | Dutch shared low-brass labels in *Kleine Speelmuziek* ("Tuba. Euph. Bbg en 2e Bariton Bb" = tuba, euphonium and 2nd baritone): OCR drops the "/" and adds noise ("Bbg", "Bb&"), "en" is "and", "Euph." and "Bariton" are no aliases. Tried 2026-11-20 and dropped, each measured with `ocr-census.mts pages` before/after on 5,150 pages: (1) alias "bariton": the longest alias wins on a line with unjoined names, so the page moved from tuba 2 to baritone 2 while its other page stayed tuba 2; (2) "euph."/"euph" alias plus "en"/"og"/"and" as joiners: right on *Rail riffs* score staff labels, but a "Euph. Bb / Tuba" page moved from tuba 1 to euphonium 1; (3) first name wins on unjoined lines: fixed this page but moved two "Clarinet/ Trumpet/ Tenor Sax." pages to clarinet and a Tenorhorn page to tuba. Needs per-set consistency (all pages of one part agree) rather than a line rule. | *Kleine Speelmuziek*: page `d4xb9k13…` (tuba 2), cover `DB5Js9YY…` ("Bariton C", no voice) | census sections E and G |
| K | OCR sometimes glues the label and the title into one line ("Solo Alto Sax in Eb Et lys imot mørketida"). The instrument pass uses up the whole line, so the page reads no title. | *Et lys*: at least 8 pages (74 of its 96 pages read no usable title, not all for this reason) | census section K |
| V | OCR sometimes returns an extra line of about double height that glues two stacked rows of an instrument list ("4 - Bb Trumpet 1 4 - Bb Trumpet 2", "8 - Flute 1 - Conductor"). The copy count in the middle is read as a voice number, so the list gets a false voice, and the glued text becomes the `raw` of the real ones. The false row is hidden on the set's page only when it shares the line with a voice that has pages (row Q). | *Themes from Jurassic Park* (`6Spjdm79JVYYfehz3Iy9q`, 2026-11-11): false "trumpet 4", list page `tzIpIWvj…` | `label "4 - Bb Trumpet 1 4 - Bb Trumpet 2"` |
| T | A percussion page whose "Percussion II" line was not read is named by a staff caption or by the longest name in its bracket list ("Finger Cymbals", "(Marimba, Chimes)"). `foldLabelBlock` leaves a single line and a bracket list alone on purpose: which percussion part it is cannot be told. | *A Christmas Suite*: one Percussion II page is "cymbals" | `page "(Marimba [Optional Xylophone], Chimes [Optional Bells])\|THE GREAT LOCOMOTIVE CHASE@60"` |
| V | Open ends of glued list lines (cut since 2026-11-11, `splitGluedListLine`). (1) Only lists that print "<count> - <name>" with a hyphen are cut: "4 Bb Trumpet 1 4 Bb Trumpet 2" still reads the inner count as voice 4. (2) A list row that is a real "<count> - Percussion 1 - Snare Drum, Bass Drum" is cut into percussion and snare drum (before: snare drum only, row U(2)). (3) A glued line cut at a title that starts with an instrument word ("2 - Trumpet 2 - Trumpet Tune") loses voice 2. (4) A row kept from the glued line and from its own line with different readings (the key lost on one) stays twice in the list. | *Themes from Jurassic Park* (`6Spjdm79JVYYfehz3Iy9q`): false "trumpet 4 (Bb)", fixed; the stored list changes at the next analysis | `label "4 - Bb Trumpet 1 4 - Bb Trumpet 2" "8 - Flute 1 - Conductor" "4 Bb Trumpet 1 4 Bb Trumpet 2"` |
| W | A song that prints its title only on page 1 of each part never gets a segment of its own (`splitSegments` cuts only where the next page repeats a title). Fixed 2026-11-17 for the pages after or before a song's span (`ownSong` in `group-pages.ts`): two of them reading one credited song title start that song. A looser segment cut (same title on one of the next 3 pages) was tried first and dropped: it swallowed *Fairytale of New York* into *Home for Christmas* and cut *Stjernestøv* apart. Still open: *Musikk fra Snøfall* (17 pages of the same batch) stays unsorted, because its title is read on one or two pages only, in different lengths ("Musikk fra Snøfall", "... Selections from Snowfall Piu Mosso"), and most of its part pages read the instrument ("Trumpet in Bb 1", "String bass") as the title. That is the title reading, not the grouping. | batch `Tb2YiwFYBQ5oRkIZvLkTS`: *Highlights from Frozen* now a 20-page set in the replay; *Musikk fra Snøfall* unsorted | `minimize-grouping.mts <saved> 0 "highlights from frozen"`; `staged-pages.mts` for Snøfall |
| X | Running footers ("A Home Alone Christmas - 2", "The Polar Express - 2", "Highlights from Frozen - 2") name the song on every page, but grouping and staging suggestions do not use them: `footer.ts` reads only the page number from them. Pages whose header is unreadable (phone screenshots where OCR reads the status bar "20:44 søn. 26. okt." as the title) are then placed by nothing. | batch `Tb2YiwFYBQ5oRkIZvLkTS`: 4 Percussion 1 pages of *A Home Alone Christmas*, 1 Baritone page of *The Polar Express*, every Frozen part page | `staged-pages.mts`, `BOT=` column |
| Z | Dedupe pairs a page whose label is unread with the first part it looks like: *Holiday Cheer* 2026-11-22, "IORN 1" (cut Horn 1) pairs with Horn 2 in a replay. Harmless there (a whole Horn 1 exists); a page that is the only copy would be hidden. | `replay-dedupe.mts`, `READS DIFFER` |
| AB | Flex sheets, set `n9aUFI2iCsAtPWlz-jjGp` 2026-11-24, fixed the same day except: (1) a bare "Jingle Bells" or "Silver Bells" title without a song number or quotation marks is still bells ("JINGLE BELLS" in *Christmas Joy* and *Staccato*), since a percussion part names its sleigh bells so; (2) a flex label of more than four instruments ("4 in C" / Bassoon / (2nd) Trombone / (2nd) Baritone / Tuba / Bass Guitar / Cello, page `kxUszG` in *Highlights from FROZEN*) is still an instrument list. | `replay-analyze.mts <id> --drop <regex>` |
| AD | Second pages with no header get no voice. Fixed 2026-12-10 for a file where one side of every sheet prints the set's title (`sheetBackParts`). Still open for a file that breaks the pattern once: one *Chicken Run* file of 2026-11-19 does, in the middle, and its backs wait for a person. Never loosen this without a replay: over all stored scans two named sides of a sheet name the same part 445 times and different ones 495 times. | *Chicken Run* 2026-11-19: 9 pages | `sheet-pairs.mts` (all scans), `--set <id>` (each sheet) |
| AE | A series' information page ("FLEX-7") makes a note set of its own, with parts taken from its running text. (The arranger misread on the same cover, "Arr. for fleksibel korpsbesetning:", is fixed since 2026-12-10.) Its chart lists which instruments may play each part, not the sheets in the set, so in the right song it gives false missing voices. Fixed 2026-12-11 (`seriesSheet` in `score.ts`): the sheet is an overview with no title and no voices. A set sorted before that keeps the old result until it is analyzed again or the page is moved. A Hal Leonard *Flex-Band* list looks alike but is a real list: its lines open with copy counts. | Every such sheet so far, 4 of 7,263 pages (2026-12-11): *Pie Jesu*, *Fra Jul i Blåfjell*, *Stjernestøv* | `page-census.mts` (its header has the conditions), `replay-batch-grouping.mts --save`, `--load` |
| AH | Two printed parts of one flex song that name the same instrument share one voice row: "Super Part in F" (for beginners) and "Part 4 in F" are both horn 1, "Soloist 1" and "Soloist 2" are one voice. The key line gives the key, never the part. The *junior* voice is close, but reads only the word "Junior". Both pages are shown, so nothing is hidden. Fixed 2026-12-11: `part` is in the voice's identity (`flex-parts.ts` in core and in the web app). A set sorted before that keeps the old rows until **Analyse** is run again. Mind the later pages of a part: many print no number (80 of 248 pages in the 12 flex sets), so a rule on the number alone splits a part from its own page 2. | 2026-12-11: 10 rows in *Pie Jesu*, *Men går jag över ängarna*, *Fra Jul i Blåfjell*, *It's beginning to look* | `page "Horn in F\|Super Part in F"` |
| AF | The second name of a shared brass-band label is lost (cornet in every case so far). (1) A misread name: "Trumpet 2/Comnet 3" is trumpet 2 while its good copy is trumpet+cornet 2, so one part shows as two rows and no dedupe pairs them; "Comet" and "Flugelhom" match no alias, and an unknown word also drops every name after it ("Clarinet 2/Flugelhom, Cornet 2" is clarinet+flugelhorn). (2) A qualifier before the second name drops it: "Trumpet 1/Solo Cornet", "Clarinet 1/Repiano Cornet", "Eb Clarinet/Soprano Cornet" read trumpet or clarinet only (each qualified name alone reads cornet). (3) A super-part label on two lines with the credit line between them ("Clarinet, Trumpet, Tenor Sax/" ... "Baritone, Trombone (T.C.)") reads tenor sax only. Also: "(B.B.)" cuts the stored label at "(B". | *Fra Jul i Blåfjell* (`73-AcMkO2VdoblrDujukZ`), seen 2026-12-10 and again 2026-12-13 with the code after PRs 24/25: 6 of 6 cornet parts, only one page reads cornet | `label "Trumpet 1/Solo Cornet (B.B.)" "Trumpet 2/Comnet 3 (B.B.)" "Clarinet 2/Flugelhom, Cornet 2 (B.B.)"`; `page "Clarinet, Trumpet, Tenor Sax/\|Musikk: G.Bøhren/B.Åserud\|Baritone, Trombone (T.C.)\|Fra Jul i Blåfjell@60\|Super Part in Bb"` |

## Not seen in prod yet (0 cases in 909 pages on 2026-11-11)

| # | Weak spot | Probe |
|---|---|---|
| L | A title that holds an instrument word is taken as a label; printed above the real label it becomes the page's voice, and the page loses its title. Short aliases match the start of longer words: `hom` (horn) in "Home", `sang` and `chorus` (vocal), `perc` in "Percy", `corner` (cornet), `harp` in "Harper". None of the 8 prod titles holds such a word; "Jingle Bells" will (seen since, row AB). | `page "Take Me Home, Country Roads@60\|Tuba"` gives horn, title "" |
| M | Cue labels in the music are taken as labels: "(Fl.)", "Cl. 1", "Tpt.", "Play if no Oboe". Two different ones make a part page an `overview`. In prod, reading labels only from the top 30% of the page changes 0 of 265 shown pages; the only in-music matches are percussion captions and overview lists. | `page "1st Bb Trumpet\|LOCH LOMOND@60" "mf\|(Fl.)\|cresc.\|Cl. 1"` gives overview |
| N | A combined part "Trumpet 2-3" reads as trumpet 2, page 3: voice 3 is never found and the row gets a false "kan mangle sider". "Flute 1/2" gives two entries and the page is filed as voice 1 only. | `label "Trumpet 2-3" "Horn in F 1-2" "Flute 1/2"` |
| O | A single letter next to the name is read as a key: a clef glyph read as "G" ("Flute G"), a dynamic ("f Trumpet" is trumpet in F), a rehearsal letter ("E Horn" is horn in Eb). The only C key in prod is a real "C Flute". | `label "Flute G" "f Trumpet" "E Horn"` |
| P | Pass 2 of the row matcher (`matchPagesToExpectedSlots`, `notesett/[id]/_components/match-expected.ts`) skips a slot that already has a page, so the next page of that voice lands on another voice's row. Reachable for a clef misread as "c", which gets no slot of its own on purpose. No stored page has clef "c" today. | read the code |
| Q | An overview line with several voices ("1st & 2nd Flutes") is one row, found as soon as one of its voices has a page (`overviewGroups` in `voice-validation-summary.ts`). | read the code |
| R | Two songs in one scan become one set when the second has no strong title, also when one of its pages reads another title. The split suggestion after analysis is the only net. `groupPages` does not use the voice as evidence (`PageEvidence` has no instrument), though a second "1st Trumpet" page 1 is a strong sign of a new song. | `group "C:Loch Lomond\|P:Loch Lomond\|-\|P:Amazing Grace\|-\|-"` |
| S | A title made only of notation words is no title, also real ones: "Largo", "Adagio", "March". Stated as a trade-off in the code. | `title "Largo" "March" "Trumpet Tune"` |
| U | Open ends of shared parts and percussion label blocks (built 2026-11-11). (1) Two unlike percussion parts that each print a stacked equipment label and no "Percussion" line both become percussion voice 1. (2) A one-line percussion label keeps the longest alias: "Bells, Cymbals" is cymbals, "Percussion I: Snare Drum, Bass Drum" on one line is snare drum. (3) A shared part with pages hides every list line of its instruments, also another voice number or clef: "Baritone T.C." under a "Baritone BC" label, "2nd Trombone" under "Trombones". (4) A stacked label of 5 or more instruments, or one with 2 or more other instruments named in the music, still makes the page an overview. (5) A list or cover that names only 2 to 4 instruments on stacked lines at the top (a quartet) reads as one shared part. (6) Lines without x positions (Vision lines): a title that holds an instrument word, right above the label and about as tall, joins it ("bells+flute"). (7) A label that loses a name on every scan is its own voice; `foldPartialSharedParts` only repairs it when another scan read the full label. (8) "Tuba/String Bass" and "Flute/Piccolo" on a page next to plain "Tuba" pages of another edition are two voices by design. (9) "Aux. Percussion" is percussion 1 (the slot of "Percussion 1"); "Drumset" (`drums`) next to "Drum Set" (`drum set`). (10) A set synced to Styreportalen before the change keeps its old notefil (under "Trumpet 1") next to the new shared one. | `label "Bells, Cymbals" "Aux. Percussion"`, `page "Trumpet 1\|Trumpet 2\|Horn\|Trombone\|QUARTET@60"` (one shared part; five names stay an overview) |
| AA | Sheet languages. No list of supported languages exists. Norwegian and Dutch part numbers, quotation marks, copyright lines and tempo words were added 2026-11-24, without a real page to prove them on (6186 pages: no voice, title or group moved; 0 pages had the cases). Left: (1) German, French and Swedish tempo words ("Langsam", "Lent"), and ordinal words in any language but English ("Første", "Tweede"). (2) "Solokornett" and other compounds with "Solo" glued on give no instrument. (3) "3. Cornet" or "3. Clarinet" (old Scandinavian prints with English names) reads as part 1, since OCR reads "B♭" as "3.". (4) "1.-3. horn" gives 1 and 3, not 2. | `title "Langsam" "Lent"`; `label "2. Solokornett" "3. Cornet" "1.-3. horn"` |
| AG | Only in a rehearsal so far: a music page with no title and no part (the back of a sheet), page 1 of its file, was read as the set's cover. The real re-run the same day read it as trumpet 3 from its front, and left the cover alone. Why the two differ is not known. A test fixture shows the same unless the page has `imageType: "sheet"`. | *Chicken Run*, a file of 2026-11-19, rehearsed 2026-12-10: 1 page | `rehearse-reanalyze.mts diff` (`cover_file_id`) |

## A false "Mangler stemmer": where to look

1. The voice's page is in the set but under "Ukategorisert" or marked overview:
   rows D, E, I (census sections C and D). A part page marked overview has a
   label of 5 or more instruments, or names 2 or more other instruments in its
   music (row U).
2. The page is filed under another voice: rows T, U (the set's scan-only
   rows). A set analyzed before 2026-11-11 still has the old reading of a
   shared label (a part page as overview, "Oboe-Bells" as bells): run the
   analysis again.
3. A person took the page off the voice: row F (census section E, last lines).
4. The set's list page belongs to another piece: row H (compare the list's
   names with the part pages; `batches` shows where the pages came from).
