# Delta: Rows of staves on a score, and lines that name no composer

## docs/spec/processing-pipeline.md

### Changed: Staff labels on a full score

Was:

> - **Staff labels on a full score**: OCR reads a score's staff label together with the clef and time signature beside it, so a time-signature digit can look like a voice ("Bass Trombone 3", "Tuba 4" on a 3/4 score). On an overview page, an entry whose voice (2 or more) is only a bare trailing digit, with no lower voice of the same instrument on that page, is read as voice 1 (`dropStrayScoreVoices` in `analyze-stage.ts`). A real numbered voice comes with its lower voices on the list; ordinals and Roman numerals are not touched. A digit in front of a trailing bass-clef glyph stays the voice ("Trombone 2 2:" is Trombone 2), and an OCR accent on a plain vowel is ignored ("Álto Sax." is Alto Sax).

Becomes:

> - **Staff labels on a full score**: OCR reads a score's staff label together with the clef and time signature beside it, so a time-signature digit can look like a voice ("Bass Trombone 3", "Tuba 4" on a 3/4 score). On an overview page, an entry whose voice (2 or more) is only a bare trailing digit, with no lower voice of the same instrument on that page, is read as voice 1 (`dropStrayScoreVoices` in `analyze-stage.ts`). A digit with a colon right after the label ("Tbn. 2:52 b") is a bass clef and is treated the same way, except on percussion, where a list prints "Percussion 2:" over its equipment. A score page can print two rows of staves under each other, and then only a lower voice in the same row counts: the trombone of the other row is the same trombone. The page counts as rows when its first instrument comes back and every row shares three instruments or more. Before 2026-12-23 "Tbn.  2" over "Tbn.  6 D" gave *New kids on the block* a trombone 2 that no page could fill. A real numbered voice comes with its lower voices on the list; ordinals and Roman numerals are not touched. A digit in front of a trailing bass-clef glyph stays the voice ("Trombone 2 2:" is Trombone 2), and an OCR accent on a plain vowel is ignored ("Álto Sax." is Alto Sax). "Ito Saxophone" is "Alto Saxophone" with its left end cut off.

### Changed: Credit extraction

Was:

> - **Credit extraction**: `extractCredits()` identifies composers, lyricists, and arrangers.

Becomes:

> - **Credit extraction**: `extractCredits()` identifies composers, lyricists, and arrangers. When no line credits a composer, a line of two or more names ("Svein Gundersen & Trygve Hoff") is read as the composers. Not when one of the names is made only of words that name nobody: a style, an ensemble, a marking, an instrument ("Fanfare & Funk", "Concert Band / Harmonie", "Slow & Steady", "Flute/Oboe"). Replayed on all 8454 stored pages on 2026-12-23: 112 pages lose such a false composer, and 8 of them find the real ones further down.
