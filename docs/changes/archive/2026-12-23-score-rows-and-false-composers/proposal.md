# Rows of staves on a score, and lines that name no composer

Status: done
Date: 2026-12-23

## Why

*New kids on the block* shows "trombone 2" and "flute 2" as missing, and
"Fanfare" and "Funk" as its composers. The set has every part, and nobody has
those names. An administrator would look for sheets that do not exist.

## What changes

- A score page that prints two rows of staves no longer gives a set a second
  voice from a stray digit. A lower voice counts only in the same row.
- A digit with a colon right after a staff label is read as the bass clef.
- A line like "Fanfare & Funk", "Slow & Steady" or "Flute/Oboe" is no longer
  read as composers. "Lennon/McCartney" still is.
- "Ito Saxophone" is read as "Alto Saxophone".

Existing sets change only when they are analyzed again.

## Out of scope

- A composer already stored: an analysis that reads no composer keeps the old
  one, so the right name must be typed.
- A name alone on its line ("Haakon Esplo") is still not read as a composer.
- How pages of another song, or score pages with no title, are sorted.

## Decisions

- 2026-12-23: the owner approved the proposal and the delta.
- 2026-12-23: rows are split on score pages only. An instrument list whose
  columns are read across also repeats its first instrument, and a first version
  dropped a real "Flute 2" from *The hunchback of notre dame*.
- 2026-12-23: a word list, not "a name needs two words", because
  "Lennon/McCartney" is a real credit.
- 2026-12-23: accepted cost in the sorting of new uploads. Replayed on all past
  uploads, *Children of Sanchez* gathers 15 more pages and 2 *Marum* pages go to
  *Ranvik marsjen*. Those 2 were right before only because of a false composer.
- 2026-12-23: the code was written before this proposal, because the change was
  first taken for a bug fix. The PR check caught it.

## Open questions

None.
