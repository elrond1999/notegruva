# A credit line names no part

Status: proposed <!-- proposed | approved | building | done -->
Date: 2026-12-10

## Why

Some pieces print who wrote the percussion parts on the first page of every
part, under the arranger: "Percussion by TONY McCUTCHEN", "Perc. arr. by NICK
ANGELIS". Notegruva reads that line as the part's label, "Percussion". The
pieces that do this are written for a marching drumline, where each drummer has
a sheet of their own: "Snare", "Bass Drums", "Cymbals", "Quint Toms" and so on.
All of those sheets become one voice, "Percussion 1".

Voice dedupe then takes the sheets of that one voice for scans of the same
page and hides most of them. In production on 2026-12-10 this hides 9 parts: 7
in *Uprising* (Bass Drums, Cymbals, Aux. Perc. 1, Bells / Vibes, Quint Toms,
Synth, Xylo / Marimba) and 2 in *Crazy train* (Bass Drum, Bells/Xylophone). The
members who play them open the set and their sheet is not there. The parts
that are shown carry the wrong name: the "Snare" sheet is listed as
"Percussion 1".

Why the credit wins: a percussion sheet often lists its equipment ("Percussion
I" over "Snare Drum, Bass Drum"), so when every name on a page is a percussion
name and one of them is the word "Percussion", that word is taken as the part.
That rule is right. Its input was wrong: here the word comes from a credit.

## What changes

1. **A credit line is never a part's label.** A line where an instrument's
   name is followed by "by" and a person's name ("Percussion by ...", also
   "arr. by", "arranged by", and "av" in Norwegian) says who wrote that
   section's music. It names no part, for any instrument, and it is never the
   page's title either. The name in it is not stored.
2. **Four drumline part names are learned.** "Quad Toms", "Quint Toms" and
   "Tri-Toms" are the same instrument: the tenor drums, a set of three to five
   small drums that one marching drummer carries (publishers name the part by
   how many drums it has). "Synth" is a synthesizer, an electronic keyboard.
   Without these, rule 1 leaves such a sheet with no part name at all, and
   Notegruva would take it for a cover.

### What a prototype changes on the stored pages

Replayed on all 7,024 stored pages (118 sets), 2026-12-10. The prototype is
not in this PR.

**The parser.** 26 pages get another reading, 22 of them another label. No
page gets another title. The credit line stands on pages of three pieces only
(*Uprising*, *Crazy train*, and *Megalovania* among unsorted printer scans),
always for percussion, 43 lines in all.

| Printed on the sheet | Today | After |
|---|---|---|
| *Uprising*: Snare | shown as Percussion 1 | Snare drum |
| Bass Drums (4 scans) | 3 shown (2 as Bass drum, 1 as Percussion 1), 1 hidden behind Snare | Bass drum: 2 shown, 2 hidden as copies |
| Cymbals | hidden | Cymbals |
| Aux. Perc. 1 | hidden | Percussion 1 |
| Aux. Perc. 2 | Percussion 2 | no change |
| Bells / Vibes | hidden | Bells |
| Quint Toms | hidden | Tenor drums |
| Synth | hidden | Synthesizer |
| Xylo / Marimba | hidden | Marimba |
| *Crazy train*: Quad Toms | shown as Percussion 1 | Tenor drums |
| Snare Drum | shown as Percussion 1 | Snare drum |
| Bass Drum | hidden | Bass drum |
| Bells/Xylophone (2 scans) | 1 shown as Percussion 1, 1 hidden behind Quad Toms | Xylophone: 1 shown, 1 hidden as its copy |

Outside those: 4 unsorted pages get their own name (2 "Snare" of *Uprising*,
"Cymbals" and "Multiple Bass Drums" of *Megalovania*). A "Tri-Toms" sheet in
*Flashdance* that reads as a cover today is read as a part; a director had
already made the voice "Tri-Toms" for it by hand, and that stays. One
instrument list (Hal Leonard Easy Marching Band Series) gets its row
"Tri-Toms" read.

**Voice dedupe** (`replay-voice-dedupe.mts`): 1,033 pairs before, 1,026 after.

- Gone, 10 pairs: the 9 wrong links, and one that production does not hold
  yet but the next run would make (a "Cymbals" sheet of *Megalovania* behind
  "Aux. Percussion").
- New, 3 pairs, each two copies of one printed sheet: the second scan of
  "Bells/Xylophone" now sits behind the first scan, and two more copies of
  "Bass Drums" go behind the first copy (text 0.94 alike for all three).
- Every other pair is the same line before and after.

So 8 of the 9 hidden parts come back as pages of their own part, and the
ninth is a real second scan that now sits behind its twin. No second scan
comes back as a second visible copy: Snare (4 scans), Aux. Perc. 2 (4) and
Bells/Xylophone (2) each show one page.

**The dedupe stage** (`replay-dedupe.mts`): 1,981 pairs before and after, no
line differs.

The 475 parser tests and the analysis tests pass with the prototype.

## Out of scope

- The other 5 of the 14 wrong links the two rules of 2026-12-10 leave: a label
  that is not a line of its own (1), and another page of a part with no page
  number read (4).
- Repair of the stored links. They stay until *Uprising* and *Crazy train* are
  analysed again after the fix is live. Neither set is approved and neither has
  a hand edit, so a new run loses nothing. It is a change in production, so it
  is asked for then, not here.
- "Bass Drums" in *Uprising* still shows two pages that are most likely the
  same sheet (text 0.88 alike, the bar is 0.90). Today it shows three.
- "Aux. Perc. 1" becomes the voice "Percussion 1": the number is the printed
  one, "Aux." is not part of the voice name. A set with both a "Percussion 1"
  and an "Aux. Perc. 1" sheet would still put them in one voice. No such set
  is stored.
- A sheet labelled with two names keeps one of them: "Bells / Vibes" is
  Bells, "Xylo / Marimba" is Marimba. Each is still a voice of its own.
- Storing the percussion writer as a credit of the set.

## Decisions

- 2026-12-10: Fixed where the label is read, not in voice dedupe and not in
  the rule that prefers "Percussion" on a percussion sheet. That rule is right
  for "Percussion I: Snare Drum, Bass Drum"; only its input was wrong. With
  the right labels the sheets are in different voices and dedupe never
  compares them.
- 2026-12-10: The rule sits in the instrument matcher, not in the list of
  credit patterns. The credit step only sees the header text, and the
  unfiltered lines, which usually decide the label, never pass it: "Perc. arr.
  by ..." is already a credit there and was still read as a label. A new
  credit pattern would also add a name to the arrangers, which grouping reads.
- 2026-12-10: Only names seen as a sheet's own label are learned. "Tenor
  Drum" and a bare "Toms" are left out: they stand as equipment notes inside
  the music on many pages, and a prototype with "tenor drum" changed the
  reading of 7 more pages for no gain. "Synth" matches as a whole word only.
- 2026-12-10: The credit line still counts as a used line, so it can never be
  picked as the page's title.

## Open questions

1. **One instrument for the tenor drums?** Proposed: "Quad Toms", "Quint
   Toms" and "Tri-Toms" are one instrument, "tenor drums", the way "Snare" is
   a snare drum. The other way is to keep each printed name as a part named by
   its label (like "Bass Line Reinforcement"); the file then goes under
   "Annet" in Styreportalen. A question for the band's director if you are
   unsure.
2. **Where does "Synth" belong?** Proposed: the section *Annet*, next to
   piano. In a drumline it stands with the percussion, so *Slagverk* is the
   other choice.
