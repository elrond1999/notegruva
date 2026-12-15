# Task: map one scanned note set

A band scanned a pile of sheet music. Software cut it into pages, read the text on
each page with OCR (the music itself is not readable, only printed words and
numbers, with OCR noise), and guessed which voice (instrument part) each page
belongs to. The pages of one voice must be shown to the musician in playing order,
and the band's administrator wants to know what is missing from the set.

The input file lists every page of ONE note set: a page id, the page type and voice
the software guessed, then the OCR lines from top to bottom. The pages are shuffled
and the ids say nothing about order. You do not get the scan order.

Work from the text alone. Do not guess what the text does not support.

## What to answer

1. **kind**: what kind of set this is.
2. **sequence**: which printed thing tells the order of the pages inside one voice
   (a page number, a song number in a song book, an exercise number, bar numbers,
   rehearsal letters, or nothing usable).
3. **contents**: for a set with numbered songs or exercises, the list of them.
4. **pages**: for every page id, a number `seq` that sorts the pages of the same
   voice into playing order (lower plays first). Use `null` when the text does not
   settle the page's place. Say what the number is based on.
5. **gaps**: what seems to be missing from the set (pages of a voice, whole voices,
   songs missing from the score, and so on). Each gap needs evidence from the text.
   No evidence, no gap. An empty list is a fine answer.
6. **labelDoubts**: pages whose guessed voice or type looks wrong, with the reason.

## Output

Write one JSON object, nothing else, in this shape:

```json
{
  "kind": "single-piece | song-book | method-book | mixed | other",
  "summary": "one or two plain sentences about the set",
  "sequence": {
    "signal": "page-number | song-number | exercise-number | bar-number | rehearsal-letter | none",
    "description": "where it stands on the page and what it looks like",
    "lineRegex": "a JavaScript regular expression (as a string, no slashes) that, tested on ONE OCR line, captures the sequence number in group 1; null when no single-line pattern does the job"
  },
  "contents": [{ "no": 1, "title": "..." }],
  "pagesPerVoice": 0,
  "pages": [{ "id": "P001", "seq": 1, "basis": "song-number | page-number | bar-number | first-page | guess | none" }],
  "gaps": [{ "what": "...", "evidence": "...", "confidence": "high | medium | low" }],
  "labelDoubts": [{ "id": "P001", "why": "..." }]
}
```

`pages` must hold every page id of the input, each exactly once. `pagesPerVoice` is
the number of pages a complete voice has, or `null` when it differs between voices
or cannot be told.
