# Flex parts know their part number

Status: proposed
Date: 2026-12-11

Builds on `flex-series-sheets`, which is built first. It is its own small change.

## Why

Flexible music has numbered parts (1 to 4, 5 or 7), and each part comes as a sheet for
many instruments. A band needs every *number* played, not every *sheet*. Notegruva reads
the instrument and throws the number away. Many more of these sets are coming, and today:

- **Two different parts end up as one voice.** "F Horn, Part 3" and "F Horn, Part 4" show
  as pages 1 and 2 of one horn part, so a player can get the wrong music. The same happens
  with the beginners' sheet ("Super Part") and with "Soloist 1" and "Soloist 2". This is
  10 voices in 4 sets.
- **Nobody is told that a part is missing.** Without an instrument list nothing is checked.
  *Carol Of The Bells* has a score with 5 parts and sheets for 1 to 4 only, and nothing
  says so.

## What changes

- **The number is kept.** Each flex sheet knows its part: 1 to 9, Super Part, or Soloist 1
  or 2. Sheets with different parts are different voices, also for the same instrument.
- **The director sees it.** In a flex set the voice table is grouped by part ("Part 1",
  "Part 2", ...) instead of by instrument family. Super Part and the soloists come last.
- **A part with no sheets is missing.** It shows as "Part 5: Mangler", and the set is
  *Mangler stemmer*, as for any missing voice. One sheet is enough for a part. How many
  parts there are comes from the score, the info sheet, or the highest number found.
  Super Part and soloists are extras and are never missing.
- **A real instrument list still wins.** When the set has one, it decides what is missing,
  as today.
- **The archive gets voices for the parts.** In a flex set a sheet goes under "Part 4 in F",
  and its instrument is in the file name: "Part 4 in F (Horn)". The director confirms new
  voices before they are made, as today. All flex sets share them. Sheets with no part
  (percussion, timpani) go under their instrument.

A set is a flex set when at least half of its voices carry a part, and it has either two
different part numbers or one part number and a flex score or info sheet. Other sets work
as before.

### Tried on the stored text of all 115 sets

| question | result |
|---|---|
| Sets seen as flex | 12, and all 12 are flexible music |
| Voices that hold two different parts | 10 today, 0 with the number kept |
| Pages in those sets that print no number | 101 of 248. 80 are later pages of a part and can take its number. 21 stay without one |
| Archive voices needed | 33 for all 12 sets together: 25 parts with a key, 4 Super Part, 4 soloist |
| Parts reported missing | 3 sets: *Carol Of The Bells* (5), *12 Easy Christmas Songs* (2), and a set titled *Org.* that holds one part of five |

This was a trial script, not finished code. It left out two sets that hold flexible music but
only one part number (*13 Music from the TV-series Stardust* and *Rockin' around the christmas
tree*); they work as before. A report can only be as right as the pages in the set: *12 Easy*
also has pages of another piece in it.

## Out of scope

- Who in the band should play which part. Notegruva shows the sheets; the director picks.
- Reading the part headings in an instrument list ("Part 1" over "8 - Flute").
- Sets already sorted. They change when someone runs **Analyse** on them again.

## Decisions

- 2026-12-11: in Styreportalen a flex sheet goes under its part and key, not its instrument
  (owner). The part is what a band hands out, and who plays it changes. The key stays in the
  name because a horn player can only use the sheet in F. It is also what a flex part that
  names no instrument already gets, so all flex sets end up the same.
- 2026-12-11: two sheets of the same part and key ("Part 7 in Bb" for tuba and for bass
  clarinet) share the voice and stay two files, since the sheets can differ in clef and octave.

## Open questions

- Is a flex set with no sheet for one part number *Mangler stemmer* (proposed), or only a
  note beside the table? The band's director may know if a part can be left out.
- Is grouping the table by part right (proposed), or keep the instrument families and only
  show the part beside the name?
